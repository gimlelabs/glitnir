// The regular notebook renderer owns the theorem, the check action and all evidence.
(() => {
  function verified(data) {
    const [claim] = data?.project_claims || [];
    return !!(data?.preview?.mode === 'project' && !data.error && !data.project_withheld &&
      data.checking?.length === 0 && data.preview.freshness?.status !== 'checking' &&
      data.preview.freshness?.status !== 'unavailable' &&
      !data.preview.check?.message?.includes('Results could not be saved') &&
      (!data.preview.check || data.preview.check.status === 'checked_snapshot') && data.project_claims?.length === 1 &&
      claim?.name === 'odd_sum_even' && claim.status === 'checked' &&
      claim.current === true && !claim.not_rechecked);
  }
  if (typeof document === 'undefined') { module.exports = {verified}; return; }
  const hash = document.querySelector('meta[name="starter-source"]').content;
  const doc = document.getElementById('doc');
  const body = document.body;
  let snapshot, dismissed = false;
  const full = document.createElement('button');
  full.textContent = 'Full notebook';
  full.className = 'secondary starter-full';
  full.hidden = true;
  const toolbar = document.querySelector('.bar-right');
  toolbar.insertBefore(full, toolbar.querySelector('.gimle-account'));
  const verdict = document.createElement('div');
  verdict.className = 'starter-verdict';
  verdict.setAttribute('role', 'status');
  verdict.textContent = 'Lean verified that any two odd natural numbers add up to an even number.';
  const dots = document.createElement('div');
  dots.className = 'starter-pairs';
  dots.setAttribute('role', 'img');
  dots.setAttribute('aria-label', 'Five blue dots and three gold dots make four pairs. The last pair has one of each colour.');
  const group = pairs => pairs.split(' ').map(pair =>
    '<span>' + [...pair].map(color => '<i class="' + color + '"></i>').join('') + '</span>').join('');
  dots.innerHTML = group('bb bb b') + ' + ' + group('oo o') + ' → ' + group('bb bb oo bo');

  function update() {
    const active = !dismissed && snapshot?.sha256 === hash && doc.dataset.sourceHash === hash &&
      !snapshot.error && snapshot.preview?.mode === 'project' && ['doc','source'].includes(body.dataset.view);
    body.classList.toggle('starter', active);
    full.hidden = !active;
    const dark = body.matches('.vscode-dark,.vscode-high-contrast:not(.vscode-high-contrast-light)');
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const current = active && !body.classList.contains('unsaved-lean') && verified(snapshot);
    body.classList.toggle('starter-current', current);
    if (!active) { dots.remove(); verdict.remove(); return; }
    const intro = doc.querySelector('.prose p');
    if (intro && intro.nextElementSibling !== dots) intro.after(dots);
    const lesson = doc.querySelector('.cellwrap:last-child .prose');
    if (current && lesson && lesson.firstElementChild !== verdict) lesson.prepend(verdict);
    if (!current) verdict.remove();
  }
  full.onclick = () => { dismissed = true; update(); document.getElementById('check-project').focus(); };
  document.addEventListener('glitnir-snapshot', event => { snapshot = event.detail; queueMicrotask(update); });
  for (const name of ['source','environment','records']) {
    document.addEventListener('glitnir-' + name + '-changed', () => { snapshot = undefined; update(); });
  }
  const observer = new MutationObserver(update);
  observer.observe(doc, {childList:true, attributes:true, attributeFilter:['data-source-hash']});
  observer.observe(body, {attributes:true, attributeFilter:['data-view','class']});
})();
