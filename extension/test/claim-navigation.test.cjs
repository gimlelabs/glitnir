const assert = require('node:assert/strict');
const {test} = require('node:test');
const {renderSnapshot} = require('./renderer-fixture.cjs');

function notebook(count = 96) {
  const project_claims = Array.from({length: count}, (_, i) => ({
    name: `Demo.claim_${String(i).padStart(3, '0')}`,
    start_line: 4 + i * 3, end_line: 6 + i * 3,
    status: 'checked', current: null, axioms: [],
    input_verification_message: 'Checking freshness in the background.',
  }));
  return {
    file: 'Large.lean', source_path: '/demo/Large.lean', sha256: 'a'.repeat(64),
    checking: [], check_errors: {}, claims: [], project_claims,
    cells: [{index: 0, kind: 'prose', start: 1, end: 3, markdown: '# Large notebook', text: '/-! # Large notebook -/'},
      ...project_claims.map((c, i) => ({index: i + 1, kind: 'source', claim: c.name,
        start: c.start_line, end: c.end_line,
        text: `theorem claim_${String(i).padStart(3, '0')} : True := by\n  trivial\n`}))],
    project_non_claims: [], references: [], revisions: [], assets: [], links: [], views: [], evidence: [], decisions: [],
    preview: {mode: 'project', project: {kind: 'lake', root: '/demo'},
      lean: {supported: true, message: null}, freshness: {status: 'checking'}},
  };
}

test('compact claim navigation keeps all 96 claims searchable without opening a wall of chips', async () => {
  const snapshot = notebook(), messages = [];
  const w = await renderSnapshot(snapshot, {onMessage: m => messages.push(m)});
  try {
    const jumps = [];
    w.HTMLElement.prototype.scrollIntoView = function(options) {jumps.push({id: this.id, ...options});};
    const d = w.document, nav = d.getElementById('claim-navigation');
    assert.ok(nav, 'large notebooks have a compact claim finder');
    assert.equal(nav.dataset.compact, 'true');
    assert.equal(nav.open, false);
    assert.match(nav.querySelector('summary').textContent, /96 claims/);
    assert.equal(nav.querySelectorAll('#chips-row button').length, 96, 'no claim is truncated');
    nav.open = true;
    const search = d.getElementById('claim-search');
    search.value = 'Demo.claim_095';
    search.dispatchEvent(new w.Event('input', {bubbles: true}));
    const results = [...nav.querySelectorAll('#chips-row button')].filter(b => !b.hidden);
    assert.deepEqual(results.map(b => b.dataset.id), ['Demo.claim_095']);
    assert.match(d.getElementById('claim-search-status').textContent, /1 of 96/);
    search.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    assert.equal(w.glitnirWorkbench.UI.selected, 'Demo.claim_095');
    assert.equal(nav.open, false);
    assert.equal(jumps.at(-1).id, 'cell-Demo.claim_095');
    assert.equal(jumps.at(-1).behavior, 'instant', 'periodic renders must not interrupt a long finder jump');
    assert.notEqual(d.activeElement, d.body, 'choosing a claim retains usable keyboard focus');
    const target = d.activeElement.id;
    await w.glitnirPoll();
    assert.equal(d.activeElement.id, target, 'the selected destination keeps focus through freshness polling');
    assert.equal(messages.filter(m => m.method === 'POST').length, 0, 'finding a claim runs no checks');
  } finally {w.close();}
});

test('claim search survives freshness polling and Escape restores its summary', async () => {
  const snapshot = notebook();
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document, nav = d.getElementById('claim-navigation');
    assert.ok(nav);
    nav.open = true;
    const search = d.getElementById('claim-search');
    search.value = 'claim_09';
    search.dispatchEvent(new w.Event('input', {bubbles: true}));
    search.focus(); search.setSelectionRange(2, 5);
    d.getElementById('chips-row').scrollTop = 90;
    snapshot.preview.freshness = {status: 'compared'};
    await w.glitnirPoll();
    assert.equal(nav.open, true);
    assert.equal(search.value, 'claim_09');
    assert.equal(d.activeElement, search);
    assert.equal(search.selectionStart, 2);
    assert.equal(search.selectionEnd, 5);
    assert.equal(d.getElementById('chips-row').scrollTop, 90);
    const result = [...nav.querySelectorAll('#chips-row button')].find(b => !b.hidden);
    result.focus();
    await w.glitnirPoll();
    assert.equal(d.activeElement.dataset.id, result.dataset.id, 'result focus survives a refresh');
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    assert.equal(nav.open, false);
    assert.equal(d.activeElement, nav.querySelector('summary'));
    nav.open = true;
    search.value = 'not a claim'; search.dispatchEvent(new w.Event('input', {bubbles: true}));
    assert.match(d.getElementById('claim-search-status').textContent, /No claims match/);
    assert.equal([...nav.querySelectorAll('#chips-row button')].filter(b => !b.hidden).length, 0);
    snapshot.file = 'Other.lean'; snapshot.source_path = '/demo/Other.lean';
    await w.glitnirPoll();
    assert.equal(search.value, '');
    assert.equal(nav.open, false, 'a different notebook starts with a closed finder');
  } finally {w.close();}
});

test('small and empty notebooks retain simple navigation without an empty finder', async () => {
  const snapshot = notebook(2);
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document, nav = d.getElementById('claim-navigation');
    assert.ok(nav);
    assert.equal(nav.dataset.compact, 'false');
    assert.equal(nav.open, true);
    assert.equal(nav.querySelector('summary').hidden, true);
    assert.equal(d.getElementById('claim-search-controls').hidden, true);
    assert.equal(d.querySelectorAll('#chips-row button').length, 2);
    snapshot.project_claims = []; snapshot.cells = [];
    await w.glitnirPoll();
    assert.equal(nav.hidden, true);
  } finally {w.close();}
});

test('claim finder focus stays visible when live edits shrink or empty the list', async () => {
  const snapshot = notebook(9);
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document, nav = d.getElementById('claim-navigation');
    nav.open = true; d.getElementById('claim-search').focus();
    snapshot.project_claims.pop(); snapshot.cells.pop();
    await w.glitnirPoll();
    assert.equal(nav.dataset.compact, 'false');
    assert.ok(d.activeElement.matches('#chips-row button'), 'search focus moves to a visible small-list chip');
    const last = nav.querySelector('#chips-row button:last-child');
    last.focus();
    snapshot.project_claims.pop(); snapshot.cells.pop();
    await w.glitnirPoll();
    assert.ok(d.activeElement.matches('#chips-row button'), 'a removed result has a visible fallback');
    snapshot.project_claims = []; snapshot.cells = [];
    await w.glitnirPoll();
    assert.equal(d.activeElement.closest('[hidden]'), null);
    assert.ok(d.activeElement.matches('[data-mode="doc"]'), 'an empty finder returns focus to the view control');
  } finally {w.close();}
});

test('switching notebooks or widening the pane never leaves focus in the hidden finder', async () => {
  const snapshot = notebook(9);
  let wide = false;
  const w = await renderSnapshot(snapshot, {onWindow: w => {
    w.matchMedia = query => ({matches: wide && query === '(min-width:1121px)'});
  }});
  try {
    const d = w.document, nav = d.getElementById('claim-navigation');
    nav.open = true; d.getElementById('claim-search').focus();
    snapshot.file = 'Other.lean'; snapshot.source_path = '/demo/Other.lean';
    await w.glitnirPoll();
    assert.equal(nav.open, false);
    assert.equal(d.activeElement, nav.querySelector('summary'));
    nav.open = true; d.getElementById('claim-search').focus();
    wide = true; w.dispatchEvent(new w.Event('resize'));
    assert.equal(nav.contains(d.activeElement), false);
    assert.notEqual(d.activeElement, d.body);
  } finally {w.close();}
});

test('claim search finds the visible label of anonymous examples', async () => {
  const snapshot = notebook(9);
  snapshot.project_claims[8].name = '_example_hidden_name';
  snapshot.project_claims[8].example = true;
  snapshot.cells[9].claim = '_example_hidden_name';
  snapshot.cells[9].text = 'example : True := by\n  trivial\n';
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document, nav = d.getElementById('claim-navigation');
    nav.open = true;
    const search = d.getElementById('claim-search');
    search.value = 'line 28'; search.dispatchEvent(new w.Event('input', {bubbles: true}));
    const matches = [...nav.querySelectorAll('#chips-row button')].filter(b => !b.hidden);
    assert.deepEqual(matches.map(b => b.dataset.id), ['_example_hidden_name']);
  } finally {w.close();}
});

test('widening with a folded current outline item uses a visible focus fallback', async () => {
  const snapshot = notebook(9);
  snapshot.cells[0].markdown = '# Large notebook\n\n## Facts';
  let wide = false;
  const w = await renderSnapshot(snapshot, {onWindow: w => {
    w.matchMedia = query => ({matches: wide && query === '(min-width:1121px)'});
  }});
  try {
    const d = w.document;
    d.querySelector('#outline [data-outline-toggle]').click();
    assert.ok(d.querySelector('#outline [aria-current="true"]').closest('[hidden]'));
    d.getElementById('claim-navigation').open = true;
    d.getElementById('claim-search').focus();
    wide = true; w.dispatchEvent(new w.Event('resize'));
    assert.equal(d.activeElement.closest('[hidden]'), null);
    assert.ok(d.activeElement.matches('[data-mode="doc"]'));
  } finally {w.close();}
});

test('mobile finder selection reaches the inspector without an interruptible long animation', async () => {
  const w = await renderSnapshot(notebook(9), {onWindow: w => {
    w.matchMedia = query => ({matches: query === '(max-width:760px)'});
  }});
  try {
    const d = w.document, jumps = [];
    w.HTMLElement.prototype.scrollIntoView = function(options) {jumps.push({inspector: this.matches('.inspector'), ...options});};
    d.getElementById('claim-navigation').open = true;
    const search = d.getElementById('claim-search');
    search.value = 'claim_008'; search.dispatchEvent(new w.Event('input', {bubbles: true}));
    search.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    assert.equal(jumps.at(-1).inspector, true);
    assert.equal(jumps.at(-1).behavior, 'instant');
    assert.equal(d.activeElement.id, 'insp-title');
    await w.glitnirPoll();
    assert.equal(d.activeElement.id, 'insp-title');
  } finally {w.close();}
});
