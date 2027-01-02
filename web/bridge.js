// The local browser host can read only the embedded revision.
(() => {
  'use strict';
  const {snapshot, trace: saved, repository} = JSON.parse(document.getElementById('revision').textContent);
  // Recorded steps are annotations on exactly this source, never live Lean results.
  function matchingTrace(trace) {
    if (snapshot.preview?.recorded !== true || trace?.freshness?.status !== 'recorded' ||
        !/^[0-9a-f]{64}$/.test(snapshot.sha256) || trace.source_sha256 !== snapshot.sha256 ||
        !['ready','partial'].includes(trace.status) || typeof trace.id !== 'string' ||
        !Array.isArray(trace.nodes) || !trace.nodes.length) return false;
    const strings = values => Array.isArray(values) && values.every(value => typeof value === 'string');
    if (!strings(trace.errors) || !strings(trace.warnings) ||
        (trace.explanations != null && (!Array.isArray(trace.explanations) || trace.explanations.some(e=>!e || typeof e !== 'object')))) return false;
    const source = snapshot.cells.map(cell => cell.text).join('');
    const encoder = new TextEncoder();
    const lines = source.split('\n'), offsets = [0];
    for (const line of lines) offsets.push(offsets.at(-1) + line.length + 1);
    const point = p => Number.isSafeInteger(p?.line) && p.line > 0 && p.line <= lines.length &&
      Number.isSafeInteger(p.character) && p.character >= 0 && p.character <= lines[p.line-1].length
      ? offsets[p.line-1] + p.character : -1;
    const positions = new Map();
    for (const [id,node] of trace.nodes.entries()) {
      if (node?.id !== id || typeof node.kind !== 'string' || typeof node.declaration !== 'string' ||
          typeof node.text !== 'string' || !strings(node.before) || !strings(node.after) ||
          !Number.isSafeInteger(node.start) || !Number.isSafeInteger(node.end) || node.start < 0 || node.end <= node.start) return false;
      if (node.parent != null) {
        const parent = trace.nodes[node.parent];
        if (!Number.isSafeInteger(node.parent) || node.parent >= id || !parent ||
            parent.start > node.start || parent.end < node.end) return false;
      }
      if ('before_ids' in node || 'after_ids' in node) {
        if (!strings(node.before_ids) || !strings(node.after_ids) ||
            node.before_ids.length !== node.before.length || node.after_ids.length !== node.after.length) return false;
      }
      const start = point(node.range?.start), end = point(node.range?.end);
      if (start < 0 || end <= start || end-start !== node.text.length || !source.startsWith(node.text,start)) return false;
      if ((positions.has(start) && positions.get(start) !== node.start) ||
          (positions.has(end) && positions.get(end) !== node.end)) return false;
      positions.set(start,node.start);
      positions.set(end,node.end);
    }
    // Lean offsets are UTF-8 bytes. Editor columns count UTF-16 code units.
    let previous = 0, bytes = 0;
    for (const offset of [...positions.keys()].sort((a,b)=>a-b)) {
      bytes += encoder.encode(source.slice(previous,offset)).length;
      if (positions.get(offset) !== bytes) return false;
      previous = offset;
    }
    return true;
  }
  const trace = matchingTrace(saved) ? saved : null;
  // Resolve names after the shared parser loads. A recording may predate
  // the first saved check, so a cell need not have an explicit claim tag.
  const declarations = new Map();
  function recordedTrace(digest, name) {
    if (!trace || digest !== snapshot.sha256) return null;
    if (!declarations.has(name)) {
      const range = window.glitnirWorkbench.sourceClaimRanges(snapshot.cells,true).get(name);
      const nodes = range && trace.nodes.filter(node => node.declaration === name &&
        range.start <= node.range.start.line && node.range.end.line <= range.end);
      declarations.set(name,nodes?.length ? {...trace,nodes} : null);
    }
    return declarations.get(name);
  }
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
    recordedTrace,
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
    const open = (openDiscussion, proof = false) => parent.postMessage({openDiscussion,proof},location.origin);
    const badges = !desktop && window.claimActivity(claims.map(c=>c.name),()=>true,index=>{
      open(index,wb.UI.mode === 'graph' && wb.UI.overview?.name === claims[index].name);
    });
    if (!desktop) window.addEventListener('message', event => {
      if (event.source !== parent || event.origin !== location.origin) return;
      if (Number.isSafeInteger(event.data?.selectClaim)) {
        back = {index:event.data.selectClaim, proof:event.data.proof === true};
        if (wb.UI.data) selectTarget();
      }
      if (Array.isArray(event.data?.activity)) badges.update(event.data.activity);
      if (event.data?.activityUnavailable) badges.unavailable();
    });
    const match = /^#(claim|proof)-(\d{1,9})$/.exec(location.hash);
    let back = desktop ? {index:desktop.index,proof:desktop.proof==='1'}
      : match && {index:match[2],proof:match[1]==='proof'};
    function selectTarget() {
      if (!back) return;
      const {index,proof} = back;
      const claim = claims[Number(index)];
      back = null;
      if (!claim || claims.filter(c=>c.name===claim.name).length !== 1) {
        document.querySelector('.header-status-row span').textContent = 'Claim unavailable in this revision.';
        return;
      }
      // Finish the initial render before moving focus to the linked claim.
      requestAnimationFrame(()=>{
        if (proof && wb.openRecordedProof(claim.name)) return;
        wb.UI.readingMode = false;
        wb.UI.mode = 'doc';
        wb.select(claim.name,true,true,true);
      });
    }
    function claimIndex(name) {
      const index = claims.findIndex(c => c.name === name);
      return index === claims.findLastIndex(c => c.name === name) ? index : -1;
    }
    function links(name, proof) {
      const index = claimIndex(name);
      if (index < 0) return '';
      const attrs = `data-index="${index}" data-view="${proof ? 'proof' : 'claim'}"`;
      const discuss = desktop ? '' : `<button class="secondary" data-act="claim-discussion" ${attrs}>Discuss claim</button>`;
      return `<div class="insp-section">${discuss} <button class="secondary" data-act="claim-link" ${attrs}>${proof ? 'Proof' : 'Claim'} link</button></div>`;
    }
    wb.proofLinks = name => links(name,true);
    if (!desktop) wb.onProofSelected = name => {
      const index = claimIndex(name);
      if (index >= 0) parent.postMessage({readingClaim:index,proof:true}, location.origin);
    };
    (wb.inspectorExtensions ??= []).push({
      render: claim => links(claim.name,false),
      action(button) {
        const proof = button.dataset.view === 'proof';
        if (button.dataset.act === 'claim-link') {
          const field = document.createElement('input');
          field.type = 'text';
          field.readOnly = true;
          field.setAttribute('aria-label',proof ? 'Proof link' : 'Claim link');
          field.value = base+(proof ? '#proof-' : '#claim-')+button.dataset.index;
          field.addEventListener('focus',()=>field.select());
          button.replaceWith(field);
          field.focus();
          field.select();
          return true;
        }
        if (desktop || button.dataset.act !== 'claim-discussion') return false;
        open(Number(button.dataset.index),proof);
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
