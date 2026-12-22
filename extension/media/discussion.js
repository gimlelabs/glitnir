// The extension host supplies the exact share receipt and performs every request.
(() => {
  const wb = window.glitnirWorkbench;
  let shared;
  const dialog = document.createElement('dialog');
  dialog.className = 'claim-discussion';
  dialog.setAttribute('aria-labelledby', 'thread-title');
  dialog.innerHTML = `<header><h2 id="thread-title">Discussion</h2><button class="secondary" data-close>Close</button></header>
    <p class="thread-label"></p><p class="thread-project muted small"></p>
    <details><summary>Saved statement</summary><pre></pre></details>
    <div class="thread-actions"><button class="secondary" data-older hidden>Earlier comments</button><button class="secondary" data-refresh>Refresh</button></div>
    <section aria-label="Comments"></section><p role="status"></p>
    <form><label>Comment<textarea required maxlength="2000" rows="3"></textarea></label>
    <button class="primary" type="submit">Post comment</button></form>`;
  document.body.append(dialog);
  const el = selector => dialog.querySelector(selector);
  el('[data-close]').onclick = () => dialog.close();
  dialog.addEventListener('keydown', event => event.stopPropagation());
  function reset() {
    dialog.close();
    el('form').onsubmit = null;
    el('form').hidden = true;
    el('[data-older]').hidden = true;
    el('[data-older]').onclick = null;
    el('[data-refresh]').textContent = 'Refresh';
    el('details').open = false;
    el('pre').textContent = '';
    el('section').replaceChildren();
    el('textarea').value = '';
  }
  window.addEventListener('message', ({data}) => {
    if (data?.type !== 'sharedRevision' && data?.type !== 'odinDisconnected' && data?.type !== 'discussionCleared') return;
    if (shared && shared.token === data.token) return;
    reset();
    shared = data.type === 'sharedRevision' ? data : null;
    if (wb.UI.data) wb.render({inspectorOnly:true});
  });
  function open(index) {
    const target = shared;
    const name = target.names[index];
    const draft = el('textarea'), list = el('section'), status = el('[role=status]');
    reset();
    el('.thread-label').textContent = name+' · Revision '+target.revision.slice(0,12);
    el('.thread-project').textContent = 'Project '+target.project.slice(0,8)+' · '+target.login+' · Visible to current and future readers.';
    dialog.showModal();
    let nonce, last;
    async function load(before = 0, text) {
      status.textContent = text ? 'Posting…' : 'Loading…';
      for (const control of dialog.querySelectorAll('button:not([data-close]),textarea')) control.disabled = true;
      if (text && text !== last) { last = text; nonce = crypto.randomUUID(); }
      try {
        const result = await window.glitnirHost.discussion({token:target.token,revision:target.revision,name,index,before,text,nonce});
        if (shared !== target || !dialog.open || el('form').onsubmit !== submit) return;
        if (text) { draft.value = ''; last = null; }
        list.replaceChildren();
        for (const comment of result.comments) {
          const article = document.createElement('article');
          const author = document.createElement('strong');
          author.textContent = (comment.mine ? 'You' : comment.author)+' · '+new Date(comment.time*1000).toLocaleString();
          const message = document.createElement('p');
          message.textContent = comment.text;
          article.append(author,message); list.append(article);
        }
        el('pre').textContent = result.statement || 'No saved statement.';
        const current = wb.UI.data.project_claims?.[index];
        const changed = current?.name !== name || (current.type || '') !== result.statement;
        status.textContent = changed ? 'The current statement differs. This discussion is about the saved statement.' :
          result.comments.length ? '' : 'No comments yet.';
        el('[data-older]').hidden = !result.older;
        el('[data-older]').onclick = () => load(result.older);
        el('[data-refresh]').textContent = before ? 'Latest comments' : 'Refresh';
        el('form').hidden = Boolean(before) || !result.allowed || changed;
        list.scrollTop = list.scrollHeight;
      } catch {
        if (el('form').onsubmit === submit) {
          el('[data-older]').hidden = true;
          el('form').hidden = true;
          list.replaceChildren();
          status.textContent = 'Discussion unavailable. Check your access and the saved notebook, then refresh.';
        }
      } finally {
        if (el('form').onsubmit === submit) {
          for (const control of dialog.querySelectorAll('button,textarea')) control.disabled = false;
        }
      }
    }
    function submit(event) {
      event.preventDefault();
      if (draft.value.trim()) void load(0,draft.value.trim());
      else status.textContent = 'Enter a comment before posting.';
    }
    el('form').onsubmit = submit;
    el('[data-refresh]').onclick = () => load();
    void load();
  }
  (wb.inspectorExtensions ??= []).push({
    render(claim) {
      if (!shared || shared.sha !== wb.UI.data.sha256 || wb.linkedPath()) return '';
      const index = shared.names.indexOf(claim.name);
      if (index < 0 || shared.names.lastIndexOf(claim.name) !== index) return '';
      return '<div class="insp-section"><button class="secondary" data-act="claim-discussion" data-index="'+index+'">Discuss claim</button></div>';
    },
    action(button) {
      if (button.dataset.act !== 'claim-discussion') return false;
      if (shared) open(Number(button.dataset.index));
      return true;
    },
  });
})();
