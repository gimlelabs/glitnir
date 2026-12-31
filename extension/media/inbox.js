(() => {
  const vscode = acquireVsCodeApi();
  let serial = 0, page = 1, view = 'open', busy = false, previous;
  const requests = new Map();
  function request(kind,body) {
    return new Promise((resolve,reject)=>{
      const id = ++serial;
      requests.set(id,{resolve,reject});
      vscode.postMessage({id,kind,body});
    });
  }
  window.addEventListener('message',({data})=>{
    const pending = requests.get(data.id);
    if (!pending) return;
    requests.delete(data.id);
    if (data.error) pending.reject(new Error('Discussion unavailable.'));
    else pending.resolve(data.result);
  });
  window.glitnirHost = {openClaim:body=>request('open',body),discussion:body=>request('thread',body)};
  const el = selector=>document.querySelector(selector);
  const rows = el('#rows');
  const tabs = [...document.querySelectorAll('[data-view]')];
  function render(data) {
    el('#project').textContent = (data.name || 'Shared project')+' · '+data.project.slice(0,8)+' · '+data.login;
    for (const tab of tabs) {
      const key = tab.dataset.view;
      tab.textContent = (key==='assigned'?'Assigned to me':key[0].toUpperCase()+key.slice(1))+'  '+data.counts[key];
      tab.setAttribute('aria-pressed',String(key===view));
    }
    el('#prev').hidden = page===1;
    el('#next').hidden = !data.more;
    el('#status').textContent = data.items.length ? '' : 'No conversations in this view.';
    const signature = JSON.stringify([view,page,data.items]);
    if (signature===previous) return;
    previous=signature;
    const focus = document.activeElement?.dataset.token;
    rows.replaceChildren();
    for (const row of data.items) {
      const button = document.createElement('button');
      button.dataset.token = row.token;
      button.innerHTML = '<strong></strong><b></b><small></small><span></span>';
      const [name,state,source,preview] = button.children;
      name.textContent=row.claim;
      state.textContent=(row.resolved?'Resolved':'Open')+(row.unread?' · '+row.unread+' unread':'');
      source.textContent=row.notebook+' · '+row.revision.slice(0,12)+' · '+new Date(row.posted*1000).toLocaleString()+
        (row.assignee?' · @'+row.assignee:'')+(row.mentions?' · Mentioned you':'');
      preview.textContent=row.preview;
      button.onclick=()=>window.openProjectThread(row,data);
      rows.append(button);
      if (focus===row.token) button.focus({preventScroll:true});
    }
  }
  async function refresh() {
    if (busy || document.hidden) return;
    busy=true;
    const filter={view,page};
    try {
      const result=await request('list',filter);
      if (filter.view===view && filter.page===page) {
        if (!result.items.length && page>1) page=Math.max(1,Math.ceil(result.counts[view]/20));
        else render(result);
      }
    } catch {
      rows.replaceChildren();
      previous=undefined;
      el('#status').textContent='Discussions unavailable. Check your access. Retrying…';
      for (const tab of tabs) tab.textContent=tab.dataset.view;

    } finally {
      busy=false;
      if (filter.view!==view || filter.page!==page) void refresh();
    }
  }
  function select(key,n) {
    view=key;
    page=Math.max(n,1);
    el('#prev').hidden = el('#next').hidden = true;
    previous=undefined;
    rows.replaceChildren();
    el('#status').textContent='Loading…';
    void refresh();
  }
  for (const tab of tabs) tab.onclick=()=>select(tab.dataset.view,1);
  el('#prev').onclick=()=>select(view,page-1);
  el('#next').onclick=()=>select(view,page+1);
  document.querySelector('dialog').addEventListener('close',refresh);
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,5000);
  void refresh();
})();
