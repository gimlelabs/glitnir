// The local browser host can read only the embedded revision.
(() => {
  'use strict';
  const {snapshot, trace} = JSON.parse(document.getElementById('revision').textContent);
  const label = document.createElement('span');
  const revision = location.pathname.match(/\/notebooks\/([0-9a-f]{64})(?:\/reader)?$/)?.[1];
  label.textContent = revision ? 'Read only · Revision ' + revision.slice(0, 12)
    : 'Read only · Source ' + snapshot.sha256.slice(0, 8);
  label.title = 'Source SHA-256 · ' + snapshot.sha256;
  document.querySelector('.bar-right').prepend(label);
  const status = document.createElement('span');
  status.textContent = trace
    ? 'Saved results · Not rechecked here'
    : 'No proof steps saved for this source. Use Source to read the proof.';
  document.querySelector('.header-status-row').prepend(status);
  document.body.classList.toggle('no-recording', !trace);
  window.glitnirHost = {
    async fetch(path, options = {}) {
      if ((options.method || 'GET') !== 'GET') return new Response(null, {status: 405});
      if (path === '/api/notebook') return Response.json(snapshot);
      if (path === '/api/proof/trace' && trace) return Response.json(trace);
      return new Response(null, {status: 404});
    },
    openSource({range, index}) {
      const line = snapshot.cells.find(cell => cell.index === index)?.start || 1;
      window.glitnirWorkbench.showSourceLines(range?.start || line, range?.end || line);
    }
  };
})();

// Only an authenticated deployment has an account route. Offline builds stay inert.
if (/^\/account\/odin\/projects\/[a-f0-9-]{36}\/notebooks\/[a-f0-9]{64}\/reader$/.test(location.pathname)) {
  window.addEventListener('DOMContentLoaded', () => {
    const wb = window.glitnirWorkbench;
    const claims = JSON.parse(document.getElementById('revision').textContent).snapshot.project_claims;
    if (!Array.isArray(claims)) return;
    const open = openDiscussion => parent.postMessage({openDiscussion},location.origin);
    const badges = window.claimActivity(claims.map(c=>c.name),()=>true,open);
    window.addEventListener('message', event => {
      if (event.source !== parent || event.origin !== location.origin) return;
      if (Array.isArray(event.data?.activity)) badges.update(event.data.activity);
      if (event.data?.activityUnavailable) badges.unavailable();
    });
    let back = /^#claim-(\d+)$/.exec(location.hash);
    (wb.inspectorExtensions ??= []).push({
      render(claim) {
        const index = claims.findIndex(c => c.name === claim.name);
        if (index < 0 || claims.findLastIndex(c => c.name === claim.name) !== index) return '';
        return '<div class="insp-section"><button class="secondary" data-act="claim-discussion" data-index="'+index+'">Discuss claim</button></div>';
      },
      action(button) {
        if (button.dataset.act !== 'claim-discussion') return false;
        open(Number(button.dataset.index));
        return true;
      },
      select() {
        if (!back) return;
        const claim = claims[Number(back[1])];
        back = null;
        if (claim) wb.select(claim.name,true,true);
      },
    });
    if (wb.UI.data) {
      wb.render({inspectorOnly:true});
      wb.inspectorExtensions.at(-1).select();
    }
  });
}
