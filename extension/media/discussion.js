// The extension host supplies the exact share receipt and performs every request.
(() => {
  const wb = window.glitnirWorkbench;
  let shared, badges, updateThread, polling;
  const current = () => Boolean(shared && (!wb || (shared.sha === wb.UI.data?.sha256 && !wb.linkedPath())));
  async function sync() {
    if (!shared || (!wb && !dialog.open) || document.hidden || polling) return;
    if (!current()) { badges.update([]); return; }
    const target = shared;
    polling = true;
    try {
      const rows = await window.glitnirHost.discussion({token:target.token,revision:target.revision,action:'summary'});
      if (target !== shared || !current() || !Array.isArray(rows)) return;
      badges?.update(rows);
      if (dialog.open) updateThread?.(rows);
    } catch {
      if (target === shared) {
        badges?.unavailable();
        if (dialog.open) {
          el('section').replaceChildren();
          el('form').hidden = true;
          el('.assignment').hidden = true;
          el('[data-resolve]').hidden = true;
          el('[role=status]').textContent = 'Discussion unavailable. Check your connection and access.';
          updateThread?.(null);
        }
      }
    } finally { polling = false; }
  }
  window.setInterval(sync,5000);
  document.addEventListener('visibilitychange',sync);
  const dialog = document.createElement('dialog');
  dialog.className = 'claim-discussion';
  dialog.setAttribute('aria-labelledby', 'thread-title');
  dialog.innerHTML = `<header><h2 id="thread-title">Discussion</h2><button class="secondary" data-close>Close</button></header>
    <p class="thread-label"></p><p class="thread-project muted small"></p>
    <details><summary>Saved statement</summary><pre></pre></details>
    <div class="assignment" hidden><label>Assignee <select name="assignee"></select></label><button data-assign>Save assignment</button></div>
    <div class="thread-actions"><button class="secondary" data-older hidden>Earlier comments</button><button class="secondary" data-resolve hidden></button><button class="secondary" data-refresh>Refresh</button></div>
    <section aria-label="Comments"></section><p role="status"></p>
    <form><select id="mention" aria-label="Mention a participant"></select><label>Comment<textarea required maxlength="2000" rows="3"></textarea></label>
    <button class="primary" type="submit">Post comment</button></form>`;
  document.body.append(dialog);
  const el = selector => dialog.querySelector(selector);
  el('[data-close]').onclick = () => dialog.close();
  dialog.addEventListener('keydown', event => event.stopPropagation());
  function reset() {
    dialog.close();
    updateThread = null;
    el('.assignment').hidden = true;
    el('[data-resolve]').hidden = true;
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
    if (!wb) return;
    if (data?.type !== 'sharedRevision' && data?.type !== 'odinDisconnected' && data?.type !== 'discussionCleared') return;
    if (shared && shared.token === data.token) return;
    reset();
    badges?.dispose();
    shared = data.type === 'sharedRevision' ? data : null;
    if (shared) {
      badges = window.claimActivity(shared.names,current,open);
      void sync();
    }
    if (wb.UI.data) wb.render({inspectorOnly:true});
  });
  function open(index) {
    const target = shared;
    const name = target.names[index];
    const draft = el('textarea'), list = el('section'), status = el('[role=status]');
    reset();
    el('.thread-label').textContent = name+' · Revision '+target.revision.slice(0,12);
    el('.thread-project').textContent = 'Project '+target.project.slice(0,8)+' · '+target.login+' · Earlier comments require access to their original revision. New replies go to all readers here.';
    dialog.showModal();
    let nonce, last, latest, resolved, allowed, assignee, count, loading = false, page, seen;
    const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < 3;
    const markVisible = () => {
      if (!latest || latest === seen || !dialog.open || document.hidden || !atEnd() || !list.children.length) return;
      seen = latest;
      window.glitnirHost.discussion({...params,action:'seen',latest}).then(sync).catch(()=>{ seen = null; });
    };
    list.onscroll = markVisible;
    const params = {token:target.token,revision:target.revision,name,index};
    updateThread = rows => {
      if (!rows) { latest = undefined; return; }
      markVisible();
      const row = rows.find(item=>item.idx===index);
      if (loading) return;
      if (!row || row.total < count || row.allowed !== allowed) {
        if (row || latest || count) {
          list.replaceChildren();
          void load(0,undefined,undefined,true);
        }
        return;
      }
      if (page) return;
      const changed = row.latest !== latest || Boolean(row.resolved) !== resolved || row.assignee !== assignee || row.total !== count;
      if (!changed) return;
      if (!atEnd() && row && row.allowed === allowed) {
        status.textContent = 'Discussion updated. Refresh to see the latest comments.';
        return;
      }
      void load(0,undefined,undefined,true);
    };
    async function load(before = 0, text, action, background = false) {
      if (loading) return;
      loading = true;
      if (!background) status.textContent = text ? 'Posting…' : 'Loading…';
      for (const control of dialog.querySelectorAll('button:not([data-close]),textarea')) {
        if (!background || control !== draft) control.disabled = true;
      }
      if (text && text !== last) { last = text; nonce = crypto.randomUUID(); }
      try {
        const result = await window.glitnirHost.discussion({...params,before,text,nonce,action,latest,assignee:action==='assign'?el('[name=assignee]').value:undefined});
        if (shared !== target || !dialog.open || el('form').onsubmit !== submit) return;
        latest = result.latest;
        resolved = Boolean(result.resolved);
        page = before;
        allowed = result.allowed;
        count = result.total;
        assignee = result.assignee || '';
        const select = el('[name=assignee]'), mention = el('#mention');
        const options = () => (result.participants || []).map(h=>new Option('@'+h+(h===result.me?' (you)':''),h));
        select.replaceChildren(new Option('Unassigned',''),...(result.reviewers || []).map(h=>new Option('@'+h+(h===result.me?' (you)':''),h)));
        select.value = assignee;
        mention.replaceChildren(new Option('@ Mention',''),...options());
        mention.onchange = () => {
          if (!mention.value) return;
          draft.setRangeText(' @'+mention.value+' ',draft.selectionStart,draft.selectionEnd,'end');
          mention.value='';
          draft.focus();
        };
        el('[data-assign]').onclick = () => load(0,undefined,'assign');
        el('#thread-title').textContent = resolved && !before ? 'Discussion · Resolved' : 'Discussion';
        const control = el('[data-resolve]');
        control.hidden = Boolean(before) || !result.allowed || !latest;
        control.textContent = resolved ? 'Reopen discussion' : 'Resolve discussion';
        control.onclick = () => load(0,undefined,resolved ? 'reopen':'resolve');
        if (text) { draft.value = ''; last = null; }
        list.replaceChildren();
        for (const comment of result.comments) {
          const article = document.createElement('article');
          const author = document.createElement('strong');
          author.textContent = (comment.mine ? 'You' : comment.author)+' · '+new Date(comment.time*1000).toLocaleString()+
            (comment.origin && comment.origin!==target.revision?' · From revision '+comment.origin.slice(0,12):'');
          const message = document.createElement('p');
          message.textContent = comment.text;
          article.append(author,message); list.append(article);
        }
        el('pre').textContent = result.statement || 'No saved statement.';
        const current = wb?.UI.data.project_claims?.[index];
        const changed = wb && (current?.name !== name || (current.type || '') !== result.statement);
        status.textContent = changed ? 'The current statement differs. This discussion is about the saved statement.' :
          result.comments.length ? '' : 'No comments yet.';
        el('[data-older]').hidden = !result.older;
        el('[data-older]').onclick = () => load(result.older);
        el('[data-refresh]').textContent = before ? 'Latest comments' : 'Refresh';
        if (changed) control.hidden = true;
        el('.assignment').hidden = control.hidden;
        el('form').hidden = Boolean(before) || !result.allowed || changed;
        list.scrollTop = list.scrollHeight;
        markVisible();
        if (action) void sync();
      } catch {
        if (el('form').onsubmit === submit) {
          el('.assignment').hidden = true;
          el('[data-resolve]').hidden = true;
          el('[data-older]').hidden = true;
          el('form').hidden = true;
          list.replaceChildren();
          status.textContent = 'Discussion unavailable. Check your access and the saved notebook, then refresh.';
        }
      } finally {
        loading = false;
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
  if (!wb) {
    const saved = document.createElement('button');
    saved.type = 'button';
    saved.textContent = 'Open saved claim in browser';
    el('details').after(saved);
    window.openProjectThread = (row,project) => {
      saved.onclick = () => window.glitnirHost.openClaim({token:row.token,index:row.idx}).catch(()=>{
        el('[role=status]').textContent = 'Unable to open the saved claim.';
      });
      const names = [];
      names[row.idx] = row.claim;
      shared = {project:project.project,login:project.login,names,revision:row.revision,token:row.token};
      open(row.idx);
      el('.thread-label').textContent = row.notebook+' · '+row.claim+' · Revision '+row.revision.slice(0,12);
    };
    return;
  }
  (wb.inspectorExtensions ??= []).push({
    render(claim) {
      if (!shared || shared.sha !== wb.UI.data.sha256 || wb.linkedPath()) return '';
      const index = shared.names.indexOf(claim.name);
      if (index < 0 || shared.names.lastIndexOf(claim.name) !== index) return '';
      return '<div class="insp-section"><button class="secondary" data-act="claim-discussion" data-index="'+index+'">Discuss claim</button> <button class="secondary" data-act="claim-link" data-index="'+index+'">Claim link</button></div>';
    },
    action(button) {
      if (shared && button.dataset.act === 'claim-link') {
        const input = document.createElement('input');
        input.readOnly = true;
        input.setAttribute('aria-label','Claim link');
        input.value = shared.site+'/account/odin/projects/'+shared.project+'/notebooks/'+shared.revision+'#claim-'+button.dataset.index;
        button.replaceWith(input);
        input.focus();
        input.select();
        return true;
      }
      if (button.dataset.act !== 'claim-discussion') return false;
      if (shared) open(Number(button.dataset.index));
      return true;
    },
  });
})();
