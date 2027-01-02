// Review navigation and keyboard controls for the VS Code preview.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const app = document.querySelector('.app');
  if (!app || !window.glitnirHost) return;
  app.tabIndex = -1;
  const host = window.glitnirHost;
  let snapshot, sha, selected = null, dirty = false, helpFocus, pendingReveal;
  const nav = document.createElement('nav');
  nav.className = 'review-nav'; nav.setAttribute('aria-label', 'Review navigation');
  nav.innerHTML = `<label id="review-filter-label">Show <select id="review-filter" aria-label="Claims to review"><option value="attention">Needs attention</option><option value="all">All claims</option></select></label>
    <details id="review-queue"><summary id="review-queue-summary"></summary><div id="review-items" aria-label="Items to review"></div></details>
    <div class="review-controls"><button class="secondary" id="review-previous">Previous <kbd>p</kbd></button><span id="review-position" role="status"></span></div>`;
  const next = $('next-unresolved') || document.createElement('button');
  next.id = 'next-unresolved'; next.className = 'secondary'; next.innerHTML = 'Next <kbd>n</kbd>'; next.hidden = false;
  const navigation = nav.querySelector('.review-controls');
  navigation.append(next);
  const activity = app.querySelector('.live-bar');
  activity.prepend(nav);
  $('notebook-view-options').querySelector('.notebook-preferences').prepend($('review-filter-label'));
  const queueMenu = $('review-queue');
  const queueSummary = $('review-queue-summary');
  function closeQueue() { queueMenu.open = false; queueSummary.focus({preventScroll: true}); }
  document.addEventListener('click', event => { if (!queueMenu.contains(event.target)) queueMenu.open = false; });
  queueMenu.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeQueue(); }
    else if (event.key.length === 1) event.stopPropagation();
  });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
    document.documentElement.style.setProperty('--review-offset', `${activity.getBoundingClientRect().height + 12}px`);
  }).observe(activity);
  // The renderer draws the shortcut list (one source for every listing); this
  // layer adds only its own setting.
  const help = $('keys');
  const setting = document.createElement('label');
  setting.innerHTML = '<input id="review-letter-keys" type="checkbox" checked> Enable single-letter shortcuts in this notebook';
  $('keys-foot').prepend(setting);
  help.querySelector('.dialog').setAttribute('aria-labelledby', 'keys-title');
  const labels = {checked: 'Checked', refuted: 'Refuted', conditional: 'Conditional', stale: 'Out of date', unknown: 'Unknown', failed: 'Failed', open: 'Open goal'};
  function currentCell() { return snapshot?.cells?.find(c => c.index === selected); }
  function project() { return snapshot?.preview?.mode === 'project'; }
  // A saved project result needs attention unless it is kernel checked and
  // current: out of date, not compared, not rechecked, containing sorry or
  // resting on additional assumptions.
  const needsAttention = saved => saved.status !== 'checked' || saved.current !== true || saved.not_rechecked === true;
  // Where the last check of this saved file stopped at a failing command
  // (not a requested check through a claim), as a place to review.
  function stoppedCell() {
    const withheld = snapshot?.project_withheld;
    if (!withheld || withheld.stale || !Number.isSafeInteger(withheld.from_line)) return null;
    if (Number.isSafeInteger(withheld.through_line) && withheld.from_line === withheld.through_line + 1) return null;
    return (snapshot.cells || []).find(c => c.start <= withheld.from_line && withheld.from_line <= c.end) || null;
  }
  function cells() {
    if (project()) {
      const saved = new Map((snapshot.project_claims || []).map(c => [c.name, c]));
      const stopped = stoppedCell();
      return (snapshot.cells || []).filter(c => c === stopped || (c.claim && saved.has(c.claim) && needsAttention(saved.get(c.claim))));
    }
    const claims = snapshot?.claims || [];
    const names = new Set(claims.filter(c => $('review-filter').value === 'all' || !['checked', 'refuted'].includes(c.status) || snapshot.check_errors?.[c.name]).map(c => c.name));
    return (snapshot?.cells || []).filter(c => c.kind === 'claim' && names.has(c.id));
  }
  function reviewReason(cell) {
    if (cell === stoppedCell()) return `Checking stopped: ${snapshot.project_withheld.message || 'Lean command failed'}`;
    if (!project()) {
      const claim = snapshot.claims.find(c => c.name === cell.id);
      return snapshot.check_errors?.[cell.id] || claim?.reason || labels[claim?.status] || 'Needs review';
    }
    const saved = snapshot.project_claims.find(c => c.name === cell.claim);
    const reasons = [];
    if (saved.current === false) reasons.push('Out of date');
    else if (saved.current !== true) reasons.push(saved.input_verification_message ? 'Inputs unverified' : 'Not compared');
    if (saved.not_rechecked) reasons.push('Not rechecked');
    if (saved.status !== 'checked') reasons.push(({admitted: 'Contains sorry', assumptions: 'Additional assumptions'})[saved.status] || labels[saved.status] || 'Not checked');
    return reasons.join(' · ');
  }
  function updateQueue(queue) {
    queueMenu.hidden = !queue.length;
    if (queueMenu.hidden) queueMenu.open = false;
    queueSummary.textContent = `${project() || $('review-filter').value !== 'all' ? 'Needs review' : 'All claims'} · ${queue.length} ${queue.length === 1 ? 'item' : 'items'}`;
    // Keep focused list buttons intact during polling and selection updates.
    const signature = JSON.stringify(queue.map(cell => [cell.index, cell.claim || cell.id, reviewReason(cell)]));
    if ($('review-items').dataset.signature !== signature) {
      const hadFocus = $('review-items').contains(document.activeElement);
      $('review-items').dataset.signature = signature;
      $('review-items').replaceChildren(...queue.map(cell => {
        const button = document.createElement('button');
        button.type = 'button'; button.dataset.index = cell.index;
        const name = document.createElement('span');
        name.textContent = cell.claim || cell.id || `Line ${cell.start}`;
        const reason = document.createElement('span'); reason.className = 'review-item-reason';
        reason.textContent = reviewReason(cell);
        button.append(name, reason);
        button.onclick = () => { if (!dirty) { closeQueue(); reveal(cell); } };
        return button;
      }));
      if (hadFocus && !nav.hidden) closeQueue();
    }
    for (const button of $('review-items').children) {
      button.disabled = dirty;
      if (Number(button.dataset.index) === selected) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  }
  function update() {
    const focused = document.activeElement;
    const queue = cells();
    nav.hidden = !snapshot || !!snapshot.error || (!queue.length && (project() || $('review-filter').value !== 'all'));
    activity.hidden = nav.hidden;
    if (nav.hidden && nav.contains(focused)) document.querySelector('[data-mode="doc"]').focus({preventScroll: true});
    updateQueue(queue);
    $('review-filter-label').hidden = project();
    const previous = $('review-previous');
    previous.disabled = dirty || !queue.some(c => selected === null || c.index < selected);
    next.disabled = dirty || !queue.some(c => selected === null || c.index > selected);
    const index = queue.findIndex(c => c.index === selected);
    if (project()) {
      previous.title = 'Previous claim that needs attention (p)';
      next.title = queue.length ? `${queue.length} need attention; next in source order (n)` : 'No claims queued for review';
      $('review-position').textContent = index >= 0 ? `Item ${index + 1} of ${queue.length}` : '';
    } else {
      previous.title = 'Previous matching claim (p)';
      next.title = queue.length ? `${queue.length} matching claims` : 'No matching claims';
      $('review-position').textContent = index >= 0 ? `Claim ${index + 1} of ${queue.length}` : queue.length ? `${queue.length} matching claims` : '';
    }
    $('review-position').hidden = !$('review-position').textContent;
  }
  function reveal(cell) {
    selected = cell.index;
    document.dispatchEvent(new CustomEvent('glitnir-reveal-cell', {detail: {index: cell.index, sha256: sha}}));
    update();
  }
  function move(direction) {
    if (dirty || linkedView()) return;
    const queue = cells();
    const cell = direction > 0 ? queue.find(c => selected === null || c.index > selected) : queue.findLast(c => selected === null || c.index < selected);
    if (cell) reveal(cell);
  }
  const linkedView = () => document.body.classList.contains('glitnir-linked-view');
  const edit = () => host.openSelectedSource();
  $('review-filter').onchange = update;
  $('review-previous').onclick = () => move(-1); next.onclick = () => move(1);
  $('open-source').onclick = edit; $('open-source').title = 'Edit the selected claim in VS Code (e)';
  document.addEventListener('glitnir-snapshot', event => {
    const nextSnapshot = event.detail;
    if (sha && nextSnapshot?.sha256 !== sha) selected = null;
    snapshot = nextSnapshot; sha = snapshot?.sha256;
    if (selected !== null && !currentCell()) selected = null;
    if (selected === null) selected = snapshot?.cells?.find(c => c.kind === (project() ? 'source' : 'claim'))?.index ?? null;
    if (pendingReveal && pendingReveal.sha256 === sha) { const reveal = pendingReveal; pendingReveal = undefined; applySourceReveal(reveal); }
    update();
  });
  function applySourceReveal(message) {
    selected = message.index;
    update();
  }
  window.addEventListener('message', event => {
    const message = event.data;
    if (message.type === 'editorState') {
      dirty = message.dirty;
      window.glitnirWorkbench?.render({inspectorOnly: true});
      update();
    }
    if (message.type === 'revealCell') {
      if (message.sha256 !== sha) {
        pendingReveal = message;
      } else applySourceReveal(message);
    }
    if (message.type === 'reviewCommand' && !$('project-details-dialog')?.open && (!linkedView() || message.action === 'help')) ({next: () => move(1), previous: () => move(-1), help: helpOpen})[message.action]?.();
  });
  document.addEventListener('click', event => {
    if (event.target.closest('#keys-open')) helpFocus = document.activeElement;
    if (event.target.closest('#keys-close') || event.target === help) queueMicrotask(restoreHelpFocus);
  }, true);
  document.addEventListener('click', event => {
    if (linkedView()) return;
    const link = event.target.closest('[data-act="goto"]'), wrap = event.target.closest('.cellwrap'), row = event.target.closest('#source tr[data-claim]');
    if (link) selected = snapshot?.cells?.find(c => c.id === link.dataset.id)?.index ?? null;
    else if (wrap) selected = Number(wrap.dataset.index);
    else if (row) selected = snapshot?.cells?.find(c => c.id === row.dataset.claim)?.index ?? null;
    if (link || wrap || row) update();
  });
  function helpOpen() { helpFocus = document.activeElement; $('keys-open').click(); }
  function restoreHelpFocus() { (helpFocus?.isConnected && !helpFocus.closest('[hidden]') ? helpFocus : $('keys-open')).focus(); }
  function helpClose() { $('keys-close').click(); restoreHelpFocus(); }
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!help.hidden) {
      if (event.key === 'Escape') { event.preventDefault(); helpClose(); }
      if (event.key === 'Tab') {
        const controls = [...help.querySelectorAll('button,input')].filter(e => !e.disabled);
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
      event.stopImmediatePropagation(); return;
    }
    if (queueMenu.open || event.target.closest('#review-queue,#notebook-view-options')) {
      if (event.key === 'Escape' && queueMenu.open) { event.preventDefault(); event.stopImmediatePropagation(); closeQueue(); }
      else if (event.key !== 'Escape' && event.key.length === 1 && ![' ', 'Enter'].includes(event.key)) event.stopImmediatePropagation();
      return;
    }
    if ($('header-status')?.open || event.target.closest('#header-status')) {
      if (event.key !== 'Escape') event.stopImmediatePropagation();
      return;
    }
    if (!app.contains(event.target) || event.target.isContentEditable || event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) { if ('npejksirg?'.includes(event.key) && event.key.length === 1) event.stopImmediatePropagation(); return; }
    const overlay = [...document.querySelectorAll('.overlay')].some(e => e !== help && !e.hidden);
    if (overlay || $('history')?.open) { if (event.key !== 'Escape') event.stopImmediatePropagation(); return; }
    if (!$('review-letter-keys').checked) { if (event.key.length === 1) event.stopImmediatePropagation(); return; }
    if (linkedView()) {
      // Only help and the renderer's own keys (j/k claims, s source, i inspector)
      // work here; they never touch this review's state for the previewed notebook.
      if (event.key === '?') { event.preventDefault(); event.stopImmediatePropagation(); helpOpen(); }
      else if (event.key.length === 1 && !'jksi'.includes(event.key)) event.stopImmediatePropagation();
      return;
    }
    const actions = {n: () => move(1), p: () => move(-1), e: edit, '?': helpOpen};
    if (actions[event.key]) { event.preventDefault(); event.stopImmediatePropagation(); actions[event.key](); return; }
    if (['j', 'k', 's', 'i'].includes(event.key)) {
      queueMicrotask(() => {
        const sourceMode = document.querySelector('[data-mode="source"]')?.getAttribute('aria-pressed') === 'true';
        const chosen = document.querySelector(sourceMode ? '#source tr[data-selected="true"]' : '.claim[data-selected="true"]');
        if (sourceMode && chosen) selected = snapshot?.cells?.find(c => c.id === chosen.dataset.claim)?.index ?? selected;
        else if (chosen?.closest('.cellwrap')) selected = Number(chosen.closest('.cellwrap').dataset.index);
        update();
      });
    }
  }, true);
  update();
})();

// Compare the saved source with an explicit human review point. The check
// queue above remains independent, including when every proof passes.
(() => {
  if (!window.glitnirHost?.reviewPoint) return;
  const $ = id => document.getElementById(id);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'secondary';
  open.id = 'review-changes';
  open.textContent = 'Changes';
  open.hidden = true;
  $('reading-tools').append(open);
  const dialog = document.createElement('dialog');
  dialog.id = 'changes-dialog';
  dialog.setAttribute('aria-labelledby', 'changes-title');
  dialog.innerHTML = '<header><h2 id="changes-title">Changes since review</h2><button class="secondary">Close</button></header><div id="change-list"></div>';
  document.body.append(dialog);
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onkeydown = event => event.stopPropagation();

  function reviewSnapshot(snapshot) {
    const {sourceClaimRanges, commands, cellEntries, declarationParts} = window.glitnirWorkbench;
    const records = new Map(snapshot.project_claims.map(record => [record.name, record]));
    const claims = new Map();
    const lines = new Map();
    const declarationStarts = new Map();
    for (const cell of snapshot.cells) {
      const entries = cellEntries(cell);
      for (const [line, text] of entries) lines.set(line, text);
      // Fallback navigation skips the docstring and attributes included in a saved range.
      if (cell.kind === 'source' && !cell.claim) {
        for (const {doc, notes, body} of commands(entries)) {
          if (!body.length) continue;
          const line = body[0][0];
          let start = doc[0]?.[0] ?? line;
          for (let i = notes.length - 1; i >= 0; i--) {
            const [number, text] = notes[i];
            if (number !== start - 1 || !/^@\[.*\]\s*$/.test(text)) break;
            start = number;
          }
          if (start !== line) declarationStarts.set(line, start);
        }
      }
    }
    const source = [...lines.values()].join('\n');
    // Range discovery visits recorded claims first, even when they appear later in the file.
    const ranges = [...sourceClaimRanges(snapshot.cells)].sort((a, b) => a[1].start - b[1].start);
    for (const [name, {start, end}] of ranges) {
      const range = {start:declarationStarts.get(start) ?? start, end};
      const text = Array.from({length:range.end - range.start + 1}, (_, i) => lines.get(range.start + i)).join('\n');
      const bodies = commands(cellEntries({start:range.start, text})).filter(command => command.body.length);
      const parts = bodies.length === 1 ? declarationParts(bodies[0]) : {};
      const record = records.get(name);
      const assumptions = record?.axioms?.map(a => a.name).sort();
      const dependencies = record?.uses?.map(use => use.name).sort();
      claims.set(name, {text, ...range, localUses:record?.uses?.filter(use => use.in_notebook).map(use => use.name), ...parts, assumptions, dependencies, status:record?.status, current:record?.current,
        canonical_type_sha256:record?.canonical_type_sha256, statement_environment_sha256:record?.statement_environment_sha256,
        typeHash:record?.type_sha256, kernel:record?.kernel_statement, shortened:record?.kernel_statement_shortened,
        truncated:record?.uses_truncated, skipped:record?.not_rechecked});
      for (let n = range.start; n <= range.end; n++) lines.delete(n);
    }
    return {claims, source, rest:[...lines.values()].join('\n'), sha:snapshot.sha256};
  }

  function reviewChanges(before, after) {
    const changes = [];
    for (const name of new Set([...before.claims.keys(), ...after.claims.keys()])) {
      const old = before.claims.get(name), next = after.claims.get(name);
      const reasons = [];
      if (!old || !next) reasons.push(old ? 'Removed claim' : 'New claim');
      else {
        if (old.head !== next.head) reasons.push('Statement changed');
        if (old.value !== next.value) reasons.push('Proof changed');
        if (!reasons.length && old.text !== next.text) reasons.push('Source or documentation changed');
        for (const field of ['assumptions', 'dependencies']) {
          if (JSON.stringify(old[field]) !== JSON.stringify(next[field])) reasons.push('Recorded ' + field + ' changed');
        }
        if (old.head === next.head) {
          const canonical = old.canonical_type_sha256 !== next.canonical_type_sha256;
          const environment = old.statement_environment_sha256 !== next.statement_environment_sha256;
          if ((canonical || environment) && (!old.canonical_type_sha256 || !next.canonical_type_sha256 ||
              !old.statement_environment_sha256 || !next.statement_environment_sha256)) reasons.push('Statement comparison unavailable');
          else if (canonical) reasons.push('Recorded statement changed');
          else if (environment) reasons.push('Statement environment changed');
          else if (old.typeHash !== next.typeHash || old.kernel !== next.kernel) reasons.push('Statement display changed');
        }
        if (old.truncated !== next.truncated) reasons.push('Dependency coverage changed');
        if (old.status !== next.status || old.skipped !== next.skipped) reasons.push('Last check changed');
      }
      if (reasons.length) changes.push({name, reason:reasons.join(' · '), old, next});
    }
    if (before.rest !== after.rest) changes.push({name:'Other notebook text', reason:'Context, definitions or prose changed', old:{text:before.rest}, next:{text:after.rest}});
    if (before.sha !== after.sha && (!changes.length || JSON.stringify([...before.claims.keys()]) !== JSON.stringify([...after.claims.keys()]))) changes.push({name:'Notebook', reason:'Saved source changed', old:{text:before.source}, next:{text:after.source}});
    return changes;
  }

  // Align identical lines within small edits so two changes don't mark the intervening proof as rewritten.
  function changedLines(left, right) {
    const removed = new Set(), added = new Set();
    let i = 0, j = 0;
    let endLeft = left.length, endRight = right.length;
    while (endLeft && endRight && left[endLeft - 1] === right[endRight - 1]) {
      endLeft--;
      endRight--;
    }
    while (i < endLeft || j < endRight) {
      if (i === endLeft) { added.add(j++); continue; }
      if (j === endRight) { removed.add(i++); continue; }
      if (left[i] === right[j]) { i++; j++; continue; }
      const ahead = (lines, start, end, line) => {
        for (let n = 1; n <= 24 && start + n < end; n++) {
          if (lines[start + n] === line) return n;
        }
        return Infinity;
      };
      const skipLeft = ahead(left, i, endLeft, right[j]), skipRight = ahead(right, j, endRight, left[i]);
      if (skipLeft <= skipRight) removed.add(i++);
      if (skipRight <= skipLeft) added.add(j++);
    }
    // Pair equal runs on both sides so a pure insertion or deletion still
    // leaves context at the corresponding position in the opposite column.
    const before = new Map(), after = new Map();
    i = j = 0;
    while (i < left.length || j < right.length) {
      if (removed.has(i)) { i++; continue; }
      if (added.has(j)) { j++; continue; }
      const start = i, other = j;
      while (i < left.length && j < right.length && !removed.has(i) && !added.has(j)) { i++; j++; }
      if (i === start) break;
      const leading = start || other ? 2 : 0;
      const trailing = i < left.length || j < right.length ? 2 : 0;
      const hidden = i - start - leading - trailing;
      if (hidden >= 4) {
        before.set(start + leading, hidden);
        after.set(other + leading, hidden);
      }
    }
    return {removed, added, before, after};
  }

  function comparison(change, expanded, index, focused = false, savedOnly = false) {
    const {esc} = window.glitnirWorkbench;
    const left = change.old?.text.split('\n') || [], right = change.next?.text.split('\n') || [];
    const {removed, added, before, after} = changedLines(left, right);
    const column = (title, lines, edits, side, folds) => {
      const blocks = [];
      let visible = [];
      const flush = () => {
        if (visible.length) blocks.push('<pre>' + visible.join('') + '</pre>');
        visible = [];
      };
      for (let i = 0; i < lines.length; i++) {
        const count = folds.get(i);
        if (count) {
          flush();
          blocks.push('<details class="change-context"><summary>' + count + ' unchanged lines</summary><pre><span>' +
            esc(lines.slice(i,i+count).join('\n')) + '\n</span></pre></details>');
          i += count - 1;
        } else visible.push(edits.has(i)
          ? '<span class="change-' + side + '">' + (side === 'removed' ? '− ' : '+ ') + esc(lines[i]) + '</span>'
          : '<span>  ' + esc(lines[i]) + '</span>');
      }
      flush();
      return '<section><h4>' + title + '</h4>' + (blocks.join('') || '<p>Absent</p>') + '</section>';
    };
    const evidence = entry => {
      if (!entry) return '<div>Absent</div>';
      const status = entry.status ? entry.status + (entry.skipped ? ' · not rechecked' : entry.current === true ? '' :
        entry.current === false ? ' · out of date' : ' · inputs unverified') : 'No saved check';
      const kernel = entry.kernel ? '<p>Kernel statement' + (entry.shortened ? ' (shortened)' : '') + '</p><pre>' + esc(entry.kernel) + '</pre>' : '';
      const fields = ['assumptions','dependencies'].map(key =>
        '<dt>' + key + '</dt><dd>' + esc(entry[key]?.join(', ') || (entry[key] ? 'None' : 'Unavailable')) + '</dd>').join('');
      return '<div><dl><dt>Last check</dt><dd>' + esc(status) + '</dd>' + fields + '</dl>' +
        (entry.truncated ? '<p>Dependency list shortened</p>' : '') + kernel + '</div>';
    };
    if (savedOnly && change.next) {
      return '<section><h4>Saved source</h4><pre>' + esc(change.next.text) + '</pre></section>' +
        '<div class="change-evidence"><details><summary>Recorded Lean results</summary>' + evidence(change.next) + '</details></div>';
    }
    const tags = change.reason.split(' · ').map(reason => '<span>' + esc(reason.replace(/^Recorded (dependencies|assumptions)/, '$1').replace(/ changed$/, '')) + '</span>').join('');
    const differences = [];
    for (const field of ['dependencies', 'assumptions']) {
      const before = change.old?.[field], after = change.next?.[field];
      if (!before || !after || (field === 'dependencies' && (change.old.truncated || change.next.truncated))) continue;
      const previous = new Set(before), current = new Set(after);
      const label = field === 'dependencies' ? 'dependency' : 'assumption';
      for (const name of previous) if (!current.has(name)) differences.push('− Recorded ' + label + ' · ' + esc(name));
      for (const name of current) if (!previous.has(name)) differences.push('+ Recorded ' + label + ' · ' + esc(name));
    }
    const freshness = entry => !entry?.status ? 'No saved check' : entry.skipped ? 'Not rechecked' :
      entry.current === false ? 'Out of date' : entry.current === true ? 'Current' : 'Inputs unverified';
    const impact = !focused && change.next && (change.next.status || change.old?.status) && window.glitnirWorkbench.canReviewImpact()
      ? '<p class="change-action"><button type="button" class="secondary change-impact" data-index="' + index + '" aria-label="Show impact of ' +
        esc(change.name) + '">Show impact</button> <span role="status">Saved dependencies may predate this edit</span></p>' : '';
    const records = change.old?.status || change.next?.status
      ? '<div class="change-evidence"><p class="muted">Reviewed · ' + freshness(change.old) + ' &nbsp; / &nbsp; Saved · ' + freshness(change.next) + '</p>' + differences.map(item => '<p>' + item + '</p>').join('') +
        '<details><summary>Recorded Lean results</summary><div class="change-columns"><section><h4>Reviewed</h4>' + evidence(change.old) +
        '</section><section><h4>Saved</h4>' + evidence(change.next) + '</section></div></details></div>' : '';
    if (focused) return '<div class="change-columns">' +
      column('Baseline', left, removed, 'removed', before) + column('Saved', right, added, 'added', after) + '</div>' + records;
    return '<details class="change-card"' + (expanded ? ' open' : '') + '><summary><strong>' + esc(change.name) +
      '</strong><span class="change-tags">' + tags + '</span></summary>' + impact + '<div class="change-columns">' +
      column('Reviewed', left, removed, 'removed', before) + column('Saved', right, added, 'added', after) + '</div>' + records + '</details>';
  }

  // Checks can change without an edit to the source under review.
  let recordsVersion = 0;
  document.addEventListener('glitnir-records-changed', () => { recordsVersion++; });

  async function traceChange(button, name, sha, active, openImpact) {
    const requestedVersion = recordsVersion;
    const {UI, canReviewImpact, showReviewImpact} = window.glitnirWorkbench;
    const message = button.nextElementSibling;
    const valid = () => canReviewImpact() && UI.data.sha256 === sha;
    const outdated = 'Notebook changed. Refresh the comparison.';
    if (!valid()) { message.textContent = outdated; return; }
    if (button.hasAttribute('aria-disabled')) return;
    button.setAttribute('aria-disabled', 'true');
    message.textContent = 'Reading saved checks…';
    try {
      const map = await window.glitnirHost.projectImpact({action:'impact', name});
      if (!active()) return;
      if (!valid()) { message.textContent = outdated; return; }
      if (requestedVersion !== recordsVersion) {
        message.textContent = 'Saved checks changed. Open impact again.';
        return;
      }
      if (!map?.nodes?.length) { message.textContent = 'No saved impact available.'; return; }
      message.textContent = 'Saved dependencies may predate this edit';
      openImpact(map, showReviewImpact);
    } catch (error) {
      message.textContent = error.message || 'Could not read saved checks.';
    } finally {
      button.removeAttribute('aria-disabled');
    }
  }

  let version = 0;
  async function load(action = 'read', token, restore) {
    const request = restore ? version : ++version;
    const list = $('change-list');
    if (restore) list.inert = true;
    else list.textContent = 'Loading saved notebook…';
    try {
      const {current, previous, token:identity} = await window.glitnirHost.reviewPoint(action, token);
      if (request !== version || !dialog.open) return;
      if (action !== 'read') return load();
      if (restore && token === identity) {
        list.inert = false;
        restore.focus();
        return;
      }
      const {esc} = window.glitnirWorkbench;
      const changes = previous && reviewChanges(reviewSnapshot(previous.source), reviewSnapshot(current));
      const history = previous?.history.map(item => '<li>' + esc(new Date(item.at).toLocaleString()) + ' · ' + esc(item.sha256.slice(0,12)) + '</li>').join('');
      const storage = 'One saved source copy and its claim data stay in this VS Code workspace, with the last 20 review dates and hashes.';
      list.innerHTML = (previous ? '<p class="review-date">Compared with your review on ' + esc(new Date(previous.history[0].at).toLocaleString()) +
          ' · ' + changes.length + (changes.length === 1 ? ' change' : ' changes') + '</p>' +
          (changes.length ? changes.map((change, index) => comparison(change, changes.length === 1, index)).join('') : '<p>No changes detected.</p>') :
          '<p>Read the saved notebook, then mark it reviewed to compare future edits.</p><p>' + storage + '</p>') +
        '<footer><button class="primary" id="mark-reviewed">Mark notebook reviewed</button><span>Reviewing leaves Lean checks unchanged.</span></footer>' +
        (previous ? '<details class="review-history"><summary>Review history</summary><ol>' + history + '</ol><p>' + storage +
          '</p><button class="secondary" id="forget-review">Clear review history</button></details>' : '');
      for (const button of list.querySelectorAll('.change-impact')) {
        const change = changes[Number(button.dataset.index)];
        button.onclick = () => traceChange(button, change.name, current.sha256,
          () => request === version && dialog.open, (map, show) => {
            dialog.close();
            show(map, () => {
              dialog.showModal();
              void load('read', identity, button);
            });
          });
      }
      $('mark-reviewed').onclick = () => load('save', identity);
      if (previous) $('forget-review').onclick = () => {
        $('forget-review').textContent = 'Confirm clearing local history';
        $('forget-review').onclick = () => load('clear', identity);
      };
    } catch (error) {
      if (request === version) list.textContent = String(error);
    } finally {
      list.inert = false;
    }
  }
  open.onclick = () => { dialog.showModal(); void load(); };
  document.addEventListener('glitnir-snapshot', event => {
    Object.assign(window.glitnirWorkbench, {reviewSnapshot, reviewChanges, changedLines, comparison, traceChange});
    open.hidden = event.detail?.preview?.mode !== 'project';
  });
})();

// An on-demand view of saved Lake project checks. Only the extension resolves file IDs.
(() => {
  const host = window.glitnirHost;
  if (!host?.projectHealth) return;
  const menu = document.getElementById('notebook-view-options');
  const open = document.createElement('button');
  open.id = 'project-health';
  open.type = 'button';
  open.hidden = true;
  open.textContent = 'Project health';
  open.setAttribute('aria-haspopup', 'dialog');
  document.getElementById('inspect-project').before(open);
  const dialog = document.createElement('dialog');
  dialog.id = 'health-dialog';
  dialog.setAttribute('aria-labelledby', 'health-title');
  dialog.innerHTML = '<header><h2 id="health-title">Project health</h2>' +
    '<button class="secondary" id="health-changes">Project changes…</button>' +
    '<button class="secondary" id="health-build">Build project…</button><button class="secondary" id="health-refresh">Refresh</button>' +
    '<button class="secondary" autofocus>Close</button></header><p role="status"></p><section></section>';
  document.body.append(dialog);
  const refresh = dialog.querySelector('#health-refresh');
  function setPending(value) {
    content.inert = value;
    for (const button of dialog.querySelectorAll('header button:not([autofocus])')) button.disabled = value;
  }
  const status = dialog.querySelector('[role="status"]');
  const content = dialog.querySelector('section');
  const labels = {inputs:'Input changed',saved:'Saved',stale:'Source changed',failed:'Check failed',missing:'No record',unreadable:'Unreadable',partial:'Partial check'};
  let version = 0, pending, active = 0, query = '';

  function display({rows, token, limited}) {
    const {esc} = window.glitnirWorkbench;
    const total = key => rows.reduce((count,row) => count + (row[key] ?? 0),0);
    const filters = [
      ['all','All files',rows.length,()=>true],
      ['checked','Checked claims',total('checked'),row=>row.checked],
      ['stale','Stale claims',total('stale'),row=>row.stale],
      ['unverified','Unverified after edit',total('unverified'),row=>row.unverified],
      ['review','Other claims',total('review'),row=>row.review],
      ['failed','Failed files',null,row=>row.state === 'failed'],
      ['gaps','Coverage gaps',null,row=>['partial','unreadable','missing'].includes(row.state)],
    ];
    status.textContent = (limited ? 'Scan incomplete. ' : '') + rows.length + (rows.length === 1 ? ' file' : ' files') +
      ' · Saved results only. Full dependency freshness and unsaved edits are unverified.';
    if (!rows.length) { content.textContent = 'No Lean source files found.'; return; }
    content.innerHTML = '<div class="health-filters">' + filters.map(([key,label,count,match]) =>
      '<button class="secondary" data-health="'+key+'"><strong>'+(count ?? rows.filter(match).length)+'</strong>'+label+'</button>').join('') +
      '</div><input type="search" aria-label="Filter by filename" placeholder="Filter by filename">' +
      '<div class="health-scroll"><table><thead><tr><th>Lean file</th><th>Last check</th><th>Checked</th><th>Stale</th><th>Unverified</th><th>Other</th><th>Action</th></tr></thead><tbody></tbody></table></div>' +
      '<p class="health-count" role="status"></p><p>Stale includes changed source, changed local inputs and claims skipped by a partial check. Unverified after edit means the source through the claim still matches in an edited file. Recheck to confirm it. Other includes admitted proofs and additional assumptions. Files without records have unknown claim counts.</p>';
    const search = content.querySelector('input');
    const buttons = [...content.querySelectorAll('[data-health]')];
    const body = content.querySelector('tbody');
    search.value = query;
    function filter() {
      query = search.value;
      const term = query.toLowerCase();
      const matches = [];
      rows.forEach((row,id)=>{
        if (filters[active][3](row) && row.file.toLowerCase().includes(term)) matches.push(id);
      });
      buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===active)));
      body.innerHTML = matches.slice(0,200).map(id=>{
        const row = rows[id];
        const unknown = ['missing','unreadable'].includes(row.state);
        return '<tr><td><button data-file="'+id+'">'+esc(row.file)+'</button></td><td class="health-'+row.state+'">'+labels[row.state]+'</td>' +
          [row.checked,row.stale,row.unverified ?? 0,row.review].map(n=>'<td>'+(unknown && !n ? '—' : n)+'</td>').join('')+
          '<td><button data-file="'+id+'" data-recheck aria-label="Recheck '+esc(row.file)+'">Recheck</button></td></tr>';
      }).join('');
      content.querySelector('.health-count').textContent = matches.length > 200 ? 'Showing 200 of '+matches.length+' files. Narrow your search.' : matches.length ? matches.length + (matches.length === 1 ? ' matching file' : ' matching files') : 'No matching files.';
      content.querySelector('.health-scroll').scrollTop = 0;
    }
    buttons.forEach((button,i)=>button.onclick = () => {active = i; filter();});
    search.oninput = filter;
    body.onclick = async event => {
      const button = event.target.closest('button[data-file]');
      if (!button || content.inert) return;
      setPending(true);
      const request = version;
      try {
        await host.projectHealth({action:button.hasAttribute('data-recheck')?'recheck':'open',token,id:Number(button.dataset.file)});
        if (request === version) dialog.close();
      } catch (error) {
        if (request === version) status.textContent = error.message;
      } finally {
        if (request === version) {
          setPending(false);
          if (dialog.open) button.focus();
        }
      }
    };
    filter();
  }

  async function scan() {
    const request = ++version;
    const restore = document.activeElement === refresh;
    setPending(true);
    content.replaceChildren();
    status.textContent = 'Reading saved checks…';
    try {
      pending ??= host.projectHealth({action:'scan'}).finally(() => { pending = null; });
      const result = await pending;
      if (request !== version || !dialog.open) return;
      if (result) display(result);
      else status.textContent = 'Scan cancelled.';
    } catch (error) {
      if (request === version) status.textContent = error.message;
    } finally {
      if (request === version) {
        setPending(false);
        if (restore && dialog.open && document.activeElement === document.body) refresh.focus();
      }
    }
  }
  open.onclick = () => { menu.open = false; dialog.showModal(); void scan(); };
  for (const action of ['changes','build']) {
    dialog.querySelector('#health-'+action).onclick = async () => {
      const request = version;
      try {
        setPending(true);
        await host.projectHealth({action});
        if (request === version) dialog.close();
      } catch (error) {
        if (request === version) status.textContent = error.message;
      } finally {
        if (request === version) setPending(false);
      }
    };
  }
  refresh.onclick = scan;
  dialog.querySelector('[autofocus]').onclick = () => dialog.close();
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclose = () => {
    if (dialog.open) return;
    version++;
    active = 0;
    query = '';
    content.replaceChildren();
    menu.querySelector('summary').focus({preventScroll:true});
  };
})();
