// The local browser host can read only the embedded revision.
(() => {
  'use strict';
  const {snapshot, trace, repository} = JSON.parse(document.getElementById('revision').textContent);
  const desktopLink = document.querySelector('meta[name="glitnir-desktop-link"]');
  const label = document.createElement('span');
  const revision = desktopLink?.dataset.revision || location.pathname.match(/\/notebooks\/([0-9a-f]{64})(?:\/reader)?$/)?.[1];
  label.textContent = revision ? 'Read only · Revision ' + revision.slice(0, 12)
    : 'Read only · Source ' + snapshot.sha256.slice(0, 8);
  if (repository && typeof repository.path === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(repository.commit)) {
    label.textContent = 'Read only · '+repository.path+' @ '+repository.commit.slice(0,12);
    label.title = 'Shared Git commit '+repository.commit+' · Snapshot '+revision;
  } else label.title = 'Source SHA-256 · ' + snapshot.sha256;
  document.querySelector('.bar-right').prepend(label);
  const status = document.createElement('span');
  status.textContent = trace
    ? 'Saved results · Not rechecked here'
    : 'No proof steps saved for this source. Use Source to read the proof.';
  document.querySelector('.header-status-row').prepend(status);
  window.glitnirDesktopLink = desktopLink?.dataset;
  window.glitnirHost = {
    capabilities: Object.freeze({edit:false, runLean:false, localAssets:false, recording:!!trace}),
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
if (window.glitnirDesktopLink || /^\/account\/odin\/projects\/[a-f0-9-]{36}\/notebooks\/[a-f0-9]{64}\/reader$/.test(location.pathname)) {
  window.addEventListener('DOMContentLoaded', () => {
    const wb = window.glitnirWorkbench;
    const claims = JSON.parse(document.getElementById('revision').textContent).snapshot.project_claims;
    if (!Array.isArray(claims)) return;
    const desktop = window.glitnirDesktopLink;
    const base = desktop ? decodeURIComponent(desktop.base) : location.origin + location.pathname.slice(0,-7);
    const open = openDiscussion => parent.postMessage({openDiscussion},location.origin);
    const badges = !desktop && window.claimActivity(claims.map(c=>c.name),()=>true,open);
    if (!desktop) window.addEventListener('message', event => {
      if (event.source !== parent || event.origin !== location.origin) return;
      if (Number.isSafeInteger(event.data?.selectClaim)) {
        back = [null,event.data.selectClaim];
        if (wb.UI.data) selectTarget();
      }
      if (Array.isArray(event.data?.activity)) badges.update(event.data.activity);
      if (event.data?.activityUnavailable) badges.unavailable();
    });
    let back = desktop ? [null,desktop.index] : /^#claim-(\d+)$/.exec(location.hash);
    function selectTarget() {
      if (!back) return;
      const claim = claims[Number(back[1])];
      back = null;
      if (!claim || claims.filter(c=>c.name===claim.name).length !== 1) {
        document.querySelector('.header-status-row span').textContent = 'Claim unavailable in this revision.';
        return;
      }
      // Finish the initial render before moving focus to the linked claim.
      requestAnimationFrame(()=>{
        wb.UI.readingMode = false;
        wb.UI.mode = 'doc';
        wb.select(claim.name,true,true,true);
      });
    }
    (wb.inspectorExtensions ??= []).push({
      render(claim) {
        const index = claims.findIndex(c => c.name === claim.name);
        if (index < 0 || claims.findLastIndex(c => c.name === claim.name) !== index) return '';
        const discuss = desktop ? '' : `<button class="secondary" data-act="claim-discussion" data-index="${index}">Discuss claim</button>`;
        return `<div class="insp-section">${discuss} <button class="secondary" data-act="claim-link" data-index="${index}">Claim link</button></div>`;
      },
      action(button) {
        if (button.dataset.act === 'claim-link') {
          const field = document.createElement('input');
          field.type = 'text';
          field.readOnly = true;
          field.setAttribute('aria-label','Claim link');
          field.value = base+'#claim-'+button.dataset.index;
          field.addEventListener('focus',()=>field.select());
          button.replaceWith(field);
          field.focus();
          field.select();
          return true;
        }
        if (desktop || button.dataset.act !== 'claim-discussion') return false;
        open(Number(button.dataset.index));
        return true;
      },
      select: selectTarget,
    });
    if (wb.UI.data) {
      wb.render({inspectorOnly:true});
      wb.inspectorExtensions.at(-1).select();
    }
  });
}
