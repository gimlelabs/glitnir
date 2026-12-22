// The local browser host can read only the embedded revision.
(() => {
  'use strict';
  const {snapshot, trace} = JSON.parse(document.getElementById('revision').textContent);
  const label = document.createElement('span');
  const revision = location.pathname.match(/\/notebooks\/([0-9a-f]{64})$/)?.[1];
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
