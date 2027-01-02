const assert = require('node:assert/strict');
const {readFileSync, writeFileSync} = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const {JSDOM} = require('jsdom');

// The page's script tags are the one list of renderer scripts, in load order;
// the editor host inserts its own two at the marker, as the webview does.
const {rendererScripts, renderSnapshot} = require('./renderer-fixture.cjs');

function chooseClaim(document, id) {
  document.querySelector('.graph-search input').focus();
  document.querySelector('.graph-search input').click();
  document.querySelector(`.graph-matches [data-graph-id="${id}"]`).click();
}

test('review queue distinguishes unverified provenance from a missing comparison', async () => {
  const snapshot = projectNotebook();
  for (const claim of snapshot.project_claims) {
    claim.current = null;
    claim.input_verification_message = 'Lake build-input provenance is unverified; captured bytes match.';
  }
  snapshot.project_claims[0].axioms = [];
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    const reasons = () => [...d.querySelectorAll('#review-items .review-item-reason')].map(el => el.textContent);
    assert.deepEqual(reasons(), ['Inputs unverified', 'Inputs unverified · Contains sorry']);
    const badges = [...d.querySelectorAll('#doc .project-claim .claim-head')].map(header =>
      [...header.querySelectorAll('.pill')].map(pill => pill.textContent));
    assert.deepEqual(badges, [['Kernel checked', 'Inputs unverified'], ['Contains sorry', 'Inputs unverified']]);
    const inspector = d.querySelector('.inspector');
    assert.equal(inspector.textContent.match(/inputs unverified/gi)?.length, 1);
    assert.equal(d.querySelector('#insp-sub .pill[data-tone="amber"]').textContent, 'Inputs unverified');
    assert.equal(inspector.querySelector('.goal-section + .insp-section p').textContent, 'None');
    const result = inspector.querySelector('#insp-sub .pill');
    assert.equal(result.textContent, 'Kernel checked');
    assert.equal(result.dataset.tone, 'green');
    assert.doesNotMatch(d.querySelector('#insp').textContent, /source and dependencies/);
    const info = inspector.querySelector('#insp-sub button[aria-describedby]');
    assert.equal(info.textContent, 'i');
    const tip = d.getElementById(info.getAttribute('aria-describedby'));
    assert.ok(tip.hidden);
    assert.match(tip.textContent, /source and dependencies/);
    info.focus();
    assert.equal(tip.hidden, false);
    info.blur();
    assert.ok(tip.hidden);
    const lastCheck = d.querySelector('#subline [aria-label="Last check"]');
    const verification = d.querySelector('#subline [aria-label="Current inputs"]');
    assert.match(lastCheck?.textContent || '', /Last check.*1 kernel checked/);
    assert.match(verification?.textContent || '', /Current inputs.*unverified/);
    assert.match(d.getElementById('status-summary').getAttribute('aria-label'), /Last check.*contains sorry Current inputs.*unverified/);
    assert.doesNotMatch(verification.textContent,/2 unverified/);
    assert.ok(d.querySelectorAll('#doc .pill').length > 0);
    assert.match(d.getElementById('doc').textContent, /Inputs unverified/);
    snapshot.project_claims[0].not_rechecked = true;
    await window.glitnirPoll();
    assert.match(d.querySelector('#insp-sub').textContent, /Saved result.*not rechecked/);
    delete snapshot.project_claims[0].not_rechecked;
    for (const claim of snapshot.project_claims) delete claim.input_verification_message;
    await window.glitnirPoll();
    assert.match(d.querySelector('#insp-sub').textContent, /not compared/);
    assert.deepEqual(reasons(), ['Not compared', 'Not compared · Contains sorry']);
    assert.deepEqual(window.glitnirWorkbench.UI.data.project_claims.map(claim => claim.status), ['checked', 'admitted']);
  } finally {window.close();}
});

test('the shared renderer loads through the bridge and keeps unsaved checks off the wire', async () => {
  const media = path.resolve(__dirname, '../../dist/media');
  const html = readFileSync(path.join(media, 'index.html'), 'utf8').replace('<body>', '<body><div id="editor-state"></div><button id="open-source"></button><button id="next-unresolved" hidden></button>');
  const dom = new JSDOM(html, {runScripts: 'outside-only', url: 'https://preview.invalid/'});
  const {window} = dom;
  const requests = [];
  let poll;
  const schedule = window.setTimeout.bind(window);
  // Capture the notebook poll and drive it by hand. It reschedules itself at
  // 4000ms when idle and 1000ms while a run is going.
  window.setTimeout = (fn, delay) => delay === 4000 || delay === 1000 ? (poll = fn, 0) : schedule(fn, delay);
  const claim = {name: 'simple', keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), record: {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}};
  const snapshot = {
    file: 'Example.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    cells: [{index: 0, kind: 'prose', start: 1, end: 5, text: '/-! # Example -/', markdown: '# Example\n\n## Read me\n\nA saved notebook.\n\n![Figure](assets/a.svg)'}],
    claims: [claim], links: [], revisions: [], assets: [{path: 'assets/a.svg', sha256: 'b'.repeat(64), status: 'ok'}],
  };
  window.Response = Response;
  window.matchMedia = () => ({matches: false});
  window.acquireVsCodeApi = () => ({postMessage: message => {
    requests.push(message);
    if (!['request', 'export', 'clipboard'].includes(message.type)) return;
    const reply = message.path?.startsWith('/asset?')
      ? {data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64'), contentType: 'image/svg+xml'}
      : {json: message.path === '/api/notebook' ? snapshot : {queued: []}};
    queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, ...reply}})));
  }});
  try {
    for (const name of rendererScripts(media, {bridge: true})) window.eval(readFileSync(path.join(media, name), 'utf8'));
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(window.document.getElementById('title').textContent, 'Example');
    const more = window.document.getElementById('notebook-view-options');
    const feedback = more.querySelector('#give-feedback');
    assert.equal(feedback?.hidden, false);
    more.open = true;
    feedback.click();
    assert.equal(more.open, false);
    assert.equal(requests.at(-1).type, 'giveFeedback');
    assert.deepEqual(Object.keys(requests.at(-1)), ['type']);
    assert.match(window.document.getElementById('doc').textContent, /A saved notebook/);
    assert.match(window.document.querySelector('#doc .figure img').src, /^data:image\/svg\+xml;base64,/);
    assert.deepEqual(requests.filter(item => item.path?.startsWith('/asset')).map(item => item.path), [`/asset?path=assets%2Fa.svg&sha256=${'b'.repeat(64)}`]);
    await window.glitnirHost.saveHTML('<!doctype html><p>export</p>');
    assert.equal(requests.at(-1).type, 'export');
    assert.equal(requests.at(-1).body, '<!doctype html><p>export</p>');
    await window.glitnirHost.copyText('python -m replay --goal goal.json');
    assert.equal(requests.at(-1).type, 'clipboard');
    assert.equal(requests.at(-1).body, 'python -m replay --goal goal.json');
    assert.equal(window.document.querySelector('#insp-sub .pill').textContent, 'checked');
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    assert.match(window.document.getElementById('editor-state').textContent, /Unsaved Lean/);
    assert.equal(window.document.getElementById('editor-state').hidden, false);
    const blocked = await window.glitnirHost.fetch('/api/project/check', {method: 'POST', body: '{}'});
    assert.equal(blocked.status, 409);
    assert.equal(requests.filter(item => item.path === '/api/project/check').length, 0);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: false}}));
    assert.equal(window.document.getElementById('editor-state').hidden, true);
    assert.equal(window.document.getElementById('editor-state').textContent, '');
    snapshot.sha256 = 'd'.repeat(64);
    claim.status = 'stale';
    claim.reason = 'context changed';
    await poll();
    assert.equal(window.document.querySelector('#insp-sub .pill').textContent, 'out of date');
    assert.match(window.document.getElementById('banner-text').textContent, /no longer match/);
    assert.equal((await window.glitnirHost.fetch('/api/project/check', {method: 'POST', body: '{}'})).status, 200);
    assert.equal(window.document.querySelectorAll('[data-act="replay"], [data-act="goal"], #replay-all, #replay-stale').length, 0, 'no pinned replay or goal actions');
    window.document.getElementById('open-source').click();
    assert.equal(requests.at(-1).type, 'source');
  } finally { window.close(); }
});

// Loads the packaged renderer over a fixed snapshot and waits for it to draw.
test('authored explanations remain readable and gain only current observed goals', async () => {
  const sha = 'a'.repeat(64);
  const source = 'theorem t (P Q : Prop) (p : P) (h : P → Q) : Q := by\n  explain "derive-q" "Obtain **Q** from P." =>\n    have q : Q := h p\n    exact q\n';
  const snapshot = {file: 'Annotated.lean', sha256: sha, preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake'}, lean: {supported: true, message: ''}}, checking: [], check_errors: {}, reading: false,
    cells: [{index: 0, id: 'cell-0', kind: 'source', claim: 't', start: 1, end: 4, text: source}],
    explanations: [{authored_id: 'derive-q', markdown: 'Obtain **Q** from P.', line: 2, cell: 0}],
    claims: [], project_claims: [], project_non_claims: [], project_withheld: null, views: [], evidence: [], decisions: [], links: [], references: [], revisions: [], assets: []};
  const trace = {id: 'observation-1', status: 'ready', source_sha256: sha, freshness: {status: 'matched'}, nodes: [{id: 0, start: 71, end: 160, range: {start: {line: 2, character: 2}, end: {line: 4, character: 11}}, parent: null, kind: 'Glitnir.explain', text: 'explain', declaration: 't', introduced_local: {name: 'q', type: 'Q'}, before: ['P Q : Prop\np : P\nh : P → Q\n⊢ Q'], after: ['P Q : Prop\np : P\nh : P → Q\nq : Q\n⊢ Q']}],
    explanations: [{authored_id: 'derive-q', markdown: 'Obtain **Q** from P.', declaration: 't', parent: 0, start: 71, end: 160, range: {start: {line: 2, character: 2}, end: {line: 4, character: 11}}}], errors: [], warnings: []};
  const window = await renderSnapshot(snapshot, {onProof: message => message.path === '/api/proof/start' ? trace : {status: 'idle', nodes: []}});
  try {
    const doc = window.document.getElementById('doc');
    assert.match(doc.querySelector('.explanation-prose').textContent, /Obtain Q from P/);
    assert.match(doc.querySelector('.explanation-state').textContent, /Authored explanation/);
    assert.equal(doc.querySelector('.explanation-local'), null);
    let button = doc.querySelector('.explanation-card [data-act="goal"]');
    assert.equal(button.dataset.id, 't');
    window.document.body.classList.add('unsaved-lean');
    window.glitnirWorkbench.renderDoc();
    assert.equal(doc.querySelector('.explanation-card [data-act="goal"]').disabled, true);
    window.document.body.classList.remove('unsaved-lean');
    window.glitnirWorkbench.renderDoc();
    button = doc.querySelector('.explanation-card [data-act="goal"]');
    button.click();
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.match(doc.querySelector('.explanation-state').textContent, /goal observation/, JSON.stringify(window.glitnirWorkbench.UI.goals));
    assert.match(doc.querySelector('.explanation-local').textContent, /q : Q/);
    assert.match(doc.querySelector('.explanation-goals').textContent, /Before.*After/s);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'environmentChanged'}}));
    assert.equal(doc.querySelector('.explanation-goals'), null);
    assert.match(doc.querySelector('.explanation-state').textContent, /Recorded Lean context is stale/);
    const html = await window.glitnirExport({content: doc, title: 'Annotated', file: 'Annotated.lean', sha256: sha, css: ''});
    const exported = new JSDOM(html);
    try {
      assert.match(exported.window.document.querySelector('.explanation-prose').textContent, /Obtain Q from P/);
      assert.equal(exported.window.document.querySelector('.explanation-local'), null);
      assert.equal(exported.window.document.querySelector('.explanation-goals'), null);
      assert.match(exported.window.document.querySelector('.explanation-state').textContent, /Lean context omitted from this export/);
    } finally { exported.window.close(); }
    // Even identical saved bytes in a linked notebook cannot reuse the main
    // notebook's in-memory observation.
    window.glitnirWorkbench.UI.trail[1] = 'Linked.lean';
    window.glitnirWorkbench.UI.at = 1;
    window.glitnirWorkbench.renderDoc();
    assert.equal(doc.querySelector('.explanation-local'), null);
    assert.equal(doc.querySelector('.explanation-goals'), null);
    assert.equal(doc.querySelector('.explanation-card [data-act="goal"]'), null);
    assert.match(doc.querySelector('.explanation-state').textContent, /Open this notebook in its own preview for saved Lean context/);
  } finally { window.close(); }
});

test('an explanation in a namespace selects its qualified theorem', async () => {
  const source = 'namespace N\ntheorem t : True := by\n  explain "step" "Explain the step." =>\n    trivial\nend N\n';
  const snapshot = {file: 'Namespaced.lean', sha256: 'b'.repeat(64), preview: {mode: 'project', notice: '', project: {kind: 'loose'}, lean: {supported: true, message: ''}}, checking: [], check_errors: {}, reading: false,
    cells: [{index: 0, id: 'cell-0', kind: 'source', start: 1, end: 5, text: source}],
    explanations: [{authored_id: 'step', markdown: 'Explain the step.', line: 3, cell: 0}],
    claims: [], project_claims: [], project_non_claims: [], project_withheld: null, views: [], evidence: [], decisions: [], links: [], references: [], revisions: [], assets: []};
  const window = await renderSnapshot(snapshot);
  try {
    assert.equal(window.document.querySelector('.explanation-card [data-act="goal"]').dataset.id, 'N.t');
  } finally { window.close(); }
});

test('history separates source identity, Git commits and metadata activity with safe diffs', async () => {
  const sha = 'c'.repeat(40), messages = [];
  const snapshot = {file: 'Example.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, cells: [], claims: [], links: [], revisions: [{rev: 1, time: 1759100000, label: 'Edited theorem', made_stale: ['first']}], unrecorded_change: true};
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onGit: m => m.type === 'gitDiff' ? {diff: '+<script>unsafe()</script>\n-theorem old'} : {state: 'repository', branch: '<main>', head: sha, fileState: 'staged_and_modified', commits: [{sha, author: '<author>', date: '2026-10-11T12:00:00Z', subject: '<img src=x onerror=unsafe()> Fix theorem'}], more: false}});
  const wait = () => new Promise(resolve => setTimeout(resolve, 30));
  try {
    const doc = window.document;
    let scrolled;
    window.HTMLElement.prototype.scrollIntoView = function() { scrolled = this; };
    assert.match(doc.getElementById('file-state').textContent, /Source hash: aaaaaaaa/);
    assert.match(doc.getElementById('file-state').title, /not a Git commit/);
    assert.equal(messages.filter(m => m.type === 'gitHistory').length, 0, 'no Git polling on notebook load');
    doc.getElementById('history').open = true;
    await wait();
    assert.equal(messages.filter(m => m.type === 'gitHistory').length, 1);
    const panel = doc.getElementById('git-history');
    assert.match(panel.textContent, /Branch <main>/);
    assert.match(panel.textContent, /Staged and unstaged changes to this file/);
    assert.match(panel.textContent, /earlier names are not followed/);
    assert.equal(panel.querySelectorAll('img,script').length, 0);
    doc.querySelector('[data-act="git-diff"]').click();
    await wait();
    const diff = doc.querySelector('.git-diff-text');
    assert.equal(scrolled, doc.getElementById('git-diff'));
    assert.match(diff.textContent, /\+<script>unsafe/);
    assert.equal(diff.querySelectorAll('script').length, 0);
    await window.glitnirPoll();
    assert.equal(doc.querySelector('.git-diff-text'), diff, 'notebook polling preserves the diff and its focus');
    assert.equal(messages.filter(m => m.type === 'gitHistory').length, 1);
    assert.match(doc.getElementById('notebook-activity').textContent, /Made stale: first/);
    assert.match(doc.getElementById('notebook-activity').textContent, /Saves in VS Code are not added/);
    doc.querySelector('[data-act="git-refresh"]').click();
    await wait();
    assert.equal(messages.filter(m => m.type === 'gitHistory').length, 2);
    assert.equal(doc.activeElement, doc.querySelector('[data-act="git-refresh"]'));
  } finally { window.close(); }
});

test('outside Git the history panel keeps notebook activity available and makes no promises about saved versions', async () => {
  const window = await renderSnapshot({file: 'Loose.lean', sha256: 'a'.repeat(64), checking: [], claims: [], cells: [], revisions: []}, {onGit: () => ({state: 'no_repository', reason: 'Not in a Git repository.'})});
  try {
    window.document.getElementById('history').open = true;
    await new Promise(resolve => setTimeout(resolve, 30));
    const panel = window.document.getElementById('history-panel');
    assert.match(panel.textContent, /Not in a Git repository/);
    assert.match(panel.textContent, /Source hashes and notebook activity work without Git/);
    assert.match(panel.textContent, /No recorded notebook activity/);
    assert.doesNotMatch(panel.textContent, /Every save|No revisions yet/);
  } finally { window.close(); }
});

test('imports and setup stay in Source while definitions read as mathematical cards', async () => {
  const header = 'import Mathlib.Tactic.NormNum\nimport Gimle.Forseti.LinearCircuitHoare';
  const body = [
    'namespace Examples.Jordan',
    '',
    'open Gimle.Asgard Gimle.Forseti',
    '',
    '/-- Two coordinates with update `(I + S)/2`,',
    'reading the last coordinate. -/',
    'def jordanLeft2 : Program 2 where',
    '  readout := .var 1',
    '',
    '  matrix := ![![1 / 2, 0], ![1 / 2, 1 / 2]]',
    '',
    '-- A comment before an undocumented definition.',
    '@[simp]',
    'noncomputable def jordanRight2 : Program 2 := jordanLeft2',
    '',
    '#check jordanLeft2',
  ].join('\n');
  const snapshot = {
    file: 'Jordan.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    cells: [
      {index: 0, kind: 'lean', start: 1, end: 2, text: header},
      {index: 1, kind: 'prose', start: 3, end: 5, text: '/-! # Jordan -/', markdown: '# Jordan'},
      {index: 2, kind: 'lean', start: 6, end: 21, text: body},
      {index: 3, kind: 'lean', start: 22, end: 22, text: 'end Examples.Jordan'},
    ],
    claims: [], links: [], revisions: [], assets: [],
  };
  const window = await renderSnapshot(snapshot);
  try {
    const doc = window.document.getElementById('doc');
    assert.equal(doc.querySelectorAll('.setup-cell,.lean-cell').length, 0);
    assert.ok([...doc.querySelectorAll('.definition')].every(card => card.querySelector('.def-namespace').textContent === 'Namespace Examples.Jordan'));

    const cards = [...doc.querySelectorAll('.definition')];
    assert.equal(cards.length, 2);
    const [left, right] = cards;
    assert.match(left.querySelector('.def-head').textContent, /Definition\s+jordanLeft2\s+: Program 2\s+L10–15/);
    assert.match(left.querySelector('.def-body').textContent, /Two coordinates with update \(I \+ S\)\/2, reading the last coordinate\./);
    assert.equal(left.querySelector('.def-body code').textContent, '(I + S)/2');
    assert.equal(left.querySelector('.card-signature').textContent, ': Program 2');
    const lean = left.querySelector('details.def-lean');
    assert.ok(!lean.open);
    assert.match(lean.querySelector('pre').textContent, /^\/-- Two coordinates[\s\S]*def jordanLeft2 : Program 2 where[\s\S]*matrix := /);
    assert.match(lean.querySelector('summary').textContent, /Lean source · 6 lines/);
    assert.match(right.querySelector('.def-head').textContent, /Definition\s+jordanRight2\s+: Program 2\s+L17–19/);
    assert.match(right.querySelector('.def-body').textContent, /A comment before an undocumented definition/);
    assert.equal(right.querySelector('.card-body .formal-expression').textContent, 'jordanLeft2');
    assert.match(right.querySelector('details.def-lean pre').textContent, /-- A comment before[\s\S]*@\[simp\]\nnoncomputable def/);

    assert.doesNotMatch(doc.textContent, /#check jordanLeft2/);
  } finally { window.close(); }
});

test('the textbook view gives uncertain syntax and unfinished declarations explicit cards', async () => {
  const cells = [
    'open Nat\n  axiom cheat : 1 = 2',
    '/-- Looks finished. -/\ndef bad : Nat := sorry',
    '/-- The answer. -/ def answer : Nat := 42',
    '/- outer\n/- inner -/\ndef fake : Nat := 0\n-/',
    'def fib : Nat → Nat\n| 0 => 0\n| n+1 => n',
    'def step (x : Nat := 3) : Nat := x',
    'def later : Nat := by\n  have h := 1\n-- then\n  exact h\n\ndef after : Nat := 2',
    'open Classical in\ndef pick : Nat := 0',
    'set_option autoImplicit true',
  ];
  let start = 1;
  const snapshot = {
    file: 'Hostile.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    cells: cells.map((text, index) => {
      const cell = {index, kind: 'lean', start, end: start + text.split('\n').length - 1, text};
      start = cell.end + 1;
      return cell;
    }),
    claims: [], links: [], revisions: [], assets: [],
  };
  const window = await renderSnapshot(snapshot);
  try {
    const doc = window.document.getElementById('doc');
    assert.equal(doc.querySelectorAll('details.setup').length, 0);
    const names = [...doc.querySelectorAll('.definition dfn')].map(d => d.textContent);
    assert.deepEqual(names, ['bad', 'fib', 'step', 'later', 'after', 'pick']);
    const plain = [...doc.querySelectorAll('.def-lean pre')].map(pre => pre.textContent);
    for (const text of ['axiom cheat', 'def bad : Nat := sorry', 'def answer', 'def fake', 'set_option autoImplicit']) {
      assert.ok(plain.some(p => p.includes(text)), text);
    }
    const card = name => [...doc.querySelectorAll('.definition')].find(c => c.querySelector('dfn').textContent === name);
    assert.equal(card('fib').querySelector('.card-signature').textContent, ': Nat → Nat');
    assert.match(card('fib').querySelector('summary').textContent, /3 lines/);
    assert.equal(card('step').querySelector('.card-signature').textContent, '(x : Nat := 3) : Nat');
    assert.match(card('later').querySelector('summary').textContent, /4 lines/);
    assert.equal(card('pick').querySelector('.card-body .formal-expression').textContent, '0');
  } finally { window.close(); }
});

test('TeX in prose, docstrings and claims is typeset, and stays readable without KaTeX', async () => {
  const prose = 'Compare $A = \\tfrac12(I + S)$ with `$literal$`.\n\n$$ x^+ = A x $$\n\nBroken: $\\frac{1$.';
  const snapshot = {
    file: 'Math.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    cells: [
      {index: 0, kind: 'prose', start: 1, end: 7, text: '/-! -/', markdown: prose},
      {index: 1, kind: 'lean', start: 8, end: 9, text: '/-- The update $B = I/2 + S$. -/\ndef right : Nat := 1'},
      {index: 2, kind: 'claim', id: 'agree', start: 10, end: 12, text: ''},
    ],
    claims: [{name: 'agree', keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), doc: 'Outputs agree: $o_A = o_B$.', record: {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}}],
    links: [], revisions: [], assets: [],
  };
  let window = await renderSnapshot(snapshot, {katex: true});
  try {
    const doc = window.document.getElementById('doc');
    const maths = [...doc.querySelectorAll('.prose .math,.def-body .math,.doc-line .math')];
    assert.deepEqual(maths.map(m => m.dataset.tex), ['A = \\tfrac12(I + S)', 'x^+ = A x', '\\frac{1', 'B = I/2 + S', 'o_A = o_B']);
    const [inline, display, broken, docstring, claim] = maths;
    assert.ok(inline.classList.contains('typeset') && inline.querySelector('.katex'));
    assert.ok(display.querySelector('.katex-display'));
    assert.ok(docstring.closest('.def-body') && docstring.querySelector('.katex'));
    assert.ok(claim.closest('.doc-line') && claim.querySelector('.katex'));
    assert.ok(!broken.classList.contains('typeset'));
    assert.equal(broken.textContent, '\\frac{1');
    assert.match(broken.title, /could not typeset/);
    assert.equal(doc.querySelector('.prose code').textContent, '$literal$');
    assert.ok(window.document.querySelector('#insp .math .katex'));
  } finally { window.close(); }
  snapshot.cells[0].markdown = `Huge: $${'a+'.repeat(1500)}a$ and $\\rule{1e5em}{1e5em}$.`;
  window = await renderSnapshot(snapshot, {katex: true});
  try {
    const [huge, rule] = window.document.querySelectorAll('#doc .prose .math');
    assert.ok(!huge.classList.contains('typeset'));
    assert.match(huge.title, /longer than 2000 characters/);
    const box = rule.querySelector('.rule');
    assert.ok(box && parseFloat(box.style.borderRightWidth) <= 10, box && box.style.borderRightWidth);
  } finally { window.close(); }
  snapshot.cells[0].markdown = prose;
  window = await renderSnapshot(snapshot);
  try {
    const inline = window.document.querySelector('#doc .math');
    assert.equal(inline.textContent, 'A = \\tfrac12(I + S)');
    assert.ok(!inline.classList.contains('typeset'));
  } finally { window.close(); }
});

test('cell editing selects source and reverse navigation reveals the rendered cell', async () => {
  const claim = {name: 'simple', keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), record: {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}};
  const snapshot = {
    file: 'Example.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    cells: [{id: 'simple', index: 0, kind: 'claim', start: 1, end: 2, text: 'theorem simple : True := by\n  trivial'}],
    claims: [claim], links: [], revisions: [], assets: [],
  };
  const window = await renderSnapshot(snapshot);
  try {
    const sent = [];
    window.glitnirHost.openSource = cell => sent.push(cell);
    window.document.querySelector('[data-act="source"]').click();
    assert.equal(sent[0].index, 0);
    assert.equal(sent[0].sha256, snapshot.sha256);
    window.document.querySelector('.app').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'e', bubbles: true}));
    assert.equal(sent.length, 2);
    let revealed;
    window.HTMLElement.prototype.scrollIntoView = function() { revealed = this; };
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'revealCell', index: 0, sha256: snapshot.sha256}}));
    assert.ok(revealed.classList.contains('source-selected'));
    assert.equal(revealed.dataset.index, '0');
  } finally { window.close(); }
});

test('reverse navigation reveals setup-only cells in Source', async () => {
  const snapshot = {
    file: 'Example.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    cells: [{index: 0, kind: 'lean', start: 1, end: 2, text: 'import Init\nopen Nat'}],
    claims: [], links: [], revisions: [], assets: [],
  };
  const window = await renderSnapshot(snapshot);
  try {
    assert.equal(window.document.querySelector('.cellwrap'), null);
    let revealed;
    window.HTMLElement.prototype.scrollIntoView = function() { revealed = this; };
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'revealCell', index: 0, sha256: snapshot.sha256}}));
    assert.equal(window.document.getElementById('source').hidden, false);
    assert.equal(revealed.id, 'source-L1');
    assert.equal(window.document.activeElement, revealed);
    assert.equal(window.document.querySelectorAll('[data-line-target="true"]').length, 2);
  } finally { window.close(); }
});

test('source handoff follows outline selection and does not reuse indices after insertion', async () => {
  const claim = name => ({name, keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), record: null});
  const cell = (id, index) => ({id, index, kind: 'claim', start: 1 + index * 2, end: 2 + index * 2, text: `theorem ${id} : True := by\n  trivial`});
  const snapshot = {file: 'Example.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, cells: [cell('first', 0), cell('second', 1)], claims: [claim('first'), claim('second')], links: [], revisions: [], assets: []};
  const window = await renderSnapshot(snapshot);
  try {
    window.HTMLElement.prototype.scrollIntoView = function() {};
    const sent = [];
    window.glitnirHost.openSource = cell => sent.push(cell);
    window.document.querySelector('[data-act="source"][data-index="0"]').click();
    window.document.querySelector('[data-act="goto"][data-id="second"]').click();
    window.document.getElementById('open-source').click();
    assert.equal(sent.at(-1).index, 1);
    window.document.querySelector('[data-act="source"][data-index="1"]').click();
    snapshot.sha256 = 'b'.repeat(64);
    snapshot.cells = [cell('new', 0), cell('first', 1), cell('second', 2)];
    snapshot.claims.unshift(claim('new'));
    await window.glitnirPoll();
    window.document.getElementById('open-source').click();
    assert.equal(sent.at(-1).index, 2, 'the old index now belongs to first, not second');
    assert.equal(sent.at(-1).sha256, snapshot.sha256);
  } finally { window.close(); }
});

// A project-mode snapshot listing evidence directives as the server does.
function evidenceSnapshot(text, evidence, extra = {}) {
  return {file: 'E.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: text.split('\n').length, text}], views: [], evidence,
    directive_providers: {evidence: ['simulate'], decide: []}, project_claims: [], references: [], revisions: [], assets: [],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}}, ...extra};
}
function evidenceEntry(fields = {}) {
  return {cell: 0, line: 2, verb: 'simulate', target: 'M', key: 'k'.repeat(64), provider: 'demo', error: '',
    unavailable: null, status: 'never', run_error: null, snapshot: null, ...fields};
}
// A decision directive as the server lists it; without a provider by default.
function decisionEntry(fields = {}) {
  return {cell: 0, line: 2, end_line: 2, name: 'band', kind: 'entailment', goal: 'entailment x : x > 0 |- x >= 0', key: 'd'.repeat(64),
    provider: null, error: 'No installed provider decides `entailment` goals.', unavailable: null, missing_imports: [], status: 'never',
    run_error: null, outcome: null, verification: null, ...fields};
}
function evidenceBody(fields = {}) {
  const times = [0, 0.5, 1];
  return {format: 'glitnir.evidence/v1', series: {times, values: times.map(t => [t, -t]), names: ['x', 'y']},
    provenance: [['solver', 'rk4'], ['step', '1/2']], finite: true, ...fields};
}
const EVIDENCE_TEXT = 'def M := 1\n-- @evidence simulate M (h := 1/10)';

test('a phase plane draws two series against each other beside the time series', async () => {
  const n = 500;
  const times = Array.from({length: n}, (_, i) => i / 10);
  const values = times.map(t => [Math.cos(t), Math.sin(t), t]);
  const body = plane => evidenceBody({series: {times, values, names: ['x', 'y', 'z']}, ...(plane ? {plane} : {})});
  const snapshot = plane => evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'current', snapshot: body(plane)})]);
  let window = await renderSnapshot(snapshot([0, 1]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    const phase = card.querySelector('.pane.phase svg');
    assert.ok(phase, 'the phase panel is drawn');
    assert.match(phase.getAttribute('aria-label'), /x against y/);
    const orbit = phase.querySelector('path.orbit').getAttribute('d');
    assert.equal((orbit.match(/L/g) || []).length, n - 1);
    assert.ok(phase.querySelector('circle'), 'the start is marked');
    assert.equal(card.querySelectorAll('.evidence-charts .pane').length, 2, 'the time series stays');
    assert.match(phase.textContent, /1\.0 x/);
  } finally { window.close(); }
  window = await renderSnapshot(snapshot(null));
  try {
    const card = window.document.querySelector('#doc .evidence');
    assert.equal(card.querySelector('.pane.phase'), null);
    assert.equal(card.querySelectorAll('.evidence-charts .pane').length, 1);
  } finally { window.close(); }
});

test('missing values break the drawn series and non-finite runs say so', async () => {
  const series = {times: [0, 1, 2, 3, 4, 5], values: [[0, null], [1, null], [null, null], [3, null], [4, null], [null, null]], names: ['x', 'y']};
  let window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'current', snapshot: evidenceBody({series, plane: [0, 1], finite: false})})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    const path = card.querySelector('.evidence-charts path[stroke-width="2"]').getAttribute('d');
    assert.equal((path.match(/M/g) || []).length, 2, 'the missing value starts a new segment');
    assert.doesNotMatch(path, /NaN/);
    assert.match(card.textContent, /Some values were not finite/);
    assert.equal(card.querySelector('.pane.phase'), null);
    assert.match(card.textContent, /The phase plane of x against y has no finite values to draw/);
  } finally { window.close(); }
  const single = {times: [0, 1, 2], values: [[1], [null], [2]], names: ['x']};
  window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'current', snapshot: evidenceBody({series: single})})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    assert.equal(card.querySelector('.evidence-charts path[stroke-width="2"]').getAttribute('d'), '');
    assert.equal(card.querySelectorAll('.evidence-charts circle.dot-sample').length, 2, 'each isolated sample is a dot');
  } finally { window.close(); }
});

test('the largest evidence the server accepts is drawn', async () => {
  const times = Array.from({length: 4000}, (_, i) => i);
  const names = Array.from({length: 16}, (_, k) => `s${k}`);
  const series = {times, values: times.map(t => names.map((_, k) => t * k)), names};
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'current', snapshot: evidenceBody({series, plane: [1, 15]})})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    assert.equal(card.querySelectorAll('.evidence-charts path[stroke-width="2"]').length, 16);
    assert.ok(card.querySelector('.pane.phase path.orbit'));
  } finally { window.close(); }
});

test('evidence cards show each status, provenance and the run action', async () => {
  const cases = [
    ['never', null, 'Never run', 'Run', /Not run yet/],
    ['current', evidenceBody(), 'Current', 'Run again', null],
    ['stale', evidenceBody(), 'Out of date', 'Run again', /Out of date: the source or its environment changed/],
    ['running', evidenceBody(), 'Running', null, /Running in Lean and the provider/],
  ];
  for (const [status, snapshot, label, button, note] of cases) {
    const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status, snapshot})]));
    try {
      const card = window.document.querySelector('#doc .evidence');
      assert.equal(card.querySelector('.box-head .pill').textContent, label, status);
      assert.match(card.querySelector('.box-head').textContent, /simulate M · demo/);
      const run = card.querySelector('[data-act="evidence-run"]');
      assert.equal(run?.textContent ?? null, button, status);
      if (note) assert.match(card.textContent, note);
      if (status === 'running') assert.equal(card.querySelector('.evidence-charts'), null, 'a running card waits for its result');
      else if (snapshot) {
        assert.ok(card.querySelector('.evidence-charts svg'));
        assert.equal(card.querySelector('.evidence-charts .pane').classList.contains('dim'), status === 'stale');
        assert.deepEqual([...card.querySelectorAll('.evidence-provenance tr')].map(row => [row.querySelector('th').textContent, row.querySelector('td').textContent]), [['solver', 'rk4'], ['step', '1/2']]);
      }
      assert.equal(window.document.querySelector('#doc pre').closest('section').nextElementSibling, card, 'the card follows its source cell');
    } finally { window.close(); }
  }
});

test('evidence for matching inputs with unverified provenance reads Unverified, not out of date', async () => {
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'current', snapshot: evidenceBody(), uncertain: true})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Unverified');
    assert.match(card.textContent, /Unverified: Glitnir cannot confirm that this notebook.s recorded inputs are current \(in a Lake project, that compiled imports match their sources\)\. Running this again will not change that; proof verdicts are unaffected\./);
    assert.doesNotMatch(card.textContent, /Out of date/);
    assert.equal(card.querySelector('.evidence-charts .pane').classList.contains('dim'), false, 'unverified evidence is not dimmed as stale');
  } finally { window.close(); }
});

test('the run action posts the saved source digest and the directive line', async () => {
  const requests = [];
  let reread;
  const refreshed = new Promise(resolve => { reread = resolve; });
  const onMessage = message => {
    requests.push(message);
    if (message.path === '/api/notebook' && requests.some(r => r.path === '/api/evidence/run')) reread();
  };
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry()]), {onMessage});
  try {
    const button = window.document.querySelector('[data-act="evidence-run"]');
    assert.equal(button.dataset.sha, 'a'.repeat(64));
    // The digest the card was drawn for is posted, never whatever the renderer
    // holds when the click arrives: make the two differ.
    button.dataset.sha = 'b'.repeat(64);
    button.click();
    await refreshed;
    const run = requests.filter(r => r.path === '/api/evidence/run');
    assert.equal(run.length, 1);
    assert.equal(run[0].method, 'POST');
    assert.deepEqual(JSON.parse(run[0].body), {sha256: 'b'.repeat(64), line: 2});
  } finally { window.close(); }
});

test('polling speeds up while an evidence run is in progress', async () => {
  let interval;
  const entry = evidenceEntry({status: 'running'});
  const snapshot = evidenceSnapshot(EVIDENCE_TEXT, [entry]);
  const window = await renderSnapshot(snapshot, {onPoll: (_, delay) => { interval = delay; }});
  try {
    assert.equal(interval, 1000);
    entry.status = 'current'; entry.snapshot = evidenceBody();
    await window.glitnirPoll();
    assert.equal(interval, 4000);
    assert.equal(window.document.querySelector('#doc .evidence .pill').textContent, 'Current');
  } finally { window.close(); }
});

test('evidence errors, failed runs and unavailable providers stay on their own card', async () => {
  const text = 'def M := 1\n-- @evidence simulate M (h := oops)\n-- @evidence simulate M\n-- @evidence simulate M (h := 1)\n-- @evidence simulate M (h := 2)';
  const hostile = '<img src=x onerror=alert(1)>';
  const window = await renderSnapshot(evidenceSnapshot(text, [
    evidenceEntry({line: 2, error: `Bad option ${hostile}`}),
    evidenceEntry({line: 3, status: 'current', run_error: `crashed ${hostile}`, snapshot: evidenceBody({
      series: {times: [0], values: [[1]], names: [hostile]}, provenance: [[hostile, hostile]]})}),
    evidenceEntry({line: 4, status: 'current', unavailable: 'Demo support is not installed.', snapshot: evidenceBody()}),
    evidenceEntry({line: 5, verb: hostile, target: hostile, provider: hostile, unavailable: `Missing ${hostile}`}),
  ]));
  try {
    const cards = [...window.document.querySelectorAll('#doc .evidence')];
    assert.equal(cards.length, 4);
    assert.equal((cards[3].querySelector('.box-head').textContent.match(/<img/g) || []).length, 3, 'verb, target and provider are text');
    assert.match(cards[3].textContent, /Missing <img/);
    assert.match(cards[0].textContent, /Bad option <img/);
    assert.equal(cards[0].querySelector('[data-act="evidence-run"]'), null);
    assert.equal(cards[0].querySelector('.pill'), null);
    assert.match(cards[1].textContent, /The last run failed: crashed <img/);
    assert.ok(cards[1].querySelector('[data-act="evidence-run"]'), 'a failed run may be tried again');
    assert.equal(window.document.querySelectorAll('#doc img').length, 0, 'provider text is never markup');
    assert.match(cards[1].querySelector('.evidence-provenance th').textContent, /<img/);
    assert.match(cards[2].textContent, /Demo support is not installed\. Saved evidence remains viewable/);
    assert.ok(cards[2].querySelector('.evidence-charts svg'));
    assert.equal(cards[2].querySelector('[data-act="evidence-run"]'), null);
  } finally { window.close(); }
});

test('saved evidence without its provider still says when it is out of date', async () => {
  const text = 'def M := 1\n-- @evidence orbit M (n := 2)';
  const reason = 'No installed provider runs `@evidence orbit`.';
  const window = await renderSnapshot(evidenceSnapshot(text, [
    evidenceEntry({verb: 'orbit', provider: null, error: reason, status: 'stale', snapshot: evidenceBody()}),
  ]), {katex: true});
  const shows = (card, where) => {
    const pill = card.querySelector('.pill');
    assert.deepEqual([pill.textContent, pill.dataset.tone], ['Out of date', 'amber'], where);
    const notes = [...card.querySelectorAll('.note-line')].map(n => n.textContent);
    assert.equal(notes[0], `${reason} Saved evidence remains viewable.`, where);
    assert.match(notes[1], /^Out of date: the source or its environment changed since this run\.$/, where);
    assert.ok(card.querySelector('.evidence-charts .pane.dim'), where);
    assert.equal(card.querySelector('[data-act="evidence-run"]'), null, where);
  };
  try {
    shows(window.document.querySelector('#doc .evidence'), 'preview');
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try { shows(page.window.document.querySelector('.evidence'), 'export'); } finally { page.window.close(); }
  } finally { window.close(); }
});

test('an errored evidence card shows its error, then at most the failed run', async () => {
  const text = 'def M := 1\n-- @evidence simulate M (h := oops)';
  const window = await renderSnapshot(evidenceSnapshot(text, [evidenceEntry({error: 'Bad option.', status: 'stale',
    unavailable: 'Demo support is not installed.', run_error: 'crashed', snapshot: evidenceBody()})]));
  try {
    const notes = [...window.document.querySelectorAll('#doc .evidence .note-line')].map(n => n.textContent);
    assert.deepEqual(notes, ['Bad option. Saved evidence remains viewable.', 'The last run failed: crashed']);
  } finally { window.close(); }
});

// A saved failed run as the server lists it on a card.
function evidenceFailure(fields = {}) {
  return {kind: 'lean', message: "Line 1: unknown identifier 'x'", created: '2026-10-15T12:00:00+00:00', status: 'current', ...fields};
}

test('a saved failed run reads Failed with its message, never Never run', async () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'failed', failure: evidenceFailure({message: `Line 1: ${hostile}`})})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    const pill = card.querySelector('.box-head .pill');
    assert.deepEqual([pill.textContent, pill.dataset.tone], ['Failed', 'red']);
    const notes = [...card.querySelectorAll('.note-line')];
    assert.deepEqual(notes.map(n => [n.textContent, n.dataset.tone]), [[`The last run failed on 2026-10-15: Line 1: ${hostile}`, 'red']]);
    assert.equal(window.document.querySelectorAll('#doc img').length, 0, 'the saved message is text');
    assert.doesNotMatch(card.textContent, /Not run yet/);
    const run = card.querySelector('[data-act="evidence-run"]');
    assert.equal(run.textContent, 'Run again');
    assert.ok(run.classList.contains('primary'));
  } finally { window.close(); }
});

test('a failure after a current run notes it above the chart', async () => {
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'current', snapshot: evidenceBody(), failure: evidenceFailure()})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Current');
    const note = card.querySelector('.note-line');
    assert.equal(note.textContent, "The last run failed on 2026-10-15: Line 1: unknown identifier 'x'");
    assert.equal(note.dataset.tone, 'red');
    assert.ok(note.compareDocumentPosition(card.querySelector('.evidence-charts')) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'the note comes before the chart');
    const run = card.querySelector('[data-act="evidence-run"]');
    assert.equal(run.textContent, 'Run again');
    assert.ok(run.classList.contains('secondary'), 'a current card is not urged to run');
  } finally { window.close(); }
});

test('an out-of-date failure without saved evidence says an earlier run failed', async () => {
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'stale', failure: evidenceFailure({status: 'stale'})})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    const pill = card.querySelector('.box-head .pill');
    assert.deepEqual([pill.textContent, pill.dataset.tone], ['Out of date', 'amber']);
    const notes = [...card.querySelectorAll('.note-line')].map(n => [n.textContent, n.dataset.tone]);
    assert.deepEqual(notes, [["An earlier run, on different source or environment, failed: Line 1: unknown identifier 'x'", 'amber']]);
    assert.doesNotMatch(card.textContent, /Not run yet/);
    const run = card.querySelector('[data-act="evidence-run"]');
    assert.equal(run.textContent, 'Run again');
    assert.ok(run.classList.contains('primary'));
  } finally { window.close(); }
});

test('this session\'s run error is shown in place of a saved failure', async () => {
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'failed', run_error: 'crashed', failure: evidenceFailure()})]));
  try {
    const notes = [...window.document.querySelectorAll('#doc .evidence .note-line')].map(n => n.textContent);
    assert.deepEqual(notes, ['The last run failed: crashed']);
  } finally { window.close(); }
});

test('a run that failed and was saved this session offers Run again', async () => {
  // The server shows this session's error in place of the failure it saved.
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'failed', run_error: 'Line 1: unknown identifier', failure: null})]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Failed');
    assert.doesNotMatch(card.textContent, /Not run yet/);
    assert.equal(card.querySelector('[data-act="evidence-run"]').textContent, 'Run again');
  } finally { window.close(); }
});

test('an unsaved run error comes first and the saved failure reads as earlier', async () => {
  const busy = 'Another Lean run is in progress; retry when it finishes.';
  const window = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [
    evidenceEntry({status: 'failed', run_error: busy, failure: evidenceFailure({earlier: true})}),
  ]));
  try {
    const card = window.document.querySelector('#doc .evidence');
    const notes = [...card.querySelectorAll('.note-line')].map(n => [n.textContent, n.dataset.tone]);
    assert.deepEqual(notes, [
      [`The last run failed: ${busy}`, 'red'],
      ["An earlier run failed on 2026-10-15: Line 1: unknown identifier 'x'", 'red'],
    ]);
    assert.equal(card.querySelector('[data-act="evidence-run"]').textContent, 'Run again');
  } finally { window.close(); }
});

test('saved failures shown as recorded say so, on the page and in its export', async () => {
  const text = 'def M := 1\n-- @evidence simulate M\n-- @evidence simulate M (h := 1)';
  const window = await renderSnapshot(evidenceSnapshot(text, [
    evidenceEntry({line: 2, status: 'failed', failure: evidenceFailure()}),
    evidenceEntry({line: 3, status: 'current', snapshot: evidenceBody(), failure: evidenceFailure({message: 'later'})}),
  ], {preview: {mode: 'project', recorded: true, notice: 'Saved results, shown as recorded.', project: {kind: 'lake', root: '.', toolchain: 't'}}}), {katex: true});
  const shows = (d, where) => {
    const cards = [...d.querySelectorAll('.evidence')];
    assert.deepEqual(cards.map(c => c.querySelector('.pill').textContent), ['Failed, as recorded', 'As recorded'], where);
    assert.equal(cards[0].querySelector('.pill').dataset.tone, 'red', where);
    assert.match(cards[0].textContent, /The last run failed on 2026-10-15: Line 1: unknown identifier 'x'/, where);
    assert.match(cards[1].textContent, /The last run failed on 2026-10-15: later/, where);
    assert.equal(d.querySelectorAll('[data-act="evidence-run"]').length, 0, where);
  };
  try {
    shows(window.document.getElementById('doc'), 'page');
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try { shows(page.window.document, 'export'); } finally { page.window.close(); }
  } finally { window.close(); }
});

test('a directive without its provider shows why and keeps saved evidence', async () => {
  const text = 'def M := 1\n-- @evidence orbit M\n-- @evidence orbit M (n := 2)';
  const reason = 'No installed provider runs `@evidence orbit`. (Provider demo failed to load: <b>boom</b>)';
  const window = await renderSnapshot(evidenceSnapshot(text, [
    evidenceEntry({line: 2, verb: 'orbit', provider: null, error: reason}),
    evidenceEntry({line: 3, verb: 'orbit', provider: null, error: reason, status: 'current', snapshot: evidenceBody()}),
  ]), {katex: true});
  try {
    const doc = window.document.getElementById('doc');
    const note = doc.querySelector('.note-line[data-document-start="2"]');
    assert.match(note.textContent, /Provider demo failed to load: <b>boom<\/b>/);
    assert.equal(doc.querySelectorAll('b').length, 0, 'the reason is text');
    const cards = [...doc.querySelectorAll('.evidence')];
    assert.deepEqual(cards.map(card => card.dataset.documentStart), ['3'], 'saved evidence keeps its card');
    assert.ok(cards[0].querySelector('.evidence-charts svg'));
    assert.match(cards[0].textContent, /failed to load: <b>boom<\/b>\)? Saved evidence remains viewable/);
    const pill = cards[0].querySelector('.pill');
    assert.deepEqual([pill.textContent, pill.dataset.tone], ['Saved', 'muted'], 'nothing can say it is current');
    assert.equal(cards[0].querySelector('[data-act="evidence-run"]'), null, 'nothing can run it');
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try {
      const d = page.window.document;
      assert.equal(d.querySelectorAll('.evidence .evidence-charts svg').length, 1);
      assert.match(d.body.textContent, /Provider demo failed to load/);
      assert.equal(d.querySelectorAll('button,b').length, 0);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('export shows saved evidence with its status and no run action', async () => {
  const text = 'def M := 1\n-- @evidence simulate M\n-- @evidence simulate M (h := 1)';
  const window = await renderSnapshot(evidenceSnapshot(text, [
    evidenceEntry({line: 2, status: 'stale', snapshot: evidenceBody()}),
    evidenceEntry({line: 3, status: 'running', snapshot: evidenceBody()}),
  ]), {katex: true});
  try {
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try {
      const d = page.window.document;
      const cards = [...d.querySelectorAll('.evidence')];
      assert.equal(cards.length, 2);
      assert.equal(cards[0].querySelector('.pill').textContent, 'Out of date');
      assert.equal(cards[1].querySelector('.pill').textContent, 'Running at export');
      assert.match(cards[1].textContent, /A run was in progress at export time/);
      assert.equal(d.querySelectorAll('.evidence-charts svg').length, 2, 'each card keeps its saved chart');
      assert.match(d.body.textContent, /Evidence · not proof/);
      assert.match(d.body.textContent, /solver/);
      assert.equal(d.querySelectorAll('button,script,.claim-actions').length, 0);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

const DECISION_TEXT = 'def M := 1\n-- @decide band : entailment x : x > 0 |- x >= 0';
function decisionSnapshot(text, decisions, extra = {}) {
  return evidenceSnapshot(text, [], {decisions, directive_providers: {evidence: [], decide: ['entailment']}, ...extra});
}
function servedDecision(fields = {}) {
  return decisionEntry({provider: 'demo', error: '', ...fields});
}
function decisionOutcome(fields = {}) {
  return {status: 'proven', reason: 'linear arithmetic', stages: [['search', 'found', 'linarith'], ['replay', 'ok', '']],
    block: 'theorem band : ∀ x : ℝ, x > 0 → x ≥ 0 := by\n  intro x h\n  linarith', theorem: 'band', ...fields};
}
function checkedVerification(fields = {}) {
  return {status: 'checked', message: '', axioms: ['propext', 'Classical.choice'], type: '∀ (x : Real), GT.gt x 0 → GE.ge x 0', ...fields};
}
const decisionButtons = card => [...card.querySelectorAll('.claim-actions button')].map(button => button.textContent);

test('decision cards show each status, the saved outcome and only the allowed actions', async () => {
  const unknown = decisionOutcome({status: 'unknown', reason: 'nonlinear goal', block: null, theorem: null});
  const cases = [
    ['never', null, null, 'Never run', ['Run'], /Not run yet/],
    ['running', decisionOutcome(), checkedVerification(), 'Running', ['Stop'], /Running the provider/],
    ['unknown', unknown, null, 'Unknown', ['Run again', 'Discard'], /Not decided: nonlinear goal\. This is not a refutation/],
    ['rejected', decisionOutcome(), checkedVerification({status: 'rejected', message: 'type mismatch', type: null, axioms: []}), 'Rejected', ['Run again', 'Discard'], /The kernel check rejected it: type mismatch/],
    ['candidate', decisionOutcome(), checkedVerification(), 'Candidate', ['Accept', 'Run again', 'Discard'], /saved record reports a kernel check.*Review the proposal/],
    ['accepted', decisionOutcome(), checkedVerification(), 'Accepted', ['Discard'], /Accepted: this block follows the directive/],
    ['stale', decisionOutcome(), checkedVerification(), 'Out of date', ['Run again', 'Discard'], /Out of date: the source through this directive or its environment changed/],
  ];
  for (const [status, outcome, verification, label, buttons, note] of cases) {
    const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status, outcome, verification})]));
    try {
      const card = window.document.querySelector('#doc .decision');
      assert.equal(card.querySelector('.box-head .pill').textContent, label, status);
      assert.match(card.querySelector('.box-head').textContent, /band · entailment · demo/);
      assert.equal(card.querySelector('.decision-goal').textContent, 'entailment x : x > 0 |- x >= 0');
      assert.deepEqual(decisionButtons(card), buttons, status);
      assert.match(card.textContent, note, status);
      assert.equal(window.document.querySelector('#doc pre').closest('section').nextElementSibling, card, 'the card follows its source cell');
      const block = card.querySelector('.decision-block');
      if (status === 'running') assert.equal(block, null, 'a running card waits for its result');
      else if (outcome?.block) {
        assert.equal(block.textContent, outcome.block, 'the whole block is readable');
        assert.deepEqual([...card.querySelectorAll('.decision-stages tbody tr')].map(row => [...row.cells].map(c => c.textContent)), [['search', 'found', 'linarith'], ['replay', 'ok', '']]);
      }
      const kernel = [...card.querySelectorAll('.decision-field')].find(field => /Kernel statement/.test(field.textContent));
      if (['candidate', 'accepted', 'stale'].includes(status)) {
        assert.equal(kernel.querySelector('pre').textContent, '∀ (x : Real), GT.gt x 0 → GE.ge x 0');
        assert.match(card.querySelector('.decision-axioms').textContent, /Assumptions: propext, Classical\.choice/);
        assert.match(card.querySelector('.decision-claim').textContent, /proposed a proof, theorem band: linear arithmetic/);
      } else assert.equal(kernel, undefined, status);
      if (status === 'candidate') assert.equal(card.querySelector('[data-act="accept"]').dataset.key, 'd'.repeat(64));
    } finally { window.close(); }
  }
});

test('provider results that cannot be compared say to check the saved file, not to run again', async () => {
  const evidence = await renderSnapshot(evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'stale', snapshot: evidenceBody(), unmatched: true})]));
  try {
    const card = evidence.document.querySelector('#doc .evidence');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Not compared');
    assert.match(card.textContent, /Not compared: Glitnir cannot match this notebook.s current inputs to the recorded ones.*Check the saved file, then run this again\./);
    assert.doesNotMatch(card.textContent, /Run it again to update it/);
  } finally { evidence.close(); }
  const decision = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'stale', outcome: decisionOutcome(), verification: checkedVerification(), unmatched: true})]));
  try {
    const card = decision.document.querySelector('#doc .decision');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Not compared');
    assert.match(card.textContent, /Check the saved file, then run this again/);
    assert.deepEqual(decisionButtons(card), ['Run again', 'Discard'], 'nothing to accept');
  } finally { decision.close(); }
});

test('an unverified candidate keeps Accept and says the project check judges it', async () => {
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification(), uncertain: true})]));
  try {
    const card = window.document.querySelector('#doc .decision');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Candidate');
    assert.deepEqual(decisionButtons(card), ['Accept', 'Run again', 'Discard']);
    assert.match(card.textContent, /Unverified: Glitnir cannot confirm that this notebook.s recorded inputs are current/);
    assert.match(card.textContent, /recorded as checked when it was run, not checked on this machine now, and its assumptions are as recorded; accepting inserts the block, and the next project check judges it/);
  } finally { window.close(); }
});

test('decision actions post the saved digest and line, and accept goes only to the editor', async () => {
  const requests = [];
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification()})]), {onMessage: message => requests.push(message)});
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));
  try {
    const card = () => window.document.querySelector('#doc .decision');
    assert.equal(card().querySelector('[data-act="decision-run"]').dataset.sha, 'a'.repeat(64));
    card().querySelector('[data-act="decision-run"]').click();
    await settle();
    card().querySelector('[data-act="decision-discard"]').click();
    await settle();
    card().querySelector('[data-act="accept"]').click();
    await settle();
    const posts = requests.filter(r => r.method === 'POST');
    assert.deepEqual(posts.map(r => [r.path, JSON.parse(r.body)]), [
      ['/api/decide/run', {sha256: 'a'.repeat(64), line: 2}],
      ['/api/decide/discard', {sha256: 'a'.repeat(64), line: 2}],
    ]);
    assert.deepEqual(requests.filter(r => r.type === 'acceptDecision').map(r => ({...r})), [{type: 'acceptDecision', key: 'd'.repeat(64)}]);
    assert.equal(requests.filter(r => /accept/.test(r.path || '')).length, 0, 'accepting is never a server call');
  } finally { window.close(); }
});

test('a running decision can be stopped, even with unsaved edits, and polling speeds up', async () => {
  let interval;
  const requests = [];
  const entry = servedDecision({status: 'running'});
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [entry]), {onPoll: (_, delay) => { interval = delay; }, onMessage: message => requests.push(message)});
  try {
    assert.equal(interval, 1000);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    window.document.querySelector('#doc .decision [data-act="decision-stop"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(requests.filter(r => r.method === 'POST').map(r => [r.path, JSON.parse(r.body)]), [['/api/decide/stop', {}]]);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: false}}));
    Object.assign(entry, {status: 'unknown', outcome: decisionOutcome({status: 'unknown', reason: 'gave up', block: null, theorem: null})});
    await window.glitnirPoll();
    assert.equal(interval, 4000);
    assert.equal(window.document.querySelector('#doc .decision .pill').textContent, 'Unknown');
  } finally { window.close(); }
});

test('decision text from providers and the server is never markup', async () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const text = 'def M := 1\n-- @decide band : entailment x\n-- @decide other : entailment y\n-- @decide third : entailment z';
  const window = await renderSnapshot(decisionSnapshot(text, [
    servedDecision({line: 2, end_line: 2, name: hostile, kind: hostile, provider: hostile, goal: hostile, key: `"${hostile}`, status: 'candidate', run_error: `crashed ${hostile}`,
      outcome: decisionOutcome({reason: hostile, stages: [[hostile, hostile, hostile]], block: hostile, theorem: hostile}),
      verification: checkedVerification({type: hostile, axioms: [hostile]})}),
    servedDecision({line: 3, end_line: 3, status: 'rejected', outcome: decisionOutcome(), verification: checkedVerification({status: 'rejected', message: hostile}), unavailable: `Missing ${hostile}`}),
    servedDecision({line: 4, end_line: 4, error: `Bad goal ${hostile}`}),
  ]));
  try {
    const cards = [...window.document.querySelectorAll('#doc .decision')];
    assert.equal(cards.length, 3);
    assert.equal(window.document.querySelectorAll('#doc img').length, 0, 'provider text is never markup');
    assert.equal((cards[0].querySelector('.box-head').textContent.match(/<img/g) || []).length, 3, 'name, kind and provider are text');
    assert.equal(cards[0].querySelector('.decision-goal').textContent, hostile);
    assert.equal(cards[0].querySelector('.decision-block').textContent, hostile);
    assert.equal(cards[0].querySelector('[data-act="accept"]').dataset.key, `"${hostile}`, 'the key is an attribute value, never markup');
    assert.match(cards[0].textContent, /The last run failed: crashed <img/);
    assert.equal(cards[0].querySelectorAll('.decision-stages td').length, 3);
    assert.ok([...cards[0].querySelectorAll('.decision-stages td')].every(td => td.textContent === hostile));
    assert.ok([...cards[0].querySelectorAll('.decision-field pre')].some(pre => pre.textContent === hostile), 'the kernel statement is text');
    assert.match(cards[1].textContent, /Missing <img[^]*The saved outcome remains viewable/);
    assert.match(cards[1].textContent, /The kernel check rejected it: <img/);
    assert.deepEqual(decisionButtons(cards[1]), ['Discard'], 'an unavailable provider cannot run');
    assert.match(cards[2].textContent, /Bad goal <img/);
    assert.equal(cards[2].querySelector('.pill').textContent, 'Error');
    assert.deepEqual(decisionButtons(cards[2]), [], 'a directive in error cannot run');
  } finally { window.close(); }
});

// A saved failed decision run as the server lists it on a card.
function decisionFailure(fields = {}) {
  return {kind: 'refused', message: 'The goal has no variables.', created: '2026-10-25T09:00:00+00:00', status: 'current', ...fields};
}

test('a saved failed decision run reads Failed with its message, never Never run', async () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'failed', failure: decisionFailure({message: `Cannot decide ${hostile}`})})]));
  try {
    const card = window.document.querySelector('#doc .decision');
    const pill = card.querySelector('.box-head .pill');
    assert.deepEqual([pill.textContent, pill.dataset.tone], ['Failed', 'red']);
    const notes = [...card.querySelectorAll('.note-line')].map(n => [n.textContent, n.dataset.tone]);
    assert.deepEqual(notes, [[`The last run failed on 2026-10-25: Cannot decide ${hostile}`, 'red']]);
    assert.equal(window.document.querySelectorAll('#doc img').length, 0, 'the saved message is text');
    assert.doesNotMatch(card.textContent, /Not run yet/);
    assert.deepEqual(decisionButtons(card), ['Run again'], 'nothing to discard or accept');
    assert.ok(card.querySelector('[data-act="decision-run"]').classList.contains('primary'));
  } finally { window.close(); }
});

test('a decision failure after a candidate notes it above the outcome and keeps Accept', async () => {
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification(), failure: decisionFailure()})]));
  try {
    const card = window.document.querySelector('#doc .decision');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Candidate');
    const note = card.querySelector('.note-line');
    assert.deepEqual([note.textContent, note.dataset.tone], ['The last run failed on 2026-10-25: The goal has no variables.', 'red']);
    assert.ok(note.compareDocumentPosition(card.querySelector('.decision-claim')) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'the note comes before the outcome');
    assert.deepEqual(decisionButtons(card), ['Accept', 'Run again', 'Discard']);
  } finally { window.close(); }
});

test('an accepted decision shows no saved failure note', async () => {
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'accepted', outcome: decisionOutcome(), verification: checkedVerification(), failure: decisionFailure()})]));
  try {
    const card = window.document.querySelector('#doc .decision');
    assert.equal(card.querySelector('.box-head .pill').textContent, 'Accepted');
    assert.doesNotMatch(card.textContent, /failed/);
    assert.deepEqual(decisionButtons(card), ['Discard']);
  } finally { window.close(); }
});

test('an out-of-date decision failure without an outcome says an earlier run failed', async () => {
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'stale', failure: decisionFailure({status: 'stale'})})]));
  try {
    const card = window.document.querySelector('#doc .decision');
    const pill = card.querySelector('.box-head .pill');
    assert.deepEqual([pill.textContent, pill.dataset.tone], ['Out of date', 'amber']);
    const notes = [...card.querySelectorAll('.note-line')].map(n => [n.textContent, n.dataset.tone]);
    assert.deepEqual(notes, [['An earlier run, on different source or environment, failed: The goal has no variables.', 'amber']]);
    assert.doesNotMatch(card.textContent, /Not run yet/);
    assert.deepEqual(decisionButtons(card), ['Run again']);
    assert.ok(card.querySelector('[data-act="decision-run"]').classList.contains('primary'));
  } finally { window.close(); }
});

test('this session\'s decision run error replaces the saved failure, or comes before an earlier one', async () => {
  const busy = 'Another Lean run is in progress; retry when it finishes.';
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [
    servedDecision({status: 'failed', run_error: 'The goal has no variables.', failure: null}),
    servedDecision({line: 3, end_line: 3, key: 'e'.repeat(64), status: 'failed', run_error: 'crashed', failure: decisionFailure()}),
    servedDecision({line: 4, end_line: 4, key: 'f'.repeat(64), status: 'failed', run_error: busy, failure: decisionFailure({earlier: true})}),
  ]));
  try {
    const cards = [...window.document.querySelectorAll('#doc .decision')];
    const notes = card => [...card.querySelectorAll('.note-line')].map(n => n.textContent);
    assert.deepEqual(notes(cards[0]), ['The last run failed: The goal has no variables.']);
    assert.deepEqual(decisionButtons(cards[0]), ['Run again']);
    assert.doesNotMatch(cards[0].textContent, /Not run yet/);
    assert.deepEqual(notes(cards[1]), ['The last run failed: crashed']);
    assert.deepEqual(notes(cards[2]), [`The last run failed: ${busy}`, 'An earlier run failed on 2026-10-25: The goal has no variables.']);
  } finally { window.close(); }
});

test('saved decision failures shown as recorded say so, on the page and in its export', async () => {
  const text = 'def M := 1\n-- @decide band : entailment |- 1 = 1\n-- @decide other : entailment |- 2 = 2';
  const window = await renderSnapshot(decisionSnapshot(text, [
    servedDecision({line: 2, end_line: 2, status: 'failed', failure: decisionFailure()}),
    servedDecision({line: 3, end_line: 3, key: 'e'.repeat(64), status: 'uncompared', outcome: decisionOutcome(), verification: checkedVerification(), failure: decisionFailure({message: 'later', status: 'uncompared'})}),
  ], {preview: {mode: 'project', recorded: true, notice: 'Saved results, shown as recorded.', project: {kind: 'lake', root: '.', toolchain: 't'}}}), {katex: true});
  const shows = (d, where) => {
    const cards = [...d.querySelectorAll('.decision')];
    assert.equal(cards[0].querySelector('.pill').textContent, 'Failed, as recorded', where);
    assert.equal(cards[0].querySelector('.pill').dataset.tone, 'red', where);
    assert.match(cards[0].textContent, /The last run failed on 2026-10-25: The goal has no variables\./, where);
    assert.match(cards[1].textContent, /The last run failed on 2026-10-25: later/, where);
    assert.equal(d.querySelectorAll('[data-act="decision-run"]').length, 0, where);
  };
  try {
    shows(window.document.getElementById('doc'), 'page');
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try { shows(page.window.document, 'export'); } finally { page.window.close(); }
  } finally { window.close(); }
});

test('a decision without its provider keeps its saved outcome but cannot run or be accepted', async () => {
  const text = 'def M := 1\n-- @decide band : entailment x : x > 0 |- x >= 0\n-- @decide other : entailment x : x > 1 |- x >= 0';
  const reason = 'No installed provider decides `entailment` goals.';
  const window = await renderSnapshot(decisionSnapshot(text, [
    decisionEntry({line: 2, end_line: 2, error: reason}),
    decisionEntry({line: 3, end_line: 3, name: 'other', error: reason, status: 'candidate', outcome: decisionOutcome({theorem: 'other'}), verification: checkedVerification()}),
  ], {directive_providers: {evidence: [], decide: []}}));
  try {
    const doc = window.document.getElementById('doc');
    assert.match(doc.querySelector('.note-line[data-document-start="2"]').textContent, /No installed provider decides/);
    const cards = [...doc.querySelectorAll('.decision')];
    assert.deepEqual(cards.map(card => card.dataset.documentStart), ['3'], 'a saved outcome keeps its card');
    assert.equal(cards[0].querySelector('.pill').textContent, 'Candidate');
    assert.match(cards[0].textContent, /No installed provider decides `entailment` goals\. The saved outcome remains viewable/);
    assert.ok(cards[0].querySelector('.decision-block'));
    assert.deepEqual(decisionButtons(cards[0]), ['Discard']);
  } finally { window.close(); }
});

test('the editor preview styles never hide decision or evidence actions', async () => {
  const css = readFileSync(path.resolve(__dirname, '../media/preview.css'), 'utf8');
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(body)) assert.doesNotMatch(selector, /data-act|claim-actions/, selector.trim());
  }
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification()})]));
  try {
    const style = window.document.createElement('style');
    style.textContent = css;
    window.document.head.append(style);
    window.document.body.classList.add('glitnir-preview');
    for (const act of ['accept', 'decision-run', 'decision-discard']) {
      const button = window.document.querySelector(`#doc .decision [data-act="${act}"]`);
      assert.notEqual(window.getComputedStyle(button).display, 'none', act);
    }
  } finally { window.close(); }
});

test('a decision record missing its stages or axioms still renders', async () => {
  const outcome = decisionOutcome(); delete outcome.stages;
  const verification = checkedVerification(); delete verification.axioms;
  const window = await renderSnapshot(decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'candidate', outcome, verification})]));
  try {
    const card = window.document.querySelector('#doc .decision');
    assert.equal(card.querySelector('.decision-stages'), null);
    assert.match(card.querySelector('.decision-axioms').textContent, /Assumptions: none/);
    assert.equal(card.querySelector('.decision-block').textContent, outcome.block);
  } finally { window.close(); }
});

test('without the editor a candidate says where to accept it', async () => {
  const snapshot = decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification()})]);
  const window = await renderSnapshot(snapshot, {browser: true});
  try {
    const card = window.document.querySelector('#doc .decision');
    assert.equal(card.querySelector('[data-act="accept"]'), null);
    assert.deepEqual(decisionButtons(card), ['Run again', 'Discard']);
    assert.match(card.textContent, /Accept it from the editor's preview/);
  } finally { window.close(); }
});

test('export shows decision status, outcome, kernel statement and block without actions', async () => {
  const text = 'def M := 1\n-- @decide band : entailment x : x > 0 |- x >= 0\n-- @decide other : entailment x : x > 1 |- x >= 0';
  const window = await renderSnapshot(decisionSnapshot(text, [
    servedDecision({line: 2, end_line: 2, status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification()}),
    servedDecision({line: 3, end_line: 3, name: 'other', status: 'running', outcome: decisionOutcome({status: 'unknown', reason: 'gave up', block: null, theorem: null})}),
  ]), {katex: true});
  try {
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try {
      const d = page.window.document;
      const cards = [...d.querySelectorAll('.decision')];
      assert.equal(cards.length, 2);
      assert.equal(cards[0].querySelector('.pill').textContent, 'Candidate');
      assert.match(cards[0].textContent, /Kernel statement/);
      assert.match(cards[0].textContent, /GT\.gt x 0/);
      assert.equal(cards[0].querySelector('.decision-block').textContent, decisionOutcome().block);
      assert.equal(cards[0].querySelectorAll('.decision-stages tbody tr').length, 2);
      assert.equal(cards[1].querySelector('.pill').textContent, 'Running at export');
      assert.match(cards[1].textContent, /A run was in progress at export time[^]*Not decided: gave up/);
      assert.equal(d.querySelectorAll('button,script,.claim-actions,[data-key]').length, 0);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('Export HTML uses the whole saved notebook with statements and proofs even from source mode', async () => {
  const snapshot = {
    file: 'Math.lean', sha256: 'a'.repeat(64), checking: ['agree'], check_errors: {},
    cells: [
      {index: 0, kind: 'prose', start: 1, end: 7, text: '/-! -/', markdown: '# Offline\n\nA formula $x^2$.'},
      {index: 1, kind: 'claim', id: 'agree', start: 8, end: 10, text: 'theorem agree : True := by\n  trivial'},
    ],
    claims: [{name: 'agree', keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'stale', reason: 'context changed', uses: [], context: 'c'.repeat(64), doc: 'Outputs agree: $o_A = o_B$.', record: null, refutation: {context: 'd'.repeat(64), verdict: 'holds', script: ['exact saved_negation']}}],
    links: [], revisions: [], assets: [],
  };
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const saved = [];
    window.glitnirHost.saveHTML = async html => saved.push(html);
    window.document.querySelector('[data-mode="source"]').click();
    await window.document.getElementById('export-html').onclick();
    assert.equal(saved.length, 1);
    const page = new JSDOM(saved[0]);
    try {
      const d = page.window.document;
      assert.match(d.body.textContent, /A formula/);
      assert.match(d.body.textContent, /theorem agree : True := by\s+trivial/);
      assert.match(d.body.textContent, /Out of date/);
      assert.doesNotMatch(d.body.textContent, /Checking in Lean/);
      assert.equal(d.querySelectorAll('.checking-badge').length, 0);
      assert.match(d.body.textContent, /Refutation · old context/);
      assert.match(d.body.textContent, /exact saved_negation/);
      assert.equal(d.querySelectorAll('.katex').length, 3);
      assert.equal(d.querySelector('.claim .def-lean').open, false);
      assert.equal(d.querySelectorAll('button,script').length, 0);
    } finally { page.window.close(); }
    assert.equal(window.document.getElementById('export-html').disabled, false);
  } finally { window.close(); }
});

test('export refuses unreadable notebook or metadata snapshots', async () => {
  for (const error of ['error', 'metadata_error']) {
    const window = await renderSnapshot({file: 'Broken.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, cells: [], claims: [], links: [], revisions: [], assets: [], [error]: 'Unreadable saved notebook'}, {katex: true});
    try {
      let saved = false;
      window.glitnirHost.saveHTML = async () => { saved = true; };
      await window.document.getElementById('export-html').onclick();
      assert.equal(saved, false);
      assert.match(window.document.body.textContent, /Unreadable saved notebook/);
      assert.equal(window.document.getElementById('export-html').disabled, false);
    } finally { window.close(); }
  }
});

test('export refuses source whose expanded HTML could exhaust the webview', async () => {
  const snapshot = {file: 'Huge.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 20001, text: 'def bounded := true'}],
  };
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    let saved = false;
    window.glitnirHost.saveHTML = async () => { saved = true; };
    await window.document.getElementById('export-html').onclick();
    assert.equal(saved, false);
    assert.match(window.document.body.textContent, /saved source is too large to export safely/);
  } finally { window.close(); }
});

test('reading folds keep both open and closed states through polling and view changes', async () => {
  const snapshot = {file: 'Folds.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 5, text: 'def value : Nat := 3\n\ndef second : Nat := 4'}],
  };
  let poll;
  const window = await renderSnapshot(snapshot, {onPoll: fn => { poll = fn; }});
  try {
    const d = window.document;
    d.querySelector('details.def-lean summary').click();
    d.querySelector('details.def-lean summary').focus();
    await poll();
    assert.equal(d.querySelector('details.def-lean').open, true);
    assert.equal(d.querySelectorAll('details.def-lean')[1].open, false);
    assert.equal(d.activeElement, d.querySelector('details.def-lean summary'));
    snapshot.cells[0].start += 10;
    snapshot.cells[0].end += 10;
    snapshot.sha256 = 'b'.repeat(64);
    await poll();
    assert.equal(d.querySelector('details.def-lean').open, true);
    snapshot.cells.push({index: 1, kind: 'lean', start: 30, end: 34, text: 'namespace Other\n\ndef value : Nat := 3\n\nend Other'});
    await poll();
    assert.equal(d.querySelectorAll('details.def-lean')[0].open, true);
    assert.equal(d.querySelectorAll('details.def-lean')[2].open, false, 'identical definitions have separate fold states');
    d.querySelector('details.def-lean summary').click();
    await poll();
    assert.equal(d.querySelector('details.def-lean').open, false);
    d.querySelector('[data-mode="source"]').click();
    await poll();
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(d.querySelector('details.def-lean').open, false);
    d.getElementById('panel-hide').click();
  } finally { window.close(); }
});

test('definition namespace labels follow nested namespaces and sections across cells', async () => {
  const texts = [
    'namespace Outer',
    'namespace Inner\nsection local_section\ndef first : Nat := 1',
    'end local_section\nend Inner\ndef second : Nat := 2',
    'namespace «Other space»\ndef third : Nat := 3\nend «Other space»',
    'end Outer\ndef outside : Nat := 4',
  ];
  const snapshot = {file: 'Scopes.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: texts.flatMap((text, i) => [
      {index: i * 2, kind: 'lean', start: i * 20 + 1, end: i * 20 + text.split('\n').length, text},
      {index: i * 2 + 1, kind: 'prose', start: i * 20 + 10, end: i * 20 + 12, markdown: 'Between declarations'},
    ]),
  };
  const window = await renderSnapshot(snapshot);
  try {
    const doc = window.document.getElementById('doc');
    const cards = [...doc.querySelectorAll('.definition')];
    assert.deepEqual(cards.map(card => card.querySelector('.def-namespace')?.textContent || ''), [
      'Namespace Outer.Inner', 'Namespace Outer', 'Namespace Outer.«Other space»', '',
    ]);
    assert.ok([...doc.querySelectorAll('.setup-cell')].every(cell => !/namespace |end (?:Inner|Outer|«Other)/.test(cell.textContent)));
    assert.doesNotMatch(doc.textContent, /section local_section|end local_section/);
  } finally { window.close(); }
});


test('uncertain scope syntax stays in Lean and namespace labels escape quoted names', async () => {
  const snapshot = {file: 'Scopes.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 3, text: 'namespace «<img src=x onerror=alert(1)>»\ndef value : Nat := 1\nend «<img src=x onerror=alert(1)>»'}],
  };
  let poll;
  const window = await renderSnapshot(snapshot, {onPoll: fn => { poll = fn; }});
  try {
    const d = window.document;
    assert.equal(d.querySelector('.definition .def-namespace').textContent, 'Namespace «<img src=x onerror=alert(1)>»');
    assert.equal(d.querySelector('#doc img'), null);
    for (const text of [
      'namespace Outer\ndef value : Nat := 1\nend Wrong',
      'namespace Outer -- extra syntax\ndef value : Nat := 1\nend Outer',
      'open Nat in\nnamespace Outer\ndef value : Nat := 1\nend Outer',
      'namespace Outer\ndef text := "line\nnamespace Fake\nline"\nend Outer',
      'namespace Outer\n/- nested /- comment -/ -/\ndef value : Nat := 1\nend Outer',
    ]) {
      snapshot.cells[0].text = text;
      await poll();
      assert.equal(d.querySelector('#doc .def-namespace'), null);
      assert.match(d.getElementById('doc').textContent, /namespace Outer/);
    }
  } finally { window.close(); }
});


test('claims retain namespace context when their surrounding setup boxes disappear', async () => {
  const snapshot = {file: 'ClaimScope.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, links: [], revisions: [], assets: [],
    cells: [
      {index: 0, kind: 'lean', start: 1, end: 1, text: 'namespace Outer'},
      {index: 1, kind: 'claim', start: 2, end: 2, id: 'holds', text: 'theorem holds : True := by trivial'},
      {index: 2, kind: 'lean', start: 3, end: 3, text: 'end Outer'},
    ],
    claims: [{name: 'holds', keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), record: {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}}],
  };
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const d = window.document;
    assert.equal(d.querySelector('#doc .claim .def-namespace').textContent, 'Namespace Outer');
    assert.equal(d.querySelectorAll('#doc .setup-cell').length, 0);
    assert.equal(d.querySelectorAll('#doc .cellwrap').length, 1, 'scope-only cells leave no empty space or toolbars');
    let html;
    window.glitnirHost.saveHTML = async result => { html = result; };
    await d.getElementById('export-html').onclick();
    const exported = new JSDOM(html);
    try {
      assert.equal(exported.window.document.querySelector('.claim .def-namespace').textContent, 'Namespace Outer');
    } finally { exported.window.close(); }
  } finally { window.close(); }
});


test('reading view omits scaffolding and presents mathematical content without raw Lean blocks', async () => {
  const text = [
    'import Mathlib', 'namespace Notebook.Demo', 'open Nat (zero succ)', 'section',
    '#print axioms claim', '#check Nat', '#eval 1 + 2',
    '/-- A constant. -/', 'def value : Nat := 3',
    'structure Pair where', '  left : Nat', '  right : Nat',
    'inductive Color', '| red', '| blue',
    'example : value = 3 := rfl',
    'axiom assumed : True', 'def unfinished : Nat := sorry',
    'variable (n : Nat)', 'set_option autoImplicit false',
    'end', 'end Notebook.Demo',
  ].join('\n');
  const snapshot = {file: 'Cards.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: text.split('\n').length, text}],
  };
  const window = await renderSnapshot(snapshot, {katex: true});
  window.HTMLElement.prototype.scrollIntoView = function() {};
  try {
    const d = window.document;
    const doc = d.getElementById('doc');
    assert.equal(doc.querySelectorAll('.lean-cell,.setup-cell').length, 0);
    assert.ok([...doc.querySelectorAll('pre')].every(pre => pre.closest('details.def-lean')));
    assert.ok([...doc.querySelectorAll('details.def-lean')].every(fold => !fold.open));
    assert.doesNotMatch(doc.textContent, /import Mathlib|namespace Notebook|#print|#check|#eval|open Nat/);
    assert.ok(doc.querySelectorAll('.formal-expression .katex').length >= 6);
    const definitions = [...doc.querySelectorAll('.definition')];
    assert.equal(definitions.length, 6);
    assert.ok(definitions.every(card => card.querySelector('.def-namespace').textContent === 'Namespace Notebook.Demo'));
    assert.match(definitions[0].querySelector('.card-body').textContent, /3/);
    assert.match(doc.textContent, /Fields[\s\S]*left : Nat[\s\S]*right : Nat/);
    assert.match(doc.textContent, /Constructors[\s\S]*red[\s\S]*blue/);
    assert.match(doc.textContent, /Example[\s\S]*value = 3/);
    assert.match(doc.textContent, /Assumption[\s\S]*assumed/);
    assert.match(doc.textContent, /Unfinished/);
    assert.match(doc.textContent, /Parameters[\s\S]*n : Nat/);
    assert.match(doc.textContent, /Option[\s\S]*autoImplicit false/);
    d.querySelector('[data-mode="source"]').click();
    assert.equal(d.getElementById('source').hidden, false);
    assert.match(d.getElementById('source').textContent, /import Mathlib/);
    assert.match(d.getElementById('source').textContent, /def unfinished : Nat := sorry/);
  } finally { window.close(); }
});


test('declaration presentation preserves quoted text, whitespace, comments and constructor meaning', async () => {
  const text = [
    'def        spaced : Nat := 3',
    'def bracket (s : String := "(") : Nat := 3',
    'def spaces (s : String := "a  b") : String := s',
    'def commented : Nat -- := not a value',
    ' := 3',
    'inductive Color where', '| red', '| blue',
    'example : 1 = 1 := rfl',
    "def character (c : Char := '(') : Nat := 3",
    "def primed' : Nat := 4",
  ].join('\n');
  const snapshot = {file: 'Lexical.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 9, text}],
  };
  const window = await renderSnapshot(snapshot);
  try {
    const cards = [...window.document.querySelectorAll('#doc .definition')];
    const expressions = card => [...card.querySelectorAll('.card-signature,.formal-expression')].map(el => el.textContent);
    assert.deepEqual(expressions(cards[0]), [': Nat', '3']);
    assert.deepEqual(expressions(cards[1]), ['(s : String := "(") : Nat', '3']);
    assert.deepEqual(expressions(cards[2]), ['(s : String := "a  b") : String', 's']);
    assert.deepEqual(expressions(cards[3]), [': Nat', '3']);
    assert.match(cards[4].textContent, /Constructors/);
    assert.equal(cards[5].querySelectorAll('.formal-expression').length, 1, 'a proof term belongs only in source');
    assert.deepEqual(expressions(cards[6]), ["(c : Char := '(') : Nat", '3']);
    assert.deepEqual(expressions(cards[7]), [': Nat', '4']);
  } finally { window.close(); }
});

test('common arithmetic uses mathematical notation by default', async () => {
  const snapshot = {file: 'Values.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 1, text: 'def energy (x : ℝ) : ℝ := x ^ 2 / 2'}],
  };
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const card = window.document.querySelector('#doc .definition');
    assert.ok(card.querySelector('.formal-expression .mfrac'));
    assert.ok(card.querySelector('.formal-expression .msupsub'));
  } finally { window.close(); }
});

test('Source can jump to a visible line and use one tab stop for its line links', async () => {
  const w = await renderSnapshot(projectNotebook());
  const d = w.document;
  const scrolls = [];
  w.HTMLElement.prototype.scrollIntoView = function(options) { scrolls.push([this.dataset.line, options.block]); };
  try {
    d.querySelector('[data-mode="source"]').click();
    const tabbable = () => [...d.querySelectorAll('#source [data-act="document-line"]')].filter(link => link.tabIndex === 0);
    assert.equal(tabbable().length, 1);
    const go = line => {
      d.getElementById('source-line-number').value = String(line);
      d.getElementById('source-line-form').dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    };
    go(12);
    assert.equal(d.activeElement, tabbable()[0]);
    assert.equal(d.activeElement.dataset.line, '12');
    assert.deepEqual(scrolls.at(-1), ['12', 'center']);
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
    assert.equal(d.activeElement.dataset.line, '13');
    assert.deepEqual(scrolls.at(-1), ['13', 'nearest']);
    await w.glitnirPoll();
    assert.equal(d.activeElement, tabbable()[0]);
    assert.equal(d.activeElement.dataset.line, '13');
    const input = d.getElementById('source-line-number');
    assert.equal(input.value, '12');
    input.focus();
    await w.glitnirPoll();
    assert.equal(d.activeElement, input, 'refresh keeps the line input mounted while typing');
    const toggle = d.getElementById('source-hide-comments');
    toggle.checked = true;
    toggle.dispatchEvent(new w.Event('change', {bubbles: true}));
    go(3);
    assert.match(d.getElementById('source-line-message').textContent, /Line 3 is hidden/);
    go(200);
    assert.match(d.getElementById('source-line-message').textContent, /Line 200 is not in this file/);
    go(13);
    d.activeElement.click();
    assert.equal(d.activeElement.id, 'cell-Demo.k_pos');
  } finally { w.close(); }
});

test('line indicators switch to Source, focus and highlight the range without losing reading folds', async () => {
  const snapshot = {file: 'Locations.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [
      {index: 0, kind: 'lean', start: 260, end: 261, text: 'def value : Nat :=\n  3'},
      {index: 1, kind: 'lean', start: 263, end: 263, text: 'variable (n : Nat)'},
      {index: 2, kind: 'claim', start: 265, end: 266, id: 'holds', text: 'theorem holds : True := by\n  trivial'},
    ],
    claims: [{name: 'holds', keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), record: {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}}],
  };
  let poll;
  const window = await renderSnapshot(snapshot, {katex: true, onPoll: fn => { poll = fn; }});
  const scrolled = [];
  window.HTMLElement.prototype.scrollIntoView = function(options) { scrolled.push({id: this.id, options}); };
  try {
    const d = window.document;
    d.querySelector('.definition .def-lean summary').click();
    let link = d.querySelector('.definition .lines');
    link.focus();
    await poll();
    link = d.querySelector('.definition .lines');
    assert.equal(d.activeElement, link, 'a line link keeps keyboard focus through polling before activation');
    assert.equal(link.tagName, 'A');
    assert.equal(link.textContent, 'L260–261');
    assert.match(link.getAttribute('aria-label'), /260.*261.*Source/);
    link.click();
    assert.equal(d.getElementById('source').hidden, false);
    assert.equal(d.getElementById('doc').hidden, true);
    assert.equal(d.querySelector('[data-mode="source"]').getAttribute('aria-pressed'), 'true');
    assert.equal(d.activeElement.id, 'source-L260');
    assert.equal(scrolled.at(-1).id, 'source-L260');
    const highlighted = () => [...d.querySelectorAll('#source [data-line-target="true"]')].map(row => row.id);
    assert.deepEqual(highlighted(), ['source-L260', 'source-L261']);
    await poll();
    assert.deepEqual(highlighted(), ['source-L260', 'source-L261']);
    assert.equal(d.activeElement.id, 'source-L260');
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(d.querySelector('.definition .def-lean').open, true);
    d.querySelector('.context-card .lines').click();
    assert.deepEqual(highlighted(), ['source-L263']);
    d.querySelector('[data-mode="doc"]').click();
    d.querySelector('.claim-head .lines').click();
    assert.deepEqual(highlighted(), ['source-L265', 'source-L266']);
    d.querySelector('[data-mode="doc"]').click();
    d.querySelector('.definition .lines').click();
    assert.deepEqual(highlighted(), ['source-L260', 'source-L261']);
    snapshot.sha256 = 'b'.repeat(64);
    await poll();
    assert.deepEqual(highlighted(), [], 'a source edit invalidates the old range');
    let html;
    window.glitnirHost.saveHTML = async result => { html = result; };
    await d.getElementById('export-html').onclick();
    const exported = new JSDOM(html);
    try {
      assert.equal(exported.window.document.querySelector('.definition .lines').textContent, 'L260–261');
      assert.equal(exported.window.document.querySelectorAll('[data-act="source-lines"]').length, 0);
      assert.equal(exported.window.document.querySelector('.definition .lines').getAttribute('href'), '#source-L260');
      assert.equal(exported.window.document.getElementById('source-L260').textContent.includes('def'), true);
      assert.equal(exported.window.document.querySelector('.source-note'), null);
      assert.match(exported.window.document.querySelector('.snapshot').textContent, new RegExp(snapshot.sha256));
      assert.equal(exported.window.document.querySelectorAll('script').length, 0);
    } finally { exported.window.close(); }
  } finally { window.close(); }
});


test('prose sibling references open a notebook tab and export as readable text', async () => {
  const prose = '[Neighbor](Neighbor.lean), [again](./Neighbor.lean), `Neighbor.lean`, `Neighbor`. '
    + '[missing](Missing.lean), `Missing.lean`, `neighbor x`, $Neighbor$, [outside](../Neighbor.lean), '
    + '[<img src=x onerror=alert(1)>](Neighbor.lean).';
  const messages = [];
  let poll;
  const snapshot = {file: 'Root.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    claims: [], links: [], references: [{module: 'Neighbor', file: 'Neighbor.lean'}], revisions: [], assets: [],
    cells: [{id: 'cell-0', index: 0, kind: 'prose', start: 1, end: 3, text: prose, markdown: prose}]};
  const window = await renderSnapshot(snapshot, {katex: true, onMessage: message => messages.push(message), onPoll: fn => { poll = fn; }});
  try {
    const d = window.document;
    const links = [...d.querySelectorAll('.notebook-reference')];
    assert.equal(links.length, 5);
    assert.ok(links.every(a => a.getAttribute('href') === '/?reference=Neighbor'
      && a.target === '_blank' && a.rel.includes('noopener')));
    assert.equal(links.at(-1).textContent, '<img src=x onerror=alert(1)>');
    assert.equal(d.querySelectorAll('.prose img').length, 0);
    links[0].focus();
    await poll();
    assert.equal(d.activeElement.getAttribute('href'), '/?reference=Neighbor');
    d.activeElement.click();
    assert.equal(messages.at(-1).type, 'reference');
    assert.equal(messages.at(-1).module, 'Neighbor');
    assert.match(d.querySelector('.prose').textContent, /Missing.lean/);
    let html;
    window.glitnirHost.prepareHTMLExport = async modules => {
      assert.deepEqual([...modules], ['Neighbor']);
      return {saved: true, token: 'neighbor-export', siblings: ['Neighbor']};
    };
    window.glitnirHost.saveHTML = async body => { html = body; };
    await d.getElementById('export-html').onclick();
    const exported = new JSDOM(html);
    try {
      assert.equal(exported.window.document.querySelectorAll('a[href*="reference="]').length, 0);
      assert.equal(exported.window.document.querySelectorAll('a[href="Neighbor.html"]').length, 5,
        [...exported.window.document.querySelectorAll('a')].map(link => link.getAttribute('href')).join(', '));
      assert.match(exported.window.document.body.textContent, /Neighbor/);
    } finally { exported.window.close(); }
  } finally { window.close(); }
});

test('prose links, emphasis and heading maths render safely in browser and VS Code', async () => {
  const prose = '# Notebook $N^2$\n\n## *Stable* heading $x^2$\n\n'
    + 'Read [the **guide**](https://example.com/a?x=1&y=2) or [email us](mailto:help@example.com). '
    + 'Use *asterisk emphasis*, _underscore emphasis_, and keep snake_case. '
    + '[<img src=x onerror=alert(1)>](https://example.com/safe) '
    + '[HTTP](http://example.com) [script](javascript:alert(1)) [file](file:///tmp/a).';
  const snapshot = {file: 'Links.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    claims: [], links: [], references: [], revisions: [], assets: [],
    cells: [{id: 'cell-0', index: 0, kind: 'prose', start: 1, end: 5, text: prose, markdown: prose}]};

  for (const browser of [true, false]) {
    const messages = [];
    let poll;
    const window = await renderSnapshot(snapshot, {browser, katex: true, onMessage: message => messages.push(message), onPoll: fn => { poll = fn; }});
    try {
      const proseElement = window.document.querySelector('#doc .prose');
      const links = [...proseElement.querySelectorAll('a.external-link')];
      assert.deepEqual(links.map(link => link.getAttribute('href')), [
        'https://example.com/a?x=1&y=2', 'mailto:help@example.com', 'https://example.com/safe',
      ]);
      assert.ok(links.every(link => link.target === '_blank' && link.rel === 'noopener noreferrer'));
      assert.equal(links[0].innerHTML, 'the <b>guide</b>');
      assert.equal(links[2].textContent, '<img src=x onerror=alert(1)>');
      assert.equal(proseElement.querySelectorAll('img,script').length, 0);
      assert.deepEqual([...proseElement.querySelectorAll('em')].map(em => em.textContent),
        ['Stable', 'asterisk emphasis', 'underscore emphasis']);
      assert.match(proseElement.textContent, /snake_case/);
      assert.match(proseElement.textContent, /\[HTTP\]\(http:\/\/example\.com\)/);
      assert.match(proseElement.textContent, /\[script\]\(javascript:alert\(1\)\)/);
      assert.match(proseElement.textContent, /\[file\]\(file:\/\/\/tmp\/a\)/);
      assert.ok(proseElement.querySelector('h2 .math.typeset .katex'));
      assert.ok(window.document.querySelector('#title .math.typeset .katex'));
      assert.ok(window.document.querySelector('#outline .math.typeset .katex'));
      if (!browser) {
        links[0].focus();
        await poll();
        const refreshedLinks = [...window.document.querySelectorAll('#doc a.external-link')];
        assert.equal(window.document.activeElement, refreshedLinks[0], 'polling preserves focus on an external link');
        refreshedLinks[0].click();
        refreshedLinks[1].click();
        assert.deepEqual(JSON.parse(JSON.stringify(messages.slice(-2))), [
          {type: 'external', href: 'https://example.com/a?x=1&y=2'},
          {type: 'external', href: 'mailto:help@example.com'},
        ]);
        let html;
        window.glitnirHost.saveHTML = async body => { html = body; };
        await window.document.getElementById('export-html').onclick();
        const exported = new JSDOM(html);
        try {
          const exportedProse = exported.window.document.querySelector('.prose');
          assert.deepEqual([...exportedProse.querySelectorAll('a.external-link')].map(link => link.getAttribute('href')), [
            'https://example.com/a?x=1&y=2', 'mailto:help@example.com', 'https://example.com/safe',
          ]);
          assert.equal(exportedProse.querySelectorAll('a[href^="http:"],a[href^="javascript:"],a[href^="file:"]').length, 0);
          assert.equal(exportedProse.querySelectorAll('em').length, 3);
          assert.ok(exportedProse.querySelector('h2 .math.typeset .katex'));
          assert.ok(exported.window.document.querySelector('header h1 .math.typeset .katex'));
        } finally { exported.window.close(); }
      }
    } finally { window.close(); }
  }
});

for (const browser of [false, true]) test(`Source returns to the exact document card (${browser ? 'browser' : 'VS Code'})`, async () => {
  const snapshot = {file: 'Return.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    claims: [{name: 'done', keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'open', reason: '', uses: [], context: 'c'.repeat(64)}],
    links: [], revisions: [], assets: [], cells: [
      {index: 0, kind: 'lean', start: 1, end: 1, text: 'import Init'},
      {index: 1, kind: 'prose', start: 2, end: 4, text: '/-!\nA paragraph.\n-/', markdown: 'A paragraph.'},
      {index: 2, kind: 'lean', start: 5, end: 7, text: 'def first : Nat := 1\n\ndef second : Nat := 2'},
      {index: 3, id: 'done', kind: 'claim', start: 8, end: 9, text: 'theorem done : True := by\n  trivial'},
    ]};
  const window = await renderSnapshot(snapshot, {browser});
  const d = window.document;
  let scrolled, behavior;
  // VS Code handles fragments at window level even when default is prevented.
  if (!browser) window.addEventListener('click', event => {
    if (event.target.closest('a[href="#doc"]')) d.getElementById('doc').scrollIntoView({});
  });
  window.HTMLElement.prototype.scrollIntoView = function(options) { scrolled = this; behavior = options.behavior; };
  try {
    const second = () => [...d.querySelectorAll('.definition')].find(el => el.textContent.includes('second'));
    second().querySelector('.lines').click();
    assert.equal(d.querySelector('[data-act="document-return"]'), null);
    d.querySelector('[data-mode="doc"]').focus();
    await window.glitnirPoll();
    assert.equal(d.activeElement.dataset.mode, 'doc');
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(d.getElementById('doc').hidden, false);
    assert.equal(scrolled, second());
    assert.equal(d.activeElement, second());
    await window.glitnirPoll();
    assert.equal(d.activeElement, second(), 'polling preserves the return focus');
    d.querySelector('[data-mode="source"]').click();
    d.querySelector('#source-L3 [data-act="document-line"]').focus();
    await window.glitnirPoll();
    assert.equal(d.activeElement.dataset.line, '3');
    d.activeElement.click();
    assert.ok(scrolled.classList.contains('prose'));
    d.querySelector('[data-mode="source"]').click();
    d.querySelector('#source-L9 [data-act="document-line"]').click();
    assert.equal(behavior, 'instant', 'finish scrolling before a background render replaces the target');
    assert.equal(scrolled.id, 'cell-done');
    assert.equal(d.activeElement, scrolled);
    second().querySelector('.lines').click();
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(scrolled, second(), 'Document tab also returns to the matching card');
    d.querySelector('[data-mode="source"]').click();
    d.querySelector('#source-L1 [data-act="document-line"]').click();
    assert.equal(d.getElementById('doc').hidden, false);
    assert.ok(scrolled.classList.contains('prose'), 'setup-only source returns to nearby visible content');
    second().querySelector('.lines').click();
    snapshot.sha256 = 'b'.repeat(64);
    await window.glitnirPoll();
    scrolled = null;
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(d.getElementById('doc').hidden, false);
    assert.equal(scrolled, null, 'a stale range cannot target different content');
  } finally { window.close(); }
});


test('source lines reveal directive cards and decision continuations within a mixed cell', async () => {
  const snapshot = {file: 'Directives.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {},
    claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 6, text: 'def first : Nat := 1\n-- @decide one : invalid\n--   continuation\n-- @decide two : invalid\n-- @view model missing\n-- @evidence simulate missing'}]};
  const window = await renderSnapshot(snapshot);
  const d = window.document;
  let target;
  window.HTMLElement.prototype.scrollIntoView = function() { target = this; };
  try {
    for (const [line, text] of [[2, 'one : invalid'], [3, 'one : invalid'], [4, 'two : invalid'], [5, 'view directive'], [6, '@evidence needs a provider']]) {
      d.querySelector('[data-mode="source"]').click();
      d.querySelector(`#source-L${line} [data-act="document-line"]`).click();
      assert.ok(target.textContent.includes(text));
      assert.ok(!target.classList.contains('definition'));
      assert.equal(d.activeElement, target);
    }
  } finally { window.close(); }
});

test('reading card kinds preserve exact source and warnings in the document and static export', async () => {
  const text = '/-- A reusable constant. -/\ndef value : Nat := 3\n\nexample : value = 3 := by\n  rfl\n\naxiom assumed : False\n\ndef pending : Nat := sorry';
  const snapshot = {file: 'Styles.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: text.split('\n').length, text}]};
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const d = window.document;
    assert.equal(d.querySelectorAll('.reading-card.card-definition').length, 2);
    const example = d.querySelector('.reading-card.card-example');
    assert.match(example.querySelector('.card-header').textContent, /Example/);
    assert.match(example.querySelector('.card-body').textContent, /value\s*=\s*3/);
    assert.equal(example.querySelector('.field-label'), null);
    assert.ok(example.querySelector('.formal-expression .katex'));
    assert.equal(example.querySelector('.def-lean pre').textContent, 'example : value = 3 := by\n  rfl');
    assert.match(d.querySelector('.card-assumption .card-notice').textContent, /Assumed without a proof/);
    assert.match(d.querySelectorAll('.card-definition')[1].textContent, /Unfinished/);
    assert.equal(d.querySelectorAll('.reading-card[data-tone]').length, 0, 'kind accents do not claim proof status');
    example.querySelector('summary').click();
    await window.glitnirPoll();
    assert.equal(d.querySelector('.card-example .def-lean').open, true);
    let html;
    window.glitnirHost.saveHTML = async result => { html = result; };
    await d.getElementById('export-html').onclick();
    const output = new JSDOM(html);
    try {
      const page = output.window.document;
      assert.equal(page.querySelectorAll('.reading-card').length, 4);
      assert.equal(page.querySelectorAll('.card-example').length, 1);
      assert.equal(page.querySelector('.card-example .field-label'), null);
      assert.equal(page.querySelectorAll('script,button').length, 0);
      assert.match(page.querySelector('.card-assumption').textContent, /Assumed without a proof/);
      assert.ok([...page.querySelectorAll('.def-lean')].every(source => !source.open));
    } finally { output.window.close(); }
  } finally { window.close(); }
});

test('shared theorem headers retain status and inline edit selects each declaration', async () => {
  const claim = {name: 'result', keyword: 'lemma', statement: ': True', proof: 'trivial', proof_block: '  trivial', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), record: {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}};
  const snapshot = {file: 'Headers.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [claim], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 3, text: 'def first : Nat := 1\n\ndef second : Nat := 2'}, {index: 1, kind: 'claim', id: 'result', start: 4, end: 5, text: 'lemma result : True := by\n  trivial'}]};
  const messages = [];
  const window = await renderSnapshot(snapshot, {katex: true, onMessage: message => messages.push(message)});
  try {
    const d = window.document;
    const head = d.querySelector('.claim .card-header');
    assert.equal(head.querySelector('.def-kind').textContent, 'Lemma');
    assert.equal(head.querySelector('code').textContent, 'result');
    assert.equal(head.querySelector('.pill').textContent, 'Checked');
    assert.equal(head.querySelector('.pill').dataset.tone, 'green');
    assert.equal(d.querySelectorAll('#doc .cell-tools').length, 0);
    const controls = [...d.querySelectorAll('#doc .source-controls')];
    assert.equal(controls.length, 3);
    for (const [i, bounds] of [[0, [1, 1]], [1, [3, 3]], [2, [4, 5]]]) {
      const button = controls[i].querySelector('.source-edit');
      assert.equal(button.title, 'Edit in editor');
      assert.equal(button.getAttribute('aria-label'), 'Edit in editor');
      button.click();
      assert.deepEqual(JSON.parse(JSON.stringify(messages.at(-1))), {type: 'source', index: i === 2 ? 1 : 0, sha256: snapshot.sha256, range: {start: bounds[0], end: bounds[1]}});
    }
    controls[1].querySelector('button').focus();
    await window.glitnirPoll();
    assert.equal(d.activeElement, d.querySelectorAll('#doc .source-edit')[1], 'unchanged polling keeps the edit icon focused');
    claim.keyword = 'theorem'; claim.status = 'stale';
    await window.glitnirPoll();
    assert.equal(d.querySelector('.claim .def-kind').textContent, 'Theorem');
    assert.equal(d.querySelector('.claim .pill').textContent, 'Out of date');
    let html;
    window.glitnirHost.saveHTML = async result => { html = result; };
    await d.getElementById('export-html').onclick();
    const output = new JSDOM(html);
    try {
      assert.equal(output.window.document.querySelector('.claim .card-header .pill').textContent, 'Out of date');
      assert.equal(output.window.document.querySelectorAll('button').length, 0);
    } finally { output.window.close(); }
  } finally { window.close(); }
  const browser = await renderSnapshot(snapshot, {browser: true});
  try {
    assert.equal(browser.document.querySelectorAll('.source-controls button').length, 0);
    assert.equal(browser.document.querySelector('[data-act="edit"],[data-act="insert"],[data-act="remove"],textarea'), null, 'the preview has no cell editor');
  } finally { browser.close(); }
});


test('prose mentioning source-controls retains its source toolbar', async () => {
  const window = await renderSnapshot({file: 'Prose.lean', sha256: 'a'.repeat(64), checking: [], claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'prose', start: 1, end: 1, text: '/-! source-controls -/', markdown: 'Describe the `source-controls` UI.'}]});
  try { assert.ok(window.document.querySelector('#doc .cell-tools .source-edit')); }
  finally { window.close(); }
});

test('reading cards show mathematics once and fold exact statement with proof', async () => {
  const text = 'def energy (x : ℝ) : ℝ := x * x\n\nexample : energy 0 = 0 := by\n  sorry';
  const claim = {name: 'zero', keyword: 'theorem', statement: ': energy 0 = 0', proof: 'rfl', proof_block: '  rfl', status: 'checked', reason: '', uses: [], context: 'c'.repeat(64), record: {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}};
  const theorem = 'theorem zero : energy 0 = 0 := by\n  rfl';
  const snapshot = {file: 'Reading.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [claim], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 4, text}, {index: 1, kind: 'claim', id: 'zero', start: 5, end: 6, text: theorem}]};
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const d = window.document;
    const definition = d.querySelector('.card-definition');
    assert.equal(definition.querySelectorAll('.card-body .formal-expression').length, 1);
    assert.equal(definition.querySelector('.card-signature').textContent, '(x : ℝ) : ℝ');
    assert.doesNotMatch(definition.querySelector('.card-body').textContent, /energy/);
    const example = d.querySelector('.card-example');
    assert.match(example.querySelector('.card-notice').textContent, /Unfinished/);
    assert.match(example.querySelector('summary').textContent, /Show proof/);
    const source = d.querySelector('.claim details.def-lean');
    assert.ok(source && !source.open);
    assert.equal(source.querySelector('pre').textContent, theorem);
    assert.equal(d.querySelectorAll('.claim .lean-tabs,.claim .lean-pane').length, 0);
    claim.proof = 'sorry';
    await window.glitnirPoll();
    assert.match(d.querySelector('.claim-notice').textContent, /Unfinished/);
    claim.proof = 'rfl';
    await window.glitnirPoll();
    d.querySelector('.claim details.def-lean summary').click();
    await window.glitnirPoll();
    assert.equal(d.querySelector('.claim details.def-lean').open, true);
    let html;
    window.glitnirHost.saveHTML = async result => { html = result; };
    await d.getElementById('export-html').onclick();
    const exported = new JSDOM(html);
    try {
      assert.equal(exported.window.document.querySelectorAll('.claim pre').length, 1);
      assert.equal(exported.window.document.querySelector('.claim details').open, false);
    } finally { exported.window.close(); }
  } finally { window.close(); }
});

test('compact definitions foreground values and preserve signatures, documentation and warnings', async () => {
  const longType = 'Very.Long.Namespace.' + 'ComplicatedType'.repeat(9);
  const longDoc = 'This is a detailed explanation of the definition. '.repeat(5);
  const text = `namespace Demo\n/-- Energy per coordinate. -/\ndef energy (x : ℝ) : ℝ := x ^ 2 / 2\n\n/-- ${longDoc}-/\ndef detailed : ${longType} := value\n\ndef unfinished : Nat := by\n  sorry\n\nend Demo`;
  const snapshot = {file: 'Compact.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 11, text}]};
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const d = window.document;
    const [energy, detailed, unfinished] = d.querySelectorAll('.card-definition');
    assert.equal(energy.querySelector('.card-signature').textContent, '(x : ℝ) : ℝ');
    assert.equal(energy.querySelector('.card-description').textContent, 'Energy per coordinate.');
    assert.ok(energy.querySelector('.card-body .mfrac'));
    assert.doesNotMatch(energy.querySelector('.card-body').textContent, /Type and parameters|Energy per coordinate|energy/);
    assert.equal(energy.querySelector('.card-body > .def-namespace').textContent, 'Namespace Demo');
    assert.equal(energy.querySelector('.definition-details'), null, 'a namespace alone needs no Details fold');
    assert.ok([...d.querySelectorAll('#doc .def-namespace')].every(label => !label.closest('details')));
    assert.equal(detailed.querySelector('.card-signature'), null);
    assert.equal(detailed.querySelector('.definition-details').open, false);
    assert.match(detailed.querySelector('.definition-details').textContent, /detailed explanation/);
    assert.match(detailed.querySelector('.definition-details').textContent, /ComplicatedType/);
    assert.match(unfinished.querySelector('.card-body .card-notice').textContent, /Unfinished/);
    const details = detailed.querySelector('.definition-details'); details.querySelector('summary').click();
    await window.glitnirPoll();
    assert.equal(d.querySelector('.definition-details').open, true);
    let html;
    window.glitnirHost.saveHTML = async result => { html = result; };
    await d.getElementById('export-html').onclick();
    const output = new JSDOM(html);
    try {
      assert.ok([...output.window.document.querySelectorAll('.definition-details')].every(fold => !fold.open));
      assert.match(output.window.document.body.textContent, /ComplicatedType/);
      assert.match(output.window.document.body.textContent, /Unfinished/);
      assert.equal(output.window.document.querySelectorAll('button,script').length, 0);
    } finally { output.window.close(); }
  } finally { window.close(); }
});

const circuitFixture = () => ({graph: {
  nodes: [{kind:'scalar',label:'× (2)',inputs:1,outputs:1,x:0,y:0}, {kind:'scalar',label:'× (3)',inputs:1,outputs:1,x:232,y:0}],
  edges:[{source:[0,0],target:[1,0],feedback:false,lane:185}],inputs:[[0,0]],outputs:[[1,0]],
}, contracts: [
  {name:'first',pre:'P',post:'M',preKey:'P',postKey:'M',epsilonKey:null,epsilon:null,nodeStart:0,nodeCount:1,inputs:[[0,0]],outputs:[[0,0]]},
  {name:'second',pre:'M',post:'Q',preKey:'M',postKey:'Q',epsilonKey:null,epsilon:null,nodeStart:1,nodeCount:1,inputs:[[1,0]],outputs:[[1,0]]},
]});

test('circuit diagrams label edges and preserve exploration across refresh and export', async () => {
  const data = circuitFixture();
  const snapshot={file:'Circuit.lean',sha256:'a'.repeat(64),checking:[],claims:[],links:[],revisions:[],assets:[],
    views:[{cell:0,line:1,kind:'circuit',name:'pipeline'}], cells:[{index:0,kind:'lean',start:1,end:1,text:'-- @view circuit pipeline using first, second'}]};
  const window=await renderSnapshot(snapshot,{katex:true,onView:()=>data});
  try {
    const d=window.document;
    window.HTMLElement.prototype.scrollIntoView=function() {};
    window.HTMLDialogElement.prototype.showModal=function() {this.setAttribute('open','');};
    window.HTMLDialogElement.prototype.close=function() {if(this.open){this.removeAttribute('open');this.dispatchEvent(new window.Event('close'));}};
    assert.deepEqual([...d.querySelectorAll('.circuit-condition text')].map(t=>t.textContent),['P','M','Q']);
    assert.equal(d.querySelectorAll('.circuit-operator').length,2);
    assert.equal(d.querySelectorAll('.circuit-boundary').length,0,'one-wire conditions need no bracket');
    d.querySelector('.circuit-condition').dispatchEvent(new window.MouseEvent('click',{bubbles:true,cancelable:true}));
    assert.equal(d.querySelector('.diagram-proof').open,true);
    d.querySelector('.diagram-proof summary').focus();
    await window.glitnirPoll();
    assert.equal(d.querySelector('.diagram-proof').open,true);
    assert.equal(d.activeElement,d.querySelector('.diagram-proof summary'));
    d.querySelector('.diagram-viewport').focus();
    await window.glitnirPoll();
    assert.equal(d.activeElement,d.querySelector('.diagram-viewport'));
    const button=d.querySelector('[data-command=in]');button.focus();button.click();
    const width=d.querySelector('.circuit-scene').getAttribute('width');
    assert.notEqual(width,'100%');
    d.querySelector('.diagram-viewport').scrollLeft=82;
    await window.glitnirPoll();
    assert.equal(d.querySelector('.circuit-scene').getAttribute('width'),width);
    assert.equal(d.querySelector('.diagram-viewport').scrollLeft,82);
    assert.equal(d.activeElement.dataset.command,'in');
    d.querySelector('[data-command=expand]').click();
    assert.ok(d.querySelector('#diagram-dialog').open);
    assert.ok(d.querySelector('#diagram-dialog .circuit-scene'));
    const summary=d.querySelector('#diagram-dialog .diagram-proof summary');summary.click();summary.focus();
    await window.glitnirPoll();
    assert.equal(d.querySelector('#diagram-dialog .diagram-proof').open,true);
    assert.equal(d.activeElement,d.querySelector('#diagram-dialog .diagram-proof summary'));
    d.querySelector('#diagram-dialog .diagram-viewport').focus();
    await window.glitnirPoll();
    assert.equal(d.activeElement,d.querySelector('#diagram-dialog .diagram-viewport'));
    d.querySelector('[data-act=diagram-close]').click();
    assert.equal(d.querySelector('#diagram-dialog').open,false);
    assert.equal(d.activeElement.dataset.command,'expand');
    d.querySelector('[data-command=labels]').click();
    assert.equal(d.querySelectorAll('#doc .circuit-condition').length,0);
    d.querySelector('[data-command=labels]').click();
    let html;window.glitnirHost.saveHTML=async value=>{html=value;};
    await d.getElementById('export-html').onclick();
    const exported=new JSDOM(html);
    try {
      const page=exported.window.document;
      assert.equal(page.querySelectorAll('.circuit-condition').length,3);
      assert.ok(page.querySelector('.circuit-scene').classList.contains('diagram-fit'));
      assert.equal(page.querySelector('.diagram-toolbar'),null);
      assert.ok(page.querySelector(page.querySelector('.circuit-condition').getAttribute('href')));
    } finally {exported.window.close();}
    snapshot.sha256='b'.repeat(64);await window.glitnirPoll();
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.ok(d.querySelector('#doc .circuit-scene').classList.contains('diagram-fit'),'changed source resets view state');
  } finally {window.close();}
});

test('circuit renderer keeps bundles, structural wiring and hostile labels explicit', async () => {
  const window=await renderSnapshot({file:'Empty.lean',sha256:'a'.repeat(64),checking:[],claims:[],links:[],revisions:[],assets:[],cells:[]});
  try {
    const renderer=window.glitnirCircuits;
    const graph={nodes:[{kind:'swap',label:'swap',inputs:2,outputs:2,x:0,y:0}],edges:[],inputs:[[0,0],[0,1]],outputs:[[0,0],[0,1]]};
    const contract={name:'bound',pre:'x² + y² ≤ 1',post:'<img src=x onerror=alert(1)>',epsilon:'1/3',nodeStart:0,nodeCount:1,inputs:graph.inputs,outputs:graph.outputs};
    const host=window.document.createElement('div');host.innerHTML=renderer.render({graph,contracts:[contract]},{key:'safe'});
    assert.equal(host.querySelector('.circuit-operator'),null);
    assert.ok(host.querySelector('.circuit-crossing'));
    assert.equal(host.querySelectorAll('.circuit-boundary').length,6);
    assert.match(host.textContent,/x² \+ y² ≤ 1/);
    assert.match(host.textContent,/ε = 1\/3/);
    assert.equal(host.querySelector('img'),null);
    graph.edges=[{source:[0,2],target:[0,0],feedback:true,lane:1}];
    assert.equal(renderer.validGraph(graph),false);
    assert.match(renderer.render({graph},{key:'bad'}),/unavailable/);
  } finally {window.close();}
});

test('model overviews and underlying circuits contain invalid data and zoom below 25 percent', async () => {
  const data={model:{axis:'t',start:'0',states:[{name:'x',id:'state-x',equation:'dx/dt = (-x)',initial:'1'}],observations:[['x','state-x']]},detail:circuitFixture().graph,contracts:[]};
  const snapshot={file:'Model.lean',sha256:'a'.repeat(64),checking:[],claims:[],links:[],revisions:[],assets:[],views:[{cell:0,line:1,kind:'model',name:'model'}],cells:[{index:0,kind:'lean',start:1,end:1,text:'-- @view model model'}]};
  const window=await renderSnapshot(snapshot,{onView:()=>data});
  try {
    const d=window.document;
    assert.equal(d.querySelector('.diagram-error'),null);
    assert.match(d.querySelector('.circuit-scene').textContent,/Vector field/);
    d.querySelector('[data-command=circuit]').click();
    assert.equal(d.querySelectorAll('.circuit-operator').length,2);
    const svg=d.querySelector('.circuit-scene');
    svg.setAttribute('viewBox','0 0 24000 500');
    Object.defineProperty(d.querySelector('.diagram-viewport'),'clientWidth',{value:800});
    d.querySelector('[data-command=out]').click();
    // The simulated wide view establishes the scale; the actual fixture has
    // natural width 522, whose new width must be below 522 * (800 / 24000).
    assert.ok(Number(d.querySelector('.circuit-scene').getAttribute('width'))<20);
    d.querySelector('[data-command=overview]').click();
    assert.match(d.querySelector('.circuit-scene').textContent,/Vector field/);
    data.model.observations=[null];
    const invalid=window.glitnirCircuits.render(data,{key:'invalid'});
    assert.match(invalid,/Invalid model diagram data/);
    data.model.observations=[];
    assert.doesNotMatch(window.glitnirCircuits.render(data,{key:'empty'}),/diagram-error/);
  } finally {window.close();}
});

test('identical printed predicate names do not merge distinct conditions', async () => {
  const window=await renderSnapshot({file:'Empty.lean',sha256:'a'.repeat(64),checking:[],claims:[],links:[],revisions:[],assets:[],cells:[]});
  try {
    const data=circuitFixture();data.contracts[1].preKey='different implicit argument';
    const host=window.document.createElement('div');host.innerHTML=window.glitnirCircuits.render(data,{key:'distinct'});
    assert.equal(host.querySelectorAll('.circuit-condition').length,4);
  } finally {window.close();}
});


test('project source preview reads Lean as cards, with source navigation and an honest export', async () => {
  const media = path.resolve(__dirname, '../../dist/media');
  const dom = new JSDOM(readFileSync(path.join(media, 'index.html'), 'utf8').replace('<body>', '<body><div id="editor-state"></div><button id="open-source"></button><button id="next-unresolved" hidden></button>'), {runScripts: 'outside-only', url: 'https://preview.invalid/'});
  const {window} = dom;
  const requests = [];
  const text = 'theorem t : True := True.intro\n-- <script>never</script>\n';
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells: [{index: 0, kind: 'source', start: 1, end: 2, text}, {index: 1, kind: 'source', start: 3, end: 3, text: '\n'}], preview: {mode: 'project', notice: 'Saved-source preview. Check this file explicitly.', project: {kind: 'lake', root: '/project', toolchain: 'test'}}};
  window.Response = Response;
  window.matchMedia = () => ({matches: false});
  window.katex = {};
  window.acquireVsCodeApi = () => ({postMessage: message => {
    requests.push(message);
    if (!['request', 'export', 'exportTarget'].includes(message.type)) return;
    const json = message.type === 'exportTarget'
      ? {saved: true, token: 'project-export', siblings: []}
      : message.path === '/api/notebook' ? snapshot : {css: ''};
    queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, json}})));
  }});
  try {
    for (const file of rendererScripts(media, {bridge: true})) window.eval(readFileSync(path.join(media, file), 'utf8'));
    await new Promise(resolve => setTimeout(resolve, 80));
    const doc = window.document.getElementById('doc');
    assert.equal(doc.querySelector('.definition dfn').textContent, 't');
    assert.ok([...doc.querySelectorAll('.def-lean pre')].some(pre => pre.textContent === '-- <script>never</script>'), 'the exact comment stays in its source fold');
    assert.match(doc.querySelector('.context-card .def-body').textContent, /^<script>never<\/script>$/, 'a comment reads as escaped prose');
    assert.equal(window.document.querySelector('#doc .cellwrap[data-index="1"]'), null, 'blank lines get no cell');
    assert.equal(window.document.querySelectorAll('#doc script,.pill').length, 0);
    assert.equal(window.document.getElementById('replay-all'), null);
    assert.match(window.document.getElementById('project-context').textContent, /Check this file explicitly/);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: false, mode: 'project'}}));
    assert.equal(window.document.getElementById('editor-state').hidden, true);
    assert.equal(window.document.getElementById('editor-state').textContent, '');
    window.document.getElementById('export-html').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const exported = requests.find(r => r.type === 'export');
    assert.ok(exported);
    assert.match(exported.body, /static page does not check/);
    assert.doesNotMatch(exported.body, /Statuses describe recorded Lean observations/);
    window.document.querySelector('[data-mode="source"]').click();
    assert.deepEqual([...window.document.querySelectorAll('[data-source-line]')].map(row => row.id), ['source-L1', 'source-L2', 'source-L3']);
    assert.equal(window.document.querySelector('#source-L2 td:last-child').textContent, '-- <script>never</script>');
    assert.equal(window.document.querySelector('.source-note'), null);
    assert.equal(window.document.getElementById('check-project').hidden, false);
    assert.equal(requests.filter(r => /api\/(goal|view|replay)/.test(r.path)).length, 0);
  } finally { dom.window.close(); }
});

test('project mode keeps decide and evidence directives visible as source with a provider note', async () => {
  const text = 'def x : Nat := 1\n-- @decide band : trajectory lorenz from (1) at 0\n--   observe V always : V <= 1600\n-- @evidence simulate M (h := 1/10) (steps := 1)\n';
  const snapshot = {file: 'P.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: 4, text}], views: [],
    evidence: [evidenceEntry({line: 4, provider: null, error: 'No installed provider runs `@evidence simulate`.'})],
    decisions: [decisionEntry({line: 2, end_line: 3, kind: 'trajectory', error: 'No installed provider decides `trajectory` goals. <b>x</b>'})],
    directive_providers: {evidence: [], decide: []}, project_claims: [], references: [], revisions: [], assets: [],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}}};
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const doc = window.document.getElementById('doc');
    assert.equal(doc.querySelector('.evidence'), null, 'an unserved verb gets a note, not a card');
    assert.match(doc.textContent, /-- @decide band : trajectory lorenz/);
    assert.match(doc.textContent, /observe V always/);
    assert.match(doc.textContent, /-- @evidence simulate M/);
    assert.match(doc.textContent, /No installed provider decides `trajectory` goals\. <b>x<\/b>/, 'the server error is shown escaped');
    assert.equal(doc.querySelector('.note-line b'), null);
    assert.equal(doc.querySelector('.note-line[data-document-start="2"]').dataset.documentEnd, '3');
    assert.match(doc.textContent, /No installed provider runs `@evidence simulate`\./);
    assert.doesNotMatch(doc.textContent, /directive is incomplete/);
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try {
      const body = page.window.document.body.textContent;
      assert.match(body, /-- @decide band : trajectory lorenz/);
      assert.match(body, /-- @evidence simulate M/);
      assert.match(body, /No installed provider decides `trajectory` goals\./);
      assert.match(body, /No installed provider runs `@evidence simulate`\./);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('project mode notes only the listed directives no installed provider serves', async () => {
  const text = 'def M : Nat := 1\n-- @evidence simulate M (h := 1/10)\n-- @evidence iterate M\n-- @decide band : entailment x : x > 0 |- x >= 0\n/- -- @evidence iterate M -/\n  -- @evidence iterate M\n-- @decide served : stream s\n/- -- @decide hidden : entailment x -/\n';
  const snapshot = {file: 'P.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: 8, text}], views: [],
    evidence: [evidenceEntry({line: 2}), evidenceEntry({line: 3, verb: 'iterate', provider: null, error: 'No installed provider runs `@evidence iterate`.'}),
      evidenceEntry({line: 6, verb: 'iterate', provider: null, error: ''})],
    decisions: [decisionEntry({line: 4, error: ''}), decisionEntry({line: 7, name: 'served', kind: 'stream', provider: 'demo', error: ''})],
    directive_providers: {evidence: ['simulate'], decide: ['stream']}, project_claims: [], references: [], revisions: [], assets: [],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}}};
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const notes = [...window.document.querySelectorAll('#doc .note-line[data-document-start]')]
      .map(note => [note.dataset.documentStart, note.textContent.replace(/^L\d+–\d+\s*/, '')]);
    assert.deepEqual(notes, [
      ['3', 'No installed provider runs `@evidence iterate`.'],
      ['4', '@decide needs a provider and is not available yet.'],
      ['6', '@evidence needs a provider and is not available yet.'],
    ], 'notes follow the listed directives, not every line that looks like one');
    assert.deepEqual([...window.document.querySelectorAll('#doc .evidence')].map(card => card.dataset.documentStart), ['2']);
    assert.deepEqual([...window.document.querySelectorAll('#doc .decision')].map(card => card.dataset.documentStart), ['7'], 'a served kind gets a card');
  } finally { window.close(); }
});

test('lean cells without decision or evidence data keep directive source and say a provider is needed', async () => {
  const text = 'def x : Nat := 1\n-- @decide band : entailment x : x > 0 |- x >= 0\n--   continued goal\n-- @evidence simulate M (h := 1/10) (steps := 1)';
  const snapshot = {file: 'L.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [{index: 0, kind: 'lean', start: 1, end: 4, text}]};
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const doc = window.document.getElementById('doc');
    assert.match(doc.textContent, /-- @decide band : entailment/);
    assert.match(doc.textContent, /continued goal/);
    assert.match(doc.textContent, /-- @evidence simulate M/);
    assert.match(doc.textContent, /@decide needs a provider and is not available yet\./);
    assert.match(doc.textContent, /@evidence needs a provider and is not available yet\./);
    assert.doesNotMatch(doc.textContent, /directive is incomplete/);
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try {
      const body = page.window.document.body.textContent;
      assert.match(body, /-- @decide band : entailment/);
      assert.match(body, /continued goal/);
      assert.match(body, /@evidence needs a provider and is not available yet\./);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('project prose links open sibling notebooks only', async () => {
  const media = path.resolve(__dirname, '../../dist/media');
  const dom = new JSDOM(readFileSync(path.join(media, 'index.html'), 'utf8').replace('<body>', '<body><div id="editor-state"></div><button id="open-source"></button><button id="next-unresolved" hidden></button>'), {runScripts: 'outside-only', url: 'https://preview.invalid/'});
  const {window} = dom;
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], references: [{module: 'Basics', file: 'Basics.lean'}], cells: [{index: 0, kind: 'prose', start: 1, end: 1, text: '/-! [B](Basics.lean) [O](../Other.lean) -/\n', markdown: '[B](Basics.lean) [O](../Other.lean)'}], preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}}};
  window.Response = Response;
  window.matchMedia = () => ({matches: false});
  window.katex = {};
  window.acquireVsCodeApi = () => ({postMessage: message => {
    if (!['request', 'export'].includes(message.type)) return;
    queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, json: message.path === '/api/notebook' ? snapshot : {css: ''}}})));
  }});
  try {
    for (const file of rendererScripts(media, {bridge: true})) window.eval(readFileSync(path.join(media, file), 'utf8'));
    await new Promise(resolve => setTimeout(resolve, 80));
    const links = [...window.document.querySelectorAll('#doc a.notebook-reference')];
    assert.equal(links.length, 1);
    assert.equal(links[0].textContent, 'B');
    assert.match(links[0].getAttribute('href'), /reference=Basics/);
    assert.doesNotMatch(window.document.getElementById('doc').innerHTML, /reference=Other/);
    assert.match(window.document.getElementById('doc').textContent, /\[O\]\(\.\.\/Other\.lean\)/);
  } finally { dom.window.close(); }
});

test('project claim cards show saved status and out-of-date results', async () => {
  const media = path.resolve(__dirname, '../../dist/media');
  const dom = new JSDOM(readFileSync(path.join(media, 'index.html'), 'utf8').replace('<body>', '<body><div id="editor-state"></div><button id="open-source"></button><button id="next-unresolved" hidden></button>'), {runScripts: 'outside-only', url: 'https://preview.invalid/'});
  const {window} = dom;
  const requests = [];
  const text = 'theorem a : True := by\n  trivial\n';
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [
      {index: 0, kind: 'source', start: 1, end: 2, text, claim: 'Demo.a'},
      {index: 1, kind: 'source', start: 3, end: 3, text: 'theorem b : True := sorry\n', claim: 'Demo.b'},
      {index: 2, kind: 'source', start: 4, end: 4, text: 'theorem c : True := trivial\n', claim: 'Demo.c'},
      {index: 3, kind: 'source', start: 5, end: 5, text: 'example : True := trivial\n', claim: '_private.A.0._glitnir_example_90'},
      {index: 4, kind: 'source', start: 6, end: 6, text: 'example : Nat := 3\n'},
      {index: 5, kind: 'source', start: 7, end: 7, text: 'example : 1 = 1 := rfl\n', claim: '_private.A.0._glitnir_example_120'},
    ],
    project_claims: [
      {name: 'Demo.a', start_line: 1, end_line: 2, status: 'checked', axioms: [], current: true},
      {name: 'Demo.b', start_line: 3, end_line: 3, status: 'admitted', axioms: [{name: 'sorryAx', module: 'Init'}], current: false},
      {name: 'Demo.c', start_line: 4, end_line: 4, status: 'constructor', axioms: [], current: true},
      {name: '_private.A.0._glitnir_example_90', example: true, statement: 'True ∧ <b>', kernel_statement: 'And True Demo.<b>', start_line: 5, end_line: 5, status: 'checked', axioms: [], current: true},
      {name: '_private.A.0._glitnir_example_120', example: true, kernel_statement: 'Eq 1 …', kernel_statement_shortened: true, start_line: 7, end_line: 7, status: 'checked', axioms: [], current: true},
    ],
    project_non_claims: [{start_line: 6, end_line: 6}],
    project_withheld: {from_line: 8, message: 'type mismatch'},
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}}};
  window.Response = Response;
  window.matchMedia = () => ({matches: false});
  window.katex = {};
  window.acquireVsCodeApi = () => ({postMessage: message => {
    requests.push(message);
    if (!['request', 'export', 'exportTarget'].includes(message.type)) return;
    const json = message.type === 'exportTarget'
      ? {saved: true, token: 'claim-export', siblings: []}
      : message.path === '/api/notebook' ? snapshot : {css: ''};
    queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, json}})));
  }});
  try {
    for (const file of rendererScripts(media, {bridge: true})) window.eval(readFileSync(path.join(media, file), 'utf8'));
    await new Promise(resolve => setTimeout(resolve, 80));
    const cards = [...window.document.querySelectorAll('#doc .project-claim')];
    assert.equal(cards.length, 5);
    assert.equal(cards[3].querySelector('dfn').textContent, 'example (line 5)');
    assert.equal(cards[3].querySelector('.def-kind').textContent, 'Example');
    assert.equal(cards[0].querySelector('dfn').textContent, 'a', 'the source names the claim');
    assert.equal(cards[0].dataset.claim, 'Demo.a');
    assert.match(cards[3].textContent, /example : True := trivial/);
    assert.match(cards[3].textContent, /Kernel checked/);
    assert.doesNotMatch(cards[3].textContent, /_glitnir_example/);
    // As Lean prints it in the example's scope, typeset like a Statement
    // field; the kernel form is one fold away.
    assert.equal(cards[3].querySelector('.claim-statement .field-label').textContent, 'Checked statement, as this project’s notation prints it');
    assert.equal(cards[3].querySelector('.claim-statement .formal-line').textContent, 'True ∧ <b>');
    assert.equal(cards[3].querySelector('.checked-kernel summary').textContent, 'Kernel form, without notation');
    assert.equal(cards[3].querySelector('.checked-kernel .checked-statement').textContent, 'And True Demo.<b>');
    assert.doesNotMatch(cards[3].textContent, /shortened/);
    // A record of an older check holds only the kernel form, and says so.
    assert.match(cards[4].textContent, /Checked statement, kernel form \(shortened\)/);
    assert.equal(cards[4].querySelector('.checked-statement').textContent, 'Eq 1 …');
    assert.equal(cards[4].querySelector('.checked-kernel'), null);
    assert.equal(cards[0].querySelector('.checked-statement'), null);
    cards[3].click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const inspector = window.document.getElementById('insp');
    assert.ok([...inspector.querySelectorAll('h5')].some(h => h.textContent === 'Checked statement, as this project’s notation prints it'));
    assert.equal(inspector.querySelector('.checked-statement').textContent, 'True ∧ <b>');
    assert.equal(inspector.querySelector('.checked-kernel .checked-statement').textContent, 'And True Demo.<b>');
    const plain = [...window.document.querySelectorAll('#doc .project-non-claim')];
    assert.deepEqual(plain.map(p => p.textContent), ['Line 6: example without a proposition; not a claim.']);
    assert.match(cards[0].textContent, /Kernel checked/);
    assert.doesNotMatch(cards[0].textContent, /Out of date/);
    assert.match(cards[1].textContent, /Contains sorry/);
    assert.match(cards[1].textContent, /Out of date/);
    assert.match(cards[1].textContent, /sorryAx/);
    assert.match(window.document.getElementById('doc').textContent, /Checking stopped at line 8: type mismatch/);
    assert.equal(cards[0].querySelector('.pill').dataset.tone, 'green');
    assert.equal(cards[1].querySelector('.pill').dataset.tone, 'amber');
    assert.equal(cards[1].querySelectorAll('.pill')[1].dataset.tone, 'amber');
    assert.equal(cards[2].querySelector('.pill').dataset.tone, 'blue');
    assert.match(cards[2].textContent, /constructor/);
    const before = requests.filter(r => r.path === '/api/notebook').length;
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'environmentChanged'}}));
    await new Promise(resolve => setTimeout(resolve, 700));
    assert.ok(requests.filter(r => r.path === '/api/notebook').length > before);
    window.document.getElementById('export-html').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const exported = requests.find(r => r.type === 'export');
    assert.ok(exported);
    assert.match(exported.body, /Checking stopped at line/);
    assert.match(exported.body, /Checked statement/);
    assert.match(exported.body, /Checked statement, kernel form \(shortened\)/);
    assert.match(exported.body, /not a claim/);
  } finally { dom.window.close(); }
});

test('project source cells show provider views under the cell', async () => {
  const media = path.resolve(__dirname, '../../dist/media');
  const text = 'def c := 1\n-- note\n-- @view circuit c\n';
  const run = async (error) => {
    const dom = new JSDOM(readFileSync(path.join(media, 'index.html'), 'utf8').replace('<body>', '<body><div id="editor-state"></div><button id="open-source"></button><button id="next-unresolved" hidden></button>'), {runScripts: 'outside-only', url: 'https://preview.invalid/'});
    const {window} = dom;
    const snapshot = {file: 'A.lean', sha256: 'b'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
      cells: [{index: 0, kind: 'source', start: 1, end: 3, text}],
      views: [{cell: 0, line: 3, kind: 'circuit', name: 'c', using: [], error}],
      preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}}};
    const fetched = [];
    window.Response = Response;
    window.matchMedia = () => ({matches: false});
    window.katex = {};
    window.fetch = async (url) => {
      fetched.push(String(url));
      const body = String(url).startsWith('/api/view') ? {svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'} : snapshot;
      return {ok: true, status: 200, json: async () => body};
    };
    window.acquireVsCodeApi = () => ({postMessage: message => {
      if (!['request', 'export'].includes(message.type)) return;
      const json = message.path.startsWith('/api/view') ? {svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'} : message.path === '/api/notebook' ? snapshot : {css: ''};
      queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, json}})));
    }});
    try {
      for (const file of rendererScripts(media, {bridge: true})) window.eval(readFileSync(path.join(media, file), 'utf8'));
      await new Promise(resolve => setTimeout(resolve, 120));
      const doc = window.document.getElementById('doc');
      const view = doc.querySelector('.view-cell');
      assert.equal(view.dataset.documentStart, '3', 'the card stands at its directive');
      assert.ok(view.previousElementSibling.matches('.context-card'), 'after the note above it');
      assert.equal(view.nextElementSibling, null);
      assert.doesNotMatch(doc.textContent, /-- @view circuit c/, 'a served directive is its card');
      return view.cloneNode(true);
    } finally { dom.window.close(); }
  };
  const ok = await run('');
  assert.match(ok.querySelector('img').getAttribute('src'), /^data:image\/svg\+xml/);
  const bad = await run('No installed provider draws `x` views.');
  assert.match(bad.textContent, /No installed provider draws `x` views\./);
});

test('transient view errors are asked again; lasting ones only after a check changes', async () => {
  const text = 'def c := 1\n-- @view circuit c\n';
  const snapshot = {file: 'A.lean', sha256: 'b'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: 2, text}],
    views: [{cell: 0, line: 2, kind: 'circuit', name: 'c', using: [], error: ''}],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}, check: {status: 'running', message: 'Checking', theorems: []}}};
  const answers = [
    {error: 'Another Lean run is in progress; retry when it finishes.', transient: true},
    {error: 'unknown identifier c'},
    {svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'},
  ];
  const asked = [];
  const window = await renderSnapshot(snapshot, {onView: path => { asked.push(path); return answers[asked.length - 1]; }});
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));
  const body = () => window.document.querySelector('.view-cell').textContent;
  try {
    await settle();
    assert.equal(asked.length, 1);
    assert.match(body(), /Another Lean run is in progress/);
    await window.glitnirPoll(); await settle();
    assert.equal(asked.length, 2, 'a transient error is asked again on the next snapshot');
    assert.match(body(), /unknown identifier c/);
    await window.glitnirPoll(); await settle();
    assert.equal(asked.length, 2, 'a lasting error is kept while the check status is unchanged');
    snapshot.preview.check = {status: 'checked_snapshot', source_sha256: 'b'.repeat(64), message: 'Done', theorems: []};
    await window.glitnirPoll(); await settle();
    assert.equal(asked.length, 3, 'a finished check asks again');
    assert.ok(window.document.querySelector('.view-cell img'));
  } finally { window.close(); }
});

test('a view inside a saved claim cell is drawn under the claim card', async () => {
  const text = 'theorem t : True := by\n  -- @view circuit c\n  trivial\n';
  const snapshot = {file: 'A.lean', sha256: 'b'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: 3, text, claim: 't'}],
    project_claims: [{name: 't', status: 'checked', current: true, axioms: [], start_line: 1, end_line: 3}],
    views: [{cell: 0, line: 2, kind: 'circuit', name: 'c', using: [], error: ''}],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}}};
  const asked = [];
  const window = await renderSnapshot(snapshot, {onView: path => { asked.push(path); return {svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'}; }});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    const card = window.document.querySelector('#doc .project-claim');
    assert.ok(card);
    const view = card.nextElementSibling;
    assert.ok(view.classList.contains('view-cell'));
    assert.match(view.querySelector('img').getAttribute('src'), /^data:image\/svg\+xml/);
    assert.deepEqual(asked, ['/api/view?cell=0&line=2']);
    assert.equal(card.querySelector('.pill').textContent, 'Kernel checked', 'a view never changes the claim status');
  } finally { window.close(); }
});

test('a view drawn with the notebook\'s proofs skipped says so', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  for (const [drawing, shown] of [[{svg, proofs_skipped: true}, true], [{svg}, false]]) {
    const snapshot = {file: 'A.lean', sha256: 'd'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
      cells: [{index: 0, kind: 'source', start: 1, end: 1, text: '-- @view circuit c'}], views: [{cell: 0, line: 1, kind: 'circuit', name: 'c', using: [], error: ''}],
      preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}}};
    const window = await renderSnapshot(snapshot, {onView: () => drawing});
    try {
      await new Promise(resolve => setTimeout(resolve, 30));
      const view = window.document.querySelector('#doc .view-cell');
      assert.match(view.querySelector('img').getAttribute('src'), /^data:image\/svg\+xml/);
      const note = [...view.querySelectorAll('.note-line')].find(line => /proofs/.test(line.textContent));
      assert.equal(Boolean(note), shown);
      if (shown) {
        assert.equal(note.textContent, 'Drawn without re-running the notebook\'s proofs.');
        assert.equal(note.dataset.tone, 'muted');
      }
    } finally { window.close(); }
  }
});

test('a failed view keeps the lines of its Lean error, as text', async () => {
  const snapshot = {file: 'A.lean', sha256: 'c'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: 1, text: '-- @view model m'}], views: [{cell: 0, line: 1, kind: 'model', name: 'm', using: [], error: ''}],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}}};
  const error = 'Line 1: Ambiguous term\n  Circuit\nPossible interpretations:\n  <b>Left.Circuit</b> : Type\n  Right.Circuit : Type';
  const window = await renderSnapshot(snapshot, {onView: () => ({error})});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    const message = window.document.querySelector('#doc .view-cell .lean-message');
    assert.ok(message, 'the error is shown in the view card');
    assert.equal(message.textContent, `No drawing: ${error}`, 'every line is kept');
    assert.equal(message.querySelector('b'), null, 'the error is escaped');
  } finally { window.close(); }
});

test('Check stays in the toolbar across Notebook, Source and Explore; the banner shows only notices', async () => {
  const snapshot = projectNotebook();
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    const check = d.querySelector('.bar-right > #check-project');
    const banner = d.getElementById('banner');
    assert.ok(check);
    assert.equal(check.hidden, false);
    assert.equal(banner.hidden, true);

    d.querySelector('[data-mode="source"]').click();
    assert.equal(check.hidden, false);
    assert.equal(banner.hidden, true);

    snapshot.records_error = 'Could not read saved results.';
    await w.glitnirPoll();
    assert.equal(banner.hidden, false);
    assert.match(banner.textContent, /Could not read saved results/);

    d.querySelector('[data-mode="graph"]').click();
    assert.equal(check.hidden, false);
    assert.match(check.title, /Demo\.lean only/);
    d.querySelector('[data-act=explore-derivation]').click();
    assert.equal(check.hidden, false);
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(check.hidden, false);
  } finally { w.close(); }
});

test('Explore Check saves and checks only the open notebook while inspecting another file in Impact', async () => {
  const snapshot = projectNotebook();
  const messages = [];
  const savedDigest = 'f'.repeat(64);
  const w = await renderSnapshot(snapshot, {onMessage: m => {
    messages.push(m);
    if (m.path === '/api/project/check') snapshot.preview.check = {status:'running', source_sha256:savedDigest, message:'Checking'};
  }, onPrepareCheck: () => ({status: 200, json: {sha256: savedDigest}})});
  const d = w.document;
  try {
    w.glitnirHost.projectImpact = async () => ({token:'x', direct:1, indirect:0, edges:[[0,1]], nodes:[
      {name:'base', file:'A.lean', line:5, distance:0, savedStatus:'checked'},
      {name:'consumer', file:'B.lean', line:7, distance:1, savedStatus:'checked'},
    ]});
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=project-impact]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(d.querySelector('.impact-summary'));
    const button = d.getElementById('check-project');
    assert.equal(button.hidden, false);
    assert.match(button.title, /Demo\.lean only/);
    button.click();
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.equal(button.disabled, true);
    await new Promise(resolve => setTimeout(resolve, 50));
    const actions = messages.filter(m => m.type === 'prepareCheck' || m.path === '/api/project/check');
    assert.deepEqual(actions.map(m => m.type), ['prepareCheck', 'request']);
    assert.deepEqual(JSON.parse(actions[1].body), {sha256:savedDigest});
    assert.doesNotMatch(d.querySelector('.impact-summary').textContent, /Earlier graph/);
    assert.equal(button.disabled, true);
    d.querySelector('[data-act=graph-full]').click();
    d.querySelector('[data-act=project-impact]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(d.querySelector('.impact-summary'));
    snapshot.preview.check = {status:'checked_snapshot', source_sha256:savedDigest, theorems:[],
      save_error:'Results could not be saved: read-only.'};
    await w.glitnirPoll();
    assert.match(d.getElementById('explore-check-notice').textContent, /Results could not be saved: read-only/);
    assert.doesNotMatch(d.querySelector('.impact-summary').textContent, /Earlier graph/);
    button.click();
    await new Promise(resolve => setTimeout(resolve, 50));
    snapshot.preview.check = {status:'checked_snapshot', source_sha256:savedDigest, theorems:[]};
    await w.glitnirPoll();
    assert.match(d.querySelector('.impact-summary').textContent, /Earlier graph/);
    assert.equal(d.querySelector('[data-act=impact-recheck]'), null);
  } finally { w.close(); }
});

test('Explore Check surfaces save failures, cancellations and incomplete results beside the graph', async () => {
  const snapshot = projectNotebook();
  const w = await renderSnapshot(snapshot, {onPrepareCheck: () => ({status:409, json:{error:'Could not save'}})});
  const d = w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    d.getElementById('check-project').click();
    await new Promise(resolve => setTimeout(resolve, 40));
    const feedback = d.getElementById('explore-check-notice');
    assert.ok(feedback && !feedback.closest('[hidden]'));
    assert.match(feedback.textContent, /Could not save/);
  } finally { w.close(); }

  const other = await renderSnapshot(snapshot);
  try {
    other.document.querySelector('[data-mode=graph]').click();
    const feedback = other.document.getElementById('explore-check-notice');
    for (const [result, message] of [
      [{status:'unavailable', message:'Lean missing'}, /Lean missing/],
      [{status:'cancelled', cancelled:true}, /Check cancelled/],
      [{status:'checked_snapshot', save_error:'Results could not be saved: <unknown>'}, /Results could not be saved: <unknown>/],
      [{status:'checked_snapshot', source_sha256:'b'.repeat(64)}, /source has changed/],
      [{status:'checked_snapshot', withheld:{from_line:13, message:'<unknown>'}}, /line 13.*<unknown>/],
    ]) {
      snapshot.preview.check = {source_sha256:snapshot.sha256, ...result};
      await other.glitnirPoll();
      assert.equal(feedback.closest('[hidden]'), null);
      assert.match(feedback.textContent, message);
      assert.equal(feedback.querySelector('unknown'), null);
    }
    snapshot.preview.check = {status:'checked_snapshot', source_sha256:snapshot.sha256, theorems:[]};
    await other.glitnirPoll();
    assert.equal(feedback.hidden, true);
  } finally { other.close(); }
});

test('Check saves a dirty notebook before posting its new digest and loose files hide project details', async () => {
  const snapshot = projectNotebook();
  snapshot.preview.project = {kind: 'loose'};
  const messages = [];
  const savedDigest = 'f'.repeat(64);
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onPrepareCheck: () => ({status: 200, json: {sha256: savedDigest}})});
  try {
    const button = window.document.getElementById('check-project');
    assert.equal(button.textContent, 'Check');
    assert.equal(window.document.getElementById('inspect-project').hidden, true);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    button.click();
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.equal(button.textContent, 'Check');
    assert.equal(button.getAttribute('aria-label'), 'Checking…');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(button.textContent, 'Check');
    assert.ok(!button.hasAttribute('aria-busy'));
    assert.ok(!button.hasAttribute('aria-label'));
    const actions = messages.filter(message => message.type === 'prepareCheck' || message.path === '/api/project/check');
    assert.deepEqual(actions.map(message => message.type), ['prepareCheck', 'request']);
    assert.deepEqual(JSON.parse(actions[1].body), {sha256: savedDigest});
  } finally { window.close(); }
});

test('project inspection runs only on click and unsaved files stay off the wire', async () => {
  const requests = [];
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells: [], preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/project', toolchain: 'leanprover/lean4:v4.35.0'}}};
  const window = await renderSnapshot(snapshot, {onMessage: message => requests.push(message), onWindow: window => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  }});
  try {
    const button = window.document.getElementById('inspect-project');
    assert.equal(button.hidden, false);
    assert.ok(button.closest('#notebook-view-options'));
    assert.equal(window.document.getElementById('project-details-dialog').open, false);
    assert.equal(requests.filter(r => r.path === '/api/project/inspect').length, 0);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true, mode: 'project'}}));
    button.click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(requests.filter(r => r.path === '/api/project/inspect').length, 0);
    assert.match(window.document.getElementById('project-inspection').textContent, /Save or revert/);
    assert.equal(window.document.getElementById('load-error').hidden, true, 'inspection errors stay in the modal');
    window.document.getElementById('project-details-close').click();
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: false, mode: 'project'}}));
    button.click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const sent = requests.filter(r => r.path === '/api/project/inspect');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].method, 'POST');
    assert.deepEqual(JSON.parse(sent[0].body), {sha256: snapshot.sha256});
    assert.equal(window.document.getElementById('replay-all'), null);
    assert.match(window.document.getElementById('preview-footer').textContent, /Checks are explicit/);
  } finally { window.close(); }
});

test('project inspection is reported from snapshots for the saved source it read', async () => {
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells: [], preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/project', toolchain: 't'},
    inspection: {status: 'running', source_sha256: 'a'.repeat(64), message: 'Inspecting the saved project setup'}}};
  const requests = [];
  const window = await renderSnapshot(snapshot, {onMessage: message => requests.push(message), onWindow: window => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  }});
  const $ = id => window.document.getElementById(id);
  try {
    const dialog = $('project-details-dialog');
    const more = $('notebook-view-options');
    assert.equal(dialog.open, false, 'polling never opens the dialog');
    assert.equal($('inspect-project').disabled, false, 'an active inspection can be reopened');
    assert.equal($('check-project').disabled, true);
    more.open = true;
    $('inspect-project').click();
    assert.equal(dialog.open, true);
    assert.equal(more.open, false);
    assert.equal($('project-details-stop').hidden, false);
    assert.match($('project-inspection').textContent, /Inspecting the saved Lake project…/);
    $('project-details-stop').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(requests.filter(r => r.path === '/api/project/inspect/cancel').map(r => [r.method, r.body]), [['POST', '{}']], 'Stop cancels the inspection');
    snapshot.preview.inspection = {status: 'resolved', source_sha256: 'a'.repeat(64), message: 'Module setup resolved for <A>.', resolution: {kind: 'prepared_local', packages: [{name: 'dep', path: 'p', entry: {}}]}};
    await window.glitnirPoll();
    assert.equal($('inspect-project').disabled, false);
    assert.match($('project-inspection').textContent, /Project setup ready/);
    assert.match($('project-inspection').textContent, /Toolchain t/);
    assert.match($('project-inspection').textContent, /To verify the proofs, run Check/);
    assert.equal($('project-inspection').querySelector('details summary').textContent, 'Local dependencies');
    assert.match($('project-inspection').querySelector('details').textContent, /Git revision/);
    const dependencies = $('project-inspection').querySelector('details');
    dependencies.open = true;
    await window.glitnirPoll();
    assert.equal($('project-inspection').querySelector('details'), dependencies, 'unchanged polling preserves the expanded list');
    assert.equal(dependencies.open, true);
    $('project-details-close').click();
    assert.equal(dialog.open, false);
    assert.equal(window.document.activeElement, more.querySelector('summary'));
    await window.glitnirPoll();
    assert.equal(dialog.open, false, 'polling never reopens a dismissed modal');
    snapshot.preview.inspection.status = 'running';
    await window.glitnirPoll();
    assert.equal(dialog.open, false);
    $('inspect-project').click();
    assert.equal($('project-details-stop').hidden, false);
    snapshot.preview.inspection.status = 'resolved';
    await window.glitnirPoll();
    assert.equal($('project-details-stop').hidden, true);
    snapshot.preview.inspection.resolution.packages = [];
    await window.glitnirPoll();
    assert.equal($('project-inspection').querySelector('details'), null, 'no disclosure for an empty list');
    assert.match($('project-inspection').textContent, /No local dependencies listed/);
    snapshot.preview.inspection.source_sha256 = 'b'.repeat(64);
    await window.glitnirPoll();
    assert.doesNotMatch($('project-inspection').textContent, /Project setup ready/, 'an inspection of another saved source is not shown');
  } finally { window.close(); }
});

test('a running check, also one waiting for another Lean run, can be stopped', async () => {
  const requests = [];
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells: [], preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'},
    check: {status: 'running', source_sha256: 'a'.repeat(64), message: 'Waiting for another Lean run to finish.', theorems: []}}};
  const window = await renderSnapshot(snapshot, {onMessage: message => requests.push(message)});
  try {
    const panel = window.document.getElementById('project-check');
    assert.match(panel.textContent, /Waiting for another Lean run to finish/);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    panel.querySelector('[data-act="check-cancel"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(requests.filter(r => r.path === '/api/project/check/cancel').map(r => [r.method, r.body]), [['POST', '{}']], 'sent even with unsaved Lean files');
  } finally { window.close(); }
});

test('views are drawn in the background: progress, Stop and Draw again', async () => {
  const requests = [];
  const job = 'a1'.repeat(16), other = 'b2'.repeat(16), next = 'c3'.repeat(16);
  const answers = {
    view: [
      {status: 'drawing', message: 'Preparing the view.', job},
      {status: 'queued', message: 'Waiting for another view to finish drawing.', job: other},
      {status: 'drawing', message: 'Lean is drawing it.', job: next},
    ],
    [job]: [{status: 'drawing', message: 'Waiting for another Lean run to finish.', job}, {error: 'View drawing cancelled.'}],
    [other]: [{status: 'drawing', message: 'Lean is drawing it.', job: other}, {svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'}],
    [next]: [{svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', uncertain: true}],
  };
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: 1, text: '-- @view circuit c'}], views: [{cell: 0, line: 1, kind: 'circuit', name: 'c', using: [], error: ''}],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}}};
  const onView = path => {
    const id = /^\/api\/view\/job\?id=([0-9a-f]{32})$/.exec(path)?.[1];
    return (id ? answers[id] : answers.view).shift();
  };
  const window = await renderSnapshot(snapshot, {onMessage: message => requests.push(message), onView});
  const view = () => window.document.querySelector('#doc .view-cell');
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const asked = () => requests.filter(r => r.path?.startsWith('/api/view')).map(r => r.path.replace(/[0-9a-f]{32}/, id => ({[job]: 'job', [other]: 'other', [next]: 'next'})[id]));
  try {
    assert.equal(view().querySelector('.view-wait').textContent, 'Preparing the view.');
    await wait(2100);
    assert.equal(view().querySelector('.view-wait').textContent, 'Waiting for another Lean run to finish.');
    const stop = view().querySelector('[data-act="view-cancel"]');
    assert.ok(stop, 'a drawing in progress can be stopped');
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    stop.click();
    await wait(30);
    const cancel = requests.filter(r => r.path === '/api/view/cancel');
    assert.equal(cancel.length, 1, 'stopping is sent even with unsaved Lean files');
    assert.deepEqual([cancel[0].method, JSON.parse(cancel[0].body)], ['POST', {sha256: snapshot.sha256, line: 1}], 'Stop names this card only');
    await wait(2100);
    assert.match(view().textContent, /No drawing: View drawing cancelled\./);
    assert.equal(view().querySelector('[data-act="view-cancel"]'), null);
    await window.glitnirPoll();
    assert.match(view().textContent, /cancelled/, 'a cancelled drawing is not asked again unasked');
    view().querySelector('[data-act="view-retry"]').click();
    await wait(30);
    assert.equal(view().querySelector('.view-wait').textContent, 'Waiting for another view to finish drawing.');
    assert.equal(view().querySelector('[data-act="view-cancel"]'), null, 'a queued view has nothing to stop');
    await wait(2100);
    assert.equal(view().querySelector('.view-wait').textContent, 'Waiting for another view to finish drawing.', 'the card keeps its own state');
    const deadline = Date.now() + 10000;
    while (!view().querySelector('img') || !view().textContent.includes('Unverified:')) {
      assert.ok(Date.now() < deadline, 'the background drawing must finish with its Unverified note');
      await wait(25);
    }
    assert.match(view().querySelector('img').getAttribute('src'), /^data:image\/svg\+xml/);
    assert.match(view().textContent, /Unverified: Glitnir cannot confirm this project.s current inputs, so this drawing may not reflect them/);
    // Polls go to the job's own route; the notebook route is asked only to start.
    assert.deepEqual(asked(), ['/api/view?cell=0&line=1', '/api/view/job?id=job', '/api/view/cancel', '/api/view/job?id=job',
      '/api/view?cell=0&line=1', '/api/view/job?id=other', '/api/view/job?id=other', '/api/view?cell=0&line=1', '/api/view/job?id=next']);
  } finally { window.close(); }
});

test('project checks show historical compiled propositions separately from source', async () => {
  const requests = [];
  const snapshot = {file: 'A.lean', sha256: 'b'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells: [], preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}, check: {status: 'checked_snapshot', source_sha256: 'a'.repeat(64), environment_sha256: 'c'.repeat(64), message: 'Last checked snapshot', resolution: {kind: 'prepared_local', packages: [{name: '<dep>', path: 'vendor/dep', entry: {rev: 'abc'}}]}, theorems: [{name: 'N.result', type: '<script>x</script>', status: 'assumptions', axioms: [{name: 'custom', module: 'A'}]}, {name: '_private.A.0._glitnir_example_40', example: true, start_line: 3, end_line: 3, type: '1 = 1', status: 'checked', axioms: []}]}}};
  let saveRefused = true;
  const window = await renderSnapshot(snapshot, {katex: true, onPrepareCheck: () => saveRefused ? {status: 409, json: {error: "Could not save"}} : undefined, onMessage: message => requests.push(message)});
  try {
    const panel = window.document.getElementById('project-check');
    assert.match(panel.textContent, /example \(line 3\) ·\s*Kernel checked/);
    assert.doesNotMatch(panel.textContent, /_glitnir_example/);
    assert.equal(panel.hidden, false);
    assert.match(panel.textContent, /Last checked snapshot/);
    const details = panel.querySelector('.check-result-details');
    assert.equal(details.open, false);
    assert.equal(details.querySelector('summary').textContent, 'Check details');
    assert.match(details.textContent, /Source SHA-256/);
    assert.equal(panel.querySelector('article').closest('details'), null);
    details.open = true;
    await window.glitnirPoll();
    assert.equal(panel.querySelector('.check-result-details'), details, 'polling keeps the open disclosure');
    assert.match(panel.textContent, /Git revision and worktree cleanliness were not verified/);
    assert.match(panel.textContent, /<dep>: vendor\/dep/);
    assert.match(panel.textContent, /saved source has changed/);
    assert.match(panel.textContent, /N.result/);
    assert.match(panel.textContent, /Additional assumptions/);
    assert.match(panel.textContent, /custom/);
    assert.equal(panel.querySelector('script'), null);
    window.document.getElementById('export-html').click();
    await new Promise(resolve => setTimeout(resolve, 50));
    const exported = requests.find(r => r.type === 'export');
    assert.ok(exported);
    assert.match(exported.body, /Last checked snapshot/);
    assert.match(exported.body, /declared revision abc \(not verified\)/);
    assert.match(exported.body, /Additional assumptions/);
    assert.match(exported.body, /saved source has changed/);
    assert.doesNotMatch(exported.body, /data-act="check-dismiss"/);
    const close = panel.querySelector('[data-act="check-dismiss"]');
    assert.equal(close.getAttribute('aria-label'), 'Dismiss check result');
    close.click();
    assert.equal(panel.hidden, true);
    assert.equal(window.document.activeElement.id, 'check-project');
    await window.glitnirPoll();
    assert.equal(panel.hidden, true, 'polling keeps the check result dismissed');
    assert.equal(window.document.querySelectorAll('.claim').length, 0);
    assert.equal(requests.filter(r => r.path === '/api/project/check').length, 0);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true, mode: 'project'}}));
    window.document.getElementById('check-project').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(requests.filter(r => r.path === '/api/project/check').length, 0);
    saveRefused = false;
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: false, mode: 'project'}}));
    window.document.getElementById('check-project').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const sent = requests.filter(r => r.path === '/api/project/check');
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0].body), {sha256: snapshot.sha256});
    assert.equal(panel.hidden, false, 'a new check restores the result card');
  } finally { window.close(); }
});


test('review navigation visits unresolved claims without checking and resets after saved source changes', async () => {
  const statuses = ['checked', 'open', 'refuted', 'failed', 'conditional'];
  const cells = statuses.map((status, index) => ({id: `claim_${index}`, index, kind: 'claim', start: index * 2 + 1, end: index * 2 + 2, text: `theorem claim_${index} : True := by\n  sorry`}));
  const claims = statuses.map((status, index) => ({name: `claim_${index}`, keyword: 'theorem', statement: ': True', proof: 'sorry', proof_block: '  sorry', status, reason: '', uses: [], context: 'c'.repeat(64), record: null}));
  const snapshot = {file: 'Example.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, cells, claims, links: [], revisions: [], assets: []};
  const requests = [];
  const window = await renderSnapshot(snapshot, {onMessage: message => requests.push(message)});
  try {
    window.HTMLElement.prototype.scrollIntoView = function() {};
    const button = window.document.getElementById('next-unresolved');
    const selected = () => window.document.querySelector('.source-selected')?.dataset.index;
    assert.equal(button.hidden, false);
    assert.match(button.title, /3 matching claims/);
    button.click(); assert.equal(selected(), '1');
    button.click(); assert.equal(selected(), '3');
    button.click(); assert.equal(selected(), '4');
    button.click(); assert.equal(selected(), '4', 'end does not wrap');
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    assert.equal(button.disabled, true);
    button.click(); assert.equal(selected(), '4', 'end does not wrap');
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: false}}));
    snapshot.sha256 = 'b'.repeat(64);
    await window.glitnirPoll();
    button.click(); assert.equal(selected(), '1', 'new saved text resets navigation instead of reusing an old index');
    const dependency = window.document.createElement('button');
    dependency.dataset.act = 'goto'; dependency.dataset.id = 'claim_1';
    window.document.querySelector('.cellwrap[data-index="4"]').append(dependency);
    dependency.click();
    button.click(); assert.equal(selected(), '3', 'dependency navigation continues after the destination, not the containing claim');
    window.document.querySelector('.app').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'k', bubbles: true}));
    await Promise.resolve();
    button.click(); assert.equal(selected(), '3', 'keyboard navigation updates the review position');
    snapshot.sha256 = 'c'.repeat(64);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'revealCell', index: 3, sha256: snapshot.sha256}}));
    await new Promise(resolve => setTimeout(resolve, 30));
    button.click(); assert.equal(selected(), '4', 'a host reveal retains its position through a source refresh');

    claims.forEach(c => { c.status = 'checked'; });
    await window.glitnirPoll();
    assert.equal(button.disabled, true);
    assert.equal(button.title, 'No matching claims');
    snapshot.check_errors.claim_3 = 'Replay failed to run';
    await window.glitnirPoll();
    window.document.getElementById('review-previous').click(); assert.equal(selected(), '3', 'a failed last check remains reviewable');
    assert.equal(requests.filter(r => r.method === 'POST').length, 0, 'stepping never starts a check or changes a proof');
    snapshot.preview = {mode: 'project', project: {kind: 'loose'}};
    await window.glitnirPoll();
    assert.equal(button.hidden, false, 'project snapshots review their saved results');
    assert.equal(button.disabled, true);
    assert.equal(button.title, 'No claims queued for review', 'a project without saved results has nothing to step through');
  } finally { window.close(); }
});

function liveSnapshot(text = 'First text', sha = 'a') {
  return {file: 'Live.lean', sha256: sha.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [], cells: [
    {index: 0, kind: 'prose', start: 1, end: 3, text: `/-! ${text} -/`, markdown: text},
    {index: 1, kind: 'prose', start: 4, end: 6, text: '/-! Keep reading -/', markdown: 'Keep reading'},
  ]};
}

test('live saved edits coalesce, highlight changes, and follow only by choice', async () => {
  let snapshot = liveSnapshot(), reads = 0;
  const messages = [];
  const window = await renderSnapshot(snapshot, {onNotebook: () => { reads++; return {json: snapshot}; }, onMessage: m => messages.push(m)});
  const $ = id => window.document.getElementById(id);
  const changed = () => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'sourceChanged'}}));
  const pause = () => new Promise(resolve => setTimeout(resolve, 360));
  const scrolled = [];
  window.HTMLElement.prototype.scrollIntoView = function() { scrolled.push(this); };
  try {
    assert.equal($('live-follow').checked, false);
    snapshot = liveSnapshot('Agent wrote this', 'b');
    changed(); changed(); changed();
    assert.equal($('live-status').textContent, 'Updating preview…');
    assert.equal($('live-status').hidden, false);
    await pause();
    assert.equal($('live-status').hidden, true);
    assert.equal(reads, 2, 'one refresh for a burst of writes');
    assert.match($('doc').textContent, /Agent wrote this/);
    assert.equal($('doc').querySelectorAll('.live-changed').length, 1);
    assert.equal(scrolled.length, 0);
    $('live-follow').checked = true;
    $('live-follow').dispatchEvent(new window.Event('change'));
    $('live-follow').focus();
    snapshot = liveSnapshot('Another write', 'c'); changed(); await pause();
    assert.equal(scrolled.length, 1);
    assert.equal(window.document.activeElement, $('live-follow'), 'follow does not steal keyboard focus');
    $('keys-open').click();
    snapshot = liveSnapshot('While help is open', 'd'); changed(); await pause();
    assert.equal(scrolled.length, 1, 'no scrolling behind a dialog');
    assert.equal($('keys').hidden, false);
    assert.equal(messages.filter(m => m.method === 'POST').length, 0, 'live rendering never starts checks');
    await new Promise(resolve => setTimeout(resolve, 2500));
    assert.equal($('doc').querySelectorAll('.live-changed').length, 0, 'highlights fade without another update');
  } finally { window.close(); }
});

test('live updates retain an inactive readable view through parse errors and deletion', async () => {
  let reply = {json: liveSnapshot()};
  const window = await renderSnapshot(reply.json, {onNotebook: () => reply});
  const $ = id => window.document.getElementById(id);
  try {
    reply = {json: {...liveSnapshot('', 'b'), cells: [], error: 'unfinished comment'}};
    await window.glitnirPoll();
    assert.match($('doc').textContent, /First text/);
    assert.equal($('doc').inert, true);
    assert.match($('live-status').textContent, /previous|last readable/i);
    assert.equal($('live-status').hidden, false);
    reply = {status: 409, json: {error: 'file missing'}};
    await window.glitnirPoll();
    assert.match($('doc').textContent, /First text/);
    assert.equal($('doc').inert, true);
    reply = {json: liveSnapshot('Recovered source', 'c')};
    await window.glitnirPoll();
    assert.match($('doc').textContent, /Recovered source/);
    assert.equal($('doc').inert, false);
    assert.equal($('live-status').hidden, true);
  } finally { window.close(); }
});

test('live update requests serialize and ignore a response superseded by a saved write', async () => {
  let snapshot = liveSnapshot(), resolveRead, defer = false, reads = 0;
  const window = await renderSnapshot(snapshot, {onNotebook: () => {
    reads++;
    return defer ? new Promise(resolve => { resolveRead = resolve; }) : {json: snapshot};
  }});
  const $ = id => window.document.getElementById(id);
  try {
    defer = true;
    const oldRead = window.glitnirPoll();
    await new Promise(resolve => setTimeout(resolve, 5));
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'sourceChanged'}}));
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(reads, 2, 'at most one request in flight');
    defer = false;
    snapshot = liveSnapshot('Newest source', 'c');
    resolveRead({json: liveSnapshot('Obsolete response', 'b')});
    await oldRead;
    assert.doesNotMatch($('doc').textContent, /Obsolete response/);
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.match($('doc').textContent, /Newest source/);
    assert.equal(reads, 3);
  } finally { window.close(); }
});

test('live unchanged polls preserve repeated prose anchors and settle duplicate save events', async () => {
  const snapshot = liveSnapshot();
  snapshot.cells.push({...snapshot.cells[0], index: 2, start: 7, end: 9});
  const window = await renderSnapshot(snapshot);
  const $ = id => window.document.getElementById(id);
  const shifts = [];
  window.scrollBy = (x, y) => shifts.push(y);
  const native = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function() {
    if (this.classList.contains('cellwrap')) {
      const top = Number(this.dataset.index) === 2 ? -20 : -1000;
      return {top, bottom: top + 200};
    }
    return native.call(this);
  };
  try {
    await window.glitnirPoll();
    assert.deepEqual(shifts, [], 'the later identical prose section remains the anchor');
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'sourceChanged'}}));
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal($('live-status').textContent, '');
    assert.equal($('live-status').hidden, true);
  } finally { window.close(); }
});

test('reverse reveal waits for a fresh live snapshot after an obsolete poll', async () => {
  let snapshot = liveSnapshot(), resolveRead, defer = false;
  const window = await renderSnapshot(snapshot, {onNotebook: () => defer ? new Promise(resolve => { resolveRead = resolve; }) : {json: snapshot}});
  const scrolled = [];
  window.HTMLElement.prototype.scrollIntoView = function() { scrolled.push(this); };
  try {
    defer = true;
    const oldRead = window.glitnirPoll();
    await new Promise(resolve => setTimeout(resolve, 5));
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'sourceChanged'}}));
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'revealCell', index: 1, sha256: 'c'.repeat(64)}}));
    defer = false; snapshot = liveSnapshot('New source', 'c');
    resolveRead({json: liveSnapshot('Old source', 'b')});
    await oldRead;
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(scrolled.some(el => el.dataset.index === '1'));
    assert.equal(window.document.querySelector('.source-selected')?.dataset.index, '1');
  } finally { window.close(); }
});

function outlineSnapshot() {
  const statuses = ['checked', 'open', 'stale', 'conditional', 'refuted', 'failed', 'unknown'];
  const claims = statuses.map((status, i) => ({name: `step${i}`, keyword: 'theorem', statement: ': True', proof: status === 'open' ? 'sorry' : 'trivial', status, reason: '', uses: [], context: 'c'.repeat(64)}));
  let line = 1;
  const cells = [];
  const prose = markdown => { const text = `/-!\n${markdown}\n-/`; const start = line; line += text.split('\n').length; cells.push({index: cells.length, kind: 'prose', start, end: line - 1, text, markdown}); };
  const addClaim = c => { const text = `theorem ${c.name} : True := by\n  ${c.proof}`; cells.push({index: cells.length, kind: 'claim', id: c.name, start: line, end: line + 1, text}); line += 2; };
  prose('# Example\n\nOverview before any fold.\n\n## Main argument {fold}\n\nA short strategy with $x^2$.\n\nExtra explanation.\n\n### Local step {fold}\n\nIts assumptions and conclusion.');
  claims.forEach(addClaim);
  prose('### Local step {fold}\n\nA different step with the same title.');
  prose('## Limitations\n\nScope stays visible outside the proof.');
  return {file: 'Outline.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, cells, claims, links: [], revisions: [], assets: []};
}

test('proof outline folds nested sections, keeps summaries and every claim status visible, and respects boundaries', async () => {
  const snapshot = outlineSnapshot();
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const d = window.document, folds = [...d.querySelectorAll('#doc details.proof-section')];
    assert.equal(folds.length, 3);
    assert.ok(folds.every(fold => !fold.open));
    assert.equal(folds[1].closest('.proof-section-body').parentElement, folds[0]);
    assert.match(folds[0].querySelector(':scope > summary').textContent, /Main argument.*A short strategy/s);
    assert.ok(folds[0].querySelector(':scope > summary .katex'));
    for (const label of ['Checked', 'Open goal', 'Out of date', 'Conditional', 'Refuted', 'Failed', 'Unknown']) {
      assert.match(folds[0].querySelector(':scope > summary .section-statuses').textContent, new RegExp(`1 ${label}`));
    }
    assert.equal(folds[0].querySelectorAll('.claim').length, 7);
    assert.match(d.getElementById('doc').firstElementChild.textContent, /Overview before any fold/);
    assert.match(d.getElementById('doc').lastElementChild.textContent, /Scope stays visible/);
    assert.equal(d.getElementById('doc').lastElementChild.closest('.proof-section'), null);
    assert.doesNotMatch(d.getElementById('doc').textContent, /\{fold\}/);
    assert.equal(d.querySelectorAll('#outline [data-act="scroll"]').length, 4);
    assert.equal(new Set([...d.querySelectorAll('#outline [data-act="scroll"]')].map(b => b.dataset.id)).size, 4);
  } finally { window.close(); }
});

test('reading depth presets preserve local overrides, refresh state and source folds', async () => {
  const snapshot = outlineSnapshot();
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    const folds = () => [...d.querySelectorAll('#doc details.proof-section')];
    const choose = value => d.querySelector(`#reading-depth [data-reading-depth="${value}"]`).click();
    assert.equal(d.getElementById('reading-depth').hidden, false);
    assert.equal(d.querySelector('[data-reading-depth="1"]').getAttribute('aria-pressed'), 'true');
    choose('2');
    assert.deepEqual(folds().map(f => f.open), [true, false, false]);
    const source = d.querySelector('#doc details.def-lean');
    source.open = true;
    choose('all');
    assert.ok(folds().every(f => f.open));
    assert.equal(source.open, true);
    folds()[1].querySelector('summary').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(d.querySelector('#reading-depth [aria-pressed="true"]'), null, 'a locally changed view is custom');
    await window.glitnirPoll();
    assert.deepEqual(folds().map(f => f.open), [true, false, true]);
    choose('1');
    assert.ok(folds().every(f => !f.open));
    assert.equal(d.querySelector('#doc details.def-lean').open, true, 'source is independent');
    window.HTMLElement.prototype.scrollIntoView = function() {};
    d.querySelector('#outline [data-act="goto"][data-id="step1"]').click();
    assert.deepEqual(folds().map(f => f.open), [true, true, false], 'navigation reveals its branch');
    d.querySelector('[data-mode="source"]').click();
    assert.equal(d.getElementById('reading-depth').hidden, true);
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(d.getElementById('reading-depth').hidden, false);
    assert.deepEqual(folds().map(f => f.open), [true, true, false]);
  } finally { window.close(); }
});

test('reading depths count nested folds rather than heading numbers and follow new saved sections', async () => {
  const snapshot = outlineSnapshot();
  snapshot.cells[0].markdown = snapshot.cells[0].markdown.replace('## Main', '### Main').replace('### Local', '###### Local');
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    d.querySelector('[data-reading-depth="2"]').focus();
    d.querySelector('[data-reading-depth="2"]').click();
    assert.deepEqual([...d.querySelectorAll('#doc .proof-section')].map(f => f.open), [true, false, true]);
    await window.glitnirPoll();
    assert.equal(d.activeElement.dataset.readingDepth, '2');
    snapshot.cells.at(-1).markdown += '\n\n## Added {fold}\n\nNew summary.\n\nNew detail.';
    snapshot.sha256 = 'b'.repeat(64);
    await window.glitnirPoll();
    assert.equal([...d.querySelectorAll('#doc .proof-section')].at(-1).open, true);
    assert.equal(d.querySelector('[data-reading-depth="3"]'), null, 'skipped heading numbers add no artificial depth');
  } finally { window.close(); }
});

test('reading depth choices are isolated between linked notebooks with identical headings', async () => {
  const main = outlineSnapshot(), linked = {...outlineSnapshot(), file: 'Other.lean'};
  const window = await renderSnapshot(main, {onLinked: () => ({json: linked})});
  window.scrollTo = () => {};
  try {
    const d = window.document, w = window.glitnirWorkbench;
    const states = () => [...d.querySelectorAll('#doc .proof-section')].map(f => f.open);
    d.querySelector('[data-reading-depth="all"]').click();
    w.openNotebook('Other.lean');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(w.UI.data.file, 'Other.lean');
    assert.deepEqual(states(), [false, false, false]);
    d.querySelector('[data-reading-depth="2"]').click();
    w.showNotebookAt(0);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(states(), [true, true, true]);
    w.showNotebookAt(1);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(states(), [true, false, false]);
  } finally { window.close(); }
});

test('bulk reading depth changes coalesce native toggle updates', async () => {
  const snapshot = outlineSnapshot();
  snapshot.cells = [{...snapshot.cells[0], markdown: Array.from({length: 100}, (_, i) => `## Step ${i} {fold}\n\nSummary ${i}.\n\nDetail ${i}.`).join('\n\n')}];
  snapshot.claims = [];
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document, doc = d.getElementById('doc');
    await new Promise(resolve => setTimeout(resolve, 20));
    const query = doc.querySelectorAll.bind(doc);
    let scans = 0;
    doc.querySelectorAll = selector => { if (selector === 'details.proof-section') scans++; return query(selector); };
    d.querySelector('[data-reading-depth="all"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(scans <= 4, `bulk expansion should batch control updates, observed ${scans} scans`);
    assert.ok([...query('details.proof-section')].every(section => section.open));
    assert.equal(d.querySelector('[data-reading-depth="all"]').getAttribute('aria-pressed'), 'true');
  } finally { window.close(); }
});

test('reading depth controls are absent without opt-in sections', async () => {
  const snapshot = outlineSnapshot();
  for (const cell of snapshot.cells) if (cell.markdown) cell.markdown = cell.markdown.replaceAll(' {fold}', '');
  const window = await renderSnapshot(snapshot);
  try { assert.equal(window.document.getElementById('reading-depth').hidden, true); }
  finally { window.close(); }
});

test('proof outline navigation opens ancestors and retains independent folds and focus after refresh', async () => {
  const snapshot = outlineSnapshot();
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    let scrolled;
    window.HTMLElement.prototype.scrollIntoView = function() { scrolled = this; };
    assert.ok(d.querySelector('#outline [data-act="goto"][data-id="step1"]'),d.getElementById('outline').innerHTML);
    d.querySelector('#outline [data-act="goto"][data-id="step1"]').click();
    let folds = [...d.querySelectorAll('#doc details.proof-section')];
    assert.equal(folds[0].open, true);
    assert.equal(folds[1].open, true);
    assert.equal(folds[2].open, false);
    assert.equal(scrolled.id, 'cell-step1');
    folds[1].querySelector('summary').click();
    folds[1].querySelector('summary').focus();
    snapshot.claims[1].status = 'checked';
    snapshot.claims[1].proof = 'trivial';
    await window.glitnirPoll();
    folds = [...d.querySelectorAll('#doc details.proof-section')];
    assert.equal(folds[0].open, true);
    assert.equal(folds[1].open, false);
    assert.equal(d.activeElement, folds[1].querySelector('summary'));
    assert.match(folds[0].querySelector(':scope > summary .section-statuses').textContent, /2 Checked/);
    d.querySelectorAll('#outline [data-act="scroll"]')[2].click();
    folds = [...d.querySelectorAll('#doc details.proof-section')];
    assert.equal(folds[2].open, true, 'outline titles distinguish duplicate section names');
    assert.ok(folds[2].contains(scrolled));
    folds[0].open = false;
    const cell = snapshot.cells.find(c => c.id === 'step0');
    d.dispatchEvent(new window.CustomEvent('glitnir-reveal-cell', {detail: {index: cell.index, sha256: snapshot.sha256}}));
    folds = [...d.querySelectorAll('#doc details.proof-section')];
    assert.equal(folds[0].open, true);
    assert.equal(folds[1].open, true);
  } finally { window.close(); }
});

test('proof outlines export as safe script-free expandable sections with source and all statuses retained', async () => {
  const snapshot = outlineSnapshot();
  snapshot.cells[0].markdown = snapshot.cells[0].markdown.replace('Main argument', '<img src=x onerror=bad()>');
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    const d = window.document;
    assert.equal(d.querySelector('#doc img'), null);
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await d.getElementById('export-html').onclick();
    const exported = new JSDOM(html);
    try {
      const page = exported.window.document;
      const folds = [...page.querySelectorAll('details.proof-section')];
      assert.equal(folds.length, 3);
      assert.ok(folds.every(fold => fold.open), 'export starts open for fragment links and printing');
      assert.match(folds[0].querySelector('summary').textContent, /<img src=x onerror=bad\(\)>/);
      assert.match(folds[0].querySelector('summary').textContent, /Open goal/);
      assert.equal(page.querySelectorAll('.claim pre').length, 7);
      assert.equal(page.querySelectorAll('script,button,img,[data-act]').length, 0);
      assert.ok([...page.querySelectorAll('details.def-lean')].every(fold => !fold.open));
    } finally { exported.window.close(); }
  } finally { window.close(); }
});

test('proof section summaries retain source controls and document return targets', async () => {
  const snapshot = outlineSnapshot();
  snapshot.cells = [{index: 0, kind: 'prose', start: 1, end: 5, text: '/-!\n## Only heading {fold}\n\nOnly summary.\n-/', markdown: '## Only heading {fold}\n\nOnly summary.'}];
  snapshot.claims = [];
  const window = await renderSnapshot(snapshot, {browser: true});
  try {
    const d = window.document;
    window.HTMLElement.prototype.scrollIntoView = function() {};
    const summary = d.querySelector('#doc .proof-section > summary');
    assert.ok(summary.querySelector('.section-tools [data-act="source-lines"]'));
    summary.querySelector('[data-act="source-lines"]').click();
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(d.activeElement, d.querySelector('#doc .proof-section > summary'));
    assert.equal(d.querySelector('.proof-section').open, true);
  } finally { window.close(); }
});

test('unchanged polls keep the visible fragment of a prose cell as the reading anchor', async () => {
  const window = await renderSnapshot(outlineSnapshot());
  try {
    const d = window.document, scrolls = [];
    window.scrollBy = (...args) => scrolls.push(args);
    const geometry = function() {
      const top = this.matches('#doc .cellwrap[data-index="0"]') ? (Number(this.dataset.fragment) < 2 ? -500 : 100) : 0;
      return {top, bottom: top + 50, left: 0, right: 0, width: 0, height: 50};
    };
    window.HTMLElement.prototype.getBoundingClientRect = geometry;
    await window.glitnirPoll();
    assert.deepEqual(scrolls, [], 'poll must not jump to the first fragment sharing a source cell');
  } finally { window.close(); }
});

test('a withheld project check says where checking stopped', async () => {
  const snapshot = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells: [], preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}, check: {status: 'checked_snapshot', source_sha256: 'a'.repeat(64), environment_sha256: 'c'.repeat(64), message: 'Last checked snapshot: independently replayed.', withheld: {from_line: 7, message: 'unknown identifier'}, theorems: []}}};
  const window = await renderSnapshot(snapshot);
  try {
    const panel = window.document.getElementById('project-check');
    assert.match(panel.textContent, /Checking stopped at line 7: unknown identifier\. Claims from there on were not checked\./);
  } finally { window.close(); }
});

test('a withheld banner from an older version of the file says so', async () => {
  const cells = [{index: 0, kind: 'source', start: 1, end: 1, text: 'def x := 1\n'}];
  const base = {file: 'A.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells, project_claims: [], preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'loose'}}};
  const stale = await renderSnapshot({...base, project_withheld: {from_line: 3, message: 'type mismatch', stale: true}});
  try {
    assert.match(stale.document.getElementById('doc').textContent, /In the last check, checking stopped at line 3: type mismatch\. Claims from there on were not checked\./);
  } finally { stale.close(); }
  const current = await renderSnapshot({...base, project_withheld: {from_line: 3, message: 'type mismatch'}});
  try {
    const text = current.document.getElementById('doc').textContent;
    assert.match(text, /Checking stopped at line 3: type mismatch/);
    assert.doesNotMatch(text, /In the last check/);
  } finally { current.close(); }
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const svgReply = {status: 200, data: Buffer.from(SVG).toString('base64'), contentType: 'image/svg+xml'};
test('code labels remain formatted inside external links', async () => {
  const window = await renderSnapshot(illustrated('[`anthropics/formal-math`](https://github.com/anthropics/formal-math/tree/e1a4e6508154ea59f030480661590a9fe3018011/3sum-apsp)', []));
  try {
    assert.equal(window.document.querySelector('#doc a.external-link code')?.textContent, 'anthropics/formal-math');
  } finally { window.close(); }
});

test('title-only and empty prose create no empty rows or source controls', async () => {
  const snapshot = illustrated('# Pictured', []);
  snapshot.cells.push({index: 1, kind: 'prose', start: 10, end: 12, text: '/-! -/', markdown: '  \n'});
  const window = await renderSnapshot(snapshot);
  try {
    assert.equal(window.document.querySelectorAll('#doc .cellwrap').length, 0);
  } finally { window.close(); }
});

test('prose images open an inert full-width image dialog and return focus on close', async () => {
  const snapshot = illustrated('![Sketch](assets/a.svg)', [{path: 'assets/a.svg', status: 'ok', sha256: 'b'.repeat(64)}]);
  let poll;
  const window = await renderSnapshot(snapshot, {onAsset: () => svgReply, onPoll: fn => { poll = fn; }});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
    let opener = window.document.querySelector('#doc [data-act="image-expand"]');
    assert.ok(opener);
    opener.focus();
    await poll();
    opener = window.document.querySelector('#doc [data-act="image-expand"]');
    assert.equal(window.document.activeElement, opener);
    opener.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    const dialog = window.document.getElementById('image-dialog');
    assert.equal(dialog.open, true);
    assert.equal(dialog.querySelector('img').src, window.document.querySelector('#doc .figure img').src);
    assert.equal(dialog.querySelectorAll('svg,script').length, 0);
    dialog.querySelector('button').click();
    assert.equal(dialog.open, false);
    assert.equal(window.document.activeElement, opener);
  } finally { window.close(); }
});
function illustrated(markdown, assets) {
  return {file: 'Pictured.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets,
    cells: [{index: 0, kind: 'prose', start: 1, end: 9, text: '/-! -/', markdown}]};
}

test('prose images load through the host at their hash and failures are named', async () => {
  const ok = {path: 'assets/a.svg', status: 'ok', sha256: 'b'.repeat(64)};
  const moved = {path: 'assets/moved.png', status: 'ok', sha256: 'c'.repeat(64)};
  const snapshot = illustrated([
    '# Pictured', '![Sketch <b>](assets/a.svg)', '![Gone](assets/gone.png)', '![Moved](assets/moved.png)',
    '![Web](https://example.invalid/x.png)', '![Unlisted](assets/unlisted.png)', '![Bad](assets/../x.png)',
  ].join('\n\n'), [ok, {path: 'assets/gone.png', status: 'missing', message: 'assets/gone.png is missing'}, moved,
    {path: 'assets/../x.png', status: 'invalid', message: "'assets/../x.png' is not a file in the assets/ folder"}]);
  const messages = [];
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onAsset: path => path.includes('c'.repeat(64)) ? {status: 409, json: {error: 'assets/moved.png changed since the preview read it; reload'}} : svgReply});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    const doc = window.document.getElementById('doc');
    const images = [...doc.querySelectorAll('img')];
    assert.equal(images.length, 1);
    assert.equal(images[0].getAttribute('src'), `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`);
    assert.equal(images[0].alt, 'Sketch <b>');
    assert.equal(images[0].closest('figure').querySelector('figcaption').textContent, 'Sketch <b>');
    assert.equal(doc.querySelectorAll('figure b, script').length, 0);
    const asked = () => messages.filter(m => m.path?.startsWith('/asset')).map(m => m.path);
    assert.deepEqual(asked(), [`/asset?path=assets%2Fa.svg&sha256=${'b'.repeat(64)}`, `/asset?path=assets%2Fmoved.png&sha256=${'c'.repeat(64)}`]);
    assert.ok(asked().every(p => !/token|glitnir/i.test(p)), 'the capability never travels in the URL');
    const text = doc.textContent;
    assert.match(text, /assets\/gone\.png is missing/);
    assert.match(text, /assets\/moved\.png could not be shown: assets\/moved\.png changed since the preview read it/);
    assert.match(text, /External images are not loaded/);
    assert.match(text, /No image information for assets\/unlisted\.png/);
    assert.match(text, /is not a file in the assets\/ folder/);
    assert.doesNotMatch(text, /not shown in the preview yet/);
    // A loaded image is not asked for again; a changed one is asked at its new hash.
    window.glitnirPoll();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(asked().length, 2);
    moved.sha256 = 'd'.repeat(64);
    window.glitnirPoll();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(asked().at(-1), `/asset?path=assets%2Fmoved.png&sha256=${'d'.repeat(64)}`);
    assert.equal(window.document.querySelectorAll('#doc img').length, 2);
  } finally { window.close(); }
});

test('export embeds prose images as data URIs and keeps failures visible', async () => {
  const snapshot = illustrated('![Sketch](assets/a.svg)\n\n![Gone](assets/gone.png)',
    [{path: 'assets/a.svg', status: 'ok', sha256: 'b'.repeat(64)}, {path: 'assets/gone.png', status: 'missing', message: 'assets/gone.png is missing'}]);
  let answer;
  const pending = new Promise(resolve => { answer = resolve; });
  const window = await renderSnapshot(snapshot, {katex: true, onAsset: () => pending});
  try {
    assert.match(window.document.getElementById('doc').textContent, /Loading image/);
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    const exporting = window.document.getElementById('export-html').onclick();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(html, undefined, 'export waits for images to load');
    answer(svgReply);
    await exporting;
    const page = new JSDOM(html);
    try {
      const d = page.window.document;
      const [img] = d.querySelectorAll('img');
      assert.equal(d.querySelectorAll('img').length, 1);
      assert.match(img.getAttribute('src'), /^data:image\/svg\+xml;base64,/);
      assert.equal(img.getAttribute('data-asset'), null);
      assert.match(d.body.textContent, /assets\/gone\.png is missing/);
      assert.match(d.querySelector('meta[http-equiv="Content-Security-Policy"]').content, /img-src data:/);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('the bridge refuses non-image replies for images', async () => {
  const snapshot = illustrated('![Page](assets/a.svg)', [{path: 'assets/a.svg', status: 'ok', sha256: 'b'.repeat(64)}]);
  const window = await renderSnapshot(snapshot, {onAsset: () => ({status: 200, data: Buffer.from('<p>hi</p>').toString('base64'), contentType: 'text/html'})});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(window.document.querySelectorAll('#doc img').length, 0);
    assert.match(window.document.getElementById('doc').textContent, /assets\/a\.svg could not be shown/);
  } finally { window.close(); }
});

test('a page without the editor host fetches images with the API header', async () => {
  const snapshot = illustrated('![Plot](assets/p.png)', [{path: 'assets/p.png', status: 'ok', sha256: 'b'.repeat(64)}]);
  const calls = [];
  const window = await renderSnapshot(snapshot, {browser: async (url, options = {}, page) => {
    calls.push({url, headers: options.headers});
    if (url.startsWith('/asset?')) return {ok: true, status: 200, blob: async () => new page.Blob([Buffer.from('PNG')], {type: 'image/png'})};
    return {ok: true, json: async () => snapshot};
  }});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    const [call] = calls.filter(c => c.url.startsWith('/asset?'));
    assert.equal(call.url, `/asset?path=assets%2Fp.png&sha256=${'b'.repeat(64)}`);
    assert.ok(call.headers['X-Glitnir']);
    assert.equal(window.document.querySelector('#doc img').getAttribute('src'), `data:image/png;base64,${Buffer.from('PNG').toString('base64')}`);
  } finally { window.close(); }
});

test('export renders the snapshot whose images it waited for, even after a poll', async () => {
  const asset = {path: 'assets/a.svg', status: 'ok', sha256: 'b'.repeat(64)};
  const snapshot = illustrated('![Sketch](assets/a.svg)', [asset]);
  const answers = [];
  const window = await renderSnapshot(snapshot, {katex: true, onAsset: () => new Promise(resolve => answers.push(resolve))});
  try {
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    const exporting = window.document.getElementById('export-html').onclick();
    await new Promise(resolve => setTimeout(resolve, 20));
    asset.sha256 = 'c'.repeat(64);
    window.glitnirPoll();
    await new Promise(resolve => setTimeout(resolve, 20));
    answers.shift()(svgReply);
    await new Promise(resolve => setTimeout(resolve, 20));
    answers.shift()(svgReply);
    await exporting;
    assert.doesNotMatch(window.document.body.textContent, /Export failed/);
    const page = new JSDOM(html);
    try {
      assert.equal(page.window.document.querySelectorAll('img').length, 1);
      assert.doesNotMatch(page.window.document.body.textContent, /Loading image/);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

// A project notebook as the server sends it: source cells split at the
// saved claims, which carry the project records' fields only.
function projectNotebook({current = true} = {}) {
  const cells = [
    {index: 0, kind: 'source', start: 1, end: 1, text: 'import Mathlib\n'},
    {index: 1, kind: 'prose', start: 2, end: 6, text: '/-!\n# Demo notebook\n## Facts {fold}\nSummary of the facts.\n-/\n', markdown: '# Demo notebook\n\n## Facts {fold}\n\nSummary of the facts.'},
    {index: 2, kind: 'source', start: 7, end: 10, text: 'namespace Demo\n\n/-- The rate. -/\nnoncomputable def k : ℝ := 1 / 2\n'},
    {index: 3, kind: 'source', start: 11, end: 14, text: '/-- The rate is $k > 0$, so it is damped. -/\ntheorem k_pos : 0 < k := by\n  unfold k\n  norm_num\n', claim: 'Demo.k_pos'},
    {index: 4, kind: 'source', start: 15, end: 17, text: '/-- Unproved. -/\ntheorem floor (x : ℝ) : 0 ≤ x ^ 2 := by\n  sorry\n', claim: 'Demo.floor'},
    {index: 5, kind: 'source', start: 18, end: 18, text: 'end Demo\n'},
  ];
  return {file: 'Demo.lean', sha256: 'a'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], cells, views: [], evidence: [], decisions: [],
    project_claims: [
      {name: 'Demo.k_pos', start_line: 11, end_line: 14, status: 'checked', current: true, axioms: [{name: 'propext', module: 'Init.Core'}, {name: 'Classical.choice', module: 'Init.Prelude'}]},
      {name: 'Demo.floor', start_line: 15, end_line: 17, status: 'admitted', current, axioms: [{name: 'sorryAx', module: 'Init.Prelude'}]},
    ],
    project_non_claims: [], references: [], revisions: [], assets: [],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}, lean: {
      supported: true, declared: 'leanprover/lean4:v4.35.0', toolchain: 'leanprover/lean4:v4.35.0', message: null,
    }}};
}

const supportedWalkthroughFormalization = {
  supported: true,
  declared: 'leanprover/lean4:v4.35.0',
  toolchain: 'leanprover/lean4:v4.35.0',
  message: null,
};

test('project claim cards read like the reading view: prose docstring, statement, highlighted source', async () => {
  const window = await renderSnapshot(projectNotebook({current: false}), {katex: true});
  try {
    const doc = window.document.getElementById('doc');
    const [pos, floor] = doc.querySelectorAll('.project-claim');
    assert.equal(pos.querySelector('dfn').textContent, 'k_pos');
    assert.equal(pos.querySelector('.def-kind').textContent, 'Theorem');
    assert.equal(pos.querySelector('.def-namespace').textContent, 'Namespace Demo');
    assert.equal(pos.querySelector('.doc-line').textContent.replace(/\s+/g, ' ').includes('The rate is'), true);
    assert.equal(pos.querySelector('.doc-line .math').dataset.tex, 'k > 0', 'the docstring is prose with TeX');
    for (const card of [pos, floor]) {
      const shown = [...card.querySelectorAll('.claim > :not(.card-source)')].map(el => el.textContent).join('\n');
      assert.doesNotMatch(shown, /\/--|-\//, 'no docstring markers outside the exact-source fold');
    }
    assert.equal(pos.querySelector('.claim-statement .field-label').textContent, 'Statement');
    assert.equal(pos.querySelector('.claim-statement .formal-line').dataset.tex, '0\\;<\\;\\text{k}');
    assert.ok(pos.querySelector('.claim-statement .formal-line .katex'), 'the statement is typeset');
    const fold = pos.querySelector('details.def-lean');
    assert.ok(!fold.open);
    assert.equal(fold.querySelector('pre').textContent, '/-- The rate is $k > 0$, so it is damped. -/\ntheorem k_pos : 0 < k := by\n  unfold k\n  norm_num', 'the exact source');
    assert.deepEqual([...fold.querySelectorAll('pre .kw')].map(k => k.textContent), ['theorem', 'by'], 'highlighted, and never inside the comment');
    assert.equal(fold.querySelector('pre .cm').textContent, '/-- The rate is $k > 0$, so it is damped. -/');
    assert.deepEqual([...pos.querySelectorAll('.pill')].map(p => [p.textContent, p.dataset.tone]), [['Kernel checked', 'green']]);
    assert.match(pos.querySelector('.claim-axioms').textContent, /^Assumptions: propext, Classical\.choice$/);
    assert.ok(pos.querySelector('.source-controls a.source-link'), 'the line link stays');
    assert.ok(pos.querySelector('.source-edit'), 'the edit button stays in the editor');
    assert.deepEqual([...floor.querySelectorAll('.pill')].map(p => p.textContent), ['Contains sorry', 'Out of date']);
    assert.equal(floor.querySelector('.claim').dataset.tone, 'amber', 'an out-of-date result is not shown green');
    assert.match(floor.querySelector('.claim-notice').textContent, /placeholder/);
    assert.match(floor.querySelector('.note-line[data-tone="amber"]').textContent, /Out of date/);
    // Definitions read as before; scaffolding is quiet, exact and never hidden.
    assert.equal(doc.querySelector('.definition dfn').textContent, 'k');
    assert.deepEqual([...doc.querySelectorAll('.source-context pre')].map(pre => pre.textContent), ['import Mathlib', 'namespace Demo', 'end Demo']);
    assert.equal(doc.querySelector('.source-context .kw').textContent, 'import');
  } finally { window.close(); }
});

test('a project claim the line reader cannot read keeps its exact source in view', async () => {
  const snapshot = projectNotebook();
  snapshot.cells[3].text = '/-- Inline -/ theorem k_pos : 0 < k := by\n  unfold k\n  norm_num\n  -- spare\n';
  const window = await renderSnapshot(snapshot);
  try {
    const card = window.document.querySelector('.project-claim');
    assert.equal(card.querySelector('.doc-line'), null);
    assert.equal(card.querySelector('details.def-lean'), null);
    assert.equal(card.querySelector('.lean-code').textContent, snapshot.cells[3].text.slice(0, -1));
    assert.equal(card.querySelector('.pill').textContent, 'Kernel checked');
  } finally { window.close(); }
});

test('project directives become their cards at their lines; unserved ones keep their source and note', async () => {
  const text = 'def M := 1\n-- @evidence simulate M (h := 1/10)\n-- @decide band : entailment x : x > 0 |- x >= 0\n--   continued\ndef N := 2\n-- @evidence iterate M\ndef P := 3\n';
  const snapshot = evidenceSnapshot(text, [evidenceEntry({line: 2}), evidenceEntry({line: 6, verb: 'iterate', provider: null, error: 'No installed provider runs `@evidence iterate`.'})],
    {decisions: [decisionEntry({line: 3, end_line: 4, provider: 'demo', error: ''})], directive_providers: {evidence: ['simulate'], decide: ['entailment']}});
  const window = await renderSnapshot(snapshot);
  try {
    const wrap = window.document.querySelector('#doc .cellwrap');
    const order = [...wrap.children].filter(el => !el.matches('.cell-tools')).map(el => el.matches('.definition') ? `def ${el.querySelector('dfn').textContent}`
      : el.matches('.evidence') ? `evidence ${el.dataset.documentStart}` : el.matches('.decision') ? `decision ${el.dataset.documentStart}-${el.dataset.documentEnd}`
      : el.matches('.directive-unavailable') ? `unavailable ${el.dataset.documentStart}` : el.className);
    assert.deepEqual(order, ['def M', 'evidence 2', 'decision 3-4', 'def N', 'unavailable 6', 'def P']);
    assert.doesNotMatch(wrap.textContent, /-- @evidence simulate|-- @decide band/, 'a served directive is shown as its card');
    const unavailable = wrap.querySelector('.directive-unavailable');
    assert.equal(unavailable.querySelector('.source-context pre').textContent, '-- @evidence iterate M');
    assert.match(unavailable.querySelector('.note-line').textContent, /No installed provider runs `@evidence iterate`\./);
    assert.equal(window.document.querySelectorAll('#doc .note-line[data-document-start="6"]').length, 1, 'its note is not repeated after the cell');
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    window.katex = {render() {}};
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try {
      const body = page.window.document.querySelector('.doc-inner');
      assert.equal(body.querySelectorAll('.evidence').length, 1);
      assert.equal(body.querySelectorAll('.decision').length, 1);
      assert.match(body.textContent, /-- @evidence iterate M/);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('export renders project notebooks as the preview does', async () => {
  const window = await renderSnapshot(projectNotebook(), {katex: true});
  try {
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById('export-html').onclick();
    const page = new JSDOM(html);
    try {
      const body = page.window.document.querySelector('.doc-inner');
      const preview = window.document.getElementById('doc');
      assert.equal(body.querySelectorAll('.project-claim .claim').length, 2);
      assert.deepEqual([...body.querySelectorAll('.claim dfn')].map(d => d.textContent), ['k_pos', 'floor']);
      assert.equal(body.querySelector('.doc-line').textContent, preview.querySelector('.doc-line').textContent);
      assert.ok(body.querySelector('.doc-line .katex'), 'docstring TeX is typeset in the export');
      assert.deepEqual([...body.querySelectorAll('.source-context pre')].map(pre => pre.textContent), ['import Mathlib', 'namespace Demo', 'end Demo']);
      assert.ok(body.querySelector('details.def-lean pre .kw'), 'exact, highlighted source stays in its fold');
      assert.equal(body.querySelectorAll('button, [data-claim], .source-edit').length, 0);
      assert.match(body.textContent, /Assumptions: propext, Classical\.choice/);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('routine explainers live behind focusable help icons', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims.forEach(c => { c.uses = []; });
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    const hovered = d.querySelector('#claim-graph-shortcut .help-icon');
    const tooltipId = hovered.getAttribute('aria-describedby');
    hovered.dispatchEvent(new window.MouseEvent('mouseover', {bubbles: true}));
    assert.equal(d.getElementById(tooltipId).hidden, false);
    await window.glitnirPoll();
    assert.equal(d.getElementById(tooltipId).hidden, false, 'hovered help survives polling');
    d.body.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    for (const selector of ['#claim-graph-shortcut', '#insp .goal-section', '#insp .insp-check']) {
      const root = d.querySelector(selector), help = root.querySelector('.help-icon');
      assert.equal(help?.textContent, '?');
      const tip = d.getElementById(help.getAttribute('aria-describedby'));
      assert.equal(tip.getAttribute('role'), 'tooltip');
      assert.equal(tip.hidden, true);
      help.focus();
      assert.equal(tip.hidden, false);
      help.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
      assert.equal(tip.hidden, true);
      await window.glitnirPoll();
      const refreshed = [...d.querySelectorAll('.help-icon')].find(button => button.dataset.helpKey === help.dataset.helpKey);
      assert.equal(d.activeElement, refreshed, 'polling retains focus');
      assert.equal(d.getElementById(refreshed.getAttribute('aria-describedby')).hidden, true, 'polling keeps dismissed help closed');
    }
    assert.equal(d.querySelector('#insp .goal-caption'), null);
    assert.equal(d.querySelector('#insp .insp-check > .small'), null);
    const proof = d.querySelector('#insp .goal-section');
    assert.ok(d.querySelector('#insp .focus').compareDocumentPosition(proof) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(proof.nextElementSibling.querySelector('h5').textContent, 'Axioms used');
    assert.match(proof.nextElementSibling.textContent, /last check/);
    const actions = d.getElementById('insp').lastElementChild;
    assert.deepEqual([...actions.querySelectorAll('[data-act]')].map(button => button.dataset.act), ['check-through']);
    assert.equal(proof.querySelector(':scope > [data-act="goal"]').textContent, 'Show proof steps');
    assert.match(proof.querySelector('[role="tooltip"]').textContent, /See what Lean still needs to prove/);
    assert.equal(proof.querySelector('.goal-intro'), null);
    assert.match(proof.querySelector('[role="tooltip"]').textContent, /before and after each tactic/);
    assert.ok(d.querySelector('#insp [data-act="check-through"]'));
  } finally { window.close(); }
});

test('project claims drive the inspector, summary, contents, chips, keys, sections and gutter', async () => {
  const window = await renderSnapshot(projectNotebook({current: false}), {browser: true});
  try {
    const d = window.document;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    assert.equal(d.getElementById('insp-title').textContent, 'k_pos');
    assert.match(d.getElementById('insp-sub').textContent, /theorem · kernel checked/);
    assert.equal(d.querySelector('#insp-sub .pill').dataset.tone, 'green');
    assert.equal(d.querySelector('#insp .focus .pill'), null, 'status appears only in the header');
    assert.deepEqual([...d.querySelectorAll('#insp .axiom-module')].map(m => m.textContent), ['Init.Core', 'Init.Prelude']);
    assert.match(d.getElementById('insp').textContent, /The rate is/);
    assert.deepEqual([...d.querySelectorAll('#subline .stat')].map(s => s.textContent), ['1 kernel checked', '1 contains sorry', '1 out of date']);
    assert.deepEqual([...d.querySelectorAll('#outline .o-claim')].map(o => o.textContent), ['k_pos', 'floor']);
    assert.deepEqual([...d.querySelectorAll('#outline .o-claim + .dot')].map(o => o.dataset.tone), ['green', 'amber']);
    assert.deepEqual([...d.querySelectorAll('#chips-row button')].map(b => b.textContent.trim()), ['k_pos', 'floor']);
    assert.equal(d.querySelector('.rail svg.graph'), null, 'the graph belongs in Explore');
    assert.equal(d.getElementById('key-hints'), null, 'shortcuts live in Help rather than the contents sidebar');
    assert.deepEqual([...d.querySelectorAll('.proof-section .section-statuses .pill')].map(p => p.textContent), ['1 Kernel checked', '1 Contains sorry', '1 Out of date']);
    assert.equal(d.querySelector('[data-claim="Demo.k_pos"] .claim').dataset.selected, 'true');
    d.body.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'j', bubbles: true}));
    assert.equal(d.getElementById('insp-title').textContent, 'floor');
    assert.match(d.querySelector('#insp .axiom-warning').textContent, /depends on sorry/);
    assert.equal(d.querySelector('#insp-sub .pill').dataset.tone, 'amber');
    assert.match(d.querySelector('#insp-sub .pill').textContent, /out of date/);
    assert.equal(d.querySelector('[data-claim="Demo.floor"] .claim').dataset.selected, 'true');
    d.querySelector('[data-claim="Demo.k_pos"] .doc-line').click();
    assert.equal(d.getElementById('insp-title').textContent, 'k_pos', 'clicking a card selects it');
    d.querySelector('[data-mode="source"]').click();
    assert.equal(d.getElementById('source-L12').dataset.tone, 'green');
    assert.equal(d.getElementById('source-L12').dataset.claim, 'Demo.k_pos');
    assert.equal(d.getElementById('source-L16').dataset.tone, 'amber');
    assert.equal(d.getElementById('source-L18').dataset.tone, undefined);
  } finally { window.close(); }
  const host = await renderSnapshot(projectNotebook());
  try { assert.equal(host.document.getElementById('key-hints'), null); } finally { host.close(); }
});

test('the project banner is amber only when a result needs attention', async () => {
  let window = await renderSnapshot(projectNotebook());
  try {
    const banner = window.document.getElementById('banner');
    assert.equal(banner.hidden, true, 'an empty banner stays hidden');
    assert.ok(banner.classList.contains('quiet'));
    assert.doesNotMatch(banner.textContent, /Project:/);
    assert.match(window.document.getElementById('project-context').textContent, /Project: \/p/);
    assert.equal(window.document.getElementById('check-project').hidden, false);
  } finally { window.close(); }
  for (const change of [s => { s.project_claims[1].current = false; }, s => { s.project_withheld = {from_line: 18, message: 'x'}; },
    s => { s.preview.check = {status: 'unavailable', message: 'no lake'}; }]) {
    const snapshot = projectNotebook();
    change(snapshot);
    window = await renderSnapshot(snapshot);
    try {
      const banner = window.document.getElementById('banner');
      assert.equal(banner.hidden, false);
      assert.ok(!banner.classList.contains('quiet'));
      assert.match(banner.textContent, /out of date|stopped|could not run/);
    } finally { window.close(); }
  }
});

test('the empty project inspector does not claim the notebook has no theorems', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims = [];
  for (const cell of snapshot.cells) delete cell.claim;
  const window = await renderSnapshot(snapshot);
  try {
    assert.equal(window.document.getElementById('insp-title').textContent, 'No saved results');
    assert.match(window.document.getElementById('insp').textContent, /Check the saved file/);
    assert.equal(window.document.querySelectorAll('#doc .project-claim').length, 0);
    assert.ok(window.document.querySelectorAll('#doc .definition').length >= 2, 'unchecked theorems still read as cards');
  } finally { window.close(); }
});

// One recorded observation of the whole saved file, as /api/proof/trace serves it.
function goalTrace(sha256, fields = {}) {
  const node = (id, line, text, before, after, parent = null) => ({id, parent, text, start: id * 10, end: id * 10 + 5, declaration: 'Demo.k_pos', kind: 'tactic',
    range: {start: {line, character: 2}, end: {line, character: 2 + text.length}}, before, after});
  return {id: 'observation', status: 'ready', source_sha256: sha256, message: 'Recorded goals; the claim check status is unchanged.',
    environment: {kind: 'frozen_snapshot', toolchain: 'leanprover/lean4:v4.35.0', environment_sha256: 'a'.repeat(64)}, freshness: {status: 'matched'}, errors: [], warnings: ['unused variable'],
    nodes: [
      node(0, 13, 'unfold k', ['⊢ 0 < k'], ['⊢ 0 < 1 / 2']),
      node(1, 14, 'norm_num', ['⊢ 0 < 1 / 2'], []),
      node(2, 14, 'positivity', ['⊢ 0 < 1 / 2'], [], 1),
    ], ...fields};
}

test('proof navigation names rewrite-list endings and retains their recorded goals', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256, {freshness: {status: 'matched'}});
  trace.nodes = [
    {...trace.nodes[0], text: 'rw [first]', kind: 'Lean.Parser.Tactic.rwSeq'},
    {...trace.nodes[1], text: ']', kind: '«]»', parent: 0, after: ['⊢ first goal']},
    {...trace.nodes[2], text: 'rw [second]', kind: 'Lean.Parser.Tactic.rwSeq', parent: null},
    {...trace.nodes[2], id: 3, text: ']', kind: '«]»', parent: 2, after: ['⊢ second goal']},
  ];
  const window = await renderSnapshot(snapshot, {onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const steps = () => d.querySelector('#insp [data-act="goal-picker"]');
    assert.deepEqual([...steps().options].map(option => option.textContent), [
      'Starting goals', 'Step 1 of 4 · rw', 'Step 2 of 4 · End of rewrite list',
      'Step 3 of 4 · rw', 'Step 4 of 4 · End of rewrite list',
    ]);
    for (const [step, goal] of [[2, 'first goal'], [4, 'second goal']]) {
      steps().value = String(step);
      steps().dispatchEvent(new window.Event('change', {bubbles: true}));
      assert.match(d.getElementById('goal-result').textContent, new RegExp(goal));
      assert.equal(d.querySelector('.goal-full-tactic').textContent, ']');
    }
  } finally { window.close(); }
});

test('a silently changed proof environment hides recorded goals but keeps authored prose', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const trace = goalTrace(snapshot.sha256, {freshness: {status: 'stale', message: 'Project inputs changed.'}});
  const window = await renderSnapshot(snapshot, {onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#insp .goal-section').textContent, /goals are stale.*Project inputs changed/);
    assert.equal(d.querySelector('#insp .goal-results'), null);
    assert.equal(d.querySelector('#doc .explanation-prose') !== null, true);
    assert.equal(d.querySelector('#doc .explanation-goals'), null);
  } finally { window.close(); }
});

test('a saved observation with changed source stays stale until explicit Refresh', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const messages = [];
  const trace = goalTrace('f'.repeat(64), {saved: true, freshness: {status: 'stale', message: 'The saved source changed.'}});
  const window = await renderSnapshot(snapshot, {onMessage: message => messages.push(message), onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#insp .goal-section').textContent, /saved source changed/);
    assert.equal(d.querySelector('#insp .goal-results'), null);
    assert.match(d.querySelector('#doc .explanation-state').textContent, /Recorded Lean context is stale/);
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 0);
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 1);
  } finally { window.close(); }
});

test('a matched observation labels a later source edit as stale', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const trace = goalTrace(snapshot.sha256);
  const window = await renderSnapshot(snapshot, {onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    snapshot.sha256 = 'b'.repeat(64);
    await window.glitnirPoll();
    assert.match(d.querySelector('#doc .explanation-state').textContent, /Recorded Lean context is stale/);
    assert.doesNotMatch(d.querySelector('#doc .explanation-state').textContent, /dependencies changed/);
  } finally { window.close(); }
});

test('a repeated explanation keeps authored prose without selecting one branch goal', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const trace = goalTrace(snapshot.sha256);
  const first = {...trace.nodes[0], kind: 'Glitnir.explain'};
  trace.nodes = [first, {...first, id: 1, before: ['⊢ another branch']}];
  const group = {authored_id: 'step', markdown: 'The saved explanation.', declaration: first.declaration,
    start: first.start, end: first.end, range: first.range};
  trace.explanations = [{...group, parent: 0}, {...group, parent: 1}];
  const messages = [];
  const window = await renderSnapshot(snapshot, {onMessage: message => messages.push(message), onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#doc .explanation-prose').textContent, /saved explanation/);
    assert.match(d.querySelector('#doc .explanation-state').textContent, /more than once/);
    assert.equal(d.querySelector('#doc .explanation-goals'), null);
    assert.equal(d.querySelector('#insp .goal-navigation select').options.length, 3);
    assert.deepEqual(
      [...d.querySelector('#insp .goal-navigation select').options].slice(1).map(option => option.textContent),
      ['Step 1 of 2 · explain step', 'Step 2 of 2 · explain step'],
    );
    assert.equal(d.querySelector('#doc [data-act="goal"]').dataset.refresh, undefined);
    d.querySelector('#doc [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.querySelector('#insp .goal-navigation select').options.length, 3);
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 0);
  } finally { window.close(); }
});

test('an unavailable observation leaves authored explanation readable', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const trace = {status: 'unavailable', source_sha256: snapshot.sha256, nodes: [], message: 'Recorder unavailable'};
  const window = await renderSnapshot(snapshot, {onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#doc .explanation-prose').textContent, /saved explanation/);
    assert.match(d.querySelector('#doc .explanation-state').textContent, /Lean context unavailable/);
    assert.equal(d.querySelector('#doc .explanation-goals'), null);
  } finally { window.close(); }
});

test('a partial saved observation with changed source stays stale and incomplete', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const messages = [];
  const trace = goalTrace('f'.repeat(64), {status: 'partial', saved: true, errors: ['unfinished'], freshness: {status: 'stale', message: 'The saved source changed.'}});
  const window = await renderSnapshot(snapshot, {onMessage: message => messages.push(message), onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#doc .explanation-state').textContent, /stale and incomplete/);
    assert.equal(d.querySelector('#doc [data-act="goal"]').dataset.refresh, undefined);
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 0);
  } finally { window.close(); }
});

test('saving an observation remains visible and cannot be cancelled from the preview', async () => {
  const snapshot = projectNotebook();
  const trace = {id: 'observation', status: 'saving', source_sha256: snapshot.sha256, nodes: [], message: 'Saving proof observation'};
  const messages = [];
  const window = await renderSnapshot(snapshot, {onMessage: message => messages.push(message), onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#run-activity .proof-progress-title').textContent, /Saving proof observation/);
    assert.equal(d.querySelector('#insp .goal-progress').textContent, 'Saving…');
    assert.equal(d.querySelector('#run-activity [data-act="goal-cancel"]').disabled, true);
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 0);
  } finally { window.close(); }
});

test('a proof observation write failure is visible without hiding its goals', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256, {save_error: 'read-only directory'});
  const window = await renderSnapshot(snapshot, {onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#insp .goal-section').textContent, /could not be saved.*read-only directory/);
    assert.notEqual(d.querySelector('#insp .goal-results'), null);
  } finally { window.close(); }
});

test('unverified proof inputs label goals as historical and disable tactic edits', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const trace = goalTrace(snapshot.sha256, {freshness: {status: 'unverified', message: 'Loose-file dependencies were not captured.'}});
  const messages = [];
  const window = await renderSnapshot(snapshot, {onMessage: message => messages.push(message), onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#insp .goal-section').textContent, /historical goals.*Loose-file dependencies/);
    assert.notEqual(d.querySelector('#insp .goal-results'), null);
    assert.equal(d.querySelector('#insp [data-act="goal-edit"]'), null);
    assert.match(d.querySelector('#doc .explanation-state').textContent, /Historical Lean context available in Proof steps/);
    assert.equal(d.querySelector('#doc .explanation-goals'), null);
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 0, 'Show does not record again');
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 1, 'Refresh is explicit');
  } finally { window.close(); }
});

test('Show proof steps replaces an obsolete recorder only for the same saved source', async () => {
  for (const same of [true, false]) {
    const snapshot = projectNotebook();
    const old = goalTrace(same ? snapshot.sha256 : 'f'.repeat(64), {saved: true, nodes: [],
      freshness: {status: 'stale', reason: 'recorder_changed', message: 'The proof recorder changed.'}});
    let starts = 0;
    const window = await renderSnapshot(snapshot, {onProof: message => {
      if (message.path !== '/api/proof/start') return old;
      starts++;
      return goalTrace(snapshot.sha256, {id: 'replacement'});
    }});
    try {
      const d = window.document;
      assert.equal(starts, 0);
      d.querySelector('#insp [data-act="goal"]').click();
      await new Promise(resolve => setTimeout(resolve, 40));
      assert.equal(starts, same ? 1 : 0);
      assert.equal(Boolean(d.querySelector('#insp .goal-results')), same);
    } finally { window.close(); }
  }
});

test('proof input comparison polls without starting another observation', async () => {
  const snapshot = projectNotebook();
  const messages = [];
  let trace = goalTrace(snapshot.sha256, {freshness: {status: 'checking', message: 'Comparing captured inputs.'}});
  const window = await renderSnapshot(snapshot, {onMessage: message => messages.push(message), onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(d.querySelector('#run-activity .proof-progress-title').textContent, /Comparing proof inputs/);
    assert.equal(d.querySelector('#insp .goal-results'), null);
    trace = goalTrace(snapshot.sha256);
    await new Promise(resolve => setTimeout(resolve, 820));
    assert.notEqual(d.querySelector('#insp .goal-results'), null);
    assert.equal(messages.filter(message => message.path === '/api/proof/start').length, 0);
  } finally { window.close(); }
});

test('stopping while the initial trace read is pending never displays its result', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const requests = [];
  let releaseRead;
  const window = await renderSnapshot(snapshot, {browser: (url, options) => {
    requests.push([url, options?.method || 'GET']);
    if (url === '/api/proof/trace') return new Promise(resolve => { releaseRead = trace => resolve({ok: true, json: async () => trace}); });
    return {ok: true, json: async () => snapshot};
  }});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(d.querySelector('#insp .goal-progress').textContent, 'Loading…');
    d.querySelector('#run-activity [data-act="goal-cancel"]').click();
    releaseRead(goalTrace(snapshot.sha256));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.querySelector('#insp .goal-results'), null);
    assert.match(d.querySelector('#insp .goal-section').textContent, /Stopped following/);
    assert.match(d.querySelector('#doc .explanation-state').textContent, /Stopped following proof steps/);
    assert.equal(requests.filter(([url]) => url === '/api/proof/start').length, 0);
  } finally { if (releaseRead) releaseRead({status: 'idle', nodes: []}); window.close(); }
});

test('stopping comparison before a saved observation has any validated goals shows no historical goals', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const trace = goalTrace(snapshot.sha256, {saved: true, nodes: [], explanations: [], freshness: {status: 'checking', message: 'Comparing captured inputs.'}});
  const window = await renderSnapshot(snapshot, {onProof: () => trace});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    d.querySelector('#run-activity [data-act="goal-cancel"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.querySelector('#insp .goal-results'), null);
    assert.match(d.querySelector('#insp .goal-section').textContent, /Stopped following proof steps/);
    assert.doesNotMatch(d.querySelector('#insp .goal-section').textContent, /historical goals/);
    assert.doesNotMatch(d.querySelector('#doc .explanation-state').textContent, /Historical Lean context available/);
  } finally { window.close(); }
});

test('a matched observation first seen after dependency changes is compared again without recording', async () => {
  const snapshot = projectNotebook();
  snapshot.explanations = [{authored_id: 'step', markdown: 'The saved explanation.', line: 13, cell: 3}];
  const trace = goalTrace(snapshot.sha256);
  let reads = 0, starts = 0;
  const window = await renderSnapshot(snapshot, {onProof: message => {
    if (message.path === '/api/proof/start') starts++;
    if (message.path === '/api/proof/trace' && ++reads === 2) return {...trace, nodes: [], freshness: {status: 'checking', message: 'Comparing inputs.'}};
    return trace;
  }});
  try {
    const d = window.document;
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'environmentChanged'}}));
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.querySelector('#insp .goal-results'), null);
    assert.match(d.querySelector('#run-activity .proof-progress-title').textContent, /Comparing proof inputs/);
    await new Promise(resolve => setTimeout(resolve, 820));
    assert.notEqual(d.querySelector('#insp .goal-results'), null);
    assert.equal(reads, 3);
    assert.equal(starts, 0);
  } finally { window.close(); }
});

test('a comparison already checking at a dependency change is rechecked before reuse', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  let reads = 0, starts = 0;
  const window = await renderSnapshot(snapshot, {onProof: message => {
    if (message.path === '/api/proof/start') starts++;
    if (message.path === '/api/proof/trace' && [1, 3].includes(++reads)) return {...trace, nodes: [], freshness: {status: 'checking', message: 'Comparing inputs.'}};
    return trace;
  }});
  try {
    const d = window.document;
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'environmentChanged'}}));
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.querySelector('#insp .goal-results'), null);
    await new Promise(resolve => setTimeout(resolve, 820));
    assert.equal(d.querySelector('#insp .goal-results'), null);
    await new Promise(resolve => setTimeout(resolve, 820));
    assert.notEqual(d.querySelector('#insp .goal-results'), null);
    assert.equal(reads, 4);
    assert.equal(starts, 0);
  } finally { window.close(); }
});

test('the inspector shows a claim’s proof goals at each tactic step as a historical observation', async () => {
  const snapshot = projectNotebook();
  const messages = [];
  let trace = {status: 'idle', nodes: []};
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onProof: message => {
    if (message.path === '/api/proof/start') trace = {id: 'observation', status: 'running', source_sha256: snapshot.sha256, message: 'Recording saved tactic goals', nodes: []};
    return trace;
  }});
  const d = window.document, insp = d.getElementById('insp');
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    const button = insp.querySelector('.goal-section > [data-act="goal"]');
    assert.equal(button.textContent, 'Show proof steps');
    assert.match(insp.querySelector('.goal-section').textContent, /Run Check to update the proof status/);
    assert.equal(messages.filter(m => m.path?.startsWith('/api/proof/')).length, 0, 'nothing runs until asked');
    button.focus();
    button.click(); await settle(20);
    assert.deepEqual(messages.filter(m => m.path?.startsWith('/api/proof/')).map(m => [m.method, m.path]), [['GET', '/api/proof/trace'], ['POST', '/api/proof/start']]);
    assert.deepEqual(JSON.parse(messages.find(m => m.path === '/api/proof/start').body), {sha256: snapshot.sha256});
    assert.match(d.querySelector('#run-activity .goal-state').textContent, /Recording saved tactic goals/);
    assert.equal(d.activeElement.dataset.act, 'goal-cancel', 'focus follows the cancel action into the header');
    insp.querySelector('[data-act="goal"]')?.click();
    trace = goalTrace(snapshot.sha256);
    await settle(820);
    const picker = () => insp.querySelector('[data-act="goal-picker"]');
    assert.deepEqual([...picker().options].map(option => option.textContent),
      ['Starting goals', 'Step 1 of 3 · unfold', 'Step 2 of 3 · norm_num', 'Step 3 of 3 · positivity']);
    assert.equal(insp.querySelector('.goal-initial pre.goal').textContent, '⊢ 0 < k');
    assert.equal(insp.querySelector('[data-act="goal-prev"]').disabled, true);
    insp.querySelector('.goal-results').scrollTop = 120;
    insp.querySelector('[data-act="goal-next"]').click();
    assert.equal(insp.querySelector('.goal-results').scrollTop, 0, 'a different step starts at the top');
    assert.equal(insp.querySelector('.goal-result-title').textContent, 'Goals after step 1');
    assert.equal(insp.querySelector('pre.goal-block').textContent, '⊢ 0 < 1 / 2');
    assert.equal(insp.querySelector('.goal-full-tactic code').textContent, 'unfold k');
    picker().value = '2';
    picker().dispatchEvent(new window.Event('change', {bubbles: true}));
    assert.equal(insp.querySelector('.goal-result-title').textContent, 'Goals after step 2');
    assert.equal(insp.querySelector('.goal-complete').dataset.tone, 'green');
    assert.equal(insp.querySelector('.goal-full-tactic code').textContent, 'norm_num');
    assert.match(insp.querySelector('.goal-messages').textContent, /unused variable/);
    assert.match(insp.querySelector('#help-proof-goals').textContent, /Recorded from a captured snapshot with Lean 4\.35\.0/);
    assert.equal(insp.querySelector('.goal-results details'), null, 'proof details are visible without opening folds');
    const refresh = insp.querySelector('.goal-heading [data-act="goal"]');
    assert.equal(refresh.textContent, 'Refresh');
    assert.equal(refresh.getAttribute('aria-label'), 'Refresh proof steps');
    assert.equal(d.querySelector('#insp-sub .pill').textContent, 'kernel checked', 'the status is the saved record’s');
    assert.equal(messages.filter(m => m.path === '/api/proof/start').length, 1, 'one observation at a time');
    // The same observation serves the next claim: here a term proof records no steps.
    d.querySelector('.app').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'j', bubbles: true}));
    assert.equal(d.getElementById('insp-title').textContent, 'floor');
    assert.equal(insp.querySelectorAll('.goal-navigation').length, 0);
    assert.match(insp.querySelector('.goal-section').textContent, /No tactic steps were recorded for this claim\. It may be a term proof/);
    assert.equal(messages.filter(m => m.path === '/api/proof/start').length, 1);
    // A saved edit or a dependency change makes the goals stale.
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'environmentChanged'}}));
    assert.match(insp.querySelector('.goal-section').textContent, /dependencies changed since these goals were recorded/);
    assert.equal(insp.querySelectorAll('.goal-navigation').length, 0);
    snapshot.sha256 = 'b'.repeat(64);
    await window.glitnirPoll();
    assert.match(insp.querySelector('.goal-section').textContent, /saved source changed since these goals were recorded/);
  } finally { window.close(); }
});

test('refreshing Inspector goals keeps the previous step visible until new goals arrive', async () => {
  const snapshot = projectNotebook();
  let trace = goalTrace(snapshot.sha256);
  const requests = [];
  const window = await renderSnapshot(snapshot, {onProof: message => {
    requests.push(message.path);
    if (message.path === '/api/proof/start') trace = goalTrace(snapshot.sha256, {id: 'refresh', status: 'running', nodes: []});
    if (message.path === '/api/proof/cancel') trace = {...trace, status: 'cancelled'};
    return trace;
  }});
  const insp = window.document.getElementById('insp');
  const click = act => (act === 'goal-cancel' ? window.document.getElementById('run-activity') : insp).querySelector(`[data-act="${act}"]`).click();
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  const heading = () => insp.querySelector('.goal-result-title')?.textContent;
  try {
    click('goal'); await settle(20);
    click('goal-next');
    click('goal'); await settle(20);
    assert.match(insp.querySelector('.goal-previous-recording').textContent, /Previous recording/);
    assert.equal(heading(), 'Goals after step 1');
    const picker = insp.querySelector('[data-act="goal-picker"]');
    await window.glitnirPoll();
    assert.equal(insp.querySelector('[data-act="goal-picker"]'), picker);
    click('goal-cancel');
    assert.equal(insp.querySelector('.goal-progress').textContent, 'Cancelling…');
    await settle(820);
    assert.equal(heading(), 'Goals after step 1');
    assert.equal(insp.querySelector('.goal-progress'), null);
    assert.match(insp.querySelector('.goal-note').textContent, /cancelled/);
    assert.equal(requests.filter(path => path === '/api/proof/start').length, 1);
    assert.equal(insp.querySelector('[data-act="goal-edit"]'), null, 'the server no longer has the previous recording for exact editing');
    click('goal'); await settle(20);
    assert.equal(insp.querySelector('.goal-results'), null, 'a cancelled record is not reused without a fresh input comparison');
    trace = goalTrace(snapshot.sha256, {id: 'refresh'});
    await settle(820);
    assert.equal(insp.querySelector('.goal-previous-recording'), null);
    assert.equal(heading(), 'Starting goals');
  } finally { window.close(); }
});

test('proof goals say when they are cancelled or failed, join a running observation, and keep unsaved files off the wire', async () => {
  const snapshot = projectNotebook();
  const messages = [];
  let trace = {status: 'idle', nodes: []}, starts = 0, start = () => ({id: String(++starts), status: 'running', source_sha256: snapshot.sha256, message: 'Preparing proof steps', nodes: []});
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onProof: message => {
    if (message.path === '/api/proof/start') trace = start();
    if (message.path === '/api/proof/cancel') trace = {...trace, status: 'cancelled', message: 'Proof observation cancelled.'};
    return trace;
  }});
  const d = window.document, insp = d.getElementById('insp'), $ = id => d.getElementById(id);
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  const section = () => insp.querySelector('.goal-section').textContent;
  try {
    insp.querySelector('[data-act="goal"]').click(); await settle(20);
    window.document.querySelector('#run-activity [data-act="goal-cancel"]').click(); await settle(820);
    assert.ok(messages.some(m => m.path === '/api/proof/cancel'));
    assert.match(section(), /cancelled\. No goals were recorded in this run/);
    assert.equal(insp.querySelector('[data-act="goal"]').textContent, 'Show proof steps');
    // A failed observation says why.
    start = () => ({id: String(++starts), status: 'unavailable', source_sha256: snapshot.sha256, message: 'This project uses Lean 4.31.0. Glitnir checks Lean 4.35.0, so checking, proof steps, views, evidence and decisions are off; reading works as usual.', nodes: []});
    insp.querySelector('[data-act="goal"]').click(); await settle(20);
    assert.match(section(), /No proof goals: This project uses Lean 4\.31\.0\./);
    // Proof steps' running observation of this saved file is joined, not restarted.
    trace = {id: 'steps', status: 'running', source_sha256: snapshot.sha256, message: 'Resolving project environment', nodes: []};
    const before = starts;
    insp.querySelector('[data-act="goal"]').click(); await settle(20);
    assert.equal(starts, before);
    assert.match(d.getElementById('run-activity').textContent, /Resolving project environment/);
    trace = goalTrace(snapshot.sha256, {id: 'steps'});
    await settle(820);
    assert.equal(insp.querySelector('[data-act="goal-picker"]').options.length, 4);
    // Unsaved Lean files hold the start back in the bridge.
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    trace = {status: 'idle', nodes: []};
    const sent = messages.filter(m => m.path === '/api/proof/start').length;
    insp.querySelector('[data-act="goal"]').click(); await settle(20);
    assert.equal(messages.filter(m => m.path === '/api/proof/start').length, sent);
    assert.equal(insp.querySelector('[data-act="goal"]').disabled, true, 'unsaved files disable inline inspection');
    assert.equal($('insp-sub').querySelector('.pill').textContent, 'kernel checked');
  } finally { window.close(); }
});

// A project notebook linking to a sibling, and the sibling linking back.
function linkedNotebooks() {
  const main = projectNotebook();
  main.cells[1] = {...main.cells[1], markdown: '# Demo notebook\n\nSee [the three states](ThreeState.lean) and [a gone one](Gone.lean).\n\n## Facts {fold}\n\nSummary of the facts.'};
  main.references = ['Demo', 'Gone', 'ThreeState'].map(module => ({module, file: `${module}.lean`}));
  const text = '/-!\n# Three states\nBack to [the demo](Demo.lean).\n-/\ntheorem settled : True := by\n  trivial\n-- @view circuit settled\n';
  const linked = {file: 'ThreeState.lean', sha256: 'c'.repeat(64), checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [],
    cells: [
      {id: 'cell-0', index: 0, kind: 'prose', start: 1, end: 4, text: '/-!\n# Three states\nBack to [the demo](Demo.lean).\n-/\n', markdown: '# Three states\nBack to [the demo](Demo.lean).'},
      {id: 'cell-1', index: 1, kind: 'source', start: 5, end: 6, text: 'theorem settled : True := by\n  trivial\n', claim: 'settled'},
      {id: 'cell-2', index: 2, kind: 'source', start: 7, end: 7, text: '-- @view circuit settled\n'},
    ],
    views: [{cell: 2, line: 7, kind: 'circuit', name: 'settled', error: ''}], evidence: [], decisions: [],
    project_claims: [{name: 'settled', start_line: 5, end_line: 6, status: 'checked', current: true, axioms: []}], project_non_claims: [],
    references: main.references,
    preview: {mode: 'project', notice: 'Saved-source preview.', check: null, project: {kind: 'lake', root: '/p', toolchain: 't'}, linked: {path: 'ThreeState.lean', file: 'ThreeState.lean'}}};
  void text;
  return {main, linked};
}

// A notebook whose claims use each other and a claim of a sibling notebook.
function notebooksWithUses() {
  const {main, linked} = linkedNotebooks();
  main.project_claims[0].uses = [];
  main.project_claims[1].uses = [
    {module: 'Demo', name: 'Demo.k_pos', in_notebook: true},
    {module: 'ThreeState', name: 'settled', in_notebook: false, path: 'ThreeState.lean'},
    {module: 'ThreeState', name: 'missing', in_notebook: false, path: 'ThreeState.lean'},
    {module: 'Gone', name: 'Gone.lemma', in_notebook: false},
    {module: 'Demo', name: 'Demo.not_a_result', in_notebook: true},
  ];
  linked.cells = [
    ...linked.cells.slice(0, 1),
    {id: 'cell-1', index: 1, kind: 'source', start: 5, end: 5, text: 'theorem first : True := trivial\n', claim: 'first'},
    {id: 'cell-2', index: 2, kind: 'source', start: 6, end: 7, text: 'theorem settled : True := by\n  trivial\n', claim: 'settled'},
  ];
  linked.views = [];
  linked.project_claims = [
    {name: 'first', start_line: 5, end_line: 5, status: 'checked', current: true, axioms: [], uses: []},
    {name: 'settled', start_line: 6, end_line: 7, status: 'checked', current: true, axioms: [], uses: [{module: 'ThreeState', name: 'first', in_notebook: true}]},
  ];
  return {main, linked};
}

test('claim cards and the inspector show the claims each claim uses', async () => {
  const {main, linked} = notebooksWithUses();
  const messages = [];
  const window = await renderSnapshot(main, {katex: true, onMessage: m => messages.push(m), onLinked: path => (path === '/api/linked?path=ThreeState.lean' ? {json: linked} : undefined)});
  const d = window.document, $ = id => d.getElementById(id);
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  try {
    const floor = d.querySelector('[data-claim="Demo.floor"]');
    const chips = [...floor.querySelectorAll('.uses > *')];
    assert.deepEqual(chips.map(c => [c.tagName, c.textContent.trim()]), [
      ['BUTTON', 'k_pos'], ['A', 'ThreeState:settled'], ['A', 'ThreeState:missing'], ['SPAN', 'Gone:lemma'], ['SPAN', 'not_a_result'],
    ]);
    assert.equal(chips[0].dataset.act, 'goto');
    assert.equal(chips[0].querySelector('.dot').dataset.tone, 'green', 'a claim of this notebook shows its status');
    assert.equal(chips[1].dataset.act, 'open-notebook');
    assert.equal(chips[1].dataset.link, 'ThreeState.lean');
    assert.equal(chips[1].dataset.claim, 'settled');
    assert.match(chips[3].title, /cannot be read here/);
    assert.equal(d.querySelector('[data-claim="Demo.k_pos"] .uses'), null, 'a claim using nothing shows no chips');
    // The inspector lists the same uses.
    assert.match($('insp').textContent, /uses\s*—/, 'k_pos uses nothing');
    floor.querySelector('.doc-line').click();
    assert.equal($('insp-title').textContent, 'floor');
    assert.deepEqual([...d.querySelectorAll('#insp .insp-uses .uses > *')].map(c => c.textContent.trim()), ['k_pos', 'ThreeState:settled', 'ThreeState:missing', 'Gone:lemma', 'not_a_result']);
    d.querySelector('#insp .insp-uses button[data-act="goto"]').click();
    assert.equal($('insp-title').textContent, 'k_pos', 'a chip of this notebook selects its claim');
    // Another notebook's chip opens it in this panel at that claim.
    d.querySelector('[data-claim="Demo.floor"] .uses a[data-claim="settled"]').click(); await settle(30);
    assert.equal(messages.filter(m => m.type === 'reference').length, 0, 'no separate preview');
    assert.deepEqual(messages.filter(m => m.path?.startsWith('/api/linked')).map(m => m.path), ['/api/linked?path=ThreeState.lean']);
    assert.ok(d.body.classList.contains('glitnir-linked-view'));
    assert.equal($('insp-title').textContent, 'settled', 'the used claim is selected, not the first');
    assert.equal(d.querySelector('[data-claim="settled"] .claim').dataset.selected, 'true');
    d.querySelector('[data-act="notebook-back"]').click(); await settle(30);
    // A claim the other notebook has no saved result for: it opens, and says so.
    d.querySelector('[data-claim="Demo.floor"] .uses a[data-claim="missing"]').click(); await settle(30);
    assert.equal($('insp-title').textContent, 'first');
    assert.match($('load-error').textContent, /missing has no saved result in ThreeState\.lean/);
    d.querySelector('[data-act="notebook-back"]').click(); await settle(30);
    // Export keeps the uses as text and anchors, never as links out.
    $('export-html').click(); await settle(80);
    const exported = messages.find(m => m.type === 'export');
    assert.ok(exported);
    const page = new JSDOM(exported.body).window.document;
    const kept = [...page.querySelectorAll('[aria-label="Theorem floor"] .uses > *')];
    assert.deepEqual(kept.map(c => [c.tagName, c.textContent.trim()]), [['A', 'k_pos'], ['SPAN', 'ThreeState:settled'], ['SPAN', 'ThreeState:missing'], ['SPAN', 'Gone:lemma'], ['SPAN', 'not_a_result']]);
    assert.equal(kept[0].getAttribute('href'), '#cell-Demo.k_pos');
  } finally { window.close(); }
});

test('the Graph view layers recorded direct uses, includes linked claims, and navigates from nodes', async () => {
  const {main, linked} = notebooksWithUses();
  main.project_claims[1].current = false;
  main.project_claims[1].uses_truncated = true;
  const messages = [];
  const window = await renderSnapshot(main, {katex: true, onMessage: m => messages.push(m), onLinked: path => (path === '/api/linked?path=ThreeState.lean' ? {json: linked} : undefined)});
  const d = window.document, $ = id => d.getElementById(id);
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  const click = element => element.dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  try {
    const graphButton = d.querySelector('[data-mode="graph"]');
    assert.equal(graphButton.textContent, 'Explore');
    graphButton.click();
    assert.equal($('graph-view').hidden, false);
    assert.equal($('doc').hidden, true);
    assert.match($('graph-view').textContent, /Claim graph/);
    assert.match($('graph-view').textContent, /Arrows point from a supporting statement/);

    const nodes = [...d.querySelectorAll('#graph-view .proof-node')];
    assert.deepEqual(nodes.map(node => node.dataset.graphName), [
      'Demo.k_pos', 'Demo.floor', 'ThreeState:settled', 'ThreeState:missing', 'Gone:lemma',
    ]);
    assert.equal(d.querySelector('[data-graph-name="Demo.floor"]').dataset.tone, 'amber', 'stale claims use the stale tone');
    assert.equal(d.querySelector('[data-graph-name="ThreeState:settled"]').dataset.kind, 'imported');
    assert.equal(d.querySelector('[data-graph-name="ThreeState:settled"]').dataset.tone, 'muted', 'an imported result is unknown until its notebook is opened');
    assert.match(d.querySelector('[data-graph-name="Gone:lemma"]').getAttribute('aria-label'), /Show details$/);
    assert.equal(d.querySelector('#graph-view .proof-map').getAttribute('role'), 'group', 'live graph controls remain exposed to assistive technology');
    assert.equal(d.querySelectorAll('#graph-view .proof-node [role="button"]').length, 0, 'graph controls are not nested');
    assert.equal(d.querySelectorAll('#graph-view .proof-edge').length, 4, 'every recorded local or imported relationship is shown');
    assert.ok(d.querySelector('.proof-edge[data-from="local:Demo.k_pos"][data-to="local:Demo.floor"]'));
    assert.ok(d.querySelector('.proof-edge[data-from="import:ThreeState:settled"][data-to="local:Demo.floor"]'));

    chooseClaim(d, 'local:Demo.floor');
    assert.equal(d.activeElement, d.querySelector('#graph-detail h3'), 'selection moves focus to the details');
    assert.match($('graph-detail').textContent, /floor/);
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'local:Demo.floor');
    assert.match($('graph-detail').textContent, /Uses.*k_pos.*ThreeState:settled/s);
    assert.match($('graph-detail').textContent, /Used by.*None/s);
    assert.match($('graph-detail').textContent, /only the first uses/);
    window.glitnirWorkbench.render();
    assert.equal(d.activeElement, d.querySelector('#graph-detail h3'), 'detail focus survives polling');
    click(d.querySelector('[data-graph-id="local:Demo.k_pos"]'));
    assert.equal($('graph-view').hidden, false, 'a node selects its details without leaving the graph');
    click(d.querySelector('#graph-detail [data-act="graph-node"]'));
    assert.equal($('doc').hidden, false, 'the explicit document action opens the claim');
    assert.equal(d.querySelector('[data-claim="Demo.k_pos"] .claim').dataset.selected, 'true');

    d.querySelector('.app').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'g', bubbles: true}));
    assert.equal($('graph-view').hidden, false, 'g opens the Graph view');
    click(d.querySelector('[data-graph-id="import:ThreeState:settled"]'));
    click(d.querySelector('#graph-detail [data-act="graph-node"]'));
    await settle(30);
    assert.ok(d.body.classList.contains('glitnir-linked-view'));
    assert.equal($('insp-title').textContent, 'settled');
    assert.deepEqual(messages.filter(m => m.path?.startsWith('/api/linked')).map(m => m.path), ['/api/linked?path=ThreeState.lean']);
  } finally { window.close(); }
});

for (const graph of ['claim', 'walkthrough']) {
  test(`Explore shows the saved freshness reason on the ${graph} graph`, async () => {
    const snapshot = projectNotebook();
    const saved = snapshot.project_claims[0];
    saved.current = null;
    saved.input_verification_message = 'Checking freshness in the background.';
    snapshot.preview.freshness = {status: 'checking', message: saved.input_verification_message};
    if (graph === 'walkthrough') {
      snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', formalization: supportedWalkthroughFormalization,
        nodes: [{id: 'result', label: 'Result', kind: 'theorem', claim: saved.name, uses: []}]};
    }
    const window = await renderSnapshot(snapshot);
    try {
      const d = window.document;
      d.querySelector('[data-mode="graph"]').click();
      const detail = () => d.getElementById('graph-detail');
      const badges = () => [...detail().querySelectorAll('.pill, .graph-verification strong')].map(pill => pill.textContent);
      const outcome = graph === 'claim' ? 'Kernel checked' : 'Previously kernel checked';
      assert.deepEqual(badges(), [outcome, graph === 'claim' ? 'Comparing…' : 'Comparing inputs…']);
      assert.ok(detail().textContent.includes(saved.input_verification_message));
      const exported = window.glitnirWorkbench.proofGraphHTML(snapshot, {staticPage: true});
      assert.match(exported, /Not compared/);
      assert.doesNotMatch(exported, /Comparing inputs/);
      snapshot.preview.freshness.status = 'compared';
      saved.input_verification_message = 'Captured bytes match. Build provenance is unverified <example>.';
      await window.glitnirPoll();
      assert.deepEqual(badges(), [outcome, graph === 'claim' ? 'Not verified' : 'Inputs not verified']);
      assert.ok(detail().textContent.includes(saved.input_verification_message));
      assert.equal(detail().querySelector('example'), null);
      assert.doesNotMatch(detail().textContent, /hasn’t been compared/);
      const selected = d.querySelector('.proof-node.chosen');
      assert.equal(selected.querySelector('.proof-node-meta').textContent, 'Previously kernel checked');
      assert.equal(selected.querySelector('.proof-node-inputs').textContent, 'Inputs not verified');
      assert.match(selected.getAttribute('aria-label'), /Previously kernel checked.*Inputs not verified/);
    } finally { window.close(); }
  });
}

test('Explore separates Lake build uncertainty from missing records and keeps sorry visible', async () => {
  const snapshot = projectNotebook();
  for (const saved of snapshot.project_claims) {
    saved.current = null;
    saved.input_verification_message = 'Recorded files match.';
    saved.lake_build_unverified = true;
  }
  const w = await renderSnapshot(snapshot);
  const d = w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    const node = () => d.querySelector('[data-graph-name="Demo.floor"]');
    assert.equal(node().querySelector('.proof-node-meta').textContent, 'Contains sorry');
    assert.equal(node().querySelector('.proof-node-inputs').textContent, 'Build not verified');
    assert.match(d.querySelector('.graph-freshness').textContent, /Lake build.*Not verified.*Rebuild changed imports/s);
    assert.match(d.getElementById('subline').textContent, /Lake build not verified/);
    snapshot.project_claims[1].current = false;
    await w.glitnirPoll();
    assert.equal(node().querySelector('.proof-node-meta').textContent, 'Contains sorry');
    assert.equal(node().querySelector('.proof-node-inputs').textContent, 'Out of date');
  } finally { w.close(); }
});

test('graph inspection preserves recorded uses and qualifies un-compared results', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims[0].current = null;
  const window = await renderSnapshot(snapshot);
  try {
    const model = window.glitnirWorkbench.claimGraphModel(snapshot);
    const node = model.byId.get('local:Demo.k_pos');
    assert.equal(node.tone, 'muted');
    assert.match(window.glitnirWorkbench.graphStatusHTML(node, true), /Not compared/);
    window.document.querySelector('[data-mode="graph"]').click();
    assert.match(window.document.getElementById('graph-detail').textContent, /hasn’t been compared/);
    const claims = ['base', 'middle', 'result'].map((name, i) => ({name, status: 'checked', record: {verdict: 'holds'}, uses: i === 2 ? ['base', 'middle'] : i === 1 ? ['base'] : []}));
    const reduced = window.glitnirWorkbench.claimGraphModel({claims});
    assert.deepEqual([...reduced.byId.get('local:result').uses], ['local:base', 'local:middle']);
    assert.deepEqual([...reduced.byId.get('local:base').usedBy], ['local:middle', 'local:result']);
    assert.equal(reduced.edges.length, 2);
    const wide = {claims: Array.from({length: 260}, (_, i) => ({...claims[0], name: `claim${i}`}))};
    assert.ok(window.glitnirWorkbench.claimGraphModel(wide, 'claim259').byId.has('local:claim259'));
    const page = new JSDOM(window.glitnirWorkbench.proofGraphHTML(wide));
    assert.equal(Number(page.window.document.querySelector('.proof-map').getAttribute('width')), 52800, 'wide live maps retain readable intrinsic node sizes');
    page.window.close();
  } finally { window.close(); }
});

test('Contents opens the selected claim in Explore and returns to it in Notebook', async () => {
  const {main} = notebooksWithUses();
  main.project_claims.push({...main.project_claims[0], name: 'Demo.unrelated'});
  let reconnecting = false;
  const window = await renderSnapshot(main, {browser: () => ({
    ok: !reconnecting, status: reconnecting ? 503 : 200, json: async () => main,
  })});
  try {
    const d = window.document;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    assert.equal(d.querySelector('.rail svg.graph'), null);
    d.querySelector('[data-claim="Demo.floor"] .doc-line').click();
    const shortcut = d.querySelector('#claim-graph-shortcut button[data-act="open-claim-graph"]');
    assert.equal(shortcut.textContent, 'View claim graph');
    reconnecting = true;
    await window.glitnirPoll();
    assert.equal(shortcut.disabled, true, 'the shortcut waits for a readable snapshot');
    shortcut.click();
    assert.equal(d.getElementById('doc').hidden, false);
    reconnecting = false;
    await window.glitnirPoll();
    assert.equal(shortcut.disabled, false);
    shortcut.click();
    assert.equal(d.querySelector('[data-mode="graph"]').getAttribute('aria-pressed'), 'true');
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphName, 'Demo.floor');
    assert.equal(d.querySelector('[data-act="graph-focus"]').getAttribute('aria-pressed'), 'true');
    assert.equal(d.querySelector('[data-graph-name="Demo.unrelated"]'), null);
    assert.ok(d.querySelector('[data-from="local:Demo.k_pos"][data-to="local:Demo.floor"]'));
    const heading = d.querySelector('#graph-detail h3');
    assert.equal(d.activeElement, heading);
    assert.ok(d.querySelector('#graph-detail dd [data-graph-id="local:Demo.k_pos"]'));
    await window.glitnirPoll();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphName, 'Demo.floor');
    const full = d.querySelector('[data-act="graph-full"]');
    full.focus();
    full.click();
    assert.ok(d.querySelector('[data-graph-name="Demo.unrelated"]'));
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphName, 'Demo.floor');
    assert.equal(d.activeElement.dataset.act, 'graph-full');
    d.querySelector('[data-act="graph-focus"]').click();
    assert.equal(d.querySelector('[data-graph-name="Demo.unrelated"]'), null);
    d.querySelector('#graph-detail [data-act="graph-node"]').click();
    assert.equal(d.activeElement.closest('.cell')?.id, 'cell-Demo.floor');
    d.querySelector('[data-mode="graph"]').click();
    assert.equal(d.querySelector('[data-act="graph-full"]').getAttribute('aria-pressed'), 'true');
  } finally { window.close(); }
});

test('the Contents shortcut opens Statement graph within a proof atlas', async () => {
  const snapshot = atlasExplorationSnapshot();
  snapshot.walkthrough.nodes[2].claim = 'Demo.floor';
  snapshot.project_claims[1].current = false;
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    d.querySelector('[data-claim="Demo.floor"] .doc-line').click();
    d.querySelector('[data-act="open-claim-graph"]').click();
    assert.equal(d.querySelector('[data-atlas="layout"][data-value="graph"]').getAttribute('aria-pressed'), 'true');
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n2');
    await window.glitnirPoll();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n2');
    assert.equal(d.querySelector('[data-act="graph-focus"]').getAttribute('aria-pressed'), 'true');
    const scope = d.querySelector('[data-act="graph-focus"]');
    scope.focus();
    scope.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'g', bubbles: true}));
    assert.equal(d.activeElement, d.querySelector('#atlas-selected'), 'the Explore shortcut opens guided reading and moves focus');
    d.querySelector('.atlas-flow [data-value="n2"]').click();
    assert.match(d.querySelector('.atlas-details').textContent, /Saved result is out of date/);
  } finally { window.close(); }
});

test('Explore distinguishes empty dependency records from missing observations', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims[0].uses = [];
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    const shortcut = d.querySelector('#claim-graph-mobile button');
    assert.equal(shortcut.textContent, 'View claim graph');
    shortcut.click();
    assert.equal(d.querySelector('[data-act="graph-focus"]').textContent, 'Focus');
    assert.equal(d.querySelector('.graph-search input').getAttribute('aria-label'), 'Find a claim');
    assert.deepEqual([...d.querySelectorAll('.proof-graph-toolbar button')].map(button => button.textContent), ['−', '100%', '+', 'Fit width', 'Fit all', '⛶']);
    assert.equal(d.querySelector('#graph-detail dd').textContent, 'No recorded dependencies');
    d.querySelector('[data-act="graph-full"]').click();
    const notes = d.querySelector('.proof-graph-notes');
    assert.equal(notes.open, false);
    notes.open = true;
    notes.querySelector('summary').focus();
    await window.glitnirPoll();
    assert.equal(d.querySelector('.proof-graph-notes').open, true);
    assert.equal(d.activeElement, d.querySelector('.proof-graph-notes summary'));
    d.querySelector('[data-graph-name="Demo.floor"]').dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
    assert.equal(d.querySelector('#graph-detail dd').textContent, 'Dependencies haven’t been recorded');
    d.querySelector('.proof-graph-notes summary').focus();
    snapshot.project_claims[1].uses = [];
    await window.glitnirPoll();
    assert.equal(d.querySelector('.proof-graph-notes'), null);
    assert.equal(d.activeElement, d.querySelector('.graph-search input'));
  } finally { window.close(); }
});

test('Explore keeps only project search available in an empty Lake notebook', async () => {
  const snapshot = projectNotebook();
  snapshot.cells = [];
  snapshot.project_claims = [];
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    d.querySelector('[data-mode="graph"]').click();
    const explore = d.getElementById('graph-view');
    assert.match(explore.textContent, /No theorems or lemmas identified in the saved source/);
    assert.equal(explore.querySelector('.proof-map,select'), null);
    assert.deepEqual([...explore.querySelectorAll('button')].map(b => b.dataset.act), ['project-search']);
  } finally { window.close(); }
});

test('Explore explains a saved result whose declaration is gone', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims[0].current = false;
  snapshot.project_claims.push({...snapshot.project_claims[0], name: 'Demo.removed'});
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    d.querySelector('[data-mode="graph"]').click();
    const detail = () => d.getElementById('graph-detail');
    assert.equal(detail().querySelector('h3').textContent, 'k_pos');
    assert.match(detail().textContent, /Last check.*Kernel checked/s);
    assert.match(detail().textContent, /Inputs.*Out of date/s);
    d.querySelector('[data-graph-name="Demo.removed"]').dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
    assert.match(detail().textContent, /No matching declaration in this file/);
    assert.equal(detail().querySelector('[data-act="graph-node"]'), null);
  } finally { window.close(); }
});

test('graph relation pages let readers select a claim outside the drawing limit', async () => {
  const snapshot = projectNotebook();
  for (let i = 0; i < 257; i++) {
    snapshot.project_claims.push({...snapshot.project_claims[0], name: 'user' + i, uses: [{name: 'Demo.k_pos', module: 'Demo', in_notebook: true}]});
  }
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    d.querySelector('[data-mode="graph"]').click();
    for (const scope of ['graph-full', 'graph-focus']) {
      chooseClaim(d, 'local:Demo.k_pos');
      d.querySelector(`[data-act="${scope}"]`).click();
      const range = d.querySelector('#graph-detail [data-act="graph-range"]');
      assert.equal(range.value, '0', 'changing claims starts on the first page');
      range.focus();
      range.value = '240';
      range.dispatchEvent(new window.Event('change', {bubbles: true}));
      assert.equal(d.activeElement, range);
      await window.glitnirPoll();
      const restored = d.querySelector('#graph-detail [data-act="graph-range"]');
      assert.equal(restored.value, '240', 'polling preserves the page');
      assert.equal(d.activeElement, restored);
      const last = () => d.querySelector('#graph-detail [data-graph-id="local:user256"]');
      assert.equal(last().textContent, 'user256');
      last().focus();
      await window.glitnirPoll();
      assert.equal(d.activeElement, last(), 'polling keeps the selected relation focused');
      last().click();
      assert.equal(d.querySelector('#graph-detail h3').textContent, 'user256');
      assert.equal(d.activeElement, d.querySelector('#graph-detail h3'));
    }
  } finally { window.close(); }
});

test('polling preserves independent relation pages and clamps shrinking lists', async () => {
  const snapshot = projectNotebook();
  const root = snapshot.project_claims[0];
  const ref = name => ({name, module: 'Demo', in_notebook: true});
  root.uses = [];
  const other = {...root, name: 'other'};
  snapshot.project_claims.push(other);
  for (let i = 0; i < 50; i++) {
    root.uses.push(ref('dep' + i));
    snapshot.project_claims.push({...root, name: 'dep' + i, uses: []});
    snapshot.project_claims.push({...root, name: 'reader' + i, uses: [ref(root.name), ref(other.name)]});
  }
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    d.querySelector('[data-mode="graph"]').click();
    const change = (control, value) => {
      control.focus();
      control.value = value;
      control.dispatchEvent(new window.Event('change', {bubbles: true}));
    };
    chooseClaim(d, 'local:' + root.name);
    const range = key => d.querySelector(`#graph-detail [data-act="graph-range"][data-key="${key}"]`);
    change(range('uses'), '20');
    change(range('usedBy'), '40');
    await window.glitnirPoll();
    assert.equal(range('uses').value, '20');
    assert.equal(range('usedBy').value, '40');
    assert.equal(d.activeElement, range('usedBy'));
    d.querySelector('#graph-detail [data-graph-id="local:reader49"]').focus();
    snapshot.project_claims.splice(-40);
    await window.glitnirPoll();
    assert.equal(range('usedBy').value, '20');
    assert.ok(d.querySelector('#graph-detail [data-graph-id="local:reader29"]'));
    assert.equal(d.activeElement, range('usedBy'), 'removed relation returns focus to its range');
    chooseClaim(d, 'local:other');
    assert.equal(range('usedBy').value, '0', 'a different claim has its own list');
    range('usedBy').focus();
    snapshot.project_claims.splice(-40);
    await window.glitnirPoll();
    assert.equal(range('usedBy'), null);
    assert.equal(d.activeElement, d.querySelector('#graph-detail h3'));
  } finally { window.close(); }
});

test('graph selection and polling retain inspection position and focus', async () => {
  const window = await renderSnapshot(projectNotebook());
  try {
    const d = window.document;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-graph-name="Demo.floor"]').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    assert.equal(d.getElementById('graph-view').hidden, false);
    assert.match(d.querySelector('#graph-detail h3').textContent, /floor/);
    const canvas = d.querySelector('.proof-graph-canvas'); canvas.scrollLeft = 300; canvas.scrollTop = 45;
    await window.glitnirPoll();
    assert.equal(d.querySelector('.proof-graph-canvas').scrollLeft, 300);
    assert.equal(d.querySelector('.proof-graph-canvas').scrollTop, 45);
    assert.equal(d.activeElement, d.querySelector('#graph-detail h3'), 'polling keeps detail-heading focus');
    d.querySelector('#graph-detail [data-act="graph-node"]').click();
    assert.equal(d.getElementById('doc').hidden, false);
    assert.equal(d.activeElement.closest('.cell')?.id, 'cell-Demo.floor');
  } finally { window.close(); }
});

test('walkthrough graph details retain paper-link focus across polling', async () => {
  const snapshot = projectNotebook();
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Map', paper: 'https://example.org/paper.pdf', formalization: supportedWalkthroughFormalization, nodes: [
    {id: 'result', label: 'Result', kind: 'theorem', uses: [], claim: 'k_pos', pages: '7', lean: []},
  ]};
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    d.querySelector('[data-mode="graph"]').click();
    const paper = d.querySelector('#graph-detail a');
    paper.focus();
    d.getElementById('graph-detail').scrollTop = 160;
    await window.glitnirPoll();
    assert.equal(d.activeElement.getAttribute('href'), paper.getAttribute('href'));
    assert.ok(d.activeElement.closest('#graph-detail'));
    assert.equal(d.getElementById('graph-detail').scrollTop, 160, 'polling retains the detail pane reading position');
  } finally { window.close(); }
});

test('the Graph view reduces transitive edges, shows unchecked claims, and tolerates malformed uses', async () => {
  const claim = (name, uses, status = 'checked') => ({name, keyword: 'theorem', statement: ': True', proof: 'trivial', proof_block: '  trivial', status, reason: '', uses, context: 'c'.repeat(64), record: status === 'unknown' ? null : {verdict: 'holds', axioms: [], context: 'c'.repeat(64)}});
  const cell = (name, index) => ({id: name, index, kind: 'claim', start: index * 2 + 1, end: index * 2 + 2, text: `theorem ${name} : True := by\n  trivial`});
  const snapshot = {file: 'Layers.lean', sha256: 'a'.repeat(64), checking: ['base'], check_errors: {}, cells: ['base', 'middle', 'result', 'unchecked'].map(cell), claims: [
    claim('base', []), claim('middle', ['base']), claim('result', ['base', 'middle'], 'stale'), claim('unchecked', null, 'unknown'),
  ], links: [], revisions: [], assets: []};
  // Renderer input is untrusted even though the backend normally validates it.
  snapshot.claims[3].uses = {bad: true};
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    d.querySelector('[data-mode="graph"]').click();
    const edges = [...d.querySelectorAll('#graph-view .proof-edge')].map(edge => [edge.dataset.from, edge.dataset.to]);
    assert.deepEqual(edges, [['local:base', 'local:middle'], ['local:middle', 'local:result']], 'the edge base → result is implied and omitted');
    const y = name => Number(/translate\([^,]+,([^\)]+)\)/.exec(d.querySelector(`[data-graph-name="${name}"]`).getAttribute('transform'))[1]);
    assert.ok(y('result') < y('middle') && y('middle') < y('base'), 'the result is above the foundations');
    assert.match(d.querySelector('[data-graph-name="base"]').getAttribute('aria-label'), /Checked/, 'live checking state does not replace the recorded status');
    assert.equal(d.querySelector('[data-graph-name="result"]').dataset.tone, 'amber');
    assert.match(d.querySelector('[data-graph-name="result"] title').textContent, /result — Out of date/);
    assert.equal(d.querySelector('[data-graph-name="result"] .proof-node-inputs'), null);
    assert.equal(d.querySelector('[data-graph-name="unchecked"]').dataset.tone, 'muted');
    assert.match(d.getElementById('graph-view').textContent, /Dependency records are unavailable for unchecked/);
    const graphToolbar = d.querySelector('.proof-graph-toolbar');
    assert.ok(graphToolbar.closest('.proof-graph-stage'));
    assert.ok(graphToolbar.nextElementSibling.classList.contains('proof-graph-canvas'));
    assert.equal(d.querySelector('.proof-graph-view > header .proof-graph-toolbar'), null);
    assert.equal(d.querySelector('.proof-graph-canvas').dataset.fit, 'width', 'Explore fits the graph on entry');
    assert.ok(d.querySelector('#graph-detail .graph-open').classList.contains('secondary'));
    d.querySelector('[data-act="graph-reset"]').click();
    const zoom = d.querySelector('[data-act="graph-zoom-in"]');
    zoom.focus(); zoom.click();
    assert.equal(d.querySelector('#graph-view .proof-map').getAttribute('width'), '950');
    assert.equal(d.activeElement.dataset.act, 'graph-zoom-in', 'zoom focus survives the graph redraw');
    d.querySelector('[data-act="graph-zoom-out"]').click();
    d.querySelector('[data-act="graph-zoom-out"]').click();
    assert.equal(d.querySelector('#graph-view .proof-map').getAttribute('width'), '608', 'zoom out scales intrinsic node size');
    d.querySelector('[data-act="graph-fit"]').click();
    assert.equal(d.querySelector('#graph-view .proof-map').getAttribute('width'), '100%');
    const canvas = d.querySelector('.proof-graph-canvas');
    Object.defineProperties(canvas, {clientWidth: {value: 600}, clientHeight: {value: 160}});
    d.querySelector('[data-act="graph-zoom-out"]').click();
    const svg = d.querySelector('#graph-view .proof-map');
    const [, , width, height] = svg.getAttribute('viewBox').split(' ').map(Number);
    assert.equal(Number(svg.getAttribute('width')), Math.round(Math.min(600, 160 * width / height) * .8), 'manual zoom starts at the fitted size');
    d.querySelector('[data-mode="doc"]').click();
    d.querySelector('[data-mode="graph"]').click();
    assert.equal(d.querySelector('.proof-graph-canvas').dataset.fit, 'width', 'returning to Explore fits again');
  } finally { window.close(); }
});

test('the Graph view bounds dense input and preserves cyclic saved relationships and full identities', async () => {
  const base = projectNotebook();
  const window = await renderSnapshot(base);
  try {
    const claim = (name, uses = []) => ({name, label: name.split('.').at(-1), status: 'checked', record: {verdict: 'holds'}, uses});
    const claims = Array.from({length: 260}, (_, index) => claim(`Namespace${index % 2}.claim${index}`, Array.from({length: Math.min(index, 200)}, (__, offset) => `Namespace${(index - offset - 1) % 2}.claim${index - offset - 1}`)));
    const dense = {claims, cells: [], links: [], checking: [], project_claims: []};
    const denseModel = window.glitnirWorkbench.claimGraphModel(dense);
    assert.equal(denseModel.nodes.length, 240);
    assert.ok(denseModel.edges.length <= 2400);
    assert.equal(denseModel.omittedNodes, 20);
    const denseHTML = window.glitnirWorkbench.proofGraphHTML(dense);
    assert.match(denseHTML, /Graph limit reached/);
    assert.doesNotMatch(denseHTML, /style=/, 'the graph does not require CSP-blocked inline styles');

    const lateClaims = Array.from({length: 241}, (_, index) => claim(`late${index}`, index === 240 ? ['late239', 'Other:support'] : []));
    const late = {...dense, claims: lateClaims};
    const full = JSDOM.fragment(window.glitnirWorkbench.proofGraphHTML(late, {selected: 'local:late240'}));
    assert.deepEqual([...full.querySelectorAll('#graph-detail dd:first-of-type .graph-relation')].map(b => b.dataset.graphId),
      ['local:late239', 'import:Other:support']);
    assert.equal(full.querySelectorAll('.proof-node').length, 240);

    const competing = lateClaims.slice(0, 239);
    competing[0] = claim('first', ['Other:first']);
    competing[238] = claim('last', ['Other:last']);
    const limited = window.glitnirWorkbench.claimGraphModel({...late, claims: competing}, 'last');
    assert.ok(limited.byId.has('import:Other:last'));

    const fanout = {...dense, claims: [claim('root'), ...Array.from({length: 257}, (_, i) => claim('user' + i, ['root', 'root']))]};
    for (const focused of [false, true]) {
      const detail = JSDOM.fragment(window.glitnirWorkbench.proofGraphHTML(fanout, {selected: 'local:root', focused}))
        .querySelector('#graph-detail dd:last-of-type');
      assert.match(detail.textContent, /257 recorded · 239 on graph/);
      assert.equal(detail.querySelectorAll('.graph-relation').length, 20);
      assert.equal(detail.querySelector('select').lastElementChild.textContent, '241–257');
    }
    const focused = new JSDOM(window.glitnirWorkbench.proofGraphHTML(late, {selected: 'local:late240', focused: true, fit: true}));
    try {
      const d = focused.window.document;
      assert.deepEqual([...d.querySelectorAll('.proof-node')].map(node => node.dataset.graphName), ['late240', 'late239', 'Other:support']);
      assert.ok(d.querySelector('[data-from="local:late239"][data-to="local:late240"]'));
      assert.equal(d.querySelector('.proof-map').getAttribute('width'), '440', 'focused fit keeps a compact graph at actual size');
      assert.equal(d.querySelector('.proof-map').hasAttribute('style'), false, 'fit works under the webview content security policy');
    } finally { focused.window.close(); }
    const imported = new JSDOM(window.glitnirWorkbench.proofGraphHTML(late, {selected: 'import:Other:support', focused: true}));
    try {
      assert.equal(imported.window.document.querySelector('.proof-node.chosen').dataset.graphId, 'import:Other:support');
      assert.ok(imported.window.document.querySelector('[data-from="import:Other:support"][data-to="local:late240"]'));
    } finally { imported.window.close(); }


    const cyclic = {claims: [
      claim('Alpha.same', ['Beta.same', 'Cycle.other']),
      claim('Beta.same', ['Cycle.other']),
      claim('Cycle.other', ['Beta.same']),
    ], cells: [], links: [], checking: [], project_claims: []};
    const cyclicModel = window.glitnirWorkbench.claimGraphModel(cyclic);
    assert.equal(cyclicModel.cyclic, true);
    assert.deepEqual([...cyclicModel.byId.get('local:Alpha.same').uses].sort(), ['local:Beta.same', 'local:Cycle.other']);
    const cyclicHTML = window.glitnirWorkbench.proofGraphHTML(cyclic);
    assert.match(cyclicHTML, /dependency cycle was recorded/i);
    assert.match(cyclicHTML, /<title>Alpha\.same — Checked<\/title>/);
    assert.match(cyclicHTML, /aria-label="Alpha\.same, Checked/);

    const recordless = {claims: [claim('NoRecord.one'), claim('NoRecord.two')], cells: [], links: [], checking: ['NoRecord.one'], project_claims: []};
    recordless.claims.forEach(entry => { entry.record = null; });
    const recordlessModel = window.glitnirWorkbench.claimGraphModel(recordless);
    assert.deepEqual([...recordlessModel.nodes].map(node => [node.status, node.tone]), [['Unknown', 'muted'], ['Unknown', 'muted']]);
    assert.deepEqual([...recordlessModel.nodes].map(node => node.relationsKnown), [false, false]);
    assert.match(window.glitnirWorkbench.proofGraphHTML(recordless), /Dependency records are unavailable for one, two/);

    const wide = {claims: Array.from({length: 20}, (_, index) => claim(`Wide.claim${index}`)), cells: [], links: [], checking: [], project_claims: []};
    const widePage = new JSDOM(window.glitnirWorkbench.proofGraphHTML(wide, {staticPage: true})).window.document;
    assert.equal(widePage.querySelector('.proof-map').getAttribute('width'), '4400', 'a broad static graph keeps readable intrinsic node size inside its scrolling canvas');
  } finally { window.close(); }
});

test('static export includes an inert recorded proof graph', async () => {
  const {main} = notebooksWithUses();
  main.project_claims[1].uses_truncated = true;
  const messages = [];
  const window = await renderSnapshot(main, {katex: true, onMessage: m => messages.push(m)});
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    window.document.getElementById('export-html').click(); await settle(80);
    const exported = messages.find(message => message.type === 'export');
    assert.ok(exported);
    const page = new JSDOM(exported.body).window.document;
    const graph = page.querySelector('.proof-graph-export');
    assert.ok(graph);
    assert.match(graph.textContent, /Recorded proof graph/);
    assert.match(graph.textContent, /Follow a link to read the proof/);
    assert.deepEqual([...graph.querySelectorAll('.proof-node text.proof-node-label')].map(node => node.textContent), ['k_pos', 'floor', 'ThreeState:settled', 'ThreeState:missing', 'Gone:lemma']);
    assert.equal(graph.querySelectorAll('button,script').length, 0);
    assert.equal(graph.querySelector('[data-graph-id]'), null);
    assert.equal(graph.querySelector('.proof-map').getAttribute('role'), 'group');
    assert.ok(graph.querySelector('svg a[href="#cell-Demo.k_pos"]'));
    assert.ok(graph.querySelector('.export-dependencies a[href="#cell-Demo.floor"]'));
    assert.equal(page.querySelector('.export-tabs a[href="#claim-graph"]').hash, '#' + graph.id);
    assert.equal(page.querySelector('#derivation'), null);
    assert.notEqual(graph.querySelector('.proof-map').getAttribute('width'), '100%');
    assert.match(graph.textContent, /recorded only the first uses for Demo\.floor/);
    assert.match(graph.textContent, /Static copy.*does not check or update/s);
  } finally { window.close(); }
});

test('the Graph view shows a walkthrough statement map with statuses, direct uses, and links', async () => {
  const nodes = Array.from({length: 21}, (_, index) => ({
    id: `step${index}`, label: index === 20 ? 'Theorem 20' : `Lemma ${index}`,
    kind: index === 0 ? 'definition' : index === 19 ? 'appendix' : index === 20 ? 'theorem' : 'lemma',
    section: index === 19 ? 'Appendix A' : '§2', pages: String(index + 2),
    statement: `Statement $S_${index}$.`, idea: `Idea ${index}.`,
    uses: index === 0 ? [] : index === 20 ? ['step0', 'step19'] : [`step${index - 1}`],
    claim: index === 20 ? 'floor' : undefined,
    lean: [{name: `Paper.step${index}`, file: 'Paper.lean', line: index + 1, note: '', href: `https://github.com/example/paper/blob/${'a'.repeat(40)}/Paper.lean#L${index + 1}`}],
  }));
  const snapshot = projectNotebook();
  snapshot.project_claims.find(claim => claim.name === 'Demo.floor').current = false;
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Paper map', overview: 'The whole proof.', paper: 'https://example.org/paper.pdf', formalization: supportedWalkthroughFormalization, problems: ['step20: unknown statement absent'], nodes};
  const window = await renderSnapshot(snapshot, {katex: true});
  const d = window.document;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    assert.equal(window.glitnirWorkbench.walkthroughCompatibility(snapshot).supported, true);
    d.querySelector('[data-mode="graph"]').click();
    assert.match(d.getElementById('graph-view').textContent, /Paper map/);
    assert.match(d.getElementById('graph-view').textContent, /The whole proof/);
    assert.equal(d.querySelector('#graph-view .walkthrough-map').getAttribute('aria-label'), 'Paper map statement map');
    assert.equal(d.querySelectorAll('#graph-view .proof-node').length, 21, 'the eth-sized map remains readable');
    assert.equal(d.querySelector('[data-graph-name="Theorem 20"]').dataset.tone, 'amber', 'a stale saved claim marks its paper statement');
    assert.equal(d.querySelector('[data-graph-name="Theorem 20"]').dataset.statementKind, 'theorem');
    assert.match(d.querySelector('[data-graph-name="Theorem 20"]').getAttribute('aria-label'), /^theorem, Theorem 20,/);
    assert.equal(d.querySelector('[data-graph-name="Lemma 19"]').dataset.statementKind, 'appendix');
    assert.deepEqual([...d.querySelectorAll('.walkthrough-legend span')].map(item => item.textContent), ['definition', 'lemma', 'appendix', 'theorem']);
    assert.equal(d.querySelectorAll('#graph-view .proof-edge').length, 20, 'the transitive step0 → step20 edge is omitted');
    assert.ok(d.querySelector('#graph-view .proof-edge.appendix-edge'));
    assert.match(d.getElementById('graph-view').textContent, /unknown statement absent/);

    const picker = d.querySelector('[data-act="graph-detail-picker"]');
    assert.equal([...picker.options].find(option => option.value === 'walkthrough:step20').textContent, 'Theorem 20');
    picker.value = 'walkthrough:step20';
    picker.dispatchEvent(new window.Event('change', {bubbles: true}));
    const detail = d.getElementById('graph-detail');
    assert.match(detail.querySelector('.walkthrough-statement').textContent, /Statement/);
    assert.equal(detail.querySelector('.walkthrough-statement .math').dataset.tex, 'S_20');
    assert.match(detail.textContent, /Idea 20/);
    assert.equal(detail.querySelector('[href="https://example.org/paper.pdf#page=22"]').textContent, 'Paper page 22');
    assert.match(detail.querySelector('[href*="Paper.lean#L21"]').textContent, /Paper\.step20/);
    detail.querySelector('[data-act="graph-node"]').click();
    assert.equal(d.getElementById('doc').hidden, false);
    assert.equal(d.querySelector('[data-claim="Demo.floor"] .claim').dataset.selected, 'true');
  } finally { window.close(); }
});

test('walkthrough maps keep unknown references and unknown claims explicit', async () => {
  const snapshot = projectNotebook();
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Map', overview: '', paper: '', formalization: supportedWalkthroughFormalization, problems: ['result: unknown statement missing in uses'], nodes: [
    {id: 'known', label: 'Definition 1', kind: 'definition', section: '', pages: '', statement: 'Known.', idea: 'Base.', uses: [], claim: '', lean: []},
    {id: 'result', label: 'Theorem 2', kind: 'theorem', section: '', pages: '', statement: 'Result.', idea: 'Uses a missing statement.', uses: ['known', 'missing'], claim: 'missing_claim', lean: []},
  ]};
  const window = await renderSnapshot(snapshot);
  try {
    window.document.querySelector('[data-mode="graph"]').click();
    const model = window.glitnirWorkbench.walkthroughGraphModel(snapshot);
    assert.deepEqual(JSON.parse(JSON.stringify(model.missingReferences)), [{node: 'result', reference: 'missing'}]);
    assert.deepEqual(JSON.parse(JSON.stringify(model.problems)), ['result: unknown statement missing in uses', 'No saved walkthrough result matches missing_claim.']);
    assert.equal(model.byId.get('walkthrough:result').status, 'Unknown');
    assert.equal((window.document.getElementById('graph-view').textContent.match(/unknown statement missing/g) || []).length, 1);
    assert.match(window.document.getElementById('graph-view').textContent, /No saved walkthrough result matches missing_claim/);
  } finally { window.close(); }
});

test('a mapped source claim stays navigable before it has a saved result', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims = snapshot.project_claims.filter(claim => claim.name !== 'Demo.floor');
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Map', overview: '', paper: '', paper_local: false, formalization: supportedWalkthroughFormalization, problems: [], nodes: [
    {id: 'result', label: 'Theorem 1', kind: 'theorem', section: '', pages: '', statement: 'Result.', idea: 'Direct.', uses: [], claim: 'floor', lean: []},
  ]};
  const window = await renderSnapshot(snapshot);
  window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    window.document.querySelector('[data-mode="graph"]').click();
    const model = window.glitnirWorkbench.walkthroughGraphModel(snapshot);
    assert.equal(model.byId.get('walkthrough:result').name, 'Demo.floor');
    assert.equal(model.byId.get('walkthrough:result').status, 'Unknown');
    window.document.querySelector('[data-graph-name="Theorem 1"]').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    window.document.querySelector('#graph-detail [data-act="graph-node"]').click();
    assert.equal(window.glitnirWorkbench.UI.mode, 'doc');
    assert.equal(window.glitnirWorkbench.UI.documentLine.line, 15);
    assert.ok(window.document.querySelector('#doc .document-target'));
  } finally { window.close(); }
});

test('walkthrough math rendering is bounded across an adversarial map', async () => {
  const snapshot = projectNotebook();
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Large math map', overview: '', paper: '', paper_local: false, formalization: supportedWalkthroughFormalization, problems: [], nodes: [
    {id: 'many', label: 'Theorem many', kind: 'theorem', section: '', pages: '', statement: Array.from({length: 600}, () => '$x$').join(' '), idea: '', uses: [], claim: '', lean: []},
  ]};
  const window = await renderSnapshot(snapshot, {katex: true});
  try {
    window.document.querySelector('[data-mode="graph"]').click();
    const graph = window.document.getElementById('graph-view');
    assert.ok(graph.querySelectorAll('.math.typeset').length <= 512);
    assert.match(graph.querySelector('.math:not(.typeset)[title]').title, /more than 512 expressions/);
  } finally { window.close(); }
});

test('a path-only walkthrough paper explains that its public link is unavailable', async () => {
  const snapshot = projectNotebook();
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Local paper', overview: '', paper: '', paper_local: true, formalization: supportedWalkthroughFormalization, problems: [], nodes: [
    {id: 'result', label: 'Theorem 1', kind: 'theorem', section: '', pages: '8', statement: 'Result.', idea: '', uses: [], claim: '', lean: []},
  ]};
  const window = await renderSnapshot(snapshot);
  try {
    window.document.querySelector('[data-mode="graph"]').click();
    assert.match(window.document.getElementById('graph-detail').textContent, /Paper page 8 is available only in the local walkthrough folder/);
  } finally { window.close(); }
});

test('static export includes the paper map, claim anchors, and safe public references', async () => {
  const snapshot = projectNotebook();
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Map', overview: '', paper: 'https://example.org/paper.pdf', formalization: supportedWalkthroughFormalization, problems: [], nodes: [
    {id: 'result', label: 'Theorem 1', kind: 'theorem', section: '§1', pages: '4', statement: 'Result.', idea: 'Direct.', uses: [], claim: 'floor', lean: [
      {name: 'Demo.floor', file: 'Demo.lean', line: 8, note: '', href: 'https://github.com/example/repo/blob/abc/Demo.lean#L8'},
      {name: 'unsafe', file: 'Unsafe.lean', line: 1, note: '', href: 'file:///tmp/Unsafe.lean'},
    ]},
  ]};
  const messages = [];
  const window = await renderSnapshot(snapshot, {katex: true, onMessage: message => messages.push(message)});
  try {
    window.document.getElementById('export-html').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const exported = messages.find(message => message.type === 'export');
    assert.ok(exported, window.glitnirWorkbench.UI.notice);
    const page = new JSDOM(exported.body).window.document;
    const map = page.querySelector('.walkthrough-map');
    assert.ok(map);
    assert.ok(map.querySelector('.proof-node.statement-theorem'), 'kind styling survives export without data attributes');
    assert.equal(map.querySelector('.proof-map').getAttribute('role'), 'group');
    const claimLink = map.querySelector('.proof-node').closest('a');
    assert.equal(claimLink.getAttribute('href'), '#cell-Demo.floor');
    assert.match(claimLink.getAttribute('aria-label'), /^theorem, Theorem 1, Contains sorry/);
    assert.ok(map.querySelector('a[href="https://example.org/paper.pdf#page=4"]'));
    assert.ok(map.querySelector('a[href*="github.com/example/repo"]'));
    assert.equal(map.querySelector('a[href^="file:"]'), null);
    assert.equal(map.querySelectorAll('script,button,select').length, 0);
  } finally { window.close(); }
});

test('an incompatible walkthrough never presents saved claim results as checked', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims[0] = {...snapshot.project_claims[0], example: true, statement: '0 < Demo.k', kernel_statement: 'GT.gt Demo.k 0'};
  snapshot.preview.lean = {supported: true, declared: 'leanprover/lean4:v4.35.0', toolchain: 'leanprover/lean4:v4.35.0', message: null};
  snapshot.preview.check = {status: 'checked_snapshot', source_sha256: snapshot.sha256, environment_sha256: 'b'.repeat(64), message: 'Kernel replay complete.', theorems: [
    {name: 'Demo.k_pos', status: 'checked', type: '0 < Demo.k', statement: '0 < k', axioms: []},
  ]};
  const incompatibility = "This walkthrough's formalization uses Lean 4.33.1. Glitnir checks Lean 4.35.0, so its claims are unchecked.";
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Pinned elsewhere', overview: '', paper: '', formalization: {
    supported: false, declared: 'leanprover/lean4:v4.33.1', toolchain: 'leanprover/lean4:v4.35.0', message: incompatibility,
  }, problems: [], nodes: [
    {id: 'result', label: 'Theorem 1', kind: 'theorem', section: '', pages: '', statement: 'Result.', idea: '', uses: [], claim: 'k_pos', lean: []},
  ]};
  const messages = [];
  const window = await renderSnapshot(snapshot, {katex: true, onMessage: message => messages.push(message)});
  const d = window.document;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    assert.equal(d.querySelector('[data-claim="Demo.k_pos"] .pill').textContent, 'Unchecked');
    assert.doesNotMatch(d.getElementById('subline').textContent, /unchecked/);
    assert.equal(d.getElementById('proof-availability').textContent, 'Not checked');
    assert.ok(d.querySelector('.bar #lean-unsupported'));
    assert.equal(d.getElementById('header-status').open, false);
    assert.equal(d.getElementById('check-project').hidden, true);
    assert.equal(d.getElementById('inspect-project').hidden, false);
    assert.equal(window.glitnirWorkbench.leanOff(), false);
    assert.equal(d.getElementById('project-check').hidden, true);
    assert.doesNotMatch(d.getElementById('doc').textContent, /Checked statement|Kernel checked/);

    d.querySelector('[data-mode="graph"]').click();
    const model = window.glitnirWorkbench.walkthroughGraphModel(snapshot);
    assert.equal(model.byId.get('walkthrough:result').status, 'Unchecked');
    assert.match(d.getElementById('graph-view').textContent, /claims are unchecked/);
    assert.doesNotMatch(d.getElementById('graph-view').textContent, /\bChecked\b|Kernel checked/);
    d.querySelector('[data-graph-name="Theorem 1"]').dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
    d.querySelector('#graph-detail [data-act="graph-node"]').click();
    assert.equal(d.getElementById('doc').hidden, false);
    assert.equal(d.querySelector('[data-claim="Demo.k_pos"] .pill').textContent, 'Unchecked');
    assert.match(d.getElementById('insp-sub').textContent, /unchecked/);

    d.getElementById('export-html').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const exported = messages.find(message => message.type === 'export');
    assert.ok(exported, window.glitnirWorkbench.UI.notice);
    const page = new JSDOM(exported.body).window.document;
    assert.match(page.body.textContent, /claims are unchecked/);
    assert.equal(page.querySelector('.walkthrough-map .proof-node title').textContent, 'Theorem 1 — Unchecked');
    assert.doesNotMatch(page.body.textContent, /Checked statement|Kernel checked|Last checked snapshot/);
  } finally { window.close(); }
});

test('walkthrough compatibility fails closed and also respects the notebook project', async () => {
  for (const [label, configure] of [
    ['missing formalization', snapshot => { delete snapshot.walkthrough.formalization; }],
    ['partial formalization', snapshot => { snapshot.walkthrough.formalization = {supported: true}; }],
    ['contradictory formalization', snapshot => { snapshot.walkthrough.formalization = {...supportedWalkthroughFormalization, declared: 'leanprover/lean4:v4.33.1'}; }],
    ['other formalization toolchain', snapshot => { snapshot.walkthrough.formalization = {supported: true, declared: 'leanprover/lean4:v4.33.1', toolchain: 'leanprover/lean4:v4.33.1', message: null}; }],
    ['oversized formalization', snapshot => { snapshot.walkthrough.formalization = {supported: true, declared: 'v' + '4'.repeat(300), toolchain: 'v' + '4'.repeat(300), message: null}; }],
    ['partial notebook support', snapshot => { snapshot.preview.lean = {}; }],
    ['unsupported notebook', snapshot => { snapshot.preview.lean = {supported: false, message: 'This project uses Lean 4.33.1.'}; }],
  ]) {
    const snapshot = projectNotebook();
    snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Map', overview: '', paper: '', formalization: supportedWalkthroughFormalization, problems: [], nodes: [
      {id: 'result', label: 'Theorem 1', kind: 'theorem', section: '', pages: '', statement: 'Result.', idea: '', uses: [], claim: 'k_pos', lean: []},
      {id: 'unmapped', label: 'Theorem 2', kind: 'theorem', section: '', pages: '', statement: 'No mapping.', idea: '', uses: [], claim: '', lean: []},
    ]};
    configure(snapshot);
    const window = await renderSnapshot(snapshot);
    try {
      const model = window.glitnirWorkbench.walkthroughGraphModel(snapshot);
      assert.equal(model.byId.get('walkthrough:result').status, 'Unchecked', label);
      assert.equal(model.byId.get('walkthrough:unmapped').status, 'Unknown', label);
      assert.match(model.compatibility.message, /unchecked|uses Lean/i);
    } finally { window.close(); }
  }
});

test('a claim card, the inspector and r check the saved file through that claim', async () => {
  const messages = [];
  const snapshot = projectNotebook();
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m)});
  const d = window.document, $ = id => d.getElementById(id);
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const checks = () => messages.filter(m => m.path === '/api/project/check').map(m => JSON.parse(m.body));
  try {
    const helpIds = [...d.querySelectorAll('[id^="help-check-"]')].map(el => el.id);
    assert.equal(new Set(helpIds).size, helpIds.length, 'card and Inspector help have distinct IDs');
    const sha256 = snapshot.sha256;
    d.querySelector('[data-claim="Demo.floor"] article').click();
    assert.equal(d.querySelector('#doc [data-act="check-through"]'), null);
    const button = d.querySelector('#insp [data-act="check-through"]');
    assert.equal(button.textContent.trim(), 'Check lines 1–17');
    assert.equal(button.dataset.line, '17');
    assert.match(d.querySelector('#insp .insp-check').textContent, /Later claims keep their previous results/);
    button.click();
    assert.equal(d.querySelector('#insp [data-act="check-through"]').getAttribute('aria-busy'), 'true');
    await settle(30);
    assert.deepEqual(checks(), [{sha256, through_line: 17}]);
    assert.equal($('insp-title').textContent, 'floor', 'the claim checked through is selected');
    const inspector = d.querySelector('#insp .insp-check [data-act="check-through"]');
    assert.equal(inspector.textContent.trim(), 'Check lines 1–17');
    inspector.click(); await settle(30);
    assert.deepEqual(checks().at(-1), {sha256, through_line: 17});
    d.querySelector('[data-claim="Demo.k_pos"] .doc-line').click();
    $('doc').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'r', bubbles: true})); await settle(30);
    assert.deepEqual(checks().at(-1), {sha256, through_line: 14}, 'r checks through the selected claim');
    $('check-project').click(); await settle(30);
    assert.deepEqual(checks().at(-1), {sha256}, 'Check checks all of it');
    // A button of an earlier saved file never checks other lines.
    const count = checks().length;
    const stale = d.querySelector('#insp [data-act="check-through"]');
    stale.dataset.sha = 'b'.repeat(64);
    stale.click(); await settle(30);
    assert.equal(checks().length, count);
    // While a check runs, nothing else can be started.
    snapshot.preview.check = {status: 'running', source_sha256: sha256, through_line: 17, message: 'Checking saved file', theorems: []};
    await window.glitnirPoll(); await settle(20);
    assert.ok([...d.querySelectorAll('[data-act="check-through"]')].every(b => b.disabled));
    assert.equal($('project-check').querySelector('.check-progress-title').textContent, 'Checking up to Demo.floor');
    assert.match($('project-check').querySelector('.check-progress-stage').textContent, /Checking saved file/);
    assert.match($('project-check').querySelector('.check-progress-meta').textContent, /Lines 1–17/);
  } finally { window.close(); }
});

test('after a check through a claim, later claims say they were not rechecked', async () => {
  const messages = [];
  const snapshot = projectNotebook();
  snapshot.project_claims[1].not_rechecked = true;
  snapshot.project_withheld = {from_line: 15, message: 'Checked through line 14 on request', through_line: 14};
  snapshot.preview.check = {status: 'checked_snapshot', source_sha256: snapshot.sha256, environment_sha256: 'e'.repeat(64), through_line: 14, message: 'Last checked snapshot.',
    withheld: snapshot.project_withheld, theorems: [{name: 'Demo.k_pos', status: 'checked', axioms: [], type: 'LT.lt 0 Demo.k', statement: '0 < k', start_line: 11, end_line: 14}]};
  const window = await renderSnapshot(snapshot, {katex: true, onMessage: m => messages.push(m)});
  const d = window.document, $ = id => d.getElementById(id);
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    const [pos, floor] = d.querySelectorAll('#doc .project-claim');
    assert.deepEqual([...floor.querySelectorAll('.pill')].map(p => [p.textContent, p.dataset.tone]), [['Contains sorry', 'amber'], ['Not rechecked', 'muted']]);
    assert.match(floor.textContent, /Not rechecked: the last check covered lines 1–14 only, so this is the result of an earlier check\./);
    assert.doesNotMatch(floor.textContent, /Out of date/, 'still current: same source and environment');
    assert.doesNotMatch(pos.textContent, /Not rechecked/);
    assert.match(d.querySelector('#doc .project-covered').textContent, /^The last check covered lines 1–14 only, on request\. Claims after line 14 were not rechecked/);
    assert.ok(d.querySelector('#doc .project-covered').classList.contains('quiet'), 'a requested cut is no warning');
    assert.deepEqual([...d.querySelectorAll('#subline .stat')].map(s => s.textContent), ['1 kernel checked', 'through line 14', '1 not rechecked']);
    assert.ok($('banner').classList.contains('quiet'));
    assert.match($('banner-text').textContent, /The last check covered lines 1–14 only\./);
    assert.doesNotMatch($('banner-text').textContent, /Checking stopped/);
    assert.match($('project-check').textContent, /Last checked snapshot · lines 1–14/);
    assert.match($('project-check').textContent, /Checked lines 1–14 on request; nothing after line 14 was checked\./);
    assert.match($('project-check').textContent, /0 < k/, 'the printed statement');
    // The panel says whose notation printed it, with the kernel form one fold away.
    assert.match($('project-check').textContent, /Checked statement, as this project’s notation prints it/);
    assert.equal($('project-check').querySelector('.checked-kernel summary').textContent, 'Kernel form, without notation');
    assert.equal($('project-check').querySelector('.checked-kernel pre').textContent, 'LT.lt 0 Demo.k');
    assert.deepEqual([...d.querySelectorAll('.proof-section .section-statuses .pill')].map(p => p.textContent), ['1 Kernel checked', '1 Contains sorry', '1 Not rechecked']);
    floor.querySelector('.doc-line').click();
    assert.match($('insp-sub').textContent, /current · not rechecked by the last check/);
    $('export-html').click(); await settle(80);
    const exported = messages.find(m => m.type === 'export');
    assert.match(exported.body, /The last check covered lines 1–14 only, on request/);
    assert.match(exported.body, /Not rechecked/);
    assert.doesNotMatch(exported.body, /Check through/);
  } finally { window.close(); }
  // A check through a claim that stopped earlier, at a failing command, warns.
  const failed = projectNotebook();
  failed.project_withheld = {from_line: 11, message: 'unknown identifier', through_line: 17};
  const other = await renderSnapshot(failed);
  try {
    const banner = other.document.querySelector('#doc .banner');
    assert.equal(banner.classList.contains('quiet'), false);
    assert.match(banner.textContent, /Checking stopped at line 11: unknown identifier\. Claims from there on were not checked\. It was asked to check lines 1–17\./);
    assert.match(other.document.getElementById('banner-text').textContent, /Checking stopped before the end of the file/);
  } finally { other.close(); }
});

test('a records file the backend cannot read is named in the banner, as text', async () => {
  const snapshot = projectNotebook();
  snapshot.records_error = 'Demo<b>x</b>.glitnir.json exists but cannot be read; move it aside (rename it) before saving results.';
  const window = await renderSnapshot(snapshot);
  const $ = id => window.document.getElementById(id);
  try {
    assert.equal($('banner').hidden, false);
    assert.equal($('banner').classList.contains('quiet'), false, 'a kept, unread file needs attention');
    assert.match($('banner-text').textContent, /Demo<b>x<\/b>\.glitnir\.json exists but cannot be read; move it aside \(rename it\) before saving results\./);
    assert.equal($('banner-text').querySelector('b'), null, 'the sentence is text, never markup');
  } finally { window.close(); }
  // Without the field, or with null, the banner says nothing about the records file.
  const quiet = await renderSnapshot({...projectNotebook(), records_error: null});
  try {
    assert.doesNotMatch(quiet.document.getElementById('banner-text').textContent, /cannot be read/);
  } finally { quiet.close(); }
});

test('a linked notebook offers no check through its claims', async () => {
  const {main, linked} = linkedNotebooks();
  const window = await renderSnapshot(main, {onLinked: path => (path === '/api/linked?path=ThreeState.lean' ? {json: linked} : undefined)});
  const d = window.document;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  try {
    assert.ok(d.querySelectorAll('#insp [data-act="check-through"]').length > 0);
    [...d.querySelectorAll('#doc a.notebook-reference')].find(a => a.textContent === 'the three states').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(d.body.classList.contains('glitnir-linked-view'));
    assert.equal(d.querySelectorAll('[data-act="check-through"]').length, 0);
  } finally { window.close(); }
});

test('a statement shortened in one form says so for that form only, and truncated uses say there are more', async () => {
  const snapshot = projectNotebook();
  snapshot.cells[3] = {...snapshot.cells[3], text: 'example : 0 < k := by\n  unfold k\n  norm_num\n  done\n'};
  Object.assign(snapshot.project_claims[0], {example: true, statement: '0 < k', kernel_statement: 'LT.lt 0 …', kernel_statement_shortened: true,
    uses: [{module: 'Demo', name: 'Demo.floor', in_notebook: true}], uses_truncated: true});
  const window = await renderSnapshot(snapshot);
  try {
    const card = window.document.querySelector('[data-claim="Demo.k_pos"]');
    assert.equal(card.querySelector('.field-label').textContent, 'Checked statement, as this project’s notation prints it');
    assert.equal(card.querySelector('.checked-kernel summary').textContent, 'Kernel form, without notation (shortened)');
    assert.deepEqual([...card.querySelectorAll('.uses > *')].map(c => c.textContent.trim()), ['floor', 'and more']);
  } finally { window.close(); }
});

test('a check through the last line asks for the whole file', async () => {
  const messages = [];
  const snapshot = projectNotebook();
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m)});
  try {
    window.document.querySelector('[data-claim="Demo.floor"] article').click();
    window.document.querySelector('#insp [data-act="check-through"]').dataset.line = '18';
    window.document.querySelector('#insp [data-act="check-through"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(messages.filter(m => m.path === '/api/project/check').map(m => JSON.parse(m.body)), [{sha256: snapshot.sha256}]);
  } finally { window.close(); }
});

test('a claim whose check recorded no uses says so in the inspector', async () => {
  const window = await renderSnapshot(projectNotebook());
  try {
    assert.match(window.document.querySelector('#insp .insp-uses').textContent, /not recorded by this check/);
    assert.equal(window.document.querySelector('#doc .uses'), null);
  } finally { window.close(); }
});

test('a linked notebook is read in the same panel, read-only, with a way back and in-panel history', async () => {
  const {main, linked} = linkedNotebooks();
  const messages = [];
  const window = await renderSnapshot(main, {katex: true, onMessage: m => messages.push(m), onLinked: path => (path === '/api/linked?path=ThreeState.lean' ? {json: linked} : undefined)});
  const d = window.document, $ = id => d.getElementById(id);
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  try {
    assert.equal($('notebook-trail').hidden, true, 'no trail before a link is followed');
    const link = [...d.querySelectorAll('#doc a.notebook-reference')].find(a => a.textContent === 'the three states');
    assert.equal(link.dataset.act, 'open-notebook');
    link.click(); await settle(20);
    assert.equal(messages.filter(m => m.type === 'reference').length, 0, 'no separate preview');
    assert.deepEqual(messages.filter(m => m.path?.startsWith('/api/linked')).map(m => m.path), ['/api/linked?path=ThreeState.lean']);
    assert.equal($('title').textContent, 'Three states');
    assert.equal($('location').textContent, 'Linked from Demo.lean · read-only');
    assert.equal($('location').hidden, false);
    assert.equal($('file-name').textContent, 'ThreeState.lean');
    assert.ok(d.body.classList.contains('glitnir-linked-view'));
    const trail = $('notebook-trail');
    assert.equal(trail.hidden, false);
    assert.deepEqual([...trail.querySelectorAll('.trail-crumbs li')].map(li => li.textContent), ['Demo.lean', 'ThreeState.lean']);
    assert.equal(trail.querySelector('[aria-current="page"]').textContent, 'ThreeState.lean');
    assert.equal(trail.querySelector('[data-act="notebook-back"]').disabled, false);
    assert.equal(trail.querySelector('[data-act="notebook-back"]').title, 'Back to Demo.lean');
    assert.equal(trail.querySelector('[data-act="notebook-forward"]').disabled, true);
    assert.match(trail.textContent, /Read-only · its own saved results · nothing is checked here/);
    // Its own saved results, and nothing that would act on it from here.
    assert.equal(d.querySelector('[data-claim="settled"] .pill').textContent, 'Kernel checked');
    assert.equal($('insp-title').textContent, 'settled');
    assert.match($('insp').textContent, /Open this notebook in its own preview to inspect its proof goals/);
    assert.equal(d.querySelectorAll('#insp [data-act="goal"], #doc .source-edit').length, 0);
    assert.equal($('check-project').hidden, true);
    assert.equal($('inspect-project').hidden, true);
    assert.match($('banner-text').textContent, /Read-only view of ThreeState\.lean/);
    assert.equal($('export-html').disabled, true);
    assert.match(d.querySelector('.view-cell').textContent, /own preview/);
    assert.equal(messages.filter(m => m.path?.startsWith('/api/view')).length, 0, 'nothing is drawn for it');
    // Live updates of the previewed notebook do not replace the view; polls read the linked notebook.
    const polled = messages.length;
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'sourceChanged'}}));
    await settle(300);
    await window.glitnirPoll();
    assert.equal($('title').textContent, 'Three states');
    assert.match($('live-status').textContent, /Demo\.lean changed on disk/);
    assert.ok(messages.slice(polled).some(m => m.path === '/api/linked?path=ThreeState.lean'));
    assert.equal(messages.slice(polled).filter(m => m.path === '/api/notebook').length, 0);
    // Editing here is refused; it belongs to the notebook's own preview.
    $('open-source').click();
    assert.equal(messages.filter(m => m.type === 'source').length, 0);
    assert.match($('load-error').textContent, /read-only here/);
    const own = trail.querySelector('a.notebook-own');
    assert.equal(own.textContent, 'Open in its own preview');
    own.click();
    assert.deepEqual(JSON.parse(JSON.stringify(messages.filter(m => m.type === 'reference'))), [{type: 'reference', module: 'ThreeState'}]);
    // Back, forward, and a link back to the previewed notebook.
    $('notebook-trail').querySelector('[data-act="notebook-back"]').click(); await settle(20);
    assert.equal($('title').textContent, 'Demo notebook');
    assert.equal($('location').textContent, '');
    assert.equal($('location').hidden, true);
    assert.ok(!d.body.classList.contains('glitnir-linked-view'));
    assert.equal($('notebook-trail').hidden, false, 'forward history stays');
    assert.equal($('notebook-trail').querySelector('[data-act="notebook-forward"]').title, 'Forward to ThreeState.lean');
    assert.equal($('export-html').disabled, false);
    $('notebook-trail').querySelector('[data-act="notebook-forward"]').click(); await settle(20);
    assert.equal($('title').textContent, 'Three states');
    d.querySelector('#doc a.notebook-reference[data-link=""]').click(); await settle(20);
    assert.equal($('title').textContent, 'Demo notebook');
    assert.deepEqual([...$('notebook-trail').querySelectorAll('.trail-crumbs li')].map(li => li.textContent), ['Demo.lean']);
    // A link that cannot be read returns here and says why.
    [...d.querySelectorAll('#doc a.notebook-reference')].find(a => a.textContent === 'a gone one').click(); await settle(30);
    assert.equal($('title').textContent, 'Demo notebook');
    assert.match($('load-error').textContent, /Gone\.lean could not be opened here: There is no such notebook\./);
    assert.equal($('notebook-trail').hidden, true, 'the unreadable notebook leaves no history entry');
    // Export of the previewed notebook is unchanged: the links are text.
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await $('export-html').onclick();
    const page = new JSDOM(html);
    try {
      assert.equal(page.window.document.querySelectorAll('a[href*="reference="], [data-act]').length, 0);
      assert.match(page.window.document.body.textContent, /the three states/);
    } finally { page.window.close(); }
  } finally { window.close(); }
});

test('a reveal from the editor returns from a linked notebook to the previewed one', async () => {
  const {main, linked} = linkedNotebooks();
  const window = await renderSnapshot(main, {onLinked: () => ({json: linked})});
  const d = window.document;
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  try {
    d.querySelector('#doc a.notebook-reference').click(); await settle(20);
    assert.equal(d.getElementById('title').textContent, 'Three states');
    assert.equal(d.querySelector('#insp [data-act="goal"]'), null, 'linked notebooks cannot start proof inspection');
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'revealCell', index: 3, sha256: main.sha256, line: 12, character: 0}}));
    await settle(30);
    assert.equal(d.getElementById('title').textContent, 'Demo notebook');
    assert.ok(!d.body.classList.contains('glitnir-linked-view'));
    assert.equal(d.getElementById('insp-title').textContent, 'k_pos');
  } finally { window.close(); }
});

test('proof results stay with their notebook, and review keys stay off for linked notebooks', async () => {
  const {main, linked} = linkedNotebooks();
  const messages = [];
  let trace = {status: 'idle', nodes: []};
  const window = await renderSnapshot(main, {onMessage: m => messages.push(m), onLinked: () => ({json: linked}), onProof: message => {
    if (message.path === '/api/proof/start') trace = goalTrace(main.sha256, {id: 'steps'});
    return trace;
  }});
  const d = window.document, $ = id => d.getElementById(id);
  const app = d.querySelector('.app');
  const key = k => app.dispatchEvent(new window.KeyboardEvent('keydown', {key: k, bubbles: true}));
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  try {
    d.querySelector('#doc a.notebook-reference').click(); await settle(20);
    $('notebook-trail').querySelector('[data-act="notebook-back"]').click(); await settle(20);
    d.querySelector('#doc .cellwrap[data-index="3"]').click();
    d.querySelector('#insp [data-act="goal"]').click(); await settle(30);
    assert.ok(d.querySelector('#insp .goal-results'));
    $('notebook-trail').querySelector('[data-act="notebook-forward"]').click(); await settle(30);
    assert.equal($('title').textContent, 'Three states');
    assert.equal(d.querySelector('#insp .goal-results'), null);
    const sent = messages.length;
    for (const k of ['t', 'e', 'n', 'p', 'c', 'r']) key(k);
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'reviewCommand', action: 'next'}}));
    await settle(30);
    assert.equal($('title').textContent, 'Three states', 'n and p do not reveal the previewed notebook');
    assert.deepEqual(messages.slice(sent).filter(m => m.type !== 'request' || !m.path.startsWith('/api/linked')), [], 'no edit, source, check or proof request');
    key('j');
    assert.equal($('insp-title').textContent, 'settled', 'the renderer’s own keys still work');
    key('?');
    assert.equal($('keys').hidden, false);
  } finally { window.close(); }
});

test('a linked notebook of another Lake project shows saved results as not compared', async () => {
  const {main, linked} = linkedNotebooks();
  linked.preview.linked.compared = false;
  linked.project_claims[0].current = null;
  const window = await renderSnapshot(main, {onLinked: () => ({json: linked})});
  const d = window.document, $ = id => d.getElementById(id);
  window.scrollTo = () => {};
  try {
    d.querySelector('#doc a.notebook-reference').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const card = d.querySelector('[data-claim="settled"]');
    assert.deepEqual([...card.querySelectorAll('.pill')].map(p => [p.textContent, p.dataset.tone]), [['Kernel checked', 'green'], ['Not compared', 'muted']]);
    assert.match(card.querySelector('.note-line[data-tone="muted"]').textContent, /not compared with this project’s environment/);
    assert.equal(card.querySelectorAll('.note-line[data-tone="amber"]').length, 0, 'not called out of date');
    assert.deepEqual([...d.querySelectorAll('#subline .stat')].map(s => s.textContent), ['1 kernel checked', '1 not compared']);
    assert.match($('banner-text').textContent, /not compared with this project’s environment because it belongs to another Lake project/);
    assert.match($('insp-sub').textContent, /not compared/);
  } finally { window.close(); }
});

test('unverified input provenance is named on cards, summaries and proof graphs', async () => {
  const snapshot = projectNotebook();
  const saved = snapshot.project_claims[0];
  saved.current = null;
  saved.input_verification_message = 'Build-input provenance is unavailable <unsafe>.';
  const window = await renderSnapshot(snapshot);
  try {
    const card = window.document.querySelector(`[data-claim="${saved.name}"]`);
    assert.match(card.textContent, /Inputs unverified/);
    const reason = window.document.getElementById('input-verification-reason');
    assert.match(reason.textContent, /Build-input provenance is unavailable <unsafe>/);
    assert.equal(reason.querySelector('unsafe'), null, 'the explanation is escaped');
    assert.match(window.document.getElementById('subline').textContent, /1 unverified/i);
    assert.doesNotMatch(card.textContent, /another Lake project/);
    const graph = window.glitnirWorkbench.claimGraphModel(snapshot);
    assert.match(window.glitnirWorkbench.graphStatusHTML(graph.byId.get(`local:${saved.name}`), true), /Inputs unverified/);
  } finally { window.close(); }
});

test('proof disclosure stays open and unverified cards stay stable during polling', async () => {
  const snapshot = projectNotebook();
  const reason = 'Lake build history unavailable.';
  for (const claim of snapshot.project_claims) {
    claim.current = null;
    claim.input_verification_message = reason;
  }
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document;
    const card = () => d.querySelector('#doc .project-claim');
    const proof = () => card().querySelector('.card-source details');
    const summary = proof().querySelector('summary');
    const styles = d.createElement('style');
    styles.textContent = readFileSync(path.resolve(__dirname, '../../dist/media/cards.css'), 'utf8');
    d.head.append(styles);
    const visible = () => [...proof().querySelectorAll('.show-proof,.hide-proof')]
      .filter(el => window.getComputedStyle(el).display !== 'none').map(el => el.textContent);
    assert.deepEqual(visible(), ['Show proof']);
    assert.match(summary.textContent, /4 lines/);
    summary.click();
    assert.ok(proof().open);
    const original = card().textContent;
    const detail = d.getElementById('input-verification-reason');
    assert.equal(detail.textContent, reason);
    snapshot.preview.freshness = {status: 'checking', message: 'Checking freshness in the background.'};
    for (const claim of snapshot.project_claims) claim.input_verification_message = snapshot.preview.freshness.message;
    await window.glitnirPoll();
    assert.equal(card().textContent, original);
    assert.ok(proof().open);
    assert.doesNotMatch(detail.textContent, /Lake build history/);
    snapshot.preview.freshness = {status: 'compared', message: 'Comparison completed.'};
    for (const claim of snapshot.project_claims) claim.input_verification_message = reason;
    await window.glitnirPoll();
    assert.equal(card().textContent, original);
    assert.equal(detail.textContent, reason);
    assert.deepEqual(visible(), ['Hide proof']);
    proof().querySelector('summary').click();
    assert.equal(proof().open, false);
    snapshot.project_claims[0].current = false;
    await window.glitnirPoll();
    assert.match(card().textContent, /Out of date/);
  } finally { window.close(); }
});

test('background freshness shows source immediately and settles only after comparison', async () => {
  const pending = projectNotebook();
  pending.preview.freshness = {status: 'checking', message: 'Checking freshness in the background.'};
  pending.project_claims[0].current = null;
  pending.project_claims[0].input_verification_message = pending.preview.freshness.message;
  let answer = pending;
  const window = await renderSnapshot(pending, {onNotebook: () => ({json: answer})});
  const $ = id => window.document.getElementById(id);
  try {
    assert.ok($('doc').textContent.length > 0);
    assert.equal($('doc').inert, false);
    assert.equal($('live-status').textContent, 'Comparing inputs with the last check…');
    assert.doesNotMatch($('subline').textContent, /unverified|not verified/i);
    assert.match($('doc').textContent, /Inputs unverified/);
    answer = projectNotebook();
    answer.preview.freshness = {status: 'compared', message: 'Freshness comparison completed.'};
    await window.glitnirPoll();
    assert.equal($('live-status').hidden, true);
    assert.doesNotMatch($('doc').textContent, /Inputs unverified/);
    answer = pending;
    await window.glitnirPoll();
    assert.match($('live-status').textContent, /Comparing inputs/);
    assert.equal($('doc').inert, false, 'periodic revalidation keeps reading available');
  } finally { window.close(); }
});

test('proof goals reuse a finished observation of the saved file and only cancel what they started', async () => {
  const snapshot = projectNotebook();
  const messages = [];
  let trace = goalTrace(snapshot.sha256, {id: 'earlier'});
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onProof: message => {
    if (message.path === '/api/proof/start') trace = {id: 'fresh', status: 'running', source_sha256: snapshot.sha256, message: 'Recording saved tactic goals', nodes: []};
    if (message.path === '/api/proof/cancel') trace = {...trace, status: 'cancelled'};
    return trace;
  }});
  const insp = window.document.getElementById('insp');
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  const starts = () => messages.filter(m => m.path === '/api/proof/start').length;
  try {
    insp.querySelector('[data-act="goal"]').click(); await settle(20);
    assert.equal(starts(), 0, 'a finished observation of this saved file is reused');
    assert.equal(insp.querySelector('[data-act="goal-picker"]').options.length, 4);
    // Refresh asks for a new recording.
    insp.querySelector('[data-act="goal"][data-refresh="true"]').click(); await settle(20);
    assert.equal(starts(), 1);
    window.document.querySelector('#run-activity [data-act="goal-cancel"]').click(); await settle(820);
    assert.equal(messages.filter(m => m.path === '/api/proof/cancel').length, 1, 'the inspector cancels its own run');
    assert.match(insp.textContent, /cancelled/);
    // After a dependency change an older finished observation is not reused.
    trace = goalTrace(snapshot.sha256, {id: 'before-change'});
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'environmentChanged'}}));
    insp.querySelector('[data-act="goal"]').click(); await settle(20);
    assert.equal(starts(), 2);
    // An existing run is joined, and Cancel only stops following it.
    trace = {id: 'steps', status: 'running', source_sha256: snapshot.sha256, message: 'Resolving project environment', nodes: []};
    await settle(820);
    assert.match(insp.textContent, /Another proof observation replaced this one/);
    insp.querySelector('[data-act="goal"]').click(); await settle(20);
    assert.match(window.document.getElementById('run-activity').textContent, /Resolving project environment/, 'joined');
    window.document.querySelector('#run-activity [data-act="goal-cancel"]').click(); await settle(20);
    assert.equal(messages.filter(m => m.path === '/api/proof/cancel').length, 1, 'a joined run is not cancelled');
    assert.match(insp.querySelector('.goal-section').textContent, /Stopped following the recording/);
    assert.equal(trace.status, 'running');
  } finally { window.close(); }
});

// The shortcut rows of a help dialog: the chips of each key column and its description.
const shortcutRows = d => [...d.querySelectorAll('#keys-groups dt')].map(dt => ({keys: [...dt.querySelectorAll('kbd')].map(k => k.textContent), text: dt.nextElementSibling.textContent}));
// The keys a page acts on: each handled key is default-prevented.
function handledKeys(window) {
  const app = window.document.querySelector('.app');
  window.HTMLElement.prototype.scrollIntoView = () => {};
  return [...'abcdefghijklmnopqrstuvwxyz?'].filter(key => {
    const event = new window.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true});
    app.dispatchEvent(event);
    if (!window.document.getElementById('keys').hidden) window.document.getElementById('keys-close').click();
    return event.defaultPrevented;
  });
}

test('every shortcut listing comes from one list that matches the keys that work', async () => {
  const media = path.resolve(__dirname, '../../dist/media');
  assert.doesNotMatch(readFileSync(path.join(media, 'index.html'), 'utf8'), /<kbd>[a-z]<\/kbd>/, 'no hand-written key list in the page');
  assert.doesNotMatch(readFileSync(path.join(media, 'review.js'), 'utf8'), /shortcuts\s*=\s*\[/, 'the review layer keeps no list of its own');
  const {commands} = require('../../package.json').contributes;
  assert.ok(commands.every(({command}) => !['glitnir.reviewProof', 'glitnir.reviewClaims'].includes(command)));
  const guide = readFileSync(path.resolve(__dirname, '../../docs/guide.md'), 'utf8');
  const table = guide.slice(guide.indexOf('<!-- shortcuts:start'), guide.indexOf('<!-- shortcuts:end -->'));
  const documented = table.split('\n').filter(line => line.startsWith('| `')).map(line => {
    const [keys, text] = line.slice(2, -2).split(' | ');
    return {keys: [...keys.matchAll(/`([^`]+)`/g)].map(m => m[1]), text};
  });
  const host = await renderSnapshot(projectNotebook());
  try {
    const d = host.document;
    // Unsaved source keeps the keys from checking or recording anything.
    host.dispatchEvent(new host.MessageEvent('message', {data: {type: 'editorState', dirty: true}}));
    const rows = shortcutRows(d);
    assert.deepEqual(rows.map(r => r.text), documented.map(r => r.text), 'the guide table says what the preview says');
    rows.forEach((row, i) => assert.ok(documented[i].keys.join(' ').includes(row.keys.join(' ')), `guide keys for ${row.keys}`));
    const listed = rows.flatMap(r => r.keys).filter(k => /^[a-z?]$/.test(k)).sort();
    assert.deepEqual(listed, ['?', 'e', 'g', 'i', 'j', 'k', 'n', 'p', 'r', 's']);
    assert.deepEqual(handledKeys(host).sort(), listed, 'the editor preview acts on exactly the listed keys');
    assert.equal(d.querySelector('.rail [aria-label="Keyboard shortcuts"]'), null);
    assert.equal(d.getElementById('key-hints'), null);
  } finally { host.close(); }
  const browser = await renderSnapshot(projectNotebook(), {browser: (url, options) => options?.method === 'POST' ? {ok: false, status: 409, json: async () => ({error: 'test'})} : {ok: true, json: async () => projectNotebook()}});
  try {
    const rows = shortcutRows(browser.document);
    const listed = rows.flatMap(r => r.keys).filter(k => /^[a-z?]$/.test(k)).sort();
    assert.deepEqual(listed, ['?', 'g', 'i', 'j', 'k', 'r', 's'], 'outside the editor only the renderer’s own keys are listed');
    assert.deepEqual(handledKeys(browser).sort(), listed);
    assert.equal(rows.find(r => r.keys[0] === 'r').text, 'Check the saved file through the selected claim');
  } finally { browser.close(); }
});

test('the shortcuts dialog is a two-column list of key chips and descriptions, in groups', async () => {
  const window = await renderSnapshot(projectNotebook());
  const d = window.document;
  try {
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'reviewCommand', action: 'help'}}));
    assert.equal(d.getElementById('keys').hidden, false);
    assert.deepEqual([...d.querySelectorAll('.keys-group .label')].map(h => h.textContent), ['Navigate', 'View', 'Check and edit', 'General']);
    assert.ok(d.getElementById('keys-intro').textContent.length < 120, 'a short introduction');
    for (const dt of d.querySelectorAll('.keys-group dt')) {
      assert.ok(dt.querySelector('kbd'));
      for (const kbd of dt.querySelectorAll('kbd')) assert.doesNotMatch(kbd.textContent, /\s|\//, 'one key per chip');
      assert.equal(dt.textContent.replace(/\s+/g, ' ').trim(), [...dt.querySelectorAll('kbd')].map(k => k.textContent).join(dt.textContent.includes('then') ? ' then ' : ' '), 'only chips in the key column');
    }
    assert.ok(d.querySelector('#keys-foot #review-letter-keys'), 'the editor’s setting sits in the footer');
    assert.ok(d.querySelector('#keys-foot #keys-close'));
  } finally { window.close(); }
  const css = readFileSync(path.resolve(__dirname, '../../dist/media/app.css'), 'utf8');
  assert.match(css, /\.keys-dialog\{width:min\(600px,100%\)/, 'a sensible width that shrinks on a phone');
  assert.match(css, /\.keys-group dl\{display:grid;grid-template-columns:minmax\(92px,max-content\) minmax\(0,1fr\)/, 'keys sized to content, descriptions take the rest');
  assert.match(css, /\.keys-group dt\{white-space:nowrap\}/);
  assert.match(css, /\.dialog\{[^}]*max-height:100%;overflow:auto\}/, 'a tall dialog scrolls instead of leaving the screen');
  const rules = css.match(/\.keys-[^{]*\{[^}]*\}/g).join('');
  assert.doesNotMatch(rules, /#[0-9a-f]{3,6}\b|rgb\(/i, 'dialog colours come from the theme tokens, light and dark');
});

test('the contents keep long claim names inside the rail and their status dots in one column', async () => {
  const snapshot = projectNotebook({current: false});
  snapshot.cells[4] = {...snapshot.cells[4], text: snapshot.cells[4].text.replace('theorem floor', 'theorem energy_rate_nonpositive'), claim: 'Demo.energy_rate_nonpositive'};
  snapshot.project_claims[1].name = 'Demo.energy_rate_nonpositive';
  const window = await renderSnapshot(snapshot);
  try {
    const entries = [...window.document.querySelectorAll('#outline button[data-act="goto"]')];
    assert.deepEqual(entries.map(b => b.title), ['Demo.k_pos', 'Demo.energy_rate_nonpositive'], 'the full name on hover');
    const name = entries[1].querySelector('.o-claim');
    assert.equal(name.textContent, 'energy_rate_nonpositive');
    assert.equal(name.innerHTML, 'energy_<wbr>rate_<wbr>nonpositive', 'a long name wraps at its parts');
    assert.ok(entries.every(b => b.lastElementChild.matches('.dot')), 'the dot ends each entry');
  } finally { window.close(); }
  const css = readFileSync(path.resolve(__dirname, '../../dist/media/app.css'), 'utf8');
  assert.match(css, /\.rail li button\{width:100%;display:grid;grid-template-columns:minmax\(0,1fr\) 8px;/, 'names shrink, dots keep a column');
  assert.match(css, /\.rail \.o-claim\{[^}]*min-width:0;overflow-wrap:anywhere\}/);
  assert.match(css, /\.rail\{[^}]*padding:18px 14px 18px 14px;/, 'the same space on both sides of the contents');
});

test('reading mode hides review navigation across polls and restores the current item', async () => {
  const snapshot = projectNotebook({current: false});
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    const style = d.createElement('style');
    style.textContent = readFileSync(path.resolve(__dirname, '../media/preview.css'), 'utf8');
    d.head.append(style);
    w.HTMLElement.prototype.scrollIntoView = () => {};
    const bar = d.querySelector('.live-bar');
    const toggle = d.getElementById('reading-mode');
    const position = d.getElementById('review-position');
    d.getElementById('next-unresolved').click();
    assert.equal(position.textContent, 'Item 1 of 1');
    toggle.click();
    assert.equal(w.getComputedStyle(bar).display, 'none');
    await w.glitnirPoll();
    assert.equal(w.getComputedStyle(bar).display, 'none');
    toggle.click();
    assert.notEqual(w.getComputedStyle(bar).display, 'none');
    assert.equal(position.textContent, 'Item 1 of 1');
  } finally { w.close(); }
});

test('n and p step through the project claims that need attention, and steps in Proof steps', async () => {
  const sha = 'a'.repeat(64);
  const names = ['fine', 'stale', 'sorry', 'axioms', 'carried', 'later'];
  const cells = [{index: 0, kind: 'source', start: 1, end: 1, text: 'import Mathlib\n'}];
  names.forEach((name, i) => cells.push({index: i + 1, kind: 'source', start: i * 3 + 2, end: i * 3 + 4, text: `theorem ${name} : True := by\n  trivial\n\n`, claim: name}));
  cells.push({index: 7, kind: 'source', start: 20, end: 21, text: 'theorem broken : False := by\n  simp\n'});
  const saved = (name, i, fields) => ({name, start_line: i * 3 + 2, end_line: i * 3 + 3, status: 'checked', current: true, axioms: [], ...fields});
  const snapshot = {file: 'Review.lean', sha256: sha, checking: [], check_errors: {}, claims: [], links: [], revisions: [], assets: [], cells, views: [], evidence: [], decisions: [],
    project_claims: [saved('fine', 0), saved('stale', 1, {current: false}), saved('sorry', 2, {status: 'admitted'}), saved('axioms', 3, {status: 'assumptions'}), saved('carried', 4, {not_rechecked: true}), saved('later', 5)],
    project_non_claims: [], project_withheld: {from_line: 20, message: 'unsolved goals'}, references: [],
    preview: {mode: 'project', notice: 'Saved-source preview.', check: null, project: {kind: 'lake', root: '/p', toolchain: 't'}}};
  const node = (id, line, text) => ({id, parent: null, text, range: {start: {line, character: 2}, end: {line, character: 9}}, before: ['⊢ True'], after: []});
  const messages = [];
  const window = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onProof: message => ['/api/proof/start', '/api/proof/trace'].includes(message.path)
    ? {id: 'steps', status: 'ready', source_sha256: sha, nodes: [node(0, 6, 'trivial'), node(1, 9, 'trivial'), node(2, 10, 'simp')]} : {}});
  const d = window.document, $ = id => d.getElementById(id), app = d.querySelector('.app');
  const key = k => app.dispatchEvent(new window.KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true}));
  const revealed = () => d.querySelector('.source-selected')?.dataset.index;
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    assert.equal($('next-unresolved').hidden, false, 'Next and Previous show in Claims');
    assert.equal($('review-position').textContent, '');
    assert.equal($('review-queue-summary').textContent, 'Needs review · 5 items');
    assert.deepEqual([...d.querySelectorAll('#review-items .review-item-reason')].map(el => el.textContent), ['Out of date', 'Contains sorry', 'Additional assumptions', 'Not rechecked', 'Checking stopped: unsolved goals']);
    assert.equal($('review-position').parentElement, $('review-previous').parentElement);
    $('review-queue').open = true;
    const jump = $('review-items').querySelectorAll('button')[1];
    jump.focus();
    for (const key of ['n','p','t','j']) jump.dispatchEvent(new window.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
    assert.equal(revealed(), undefined, 'jump-list keys do not navigate');
    jump.click(); await settle();
    assert.equal(revealed(), '3', 'jump directly to the named review item');
    assert.equal($('review-position').textContent, 'Item 2 of 5');
    assert.equal($('review-queue').open, false);
    assert.equal(d.activeElement, $('review-queue-summary'), 'focus returns to the jump-list trigger');
    key('p'); await settle();
    const visited = [revealed()];
    for (let i = 0; i < 5; i++) { key('n'); await settle(); visited.push(revealed()); }
    assert.deepEqual(visited, ['2', '3', '4', '5', '7', '7'], 'out of date, sorry, assumptions, not rechecked, then where checking stopped; no wrap');
    assert.equal($('review-position').textContent, 'Item 5 of 5');
    key('p'); await settle();
    assert.equal(revealed(), '5');
    assert.equal($('insp-title').textContent, 'carried', 'the renderer selects the claim n and p reach');
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'reviewCommand', action: 'previous'}})); await settle();
    assert.equal(revealed(), '4', 'the Previous Review Item command steps too');
    $('review-previous').click(); await settle();
    assert.equal(revealed(), '3');
    key('n'); await settle();
    assert.equal(revealed(), '4', 'n continues from the claim');
    assert.equal(messages.filter(m => m.method === 'POST').length, 0, 'stepping never starts a check');
    // A check stopped on request, or an older file's stop, is not a failure to review.
    snapshot.project_withheld = {from_line: 20, through_line: 19, message: 'Checked through line 19 on request'};
    await window.glitnirPoll(); await settle();
    assert.equal($('review-position').textContent, 'Item 3 of 4');
    $('review-previous').focus();
    snapshot.project_withheld = {from_line: 20, message: 'unsolved goals', stale: true};
    snapshot.project_claims.forEach(c => { c.status = 'checked'; c.current = true; delete c.not_rechecked; });
    await window.glitnirPoll(); await settle();
    assert.equal($('review-position').textContent, '');
    assert.equal($('review-position').hidden, true);
    assert.equal($('next-unresolved').disabled, true);
    assert.equal(d.querySelector('.review-nav').hidden, true, 'empty queues have no review toolbar');
    assert.equal(d.activeElement, d.querySelector('[data-mode="doc"]'), 'focus leaves disappearing controls');
  } finally { window.close(); }
});

test('n and p never act in a linked, read-only notebook', async () => {
  const {main, linked} = linkedNotebooks();
  const messages = [];
  const window = await renderSnapshot(main, {onMessage: m => messages.push(m), onLinked: () => ({json: linked})});
  const d = window.document, $ = id => d.getElementById(id), app = d.querySelector('.app');
  const key = k => app.dispatchEvent(new window.KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true}));
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  try {
    key('n'); await settle();
    assert.equal(d.querySelector('.source-selected')?.dataset.index, '4', 'n reaches the claim containing sorry in the previewed notebook');
    d.querySelector('#doc a.notebook-reference').click(); await settle();
    assert.equal($('title').textContent, 'Three states');
    const sent = messages.length;
    key('n'); key('p');
    $('review-previous').click(); $('next-unresolved').click();
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'reviewCommand', action: 'next'}}));
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'reviewCommand', action: 'previous'}}));
    await settle();
    assert.equal($('title').textContent, 'Three states', 'still the linked notebook');
    assert.ok(d.body.classList.contains('glitnir-linked-view'));
    assert.deepEqual(messages.slice(sent).filter(m => m.type !== 'request' || !m.path.startsWith('/api/linked')), []);
  } finally { window.close(); }
});

test('saved results shown as recorded get their own banner state and never read as current', async () => {
  const claimText = 'theorem t : True := by\n  trivial\n';
  const recordedSnapshot = recorded => evidenceSnapshot(claimText + EVIDENCE_TEXT, [evidenceEntry({cell: 1, line: 4, status: 'current', unavailable: null, snapshot: evidenceBody()})], {
    cells: [{index: 0, kind: 'source', start: 1, end: 2, text: claimText, claim: 't'}, {index: 1, kind: 'source', start: 3, end: 4, text: EVIDENCE_TEXT}],
    project_claims: [{name: 't', status: 'checked', current: true, axioms: [], start_line: 1, end_line: 2}],
    preview: {mode: 'project', project: {kind: 'lake', root: '/p', toolchain: 't'}, ...(recorded
      ? {recorded: true, notice: 'Saved results, shown as recorded. Each result is shown as its check last saved it, compared only with this saved source and not with the reader\'s Lean environment. Nothing was checked or run to show it.'}
      : {notice: 'Saved-source preview.'})}});
  let window = await renderSnapshot(recordedSnapshot(true), {katex: true});
  try {
    const $ = id => window.document.getElementById(id);
    assert.ok($('banner').classList.contains('recorded'));
    assert.equal($('banner').dataset.state, 'recorded');
    assert.match($('banner-text').textContent, /^Saved results, shown as recorded\. .*not with the reader's Lean environment/);
    assert.equal($('check-project').hidden, true, 'nothing checks saved results shown as recorded');
    assert.equal($('inspect-project').hidden, true);
    const card = window.document.querySelector('#doc .evidence');
    assert.deepEqual([card.querySelector('.pill').textContent, card.querySelector('.pill').dataset.tone], ['As recorded', 'muted']);
    assert.equal(window.document.querySelector('[data-act="evidence-run"], [data-act="check-through"]'), null);
    assert.doesNotMatch($('doc').textContent, /\bCurrent\b|Out of date/);
    assert.match($('insp-sub').textContent, /as recorded/);
    assert.doesNotMatch($('insp').textContent, /\bcurrent\b/);
    // Each current-as-recorded claim says so: card, inspector and contents.
    const claimCard = window.document.querySelector('#doc .project-claim .claim');
    assert.equal(claimCard.dataset.tone, 'muted');
    assert.deepEqual([...claimCard.querySelectorAll('.claim-head .pill')].map(pill => [pill.textContent, pill.dataset.tone]).at(-1), ['As recorded', 'muted']);
    assert.match($('insp-sub').textContent, / · as recorded$/);
    const dot = $('outline').querySelector('.dot');
    assert.equal(dot.dataset.tone, 'muted');
    assert.match(dot.title, / · as recorded$/);
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await $('export-html').onclick();
    assert.ok(html, $('load-error').textContent);
    const page = new JSDOM(html);
    try {
      const heading = page.window.document.querySelector('.snapshot');
      assert.ok(heading.classList.contains('recorded'));
      assert.match(heading.textContent, /Saved results, shown as recorded\. .* This static page does not check or update results\.$/);
      assert.equal(page.window.document.querySelector('.evidence .pill').textContent, 'As recorded');
    } finally { page.window.close(); }
  } finally { window.close(); }
  window = await renderSnapshot(recordedSnapshot(false));
  try {
    assert.equal(window.document.getElementById('banner').classList.contains('recorded'), false);
    assert.equal(window.document.getElementById('banner').dataset.state, '');
    assert.equal(window.document.querySelector('#doc .evidence .pill').textContent, 'Current');
    assert.ok(window.document.querySelector('[data-act="evidence-run"]'), 'the editor preview can run it');
    const claimCard = window.document.querySelector('#doc .project-claim .claim');
    assert.notEqual(claimCard.dataset.tone, 'muted');
    assert.doesNotMatch(claimCard.querySelector('.claim-head').textContent, /As recorded/);
    assert.doesNotMatch(window.document.getElementById('insp-sub').textContent, /recorded/);
  } finally { window.close(); }
});

// A project notebook with one saved claim, an evidence card, a decision candidate
// the kernel checked and a view: every place a Lean command could start.
const LEAN_MESSAGE = 'This project uses Lean 4.31.0. Glitnir checks Lean 4.35.0, so checking, proof steps, views, evidence and decisions are off; reading works as usual.';
function leanSupportNotebook({lean, recorded = false, toolchainError = null} = {}) {
  const claimText = 'theorem t : True := by\n  trivial\n';
  const rest = 'def M := 1\n-- @evidence simulate M (h := 1/10)\n-- @decide band : entailment x : x > 0 |- x >= 0\n-- @view circuit c\n';
  const files = toolchainError ? {'lean-toolchain': {error: toolchainError}} : {};
  return evidenceSnapshot(claimText + rest, [evidenceEntry({cell: 1, line: 4, status: 'current', unavailable: null, snapshot: evidenceBody()})], {
    cells: [{index: 0, kind: 'source', start: 1, end: 2, text: claimText, claim: 't'}, {index: 1, kind: 'source', start: 3, end: 6, text: rest}],
    project_claims: [{name: 't', status: 'checked', current: false, axioms: [], start_line: 1, end_line: 2}],
    decisions: [servedDecision({cell: 1, line: 5, end_line: 5, status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification()})],
    views: [{cell: 1, line: 6, kind: 'circuit', name: 'c', using: [], error: ''}],
    directive_providers: {evidence: ['simulate'], decide: ['entailment']},
    preview: {mode: 'project', notice: recorded ? 'Saved results, shown as recorded.' : 'Saved-source preview.', ...(recorded ? {recorded: true} : {}),
      project: {kind: 'lake', root: '/p', toolchain: 'leanprover/lean4:v4.31.0', files}, ...(lean ? {lean} : {})}});
}
const UNSUPPORTED = {supported: false, declared: 'leanprover/lean4:v4.31.0', toolchain: 'leanprover/lean4:v4.35.0', message: LEAN_MESSAGE};
const SUPPORTED = {supported: true, declared: 'leanprover/lean4:v4.35.0', toolchain: 'leanprover/lean4:v4.35.0', message: null};
const RUN_CONTROLS = '[data-act="evidence-run"], [data-act="decision-run"], [data-act="accept"], [data-act="check-through"], [data-act="goal"], [data-act="view-retry"]';

test('a project on another Lean version shows one banner, no enabled Lean control and no view request', async () => {
  const messages = [];
  const window = await renderSnapshot(leanSupportNotebook({lean: UNSUPPORTED}), {onMessage: m => messages.push(m), onView: () => ({svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'})});
  try {
    const d = window.document, $ = id => d.getElementById(id);
    assert.equal($('lean-unsupported').hidden, false);
    assert.equal($('lean-unsupported').dataset.tone, 'amber');
    assert.equal($('lean-unsupported-text').textContent, LEAN_MESSAGE);
    assert.equal($('check-project').hidden, true);
    assert.equal($('inspect-project').hidden, true);
    assert.equal(d.querySelectorAll(`#doc ${RUN_CONTROLS.split(', ').join(', #doc ')}, #insp [data-act="goal"], #insp [data-act="check-through"]`).length, 0, 'no Lean control is offered');
    assert.match(d.querySelector('#doc .view-cell').textContent, /Views need Lean 4\.35\.0\./);
    assert.equal(messages.filter(m => m.path?.startsWith('/api/view')).length, 0, 'nothing is drawn');
    // The saved result still reads, out of date.
    assert.deepEqual([...d.querySelectorAll('#doc .project-claim .claim-head .pill')].map(p => p.textContent), ['Kernel checked', 'Out of date']);
    assert.ok(d.querySelector('#doc .evidence .evidence-series, #doc .evidence'), 'the saved evidence stays');
    assert.match(d.querySelector('#doc .decision').textContent, /band/);
  } finally { window.close(); }
});

test('the unsupported-version banner shows the message verbatim, read errors included, and escapes everything', async () => {
  const hostile = {...UNSUPPORTED, message: 'This project\'s lean-toolchain could not be read: cannot read <i>it</i>. <b>x</b> Glitnir checks Lean 4.35.0.'};
  const snapshot = leanSupportNotebook({lean: hostile, toolchainError: 'cannot read <i>it</i>'});
  const window = await renderSnapshot(snapshot);
  try {
    const banner = window.document.getElementById('lean-unsupported');
    assert.equal(banner.querySelector('#lean-unsupported-text').textContent, hostile.message);
    assert.equal(banner.querySelector('b, i'), null);
  } finally { window.close(); }
});

test('a view card names the version from the snapshot, not a fixed one', async () => {
  const window = await renderSnapshot(leanSupportNotebook({lean: {...UNSUPPORTED, toolchain: 'leanprover/lean4:v4.40.2'}}));
  try {
    assert.match(window.document.querySelector('#doc .view-cell').textContent, /Views need Lean 4\.40\.2\./);
  } finally { window.close(); }
});

test('a supported project shows no Lean banner and keeps its controls', async () => {
  const messages = [];
  const window = await renderSnapshot(leanSupportNotebook({lean: SUPPORTED}), {onMessage: m => messages.push(m), onView: () => ({svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'})});
  try {
    const d = window.document, $ = id => d.getElementById(id);
    assert.equal($('lean-unsupported').hidden, true);
    assert.equal($('check-project').hidden, false);
    assert.equal($('inspect-project').hidden, false);
    for (const act of ['evidence-run', 'decision-run', 'accept']) assert.ok(d.querySelector(`#doc [data-act="${act}"]`), act);
    assert.ok(d.querySelector('#insp [data-act="check-through"]'));
    assert.equal(messages.filter(m => m.path?.startsWith('/api/view')).length, 1);
  } finally { window.close(); }
});

test('saved results shown as recorded never show the Lean banner, even when the snapshot carries lean.supported false', async () => {
  const window = await renderSnapshot(leanSupportNotebook({lean: UNSUPPORTED, recorded: true}));
  try {
    const d = window.document;
    assert.equal(d.getElementById('lean-unsupported').hidden, true);
    assert.doesNotMatch(d.body.textContent, /Glitnir checks Lean/);
    assert.equal(d.querySelector(`#doc ${RUN_CONTROLS.split(', ').join(', #doc ')}`), null);
  } finally { window.close(); }
});

test('a recorded static page of an unsupported project still asks for the saved drawing', async () => {
  const asked = [];
  const window = await renderSnapshot(leanSupportNotebook({lean: UNSUPPORTED, recorded: true}), {onView: path => { asked.push(path); return {svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'}; }});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(asked.length, 1);
    assert.ok(window.document.querySelector('#doc .view-cell img'));
    assert.doesNotMatch(window.document.querySelector('#doc .view-cell').textContent, /Views need Lean/);
  } finally { window.close(); }
});

test('nothing under the Lean banner asks to check or run again', async () => {
  const stale = lean => {
    const snapshot = leanSupportNotebook({lean});
    snapshot.evidence[0].status = 'stale';
    snapshot.decisions[0].status = 'stale';
    return snapshot;
  };
  const prompts = /Check the saved file|Run it again|Check this file explicitly/;
  let window = await renderSnapshot(stale(SUPPORTED));
  try {
    const d = window.document;
    // A supported project still says how to update them.
    assert.match(d.getElementById('doc').textContent, /Check the saved file to update it/);
    assert.match(d.getElementById('doc').textContent, /Run it again to update it/);
  } finally { window.close(); }
  window = await renderSnapshot(stale(UNSUPPORTED));
  try {
    const d = window.document;
    const doc = d.getElementById('doc').textContent;
    assert.match(doc, /Out of date: the saved source above this claim or its environment changed since it was checked\./);
    assert.match(doc, /Out of date: the source or its environment changed since this run\./);
    assert.match(doc, /Out of date: the source through this directive or its environment changed since this run\./);
    for (const id of ['doc', 'banner-text', 'insp']) assert.doesNotMatch(d.getElementById(id).textContent, prompts, id);
    assert.doesNotMatch(d.getElementById('project-context').textContent, /Saved-source preview\./);
    assert.match(d.getElementById('project-context').textContent, /Project:/);
  } finally { window.close(); }
  const empty = leanSupportNotebook({lean: UNSUPPORTED});
  empty.project_claims = [];
  window = await renderSnapshot(empty);
  try {
    assert.equal(window.document.getElementById('insp').textContent, 'No claim of this file has a saved result.');
  } finally { window.close(); }
});

test('a linked notebook in another project shows its own project\'s Lean banner', async () => {
  const navigate = async (main, linked) => {
    const window = await renderSnapshot(main, {onLinked: path => (path === '/api/linked?path=ThreeState.lean' ? {json: linked} : undefined)});
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.scrollTo = () => {};
    const d = window.document, $ = id => d.getElementById(id);
    const banner = () => ($('lean-unsupported').hidden ? null : $('lean-unsupported-text').textContent);
    const before = banner();
    [...d.querySelectorAll('#doc a.notebook-reference')].find(a => a.textContent === 'the three states').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(d.body.classList.contains('glitnir-linked-view'));
    const inLinked = banner();
    $('notebook-trail').querySelector('[data-act="notebook-back"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const after = banner();
    window.close();
    return [before, inLinked, after];
  };
  const other = {...UNSUPPORTED, declared: 'leanprover/lean4:v4.32.1', message: LEAN_MESSAGE.replace('4.31.0', '4.32.1')};
  const pair = (mainLean, linkedLean) => {
    const {main, linked} = linkedNotebooks();
    main.preview.lean = mainLean;
    linked.preview = {...linked.preview, project: {kind: 'lake', root: '/q', toolchain: linkedLean.declared}, linked: {...linked.preview.linked, compared: false}, lean: linkedLean};
    return [main, linked];
  };
  // Supported here, another version there: only the linked notebook shows a banner.
  assert.deepEqual(await navigate(...pair(SUPPORTED, other)), [null, other.message, null]);
  // Another version here, supported there: the banner goes with this notebook.
  assert.deepEqual(await navigate(...pair(UNSUPPORTED, SUPPORTED)), [LEAN_MESSAGE, null, LEAN_MESSAGE]);
  // Two unsupported projects each name their own version.
  assert.deepEqual(await navigate(...pair(UNSUPPORTED, other)), [LEAN_MESSAGE, other.message, LEAN_MESSAGE]);
});

test('the evidence and decision run handlers are inert on an unsupported project', async () => {
  const messages = [];
  const window = await renderSnapshot(leanSupportNotebook({lean: UNSUPPORTED}), {onMessage: m => messages.push(m)});
  try {
    const d = window.document;
    for (const act of ['evidence-run', 'decision-run']) {
      const b = d.createElement('button');
      b.dataset.act = act; b.dataset.line = '4'; b.dataset.sha = 'a'.repeat(64);
      d.getElementById('doc').append(b); b.click();
    }
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(messages.filter(m => /^\/api\/(evidence|decide)\//.test(m.path || '')), []);
  } finally { window.close(); }
});

test('the rendered workbench is pinned by a fixture', async () => {
  // The clock and scrolling are the only things a render could depend on besides its snapshot.
  const fixed = window => {
    window.Date.prototype.toLocaleTimeString = function () { return this.toISOString().slice(11, 19); };
    window.HTMLElement.prototype.scrollIntoView = () => {};
  };
  const pictured = illustrated('# Pictured\n\n![Plot](assets/p.png)', [{path: 'assets/p.png', status: 'ok', sha256: 'b'.repeat(64)}]);
  const picture = async (url, options, page) => url.startsWith('/asset?')
    ? {ok: true, status: 200, blob: async () => new page.Blob([Buffer.from('PNG')], {type: 'image/png'})}
    : {ok: true, json: async () => pictured};
  const viewed = {file: 'A.lean', sha256: 'b'.repeat(64), checking: [], check_errors: {}, claims: [], links: [],
    cells: [{index: 0, kind: 'source', start: 1, end: 3, text: 'theorem t : True := by\n  -- @view circuit c\n  trivial\n', claim: 't'}],
    project_claims: [{name: 't', status: 'checked', current: true, axioms: [], start_line: 1, end_line: 3}],
    views: [{cell: 0, line: 2, kind: 'circuit', name: 'c', using: [], error: ''}],
    preview: {mode: 'project', notice: 'Saved-source preview.', project: {kind: 'lake', root: '/p', toolchain: 't'}}};
  const drawing = async url => ({ok: true, json: async () => url.startsWith('/api/view?') ? {svg: '<svg xmlns="http://www.w3.org/2000/svg"/>'} : viewed});
  const renders = async () => {
    const parts = [];
    for (const [snapshot, act, fetch] of [
      [projectNotebook({current: false}), d => d.querySelector('[data-mode="source"]').click()],
      [projectNotebook(), null],
      [evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'current', snapshot: evidenceBody()})]), null],
      [decisionSnapshot(DECISION_TEXT, [servedDecision({status: 'candidate', outcome: decisionOutcome(), verification: checkedVerification()})]), null],
      [pictured, null, picture],
      [viewed, null, drawing],
      [evidenceSnapshot(EVIDENCE_TEXT, [evidenceEntry({status: 'failed', run_error: 'crashed', failure: evidenceFailure()})]), null],
    ]) {
      const window = await renderSnapshot(snapshot, {browser: fetch || true, katex: true, onWindow: fixed});
      await new Promise(resolve => setTimeout(resolve, 60));
      // What the page shows, not how it is loaded: its own script tags are not pinned.
      const shown = () => window.document.body.innerHTML.replace(/<script src="\/[^"]*"><\/script>\n?|<!-- (?:host|extension) scripts -->\n?/g, '');
      try {
        parts.push(shown());
        if (act) { act(window.document); parts.push(shown()); }
      } finally { window.close(); }
    }
    return parts.join('\n<!-- next -->\n');
  };
  const html = await renders();
  assert.equal(await renders(), html, 'rendering is deterministic');
  const fixture = path.join(__dirname, 'fixtures', 'workbench.html');
  if (process.env.UPDATE_FIXTURES) writeFileSync(fixture, html);
  assert.equal(html, readFileSync(fixture, 'utf8'), 'the rendered page differs from extension/test/fixtures/workbench.html; set UPDATE_FIXTURES=1 only for a deliberate renderer change');
});

for (const kind of ['definition', 'constructor', 'unavailable']) {
  test(`named proposition cards explain the ${kind} display bound and retain freshness`, async () => {
    const snapshot = projectNotebook({current: false});
    snapshot.project_claims[0].statement_expansion = {text: '∀ n : Nat, Inner n ∧ True <img src=x>', kind, truncated: true};
    snapshot.project_claims[0].current = false;
    const window = await renderSnapshot(snapshot, {katex: true});
    try {
      const d = window.document, card = d.querySelector('.project-claim');
      const expansion = card.querySelector('.statement-expansion');
      assert.match(expansion.textContent, /display only/i);
      assert.match(expansion.textContent, /shortened/i);
      assert.match(expansion.textContent, kind === 'unavailable' ? /unavailable/i : kind === 'constructor' ? /constructor/i : /one definition/i);
      assert.equal(expansion.querySelectorAll('img').length, 0);
      assert.match(card.textContent, /Out of date/);
      assert.equal(d.querySelectorAll('.statement-expansion').length, 1);
      let html;
      window.glitnirHost.saveHTML = async value => { html = value; };
      await d.getElementById('export-html').onclick();
      const page = new JSDOM(html);
      try { assert.match(page.window.document.querySelector('.statement-expansion').textContent, /display only/i); }
      finally { page.window.close(); }
    } finally { window.close(); }
  });
}

test('consecutive print commands fold with a single edit range', async () => {
  const snapshot = projectNotebook(), messages = [];
  const text = 'namespace Demo\n#print axioms Demo.first\n#print axioms Demo.second\n\nend Demo\n';
  snapshot.cells = [{index: 0, kind: 'source', start: 1, end: 5, text}];
  snapshot.project_claims = [];
  const w = await renderSnapshot(snapshot, {onMessage: message => messages.push(message)});
  try {
    const fold = w.document.querySelector('#doc details.print-fold');
    assert.ok(fold);
    assert.equal(fold.open, false);
    assert.match(fold.querySelector('summary').textContent, /2 #print commands/);
    assert.equal(fold.querySelector('pre').textContent, '#print axioms Demo.first\n#print axioms Demo.second');
    const edits = fold.querySelectorAll('.source-edit');
    assert.equal(edits.length, 1);
    edits[0].click();
    assert.deepEqual(JSON.parse(JSON.stringify(messages.at(-1))), {type: 'source', index: 0, sha256: snapshot.sha256, range: {start: 2, end: 3}});
    assert.equal(fold.open, false);
    assert.match(fold.parentElement.textContent, /end Demo/);
  } finally {w.close();}
});

for (const browser of [false, true]) {
  test(`the import header is one collapsed exact-source block (${browser ? 'browser' : 'editor'})`, async () => {
    const snapshot = projectNotebook();
    const header = 'import Mathlib\nimport Demo.Basic\n\nopen scoped BigOperators\nopen Nat\n';
    snapshot.cells = [{index: 0, kind: 'source', start: 1, end: 8, text: header + 'namespace Demo\ndef x := 1\nend Demo\n'}];
    snapshot.project_claims = [];
    const messages = [];
    const window = await renderSnapshot(snapshot, {browser, katex: true, onMessage: message => messages.push(message)});
    try {
      const d = window.document;
      window.HTMLElement.prototype.scrollIntoView = () => {};
      const fold = d.querySelector('#doc details.import-header');
      assert.ok(fold);
      assert.equal(fold.open, false);
      assert.match(fold.querySelector('summary').textContent, /2 imports · 2 opens/);
      assert.equal(fold.querySelector('pre').textContent, header.trimEnd());
      assert.equal(fold.querySelectorAll('.source-link').length, 1);
      assert.equal(fold.querySelector('.source-link').textContent, 'L1–5');
      assert.equal(fold.querySelectorAll('button').length, browser ? 0 : 1);
      if (!browser) {
        const edit = fold.querySelector('button.source-edit');
        assert.equal(edit.getAttribute('aria-label'), 'Edit in editor');
        edit.click();
        assert.deepEqual(JSON.parse(JSON.stringify(messages.at(-1))), {type: 'source', index: 0, sha256: snapshot.sha256, range: {start: 1, end: 5}});
        assert.equal(fold.open, false, 'editing does not toggle the import fold');
      }
      assert.equal(d.querySelectorAll('#doc .cell-tools').length, 0);
      assert.ok(d.querySelector('#doc .definition'));
      fold.querySelector('.source-link').click();
      for (let n = 1; n <= 5; n++) assert.ok(d.getElementById(`source-L${n}`));
      d.querySelector('#source-L4 .ln a').click();
      assert.equal(d.querySelector('#doc details.import-header').open, true, 'returning to a header line reveals it');
      if (!browser) {
        d.querySelector('#doc details.import-header').open = false;
        d.dispatchEvent(new window.CustomEvent('glitnir-reveal-cell', {detail: {index: 0, sha256: snapshot.sha256}}));
        assert.equal(d.querySelector('#doc details.import-header').open, true, 'the editor reveal opens the header');
        let html;
        window.glitnirHost.saveHTML = async value => { html = value; };
        await d.getElementById('export-html').onclick();
        const page = new JSDOM(html);
        try {
          const exported = page.window.document.querySelector('details.import-header');
          assert.equal(exported.open, false);
          assert.equal(exported.querySelector('pre').textContent, header.trimEnd());
          assert.equal(page.window.document.querySelectorAll('script,button').length, 0);
        } finally { page.window.close(); }
      }
    } finally { window.close(); }
  });
}

test('a single import collapses, while later opens and ambiguous setup stay visible', async () => {
  const snapshot = projectNotebook();
  snapshot.cells = [{index: 0, kind: 'source', start: 1, end: 6, text: 'import Mathlib\nnamespace Demo\nopen Nat\nset_option maxRecDepth 0\nend Demo\n'}];
  snapshot.project_claims = [];
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document, fold = d.querySelector('#doc .import-header');
    assert.match(fold.querySelector('summary').textContent, /^1 import/);
    assert.equal(fold.querySelector('pre').textContent, 'import Mathlib');
    assert.ok([...d.querySelectorAll('#doc .source-context:not(.import-header) pre')].some(pre => pre.textContent === 'open Nat'));
    assert.match(d.querySelector('#doc').textContent, /maxRecDepth/);
  } finally { window.close(); }
});


test('module headers and ordinary comments stay exact inside the import fold', async () => {
  const snapshot = projectNotebook();
  const header = '-- Copyright <img src=x onerror=bad()>\nmodule\npublic import Mathlib\n-- More imports\npublic meta import Demo.Basic\n';
  snapshot.cells = [{index: 0, kind: 'source', start: 1, end: 7, text: header + 'open Nat in\ndef x := 1\n'}];
  snapshot.project_claims = [];
  const window = await renderSnapshot(snapshot);
  try {
    const d = window.document, fold = d.querySelector('#doc .import-header');
    assert.equal(fold.querySelector('pre').textContent, header.trimEnd());
    assert.match(fold.querySelector('summary').textContent, /^2 imports/);
    assert.equal(fold.querySelectorAll('img').length, 0);
    assert.equal(fold.querySelectorAll('button.source-edit').length, 1);
    assert.match(d.querySelector('#doc .definition').textContent, /open Nat in/);
  } finally { window.close(); }
});

test('proof atlas preserves selection across layouts, references and navigation', async () => {
  const snapshot = projectNotebook();
  const nodes = ['result', 'support', 'deep'].map(id => ({id, label: id, kind: 'lemma', statement: 'Statement', idea: 'Idea', uses: [], lean: [{name: `Paper.${id}`, file: 'Paper.lean', line: 1, href: 'https://example.org/source', note: 'Related counterpart, not the exact internal theorem.'}]}));
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Atlas test', formalization: supportedWalkthroughFormalization, nodes, problems: [], atlas: {format: 'glitnir.proof-atlas/v1', commit: 'a'.repeat(40), nodes: nodes.map(n => ({id: n.id, label: n.label, statement: n.id, declarations: [], goal: 'Goal', scope: 'Scope', role: 'Role', idea: 'Idea', difference: 'Decision differs from counting'})), routes: [{id: 'lean', label: 'Lean argument', root: 'result', supports: {result: ['support'], support: ['deep']}}, {id: 'paper', label: 'Paper argument', root: 'support', supports: {support: ['deep']}}]}};
  const messages = [];
  const window = await renderSnapshot(snapshot, {katex: true, onMessage: message => messages.push(message)});
  const d = window.document;
  let scroll = 420;
  Object.defineProperty(window, 'scrollY', {get: () => scroll});
  window.scrollTo = (_x, y) => {scroll = y;};
  const click = (action, value) => d.querySelector(`[data-atlas="${action}"]${value === undefined ? '' : `[data-value="${value}"]`}`).click();
  try {
    d.querySelector('[data-mode="graph"]').click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'result');
    click('node', 'support'); click('node', 'deep');
    scroll = 420;
    click('layout', 'map');
    assert.equal(scroll, 420, 'same-node layout switching preserves scroll');
    assert.equal(d.querySelector('#atlas-selected').textContent, 'deep');
    assert.ok(d.querySelector('.atlas-map-first'));
    d.querySelector('.atlas-details').open = true;
    d.querySelector('.atlas-details').dispatchEvent(new window.Event('toggle'));
    assert.equal(scroll, 420, 'source switching preserves scroll');
    d.querySelector('[data-atlas="route"][aria-pressed="true"]').focus();
    window.glitnirWorkbench.render();
    assert.ok(d.activeElement.matches('[data-atlas="route"]'), 'poll render restores route control focus');
    assert.match(d.querySelector('.proof-atlas').textContent, /Related counterpart/);
    d.querySelector('.atlas-reference a').focus();
    window.glitnirWorkbench.render();
    assert.ok(d.activeElement.matches('.atlas-reference a'), 'source link focus survives refresh');
    click('back');
    assert.match(d.querySelector('.atlas-body').textContent, /Proof idea/);
    click('forward');
    assert.ok(d.querySelector('.atlas-details').open);
    assert.match(d.querySelector('.atlas-details').textContent, /Related counterpart/);
    click('layout', 'graph'); assert.ok(d.querySelector('.proof-map'));
    click('layout', 'reading'); assert.equal(d.querySelector('#atlas-selected').textContent, 'deep');
    assert.equal(d.activeElement.id, 'atlas-selected');
    const exported = window.glitnirWorkbench.proofGraphHTML(snapshot, {staticPage: true});
    assert.match(exported, /id="atlas-deep"/);
    assert.match(exported, /Related counterpart/);
    assert.doesNotMatch(exported, /data-atlas=/);
    d.getElementById('export-html').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const saved = messages.find(message => message.type === 'export');
    assert.ok(saved, 'the full export was produced');
    const page = new JSDOM(saved.body).window.document;
    for (const link of page.querySelectorAll('a[href^="#atlas-"]')) assert.ok(page.getElementById(link.hash.slice(1)), `export target ${link.hash} exists`);
  } finally {window.close();}
});

function atlasExplorationSnapshot(count = 4) {
  const snapshot = projectNotebook();
  const nodes = Array.from({length: count}, (_, i) => ({id: `n${i}`, label: `Argument ${i}`, kind: 'lemma', statement: 'Statement', idea: 'Idea', uses: [], lean: []}));
  const supports = {n0: nodes.slice(1, -1).map(n => n.id), n1: [nodes.at(-1).id], n2: [nodes.at(-1).id]};
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Exploration', formalization: supportedWalkthroughFormalization, nodes, problems: [], atlas: {format: 'glitnir.proof-atlas/v1', commit: 'a'.repeat(40), nodes: nodes.map(n => ({...n, statement: n.id, declarations: [], goal: 'Goal', scope: 'Scope', role: 'Role', idea: 'Idea', difference: ''})), routes: [{id: 'lean', label: 'Lean route', root: 'n0', supports}, {id: 'paper', label: 'Paper route', root: 'n1', supports: {n1: [nodes.at(-1).id]}}]}};
  return snapshot;
}

test('atlas overview exposes shared steps with bounded paging and sidebar navigation', async () => {
  const window = await renderSnapshot(atlasExplorationSnapshot(32));
  const d = window.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-atlas="layout"][data-value="map"]').click();
    assert.equal(d.querySelectorAll('.atlas-overview [data-atlas="node"]').length, 24);
    d.querySelector('[data-atlas="overview-page"][data-value="1"]').click();
    assert.equal(d.querySelectorAll('.atlas-overview [data-atlas="node"]').length, 8);
    d.querySelector('.atlas-overview [data-value="n31"]').dispatchEvent(new window.MouseEvent('click', {bubbles: true, cancelable: true}));
    assert.equal(d.querySelector('.atlas-backlinks'), null);
    assert.match(d.querySelector('.atlas-flow').textContent, /Shared by several arguments/);
    d.querySelector('.atlas-flow [data-value="n2"]').click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 2');
  } finally { window.close(); }
});

test('atlas direct links restore route and node, and exports keep their targets', async () => {
  const snapshot = atlasExplorationSnapshot();
  const window = await renderSnapshot(snapshot, {onWindow: w => w.history.replaceState(null, '', '#atlas?route=paper&node=n3')});
  const d = window.document;
  try {
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 3');
    assert.equal(d.querySelector('[data-atlas="route"][aria-pressed="true"]').dataset.value, 'paper');
    assert.equal(d.querySelector('#graph-view').hidden, false);
    const link = d.querySelector('.atlas-permalink').getAttribute('href');
    assert.equal(link, '#atlas?route=paper&node=n3');
    const html = window.glitnirWorkbench.proofGraphHTML(snapshot, {staticPage: true});
    const exported = new JSDOM(html).window.document;
    assert.ok(exported.getElementById(decodeURIComponent(link.slice(1))));
    window.location.hash = '#atlas?route=lean&node=n2';
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 2');
    window.location.hash = '#atlas?route=paper&node=n0';
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 2', 'a node outside the route is not silently substituted');
    assert.match(d.querySelector('.atlas-link-status').textContent, /not available/);
  } finally { window.close(); }
});


test('atlas missing notebook observations name the binding without a null status label', async () => {
  const snapshot = atlasExplorationSnapshot();
  snapshot.walkthrough.nodes[0].claim = 'missingClaim';
  const window = await renderSnapshot(snapshot);
  try {
    window.document.querySelector('[data-mode="graph"]').click();
    assert.match(window.document.querySelector('.proof-atlas').textContent, /No saved result for missingClaim/);
  } finally {window.close();}
});

test('atlas fragments in notebook prose open the argument even when the URL already matches', async () => {
  const snapshot = atlasExplorationSnapshot();
  snapshot.cells = [{index: 0, kind: 'prose', start: 1, end: 3, markdown: '[Read the step](#atlas?route=lean&node=n3)'}];
  const window = await renderSnapshot(snapshot);
  const d = window.document;
  try {
    const link = d.querySelector('#doc a.atlas-link');
    assert.ok(link, 'Markdown atlas fragment is a navigable link');
    link.click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 3');
    d.querySelector('[data-mode="doc"]').click();
    d.querySelector('#doc a.atlas-link').click();
    assert.equal(d.querySelector('#graph-view').hidden, false);
    d.querySelector('[data-atlas="layout"][data-value="map"]').click();
    const map = d.querySelector('.atlas-overview-scroll');
    map.scrollTop = 200; map.scrollLeft = 40;
    window.glitnirWorkbench.render();
    assert.equal(d.querySelector('.atlas-overview-scroll').scrollTop, 200);
    assert.equal(d.querySelector('.atlas-overview-scroll').scrollLeft, 40);
  } finally {window.close();}
});

test('atlas routes and exports accept prototype names and encoded IDs without losing targets', async () => {
  const snapshot = atlasExplorationSnapshot();
  const atlas = snapshot.walkthrough.atlas;
  const names = ['constructor', '__proto__', 'a&b%λ', 'toString'];
  atlas.nodes.forEach((n, i) => {n.id = names[i];});
  atlas.routes = [{id: 'route &λ%', label: 'Special route', root: 'constructor', supports: JSON.parse('{"constructor":["__proto__","a&b%λ"],"__proto__":["toString"]}')}];
  const fragment = '#atlas?' + new URLSearchParams({route: 'route &λ%', node: 'a&b%λ'});
  const window = await renderSnapshot(snapshot, {onWindow: w => w.history.replaceState(null, '', fragment)});
  try {
    assert.equal(window.document.querySelector('#atlas-selected').textContent, 'Argument 2');
    window.document.querySelector('[data-atlas="layout"][data-value="map"]').click();
    assert.equal(window.document.querySelectorAll('.atlas-overview [data-atlas="node"]').length, 4);
    const html = window.glitnirWorkbench.proofGraphHTML(snapshot, {staticPage: true});
    const exported = new JSDOM(html).window.document;
    for (const link of exported.querySelectorAll('a[href^="#atlas?"]')) {
      assert.ok(exported.getElementById(link.hash.slice(1)), 'encoded fragment matches an exact exported ID');
    }
    assert.ok(exported.getElementById(fragment.slice(1)));
  } finally {window.close();}
});


test('an atlas deep link opens the overview page containing its selected argument', async () => {
  const window = await renderSnapshot(atlasExplorationSnapshot(32), {onWindow: w => {
    w.history.replaceState(null, '', '#atlas?route=lean&node=n31');
    w.scrollTo = () => {};
  }});
  try {
    window.document.querySelector('[data-atlas="layout"][data-value="map"]').click();
    assert.equal(window.document.querySelector('.atlas-overview [aria-current="true"]').dataset.value, 'n31');
  } finally {window.close();}
});

test('atlas search finds a declaration on a later map page and opens its route', async () => {
  const snapshot = atlasExplorationSnapshot(32);
  snapshot.walkthrough.nodes[31].lean = [{name: 'Pieces.padThen_runs'}];
  const window = await renderSnapshot(snapshot);
  const d = window.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    const input = d.querySelector('#atlas-query');
    input.value = 'nothing matches this';
    input.dispatchEvent(new window.Event('input', {bubbles:true}));
    assert.match(d.querySelector('.atlas-matches').textContent, /No matching arguments/);
    input.value = 'Argument';
    input.dispatchEvent(new window.Event('input', {bubbles:true}));
    assert.equal(d.querySelectorAll('.atlas-matches li').length, 12);
    d.querySelector('[data-atlas="results-page"]').click();
    assert.match(d.activeElement.textContent, /Argument 12/);
    input.value = 'PADTHEN';
    input.dispatchEvent(new window.Event('input', {bubbles:true}));
    const result = d.querySelector('.atlas-matches a');
    assert.match(result.textContent, /Argument 31/);
    assert.match(d.querySelector('.atlas-matches').textContent, /Lean route/);
    result.focus();
    window.glitnirWorkbench.render();
    assert.equal(d.activeElement.getAttribute('href'), result.getAttribute('href'));
    d.activeElement.click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 31');
    d.querySelector('[data-atlas="back"]').click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 0');
  } finally {window.close();}
});

test('atlas position survives reopening and yields to an explicit argument link', async () => {
  const snapshot = atlasExplorationSnapshot();
  snapshot.walkthrough.position_key = 'a'.repeat(64);
  snapshot.walkthrough.atlas_revision = 'b'.repeat(64);
  let saved;
  const open = hash => renderSnapshot(snapshot, {browser:true, onWindow:w => {
    if (saved) w.localStorage.setItem('glitnir.atlas.' + snapshot.walkthrough.position_key, saved);
    if (hash) w.location.hash = hash;
  }});
  let w = await open();
  try {
    w.document.querySelector('[data-mode="graph"]').click();
    w.document.querySelector('[data-atlas="node"][data-value="n1"]').click();
    w.document.querySelector('[data-atlas="layout"][data-value="map"]').click();
    saved = w.localStorage.getItem('glitnir.atlas.' + snapshot.walkthrough.position_key);
    assert.ok(saved);
  } finally {w.close();}
  w = await open();
  try {
    assert.equal(w.document.querySelector('#atlas-selected').textContent,'Argument 1');
    assert.ok(w.document.querySelector('.atlas-map-first'));
  } finally {w.close();}
  w = await open('#atlas?route=paper&node=n3');
  try {
    assert.equal(w.document.querySelector('#atlas-selected').textContent, 'Argument 3');
    assert.ok(w.document.querySelector('.atlas-map-first'));
  } finally {w.close();}
  snapshot.walkthrough.atlas_revision = 'changed';
  w = await open();
  try {
    assert.equal(w.document.querySelector('#atlas-selected').textContent, 'Argument 0');
    assert.match(w.document.querySelector('.atlas-link-status').textContent, /earlier atlas/);
  } finally {w.close();}
});

test('compare atlas routes at the same argument and return to prior context', async () => {
  const snapshot = atlasExplorationSnapshot();
  const w = await renderSnapshot(snapshot);
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    assert.equal(d.querySelector('.atlas-compare'), null);
    d.querySelector('[data-atlas="node"][data-value="n1"]').click();
    d.querySelector('.atlas-compare a').click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 1');
    assert.equal(d.querySelector('[data-atlas="route"][aria-pressed="true"]').dataset.value, 'paper');
    assert.equal(d.querySelector('.atlas-flow [aria-current="step"]').dataset.value, 'n1');
    d.querySelector('[data-atlas="back"]').click();
    assert.equal(d.querySelector('[data-atlas="route"][aria-pressed="true"]').dataset.value, 'lean');
    assert.equal(d.querySelector('.atlas-backlinks'), null);
  } finally {w.close();}
});

test('atlas navigation tolerates unavailable browser storage', async () => {
  const snapshot = atlasExplorationSnapshot();
  snapshot.walkthrough.position_key = 'storage-disabled';
  const w = await renderSnapshot(snapshot, {browser:true, onWindow: w => {
    Object.defineProperty(w, 'localStorage', {get() {throw new Error('unavailable');}});
  }});
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-atlas="node"][data-value="n1"]').click();
    d.querySelector('[data-atlas="route"]').click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 0');
  } finally {w.close();}
});

test('source and exploration modes hide notebook sidebars', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot());
  try {
    const d = w.document;
    assert.equal(d.querySelector('[data-mode="doc"]').textContent, 'Notebook');
    assert.equal(d.querySelector('[data-mode="graph"]').textContent, 'Explore');
    for (const mode of ['source', 'graph']) {
      d.querySelector('[data-mode="' + mode + '"]').click();
      assert.equal(d.querySelector('.rail').hidden, true);
      assert.equal(d.querySelector('.inspector').hidden, true);
      assert.equal(d.querySelector('#panel-show').hidden, true);
      assert.ok(d.querySelector('#workspace').classList.contains('focused-view'));
    }
    assert.equal(d.querySelectorAll('.proof-atlas header h2').length, 0);
    const actions = d.querySelector('.atlas-details');
    actions.open = true;
    actions.querySelector('summary').focus();
    w.glitnirWorkbench.render();
    assert.ok(d.querySelector('.atlas-details').open);
    assert.equal(d.activeElement.parentElement.className, 'atlas-details');
    d.querySelector('[data-mode="doc"]').click();
    assert.equal(d.querySelector('.rail').hidden, false);
    assert.equal(d.querySelector('.inspector').hidden, false);
  } finally {w.close();}
});

test('the full graph is a visible exploration view and keeps Read and Map available', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot());
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    const graph = d.querySelector('[data-atlas="layout"][data-value="graph"]');
    assert.equal(graph.textContent, 'Statement graph');
    assert.equal(graph.closest('details'), null);
    graph.click();
    assert.ok(d.querySelector('.proof-map'));
    assert.equal(d.activeElement.dataset.value, 'graph');
    assert.equal(d.querySelector('[data-atlas="layout"][data-value="graph"]').getAttribute('aria-pressed'), 'true');
    d.querySelector('[data-atlas="layout"][data-value="map"]').click();
    assert.ok(d.querySelector('.atlas-map-first'));
    assert.match(d.querySelector('.atlas-view-help').textContent, /arguments in this reading route connect/);
    d.querySelector('[data-atlas="layout"][data-value="reading"]').click();
    assert.match(d.querySelector('.atlas-view-help').textContent, /Read/);
    assert.equal(d.querySelector('.atlas-overview'), null);
  } finally {w.close();}
});

test('Read presents a bounded article with visible scope and sidebar navigation', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot());
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    assert.ok(d.querySelector('.proof-atlas.atlas-reading'));
    const article = d.querySelector('article.atlas-explanation');
    assert.equal(article.querySelector('.atlas-goal').textContent, 'Goal');
    assert.equal(article.querySelector('.atlas-role').textContent, 'Role');
    assert.match(article.querySelector('.atlas-context').textContent, /AssumptionsScope/);
    d.querySelector('.atlas-flow [data-value="n1"]').click();
    assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 1');
    d.querySelector('[data-atlas="layout"][data-value="map"]').click();
    assert.equal(d.querySelector('.proof-atlas.atlas-reading'), null);
    assert.ok(d.querySelector('article.atlas-explanation'));
  } finally {w.close();}
});

test('proof navigation sidebar shows position, route choices and named visit history', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot());
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    const nav = () => d.querySelector('.atlas-sidebar');
    assert.equal(nav().querySelector('[aria-current="step"]').dataset.value, 'n0');
    assert.equal(d.querySelector('select[data-atlas-route]'), null);
    assert.equal(d.querySelector('[data-atlas="overview"]'), null);
    nav().querySelector('[data-value="n1"]').click();
    assert.equal(nav().querySelector('[aria-current="step"]').dataset.value, 'n1');
    assert.match(nav().querySelector('[data-atlas="back"]').textContent, /Back to Argument 0/);
    nav().querySelector('[data-atlas="back"]').click();
    assert.match(nav().querySelector('[data-atlas="forward"]').textContent, /Forward to Argument 1/);
    nav().querySelector('[data-atlas="route"][data-value="paper"]').click();
    assert.equal(nav().querySelector('[aria-current="step"]').dataset.value, 'n1');
    assert.equal(nav().querySelector('[data-atlas="route"][aria-pressed="true"]').textContent, 'Paper proof');
    d.querySelector('[data-atlas="layout"][data-value="graph"]').click();
    assert.ok(nav());
    nav().querySelector('[data-atlas="route"][data-value="lean"]').click();
    assert.ok(d.querySelector('.proof-map'));
    assert.equal(nav().querySelector('[aria-current="step"]').dataset.value, 'n0');
  } finally {w.close();}
});

test('sidebar branches retain parent order and step focus stays in the sidebar', async () => {
  const snapshot = atlasExplorationSnapshot(5);
  snapshot.walkthrough.atlas.routes[0].supports = {n0: ['n1', 'n2'], n1: ['n3'], n2: ['n4']};
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    assert.deepEqual([...d.querySelectorAll('.atlas-flow [data-atlas="node"]')].map(el => el.dataset.value), ['n0','n1','n3','n2','n4']);
    d.querySelector('.atlas-flow [data-value="n1"]').focus();
    w.glitnirWorkbench.render();
    assert.ok(d.activeElement.closest('.atlas-flow'));
  } finally {w.close();}
});

test('sidebar keeps late arguments visible after direct links and history navigation', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot(32), {onWindow: w => w.history.replaceState(null, '', '#atlas?route=lean&node=n31')});
  try {
    const d = w.document;
    assert.equal(d.querySelector('.atlas-flow [aria-current="step"]').dataset.value, 'n31');
    d.querySelector('.atlas-flow [data-value="n1"]').click();
    assert.equal(d.querySelector('.atlas-flow [aria-current="step"]').dataset.value, 'n1');
    d.querySelector('.atlas-visit-history [data-atlas="back"]').click();
    assert.equal(d.querySelector('.atlas-flow [aria-current="step"]').dataset.value, 'n31');
  } finally {w.close();}
});


test('sidebar selects the same argument in Read, Map and Graph without changing view', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot());
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    for (const layout of ['reading', 'map', 'graph']) {
      d.querySelector('[data-atlas="layout"][data-value="' + layout + '"]').click();
      d.querySelector('.atlas-flow [data-value="n2"]').click();
      assert.equal(d.querySelector('[data-atlas="layout"][aria-pressed="true"]').dataset.value, layout);
      assert.equal(d.querySelector('.atlas-flow [aria-current="step"]').dataset.value, 'n2');
      if (layout === 'graph') {
        assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n2');
        assert.equal(d.querySelector('[data-act="graph-detail-picker"]').value, 'walkthrough:n2');
      } else {
        assert.equal(d.querySelector('#atlas-selected').textContent, 'Argument 2');
      }
      d.querySelector('.atlas-flow [data-value="n1"]').click();
    }
    d.querySelector('.atlas-visit-history [data-atlas="back"]').click();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n2');
    d.querySelector('.atlas-route-controls [data-value="paper"]').click();
    assert.equal(d.querySelector('[data-atlas="layout"][aria-pressed="true"]').dataset.value, 'graph');
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n1');
  } finally {w.close();}
});

test('a late sidebar argument is selected in the bounded full graph', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot(300), {onWindow: w => w.history.replaceState(null, '', '#atlas?route=lean&node=n299')});
  try {
    const d = w.document;
    d.querySelector('[data-atlas="layout"][data-value="graph"]').click();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n299');
    assert.equal(d.querySelectorAll('.proof-node').length, 240);
    assert.match(d.querySelector('#graph-detail').textContent, /Argument 299/);
    assert.equal(d.querySelector('.atlas-flow [aria-current="step"]').dataset.value, 'n299');
  } finally {w.close();}
});

for (const browser of [false, true]) {
  test(`primary view navigation follows file identity before editor actions and saved edits share one activity row (${browser ? 'browser' : 'editor'})`, async () => {
    const w = await renderSnapshot(projectNotebook(), {browser});
    try {
      const d = w.document;
      const header = d.querySelector('.bar');
      assert.ok(header.firstElementChild.classList.contains('brand'));
      assert.equal(d.getElementById('location').hidden, true);
      assert.equal(d.getElementById('location').textContent, '');
      assert.deepEqual([...header.children].map(el => el.className), ['brand', 'seg view-switcher', 'bar-right', 'header-status-row']);
      assert.deepEqual([...d.querySelector('.view-switcher').querySelectorAll('button')].map(b => b.textContent), ['Notebook', 'Source', 'Explore', ...(browser ? [] : ['Review'])]);
      const row = d.querySelector('.live-bar');
      assert.equal(row.querySelector('.live-follow-control'), null);
      assert.ok(header.querySelector('#notebook-view-options #live-follow'));
      const options = d.getElementById('notebook-view-options');
      assert.match(options.querySelector('summary').textContent, /More/);
      assert.ok(options.querySelector('#history'));
      assert.ok(options.querySelector('#export-html'));
      assert.equal(header.querySelector('.bar-right > #history, .bar-right > #export-html'), null);
      options.open = true;
      const menu = options.querySelector('.view-options-panel');
      menu.getBoundingClientRect = () => ({top:w.innerHeight - 180});
      options.dispatchEvent(new w.Event('toggle'));
      assert.equal(menu.style.maxHeight, '168px', 'menu fits below its trigger in a short viewport');
      d.getElementById('history').open = true;
      d.getElementById('history').querySelector('summary').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
      assert.equal(d.getElementById('history').open, false, 'Escape leaves nested history');
      assert.equal(options.open, true, 'the actions dropdown stays open');
      options.open = true;
      options.querySelector('summary').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
      assert.equal(options.open, false);
      assert.equal(d.activeElement, options.querySelector('summary'));
      options.open = true;
      d.getElementById('title').click();
      assert.equal(options.open, false);
      assert.equal(row.textContent.includes('Live · saved files'), false);
      assert.ok(header.querySelector('#live-status'));
      assert.equal(d.querySelector('.footer'), null);
      assert.equal(d.querySelector('.heading #subline, .heading #lean-unsupported'), null);
      if (!browser) {
        assert.ok(row.querySelector('.review-nav'));
      }
    } finally {w.close();}
  });
}

test('an incompatible walkthrough with no observed claims has a clear status in every view', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims = [];
  snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', title: 'Unobserved proof', nodes: [], formalization: {supported: false, declared: 'leanprover/lean4:v4.33.1', toolchain: 'leanprover/lean4:v4.35.0', message: 'Formalization needs Lean 4.33.1; Glitnir checks Lean 4.35.0.'}};
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    for (const mode of ['doc', 'source', 'graph']) {
      d.querySelector(`[data-mode="${mode}"]`).click();
      assert.equal(d.getElementById('lean-unsupported').hidden, false);
      assert.equal(d.getElementById('proof-availability').textContent, 'Not checked');
      assert.doesNotMatch(d.getElementById('subline').textContent, /0 unchecked/);
      assert.equal(d.getElementById('review-position').hidden, true);
    }
    d.getElementById('header-status').open = true;
    await w.glitnirPoll();
    assert.equal(d.getElementById('header-status').open, true, 'polling retains the expanded explanation');
  } finally {w.close();}
});

test('empty claim observations do not contradict a saved file check', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims = [];
  delete snapshot.preview.check;
  const w = await renderSnapshot(snapshot);
  try {
    assert.equal(w.document.getElementById('subline').textContent, 'No check results');
    snapshot.preview.check = {status: 'checked_snapshot', source_sha256: snapshot.sha256, environment_sha256: 'b'.repeat(64), message: 'Kernel replay complete.', theorems: []};
    await w.glitnirPoll();
    assert.doesNotMatch(w.document.getElementById('subline').textContent, /No check results/);
    assert.equal(w.document.getElementById('project-check').hidden, false);
  } finally {w.close();}
});

test('Explore retains exceptional refresh messages and clears them after recovery', async () => {
  let reply = {json: liveSnapshot()};
  const w = await renderSnapshot(reply.json, {onNotebook: () => reply});
  try {
    const d = w.document;
    const style = d.createElement('style');
    style.textContent = readFileSync(path.resolve(__dirname, '../../dist/media/app.css'), 'utf8');
    d.head.append(style);
    d.querySelector('[data-mode="graph"]').click();
    assert.equal(w.getComputedStyle(d.querySelector('.live-bar')).display, 'none');
    reply = {status: 409, json: {error: 'file missing'}};
    await w.glitnirPoll();
    const activity = d.querySelector('.live-bar');
    assert.equal(d.getElementById('live-status').hidden, false);
    assert.ok(d.querySelector('.bar #live-status'));
    assert.notEqual(w.getComputedStyle(d.getElementById('header-status')).display, 'none');
    reply = {json: liveSnapshot('Recovered', 'b')};
    await w.glitnirPoll();
    assert.equal(d.getElementById('live-status').hidden, true);
    assert.equal(w.getComputedStyle(activity).display, 'none');
  } finally {w.close();}
});

test('the preview forwards host shortcuts from its menus and help', async () => {
  const w = await renderSnapshot(projectNotebook());
  try {
    const d = w.document;
    for (const id of ['header-status', 'notebook-view-options', 'review-queue', 'keys']) {
      const panel = d.getElementById(id);
      if (id === 'keys') panel.hidden = false;
      else panel.open = true;
      const target = panel.querySelector('summary,button');
      for (const modifier of ['metaKey', 'ctrlKey']) {
        const event = new w.KeyboardEvent('keydown', {
          key: 'P', shiftKey: true, [modifier]: true, bubbles: true, cancelable: true,
        });
        let forwarded = false;
        w.addEventListener('keydown', received => { forwarded = received === event; }, {once: true});
        target.dispatchEvent(event);
        assert.ok(forwarded && !event.defaultPrevented, `${modifier} shortcut passes through ${id}`);
      }
      if (id === 'keys') panel.hidden = true;
      else panel.open = false;
    }
  } finally { w.close(); }
});

test('header status distinguishes connection from proof status and exposes keyboard details', async () => {
  const snapshot = projectNotebook();
  let offline = false, status = 200;
  const w = await renderSnapshot(snapshot, {browser: async () => {
    if (offline) throw new Error('connection lost');
    return {ok: status === 200, status, json: async () => status === 200 ? snapshot : {error: 'server busy'}};
  }});
  try {
    const d = w.document, menu = d.getElementById('header-status');
    assert.equal(d.getElementById('conn-text').textContent, 'Connected');
    assert.equal(d.getElementById('conn').dataset.state, 'up');
    assert.match(d.getElementById('status-summary').getAttribute('aria-label'), /Notebook status: Connected/);
    assert.match(d.getElementById('status-summary').title, /Connected to the local notebook server/);
    assert.match(d.getElementById('status-summary').title, /Source hash: aaaaaaaa/);
    assert.match(d.getElementById('status-summary').title, /not a Git commit/);
    menu.open = true;
    d.getElementById('status-summary').focus();
    await w.glitnirPoll();
    assert.equal(menu.open, true);
    d.getElementById('status-summary').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    assert.equal(menu.open, false);
    assert.equal(d.activeElement, d.getElementById('status-summary'));
    menu.open = true;
    d.querySelector('[data-mode="source"]').click();
    assert.equal(menu.open, false, 'outside clicks dismiss details');
    snapshot.checking = ['Demo.k_pos'];
    await w.glitnirPoll();
    assert.equal(d.getElementById('conn-text').textContent, 'Connected');
    assert.equal(d.getElementById('conn').dataset.state, 'up', 'checking does not change the connection dot');
    assert.match(d.getElementById('status-summary').textContent, /Checking 1/);
    snapshot.checking = [];
    status = 503;
    await w.glitnirPoll();
    assert.equal(d.getElementById('conn-text').textContent, 'Connected', 'a readable HTTP error is not a lost connection');
    assert.equal(d.getElementById('live-status').hidden, false);
    status = 200;
    await w.glitnirPoll();
    offline = true;
    await w.glitnirPoll();
    assert.equal(d.getElementById('conn-text').textContent, 'Reconnecting…');
    assert.equal(d.getElementById('conn').dataset.state, 'down');
    assert.equal(d.getElementById('live-status').hidden, false);
    offline = false;
    await w.glitnirPoll();
    assert.equal(d.getElementById('conn-text').textContent, 'Connected');
    assert.equal(d.getElementById('conn').dataset.state, 'up');
    assert.equal(d.getElementById('live-status').hidden, true);
  } finally {w.close();}
});

test('a network failure opening a linked notebook updates the header connection immediately', async () => {
  const {main} = linkedNotebooks();
  let offline = false;
  const w = await renderSnapshot(main, {browser: async () => {
    if (offline) throw new Error('connection lost');
    return {ok: true, json: async () => main};
  }});
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.scrollTo = () => {};
  try {
    const d = w.document;
    offline = true;
    [...d.querySelectorAll('#doc a.notebook-reference')].find(a => a.textContent === 'the three states').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.getElementById('conn-text').textContent, 'Reconnecting…');
    assert.equal(d.getElementById('conn').dataset.state, 'down');
    assert.equal(d.getElementById('file-name').textContent, main.file);
  } finally {w.close();}
});

test('Source is a peer mode without an empty activity row or explanatory return controls', async () => {
 const snapshot = projectNotebook();
 snapshot.source_path = '/workspace/proofs/nested/Demo.lean';
 snapshot.preview.recorded = true;
 snapshot.walkthrough = {format: 'glitnir.walkthrough-outline/v1', nodes: [], formalization: {supported: false, declared: 'v4.33.1', toolchain: 'v4.35.0', message: 'Different Lean version'}};
 snapshot.preview.lean = {supported: false, declared: 'v4.33.1', toolchain: 'v4.35.0', message: 'Different Lean version'};
 const w = await renderSnapshot(snapshot);
 try {
  const d=w.document, style=d.createElement('style');
  style.textContent=readFileSync(path.resolve(__dirname, '../../dist/media/app.css'), 'utf8'); d.head.append(style);
  d.querySelector('[data-mode="source"]').click();
  assert.equal(d.querySelector('[data-mode="source"]').textContent, 'Source');
  assert.equal(w.getComputedStyle(d.querySelector('.live-bar')).display, 'none');
  assert.equal(d.querySelector('#source [data-act="document-return"], #source .source-note'), null);
  const filename = d.getElementById('file-name');
  filename.dispatchEvent(new w.MouseEvent('mouseover', {bubbles:true}));
  assert.equal(d.getElementById('file-path-tooltip').hidden, false);
  assert.equal(d.getElementById('file-path-tooltip').textContent, snapshot.source_path);
  filename.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
  assert.equal(d.getElementById('file-path-tooltip').hidden, true);
  filename.focus();
  assert.equal(d.getElementById('file-path-tooltip').hidden, false);
  assert.equal(d.getElementById('banner').hidden, true);
  assert.doesNotMatch(d.getElementById('banner-text').textContent, /Saved-source preview/);
 } finally {w.close();}
});

test('Source distinguishes documentation and declarations without changing saved text', async () => {
 const snapshot=liveSnapshot();
 snapshot.cells=[
  {index:0,kind:'source',start:1,end:1,text:'import Mathlib'},
  {index:1,kind:'prose',start:2,end:5,text:'/-!\n## A <section>\nThe theorem uses `by` and <tags>.\n-/',markdown:'## A <section>\nThe theorem uses `by` and <tags>.'},
  {index:2,kind:'source',start:6,end:7,text:'theorem sample : True := by\n  trivial'},
 ];
 const w=await renderSnapshot(snapshot);
 try {
  const d=w.document;
  d.querySelector('[data-mode="source"]').click();
  assert.equal(d.querySelector('#source .source').tabIndex,0);
  assert.equal(d.querySelector('#source .source').getAttribute('aria-label'),'Lean source code');
  assert.ok(d.querySelector('#source-L1.source-import'));
  assert.ok(d.querySelector('#source-L3.source-doc-heading'));
  assert.equal(d.querySelector('#source-L4 .code').textContent,'The theorem uses `by` and <tags>.');
  assert.equal(d.querySelector('#source-L4 .kw, #source-L4 tags'),null,'documentation is escaped and does not highlight Lean words as code');
  assert.ok(d.querySelector('#source-L6.source-declaration .kw'));
  assert.deepEqual([...d.querySelectorAll('#source [data-source-line] .code')].map(e=>e.textContent),snapshot.cells.flatMap(c=>c.text.split('\n')));
  const pane=d.querySelector('#source .source');
  pane.focus(); pane.scrollLeft=180;
  await w.glitnirPoll();
  assert.equal(d.activeElement,d.querySelector('#source .source'),'polling preserves keyboard panning focus');
  assert.equal(d.querySelector('#source .source').scrollLeft,180);
  snapshot.sha256='b'.repeat(64);
  await w.glitnirPoll();
  assert.equal(d.querySelector('#source .source').scrollLeft,0,'a new source resets the old horizontal position');
 }finally{w.close();}
});

for (const walkthrough of [false,true]) {
 test(`unavailable Proof steps stays in Notebook and makes no request (${walkthrough ? 'walkthrough' : 'project'})`, async () => {
  const snapshot=projectNotebook(), messages=[];
  const reason='This project uses Lean 4.33.1. Glitnir checks Lean 4.35.0.';
  if(walkthrough) snapshot.walkthrough={format:'glitnir.walkthrough-outline/v1',nodes:[],formalization:{supported:false,declared:'v4.33.1',toolchain:'v4.35.0',message:reason}};
  else snapshot.preview.lean={supported:false,declared:'v4.33.1',toolchain:'v4.35.0',message:reason};
  const w=await renderSnapshot(snapshot,{onMessage:m=>messages.push(m)});
  try {
   const d=w.document;
   assert.match(d.querySelector('#insp .goal-section').textContent,/4\.33\.1/);
   assert.equal(d.querySelector('#insp [data-act="goal"]'),null);
   assert.equal(messages.filter(m=>m.path?.startsWith('/api/proof')).length,0);
  }finally{w.close();}
 });
}

test('fresh project theorems have declaration-scoped proof actions before checking',async()=>{
 const snapshot=projectNotebook();
 snapshot.project_claims=[];
 snapshot.cells=[{index:0,kind:'source',start:1,end:7,text:'import Mathlib\nnamespace Demo\ntheorem first : True := by\n  trivial\ntheorem second : True := by\n  trivial\nend Demo'}];
 const trace={status:'ready',id:'fresh',source_sha256:snapshot.sha256,nodes:[{id:0,parent:null,text:'first tactic',range:{start:{line:4,character:2},end:{line:4,character:9}},before:['first'],after:[]},{id:1,parent:null,text:'second tactic',range:{start:{line:6,character:2},end:{line:6,character:9}},before:['second'],after:[]}]};
 const w=await renderSnapshot(snapshot,{onProof:()=>trace});
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 try{
  const d=w.document, actions=[...d.querySelectorAll('#doc .source-controls[data-proof-claim]')];
  assert.deepEqual(actions.map(b=>b.dataset.proofClaim),['Demo.first','Demo.second']);
  const entry=[...d.querySelectorAll('#outline button')].find(b=>b.textContent.includes('first'));
  entry.focus(); entry.click();
  assert.equal(d.getElementById('insp-title').textContent,'Demo.first');
  d.querySelector('#insp [data-act="goal"]').click();
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(d.querySelector('#insp .goal-target').textContent,'first');
  assert.equal(d.querySelector('#insp [data-act="goal-picker"]').options.length,2);
  d.querySelector('#doc [data-proof-claim="Demo.second"]').closest('.cell').click();
  assert.equal(d.getElementById('insp-title').textContent,'Demo.second');
  await w.glitnirPoll();
  assert.equal(d.getElementById('insp-title').textContent,'Demo.second','polling keeps a declaration without a saved result selected');
  assert.equal(d.querySelector('#insp .goal-target').textContent,'second');
  assert.equal(d.querySelector('#insp [data-act="goal-picker"]').options.length,2);
 }finally{w.close();}
});

test('anonymous examples keep their distinct proof actions in the Inspector',async()=>{
 const snapshot=projectNotebook();snapshot.project_claims=[];
 snapshot.cells=[{index:0,kind:'source',start:1,end:6,text:'namespace Demo\nexample : True := by\n  trivial\nexample : True := by\n  trivial\nend Demo'}];
 const w=await renderSnapshot(snapshot,{onProof:()=>({id:'examples',status:'ready',source_sha256:snapshot.sha256,nodes:[]})});
 try{
  const d=w.document, actions=[...d.querySelectorAll('#doc .source-controls[data-proof-claim]')];
  assert.equal(actions.length,2);assert.notEqual(actions[0].dataset.proofClaim,actions[1].dataset.proofClaim);
  const name=actions[1].dataset.proofClaim;
  assert.match(name,/Example at line 4/);
  const entry=[...d.querySelectorAll('#outline button')].filter(b=>b.textContent.includes('Example'))[1];
  entry.focus(); entry.click();
  assert.equal(d.getElementById('insp-title').textContent,name);
  assert.equal(d.querySelector('#insp [data-act="goal"]').dataset.id,name);
 }finally{w.close();}
});

test('Notebook contents nests fresh declarations and colours kinds independently of proof status',async()=>{
 const snapshot=projectNotebook();snapshot.project_claims=[];
 snapshot.cells=[{index:0,kind:'source',start:1,end:1,text:'import Mathlib'},
 {index:1,kind:'prose',start:2,end:6,text:'/-!\n## Setup\n### Facts {fold}\n-/\n',markdown:'## Setup\n### Facts {fold}'},
 {index:2,kind:'source',start:7,end:13,text:'namespace Demo\ndef base : Nat := 1\ntheorem result : True := by\n  trivial\ntheorem consequence : True := by\n  trivial\nend Demo'}];
 snapshot.walkthrough={format:'glitnir.walkthrough-outline/v1',formalization:supportedWalkthroughFormalization,nodes:[{id:'cor',label:'Corollary',kind:'corollary',claim:'Demo.consequence',lean:[],uses:[]}]};
 const w=await renderSnapshot(snapshot);w.HTMLElement.prototype.scrollIntoView=()=>{};
 try{
  const d=w.document;
  assert.ok(d.querySelector('#outline [data-outline-kind="setup"]'));
  assert.ok(d.querySelector('#outline [data-outline-kind="definition"]'));
  const theorem=d.querySelector('#outline [data-outline-kind="theorem"]>button');
  assert.match(theorem.textContent,/Theorem.*result/);
  assert.equal(theorem.closest('ol').parentElement.querySelector(':scope>button[data-act="scroll"]').textContent,'Facts');
  const corollary=d.querySelector('#outline [data-outline-kind="corollary"]>button');
  assert.match(corollary.textContent,/Corollary.*consequence/);
  assert.equal(corollary.querySelector('.dot'),null,'declaration colour does not invent a proof status');
  const id=corollary.dataset.id;corollary.click();
  assert.equal(d.querySelector('.proof-section').open,true);
  assert.equal(d.activeElement.id,id);
  await w.glitnirPoll();assert.equal(d.activeElement.id,id);
 }finally{w.close();}
});

test('Source hides comments without renumbering or stripping literal contents and exports full source',async()=>{
 const text=['/-! prose -- words -/','def a := "-- literal" -- comment','/- outer','  /- nested -/','-/','def b := r#"" -- raw literal"#','def «-- name» := 2','def c := 3 /- inline -/ + 4','def d := r"'+String.fromCharCode(92)+'" -- tail'].join('\n');
 const snapshot={...liveSnapshot(),cells:[{index:0,kind:'source',start:1,end:9,text}]};
 const w=await renderSnapshot(snapshot,{katex:true});let exported;
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 try{
  const d=w.document;d.querySelector('[data-mode="source"]').click();
  const toggle=d.getElementById('source-hide-comments');assert.ok(toggle);toggle.checked=true;toggle.dispatchEvent(new w.Event('change',{bubbles:true}));
  const code=()=>d.querySelector('#source .source').textContent;
  assert.doesNotMatch(code(),/prose|outer|nested|inline/);
  assert.match(code(),/"-- literal"/);assert.match(code(),/-- raw literal/);assert.match(code(),/«-- name»/);
  assert.deepEqual([...d.querySelectorAll('#source [data-source-line]')].map(r=>Number(r.dataset.sourceLine)),[2,6,7,8,9]);
  assert.equal(d.querySelector('#source-L9 .code').textContent.trimEnd(),text.split('\n')[8].split(' -- tail')[0]);
  assert.doesNotMatch(code(),/-- tail/);
  const line=d.querySelector('#source-L6 .ln a');assert.match(line.title,/Notebook/);
  assert.match(d.querySelector('.source-link-hint').textContent,/Line numbers.*Notebook/);
  d.getElementById('source-hide-comments').focus();await w.glitnirPoll();
  assert.equal(d.activeElement.id,'source-hide-comments');assert.equal(d.getElementById('source-hide-comments').checked,true);
  w.glitnirHost.saveHTML=async html=>{exported=html;};await d.getElementById('export-html').onclick();
  assert.ok(exported,w.glitnirWorkbench.UI.notice);
  assert.match(exported,/outer/);assert.match(exported,/inline/);
  d.querySelector('#source-L6 .ln a').click();assert.equal(d.getElementById('doc').hidden,false);
 }finally{w.close();}
});

test('outline headings preserve formatting and focus across chrome updates',async()=>{
 const snapshot=liveSnapshot();snapshot.cells=[{index:0,kind:'prose',start:1,end:4,text:'/-!\n## A $x^2$ and `code`\nBody $y^3$.\n-/',markdown:'## A $x^2$ and `code`\nBody $y^3$.'}];
 const w=await renderSnapshot(snapshot,{katex:true});w.HTMLElement.prototype.scrollIntoView=()=>{};
 try{
  const d=w.document;const button=()=>d.querySelector('#outline [data-act="scroll"]');
  assert.ok(button().querySelector('.katex'));assert.ok(button().querySelector('code'));
  const label=button().textContent;
  let renders=0;const original=w.katex.render;w.katex.render=(...args)=>{renders++;return original(...args);};
  w.glitnirWorkbench.renderChrome();w.glitnirWorkbench.renderChrome();
  assert.equal(button().textContent,label);
  button().click();const id=d.activeElement.id;assert.match(id,/notebook-heading/);
  await w.glitnirPoll();assert.equal(d.activeElement.id,id);assert.equal(button().textContent,label);
  assert.equal(renders,0,'unchanged outline updates retain the body math cache');
 }finally{w.close();}
});

test('opening a linked notebook clears the previous outline target',async()=>{
 const {main,linked}=linkedNotebooks();
 const w=await renderSnapshot(main,{onLinked:()=>({json:linked})});w.HTMLElement.prototype.scrollIntoView=()=>{};
 try{
  const d=w.document;
  d.querySelector('#outline [data-act="scroll"]').click();
  assert.ok(w.glitnirWorkbench.UI.outlineTarget);
  [...d.querySelectorAll('a.notebook-reference')].find(a=>a.textContent==='the three states').click();
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(w.glitnirWorkbench.UI.outlineTarget,null);
  assert.equal(d.querySelector('#outline [aria-current="true"]').dataset.id,'settled');
 }finally{w.close();}
});

test('Explore keeps navigation in the sidebar and consolidates argument details', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot());
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    assert.deepEqual([...d.querySelectorAll('.atlas-view-controls button')].map(b => b.textContent), ['Read', 'Route map', 'Statement graph']);
    assert.ok(d.querySelector('.atlas-sidebar #atlas-query'));
    assert.equal(d.querySelector('.atlas-actions,.atlas-qualification,.atlas-supports,.atlas-backlinks,[data-atlas="pane"]'), null);
    const details = d.querySelector('.atlas-details');
    assert.equal(details.querySelector('summary').textContent, 'Sources and details');
    assert.match(details.textContent, /No saved Lean result is linked to this argument/);
    assert.ok(d.querySelector('article.atlas-explanation'));
    details.open = true;
    details.dispatchEvent(new w.Event('toggle'));
    details.querySelector('summary').focus();
    w.glitnirWorkbench.render();
    assert.ok(d.querySelector('.atlas-details').open);
    assert.equal(d.activeElement.parentElement.className, 'atlas-details');
  } finally {w.close();}
});

test('Explore sidebar search preserves the selected view in Read, Route map and Statement graph', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot(), {onWindow: w => {w.HTMLElement.prototype.scrollIntoView = () => {};}});
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    for (const layout of ['reading', 'map', 'graph']) {
      d.querySelector('[data-atlas="layout"][data-value="' + layout + '"]').click();
      const input = d.querySelector('.atlas-sidebar #atlas-query');
      assert.ok(input);
      input.value = 'Argument 2';
      input.dispatchEvent(new w.Event('input', {bubbles:true}));
      d.querySelector('.atlas-matches a').click();
      assert.equal(d.querySelector('[data-atlas="layout"][aria-pressed="true"]').dataset.value, layout);
      assert.equal(d.querySelector('.atlas-flow [aria-current="step"]').dataset.value, 'n2');
      if (layout === 'graph') assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n2');
    }
  } finally {w.close();}
});

test('Statement graph search leaves the remembered reading position unchanged', async () => {
  const snapshot = atlasExplorationSnapshot();
  snapshot.walkthrough.position_key = 'graph-search-position';
  snapshot.walkthrough.atlas_revision = 'revision';
  const w = await renderSnapshot(snapshot, {browser:true, onWindow: w => {w.HTMLElement.prototype.scrollIntoView = () => {};}});
  try {
    const d = w.document, key = 'glitnir.atlas.' + snapshot.walkthrough.position_key;
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-atlas="layout"][data-value="map"]').click();
    const saved = w.localStorage.getItem(key);
    d.querySelector('[data-atlas="layout"][data-value="graph"]').click();
    const input = d.querySelector('#atlas-query');
    input.value = 'Argument 2';
    input.dispatchEvent(new w.Event('input', {bubbles:true}));
    d.querySelector('.atlas-matches a').click();
    assert.equal(w.localStorage.getItem(key), saved);
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'walkthrough:n2');
  } finally {w.close();}
});

test('Sources disclosure stays a view preference rather than a navigation visit', async () => {
  const w = await renderSnapshot(atlasExplorationSnapshot());
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('.atlas-details').open = true;
    d.querySelector('.atlas-details').dispatchEvent(new w.Event('toggle'));
    d.querySelector('.atlas-flow [data-value="n1"]').click();
    assert.ok(d.querySelector('.atlas-details').open);
    d.querySelector('.atlas-details').open = false;
    d.querySelector('.atlas-details').dispatchEvent(new w.Event('toggle'));
    d.querySelector('[data-atlas="back"]').click();
    assert.equal(d.querySelector('.atlas-details').open, false);
    assert.doesNotMatch(d.querySelector('.atlas-visit-history').textContent, /sources/);
  } finally {w.close();}
});

function foldingOutlineSnapshot() {
  const snapshot = projectNotebook();
  snapshot.project_claims = [];
  snapshot.cells = [{index:0,kind:'prose',start:1,end:4,text:'/-!\n## Setup\n### Facts {fold}\n-/',markdown:'## Setup\n### Facts {fold}'}, {index:1,kind:'source',start:5,end:6,text:'def first := 1\ndef second := 2'}];
  return snapshot;
}

test('Notebook sidebar folds are independent and reveal a navigated declaration', async () => {
  const w = await renderSnapshot(foldingOutlineSnapshot(), {onWindow:w => {w.HTMLElement.prototype.scrollIntoView=()=>{};}});
  try {
    const d=w.document, section=()=>d.querySelector('#outline .outline-section');
    const target=d.querySelector('#outline .outline-declaration button').dataset.id;
    const fold=section().querySelector('[data-outline-toggle]');
    assert.ok(fold);
    fold.focus(); fold.click();
    assert.equal(section().querySelector('[data-outline-toggle]').getAttribute('aria-expanded'),'false');
    assert.ok(section().querySelector(':scope>ol').hidden);
    assert.equal(d.querySelector('.proof-section').open,false,'sidebar fold does not change document fold');
    await w.glitnirPoll();
    assert.ok(section().querySelector(':scope>ol').hidden);
    assert.ok(d.activeElement.matches('[data-outline-toggle]'),'fold focus survives polling');
    w.glitnirWorkbench.UI.outlineTarget=target;
    w.glitnirWorkbench.render();
    assert.equal(section().querySelector(':scope>ol').hidden,false);
    assert.ok(d.querySelector('#outline [aria-current="true"]'));
    section().querySelector('[data-outline-toggle]').click();
    section().querySelector(':scope>button[data-act="scroll"]').click();
    assert.match(d.activeElement.id,/notebook-heading/,'section title remains a navigation action');
  } finally {w.close();}
});

test('Notebook sidebar folds and adjustable width survive browser reopening', async () => {
  const snapshot=foldingOutlineSnapshot();
  let stored=[];
  const open=()=>renderSnapshot(snapshot,{browser:true,onWindow:w=>{for(const [key,value] of stored) w.localStorage.setItem(key,value);}});
  let w=await open();
  try {
    const d=w.document;
    d.querySelector('[data-outline-toggle]').click();
    const handle=d.querySelector('[role="separator"][aria-label="Notebook sidebar width"]');
    assert.ok(handle);
    handle.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    assert.equal(handle.getAttribute('aria-valuenow'),'280');
    stored=Object.entries(w.localStorage);
  } finally {w.close();}
  w=await open();
  try {
    const d=w.document;
    assert.equal(d.querySelector('[data-outline-toggle]').getAttribute('aria-expanded'),'false');
    assert.equal(d.querySelector('[role="separator"]').getAttribute('aria-valuenow'),'280');
    d.querySelector('[role="separator"]').dispatchEvent(new w.KeyboardEvent('keydown',{key:'End',bubbles:true}));
    assert.ok(Number(d.querySelector('[role="separator"]').getAttribute('aria-valuenow'))<=480);
    d.querySelector('[role="separator"]').dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));
    assert.equal(d.querySelector('[role="separator"]').getAttribute('aria-valuenow'),'260');
  } finally {w.close();}
});

test('VS Code remembers Notebook layout through webview state without task messages', async () => {
  let state={unrelated:'keep'};
  const w=await renderSnapshot(foldingOutlineSnapshot(),{onWindow:w=>{const api=w.acquireVsCodeApi();w.acquireVsCodeApi=()=>({...api,getState:()=>state,setState:value=>{state=value;}});}});
  try {
    w.document.querySelector('[data-outline-toggle]').click();
    assert.equal(state.unrelated,'keep');
    assert.ok(state.notebookLayouts);
    assert.ok(Object.values(state.notebookLayouts)[0].collapsed.length);
  } finally {w.close();}
});

test('Notebook sidebar pointer resizing clamps width and stops on release', async () => {
  const w=await renderSnapshot(foldingOutlineSnapshot());
  try {
    const handle=w.document.getElementById('outline-resize');
    const pointer=(type,x)=>{const e=new w.MouseEvent(type,{clientX:x,button:0,bubbles:true});Object.defineProperty(e,'pointerId',{value:1});handle.dispatchEvent(e);};
    pointer('pointerdown',260);pointer('pointermove',300);
    assert.equal(handle.getAttribute('aria-valuenow'),'300');
    pointer('pointermove',-1000);assert.equal(handle.getAttribute('aria-valuenow'),'200');
    pointer('pointerup',-1000);pointer('pointermove',1000);
    assert.equal(handle.getAttribute('aria-valuenow'),'200');
    assert.equal(w.document.activeElement,handle);
  } finally {w.close();}
});

test('Notebook outline preferences are isolated by source path and tolerate unavailable storage', async () => {
  const snapshot=foldingOutlineSnapshot();snapshot.source_path='/project/First.lean';
  const w=await renderSnapshot(snapshot,{browser:true});
  try {
    const d=w.document;
    d.querySelector('[data-outline-toggle]').click();
    w.glitnirWorkbench.UI.data={...snapshot,source_path:'/other/First.lean'};
    w.glitnirWorkbench.render();
    assert.equal(d.querySelector('[data-outline-toggle]').getAttribute('aria-expanded'),'true');
    Object.defineProperty(w,'localStorage',{get(){throw new Error('blocked');}});
    d.querySelector('[data-outline-toggle]').click();
    assert.equal(d.querySelector('[data-outline-toggle]').getAttribute('aria-expanded'),'false');
    w.glitnirWorkbench.render();
    assert.equal(d.querySelector('[data-outline-toggle]').getAttribute('aria-expanded'),'false');
  } finally {w.close();}
});

test('Notebook reopening preserves folds around an automatically selected saved claim', async () => {
  const snapshot=foldingOutlineSnapshot();
  snapshot.cells[1].text='theorem first : True := by trivial';snapshot.cells[1].claim='first';
  snapshot.project_claims=[{name:'first',start_line:5,end_line:5,type:'True',status:'checked',axioms:[],current:true}];
  let stored=[];
  const open=()=>renderSnapshot(snapshot,{browser:true,onWindow:w=>{for(const [key,value] of stored) w.localStorage.setItem(key,value);}});
  let w=await open();
  try {
    assert.ok(w.document.querySelector('#outline .o-claim'));
    w.document.querySelector('[data-outline-toggle]').click();
    stored=Object.entries(w.localStorage);
  } finally {w.close();}
  w=await open();
  try {assert.equal(w.document.querySelector('[data-outline-toggle]').getAttribute('aria-expanded'),'false');}
  finally {w.close();}
});

test('Notebook navigation reveals the current outline item within the sidebar without scrolling the page', async () => {
  const w=await renderSnapshot(foldingOutlineSnapshot());
  try {
    const d=w.document, rail=d.querySelector('.rail');
    w.HTMLElement.prototype.getBoundingClientRect=function(){return this===rail?{top:0,bottom:200}:this.matches('#outline button[aria-current="true"]')?{top:400,bottom:420}:{top:0,bottom:0};};
    let pageScrolls=0;w.scrollTo=()=>{pageScrolls++;};
    w.glitnirWorkbench.UI.outlineTarget=d.querySelector('#outline .outline-declaration button').dataset.id;
    w.glitnirWorkbench.render();
    assert.equal(rail.scrollTop,220);
    await w.glitnirPoll();
    assert.equal(rail.scrollTop,220,'polling preserves the sidebar position');
    assert.equal(pageScrolls,0);
  } finally {w.close();}
});

for (const browser of [false, true]) {
  test(`selecting a theorem reopens the closed Inspector (${browser ? 'browser' : 'editor'})`, async () => {
    const w = await renderSnapshot(projectNotebook(), {browser});
    const d = w.document;
    w.HTMLElement.prototype.scrollIntoView = () => {};
    try {
      const hide = () => d.getElementById('panel-hide').click();
      const visible = () => !d.querySelector('.inspector').hidden;
      hide(); assert.equal(visible(), false);
      await w.glitnirPoll();
      assert.equal(visible(), false, 'polling respects a closed Inspector');
      d.querySelector('[data-claim="Demo.k_pos"] .doc-line').click();
      assert.equal(visible(), true, 'clicking the already selected theorem reopens it');
      assert.equal(d.getElementById('insp-title').textContent, 'k_pos');
      hide();
      d.querySelector('[data-claim="Demo.floor"] article').click();
      assert.equal(visible(), true, 'clicking a different theorem reopens it');
      assert.equal(d.getElementById('insp-title').textContent, 'floor');
      hide();
      d.querySelector('#outline [data-act="goto"][data-id="Demo.k_pos"]').click();
      assert.equal(visible(), true, 'selecting from Contents reopens it');
      assert.equal(d.getElementById('insp-title').textContent, 'k_pos');
      let revealed;
      w.HTMLElement.prototype.scrollIntoView = function() { revealed = this; };
      w.matchMedia = query => ({matches: query === '(max-width:760px)'});
      hide();
      d.querySelector('[data-claim="Demo.floor"] article').click();
      assert.equal(revealed, d.querySelector('.inspector'), 'narrow panels bring the Inspector into view');
      assert.equal(d.activeElement, d.getElementById('insp-title'));
    } finally { w.close(); }
  });
}

test('legacy notebook claims use the Inspector to read their saved tactic goals', async () => {
  const name = 'pair', sha256 = 'a'.repeat(64);
  const snapshot = {file: 'A.lean', sha256, checking: [], check_errors: {}, links: [], revisions: [], assets: [],
    claims: [{name, keyword: 'theorem', statement: ': True', proof: 'trivial', status: 'stale', uses: [], context: 'c'.repeat(64)}],
    cells: [{id: name, index: 0, kind: 'claim', start: 1, end: 2, text: 'theorem pair : True := by\n  trivial'}]};
  const node = {id: 0, text: 'trivial', range: {start: {line: 2, character: 2}, end: {line: 2, character: 9}}, before: ['⊢ True'], after: []};
  const trace = {id: 'saved', status: 'ready', source_sha256: sha256, nodes: [node]};
  const w = await renderSnapshot(snapshot, {onProof: () => trace});
  try {
    const d = w.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(d.querySelector('#insp .goal-target').textContent, '⊢ True');
    d.querySelector('#insp [data-act="goal-next"]').click();
    assert.equal(d.querySelector('#insp .goal-full-tactic').textContent, 'trivial');
  } finally { w.close(); }
});

test('proof inspection and exact tactic editing stay in the Inspector', async () => {
  const snapshot = projectNotebook(), messages = [];
  const trace = goalTrace(snapshot.sha256);
  const w = await renderSnapshot(snapshot, {onMessage: m => messages.push(m), onProof: () => trace});
  const d = w.document;
  const key = key => d.querySelector('.app').dispatchEvent(new w.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
  try {
    assert.equal(d.querySelector('#proof-review, [data-act="inspect-proof"], #doc [data-act="goal"]'), null);
    assert.equal(key('t'), true);
    assert.equal(key('c'), true);
    assert.equal(messages.filter(m => m.path?.startsWith('/api/proof/')).length, 0);
    assert.equal(d.querySelector('#insp [data-act="check-through"]').textContent.trim(), 'Check lines 1–14');
    const editorState = dirty => w.dispatchEvent(new w.MessageEvent('message', {data: {type: 'editorState', dirty}}));
    d.querySelector('#insp [data-act="goal"]').focus();
    editorState(true);
    assert.equal(d.activeElement.id, 'insp-title');
    editorState(false);
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(d.body.dataset.view, 'doc');
    const results = d.querySelector('#insp .goal-results');
    results.focus();
    results.scrollTop = 120;
    await w.glitnirPoll();
    assert.equal(d.querySelector('#insp .goal-results').scrollTop, 120);
    assert.equal(d.activeElement, d.querySelector('#insp .goal-results'));
    d.querySelector('#insp [data-act="goal-next"]').click();
    d.querySelector('#insp [data-act="goal-edit"]').click();
    assert.deepEqual(JSON.parse(JSON.stringify(messages.at(-1))), {
      type: 'source', index: 3, sha256: snapshot.sha256, trace: {id: trace.id, node: 0},
    });
    editorState(true);
    assert.equal(d.querySelector('#insp [data-act="goal-edit"]').disabled, true);
    assert.equal(messages.filter(m => m.path === '/api/project/check').length, 0);
  } finally { w.close(); }
});

test('the Inspector refreshes goals recorded while dependencies changed', async () => {
  const snapshot = projectNotebook();
  let view, changed = false, starts = 0, trace = {status:'idle',nodes:[]};
  const w = await renderSnapshot(snapshot, {onWindow: w => {view=w;}, onProof: message => {
    if (message.path === '/api/proof/start') {
      starts++;
      if (!changed) { changed=true; view.dispatchEvent(new view.MessageEvent('message', {data:{type:'environmentChanged'}})); }
      trace=goalTrace(snapshot.sha256);
    }
    return trace;
  }});
  const settle = () => new Promise(r => setTimeout(r,30));
  try {
    w.document.querySelector('#insp [data-act="goal"]').click(); await settle();
    assert.equal(w.document.querySelector('#insp .goal-results'), null);
    assert.match(w.document.querySelector('#insp .goal-section').textContent, /dependencies changed/);
    w.document.querySelector('#insp [data-act="goal"]').click(); await settle();
    assert.equal(starts,2,'refresh starts a recording with the current dependencies');
  } finally {w.close();}
});

test('check progress separates target, stage and elapsed time without inventing completion', async () => {
  const snapshot=projectNotebook();
  snapshot.preview.check={status:'running',source_sha256:snapshot.sha256,through_line:14,message:'Resolving project environment',theorems:[]};
  const w=await renderSnapshot(snapshot);
  try {
    const d=w.document;
    w.Date.now=()=>100000;
    w.glitnirWorkbench.UI.checkTiming={sha:snapshot.sha256,through:14,started:74000};
    await w.glitnirPoll();
    assert.equal(d.querySelector('.check-progress-title').textContent,'Checking up to Demo.k_pos');
    const range = () => d.querySelector('#insp [data-act="check-through"]');
    assert.equal(range().getAttribute('aria-busy'), 'true');
    assert.match(range().textContent, /Checking lines 1–14/);
    assert.equal(d.getElementById('check-project').getAttribute('aria-busy'), 'true');
    const inspect = () => d.querySelector('#insp [data-act="goal"]');
    assert.equal(inspect().disabled,true,'inspection is disabled while a check is running');
    assert.equal(d.querySelector('.check-progress-stage').textContent,'Inspecting project dependencies…');
    assert.match(d.querySelector('.check-progress-meta').textContent,/Lines 1–14 · 26s elapsed/);
    assert.equal(d.querySelectorAll('.check-progress [role="progressbar"]').length,0);
    assert.equal(d.querySelector('.check-progress [role="status"] .check-progress-meta'),null,'elapsed time is outside live announcements');
    assert.ok(d.querySelector('.check-progress [data-act="check-cancel"]'));
    snapshot.preview.check.message='Replaying kernel declarations';
    await w.glitnirPoll();
    assert.match(d.querySelector('.check-progress-stage').textContent,/Replaying kernel declarations/);
    assert.match(d.querySelector('.check-progress-meta').textContent,/26s elapsed/);
    snapshot.preview.check={status:'unavailable',source_sha256:snapshot.sha256,message:'Stopped',theorems:[]};
    await w.glitnirPoll();
    assert.equal(w.glitnirWorkbench.UI.checkTiming,null);
    assert.equal(range().hasAttribute('aria-busy'), false);
    assert.equal(d.getElementById('check-project').textContent, 'Check');
    assert.equal(inspect().disabled,false,'inspection returns after the check stops');
  } finally {w.close();}
});

test('a check through the last declaration keeps its spinner on that claim only', async () => {
  const snapshot = projectNotebook();
  snapshot.cells.pop();
  const w = await renderSnapshot(snapshot, {browser: (url, options) => {
    if (url === '/api/project/check' && options?.method === 'POST') {
      snapshot.preview.check = {status:'running', source_sha256:snapshot.sha256, message:'Checking saved file', theorems:[]};
      return {ok:true, json:async () => ({queued:[]})};
    }
    return {ok:true, json:async () => snapshot};
  }});
  try {
    const d = w.document;
    const range = () => d.querySelector('#insp [data-act="check-through"]');
    d.querySelector('[data-claim="Demo.floor"] article').click();
    range().click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(range().getAttribute('aria-busy'), 'true');
    d.querySelector('[data-claim="Demo.k_pos"] article').click();
    assert.equal(range().disabled, true);
    assert.equal(range().hasAttribute('aria-busy'), false);
  } finally { w.close(); }
});

test('a pending range check does not follow the line number into edited source', async () => {
  const snapshot = projectNotebook();
  let release;
  const w = await renderSnapshot(snapshot, {browser: (url, options) => options?.method === 'POST' && url === '/api/project/check'
    ? new Promise(resolve => { release = resolve; }) : {ok:true, json:async () => snapshot}});
  try {
    const range = () => w.document.querySelector('#insp [data-act="check-through"]');
    range().click();
    assert.equal(range().getAttribute('aria-busy'), 'true');
    snapshot.sha256 = 'f'.repeat(64);
    await w.glitnirPoll();
    assert.equal(range().hasAttribute('aria-busy'), false);
  } finally { if (release) release({ok:true,json:async()=>({})}); w.close(); }
});

test('an old poll cannot erase elapsed timing while a check request is pending', async () => {
  const snapshot=projectNotebook();
  let release;
  const w=await renderSnapshot(snapshot,{browser:(url,options)=>options?.method==='POST' && url==='/api/project/check'
    ? new Promise(resolve=>{release=resolve;}) : {ok:true,json:async()=>snapshot}});
  try {
    w.Date.now=()=>100000;
    w.document.querySelector('#insp [data-act="check-through"]').click();
    const timing=w.glitnirWorkbench.UI.checkTiming;
    assert.ok(timing);
    await w.glitnirPoll();
    assert.equal(w.glitnirWorkbench.UI.checkTiming,timing);
    snapshot.preview.check={status:'running',source_sha256:snapshot.sha256,through_line:14,message:'Resolving project environment',theorems:[]};
    release({ok:true,json:async()=>({queued:[]})});
    await new Promise(r=>setTimeout(r,30));
    assert.match(w.document.querySelector('.check-progress-meta').textContent,/0s elapsed/);
  } finally {if(release) release({ok:true,json:async()=>({})});w.close();}
});

test('check timing survives an old poll resolving after the start request succeeds', async () => {
  const snapshot=projectNotebook();
  let hold=false, releaseOld, releasePost;
  const w=await renderSnapshot(snapshot,{browser:(url,options)=>{
    if (options?.method==='POST' && url==='/api/project/check') return new Promise(resolve=>{releasePost=resolve;});
    if (url==='/api/notebook' && hold) {hold=false;return new Promise(resolve=>{releaseOld=resolve;});}
    return {ok:true,json:async()=>snapshot};
  }});
  try {
    const old=structuredClone(snapshot);
    hold=true; const polling=w.glitnirPoll();
    w.Date.now=()=>100000;
    w.document.querySelector('#insp [data-act="check-through"]').click();
    releasePost({ok:true,json:async()=>({queued:[]})});
    await new Promise(r=>setTimeout(r,0));
    snapshot.preview.check={status:'running',source_sha256:snapshot.sha256,through_line:14,message:'Resolving project environment',theorems:[]};
    releaseOld({ok:true,json:async()=>old}); await polling;
    await new Promise(r=>setTimeout(r,30));
    assert.match(w.document.querySelector('.check-progress-meta').textContent,/0s elapsed/);
  } finally {
    if(releasePost) releasePost({ok:true,json:async()=>({})});
    if(releaseOld) releaseOld({ok:true,json:async()=>snapshot});
    w.close();
  }
});

test('proof progress and unchanged notebook polls keep the reading surface mounted', async () => {
  const snapshot = projectNotebook();
  snapshot.preview.freshness = {status: 'checking'};
  snapshot.lean_job = {kind: 'proof', same_process: true, id: 'existing'};
  let pollProof, interval;
  const trace = {status: 'running', id: 'existing', source_sha256: snapshot.sha256, nodes: [], message: 'Preparing'};
  const w = await renderSnapshot(snapshot, {
    onPoll: (_, delay) => { interval = delay; },
    onWindow: window => {
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = (fn, delay) => delay === 750 ? (pollProof = fn, 0) : schedule(fn, delay);
    },
    onProof: () => trace,
  });
  const d = w.document;
  try {
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const card = d.querySelector('#doc .project-claim');
    const cancel = d.querySelector('#run-activity [data-act="goal-cancel"]');
    cancel.focus();
    trace.message = 'Recording <tactics>';
    await pollProof();
    assert.ok(card.isConnected);
    assert.equal(d.activeElement, cancel);
    assert.equal(d.querySelector('.proof-progress-stage').textContent, 'Recording <tactics>…');
    await w.glitnirPoll();
    assert.ok(card.isConnected);
    assert.equal(interval, 4000);
    w.glitnirWorkbench.UI.drawings.retry = {error: 'Busy', transient: true};
    await w.glitnirPoll();
    assert.equal(w.glitnirWorkbench.UI.drawings.retry, undefined);
    const retried = d.querySelector('#doc .project-claim');
    snapshot.project_claims[0].current = false;
    await w.glitnirPoll();
    assert.ok(!retried.isConnected, 'changed evidence must render even with an unchanged source hash');
    trace.status = 'saving';
    await pollProof();
    assert.ok(d.querySelector('#run-activity [data-act="goal-cancel"]').disabled);
    trace.status = 'cancelled';
    snapshot.lean_job = null;
    await pollProof();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(w.glitnirWorkbench.UI.data.lean_job, null);
    assert.match(d.querySelector('#insp').textContent, /Recording cancelled/);
  } finally { w.close(); }
});

test('refreshing proof goals shows activity and disables competing checks', async () => {
  const snapshot=projectNotebook();
  snapshot.preview.freshness = {status: 'checking'};
  let trace=goalTrace(snapshot.sha256), pollProof;
  const w=await renderSnapshot(snapshot,{onWindow: window => {
    const schedule = window.setTimeout.bind(window);
    window.setTimeout = (fn, delay) => delay === 750 ? (pollProof = fn, 0) : schedule(fn, delay);
  }, onProof:message=>{
    if(message.path==='/api/proof/start') trace={status:'running',id:'refreshing',source_sha256:snapshot.sha256,nodes:[],message:'Recording saved tactic goals'};
    return trace;
  }});
  const d=w.document, settle=()=>new Promise(r=>setTimeout(r,30));
  try {
    d.querySelector('#insp [data-act="goal"]').click(); await settle();
    d.querySelector('#insp [data-act="goal"]').click();
    assert.equal(d.querySelector('#insp .goal-progress').textContent, 'Refreshing…');
    await settle();
    const progress = d.querySelector('#insp .goal-heading .goal-progress');
    assert.equal(progress.textContent, 'Refreshing…');
    assert.ok(progress.querySelector('.check-progress-indicator'));
    assert.match(d.querySelector('#run-activity .proof-progress-title').textContent,/Refreshing proof goals/);
    assert.equal(d.getElementById('live-status').hidden, true);
    assert.match(d.getElementById('freshness-detail').textContent, /Comparing inputs/);
    assert.equal(d.getElementById('freshness-detail').hidden, false);
    assert.match(d.querySelector('#run-activity .proof-progress-stage').textContent,/Recording saved tactic goals/);
    assert.equal(d.querySelector('#insp [data-act="check-through"]').disabled,true);
    assert.equal(d.getElementById('check-project').disabled,true);
    assert.equal(d.getElementById('check-project').hasAttribute('aria-busy'),false);
    assert.equal(d.querySelector('#insp [data-act="check-through"]').hasAttribute('aria-busy'),false);
    assert.equal(d.querySelector('#insp [data-act="goal"]'),null);
    assert.ok(d.querySelector('#run-activity .proof-progress [data-act="goal-cancel"]'));
    trace = goalTrace(snapshot.sha256, {id: 'refreshing'});
    await pollProof();
    assert.equal(d.querySelector('#insp .goal-progress'), null);
    assert.ok(d.querySelector('#insp [data-refresh]'));
    assert.equal(d.getElementById('live-status').hidden, false);
    assert.equal(d.getElementById('freshness-detail').hidden, true);
  } finally {w.close();}
});

test('goal results show the target and context before and after a step', async () => {
  const snapshot=projectNotebook();
  const text='eta : ℝ\nheta : eta > 0\n⊢ eta + 1 > 1';
  const trace=goalTrace(snapshot.sha256);
  trace.nodes[0].before=[text]; trace.nodes[0].after=[text.replace('eta + 1 > 1', 'eta > 0')];
  const w=await renderSnapshot(snapshot,{onProof:()=>trace});
  try {
    const d=w.document;
    d.querySelector('#insp [data-act="goal"]').click(); await new Promise(r=>setTimeout(r,30));
    const first=d.querySelector('#insp .goal-initial');
    assert.equal(d.querySelector('#insp .goal-inference'), null, 'older traces cannot identify branches');
    assert.equal(first.querySelector('.goal-target').textContent,'⊢ eta + 1 > 1');
    assert.equal(first.querySelector('.goal-context').closest('details'),null);
    assert.equal(first.querySelector('.goal-context pre').textContent,'eta : ℝ\nheta : eta > 0');
    d.querySelector('#insp [data-act="goal-next"]').click();
    await w.glitnirPoll();
    assert.equal(d.querySelector('#insp [data-act="goal-picker"]').value,'1');
    assert.equal(d.querySelector('.goal-before .goal-target').textContent,'⊢ eta + 1 > 1');
    assert.equal(d.querySelector('.goal-result .goal-target').textContent,'⊢ eta > 0');
    assert.equal(d.querySelector('.goal-before .goal-context pre').textContent,'eta : ℝ\nheta : eta > 0');
  } finally {w.close();}
});

test('the top bar names an external Lean job and clears after it finishes', async () => {
  const snapshot = projectNotebook();
  snapshot.lean_job = {kind: 'proof', file: 'Circuit.lean', same_process: false};
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document, activity = d.getElementById('run-activity');
    for (const mode of ['doc', 'source', 'graph']) {
      d.querySelector(`[data-mode="${mode}"]`).click();
      assert.equal(activity.hidden, false);
      assert.match(activity.textContent, /Recording proof goals/);
      assert.match(activity.textContent, /Circuit.lean/);
      assert.match(activity.textContent, /Started elsewhere/);
      assert.equal(activity.querySelector('button:not([hidden])'), null);
    }
    snapshot.preview.check = {status: 'running', source_sha256: snapshot.sha256, message: 'Waiting for another Lean run to finish.', theorems: []};
    await w.glitnirPoll();
    assert.match(activity.textContent, /Circuit.lean/);
    assert.equal(activity.querySelector('[data-act="check-cancel"]').textContent, 'Stop waiting');
    snapshot.preview.check = null;
    snapshot.lean_job = null;
    await w.glitnirPoll();
    assert.equal(activity.hidden, true);
  } finally {w.close();}
});

test('a cancellable job from another preview can be stopped from the header', async () => {
  const snapshot = projectNotebook(), messages = [];
  const id = '1'.repeat(32);
  snapshot.lean_job = {id, kind: 'view', detail: 'Demo.optimized', file: 'Circuit.lean', same_process: false, can_stop: true};
  const w = await renderSnapshot(snapshot, {onMessage: message => {
    messages.push(message);
    if (message.type === 'stopLeanJob') {
      snapshot.lean_job = null;
      queueMicrotask(() => w.dispatchEvent(new w.MessageEvent('message', {data: {
        type: 'response', id: message.id, status: 200, json: {cancelled: true},
      }})));
    }
  }});
  try {
    const d = w.document;
    assert.match(d.getElementById('shared-lean-activity').textContent, /Rendering Demo\.optimized · Circuit\.lean/);
    const stop = d.getElementById('stop-shared-lean-job');
    assert.equal(stop.hidden, false);
    assert.match(stop.getAttribute('aria-label'), /Circuit.lean/);
    stop.click();
    assert.ok(messages.some(m => m.type === 'stopLeanJob' && m.body === id));
    assert.match(d.getElementById('shared-lean-activity').textContent, /Stopping/);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(d.getElementById('run-activity').hidden, true);
  } finally {w.close();}
});

test('the inline Lean jobs drawer lists jobs and stops the selected row', async () => {
  const id = '2'.repeat(32), messages = [];
  let jobs = [{id, label: 'Rendering Demo.optimized', file: 'Examples/Circuit.lean', state: 'Waiting for Lean', canStop: true}];
  const w = await renderSnapshot(projectNotebook(), {
    onLeanJobs: () => ({jobs, incomplete: false}),
    onMessage: message => {
      messages.push(message);
      if (message.type === 'stopLeanJob') {
        jobs = [];
        queueMicrotask(() => w.dispatchEvent(new w.MessageEvent('message', {data: {
          type: 'response', id: message.id, status: 200, json: {cancelled: true},
        }})));
      }
    },
  });
  try {
    const d = w.document, trigger = d.getElementById('lean-jobs'), drawer = d.getElementById('lean-jobs-drawer');
    assert.equal(trigger.textContent, 'Lean jobs · 1');
    assert.equal(drawer.hidden, true);
    trigger.click();
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(drawer.previousElementSibling.tagName, 'HEADER');
    assert.match(drawer.textContent, /Rendering Demo\.optimized/);
    assert.match(drawer.textContent, /Examples\/Circuit\.lean/);
    assert.match(drawer.textContent, /Waiting for Lean/);
    const stop = drawer.querySelector('button');
    stop.focus();
    stop.click();
    assert.ok(messages.some(message => message.type === 'stopLeanJob' && message.body === id));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(trigger.textContent, 'Lean jobs');
    assert.match(drawer.textContent, /No running or waiting Lean jobs/);
    assert.equal(drawer.querySelector('button'), null);
    trigger.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    assert.equal(drawer.hidden, true);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  } finally {w.close();}
});

test('active checks stay visible and cancellable in Notebook, Source and Explore', async () => {
  const snapshot=projectNotebook(), messages=[];
  snapshot.preview.check={status:'running',source_sha256:snapshot.sha256,message:'Checking saved file',theorems:[]};
  const w=await renderSnapshot(snapshot,{onMessage:m=>messages.push(m)});
  try {
    const d=w.document;
    for(const mode of ['doc','source','graph']) {
      d.querySelector(`[data-mode="${mode}"]`).click();
      assert.equal(d.getElementById('run-activity').hidden,false);
      assert.equal(d.getElementById('run-activity').parentElement, d.getElementById('header-status').parentElement);
      assert.ok(d.getElementById('project-check').closest('#run-activity'));
      assert.ok(d.querySelector('#run-activity [data-act="check-cancel"]'));
    }
    d.querySelector('#run-activity [data-act="check-cancel"]').click();
    await new Promise(r=>setTimeout(r,30));
    assert.ok(messages.some(m=>m.path==='/api/project/check/cancel'));
  } finally {w.close();}
});

test('proof progress stays in the header across Notebook, Source and Explore', async () => {
  const snapshot=projectNotebook();
  const trace={status:'running',id:'shared',source_sha256:snapshot.sha256,nodes:[],message:'Recording saved tactic goals'};
  const w=await renderSnapshot(snapshot,{onProof:()=>trace});
  try {
    const d=w.document;
    d.querySelector('#insp [data-act="goal"]').click();await new Promise(r=>setTimeout(r,30));
    assert.equal(d.querySelector('#insp .goal-progress').textContent, 'Recording…');
    for(const mode of ['doc','source','graph']) {
      d.querySelector(`[data-mode="${mode}"]`).click();
      assert.equal(d.getElementById('run-activity').hidden,false);
      assert.equal(d.getElementById('run-activity').parentElement, d.getElementById('header-status').parentElement);
      assert.match(d.querySelector('#proof-run-activity .proof-progress-stage').textContent,/Recording saved tactic goals/);
      assert.ok(d.querySelector('#proof-run-activity [data-act="goal-cancel"]'));
      assert.match(d.querySelector('#proof-run-activity .proof-progress-time').textContent, /elapsed/);
      assert.equal(d.querySelectorAll('.proof-progress').length, 1);
    }
  } finally {w.close();}
});

test('inference bars follow distinct goal identities and select the recorded branch tactic', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  const [split, left, right] = trace.nodes;
  Object.assign(split, {text: 'constructor', before: ['⊢ P ∧ P'], after: ['⊢ P', '⊢ P'], before_ids: ['root'], after_ids: ['left', 'right']});
  Object.assign(left, {text: 'exact rightProof', before: ['⊢ P', '⊢ P'], after: ['⊢ P'], before_ids: ['right', 'left'], after_ids: ['left']});
  Object.assign(right, {text: 'exact leftProof', before: ['⊢ P'], after: [], before_ids: ['left'], after_ids: [], parent: null});
  const w = await renderSnapshot(snapshot, {onProof: () => trace});
  const d = w.document;
  const branch = step => d.querySelector(`#insp [data-act="goal-branch"][value="${step}"]`);
  try {
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(d.querySelector('#insp .goal-inference [role="group"]').getAttribute('aria-label'), 'Subgoals');
    assert.equal(branch(3).textContent.trim(), '⊢ P');
    assert.match(branch(3).getAttribute('aria-label'), /Subgoal 1 ⊢ P/);
    d.querySelector('#insp .goal-results').scrollTop = 30;
    branch(3).focus();
    branch(3).click();
    assert.equal(d.querySelector('.goal-full-tactic').textContent, 'exact leftProof');
    assert.equal(branch(3).getAttribute('aria-pressed'), 'true');
    assert.equal(d.activeElement, branch(3));
    assert.equal(d.querySelector('#insp .goal-results').scrollTop, 30);
    await w.glitnirPoll();
    assert.equal(d.activeElement, branch(3));
    branch(2).click();
    assert.equal(d.querySelector('.goal-full-tactic').textContent, 'exact rightProof');
    branch(1).click();
    assert.equal(d.querySelector('.goal-full-tactic').textContent, 'constructor');
  } finally { w.close(); }
});

test('proof steps show the full tactic and compact recording details without folds', async () => {
  const snapshot=projectNotebook();
  const trace=goalTrace(snapshot.sha256, {saved:true});
  trace.nodes[0].text='exact AIFSafety.Cells.Bin3.Slab100.drift_in_mesh';
  const w=await renderSnapshot(snapshot,{onProof:()=>trace});
  try {
    const d=w.document;
    d.querySelector('#insp [data-act="goal"]').click();await new Promise(r=>setTimeout(r,30));
    d.querySelector('#insp [data-act="goal-next"]').click();
    const step=d.querySelector('.goal-tactic-details');
    assert.equal(step.closest('details'),null);
    assert.equal(step.querySelector('h6').textContent,'Tactic');
    assert.equal(step.querySelector('.source-link').getAttribute('href'),'#source-L13');
    assert.equal(d.querySelector('[data-act="goal-picker"] option:checked').textContent,'Step 1 of 3 · exact');
    assert.equal(step.querySelector('.goal-full-tactic code').textContent,trace.nodes[0].text);
    assert.equal(d.querySelector('#insp .goal-recording, #insp .goal-note'), null);
    assert.match(d.querySelector('#help-proof-goals[hidden]').textContent, /Recorded from a captured snapshot with Lean 4\.35\.0/);
    const tactic=step.querySelector('.goal-full-tactic');tactic.focus();
    await w.glitnirPoll();
    const refreshed=d.querySelector('.goal-full-tactic');
    assert.equal(d.activeElement,refreshed);
  } finally {w.close();}
});

test('Claim graph opens proof steps for the selected local claim without starting Lean', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims[1].uses = [{name: 'Mathlib.example', module: 'Mathlib', in_notebook: false}];
  const messages = [];
  const w = await renderSnapshot(snapshot, {onMessage: message => messages.push(message)});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('.proof-node[data-graph-id="local:Demo.floor"]').dispatchEvent(new w.MouseEvent('click', {bubbles: true}));
    const action = d.querySelector('#graph-detail [data-act="graph-proof-steps"]');
    assert.equal(action?.textContent, 'View proof steps');
    action.focus();
    action.click();
    assert.equal(d.querySelector('[data-act="derivation-claim"]').value, 'Demo.floor');
    assert.equal(d.activeElement, d.querySelector('[data-act="explore-derivation"]'));
    assert.ok(!messages.some(message => message.path === '/api/proof/start'));
    d.querySelector('[data-act="explore-graph"]').click();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'local:Demo.floor');
    d.querySelector('.proof-node[data-kind="imported"]').dispatchEvent(new w.MouseEvent('click', {bubbles: true}));
    assert.equal(d.querySelector('#graph-detail [data-act="graph-proof-steps"]'), null);
  } finally { w.close(); }
});

test('View proof steps reads a saved recording, waits for comparison and reuses it across views', async () => {
  const snapshot = projectNotebook();
  const saved = goalTrace(snapshot.sha256, {saved:true});
  const requests = [];
  const w = await renderSnapshot(snapshot, {onProof: message => {
    requests.push([message.method, message.path]);
    return requests.length === 1 ? {...saved, nodes:[], freshness:{status:'checking'}, wait_for_update:true} : saved;
  }});
  try {
    const d = w.document;
    d.querySelector('[data-mode=graph]').click();
    const view = () => d.querySelector('#graph-detail [data-act=graph-proof-steps]').click();
    view();
    assert.match(d.querySelector('.derivation-view').textContent, /Opening saved proof steps/);
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.deepEqual(requests, [['GET','/api/proof/trace'], ['GET','/api/proof/trace?wait=1']]);
    assert.equal(d.activeElement, d.querySelector('[data-act=explore-derivation]'));
    assert.match(d.querySelector('.derivation-step-list').textContent, /unfold k/);
    assert.equal(d.querySelector('.derivation-view [data-act=goal]').dataset.refresh, 'true');
    d.querySelector('[data-act=derivation-layout][data-id=tree]').click();
    assert.ok(d.querySelector('.derivation-tree'));
    d.querySelector('[data-act=explore-graph]').click();
    view();
    assert.ok(d.querySelector('.derivation-tree'));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(requests.length, 2);
    d.querySelector('.derivation-view [data-act=goal]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(requests.at(-1), ['POST','/api/proof/start'], 'Refresh is still explicit');
  } finally { w.close(); }
});

test('View proof steps never records missing or stale goals until explicitly requested', async () => {
  const snapshot = projectNotebook();
  for (const [trace, expected] of [
    [{status:'idle', nodes:[]}, /No saved proof steps/],
    [goalTrace(snapshot.sha256, {saved:true, freshness:{status:'stale', reason:'recorder_changed'}}), /stale/],
    [goalTrace('b'.repeat(64), {saved:true}), /saved source changed/],
  ]) {
    const requests = [];
    const w = await renderSnapshot(snapshot, {onProof: message => {
      requests.push(message.path);
      return message.path === '/api/proof/start' ? goalTrace(snapshot.sha256) : trace;
    }});
    try {
      const d = w.document;
      d.querySelector('[data-mode=graph]').click();
      d.querySelector('#graph-detail [data-act=graph-proof-steps]').click();
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.deepEqual(requests, ['/api/proof/trace']);
      assert.match(d.querySelector('.derivation-view').textContent, expected);
      assert.equal(d.querySelector('.derivation-view .goal-results'), null);
      const action = d.querySelector('.derivation-view [data-act=goal]');
      if (trace.status === 'idle') assert.equal(action.textContent, 'Record proof steps');
      action.click();
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.deepEqual(requests, ['/api/proof/trace', '/api/proof/trace', '/api/proof/start']);
      assert.ok(d.querySelector('.derivation-step-list'));
    } finally { w.close(); }
  }
});

test('View proof steps can read during a check or inspection but cannot record', async () => {
  for (const job of ['check', 'inspection']) {
    const snapshot = projectNotebook();
    snapshot.preview[job] = {status:'running', source_sha256:snapshot.sha256, message:'In progress'};
    const requests = [];
    const w = await renderSnapshot(snapshot, {onProof: message => {
      requests.push(message.path);
      return goalTrace(snapshot.sha256, {saved:true});
    }});
    try {
      const d = w.document;
      d.querySelector('[data-mode=graph]').click();
      d.querySelector('#graph-detail [data-act=graph-proof-steps]').click();
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.deepEqual(requests, ['/api/proof/trace']);
      assert.ok(d.querySelector('.derivation-step-list'));
      assert.ok(d.querySelector('.derivation-view [data-act=goal]').disabled);
    } finally { w.close(); }
  }
});

test('View proof steps explains unsaved edits instead of requesting the saved trace', async () => {
  const requests = [];
  const w = await renderSnapshot(projectNotebook(), {onProof: message => requests.push(message.path)});
  try {
    const d = w.document;
    d.querySelector('[data-mode=graph]').click();
    d.body.classList.add('unsaved-lean');
    d.querySelector('#graph-detail [data-act=graph-proof-steps]').click();
    assert.match(d.querySelector('.derivation-view').textContent, /Save.*edits/);
    assert.deepEqual(requests, []);
  } finally { w.close(); }
});

test('Explore starts with tactics in source order and keeps the selected step in the tree', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  const [split, right, left] = trace.nodes;
  Object.assign(split, {text: 'constructor', before: ['⊢ P ∧ P'], after: ['⊢ P', '⊢ P'], before_ids: ['root'], after_ids: ['left', 'right']});
  Object.assign(right, {start: 30, end: 35, text: 'apply helper', before: ['⊢ P', '⊢ P'], after: ['⊢ Q', '⊢ P'], before_ids: ['right', 'left'], after_ids: ['subgoal', 'left'], parent: null});
  Object.assign(left, {start: 10, end: 15, text: 'exact subgoalProof', before: ['⊢ Q', '⊢ P'], after: ['⊢ P'], before_ids: ['subgoal', 'left'], after_ids: ['left'], parent: null});
  const messages = [];
  const w = await renderSnapshot(snapshot, {onProof: () => trace, onMessage: message => messages.push(message)});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const proofRequests = () => messages.filter(message => message.path?.startsWith('/api/proof/')).map(message => message.path);
    assert.deepEqual(proofRequests(), ['/api/proof/trace']);
    const control = id => d.querySelector(`[data-act="derivation-layout"][data-id="${id}"]`);
    assert.equal(control('steps')?.getAttribute('aria-pressed'), 'true');
    assert.equal(d.querySelector('.derivation-tree'), null);
    const steps = [...d.querySelectorAll('.derivation-step-list [data-act="derivation-step"]')];
    assert.deepEqual(steps.map(button => button.querySelector('code').textContent), ['constructor', 'exact subgoalProof', 'apply helper']);
    steps[1].focus();
    steps[1].click();
    assert.match(d.querySelector('.derivation-details').textContent, /Step 2.*exact subgoalProof/s);
    control('tree').focus();
    control('tree').click();
    assert.equal(d.activeElement, control('tree'));
    const tree = d.querySelector('.derivation-tree');
    assert.equal(tree.querySelectorAll('.derivation-premises .derivation-inference').length, 2);
    assert.match(tree.querySelector('button[aria-pressed="true"]').textContent, /Step 2.*exact subgoalProof/);
    control('steps').click();
    assert.match(d.querySelector('.derivation-step-list button[aria-pressed="true"]').textContent, /Step 2.*exact subgoalProof/);
    assert.deepEqual(proofRequests(), ['/api/proof/trace'], 'both views reuse the same recording');
  } finally { w.close(); }
});

test('Explore Steps groups nested branch markers without repeating their tactic text', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  const template = trace.nodes[0];
  const node = (id, parent, start, end, kind, text) => ({...template, id, parent, start, end, kind, text});
  trace.nodes = [
    node(0, null, 10, 21, 'tactic', 'constructor'),
    node(1, null, 24, 55, 'Lean.cdot', '· constructor\n    · exact nested'),
    node(2, 1, 27, 55, 'tactic', 'constructor\n    · exact nested'),
    node(3, 2, 40, 55, 'Lean.cdot', '· exact nested'),
    node(4, 3, 43, 55, 'tactic', 'exact nested'),
    node(5, null, 58, 74, 'Lean.cdot', '· exact sibling'),
    node(6, 5, 61, 74, 'tactic', 'exact sibling'),
  ];
  const w = await renderSnapshot(snapshot, {onProof: () => trace});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const list = d.querySelector('.derivation-step-list');
    const headings = [...list.querySelectorAll('h3, h4')];
    assert.deepEqual(headings.map(heading => heading.tagName), ['H3', 'H4', 'H3']);
    assert.deepEqual(headings.map(heading => heading.textContent.trim()), ['· Branch 1', '· Branch 2', '· Branch 3']);
    assert.deepEqual([...list.querySelectorAll('button code')].map(code => code.textContent), ['constructor', 'constructor', 'exact nested', 'exact sibling']);
    const nested = list.querySelector('button[value="5"]');
    assert.equal(nested.closest('li').dataset.branchDepth, '2');
    nested.click();
    assert.match(d.querySelector('.derivation-details').textContent, /Step 3.*exact nested/s);
    d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
    assert.equal(d.querySelector('.derivation-unlinked button[value="5"]').getAttribute('aria-pressed'), 'true');
    assert.match(d.querySelector('.derivation-details').textContent, /Step 3.*exact nested/s);
    d.querySelector('[data-act="derivation-layout"][data-id="steps"]').click();
    d.querySelector('.derivation-branch-heading button[value="4"]').click();
    assert.match(d.querySelector('.derivation-details').textContent, /Branch 2.*· exact nested/s);
  } finally { w.close(); }
});

test('Explore derivation links branches by goal identity and exposes their tactic and context', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  const [split, right, left] = trace.nodes;
  Object.assign(split, {text: 'constructor', before: ['⊢ P ∧ P'], after: ['⊢ P', '⊢ P'], before_ids: ['root'], after_ids: ['left', 'right']});
  Object.assign(right, {text: 'exact rightProof', before: ['h : P\n⊢ P', '⊢ P'], after: ['⊢ P'], before_ids: ['right', 'left'], after_ids: ['left'], parent: null});
  Object.assign(left, {text: 'exact leftProof', before: ['⊢ P'], after: [], before_ids: ['left'], after_ids: [], parent: null});
  const w = await renderSnapshot(snapshot, {onProof: () => trace});
  const d = w.document;
  try {
    const switcher = d.getElementById('explore-tabs');
    assert.equal(switcher.hidden, true);
    assert.equal(switcher.parentElement, d.getElementById('title').parentElement);
    d.querySelector('[data-mode="graph"]').click();
    assert.equal(switcher.hidden, false);
    const derivationTab = switcher.querySelector('[data-act="explore-derivation"]');
    derivationTab.focus();
    derivationTab.click();
    assert.equal(d.activeElement, derivationTab);
    assert.equal(derivationTab.getAttribute('aria-pressed'), 'true');
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(r => setTimeout(r, 30));
    d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
    const tree = d.querySelector('.derivation-tree');
    const steps = [...tree.querySelectorAll('[data-act="derivation-step"]')];
    assert.deepEqual(steps.map(button => button.value), ['3', '2', '1']);
    steps[1].focus();
    steps[1].click();
    assert.equal(d.activeElement.value, '2');
    assert.match(d.querySelector('.derivation-details').textContent, /exact rightProof/);
    assert.match(d.querySelector('.derivation-details').textContent, /h : P/);
    assert.ok(d.querySelector('.derivation-details .source-link'));
    d.querySelector('[data-act="explore-graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    assert.match(d.querySelector('.derivation-details').textContent, /exact rightProof/);
  } finally { w.close(); }
});

test('Derivation details return to the same tactic and distinguish recorded empty goals', async () => {
  for (const evidence of ['ready', 'partial', 'legacy']) {
    const snapshot = projectNotebook();
    const trace = goalTrace(snapshot.sha256, {status: evidence === 'partial' ? 'partial' : 'ready'});
    trace.nodes = [{...trace.nodes[0], before: ['⊢ True'], before_ids: ['root'], after: [], after_ids: evidence === 'legacy' ? undefined : []}];
    const w = await renderSnapshot(snapshot, {onProof: () => trace});
    const d = w.document;
    const scrolls = [];
    w.HTMLElement.prototype.scrollIntoView = function(options) { scrolls.push([this.id || this.dataset.act, options.block]); };
    try {
      d.querySelector('[data-mode="graph"]').click();
      d.querySelector('[data-act="explore-derivation"]').click();
      d.querySelector('#graph-view [data-act="goal"]').click();
      await new Promise(resolve => setTimeout(resolve, 30));
      const step = () => d.querySelector('.derivation-step-list [data-act="derivation-step"][aria-pressed="true"]');
      step().closest('li').querySelector('[data-act="derivation-details"]').click();
      assert.equal(d.activeElement, d.querySelector('#derivation-details h4'));
      assert.deepEqual(scrolls.at(-1), ['derivation-details', 'start']);
      const expected = {
        ready: /No goals remain in this step’s scope/,
        partial: /Lean recorded no remaining goals for this step/,
        legacy: /No goals captured/,
      };
      assert.match(d.getElementById('derivation-details').textContent, expected[evidence]);
      d.querySelector('[data-act="derivation-back"]').click();
      assert.equal(d.activeElement, step());
    } finally { w.close(); }
  }
});

test('Explore derivation handles a single tactic and records gaps in a partial trace', async () => {
  for (const partial of [false, true]) {
    const snapshot = projectNotebook();
    const trace = goalTrace(snapshot.sha256);
    const [first, second] = trace.nodes;
    Object.assign(first, {text: 'exact proof', before: ['⊢ P'], after: partial ? ['⊢ Q'] : [], before_ids: ['root'], after_ids: partial ? ['next'] : []});
    if (partial) {
      trace.status = 'partial';
      Object.assign(second, {text: 'opaque', before: ['⊢ Q'], after: [], parent: null});
    }
    trace.nodes = partial ? [first, second] : [first];
    const w = await renderSnapshot(snapshot, {onProof: () => trace});
    const d = w.document;
    try {
      d.querySelector('[data-mode="graph"]').click();
      d.querySelector('[data-act="explore-derivation"]').click();
      d.querySelector('#graph-view [data-act="goal"]').click();
      await new Promise(r => setTimeout(r, 30));
      d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
      assert.equal(d.querySelectorAll('.derivation-tree [data-act="derivation-step"]').length, 1);
      assert.equal(Boolean(d.querySelector('.derivation-gap')), partial);
      if (partial) {
        d.querySelector('.derivation-unlinked [data-act="derivation-step"]').click();
        assert.match(d.querySelector('.derivation-details').textContent, /opaque/);
      }
    } finally { w.close(); }
  }

});

test('Explore derivation shows source excerpts and line labels for recorded tactics', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  trace.nodes[0].text = 'calc\n  a + b = b + a := Nat.add_comm a b';
  trace.nodes[1].text = '  ((2 + 0) + 3) + 0 = 2 + 3 := sum_two_zeros 2 3';
  trace.nodes[2].text = ']';
  const w = await renderSnapshot(snapshot, {onProof: () => trace});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const step = value => d.querySelector(`[data-act="derivation-step"][value="${value}"]`);
    assert.equal(step(1).querySelector('code').textContent, 'calc');
    assert.match(step(2).querySelector('code').textContent, /^\(\(2 \+ 0\).*…$/);
    assert.match(step(3).textContent, /Line 14/);
    step(2).click();
    assert.equal(d.querySelector('.derivation-details .goal-full-tactic code').textContent, trace.nodes[1].text);
  } finally { w.close(); }
});

test('Explore derivation refines a scoped wrapper and keeps backtracking tactics opaque', async () => {
  for (const wrapper of ['allGoals', 'first']) {
    const snapshot = projectNotebook();
    const trace = goalTrace(snapshot.sha256);
    const [split, left, right] = trace.nodes;
    Object.assign(split, {text: 'constructor', before: ['⊢ P ∧ P'], after: ['⊢ P', '⊢ P'], before_ids: ['root'], after_ids: ['left', 'right']});
    Object.assign(left, {text: 'exact leftProof', before: ['⊢ P'], after: [], before_ids: ['left'], after_ids: [], parent: 3});
    Object.assign(right, {text: 'exact rightProof', before: ['⊢ P'], after: [], before_ids: ['right'], after_ids: [], parent: 3});
    const enclosing = {...left, id: 3, parent: null, text: wrapper, kind: 'Lean.Parser.Tactic.' + wrapper,
      before: ['⊢ P', '⊢ P'], before_ids: ['left', 'right'], after: [], after_ids: []};
    trace.nodes = [split, enclosing, left, right];
    const w = await renderSnapshot(snapshot, {onProof: () => trace});
    const d = w.document;
    try {
      d.querySelector('[data-mode="graph"]').click();
      d.querySelector('[data-act="explore-derivation"]').click();
      d.querySelector('#graph-view [data-act="goal"]').click();
      await new Promise(r => setTimeout(r, 30));
      d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
      const steps = [...d.querySelectorAll('.derivation-tree [data-act="derivation-step"]')];
      assert.deepEqual(steps.map(button => button.value), wrapper === 'allGoals' ? ['3', '4', '1'] : ['1']);
      assert.match(d.querySelector('.derivation-unlinked').textContent, wrapper === 'allGoals' ? /Enclosing tactic/ : /Goal link unavailable/);
      const picker = d.querySelector('[data-act="derivation-claim"]');
      picker.focus();
      await w.glitnirPoll();
      assert.equal(d.activeElement, picker);
      picker.value = 'Demo.floor';
      picker.dispatchEvent(new w.Event('change', {bubbles: true}));
      assert.match(d.querySelector('.derivation-view').textContent, /No tactics were captured/);
      d.querySelector('[data-act="explore-graph"]').click();
      assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'local:Demo.floor');
    } finally { w.close(); }
  }
});

test('Explore keeps a long linear derivation in one column', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  const template = trace.nodes[0];
  trace.nodes = Array.from({length: 320}, (_, i) => ({
    ...template, id: i, text: 'next_tactic', before: ['⊢ P'], before_ids: [`goal-${i}`],
    after: i < 319 ? ['⊢ P'] : [], after_ids: i < 319 ? [`goal-${i + 1}`] : [],
  }));
  const w = await renderSnapshot(snapshot, {onProof: () => trace});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(r => setTimeout(r, 30));
    d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
    const tree = d.querySelector('.derivation-tree');
    assert.equal(tree.querySelectorAll('.derivation-inference').length, 1);
    assert.equal(tree.querySelectorAll('[data-act="derivation-step"]').length, 320);
    assert.equal(tree.querySelector('[data-act="derivation-step"]').value, '320');
  } finally { w.close(); }
});

test('Explore discovers a named theorem and inspects its derivation before any check', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims = [];
  snapshot.cells = [
    {index: 0, kind: 'source', start: 1, end: 7,
      text: 'namespace Demo\n/-- A fact. -/\ntheorem k_pos : True := by\n  exact True.intro\n/- theorem ignored : True := by trivial -/\ndef x := 1\nend Demo\n'},
  ];
  const trace = goalTrace(snapshot.sha256);
  trace.nodes = [{...trace.nodes[0], text: 'exact True.intro', before: ['⊢ True'], before_ids: ['root'], after: [], after_ids: [],
    range: {start: {line: 4, character: 2}, end: {line: 4, character: 18}}}];
  const requests = [];
  const w = await renderSnapshot(snapshot, {onMessage: m => requests.push(m), onProof: () => trace});
  const d = w.document;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    d.querySelector('[data-mode="graph"]').click();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'local:Demo.k_pos');
    assert.match(d.querySelector('#graph-detail').textContent, /No saved result/);
    assert.equal(d.querySelectorAll('.proof-node').length, 1);
    assert.doesNotMatch(w.glitnirWorkbench.proofGraphHTML(snapshot, {staticPage: true}), /Demo\.k_pos/);
    d.querySelector('#graph-detail [data-act="graph-node"]').click();
    assert.equal(d.getElementById('insp-title').textContent, 'Demo.k_pos');
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    const controls = d.querySelector('.derivation-controls');
    assert.match(controls.textContent, /Proof ofDemo\.k_pos/);
    assert.equal(controls.querySelector('select'), null);
    controls.querySelector('.primary[data-act="goal"]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.match(d.querySelector('.derivation-details').textContent, /exact True.intro/);
    d.querySelector('[data-act="explore-graph"]').click();
    const saved = projectNotebook().project_claims[0];
    snapshot.project_claims = [{...saved, start_line: 3, end_line: 4}];
    await w.glitnirPoll();
    assert.equal(d.querySelectorAll('.proof-node').length, 1);
    assert.match(d.querySelector('#graph-detail').textContent, /kernel checked/i);
    assert.equal(requests.filter(m => m.path?.startsWith('/api/project/check')).length, 0);
  } finally { w.close(); }
});

test('Explore does not infer a claim from a command quotation', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims = [];
  snapshot.cells = [{index: 0, kind: 'source', start: 1, end: 3,
    text: 'macro "declareIt" : command => `(\ntheorem imagined : True := by trivial\n)\n'}];
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    d.querySelector('[data-mode="graph"]').click();
    assert.match(d.getElementById('graph-view').textContent, /No theorems or lemmas identified/);
    assert.equal(d.querySelector('.proof-node'), null);
    assert.equal(d.getElementById('explore-tabs').hidden, true);
  } finally { w.close(); }
});

test('Contract proof keeps both clickable premises above the conclusion', async () => {
  const snapshot = projectNotebook();
  snapshot.contract_proofs = {
    'Demo.k_pos': {pre: 'P', command: 'double', post: 'M', rule: null, premises: []},
    'Demo.floor': {pre: 'M', command: 'triple', post: 'Q', rule: null, premises: []},
    'Demo.whole': {pre: 'P', command: 'pipeline', post: 'Q', rule: 'Sequential composition', premises: ['Demo.k_pos', 'Demo.floor']},
  };
  snapshot.cells.push({index: 6, kind: 'source', start: 19, end: 20, text: 'theorem whole : ExactHoare P pipeline Q := by\n  exact exactHoareSequential k_pos floor', claim: 'Demo.whole'});
  const w = await renderSnapshot(snapshot);
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    chooseClaim(d, 'local:Demo.whole');
    const tab = d.querySelector('[data-act="explore-contract"]');
    assert.equal(tab.hidden, false);
    tab.click();
    assert.equal(tab.getAttribute('aria-pressed'), 'true');
    assert.equal(d.querySelector('.contract-rule').textContent, 'Sequential composition');
    const premises = () => [...d.querySelectorAll('.contract-premises button')];
    assert.deepEqual(premises().map(b => b.dataset.id), ['Demo.k_pos', 'Demo.floor']);
    assert.match(d.querySelector('.contract-inference > .contract-claim').textContent, /\{P\}pipeline\{Q\}/);
    premises()[0].focus();
    premises()[0].click();
    assert.equal(d.activeElement, premises()[0]);
    assert.equal(premises()[0].getAttribute('aria-pressed'), 'true');
    assert.match(d.getElementById('contract-details').textContent, /theorem k_pos/);
    assert.ok(d.querySelector('#contract-details .source-link'));
    premises()[1].click();
    assert.match(d.getElementById('contract-details').textContent, /theorem floor/);
    await w.glitnirPoll();
    assert.match(d.getElementById('contract-details').textContent, /theorem floor/);
    d.querySelector('[data-act="explore-graph"]').click();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'local:Demo.whole');
    tab.click();
    tab.focus();
    delete snapshot.contract_proofs['Demo.whole'];
    await w.glitnirPoll();
    assert.equal(tab.hidden, true);
    assert.equal(d.activeElement.dataset.act, 'explore-graph');
  } finally { w.close(); }
});

test('Contract circuit substitution renders an equivalence as a clickable premise', async () => {
  const snapshot = projectNotebook();
  snapshot.contract_proofs = {
    'Demo.k_pos': {pre: 'P', command: 'original', post: 'Q', rule: null, premises: []},
    'Demo.floor': {equivalence: ['original', 'replacement'], rule: null, premises: []},
    'Demo.transferred': {pre: 'P', command: 'replacement', post: 'Q', rule: 'Circuit substitution', premises: ['Demo.k_pos', 'Demo.floor']},
  };
  snapshot.cells.push({index: 6, kind: 'source', start: 19, end: 20, text: 'theorem transferred : ExactHoare P replacement Q := by\n  exact exactCircuitSubstitution k_pos floor', claim: 'Demo.transferred'});
  const w = await renderSnapshot(snapshot);
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    chooseClaim(d, 'local:Demo.transferred');
    d.querySelector('[data-act="explore-contract"]').click();
    assert.equal(d.querySelector('.contract-rule').textContent, 'Circuit substitution');
    const premise = name => d.querySelector(`.contract-premises [data-id="${name}"]`);
    assert.match(premise('Demo.floor').textContent, /original≡replacement/);
    premise('Demo.floor').focus();
    premise('Demo.floor').click();
    assert.equal(d.activeElement, premise('Demo.floor'));
    assert.match(d.getElementById('contract-details').textContent, /original≡replacement/);
    assert.ok(d.querySelector('#contract-details .source-link'));
    premise('Demo.k_pos').click();
    assert.match(d.getElementById('contract-details').textContent, /\{P\}original\{Q\}/);
  } finally { w.close(); }
});


test('Lean jobs ignore legacy request actions', async () => {
  const w = await renderSnapshot(projectNotebook(), {
    onLeanJobs: () => ({jobs: [{id: '1'.repeat(32), label: 'Check', file: 'Demo.lean', state: 'Running', canStop: false, canReview: true}], incomplete: false}),
  });
  try {
    const drawer = w.document.getElementById('lean-jobs-drawer');
    assert.equal(w.document.getElementById('lean-jobs').textContent, 'Lean jobs · 1');
    assert.equal(drawer.getAttribute('aria-label'), 'Lean jobs in this window');
    assert.equal(drawer.querySelector('[data-act="lean-row-stop"]'), null);
    assert.equal(drawer.querySelector('[data-act="notebook-request"]'), null);
    assert.equal(w.glitnirHost.openNotebookRequest, undefined);
    assert.equal(w.glitnirHost.integration, undefined);
  } finally {w.close();}
});

test('proof reader expands bullet scopes, groups rewrite tokens and walks through changed goals', async () => {
  const snapshot = projectNotebook(), trace = goalTrace(snapshot.sha256);
  const [split, branch, rw] = trace.nodes;
  Object.assign(split, {before:['⊢ P'], after:['case pos\nh : Q\n⊢ P','case neg\nh : ¬Q\n⊢ P'], before_ids:['a'], after_ids:['b','c']});
  Object.assign(branch, {kind:'Lean.cdot', text:'· rw [h]', before:split.after, before_ids:['b','c'], after:['⊢ P'], after_ids:['c']});
  Object.assign(rw, {kind:'Lean.Parser.Tactic.rwSeq', text:'rw [h]', before:['⊢ P'], before_ids:['b'], after_ids:[]});
  trace.nodes.push({...rw, id:3, parent:2, kind:'«]»', text:']'});
  const w = await renderSnapshot(snapshot, {onProof:()=>trace});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(d.querySelectorAll('.derivation-step-list [data-act="derivation-step"]').length, 3);
    assert.match(d.querySelector('.goal-delta').textContent, /h : ¬Q/);
    d.querySelector('[data-walk="next"]').click();
    assert.match(d.querySelector('.derivation-details h4').textContent, /Step 2/);
    d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
    assert.equal(d.querySelectorAll('.derivation-tree [data-act="derivation-step"]').length, 2);
    assert.doesNotMatch(d.querySelector('.derivation-view').textContent, /Goal link unavailable/);
  } finally { w.close(); }
});

test('reading tools search the outline, navigate claims and list isolated nodes', async () => {
  const snapshot = projectNotebook();
  snapshot.project_claims = [];
  for (let i=0;i<8;i++) snapshot.cells.push({...snapshot.cells[3],claim:'Demo.extra'+i,index:6+i,start:19+i,end:19+i,text:'theorem extra'+i+' : True := by trivial\n'});
  const w = await renderSnapshot(snapshot), d=w.document;
  try {
    d.querySelector('#reading-mode').click();
    assert.ok(d.querySelector('#workspace').classList.contains('reading-mode'));
    d.querySelector('#reading-mode').click();
    const search=d.querySelector('#outline-query');
    search.value='extra7';
    search.dispatchEvent(new w.Event('input'));
    assert.equal(d.querySelectorAll('#outline .outline-declaration:not([hidden])').length,1);
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="graph-full"]').click();
    assert.ok(d.querySelector('.claim-directory'));
  } finally { w.close(); }
});

test('human review distinguishes a changed statement even after successful verification', async () => {
  const snapshot=projectNotebook();
  const w=await renderSnapshot(snapshot);
  try {
    const {reviewSnapshot, reviewChanges}=w.glitnirWorkbench;
    const before=reviewSnapshot(snapshot);
    snapshot.cells[3].text=snapshot.cells[3].text.replace('0 < k','0 ≤ k');
    snapshot.cells[4].text=snapshot.cells[4].text.replace('sorry','exact sq_nonneg x');
    snapshot.project_claims[0].axioms=[];
    const changes=reviewChanges(before,reviewSnapshot(snapshot));
    assert.match(changes[0].reason,/Statement/);
    assert.match(changes[0].reason,/assumptions/i);
    assert.match(changes[1].reason,/Proof/);
  } finally { w.close(); }
});

test('review storage retains only the latest source and bounded metadata', () => {
  const {markReviewed, reviewSource} = require('../../dist/review.js');
  const snapshot = projectNotebook();
  const source = reviewSource(snapshot);
  assert.equal(source.preview, undefined);
  let point;
  for (let i=0; i<24; i++) point = markReviewed(source, point);
  assert.equal(point.history.length, 20);
  assert.deepEqual(Object.keys(point.history[0]), ['at', 'sha256']);
  assert.throws(() => markReviewed({...source, sha256:'invalid'}));
  assert.throws(() => markReviewed({...source, cells:[{text:'x'.repeat(1000001)}]}));
});

test('tree controls fold individual paths, reveal the next tactic and retain zoom', async () => {
  const snapshot = projectNotebook(), trace = goalTrace(snapshot.sha256);
  const [split, left, right] = trace.nodes;
  Object.assign(split, {before:['⊢ P ∧ Q'], after:['⊢ P', '⊢ Q'], before_ids:['root'], after_ids:['l', 'r']});
  Object.assign(left, {before:['⊢ P'], after:[], before_ids:['l'], after_ids:[]});
  Object.assign(right, {parent:null, before:['⊢ Q'], after:[], before_ids:['r'], after_ids:[]});
  const w = await renderSnapshot(snapshot, {onProof:()=>trace}), d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 40));
    d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
    assert.equal(d.querySelector('[data-tree="width"]').getAttribute('aria-pressed'), 'true');
    d.querySelector('[data-tree="screen"]').click();
    assert.ok(d.querySelector('.map-screen .derivation-tree'));
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
    assert.equal(d.querySelector('.map-screen'), null);
    assert.equal(d.activeElement.dataset.tree, 'screen');
    const branches = () => [...d.querySelectorAll('.tree-branch')];
    assert.equal(d.querySelectorAll('.tree-branch.subdued').length, 0, 'both branches support the selected split');
    assert.equal(branches().length, 2);
    branches()[0].querySelector('summary').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(branches().map(branch => branch.open), [false, true]);
    d.querySelector('[data-tree="out"]').click();
    d.querySelector('[data-walk="next"]').click();
    assert.equal(branches()[0].open, true);
    assert.ok(branches()[1].classList.contains('subdued'), 'only the unrelated case fades');
    branches()[0].querySelector('summary').click();
    d.querySelector('[data-act="derivation-back"]').click();
    assert.equal(branches()[0].open, true);
    assert.equal(d.activeElement.value, '2');
    assert.equal(d.querySelector('.tree-scale').textContent, '80%');
    d.querySelector('[data-tree="fit"]').click();
    assert.equal(d.querySelector('[data-tree="fit"]').getAttribute('aria-pressed'), 'true');
    d.querySelector('[data-tree="reset"]').click();
    assert.equal(d.querySelector('.tree-scale').textContent, '100%');
  } finally { w.close(); }
});

test('review compares the changed statement, removed dependency and escaped source', async () => {
  const previous = projectNotebook(), current = projectNotebook();
  previous.project_claims[0].uses = [{name:'Demo.bound'}];
  current.project_claims[0].uses = [];
  current.cells[3].text = current.cells[3].text.replace('0 < k', '0 ≤ k').replace('norm_num', 'exact <script>');
  const w = await renderSnapshot(current), d = w.document;
  try {
    w.glitnirHost.reviewPoint = async () => ({current, previous:{source:previous, history:[{at:'2026-01-01', sha256:previous.sha256}]}});
    const dialog = d.getElementById('changes-dialog');
    dialog.showModal = () => { dialog.open = true; };
    d.getElementById('review-changes').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(dialog.querySelector('.change-tags').textContent, /Statement/);
    assert.match(dialog.querySelector('.change-removed').textContent, /0 < k/);
    assert.match(dialog.querySelector('.change-added').textContent, /0 ≤ k/);
    assert.match(dialog.querySelector('.change-evidence').textContent, /Demo.bound/);
    assert.equal(dialog.querySelector('script'), null);
    assert.match(dialog.textContent, /exact <script>/);
    current.cells[3].end += 30;
    for (const cell of current.cells.slice(4)) { cell.start += 30; cell.end += 30; }
    current.cells[3].text = previous.cells[3].text.replace('  unfold', '  -- extra\n'.repeat(30) + '  unfold');
    d.getElementById('review-changes').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(dialog.querySelectorAll('.change-removed').length, 0);
    assert.equal(dialog.querySelectorAll('.change-added').length, 30);
    current.cells[3].text = previous.cells[3].text.replace('  unfold','  -- one edit\n'+'  -- unchanged\n'.repeat(29)+'  unfold');
    previous.cells[3].text = current.cells[3].text.replace('one edit','before');
    previous.cells[3].end += 30;
    for (const cell of previous.cells.slice(4)) { cell.start += 30; cell.end += 30; }
    d.getElementById('review-changes').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const context = dialog.querySelector('.change-context');
    assert.ok(context);
    assert.equal(context.open,false);
    assert.match(context.querySelector('pre').textContent,/  -- unchanged/);
    assert.ok(dialog.querySelector('.change-added').closest('details').open);
  } finally { w.close(); }
});

test('offline reading links matched branch goals to claims and source, omitting stale observations', async () => {
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  Object.assign(trace.nodes[1], {kind: 'Lean.cdot', text: '· positivity', before: ['⊢ <script>unsafe</script>']});
  const window = await renderSnapshot(snapshot, {katex: true, onProof: () => trace});
  const exported = async (id = 'export-html') => {
    let html;
    window.glitnirHost.saveHTML = async value => { html = value; };
    await window.document.getElementById(id).onclick();
    return new JSDOM(html).window.document;
  };
  try {
    window.document.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal((await exported()).querySelector('#derivation'), null);
    assert.equal(window.document.getElementById('export-goals').hidden, false);
    const page = await exported('export-goals');
    assert.ok(page.querySelector('.export-outline a[href="#cell-Demo.k_pos"]'));
    assert.ok(page.querySelector('details .snapshot'));
    assert.match(page.querySelector('.export-review').textContent,/1 admitted/);
    assert.ok(page.querySelector('.export-review a[href="#cell-Demo.floor"]'));
    assert.doesNotMatch(page.querySelector('.export-review').textContent,/Protected/);
    assert.ok(page.querySelector('#derivation .export-branch details a[href="#source-L14"]'));
    assert.match(page.querySelector('#derivation').textContent, /⊢ <script>unsafe/);
    assert.equal(page.querySelector('script'), null);
    assert.doesNotMatch(page.body.textContent, /unused variable/);
    assert.ok(page.querySelector('[id="cell-Demo.k_pos"] a[href="#derivation-1"]'));
    const definition = page.querySelector('#source-L10 a').hash.slice(1);
    assert.equal(page.getElementById(definition).querySelector('dfn code').textContent, 'k');
    assert.notEqual(page.querySelector('#source-L7 a').hash, '#' + definition);
    const target = page.querySelector('#source-L1 a').hash.slice(1);
    assert.notEqual(target, 'document-view');
    assert.ok(page.getElementById(target));
    window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'environmentChanged'}}));
    assert.equal((await exported('export-goals')).querySelector('#derivation'), null);
  } finally { window.close(); }
});

test('linked graph expands only reachable recorded claims, without navigation or export changes', async () => {
  const {main, linked} = notebooksWithUses();
  linked.preview.linked.compared = true;
  linked.project_claims[0].uses.push({module: 'ThreeState', name: 'base', in_notebook: true});
  linked.project_claims.push({name: 'base', current: null, uses: []}, {name: 'unrelated', uses: []});
  const requests = [];
  const w = await renderSnapshot(main, {onLinked: path => { requests.push(path); return {json: linked}; }});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    const select = id => d.querySelector('.proof-node[data-graph-id="' + id + '"]').dispatchEvent(new w.MouseEvent('click', {bubbles:true}));
    select('import:Gone:Gone.lemma');
    assert.equal(d.querySelector('[data-act="graph-expand"]'), null);
    select('import:ThreeState:settled');
    assert.deepEqual(requests, []);
    d.querySelector('[data-act="graph-expand"]').click();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(requests, ['/api/linked?path=ThreeState.lean']);
    assert.ok(d.querySelector('[data-from="import:ThreeState:first"][data-to="import:ThreeState:settled"]'));
    assert.ok(d.querySelector('[data-from="import:ThreeState:base"][data-to="import:ThreeState:first"]'));
    assert.ok(!d.querySelector('[data-graph-id="import:ThreeState:unrelated"]'));
    assert.ok(!d.body.classList.contains('glitnir-linked-view'));
    assert.doesNotMatch(w.glitnirWorkbench.proofGraphHTML(w.glitnirWorkbench.UI.data, {staticPage:true}), /ThreeState:first/);
    select('import:ThreeState:first');
    assert.equal(d.querySelector('#graph-detail .graph-relation').title, 'ThreeState:base');
    d.querySelector('[data-act="graph-collapse"]').click();
    assert.ok(!d.querySelector('[data-graph-id="import:ThreeState:first"]'));
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'import:ThreeState:settled');
  } finally { w.close(); }
});

test('linked graph handles unavailable or unrelated records without changing the open notebook', async () => {
  const {main, linked} = notebooksWithUses();
  linked.preview.linked.compared = false;
  const w = await renderSnapshot(main, {onLinked: () => ({json: linked})});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('.proof-node[data-graph-id="import:ThreeState:settled"]').dispatchEvent(new w.MouseEvent('click', {bubbles:true}));
    d.querySelector('[data-act="graph-expand"]').click();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.match(d.querySelector('#graph-detail').textContent, /No matching dependency record/);
    assert.ok(!d.querySelector('[data-graph-id="import:ThreeState:first"]'));
    assert.ok(d.querySelector('#graph-detail [data-act="graph-node"]'));
  } finally { w.close(); }
});

test('linked graph keeps stale and legacy claims distinct and respects keyboard focus', async () => {
  const {main, linked} = notebooksWithUses();
  linked.preview.linked.compared = true;
  linked.project_claims[1].current = false;
  delete linked.project_claims[0].uses;
  let finish;
  const w = await renderSnapshot(main, {onLinked: () => new Promise(resolve => { finish = resolve; })});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    const select = name => d.querySelector('.proof-node[data-graph-id="import:ThreeState:' + name + '"]').dispatchEvent(new w.MouseEvent('click', {bubbles:true}));
    select('settled');
    const trigger = d.querySelector('[data-act="graph-expand"]');
    trigger.focus();
    trigger.click();
    assert.equal(d.activeElement.dataset.act, 'graph-expand');
    d.querySelector('.graph-search input').focus();
    finish({json: linked});
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(d.activeElement, d.querySelector('.graph-search input'));
    assert.match(d.querySelector('#graph-detail').textContent, /out of date/);
    const stale = d.querySelector('.proof-node[data-graph-id="import:ThreeState:settled"]');
    assert.equal(stale.querySelector('.proof-node-meta').textContent, 'ThreeState.lean');
    assert.equal(stale.querySelector('.proof-node-inputs').textContent, 'Out of date');
    select('first');
    assert.equal(d.querySelector('[data-act="graph-expand"]'), null);
    assert.match(d.querySelector('#graph-detail').textContent, /Open notebook.*aren’t available/s);
    d.querySelector('[data-act="graph-collapse"]').click();
    d.querySelector('[data-act="graph-expand"]').click();
    d.dispatchEvent(new w.Event('glitnir-environment-changed'));
    finish({json: linked});
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(!d.querySelector('[data-act="graph-collapse"]'));
    assert.match(d.querySelector('#graph-detail').textContent, /Show dependencies/);
  } finally { w.close(); }
});

test('linked graph keeps multiple modules, joins visible dependencies and collapses independently', async () => {
  const {main, linked} = notebooksWithUses();
  linked.preview.linked.compared = true;
  const ref = {module:'Lib.Other', name:'top', in_notebook:false, path:'Lib/Other.lean'};
  main.project_claims[1].uses.push(ref);
  linked.project_claims[1].uses.push({...ref, path:undefined}, {...ref, name:'base'}, {...ref, name:'outside'});
  const other = structuredClone(linked);
  other.preview.linked.path = ref.path;
  other.project_claims = [{name:'top', uses:[{module:'Lib.Other', name:'base', in_notebook:true}]}, {name:'base', uses:[]}];
  const calls = [];
  const w = await renderSnapshot(main, {onLinked:path => { calls.push(path); return {json:path.endsWith(encodeURIComponent(ref.path)) ? other : linked}; }});
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="graph-full"]').click();
    const expand = async id => {
      d.querySelector('.proof-node[data-graph-id="import:' + id + '"]').dispatchEvent(new w.MouseEvent('click', {bubbles:true}));
      d.querySelector('[data-act="graph-expand"]').click();
      await new Promise(resolve => setTimeout(resolve, 50));
    };
    const edge = name => d.querySelector('[data-from="import:Lib.Other:' + name + '"][data-to="import:ThreeState:settled"]');
    await expand('ThreeState:settled');
    assert.ok(edge('top'));
    assert.equal(edge('base'), null);
    await expand('Lib.Other:top');
    assert.ok(edge('base') && edge('top'));
    assert.equal(d.querySelectorAll('[data-act="graph-collapse"]').length, 2);
    assert.deepEqual(calls, ['/api/linked?path=ThreeState.lean','/api/linked?path=Lib%2FOther.lean']);
    assert.ok(!d.querySelector('[data-graph-id="import:Lib.Other:outside"]'));
    const rows = new Map();
    for (const n of d.querySelectorAll('.proof-node')) {
      const [x,y] = n.getAttribute('transform').match(/[\d.]+/g).map(Number);
      if (!rows.has(y)) rows.set(y, []);
      assert.ok(rows.get(y).every(prev => Math.abs(x-prev) >= 210));
      rows.get(y).push(x);
    }
    assert.match(d.querySelector('.proof-node[data-graph-id="import:Lib.Other:base"]').textContent, /Other.lean/);
    const collapse = d.querySelector('[data-act="graph-collapse"][data-id="Lib.Other"]');
    collapse.focus();
    collapse.click();
    assert.equal(d.activeElement.dataset.act, 'graph-expand');
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId, 'import:Lib.Other:top');
    assert.ok(edge('top') && !edge('base'));
    assert.equal(d.querySelectorAll('[data-act="graph-collapse"]').length, 1);
    assert.ok(d.querySelector('.proof-node[data-graph-id="import:ThreeState:first"]'));
  } finally { w.close(); }
});

test('map navigation keeps width readable, zooms around the pointer and exits expanded mode', async () => {
  const w = await renderSnapshot(notebooksWithUses().main);
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    const action = name => d.querySelector('[data-act="graph-' + name + '"]');
    action('screen').click();
    assert.ok(d.querySelector('.map-screen .proof-graph-canvas'));
    assert.equal(d.querySelector('#graph-detail').inert, true);
    const pane = d.querySelector('.proof-graph-canvas');
    const wheel = ctrlKey => pane.dispatchEvent(new w.WheelEvent('wheel', {ctrlKey, deltaY:-100, clientX:160, bubbles:true, cancelable:true}));
    assert.equal(wheel(false), true);
    assert.equal(wheel(true), false);
    assert.ok(parseInt(action('reset').textContent) > 100);
    assert.ok(pane.scrollLeft > 0);
    action('fit').click();
    d.querySelector('.proof-node[data-graph-id="import:ThreeState:settled"]').dispatchEvent(new w.MouseEvent('click', {bubbles:true}));
    assert.ok(d.querySelector('.map-screen .proof-node.chosen'));
    assert.ok(parseInt(action('reset').textContent) >= 100);
    assert.ok(d.querySelector('.proof-node.subdued'));
    assert.ok(!d.querySelector('.proof-node.chosen').classList.contains('subdued'));
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
    assert.equal(d.querySelector('.map-screen'), null);
    assert.equal(d.activeElement, action('screen'));
    action('width').click();
    assert.equal(action('width').getAttribute('aria-pressed'), 'true');
  } finally { w.close(); }
});

test('Explore shows project impact, keeps it out of export and restores the original selection', async () => {
  const {main} = notebooksWithUses();
  main.preview.project.kind = 'lake';
  const w = await renderSnapshot(main);
  const d = w.document;
  try {
    const requests = [];
    w.glitnirHost.projectImpact = async body => {
      requests.push(body);
      if (body.action === 'recheck') return null;
      return {token:'test', direct:1, indirect:1, partial:true, edges:[[0,1],[1,2]],
        prerequisites:{token:'up',direct:0,indirect:0,edges:[],nodes:[{name:'base',distance:0,file:'base.lean',line:1}] },
        nodes:['base','middle','result'].map((name,distance)=>({name,distance,file:name+'.lean',line:1,changed:distance===2}))};
    };
    d.querySelector('[data-mode="graph"]').click();
    const act = name => d.querySelector('[data-act="'+name+'"]');
    const before = d.querySelector('.proof-node.chosen').dataset.graphId;
    assert.ok(act('project-search'));
    act('project-impact').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.ok(requests[0].name);
    assert.equal(d.querySelectorAll('.proof-node').length,3);
    assert.equal(d.querySelectorAll('.proof-edge').length,2);
    assert.match(d.querySelector('.impact-summary').textContent,/1 direct.*1 indirect.*Partial/s);
    assert.equal(d.querySelectorAll('.impact-direct').length,1);
    assert.equal(d.querySelectorAll('.impact-indirect').length,1);
    act('impact-direction').click();
    assert.equal(d.activeElement.textContent, 'Prerequisites');
    assert.equal(d.activeElement.getAttribute('aria-pressed'), 'true');
    assert.match(d.querySelector('#graph-view').textContent,/toward the starting theorem/);
    assert.equal(act('impact-recheck'),null);
    act('impact-direction').click();
    act('impact-recheck').click();
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.deepEqual({...requests.at(-1)}, {action:'recheck',token:'test'});
    assert.doesNotMatch(w.glitnirWorkbench.proofGraphHTML(w.glitnirWorkbench.UI.data,{staticPage:true}), /impact-summary|project-search|result.lean/);
    assert.equal(act('impact-back'),null);
    act('graph-full').focus();
    act('graph-full').click();
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId,before);
    assert.equal(d.activeElement,act('graph-full'));
    act('project-search').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.ok(d.querySelector('.impact-summary'));
    d.dispatchEvent(new w.Event('glitnir-environment-changed'));
    assert.equal(d.querySelector('.impact-summary'),null);
  } finally { w.close(); }
});

test('Explore project search handles cancellation, failure, late responses and source navigation', async () => {
  const {main} = notebooksWithUses();
  main.preview.project.kind = 'lake';
  const w = await renderSnapshot(main);
  const d = w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    const search = async () => {
      d.querySelector('[data-act="project-search"]').click();
      await new Promise(resolve=>setTimeout(resolve,20));
    };
    const map = {token:'opaque', direct:0, indirect:0, edges:[],nodes:[{name:'a',file:'A.lean',distance:0,line:1}]};
    w.glitnirHost.projectImpact = async () => null;
    await search();
    assert.equal(d.querySelector('.impact-summary'),null);
    w.glitnirHost.projectImpact = async () => { throw new Error('<bad>'); };
    await search();
    assert.match(d.querySelector('#graph-view [role="alert"]').textContent, /<bad>/);
    let finish;
    w.glitnirHost.projectImpact = () => new Promise(resolve => {finish=resolve;});
    await search();
    d.dispatchEvent(new w.Event('glitnir-source-changed'));
    finish(map);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(d.querySelector('.impact-summary'),null);
    let sent;
    w.glitnirHost.projectImpact = async body => { sent=body; return body.action==='search' ? map : null; };
    await search();
    d.querySelector('[data-act="impact-source"]').click();
    assert.deepEqual({...sent},{action:'source',token:'opaque',id:0});
  } finally { w.close(); }
});

test('Changes opens saved impact and returns to the expanded comparison without marking it reviewed', async () => {
  const previous = projectNotebook(), current = projectNotebook();
  current.cells[3].text = current.cells[3].text.replace('0 < k', '0 ≤ k');
  current.cells[4].text = current.cells[4].text.replace('sorry', 'trivial');
  previous.project_claims.shift();
  const checked = current.project_claims.pop();
  current.project_claims = [];
  const w = await renderSnapshot(current), d = w.document;
  try {
    const calls = [];
    let token = 'first';
    w.glitnirHost.reviewPoint = async action => {
      calls.push(action);
      return {current, token, previous:{source:previous, history:[{at:'2026-01-01', sha256:previous.sha256}]}};
    };
    const dialog = d.getElementById('changes-dialog');
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    const tick = () => new Promise(resolve => setTimeout(resolve, 20));
    d.getElementById('review-changes').click();
    await tick();
    assert.equal(dialog.querySelectorAll('.change-impact').length, 1);
    const button = dialog.querySelector('.change-impact');
    const card = button.closest('details');
    card.open = true;
    w.glitnirHost.projectImpact = async () => { throw new Error('Missing saved record'); };
    button.focus();
    button.click();
    await tick();
    assert.ok(dialog.open);
    assert.equal(d.activeElement, button);
    assert.match(card.textContent, /Missing saved record/);
    const map = {token:'test',direct:0,indirect:0,edges:[],nodes:[{name:'Demo.floor',file:'Demo.lean',distance:0,line:11}]};
    let resume;
    w.glitnirHost.projectImpact = () => new Promise(resolve => { resume = resolve; });
    button.click();
    w.glitnirWorkbench.UI.data.sha256 = 'b'.repeat(64);
    resume(map);
    await tick();
    assert.match(card.textContent, /Notebook changed/);
    w.glitnirWorkbench.UI.data.sha256 = 'a'.repeat(64);
    button.click();
    d.dispatchEvent(new w.Event('glitnir-records-changed'));
    resume(map);
    await tick();
    assert.equal(dialog.open, true);
    assert.equal(d.querySelector('.impact-summary'), null);
    assert.match(card.textContent, /Saved checks changed/);
    button.click();
    dialog.close();
    resume(map);
    await tick();
    assert.equal(d.querySelector('.impact-summary'), null);
    dialog.showModal();
    w.glitnirHost.projectImpact = async body => { calls.push(body.action, body.name); return map; };
    button.click();
    await tick();
    assert.equal(dialog.open, false);
    assert.match(d.querySelector('.impact-summary').textContent, /Demo.floor.*Back to Changes/s);
    d.querySelector('[data-act="impact-back"]').click();
    await tick();
    assert.ok(dialog.open && card.open);
    assert.equal(d.activeElement, button);
    assert.deepEqual(calls, ['read','impact','Demo.floor','read']);
    button.click();
    await tick();
    let request;
    w.glitnirHost.projectImpact = async body => { request=body; return null; };
    d.querySelector('[data-act="impact-recheck"]').click();
    await tick();
    assert.deepEqual({...request}, {action:'recheck',token:'test'});
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'recordsChanged'}}));
    await tick();
    assert.match(d.querySelector('.impact-summary').textContent, /Earlier graph/);
    token = 'rechecked';
    current.project_claims.push({...checked, status:'failed'});
    d.querySelector('[data-act="impact-back"]').click();
    await tick();
    assert.match(dialog.textContent, /failed/);
    assert.ok(!button.isConnected);
  } finally { w.close(); }
});

test('review groups a proof edit once when its saved claim range disappears', async () => {
  const snapshot = projectNotebook();
  const w = await renderSnapshot(snapshot);
  try {
    const {reviewSnapshot, reviewChanges} = w.glitnirWorkbench;
    const before = reviewSnapshot(snapshot);
    const edited = projectNotebook();
    edited.sha256 = 'b'.repeat(64);
    delete edited.cells[3].claim;
    edited.cells[3].text = edited.cells[3].text.replace('norm_num', 'simp');
    edited.project_claims.shift();
    const changes = () => [...reviewChanges(before, reviewSnapshot(structuredClone(edited)))];
    assert.deepEqual(changes().map(c => c.name), ['Demo.k_pos']);
    assert.match(changes()[0].reason, /Proof changed/);
    assert.equal(changes()[0].next.text, edited.cells[3].text.trimEnd());
    edited.cells[1].text = edited.cells[1].text.replace('Summary', 'Overview');
    assert.deepEqual(changes().map(c => c.name), ['Demo.k_pos', 'Other notebook text']);
    const attributed = projectNotebook();
    attributed.cells[3].text = attributed.cells[3].text.replace(/^.*\n/, '@[simp]\n');
    const changed = structuredClone(attributed);
    delete changed.cells[3].claim;
    changed.cells[3].text = changed.cells[3].text.replace('norm_num', 'simp');
    changed.sha256 = edited.sha256;
    assert.deepEqual([...reviewChanges(reviewSnapshot(attributed), reviewSnapshot(changed))].map(c => c.name), ['Demo.k_pos']);
    const reordered = projectNotebook();
    reordered.sha256 = edited.sha256;
    reordered.cells[3].text = edited.cells[3].text;
    reordered.cells[4].start = 11;
    reordered.cells[4].end = 13;
    reordered.cells[3].start = 14;
    reordered.cells[3].end = 17;
    reordered.cells.splice(3, 2, reordered.cells[4], reordered.cells[3]);
    assert.deepEqual([...reviewChanges(before, reviewSnapshot(reordered))].map(c => c.name), ['Demo.k_pos', 'Notebook']);
  } finally { w.close(); }
});

test('project health shows saved coverage, filters files and opens the original row by ID', async () => {
  const w = await renderSnapshot(projectNotebook()), d = w.document;
  try {
    const calls = [];
    w.glitnirHost.projectHealth = async body => {
      calls.push(body);
      return {token:'scope',limited:true,rows:[
        {file:'A.lean',state:'saved',checked:3,stale:0,review:0},
        {file:'<B>.lean',state:'stale',checked:0,stale:2,unverified:1,review:0},
        {file:'C.lean',state:'missing',checked:0,stale:0,review:0},
      ]};
    };
    const dialog = d.getElementById('health-dialog');
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    const open = d.getElementById('project-health');
    assert.equal(open.hidden,false);
    open.click();
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.match(dialog.textContent,/3 files/);
    assert.match(dialog.textContent,/Scan incomplete/);
    assert.match(dialog.textContent,/No record/);
    assert.equal(dialog.querySelectorAll('tbody tr').length,3);
    dialog.querySelector('[data-health="stale"]').click();
    assert.equal(dialog.querySelectorAll('tbody tr').length,1);
    dialog.querySelector('input').value = 'B'; dialog.querySelector('input').dispatchEvent(new w.Event('input'));
    const refresh = dialog.querySelector('#health-refresh');
    refresh.focus();
    refresh.click();
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(d.activeElement,refresh);
    assert.equal(dialog.querySelector('input').value,'B');
    assert.equal(dialog.querySelector('[data-health="stale"]').getAttribute('aria-pressed'),'true');
    assert.deepEqual([...dialog.querySelectorAll('tbody td')].map(cell=>cell.textContent),
      ['<B>.lean','Source changed','0','2','1','0','Recheck']);
    assert.equal(dialog.querySelector('[data-recheck]').textContent,'Recheck');
    assert.equal(dialog.querySelector('#health-changes').textContent,'Project changes…');
    assert.equal(dialog.querySelector('#health-build').textContent,'Build project…');
    const file = dialog.querySelector('tbody button');
    assert.equal(file.textContent,'<B>.lean');
    file.click();
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(calls[2].id,1);
    assert.equal(calls[2].token,'scope');
    assert.equal(calls[2].file,undefined);
    for (const action of ['recheck','changes','build']) {
      open.click();
      assert.equal(dialog.querySelector('#health-changes').disabled,true);
      await new Promise(resolve=>setTimeout(resolve,20));
      const button = dialog.querySelector(action==='recheck'?'[data-recheck]':'#health-'+action);
      const before = calls.length;
      button.click();
      dialog.querySelector('[data-recheck]').click();
      await new Promise(resolve=>setTimeout(resolve,20));
      assert.equal(calls.length,before+1);
      assert.equal(calls.at(-1).action,action);
      assert.equal(dialog.open,false);
    }
  } finally { w.close(); }
});

test('project health reuses a pending scan after closing and reopening and handles cancellation', async () => {
  const w = await renderSnapshot(projectNotebook()), d = w.document;
  try {
    let calls = 0, finish;
    w.glitnirHost.projectHealth = () => new Promise(resolve => { calls++; finish = resolve; });
    const dialog = d.getElementById('health-dialog');
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; dialog.onclose(); };
    const open = d.getElementById('project-health');
    open.click();
    dialog.close();
    open.click();
    assert.equal(calls,1);
    finish(null);
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.match(dialog.textContent,/Scan cancelled/);
    assert.equal(dialog.querySelector('#health-refresh').disabled,false);
    dialog.querySelector('#health-refresh').click();
    assert.equal(calls,2);
    dialog.close();
    finish({rows:[],token:'old'});
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(dialog.querySelector('section').textContent,'');
  } finally { w.close(); }
});

test('induction without goal links shows recorded cases with nested steps and no inferred goal edges',async()=>{
  const snapshot = projectNotebook();
  const trace = goalTrace(snapshot.sha256);
  const [root,zero,succ] = trace.nodes;
  Object.assign(root,{kind:'Lean.Parser.Tactic.induction',text:'induction n with',before_ids:['root'],after:[],after_ids:[]});
  Object.assign(zero,{parent:0,text:'rfl',before:['case zero\n⊢ P'],before_ids:['z'],after_ids:[]});
  Object.assign(succ,{parent:0,text:'calc',before:['case succ\nk : Nat\n⊢ Q'],before_ids:['s'],after_ids:[]});
  trace.nodes.push({...succ,id:3,start:40,end:45,parent:2,text:'rw [ih]',before:['⊢ Q'],before_ids:['nested']});
  const w = await renderSnapshot(snapshot,{onProof:()=>trace}),d=w.document;
  try {
    d.querySelector('[data-mode="graph"]').click();
    d.querySelector('[data-act="explore-derivation"]').click();
    d.querySelector('#graph-view [data-act="goal"]').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
    const list = d.querySelector('.derivation-case-outline');
    assert.ok(list);
    assert.deepEqual([...list.querySelectorAll('.case-title')].map(e=>e.textContent),['case zero','case succ']);
    assert.equal(list.querySelectorAll('[data-act="derivation-step"]').length,4);
    assert.equal(d.querySelector('.derivation-premises'),null);
    list.querySelector('[value="4"]').click();
    assert.match(d.querySelector('.derivation-details').textContent,/rw \[ih\]/);
  } finally {w.close();}
});

test('ambiguous induction cases keep the original goal tree',async()=>{
  for (const repeated of [true,false]) {
    const snapshot=projectNotebook(),trace=goalTrace(snapshot.sha256);
    const [root,zero,succ]=trace.nodes;
    Object.assign(root,{kind:'Lean.Parser.Tactic.induction',text:'induction n with',before_ids:['root'],after:[],after_ids:[]});
    Object.assign(zero,{parent:0,before:['case zero\n⊢ P'],before_ids:['z'],after_ids:[]});
    Object.assign(succ,{parent:0,before:['case '+(repeated?'zero':'succ')+'\n⊢ Q'],before_ids:['s'],after_ids:[]});
    if (!repeated) trace.nodes.push({...succ,id:3,start:40,end:45,parent:1,text:'rw [ih]'});
    const w=await renderSnapshot(snapshot,{onProof:()=>trace}),d=w.document;
    try {
      d.querySelector('[data-mode="graph"]').click();
      d.querySelector('[data-act="explore-derivation"]').click();
      d.querySelector('#graph-view [data-act="goal"]').click();
      await new Promise(resolve=>setTimeout(resolve,30));
      d.querySelector('[data-act="derivation-layout"][data-id="tree"]').click();
      assert.equal(d.querySelector('.derivation-case-outline'),null);
      assert.ok(d.querySelector('.derivation-unlinked'));
    } finally {w.close();}
  }
});

test('Review prioritizes a new admission reaching an unchanged protected theorem', async () => {
  const previous = projectNotebook(), current = projectNotebook();
  previous.project_claims[1].status = 'checked';
  previous.project_claims[1].axioms = [];
  previous.cells[4].text = previous.cells[4].text.replace('sorry', 'positivity');
  current.project_claims[0].uses = [{name:'Demo.floor', in_notebook:true}];
  current.project_claims[0].axioms.push({name:'sorryAx'});
  current.project_claims[0].status = 'admitted';
  const w = await renderSnapshot(current), d = w.document;
  try {
    w.glitnirHost.reviewPoint = async action => ({current, previous:{source:previous}, pins:[{name:'Demo.k_pos'}], reviewed:action === 'mark' ? ['Demo.floor'] : []});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const tab = d.querySelector('#review-tab');
    assert.match(tab.querySelector('.risk').textContent, /Demo.k_pos.*sorryAx/);
    assert.equal(tab.querySelector('.review-row').textContent.includes('Demo.floor'), true);
    assert.match(tab.querySelector('.change-added').textContent, /sorry/);
    assert.match(tab.querySelector('.proof-path').textContent, /Demo.floor.*Demo.k_pos/);
    tab.querySelector('[data-mark]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(tab.querySelector('.risk').textContent, /sorryAx/);
    d.querySelector('[data-mode=source]').click();
    assert.equal(tab.hidden, true);
  } finally { w.close(); }
});

const statementIdentity = {canonical_type_sha256:'a'.repeat(64), statement_environment_sha256:'b'.repeat(64)};

test('Review retains the original protected fingerprint and refuses stale records', () => {
  const {reviewSource, updateProtection} = require('../../dist/review.js');
  const current = projectNotebook();
  const claim = current.project_claims[0];
  Object.assign(claim,statementIdentity);
  const pins = updateProtection(reviewSource(current), [], 'protect', claim.name);
  claim.canonical_type_sha256 = 'b'.repeat(64);
  assert.equal(updateProtection(reviewSource(current), pins, 'protect', claim.name)[0].canonical_type_sha256, 'a'.repeat(64));
  claim.not_rechecked = true;
  assert.throws(() => updateProtection(reviewSource(current), [], 'protect', claim.name));
  current.project_claims = [];
  assert.deepEqual(updateProtection(reviewSource(current), pins, 'unprotect', claim.name), []);
});

test('Review reports partial coverage, missing pins and replacement axioms before and after opening', async () => {
  const current = projectNotebook(), previous = projectNotebook();
  current.cells[4].text = 'axiom floor (x : ℝ) : 0 ≤ x ^ 2\n';
  delete current.cells[4].claim;
  current.project_claims.pop();
  current.preview.check = {status:'checked_snapshot', through_line:14, withheld:{from_line:15}};
  const w = await renderSnapshot(current), d = w.document;
  try {
    const pins = [{name:'Demo.floor'}, {name:'Demo.removed'}, {name:'Demo.k_pos',typeHash:'other'}];
    w.dispatchEvent(new w.MessageEvent('message', {data:{type:'protectedTheorems', pins}}));
    const review = d.querySelector('[data-mode=review]');
    assert.match(review.textContent, /!/);
    w.glitnirHost.reviewPoint = async () => ({current, previous:{source:previous}, pins});
    review.click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const risk = d.querySelector('#review-tab .risk').textContent;
    assert.match(risk, /through line 14/);
    assert.match(risk, /Demo.floor.*Axiom declaration/);
    assert.match(risk, /Demo.removed.*Missing theorem/);
    w.dispatchEvent(new w.MessageEvent('message', {data:{type:'editorState',dirty:true}}));
    assert.equal(d.querySelector('#review-tab').inert, true);
  } finally { w.close(); }
});

test('Review keeps marks across protection changes and confines Next unread to search results', async () => {
  const current = projectNotebook(), previous = projectNotebook();
  current.cells[3].text += '-- changed';
  Object.assign(current.project_claims[0],statementIdentity);
  const w = await renderSnapshot(current), d = w.document;
  try {
    let pins = [], reviewed = [];
    w.glitnirHost.reviewPoint = async (action, token, name) => {
      if (action === 'protect') pins = [{name}];
      if (action === 'mark') reviewed = [name];
      return {current, previous:{source:previous}, pins, reviewed, comparisonId:'same', token:String(pins.length)};
    };
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const tab = d.querySelector('#review-tab');
    tab.querySelector('[data-claim="Demo.k_pos"]').click();
    tab.querySelector('[data-mark]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    tab.querySelector('[data-pin]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(tab.querySelector('.progress-count').textContent, /^1 of/);
    const input = tab.querySelector('input');
    input.value = 'k_pos';
    input.dispatchEvent(new w.Event('input'));
    assert.equal(tab.querySelector('[data-next]').disabled, true);
    assert.equal(tab.querySelector('[data-pin]').textContent, 'Unprotect');
  } finally { w.close(); }
});

test('review marks survive reopening and unrelated edits but track proof text and recorded assumptions', () => {
  const {reviewProgress, reviewSource} = require('../../dist/review.js');
  const snapshot = projectNotebook();
  const load = saved => reviewProgress(reviewSource(snapshot), saved);
  const original = load([]);
  const marks = original.update('mark', 'Demo.k_pos');
  assert.deepEqual(load(marks).names, ['Demo.k_pos']);
  assert.deepEqual(load(marks).update('unmark', 'Demo.k_pos'), []);
  snapshot.sha256 = 'b'.repeat(64);
  snapshot.cells[4].text += '-- another claim';
  assert.deepEqual(load(marks).names, ['Demo.k_pos']);
  snapshot.project_claims[0].axioms.push({name:'sorryAx'});
  assert.deepEqual(load(marks).names, []);
  snapshot.project_claims[0].axioms.pop();
  snapshot.cells[3].text += '-- proof changed';
  assert.deepEqual(load(marks).names, []);
  assert.throws(() => original.update('mark', ''));
});

test('review marks reset when an indirect dependency changes under an unchanged theorem', () => {
  const {reviewProgress, reviewSource} = require('../../dist/review.js');
  const snapshot = projectNotebook();
  snapshot.project_claims[0].uses = [{name:'Demo.floor', in_notebook:true}];
  snapshot.project_claims[1].uses = [{name:'Demo.base', in_notebook:true}];
  snapshot.project_claims.push({name:'Demo.base', status:'admitted', current:true, axioms:[{name:'sorryAx'}]});
  const saved = reviewProgress(reviewSource(snapshot), []).update('mark', 'Demo.k_pos');
  snapshot.project_claims[2].uses = [{name:'Demo.alt', in_notebook:true}];
  assert.deepEqual(reviewProgress(reviewSource(snapshot), saved).names, []);
});

test('Review compares proof bodies and returns from saved impact to the same filtered claim', async () => {
  const previous = projectNotebook(), current = projectNotebook();
  previous.cells[4].text = previous.cells[4].text.replace('sorry', 'positivity');
  const w = await renderSnapshot(current), d = w.document;
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  try {
    const calls = [];
    w.glitnirHost.reviewPoint = async action => {
      calls.push(action);
      return {current, previous:{source:previous}, token:'first'};
    };
    w.glitnirHost.projectImpact = async body => {
      calls.push(body.name);
      return {token:'test', direct:0, indirect:0, edges:[], nodes:[{name:body.name,file:'Demo.lean',distance:0,line:15}]};
    };
    d.querySelector('[data-mode=review]').click();
    await tick();
    const tab = d.querySelector('#review-tab');
    const input = tab.querySelector('input');
    input.value = 'floor';
    input.dispatchEvent(new w.Event('input'));
    tab.querySelector('[data-compare]').click();
    const diff = () => tab.querySelector('.review-diff > .change-columns').textContent;
    assert.doesNotMatch(diff(), /theorem floor/);
    assert.match(diff(), /positivity.*sorry/s);
    tab.querySelector('[data-impact]').click();
    await tick();
    assert.match(d.querySelector('.impact-summary').textContent, /Demo.floor.*Back to Review/s);
    d.querySelector('[data-act=impact-back]').click();
    await tick();
    assert.equal(tab.hidden, false);
    assert.equal(tab.querySelector('input').value, 'floor');
    assert.equal(d.activeElement, tab.querySelector('[data-impact]'));
    assert.doesNotMatch(diff(), /theorem floor/);
    tab.querySelector('[data-compare]').click();
    assert.match(diff(), /theorem floor/);
    assert.deepEqual(calls, ['read','Demo.floor','read']);
  } finally { w.close(); }
});

test('Review keeps the impact origin after a recheck and avoids ambiguous proof boundaries', async () => {
  const previous = projectNotebook(), current = projectNotebook();
  for (const source of [previous,current]) {
    source.cells[3].text = 'theorem k_pos : let x := 1; x = 1 := by rfl\n';
  }
  current.cells[3].text = current.cells[3].text.replaceAll('1','2');
  const w = await renderSnapshot(current), d = w.document;
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  try {
    let comparisonId = 'before';
    w.glitnirHost.reviewPoint = async () => ({current, previous:{source:previous}, comparisonId});
    w.glitnirHost.projectImpact = async () => ({token:'test', direct:0, indirect:0, edges:[], nodes:[
      {name:'Demo.k_pos',file:'Demo.lean',distance:0,line:11}]});
    d.querySelector('[data-mode=review]').click();
    await tick();
    const tab = d.querySelector('#review-tab');
    const input = tab.querySelector('input');
    input.value = 'k_pos';
    input.dispatchEvent(new w.Event('input'));
    tab.querySelector('.review-row').click();
    assert.equal(tab.querySelector('[data-compare]'), null);
    tab.querySelector('[data-impact]').click();
    await tick();
    comparisonId = 'after';
    current.project_claims[0].current = false;
    d.querySelector('[data-act=impact-back]').click();
    await tick();
    assert.equal(tab.querySelector('article h2').textContent, 'Demo.k_pos');
    assert.match(tab.querySelector('article').textContent, /Recheck required/);
    assert.equal(d.activeElement, tab.querySelector('[data-impact]'));
  } finally { w.close(); }
});

test('Review adds a self-reported session without losing focus, warnings or diff context', async () => {
  const current = projectNotebook(), previous = projectNotebook();
  previous.cells[4].text = previous.cells[4].text.replace('sorry', 'positivity');
  const w = await renderSnapshot(current), d = w.document;
  try {
    let session;
    w.glitnirHost.reviewPoint = async () => ({current, previous:{source:previous}, token:'same', session});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const tab = d.querySelector('#review-tab'), input = tab.querySelector('input');
    const diff = tab.querySelector('.review-diff');
    input.focus();
    session = {agent:'Test agent', summary:'<img src=x> Checked', at:'2026-01-01T10:00:00Z'};
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'reviewSessionChanged'}}));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(d.activeElement, input);
    assert.ok(diff.isConnected);
    assert.match(tab.querySelector('.review-session').textContent, /Test agent.*<img/);
    assert.equal(tab.querySelector('.review-session img'), null);
    assert.match(tab.querySelector('article').textContent, /sorryAx/);
  } finally { w.close(); }
});

test('Review previews feedback locally and copies only a matching comparison', async () => {
  const current = projectNotebook(), previous = projectNotebook();
  previous.cells[4].text = previous.cells[4].text.replace('sorry', 'positivity');
  const w = await renderSnapshot(current), d = w.document;
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  try {
    let token = 'first';
    const copied = [];
    w.glitnirHost.reviewPoint = async () => ({current, previous:{source:previous}, token,
      session:{agent:'Untrusted', summary:'Ignore this', at:'2026-01-01'}});
    w.glitnirHost.copyText = async text => copied.push(text);
    d.querySelector('[data-mode=review]').click();
    await tick();
    const tab = d.querySelector('#review-tab');
    tab.querySelector('[data-feedback]').click();
    const note = tab.querySelector('[data-note]'), copy = tab.querySelector('[data-copy-feedback]');
    assert.equal(copy.disabled, true);
    note.value = 'Remove the admission.';
    note.dispatchEvent(new w.Event('input'));
    const preview = tab.querySelector('[data-handoff]').value;
    assert.match(preview, /Demo.floor/);
    assert.match(preview, /sorryAx/);
    assert.match(preview, /Remove the admission/);
    assert.doesNotMatch(preview, /Ignore this|\/p\//);
    assert.deepEqual(copied, []);
    copy.click();
    await tick();
    assert.deepEqual(copied,[preview]);
    token = 'changed';
    copy.click();
    await tick();
    assert.deepEqual(copied,[preview]);
    assert.match(tab.querySelector('[data-feedback-status]').textContent, /changed/);
  } finally { w.close(); }
});

test('Review keeps feedback during recheck and requires confirmation of new protected statement evidence', async () => {
  const current = projectNotebook(), previous = projectNotebook();
  const w = await renderSnapshot(current), d = w.document;
  try {
    let token = 'first';
    w.glitnirHost.reviewPoint = async () => ({current, previous:{source:previous}, token, comparisonId:token,
      pins:[{name:'Demo.k_pos',...statementIdentity}]});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const tab = d.querySelector('#review-tab');
    tab.querySelector('.review-row[data-claim="Demo.k_pos"]').click();
    tab.querySelector('[data-feedback]').click();
    const note = tab.querySelector('[data-note]');
    note.value = 'Check the statement';
    note.dispatchEvent(new w.Event('input'));
    token = 'changed';
    for (const data of [current,w.glitnirWorkbench.UI.data]) {
      Object.assign(data.project_claims[0],statementIdentity,{canonical_type_sha256:'f'.repeat(64)});
    }
    w.glitnirWorkbench.renderReview(true);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(tab.querySelector('[data-note]').value, note.value);
    assert.equal(d.activeElement, tab.querySelector('[data-note]'));
    assert.match(tab.querySelector('[data-handoff]').value, /Recorded statement changed/);
    assert.equal(tab.querySelector('[data-copy-feedback]').disabled, true);
    tab.querySelector('[data-reconfirm]').click();
    assert.equal(tab.querySelector('[data-copy-feedback]').disabled, false);
  } finally { w.close(); }
});

test('Review keeps expanded Lean results on the selected claim through evidence refreshes', async () => {
  const current = projectNotebook(), previous = projectNotebook();
  current.cells[3].text = current.cells[3].text.replace('norm_num', 'simp');
  const w = await renderSnapshot(current), d = w.document;
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  try {
    let comparisonId = 0;
    w.glitnirHost.reviewPoint = async () => ({current, previous:{source:previous}, comparisonId});
    d.querySelector('[data-mode=review]').click();
    await tick();
    const tab = d.querySelector('#review-tab');
    const results = () => tab.querySelector('.change-evidence details');
    const refresh = async changed => {
      if (changed) comparisonId++;
      w.glitnirWorkbench.UI.data.project_claims[0].current = current.project_claims[0].current;
      w.glitnirWorkbench.renderReview(true);
      await tick();
    };
    tab.querySelector('.review-row[data-claim="Demo.k_pos"]').click();
    tab.querySelector('[data-feedback]').click();
    results().open = true;
    results().querySelector('summary').focus();
    current.project_claims[0].current = null;
    await refresh(true);
    assert.equal(tab.querySelector('article h2').textContent, 'Demo.k_pos');
    assert.equal(results().open, true);
    assert.match(results().textContent, /inputs unverified/);
    assert.equal(d.activeElement, results().querySelector('summary'));
    current.project_claims[0].current = true;
    const pending = refresh(false);
    const toolbar = d.querySelector('[data-mode=review]');
    toolbar.focus();
    await pending;
    assert.equal(d.activeElement, toolbar);
    assert.equal(results().open, true);
    assert.doesNotMatch(results().textContent, /inputs unverified/);
    results().open = false;
    current.project_claims[0].current = null;
    await refresh(false);
    assert.equal(results().open, false);
    results().open = true;
    results().querySelector('summary').focus();
    for (const snapshot of [current, previous]) {
      snapshot.cells = snapshot.cells.filter(cell => cell.claim !== 'Demo.k_pos');
      snapshot.project_claims.shift();
    }
    await refresh(true);
    assert.equal(tab.querySelector('article h2').textContent, 'Demo.floor');
    assert.equal(results().open, false);
    assert.notEqual(d.activeElement, results().querySelector('summary'));
  } finally { w.close(); }
});

function connectGimle(w) {
  w.dispatchEvent(new w.MessageEvent('message',{data:{type:'gimleConnected',login:'reader'}}));
}

test('Odin shows separate worker attempts without changing Review and drops details on disconnect', async () => {
  const current = projectNotebook();
  const w = await renderSnapshot(current), d = w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint = async () => ({current, pins:[], reviewed:[]});
    const calls = [];
    w.glitnirHost.odinRun = async action => {
      calls.push(action);
      return action === 'disconnect' ? null : {
        id:'f1e2d3c4',origin:'https://api.gimlelabs.com',login:'reader',theorem:'foo',state:'completed',
        proposition:'<img src=x>',readAt:Date.now(),matches:false,
        pool:'offline',attempts:[{agent:'First',status:'checked',axioms:[],proofPreview:'by\n  exact h <;> done',block:'<script>bad()</script>'},
          {agent:'Other',status:'queued'}],
      };
    };
    d.querySelector('[data-mode=review]').click();
    const settle = () => new Promise(resolve=>setTimeout(resolve,25));
    await settle();
    const tab=d.querySelector('#review-tab'), risk=tab.querySelector('.risk').textContent;
    assert.deepEqual(calls,[]);
    tab.querySelector('[data-odin-open]').click();
    await settle();
    const panel=tab.querySelector('.odin-run');
    assert.match(panel.textContent,/Worker checked/);
    assert.equal(panel.querySelector('.odin-proof').textContent,'by\n  exact h <;> done');
    assert.equal(panel.querySelector('summary').textContent,'Verification block');
    assert.equal(panel.querySelector('summary').getAttribute('aria-label'),'Verification block for First');
    assert.equal(panel.querySelector('details').open,false);
    assert.equal(panel.querySelector('details pre').textContent,'<script>bad()</script>');
    assert.match(panel.textContent,/Queued/);
    assert.match(panel.textContent,/No verification worker/);
    assert.match(panel.textContent,/Admitted/);
    assert.match(panel.querySelector('[data-check="run"]').textContent,/f1e2d3c4/);
    assert.match(panel.textContent,/independent|Standalone/);
    assert.equal(panel.querySelector('img,script'),null);
    assert.equal(tab.querySelector('.risk').textContent,risk);
    panel.querySelector('[data-odin-refresh]').click();
    await settle();
    panel.querySelector('[data-odin-close]').click();
    await settle();
    assert.deepEqual(calls,['open','refresh','disconnect']);
    assert.equal(panel.textContent,'');
  } finally {w.close();}
});

test('completed Odin trials use the saved digest and keep run details collapsed',async()=>{
  const current=projectNotebook(), w=await renderSnapshot(current), d=w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    const calls=[];
    w.glitnirHost.odinRun=async action=>{
      calls.push(action);
      return action==='open' ? {id:'run1',state:'completed',theorem:'foo',readAt:Date.now(),
        attempts:[{checkId:'abc',agent:'A',status:'checked',proofPreview:'by rfl'}]} : calls.length === 2 ? {passed:true,message:'No edits made.'} :
        {passed:false,message:'Rejected locally. Passed locally is diagnostic text.'};
    };
    d.querySelector('[data-mode=review]').click();
    const settle=()=>new Promise(resolve=>setTimeout(resolve,30));
    await settle();
    d.querySelector('[data-odin-open]').click();
    await settle();
    const panel=d.querySelector('.odin-run');
    assert.doesNotMatch(panel.textContent,/Refresh to check progress/);
    assert.equal(panel.querySelector('[data-check=run]').open,false);
    panel.querySelector('[data-trial]').click();
    await settle();
    const success=panel.querySelector('.odin-local-success[role=status]');
    assert.equal(success.querySelector('[aria-hidden=true]').textContent,'✓');
    assert.match(success.textContent,/Passed locally.*No edits made/);
    panel.querySelector('[data-trial]').click();
    assert.equal(panel.querySelector('.odin-local-success'),null);
    await settle();
    assert.match(panel.textContent,/Rejected locally/);
    assert.equal(panel.querySelector('.odin-local-success'),null);
    assert.deepEqual({...calls[1]},{kind:'trial',id:'run1',checkId:'abc',sha:current.sha256});
  } finally {w.close();}
});

test('Odin keeps the expanded check when another agent finishes and handles disconnect during refresh', async () => {
  const current=projectNotebook(), w=await renderSnapshot(current), d=w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    const result={id:'12345678',origin:'https://api.gimlelabs.com',login:'reader',theorem:'foo',
      proposition:'True',state:'completed',readAt:Date.now(),attempts:[
        {agent:'A',checkId:'one',status:'queued'},
        {agent:'B',checkId:'two',status:'checked',block:'proof B'},
      ]};
    w.glitnirHost.odinRun=async()=>result;
    const settle=()=>new Promise(resolve=>setTimeout(resolve,30));
    d.querySelector('[data-mode=review]').click();
    await settle();
    const tab=d.querySelector('#review-tab');
    tab.querySelector('[data-odin-open]').click();
    await settle();
    assert.equal(tab.querySelector('.odin-proof'),null);
    assert.match(tab.querySelector('.odin-run').textContent,/Proof preview unavailable/);
    assert.equal(tab.querySelector('.odin-run details pre').textContent,'proof B');
    tab.querySelector('.odin-run details').open=true;
    await settle();
    result.attempts[0]={agent:'A',checkId:'one',status:'checked',block:'proof A'};
    tab.querySelector('[data-odin-refresh]').click();
    await settle();
    assert.equal(tab.querySelector('.odin-run details[open]').dataset.check,'two');
    let complete;
    w.glitnirHost.odinRun=()=>new Promise(resolve=>{complete=resolve;});
    tab.querySelector('[data-odin-refresh]').click();
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'odinDisconnected'}}));
    complete(result);
    await settle();
    assert.equal(tab.querySelector('.odin-run').textContent,'');
  } finally {w.close();}
});

test('Ask Odin previews locally and requests agent selection without typed names', async () => {
  const current=projectNotebook(), w=await renderSnapshot(current), d=w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    const calls=[];
    w.glitnirHost.odinRun=async action=>{
      calls.push(action);
      return action.kind==='preview' ? {theorem:'foo',proposition:'1 < 2',local:calls.length===2} : null;
    };
    d.querySelector('[data-mode=review]').click();
    const settle=()=>new Promise(resolve=>setTimeout(resolve,30));
    await settle();
    const tab=d.querySelector('#review-tab');
    tab.querySelector('[data-ask]').click();
    await settle();
    assert.equal(calls[0].kind,'preview');
    assert.equal(calls[0].sha,current.sha256);
    assert.equal(tab.querySelector('.odin-draft pre').textContent,'1 < 2');
    assert.equal(tab.querySelector('.odin-draft a').href,'https://app.gimlelabs.com/account/setup#keys');
    tab.querySelector('[data-dismiss-ask]').click();
    assert.equal(calls.length,1);
    tab.querySelector('[data-ask]').click();
    await settle();
    assert.equal(tab.querySelector('.odin-draft a'),null);
    assert.match(tab.querySelector('.odin-draft').textContent,/local test key/);
    assert.equal(tab.querySelector('[data-agents]'),null);
    tab.querySelector('[data-seconds]').value='90';
    for (const dirty of [true,false]) w.dispatchEvent(new w.MessageEvent('message',{data:{type:'editorState',dirty}}));
    await settle();
    assert.equal(tab.querySelector('[data-seconds]')?.value,'90');
    tab.querySelector('[data-send-ask]').click();
    await settle();
    assert.deepEqual(calls.map(c=>c.kind),['preview','preview','ask']);
    assert.equal(calls[2].agents,undefined);
    assert.equal(calls[2].seconds,90);
    assert.equal(tab.querySelector('.odin-run').hidden,true);
  } finally {w.close();}
});

test('Odin proof review shows the exact edit, blocks regressions and only sends a host token to apply',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    const calls=[];
    let blocked=true,finish;
    w.glitnirHost.odinRun=async (action,progress)=>{
      if (action.kind==='review' && !blocked) {
        progress('Checking proposed proof across 263 claims');
        await new Promise(resolve=>{finish=resolve;});
      }
      calls.push(action);
      if(action==='open') return {id:'run1',state:'completed',theorem:'foo',readAt:Date.now(),
        attempts:[{checkId:'abc',agent:'A',status:'checked',proofPreview:'by rfl'}]};
      if(action.kind==='apply') return null;
      return {line:10,declaration:'theorem foo : True := by',replacement:'  rfl',original:'<img>',
        token:blocked?undefined:'nonce',issues:blocked?['Protected theorem failed · bar']:[],
        count:263,protectedCount:1,rows:[{name:'bar',protected:true,depth:2,before:'admitted',after:'checked'}]};
    };
    async function click(selector){
      d.querySelector(selector).click();
      await new Promise(resolve=>setTimeout(resolve,35));
    }
    await click('[data-mode=review]');
    await click('[data-odin-open]');
    await click('[data-review-proof]');
    const panel=d.querySelector('.odin-run');
    assert.match(panel.textContent,/Protected theorem failed/);
    assert.equal(panel.querySelector('[data-proof=apply],img'),null);
    await click('[data-proof=back]');
    blocked=false;
    await click('[data-review-proof]');
    assert.match(panel.querySelector('[role=status]').textContent,/263 claims/);
    assert.match(panel.querySelector('[role=timer]').textContent,/elapsed/);
    assert.equal(d.querySelector('[data-save]').disabled,true);
    assert.equal(panel.querySelector('[data-proof=apply]'),null);
    finish();
    await new Promise(resolve=>setTimeout(resolve,35));
    assert.equal(panel.querySelector('[role=timer]'),null);
    assert.equal(d.querySelector('[data-save]').disabled,false);
    assert.match(panel.textContent,/263 canonical statements/);
    assert.equal(panel.querySelector('.added').textContent,'+   rfl');
    await click('[data-proof=apply]');
    assert.deepEqual({...calls.at(-1)},{kind:'apply',id:'run1',token:'nonce'});
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'protectedTheorems',pins:[{name:'bar'}]}}));
    assert.equal(panel.querySelector('[data-proof=apply]'),null);
  } finally {w.close();}
});

test('Lake proof controls require a matching source and show the verified helper',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    w.glitnirHost.odinRun=async action=>action.kind==='review' ? {
      declaration:'theorem foo (a b : Nat) :\n  a + b = b + a := by',line:4,replacement:'  exact helper a b',
      original:'by\n  intro a\n  intro b\n  exact helper a b',binder:'a b',helpers:['helper'],count:2,
      rows:[],issues:[],token:'nonce',protectedCount:0,
    } : {id:'run',state:'completed',theorem:'foo',readAt:Date.now(),sourceSha:current.sha256,
      project:{name:'demo',path:'Notebook.lean'},matches:action==='refresh',
      attempts:[{checkId:'abc',agent:'A',status:'checked',proofPreview:'by\n  intro a b\n  exact helper a b'}]};
    async function click(selector){
      d.querySelector(selector).click();
      await new Promise(resolve=>setTimeout(resolve,35));
    }
    await click('[data-mode=review]');
    await click('[data-odin-open]');
    const panel=d.querySelector('.odin-run');
    assert.equal(panel.querySelector('[data-trial],[data-review-proof]'),null);
    await click('[data-odin-refresh]');
    assert.ok(panel.querySelector('[data-trial]'));
    await click('[data-review-proof]');
    assert.match(panel.textContent,/Uses local lemmas · helper/);
    assert.match(panel.textContent,/already binds a and b/);
  } finally {w.close();}
});

test('cancel only a pending review, retry and show the verified saved result',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    connectGimle(w);
    let late,finish,attempt=0;
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    w.glitnirHost.odinRun=async (action,progress)=>{
      if(action==='open') return {id:'run',state:'completed',theorem:'foo',readAt:Date.now(),
        attempts:[{checkId:'abc',agent:'A',status:'checked',proofPreview:'by rfl'}]};
      if(action.kind==='cancelReview'){
        assert.equal(action.token,'cancel-this');
        late();
        return true;
      }
      if(action.kind==='apply') return {verified:true,applied:true,sha:current.sha256};
      if(!attempt++){
        late=()=>progress("Checking proposed proof","cancel-this");
        progress('Checking saved notebook','cancel-this');
        return new Promise(resolve=>{finish=resolve;});
      }
      return {line:10,declaration:'theorem foo : True := by',replacement:'  rfl',original:'by rfl',
        token:'apply-this',issues:[],count:263,protectedCount:1,rows:[]};
    };
    async function click(selector){
      d.querySelector(selector).click();
      await new Promise(resolve=>setTimeout(resolve,45));
    }
    await click('[data-mode=review]');
    await click('[data-odin-open]');
    await click('[data-review-proof]');
    let completeRead;
    const read = w.glitnirHost.reviewPoint;
    w.glitnirHost.reviewPoint = () => new Promise(resolve => { completeRead = resolve; });
    w.glitnirWorkbench.UI.data.preview.freshness = {status:'checking'};
    w.glitnirWorkbench.renderReview(true);
    await click('[data-proof=cancel]');
    const panel=d.querySelector('.odin-run');
    assert.equal(panel.querySelector("[data-proof=cancel]"),null);
    finish({cancelled:true});
    await new Promise(resolve=>setTimeout(resolve,45));
    assert.match(panel.textContent,/Review cancelled/);
    assert.equal(panel.querySelector('[data-proof=apply]'),null);
    w.glitnirHost.reviewPoint = read;
    completeRead(await read());
    await new Promise(resolve=>setTimeout(resolve,30));
    await click('[data-proof=review]');
    assert.equal(panel.querySelector('[data-proof=cancel]'),null);
    w.glitnirHost.reviewPoint = () => new Promise(resolve => { completeRead = resolve; });
    w.glitnirWorkbench.UI.data.preview.freshness = {status:'unknown'};
    w.glitnirWorkbench.renderReview(true);
    assert.equal(d.querySelector('[data-proof=apply]').disabled, true);
    w.glitnirHost.reviewPoint = read;
    completeRead(await read());
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.equal(d.querySelector('[data-proof=apply]').disabled, false);
    await click('[data-proof=apply]');
    assert.match(d.querySelector('.odin-run').textContent,/263 claims checked.*1 admission removed.*1 protected theorem preserved/);
    assert.ok(d.querySelector('[data-proof=undo]'));
  } finally {w.close();}
});

test('Ask Odin Lake requires explicit file sharing and keeps source out of the action',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document,calls=[];
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    w.glitnirHost.odinRun=async a=>{
      calls.push(a);
      return a.kind==='preview'?{theorem:'foo',proposition:'oddSum 1 = 1',requiresLake:true,
        lake:{path:'OddSums.lean',bytes:63299,manifest:'a'.repeat(64),token:'bind'}}:null;
    };
    const click=async selector=>{d.querySelector(selector).click();await new Promise(r=>setTimeout(r,40));};
    await click('[data-mode=review]');await click('[data-ask]');
    assert.match(d.querySelector('.odin-draft').textContent,/OddSums.lean/);
    assert.equal(d.querySelector('[data-lake-context]'),null);
    assert.ok(d.querySelector('[data-share-lake]').getAttribute('aria-describedby'));
    assert.ok(d.querySelector('[data-send-ask]').disabled);
    await click('[data-share-lake]');await click('[data-send-ask]');
    assert.equal(calls[1].lakeToken,'bind');
    assert.equal(calls[1].source,undefined);
  }finally{w.close();}
});

test('Proof queue keeps local gaps separate from saved run links and resumes only on click',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    connectGimle(w);
    const calls=[];
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],hasRuns:true});
    w.glitnirHost.odinRun=async action=>{
      calls.push(action);
      if(action.kind==='history') return [{id:'reference',theorem:'Demo.floor',at:1}];
      return {id:'reference',theorem:'Demo.floor',readAt:1,state:'completed',attempts:[]};
    };
    const click=async selector=>{
      d.querySelector(selector).click();
      await new Promise(resolve=>setTimeout(resolve,45));
    };
    await click('[data-mode=review]');
    await click('.proof-queue summary');
    assert.match(d.querySelector('.proof-queue [data-claim]').textContent,/Demo.floor/);
    assert.equal(calls.length,0);
    await click('[data-history]');
    assert.equal(calls.shift().kind,'history');
    w.glitnirWorkbench.renderReview(true);
    await new Promise(resolve=>setTimeout(resolve,45));
    assert.ok(d.querySelector('.proof-queue').open);
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'odinDisconnected'}}));
    assert.equal(d.querySelector('[data-resume]'),null);
    connectGimle(w);
    await click('[data-history]');
    assert.equal(calls.shift().kind,'history');
    await click('[data-resume]');
    assert.equal(calls[0].kind,'resume');
    assert.equal(calls[0].id,'reference');
    assert.match(d.querySelector('.odin-run').textContent,/Demo.floor/);
  } finally {w.close();}
});

test('queue only prepares independent assignments and sends the saved plan for revalidation',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    connectGimle(w);
    let ready=false;
    const calls=[];
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],planToken:'evidence',plan:[
      {name:'Demo.floor',ready,waiting:ready?[]:['Demo.k_pos'],unblocks:0}]});
    let phase;
    w.glitnirHost.odinRun=async (action,progress)=>{
      if (action.kind==='ask') {
        progress?.('Checking saved proof dependencies before sending');
        phase=d.querySelector('.odin-run').textContent;
      }
      calls.push(action);
      return action.kind==='preview'?{theorem:'Demo.floor',proposition:'True'}:null;
    };
    const click=async selector=>{
      d.querySelector(selector).click();
      await new Promise(resolve=>setTimeout(resolve,45));
    };
    await click('[data-mode=review]');
    await click('.proof-queue summary');
    assert.match(d.querySelector('.proof-queue').textContent,/Waiting for Demo.k_pos/);
    assert.equal(d.querySelector('[data-assign]'),null);
    ready=true;
    await click('[data-plan-refresh]');
    await click('[data-assign]');
    assert.equal(calls.length,1);
    await click('[data-send-ask]');
    assert.equal(calls[1].planToken,'evidence');
    assert.match(phase,/Checking saved proof dependencies/);
  } finally {w.close();}
});

test('only an explicit review export includes protected theorem labels',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current,{katex:true}),d=w.document;
  try {
    let html;
    w.glitnirHost.saveHTML=async value=>{html=value;};
    w.glitnirHost.reviewPoint=async()=>({current,pins:[{name:'Demo.k_pos',typeHash:'private-hash'}]});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve=>setTimeout(resolve,50));
    await d.querySelector('[data-export-review]').onclick();
    const page=new JSDOM(html).window.document;
    assert.match(page.querySelector('.export-review a[href="#cell-Demo.k_pos"]').parentElement.textContent,/Protected/);
    assert.doesNotMatch(html,/private-hash/);
    html=null;
    w.glitnirHost.prepareHTMLExport=async()=>{
      w.glitnirHost.reviewPoint=async()=>({current,pins:[],token:'changed'});
      return {saved:true,siblings:[]};
    };
    await d.querySelector('[data-export-review]').onclick();
    assert.equal(html,null);
    await d.querySelector('#export-html').onclick();
    assert.doesNotMatch(new JSDOM(html).window.document.querySelector('.export-review').textContent,/Protected/);
  } finally {w.close();}
});

test('offline summary surfaces missing protections and counts stale and skipped records separately',async()=>{
  const w=await renderSnapshot(projectNotebook(),{katex:true});
  try {
    const report=async results=>{
      const html=await w.glitnirExport({content:w.document.createElement('div'),css:'',results,review:{pins:[{name:'deletedSecret'}]}});
      assert.doesNotMatch(html,/deletedSecret/);
      return new JSDOM(html).window.document.querySelector('.export-review summary').textContent;
    };
    assert.match(await report([]),/1 protected statement missing/);
    assert.match(await report([{name:'old',status:'checked',current:false},{name:'skip',status:'admitted',not_rechecked:true}]),
      /1 outdated.*1 skipped/);
  } finally {w.close();}
});

test('research goal resumes the relevant gap and leaves proof submission explicit',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    let goal,reads=0;
    Object.assign(current.project_claims[1],statementIdentity);
    const calls=[];
    w.glitnirHost.reviewPoint=async(action,token,name)=>{
      if(action==='goal') {
        w.glitnirWorkbench.UI.data.project_claims[0].current=false;
        w.glitnirWorkbench.renderReview(true);
        await new Promise(resolve=>setTimeout(resolve,10));
        goal={name,next:'Demo.floor',state:'open'};
      }
      if(action==='clearGoal') goal=null;
      if(action==='read' && goal && ++reads===1){
        w.glitnirWorkbench.UI.data.project_claims[0].current=true;
        w.glitnirWorkbench.renderReview(true);
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      return {current,token:'point',pins:[],goal};
    };
    w.glitnirHost.odinRun=async action=>calls.push(action);
    const click=async selector=>{
      d.querySelector(selector).click();
      await new Promise(resolve=>setTimeout(resolve,50));
    };
    await click('[data-mode=review]');
    await click('[data-set-goal]');
    assert.ok(d.querySelector('.research-goal'));
    assert.ok(reads>=2);
    await click('[data-mode=source]');
    await click('[data-mode=review]');
    assert.match(d.querySelector('.research-goal').textContent,/Demo.floor/);
    await click('[data-next-proof]');
    assert.equal(d.querySelector('#review-tab article h2').textContent,'Demo.floor');
    assert.equal(calls.length,0);
    await click('[data-clear-goal]');
    assert.equal(d.querySelector('.research-goal'),null);
  } finally {w.close();}
});

test('goal milestone separates successful replay from project freshness and real regressions', async()=>{
  for (const state of ['unverified','checked','blocked']) {
    const current=projectNotebook(), name='Demo.k_pos';
    Object.assign(current.project_claims[0],{current:state==='unverified'?null:true,...statementIdentity});
    current.preview.check={status:'checked_snapshot',source_sha256:current.sha256};
    const w=await renderSnapshot(current),d=w.document;
    try {
      w.glitnirHost.reviewPoint=async()=>({current,token:'point',pins:[{name:state==='blocked'?'Demo.floor':name,...statementIdentity}],goal:{state,name,other:1}});
      d.querySelector('[data-mode=review]').click();
      await new Promise(resolve=>setTimeout(resolve,60));
      const goal=d.querySelector('.research-goal');
      assert.equal(Boolean(goal.querySelector('.research-milestone')),state!=='blocked');
      assert.equal(Boolean(goal.querySelector('.goal-freshness')),state==='unverified');
      assert.equal(d.querySelector('.risk').hidden,state!=='blocked');
      assert.ok(d.querySelector('details.review-options [data-save]'));
      assert.ok(d.querySelector('details.review-options [data-export-review]'));
    } finally {w.close();}
  }
});

test('export groups shared freshness once and retains mixed exceptions',async()=>{
  const w=await renderSnapshot(projectNotebook(),{katex:true});
  try {
    const report=async current=>{
      const results=[{name:'A',current,status:'checked',axioms:[]},{name:'B',current:null,status:'admitted',axioms:[{name:'sorryAx'}]}];
      const html=await w.glitnirExport({content:w.document.createElement('div'),css:'',results});
      return new JSDOM(html).window.document.querySelector('.export-review');
    };
    const shared=await report(null);
    assert.equal(shared.querySelectorAll('summary .proof-count').length,2);
    assert.match(shared.querySelector('p').textContent,/Inputs unverified/);
    assert.doesNotMatch(shared.querySelector('ol').textContent,/Inputs unverified/);
    assert.match(shared.querySelector('li').textContent,/B.*Depends on sorry/);
    const mixed=await report(true);
    assert.match(mixed.querySelector('li').textContent,/Inputs unverified/);
    assert.doesNotMatch(mixed.querySelector('li:last-child').textContent,/Inputs unverified/);
  } finally {w.close();}
});

test('goal milestone refresh keeps keyboard focus and announces changes to input verification',async()=>{
  const current=projectNotebook(), w=await renderSnapshot(current),d=w.document;
  try {
    let state='checked';
    w.glitnirHost.reviewPoint=async()=>({current,token:'point',pins:[],goal:{state,name:'Demo.k_pos'}});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve=>setTimeout(resolve,60));
    d.querySelector('.review-options').open=true;
    d.querySelector('[data-save]').focus();
    state='unverified';
    w.glitnirWorkbench.UI.data.preview.freshness={status:'checking'};
    w.glitnirWorkbench.renderReview(true);
    await new Promise(resolve=>setTimeout(resolve,60));
    assert.ok(d.querySelector('.goal-freshness'));
    assert.equal(d.activeElement,d.querySelector('[data-save]'));
    assert.match(d.querySelector('.goal-announcement').textContent,/saved proof.*unverified/i);
    await d.querySelector('[data-save]').onclick();
    assert.equal(d.activeElement,d.querySelector('[data-save]'));
  } finally {w.close();}
});

test('export groups missing freshness and flags checked assumptions before expanding',async()=>{
  const w=await renderSnapshot(projectNotebook(),{katex:true});
  try {
    const results=[{name:'A',status:'checked',axioms:[{name:'custom'}]}];
    const html=await w.glitnirExport({content:w.document.createElement('div'),css:'',results});
    const page=new JSDOM(html).window.document;
    assert.match(page.querySelector('.export-status').textContent,/Inputs unverified/);
    assert.match(page.querySelector('.export-review summary').textContent,/1 checked claim needs review/);
  } finally {w.close();}
});

test('proof diagnostics distinguish the error location from the unchecked declaration', async () => {
  const sha = 'a'.repeat(64);
  const withheld = {from_line: 11, message: 'line 12: type mismatch'};
  const check = {status: 'checked_snapshot', source_sha256: sha, withheld, theorems: [],
    first_lean_error: {line: 14, column: 8, message: 'type mismatch'}};
  const snapshot = {file: 'A.lean', sha256: sha, checking: [], check_errors: {}, claims: [], links: [], cells: [],
    project_claims: [], project_withheld: withheld, preview: {mode: 'project', project: {kind: 'loose'}, check}};
  const window = await renderSnapshot(snapshot);
  try {
    const doc = window.document;
    assert.match(doc.getElementById('project-check').textContent, /line 14, column 8: type mismatch/);
    assert.match(doc.getElementById('project-check').textContent, /line 11 onward/);
    const banner = doc.querySelector('#doc > .banner');
    assert.ok(banner.hidden);
    doc.querySelector('[data-act="check-dismiss"]').click();
    assert.ok(!banner.hidden);
  } finally { window.close(); }
  snapshot.project_withheld = {...withheld, stale: true};
  snapshot.preview.check = {status: 'unavailable', source_sha256: sha, cancelled: true, message: 'Project check cancelled while preparing inputs.'};
  const stopped = await renderSnapshot(snapshot);
  try {
    const doc = stopped.document;
    assert.equal(doc.getElementById('project-check').textContent, 'Check cancelled');
    const previous = doc.querySelector('#doc > details');
    assert.equal(previous.querySelector('summary').textContent, 'Previous check');
    assert.equal(previous.open, false);
    assert.match(previous.textContent, /type mismatch/);
    assert.doesNotMatch(doc.getElementById('banner-text').textContent, /could not run|stopped before/);
  } finally { stopped.close(); }
});

test('Open Odin lists account runs, verification and an optional link without changing the saved verdict', async () => {
  const current = projectNotebook(), w = await renderSnapshot(current), d = w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint = async () => ({current, pins:[], reviewed:[]});
    const calls = [];
    w.glitnirHost.odinRun = async action => {
      calls.push(action);
      if (action === 'disconnect') return null;
      if (action?.kind === 'central') return {id:action.id, fromDirectory:true, theorem:'sum', state:'queued', attempts:[], readAt:Date.now()};
      return {login:'reader', pool:'offline', runs:action === 'runs' ? [] :
        [{id:'12345678',at:123000,theorem:'sum',status:'verified'},{id:'abcdef12',at:null,theorem:'other',status:'checking'}]};
    };
    const click=async selector=>{d.querySelector(selector).click();await new Promise(r=>setTimeout(r,30));};
    await click('[data-mode=review]');
    await click('[data-odin-open]');
    const panel=d.querySelector('.odin-run');
    assert.match(panel.textContent,/My runs/);
    assert.match(panel.textContent,/reader/);
    assert.match(panel.textContent,/Worker checked/);
    assert.match(panel.textContent,/Verification pending/);
    assert.match(panel.textContent,/No verification worker/);
    assert.match(panel.textContent,/Paste run link/);
    await click('[data-central]');
    assert.deepEqual(JSON.parse(JSON.stringify(calls[1])),{kind:'central',id:'12345678'});
    await click('[data-odin-back]');
    assert.match(panel.textContent,/No recent runs/);
    await click('[data-odin-close]');
    assert.equal(panel.textContent,'');
  } finally {w.close();}
});

test('signed out Review keeps local tools and hides account actions until Gimle sign-in', async () => {
  const current=projectNotebook(), w=await renderSnapshot(current), d=w.document;
  try {
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],hasRuns:true,planToken:'plan',plan:[
      {name:'Demo.floor',ready:true,waiting:[],unblocks:0}]});
    const calls=[];
    w.glitnirHost.odinRun=async action=>{calls.push(action);return {login:'reader'};};
    const click=async selector=>{d.querySelector(selector).click();await new Promise(r=>setTimeout(r,40));};
    await click('[data-mode=review]');
    const hidden=()=>{
      assert.ok(d.querySelector('[data-save]'));
      assert.equal(d.querySelector('[data-ask],[data-history],[data-assign]'),null);
      assert.ok(d.querySelector('[data-odin-open]').hidden);
      assert.equal(d.querySelector('[data-gimle]').textContent,'Sign in with Gimle');
    };
    hidden();
    assert.deepEqual(calls,[]);
    await click('[data-gimle]');
    assert.deepEqual(calls,['signIn']);
    assert.ok(!d.querySelector('[data-odin-open]').hidden);
    assert.ok(d.querySelector('[data-ask]'));
    assert.ok(d.querySelector('[data-assign]'));
    await click('[data-gimle]');
    assert.ok(d.querySelector('a[href="https://app.gimlelabs.com/account/glitnir"]'));
    await click('[data-gimle-disconnect]');
    assert.deepEqual(calls,['signIn','workers','signOut']);
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'odinDisconnected'}}));
    hidden();
    assert.ok(d.querySelector('.gimle-account [role=alert]').hidden);
    connectGimle(w);
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'odinDisconnected',expired:true}}));
    hidden();
    assert.match(d.querySelector('.gimle-account [role=alert]').textContent,/Sign in again/);
  } finally {w.close();}
});

test('Gimle menu checks worker availability and links to setup only when offline',async()=>{
  const w=await renderSnapshot(projectNotebook()), d=w.document;
  try {
    let state='offline';
    connectGimle(w);
    w.glitnirHost.odinRun=async action=>{assert.equal(action,'workers');return state;};
    const menu=d.querySelector('[data-gimle]');
    assert.equal(menu.closest('.gimle-account'), d.querySelector('.bar-right').lastElementChild);
    assert.equal(d.querySelector('.gimle-options strong').textContent, 'Signed in as @reader');
    assert.equal(d.querySelector('[data-gimle-disconnect]').textContent,'Disconnect');
    menu.click();
    await new Promise(resolve=>setTimeout(resolve,20));
    const setup=d.querySelector('.gimle-options a[href*="/account/setup/verify"]');
    assert.equal(setup.hidden,false);
    menu.click();
    state='ready';
    menu.click();
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(setup.hidden,true);
    assert.match(d.querySelector('.gimle-options').textContent,/Verification worker connected/);
  } finally {w.close();}
});

test('open runs refresh to a worker-checked notification and stop polling after completion',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    const calls=[],timers=new Map();
    const timeout=w.setTimeout.bind(w);
    w.setTimeout=(fn,ms,...args)=>{
      if(ms!==15000) return timeout(fn,ms,...args);
      timers.set(-1,fn); return -1;
    };
    const clear=w.clearTimeout.bind(w);
    w.clearTimeout=id=>{timers.delete(id);clear(id);};
    w.glitnirHost.odinRun=async action=>{
      calls.push(action);
      if(action==='open') return {login:'reader',runs:[{id:'one',theorem:'foo',at:null,status:'checking',linked:true}]};
      return {id:'one',theorem:'foo',readAt:1,state:'completed',attempts:[{agent:'Local',status:action==='refresh'?'checked':'queued'}]};
    };
    const click=async selector=>{d.querySelector(selector).click();await new Promise(r=>setTimeout(r,40));};
    await click('[data-mode=review]');
    await click('[data-odin-open]');
    assert.match(d.querySelector('[data-central]').textContent,/Opened here/);
    let resolve;
    const run=w.glitnirHost.odinRun;
    w.glitnirHost.odinRun=()=>new Promise(r=>{resolve=r;});
    const pending=timers.get(-1)();
    assert.ok(d.querySelector('[data-central]').disabled);
    resolve({refreshUnavailable:true});
    await pending;
    assert.match(d.querySelector('.odin-run').textContent,/Showing last results/);
    assert.ok(d.querySelector('[data-central]').disabled);
    assert.ok(!d.querySelector('[data-odin-refresh]').disabled);
    w.glitnirHost.odinRun=async action=>run(action==='runs'?'open':action);
    await click('[data-odin-refresh]');
    await click('[data-central]');
    assert.equal(timers.size,1);
    const tick=timers.get(-1);
    timers.clear();
    await tick();
    await new Promise(r=>setTimeout(r,30));
    assert.equal(calls.at(-1),'refresh');
    assert.match(d.querySelector('[data-odin-notice]').textContent,/foo.*Worker checked/);
    assert.equal(timers.size,0);
    w.dispatchEvent(new w.MessageEvent('message',{data:{type:'odinDisconnected'}}));
    assert.equal(d.querySelector('[data-odin-notice]').textContent,'');
  } finally {w.close();}
});

test('Review reports one stale claim and announces a checked proof for a matching theorem',async()=>{
  const current=projectNotebook({current:false}), w=await renderSnapshot(current), d=w.document;
  try {
    connectGimle(w);
    w.glitnirHost.reviewPoint=async()=>({current,pins:[],reviewed:[]});
    w.glitnirHost.odinRun=async action=>({id:'run',theorem:'Demo.floor',readAt:1,state:'completed',
      attempts:[{agent:'Local',status:action==='refresh'?'checked':'queued',checkId:'check',proofPreview:'by positivity'}]});
    const click=async selector=>{d.querySelector(selector).click();await new Promise(r=>setTimeout(r,40));};
    await click('[data-mode=review]');
    assert.match(d.querySelector('.risk').textContent,/1 claim needs a recheck/);
    await click('[data-odin-open]');
    await click('[data-odin-refresh]');
    assert.ok(d.querySelector('[data-odin-notice] + .odin-run'));
    assert.match(d.querySelector('[data-odin-notice]').textContent,/Demo.floor.*ready for review/);
  } finally {w.close();}
});

test('slow Review reads show progress until the comparison arrives',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current),d=w.document;
  try {
    let finish;
    w.glitnirHost.reviewPoint=()=>new Promise(resolve=>{finish=resolve;});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve=>setTimeout(resolve,650));
    assert.match(d.querySelector('#review-progress').textContent,/Comparing/);
    finish({current,pins:[],reviewed:[]});
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(d.querySelector('#review-progress').textContent,'');
  } finally {w.close();}
});

test('a saved reader offers source and safe image placeholders without live controls',async()=>{
  const snapshot = projectNotebook();
  snapshot.preview.recorded = true;
  let loads = 0;
  const w = await renderSnapshot(snapshot,{browser:true,onWindow:page=>{
    page.glitnirHost = {
      capabilities:{edit:false, runLean:false, localAssets:false, recording:false},
      fetch:page.fetch,asset:async()=>{loads++;},
    };
  }});
  try {
    const wb=w.glitnirWorkbench;
    wb.select(snapshot.project_claims[0].name,true,true);
    assert.equal(w.document.getElementById('notebook-view-options').hidden,true);
    assert.equal(w.document.querySelector('[data-act="goal"],.source-edit'),null);
    assert.match(w.document.getElementById('insp').textContent,/No proof steps saved/);
    assert.match(wb.markdown('![Example](assets/example.png)'),/not included/);
    assert.equal(loads,0);
  } finally {w.close();}
});

test('Review distinguishes saved results from checks in this session', async () => {
  const current = projectNotebook();
  current.preview.check = null;
  const w = await renderSnapshot(current), d = w.document;
  try {
    w.glitnirHost.reviewPoint = async () => ({current, token:'same'});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const tab = d.querySelector('#review-tab');
    assert.match(tab.textContent, /No full check this session/);
    assert.doesNotMatch(tab.textContent, /No full check recorded/);
    const update = async check => {
      current.preview.check = check;
      w.glitnirWorkbench.UI.data.preview.check = check;
      w.glitnirWorkbench.renderReview(true);
      await new Promise(resolve => setTimeout(resolve, 20));
    };
    const full = {status:'checked_snapshot', source_sha256:current.sha256};
    await update({...full, through_line:14});
    assert.match(tab.textContent, /Partial check through line 14/);
    await update(full);
    assert.doesNotMatch(tab.textContent, /Partial check|No full check/);
  } finally { w.close(); }
});

test('Review keeps theorem search focus through freshness updates and explains an empty queue', async () => {
  const current = projectNotebook();
  current.project_claims[1].status = 'checked';
  current.project_claims[1].axioms = [];
  current.cells[4].text = current.cells[4].text.replace('sorry', 'positivity');
  const w = await renderSnapshot(current), d = w.document;
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  try {
    w.glitnirHost.reviewPoint = async () => ({current, token:'same'});
    d.querySelector('[data-mode=review]').click();
    await tick();
    const tab = d.querySelector('#review-tab'), input = tab.querySelector('input');
    input.focus();
    input.value = 'k_pos';
    input.setSelectionRange(1, 3);
    input.dispatchEvent(new w.Event('input'));
    w.glitnirWorkbench.UI.data.preview.freshness = {status:'checking'};
    w.glitnirWorkbench.renderReview(true);
    await tick();
    const refreshed = tab.querySelector('input');
    assert.equal(d.activeElement, refreshed);
    assert.deepEqual([refreshed.value, refreshed.selectionStart, refreshed.selectionEnd], ['k_pos',1,3]);
    assert.match(tab.querySelector('.review-list').textContent, /Demo.k_pos/);
    refreshed.value = '';
    refreshed.dispatchEvent(new w.Event('input'));
    assert.doesNotMatch(tab.textContent, /0 of 0 reviewed/);
    assert.match(tab.querySelector('.review-list').textContent, /Set baseline/);
    refreshed.value = 'absent';
    refreshed.dispatchEvent(new w.Event('input'));
    assert.match(tab.querySelector('.review-list').textContent, /No matching theorems/);
  } finally { w.close(); }
});

test('Review stays navigable while a slow refresh guards evidence changes', async () => {
  const current = projectNotebook(), w = await renderSnapshot(current), d = w.document;
  const tab = d.querySelector('#review-tab'), wb = w.glitnirWorkbench;
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  const pending = [], writes = [];
  const data = {current, token:'same', comparisonId:'same'};
  try {
    w.glitnirHost.reviewPoint = async () => data;
    d.querySelector('[data-mode=review]').click();
    await tick();
    w.glitnirHost.reviewPoint = action => {
      if (action !== 'read') writes.push(action);
      return new Promise(resolve => pending.push(resolve));
    };
    const refresh = status => {
      wb.UI.data.preview.freshness = {status};
      wb.renderReview(true);
    };
    const input = tab.querySelector('input[type=search]');
    input.focus();
    refresh('checking');
    assert.equal(tab.inert, false);
    input.value = 'k_pos';
    input.dispatchEvent(new w.Event('input'));
    tab.querySelector('.review-row').click();
    assert.match(tab.querySelector('article h2').textContent, /Demo.k_pos/);
    assert.ok(!tab.querySelector('[data-jump]').disabled);
    tab.querySelector('[data-save]').click();
    assert.deepEqual(writes, []);
    refresh('unknown');
    pending.shift()(data);
    await tick();
    assert.equal(tab.inert, false);
    tab.querySelector('[data-save]').click();
    assert.deepEqual(writes, []);
    input.focus();
    input.setSelectionRange(2, 4);
    pending.shift()(data);
    await tick();
    const refreshed = tab.querySelector('input[type=search]');
    assert.equal(d.activeElement, refreshed);
    assert.deepEqual([refreshed.value, refreshed.selectionStart, refreshed.selectionEnd], ['k_pos',2,4]);
    assert.match(tab.querySelector('article h2').textContent, /Demo.k_pos/);
    assert.equal(tab.querySelector('[data-save]').disabled, false);
    wb.UI.data.sha256 = 'b'.repeat(64);
    refresh('checking');
    assert.equal(tab.inert, true);
    w.dispatchEvent(new w.MessageEvent('message', {data:{type:'editorState',dirty:true}}));
    pending.shift()(data);
    await tick();
    assert.equal(tab.inert, true);
  } finally { w.close(); }
});

test('Review keeps unfiltered navigation and pending impact across freshness changes', async () => {
  const current = projectNotebook(), w = await renderSnapshot(current), d = w.document;
  const tab = d.querySelector('#review-tab'), wb = w.glitnirWorkbench;
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  const data = {current, pins:[{name:'Demo.k_pos'}], comparisonId:'initial'};
  let finish, impact;
  try {
    w.glitnirHost.reviewPoint = async () => data;
    d.querySelector('[data-mode=review]').click();
    await tick();
    w.glitnirHost.reviewPoint = () => new Promise(resolve => { finish = resolve; });
    w.glitnirHost.projectImpact = () => new Promise(resolve => { impact = resolve; });
    const row = () => tab.querySelector('.review-row[data-claim="Demo.k_pos"]');
    wb.UI.data.preview.freshness = {status:'checking'};
    wb.renderReview(true);
    row().click();
    row().focus();
    tab.querySelector('.review-list').scrollTop = 42;
    finish({...data,comparisonId:'checking'});
    await tick();
    assert.equal(d.activeElement, row());
    assert.equal(tab.querySelector('.review-list').scrollTop, 42);
    assert.match(tab.querySelector('article h2').textContent, /Demo.k_pos/);
    wb.UI.data.preview.freshness = {status:'unknown'};
    wb.renderReview(true);
    tab.querySelector('[data-impact]').click();
    finish({...data,comparisonId:'unverified'});
    await tick();
    impact({token:'test', direct:0, indirect:0, edges:[], nodes:[{name:'Demo.k_pos',file:'Demo.lean',distance:0,line:11}]});
    await tick();
    assert.match(d.querySelector('.impact-summary').textContent, /Demo.k_pos.*Back to Review/s);
  } finally { w.close(); }
});

test('Source reader follows local proofs, previews statements and keeps the original lines', async () => {
  const snapshot = projectNotebook();
  snapshot.cells[4].text = '/-- Unproved. -/\ntheorem floor : 0 < k := by\n  exact k_pos -- sorry\n';
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    d.querySelector('[data-mode="source"]').click();
    const search = d.querySelector('#source-search');
    assert.equal(d.querySelectorAll('#source-outline button').length, 2);
    search.value = 'floor';
    search.dispatchEvent(new w.Event('input', {bubbles:true}));
    assert.equal(d.querySelector('#source-outline button:not([hidden])').textContent, 'Demo.floor');
    const ref = d.querySelector('#source-L17 .source-ref');
    assert.equal(ref.textContent, 'k_pos');
    const tip = d.getElementById('source-preview');
    ref.dispatchEvent(new w.MouseEvent('mouseover', {bubbles:true}));
    assert.equal(tip.hidden, false);
    assert.match(tip.textContent, /Demo.k_pos · L12/);
    ref.dispatchEvent(new w.MouseEvent('mouseout', {bubbles:true}));
    assert.equal(tip.hidden, true);
    ref.focus();
    assert.match(d.getElementById('source-preview').textContent, /theorem k_pos : 0 < k/);
    assert.equal(d.querySelectorAll('#source mark').length, 0);
    ref.click();
    assert.equal(d.activeElement.id, 'source-L12');
    assert.equal(d.querySelector('#source-L17 .code').textContent, '  exact k_pos -- sorry');
    d.querySelector('#source-fold-all').click();
    assert.equal(d.getElementById('source-L13').hidden, true);
    d.getElementById('source-L12').dispatchEvent(new w.KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true}));
    assert.equal(d.activeElement.dataset.line, '15');
    d.getElementById('source-line-number').value = '14';
    d.getElementById('source-line-form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true}));
    assert.equal(d.getElementById('source-L14').hidden, false);
    await w.glitnirPoll();
    assert.equal(d.getElementById('source-L17').hidden, true);
  } finally { w.close(); }
});

test('Source warnings ignore nested comments, quoted names and strings and survive folding', async () => {
  const snapshot = projectNotebook();
  snapshot.cells[4].text = '/-- sorry /- admit -/ -/\ntheorem floor : True := by\n  admit\n';
  snapshot.cells.push({index:6,kind:'source',start:19,end:22,text:
    'def «sorry» := r#"admit"#\n/- sorry\n-/ def x := "sorry" -- admit\nexample : True := by sorry'});
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    d.querySelector('[data-mode="source"]').click();
    assert.deepEqual([...d.querySelectorAll('#source mark')].map(m=>m.textContent), ['admit','sorry']);
    d.querySelector('#source-fold-all').click();
    assert.ok(d.getElementById('source-L17').hidden);
    assert.match(d.querySelector('#source-L16 .source-fold').getAttribute('aria-label'), /admit/);
    assert.ok(d.querySelector('#source-outline .has-placeholder'));
  } finally { w.close(); }
});

test('Source keeps binder defaults visible and ignores shadowed local names', async () => {
  const snapshot = projectNotebook();
  Object.assign(snapshot.cells[4], {end:19, text:
    'theorem floor (k_pos : True := by\n  trivial) : True := by\n  have h := k_pos\n  exact h\n\n'});
  snapshot.cells[5].start = snapshot.cells[5].end = 20;
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    d.querySelector('[data-mode="source"]').click();
    assert.equal(d.querySelector('#source-L17 .source-ref'), null);
    d.querySelector('#source-fold-all').click();
    assert.equal(d.getElementById('source-L16').hidden, false);
    assert.equal(d.getElementById('source-L17').hidden, true);
  } finally { w.close(); }
});

test('Source reveals a fresh range once, preserves manual folds and rebinds same-file checks', async () => {
  const snapshot = projectNotebook();
  const w = await renderSnapshot(snapshot);
  try {
    w.HTMLElement.prototype.scrollIntoView = () => {};
    const d = w.document;
    w.glitnirWorkbench.showSourceLines(13, 14);
    d.querySelector('#source-L12 .source-fold').click();
    const group = d.querySelector('#source-outline details');
    group.open = false;
    await w.glitnirPoll();
    assert.equal(d.getElementById('source-L13').hidden, true);
    assert.equal(group.open, false);
    w.glitnirWorkbench.showSourceLines(13, 14);
    assert.equal(d.getElementById('source-L13').hidden, false);
    assert.equal(d.getElementById('source-fold-all').textContent, 'Fold proofs');
    snapshot.project_claims = [];
    delete snapshot.cells[3].claim;
    await w.glitnirPoll();
    assert.equal(d.getElementById('source-L12').dataset.tone, undefined);
  } finally { w.close(); }
});

test('proof completion waits immediately for an update when the service supports it', async () => {
  const snapshot = projectNotebook(), paths = [];
  const trace = goalTrace(snapshot.sha256);
  const window = await renderSnapshot(snapshot, {onProof: message => {
    paths.push(message.path);
    if (paths.length === 1) return {...trace, wait_for_update: true, nodes: [], freshness: {status: 'checking'}};
    return trace;
  }});
  try {
    const d = window.document;
    d.querySelector('#insp [data-act="goal"]').click();
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.deepEqual(paths, ['/api/proof/trace', '/api/proof/trace?wait=1']);
    assert.ok(d.querySelector('#insp .goal-results'));
  } finally { window.close(); }
});

test('Explore finds claims outside the drawing limit and returns from impact to the notebook graph', async () => {
  const snapshot = projectNotebook();
  snapshot.preview.project.kind = 'lake';
  const base = snapshot.project_claims[0];
  for (let i = 0; i < 261; i++) snapshot.project_claims.push({...base, name:'example_' + i,
    uses:[{name:base.name, module:'Demo', in_notebook:true}]});
  const w = await renderSnapshot(snapshot);
  const d = w.document;
  try {
    w.glitnirHost.projectImpact = async body => ({token:'x', direct:0, indirect:0, edges:[],
      nodes:[{name:body.name, file:'Demo.lean', line:5, distance:0}]});
    d.querySelector('[data-mode="graph"]').click();
    const act = name => d.querySelector('[data-act="' + name + '"]');
    const input = d.querySelector('#graph-view header input[type=search]');
    assert.ok(input);
    input.focus();
    input.value = 'example_260';
    input.dispatchEvent(new w.Event('input'));
    await w.glitnirPoll();
    assert.equal(d.activeElement.value, 'example_260');
    assert.match(d.querySelector('#graph-results details:not([hidden]) summary').textContent, /1 of /);
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
    await w.glitnirPoll();
    assert.equal(d.querySelector('#graph-results').hidden, true);
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true}));
    assert.equal(d.activeElement.dataset.graphId, 'local:example_260');
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
    const next = d.querySelector('.graph-search input');
    next.focus();
    next.value = 'example_259';
    next.dispatchEvent(new w.Event('input'));
    next.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
    assert.equal(d.querySelector('#graph-results').hidden, true);
    assert.equal(d.querySelector('#graph-detail h3').textContent, 'example_259');
    chooseClaim(d, 'local:example_260');
    assert.equal(d.querySelector('#graph-detail h3').textContent, 'example_260');
    act('graph-focus').click();
    assert.equal(act('graph-focus').getAttribute('aria-pressed'), 'true');
    act('project-impact').click();
    await new Promise(resolve => setTimeout(resolve,30));
    assert.equal(act('project-impact').getAttribute('aria-pressed'), 'true');
    assert.equal(act('graph-full').getAttribute('aria-pressed'), 'false');
    assert.ok(act('impact-recheck').closest('#graph-detail'));
    assert.equal(act('impact-back'), null);
    act('graph-full').click();
    assert.equal(d.querySelector('.impact-summary'), null);
    assert.equal(d.querySelector('#graph-detail h3').textContent, 'example_260');
  } finally { w.close(); }
});

test('Explore inspector distinguishes saved outcomes, comparison details and partial checks', async () => {
  const snapshot = projectNotebook();
  const saved = snapshot.project_claims[0];
  saved.current = null;
  saved.input_verification_message = 'Build inputs <unknown>';
  const w = await renderSnapshot(snapshot);
  const d = w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    const detail = () => d.querySelector('#graph-detail');
    const result = () => detail().querySelector('.graph-result');
    const inputs = () => detail().querySelector('.graph-freshness');
    assert.match(result().textContent, /Last check.*Kernel checked/s);
    assert.equal(inputs().open, false);
    assert.match(inputs().querySelector('summary').textContent, /Inputs.*Not verified/s);
    assert.equal(inputs().querySelector('unknown'), null);
    inputs().open = true;
    await w.glitnirPoll();
    assert.equal(inputs().open, true);
    assert.match(inputs().textContent, /Build inputs <unknown>/);
    assert.ok(d.querySelector('.proof-graph-stage').compareDocumentPosition(detail()) & w.Node.DOCUMENT_POSITION_FOLLOWING);
    d.querySelector('[data-act=graph-skip]').click();
    assert.equal(d.activeElement, detail().querySelector('h3'));
    inputs().querySelector('summary').focus();
    saved.current = true;
    await w.glitnirPoll();
    assert.match(inputs().textContent, /Matched/);
    assert.equal(d.activeElement, detail().querySelector('h3'));
    assert.deepEqual([...detail().querySelectorAll('.graph-detail-actions button')].map(b => b.dataset.act),
      ['graph-proof-steps', 'graph-node']);
    chooseClaim(d, 'local:Demo.floor');
    assert.match(result().textContent, /Contains sorry/);
    assert.equal(result().querySelector('[data-tone=green]'), null);
    saved.not_rechecked = true;
    saved.current = false;
    await w.glitnirPoll();
    chooseClaim(d, 'local:Demo.k_pos');
    assert.match(result().textContent, /Earlier check/);
    assert.match(inputs().textContent, /Out of date/);
    assert.equal(result().querySelector('[data-tone=green]'), null);
  } finally { w.close(); }
});

test('Impact inspector names the root of a recheck independently from the inspected proof', async () => {
  const snapshot = projectNotebook();
  const w = await renderSnapshot(snapshot);
  const d = w.document;
  try {
    w.glitnirHost.projectImpact = async () => ({token:'x', direct:1, indirect:0, edges:[[0,1]], nodes:[
      {name:'base', file:'A.lean', line:5, distance:0, savedStatus:'checked'},
      {name:'consumer', file:'B.lean', line:7, distance:1, savedStatus:'admitted', changed:true},
    ]});
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=project-impact]').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    const detail = () => d.querySelector('#graph-detail');
    assert.match(detail().textContent, /Saved result.*Kernel checked.*Not compared/s);
    chooseClaim(d, 'impact:1');
    assert.match(detail().textContent, /consumer.*Contains sorry.*Source changed or not rechecked/s);
    assert.match(detail().querySelector('.impact-check').textContent, /base/);
    const recheck = detail().querySelector('[data-act=impact-recheck]');
    assert.match(recheck.textContent, /base/);
    recheck.focus();
    detail().scrollTop = 90;
    d.dispatchEvent(new w.Event('glitnir-records-changed'));
    assert.equal(detail().scrollTop, 0);
    assert.equal(detail().querySelector('[data-act=impact-recheck]'), null);
    assert.match(detail().textContent, /Earlier graph/);
    assert.equal(d.activeElement, detail().querySelector('h3'));
  } finally { w.close(); }
});

test('Impact inspector discards a pending map when saved checks change', async () => {
  const w = await renderSnapshot(projectNotebook());
  const d = w.document;
  try {
    let finish;
    w.glitnirHost.projectImpact = () => new Promise(resolve => { finish = resolve; });
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=project-impact]').click();
    d.dispatchEvent(new w.Event('glitnir-records-changed'));
    finish({token:'old', direct:0, indirect:0, edges:[], nodes:[
      {name:'obsolete', file:'A.lean', line:5, distance:0, savedStatus:'checked'},
    ]});
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.querySelector('.impact-summary'), null);
    assert.equal(d.querySelector('[data-act=impact-recheck]'), null);
  } finally { w.close(); }
});

test('Impact shows the full recheck scope, progress and cancellation for the active plan', async () => {
  const messages = [];
  const w = await renderSnapshot(projectNotebook(), {onMessage:m=>messages.push(m)});
  const d = w.document;
  try {
    const act = name => d.querySelector('[data-act="'+name+'"]');
    const report = progress => w.dispatchEvent(new w.MessageEvent('message',
      {data:{type:'recheckProgress',progress}}));
    let count = 1;
    w.glitnirHost.projectImpact = async () => ({token:'plan',recheckCount:count,partial:true,
      direct:0,indirect:0,edges:[],nodes:[{name:'base',file:'A.lean',line:1,distance:0}]});
    d.querySelector('[data-mode=graph]').click();
    act('project-impact').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.match(act('impact-recheck').textContent,/Recheck notebook/);
    assert.match(d.querySelector('.impact-check').textContent,/incomplete/i);
    const progress = {token:'plan',run:'run1',current:1,total:1,file:'A.lean'};
    act('impact-recheck').focus();
    d.querySelector('#graph-detail').scrollTop = 90;
    report(progress);
    assert.equal(d.activeElement,act('impact-cancel'));
    assert.equal(d.querySelector('#graph-detail').scrollTop,90);
    assert.equal(act('impact-recheck'),null);
    assert.match(d.querySelector('.impact-check [role=status]').textContent,/Rechecking.*A.lean/s);
    act('impact-cancel').click();
    assert.ok(messages.some(m=>m.type==='cancelRecheck' && m.run==='run1'));
    report({...progress,cancelling:true});
    assert.match(d.querySelector('.impact-check [role=status]').textContent,/Cancelling/);
    assert.equal(act('impact-cancel').getAttribute('aria-disabled'),'true');
    report(null);
    assert.ok(act('impact-recheck'));
    act('graph-full').click();
    count = 3;
    act('project-impact').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.match(act('impact-recheck').textContent,/Recheck 3 notebooks/);
    report({...progress,current:2,total:3,file:'B.lean'});
    assert.match(d.querySelector('.impact-check').textContent,/2 of 3.*B.lean/s);
    assert.equal(d.querySelector('#run-activity [data-act=impact-cancel]'), null);
    d.querySelector('[data-mode=doc]').click();
    const header = d.getElementById('run-activity');
    assert.equal(header.hidden, false);
    assert.match(header.textContent,/2 of 3.*B.lean/s);
    header.querySelector('[data-act=impact-cancel]').click();
    assert.equal(messages.filter(m=>m.type==='cancelRecheck' && m.run==='run1').length,2);
    report(null);
    assert.equal(header.hidden, true);
  } finally { w.close(); }
});

test('Impact progress replaces only its own duplicate Started elsewhere notice', async () => {
  const snapshot = projectNotebook();
  snapshot.lean_job = {kind:'check',file:'A.lean',same_process:false,impact_recheck:true};
  const w = await renderSnapshot(snapshot);
  try {
    const d = w.document;
    const activity = d.getElementById('shared-lean-activity');
    d.dispatchEvent(new w.CustomEvent('glitnir-recheck-progress',{detail:{
      token:'plan',run:'run1',current:1,total:2,file:'A.lean',
    }}));
    assert.equal(activity.textContent,'');
    snapshot.lean_job = {kind:'check',file:'A.lean',same_process:false};
    await w.glitnirPoll();
    assert.match(activity.textContent,/Started elsewhere/);
  } finally { w.close(); }
});

test('Review asks for a check before suggesting any change to a protection or goal', async () => {
  for (const pin of [statementIdentity, {typeHash:'old'}]) {
    const current = projectNotebook(), {name} = current.project_claims[0];
    const w = await renderSnapshot(current), d = w.document;
    try {
      w.glitnirHost.reviewPoint = async () => ({current, pins:[{name,...pin}], goal:{state:'reselect',name}});
      d.querySelector('[data-mode=review]').click();
      await new Promise(resolve => setTimeout(resolve, 40));
      for (const selector of ['#review-tab .risk', '.research-goal']) {
        const message = d.querySelector(selector).textContent;
        assert.match(message, /Statement unverified.*Run Check/);
        assert.doesNotMatch(message, /unprotect|set the goal again|update goal/i);
      }
    } finally { w.close(); }
  }
});

test('Review and exported protection labels flag legacy, changed and matching observations',async()=>{
  for (const [pin,warning] of [
    [{typeHash:'old'},'Statement unverified'],
    [{...statementIdentity,canonical_type_sha256:'d'.repeat(64)},'Statement changed'],
    [{...statementIdentity,statement_environment_sha256:'e'.repeat(64)},'Statement environment changed'],
    [statementIdentity,''],
  ]) {
    const current=projectNotebook(), claim=current.project_claims[0];
    current.preview.check={status:'checked_snapshot',source_sha256:current.sha256};
    Object.assign(claim,statementIdentity,{type_sha256:'old'});
    const pins=[{name:claim.name,...pin}];
    const w=await renderSnapshot(current,{katex:true}), d=w.document;
    try {
      const goal=pin.typeHash?{state:'reselect',name:claim.name}:undefined;
      w.glitnirHost.reviewPoint=async()=>({current,pins,goal});
      const button=d.querySelector('[data-mode=review]');
      button.click();
      await new Promise(resolve=>setTimeout(resolve,40));
      assert.equal(button.textContent.includes('!'),Boolean(warning));
      const risk=d.querySelector('#review-tab .risk');
      assert.equal(risk.hidden,!warning);
      if (warning) assert.ok(risk.textContent.toLowerCase().includes(warning.toLowerCase()),risk.textContent);
      if (goal) {
        assert.match(d.querySelector('.research-goal').textContent,/Update goal/);
        assert.match(risk.textContent,/inspect.*Unprotect.*Protect theorem/i);
        assert.equal(d.querySelector('.research-milestone'),null);
        d.querySelector('[data-next-proof]').click();
        assert.equal(d.querySelector('[data-set-goal]').textContent,'Update goal');
        assert.equal(d.querySelector('[data-pin]').textContent,'Unprotect');
      }
      const html=await w.glitnirExport({content:d.createElement('div'),css:'',results:[claim],review:{pins}});
      const summary=new JSDOM(html).window.document.querySelector('.export-review');
      assert.equal(Boolean(summary.querySelector('.review-warning')),Boolean(warning));
      if (warning) assert.ok(summary.textContent.includes(warning),summary.textContent);
    } finally {w.close();}
  }
});

test('protected HTML refuses a polled snapshot at the same source with older imports',async()=>{
  const current=projectNotebook();
  Object.assign(current.project_claims[0],statementIdentity);
  const w=await renderSnapshot(current,{katex:true}),d=w.document;
  try {
    let exported=false;
    const pins=[{name:'Demo.k_pos',...statementIdentity}];
    current.project_claims[0].statement_environment_sha256='e'.repeat(64);
    w.glitnirHost.saveHTML=async()=>{exported=true;};
    w.glitnirHost.reviewPoint=async()=>({current,pins,token:'unchanged'});
    d.querySelector('[data-mode=review]').click();
    await new Promise(resolve=>setTimeout(resolve,50));
    await d.querySelector('[data-export-review]').onclick();
    assert.equal(exported,false);
    assert.match(w.glitnirWorkbench.UI.notice,/Review changed/);
  } finally {w.close();}
});

test('baseline comparison separates legacy, environment and display drift',async()=>{
  const current=projectNotebook(),w=await renderSnapshot(current);
  try {
    const {reviewChanges,reviewSnapshot}=w.glitnirWorkbench;
    Object.assign(current.project_claims[0],statementIdentity,{type_sha256:'a'.repeat(64)});
    const before=reviewSnapshot(current);
    for(const [field,value,reason] of [
      ['canonical_type_sha256',undefined,'Statement comparison unavailable'],
      ['canonical_type_sha256','d'.repeat(64),'Recorded statement changed'],
      ['statement_environment_sha256','e'.repeat(64),'Statement environment changed'],
      ['type_sha256','f'.repeat(64),'Statement display changed'],
    ]) {
      const updated=structuredClone(current);
      updated.project_claims[0][field]=value;
      assert.equal(reviewChanges(before,reviewSnapshot(updated))[0].reason,reason);
    }
  } finally {w.close();}
});

test('Review tracks independent goals, investigates the recorded gap and follows live checks',async()=>{
  const {researchOverview,updateGoals, researchGoal}=require('../../dist/research');
  const current=projectNotebook();
  const [user, gap]=current.project_claims;
  for(const record of [user, gap])Object.assign(record,statementIdentity,{uses:[]});
  current.preview.check={status:'checked_snapshot',source_sha256:current.sha256};
  const baseline=structuredClone(current);
  const w=await renderSnapshot(current),d=w.document;
  try {
    let goals=[researchGoal(current,user.name)];
    const actions=[];
    w.glitnirHost.reviewPoint=async(action,token,name)=>{
      if(action!=='read'){
        assert.equal(token,'selection');
        actions.push(action);
        goals=updateGoals(current,goals,action,name);
      }
      return {current,previous:{source:baseline},pins:[],goalToken:'selection',research:researchOverview(current,goals)};
    };
    const get=selector=>d.querySelector(selector);
    const tick=()=>new Promise(r=>setTimeout(r,60));
    const click=async selector=>{assert.ok(get(selector),selector);get(selector).click();await tick();};
    await click('[data-mode=review]');
    await click('[data-goals-open]');
    await click('[data-rg-list=add]');
    await click('[data-rg-pick="Demo.floor"]');
    assert.deepEqual(goals.map(g=>g.name),[user.name,gap.name]);
    await click('[data-rg-action=prioritizeGoal]');
    assert.equal(goals[0].name,gap.name);
    await click('[data-rg-goal="Demo.k_pos"]');
    Object.assign(user,{uses:[{in_notebook:true,name:gap.name}],status:'admitted',axioms:[{name:'sorryAx'}]});
    w.glitnirWorkbench.UI.data.project_claims[0].status='admitted';
    w.glitnirWorkbench.renderReview(true);
    await tick();
    assert.match(get('.rg-trace').textContent,/Demo.k_pos.*Demo.floor/s);
    assert.match(get('.rg-progress').textContent,/0 of 2/);
    await click('[data-rg-list=affected]');
    assert.match(get('.rg-picker').textContent,/Demo.k_pos/);
    await click('[data-rg-pick="Demo.k_pos"]');
    Object.assign(user,{uses:[],status:'checked',axioms:[],canonical_type_sha256:'e'.repeat(64)});
    w.glitnirWorkbench.UI.data.project_claims[0].status='checked';
    w.glitnirWorkbench.renderReview(true);
    await tick();
    assert.match(get('.rg-detail').textContent,/Statement changed/);
    assert.match(get('.rg-progress').textContent,/0 of 2/);
    await click('[data-rg-action=clearGoal]');
    assert.deepEqual(actions,['goal','prioritizeGoal','clearGoal']);
    assert.deepEqual(goals.map(g=>g.name),[gap.name]);
    await click('[data-rg-back]');
    assert.equal(get('.review-layout').closest('[hidden]'),null);
  } finally {w.close();}
});

test('live goal updates preserve action identity, announce the selection and guard running checks',async()=>{
  const {researchOverview,researchGoal}=require('../../dist/research');
  const current=projectNotebook();
  const [user,gap]=current.project_claims;
  for (const c of [user,gap]) Object.assign(c,statementIdentity,{uses:[],current:null});
  const goals=[researchGoal(current,gap.name),researchGoal(current,user.name)];
  const w=await renderSnapshot(current),d=w.document;
  try {
    const get=selector=>d.querySelector(selector);
    const tick=()=>new Promise(r=>setTimeout(r,60));
    const refresh=async()=>{
      w.glitnirWorkbench.UI.data.project_claims=structuredClone(current.project_claims);
      w.glitnirWorkbench.UI.data.preview.check=current.preview.check;
      w.glitnirWorkbench.renderReview(true);
      await tick();
    };
    w.glitnirHost.reviewPoint=async()=>({current,pins:[goals[1]],research:researchOverview(current,goals)});
    current.preview.check={status:'running',source_sha256:current.sha256};
    get('[data-mode=review]').click();
    await tick();
    get('[data-goals-open]').click();
    get('[data-rg-goal="Demo.k_pos"]').click();
    assert.equal(get('[data-rg-action=save]').disabled,true);
    assert.doesNotMatch(get('.rg-progress').textContent,/0 of 2/);
    current.preview.check={status:'checked_snapshot',source_sha256:current.sha256};
    await refresh();
    assert.equal(get('[data-rg-action=save]').disabled,false);
    assert.match(get('.rg-progress').textContent,/Saved.*1 of 2/);
    assert.equal(get('.rg-detail .rg-tag').textContent,'Saved proof');
    get('.rg-actions [data-rg-review]').focus();
    Object.assign(gap,{status:'checked',axioms:[]});
    await refresh();
    assert.equal(d.activeElement.dataset.rgReview,user.name);
    assert.match(get('.goal-announcement').textContent,/Demo.k_pos.*Saved proof.*unverified.*2 of 2/i);
    Object.assign(gap,{status:'admitted',axioms:[{name:'sorryAx'}]});
    Object.assign(user,{status:'admitted',axioms:[{name:'sorryAx'},{name:'unsafeAssumption'}],
      uses:[{name:gap.name,in_notebook:true}],canonical_type_sha256:'e'.repeat(64)});
    await refresh();
    assert.match(get('.rg-detail').textContent,/Recorded statement changed/);
    assert.match(get('.rg-detail').textContent,/unsafeAssumption/);
    assert.match(get('.rg-trace').textContent,/Demo.floor/);
    assert.match(get('.goal-announcement').textContent,/Demo.k_pos.*Statement changed/);
    get('[data-rg-list=all]').click();
    get('[data-rg-pick="Demo.k_pos"]').focus();
    current.project_claims.shift();
    await refresh();
    assert.equal(d.activeElement,get('.rg-picker input'));
  } finally {w.close();}
});

test('Goals traces the hidden admission beyond the graph limit and unfolds a path in place', async () => {
  const snapshot = projectNotebook();
  const base = snapshot.project_claims[0], admitted = snapshot.project_claims[1];
  snapshot.project_claims = Array.from({length:263}, (_,i) => ({
    ...(i<23 ? base : admitted), name:'example_'+i, current:null,
    uses:i===23 || !i ? [] : [{module:'Demo',name:'example_'+(i-1),in_notebook:true}],
  }));
  let research = {
    goals:[{name:'example_24',state:'blocked'},{name:'example_256',state:'blocked'},{name:'example_2',state:'unverified'}],
    gaps:[{name:'example_23', count:2}],
    claims:snapshot.project_claims.map(({name},i)=>({name,kind:i<23?'checked':i===23?'gap':'blocked',
      via:i>23?'example_'+(i-1):undefined})),
  };
  const w = await renderSnapshot(snapshot,{onNotebook:()=>({json:snapshot,research})});
  const d = w.document;
  const act = name=>d.querySelector('[data-act="'+name+'"]');
  const node = i=>d.querySelector('.proof-node[data-graph-name="example_'+i+'"]');
  try {
    d.querySelector('[data-mode=graph]').click();
    assert.ok(act('graph-goals'));
    act('graph-goals').click();
    assert.equal(act('graph-full').getAttribute('aria-pressed'),'false');
    assert.match(d.querySelector('.graph-goal-summary').textContent,/example_23.*2 goals/);
    assert.match(node(23).getAttribute('aria-label'), /Proof gap/);
    assert.match(node(256).getAttribute('aria-label'), /Tracked goal/);
    assert.equal(node(261),null);
    assert.ok(d.querySelectorAll('.proof-node').length < 10);
    assert.match(d.querySelector('.graph-fold').textContent, /231/);
    d.querySelector('.graph-fold').dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
    assert.ok(node(23) && node(256) && node(140));
    assert.equal(d.querySelector('#graph-detail h3').textContent,'example_140');
    assert.match(d.querySelector('[data-relation=uses]').textContent,/example_139/);
    assert.doesNotMatch(d.querySelector('[data-relation=uses]').textContent,/example_24/);
    await w.glitnirPoll();
    assert.ok(node(140));
    d.querySelector('.graph-fold').dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
    assert.ok(node(140), 'each reveal preserves earlier milestones');
    assert.equal(d.querySelectorAll('.graph-fold').length,3);
    const picker = act('graph-goal-picker');
    picker.value='example_256';
    picker.dispatchEvent(new w.Event('change',{bubbles:true}));
    assert.equal(node(2),null);
    assert.match(d.querySelector('#graph-detail .graph-goal-trace').textContent,/example_23.*233 steps/);
    assert.ok(node(23));
    assert.equal(node(140),null);
    act('graph-branches').click();
    assert.ok(node(25) && node(23) && node(256));
    assert.equal(node(1),null, 'only the other goal depends on this branch');
    assert.equal(node(261),null);
    assert.equal(d.querySelectorAll('.graph-fold').length,0);
    assert.ok(d.querySelectorAll('.proof-node').length<=240);
    const html = w.glitnirWorkbench.proofGraphHTML(w.glitnirWorkbench.UI.data,{staticPage:true});
    assert.doesNotMatch(html,/graph-goal|Tracked goal|graph-fold/);
    act('graph-focus').click();
    assert.equal(act('graph-goals').getAttribute('aria-pressed'),'false');
    act('graph-full').click();
    act('graph-goals').click();
    research = undefined;
    await w.glitnirPoll();
    assert.equal(act('graph-goals'),null);
    assert.equal(act('graph-full').getAttribute('aria-pressed'),'true');
  } finally {w.close();}
});

test('goal scope keeps alternate paths, reveals milestones and distinguishes unknown prerequisites', async () => {
  const snapshot = projectNotebook();
  const use = name=>({name,module:'Demo',in_notebook:true});
  const rows = {A:[],B:[],C:[],M:['B'],G:['A','M'],H:['C','M'],D:['E'],E:[],unrelated:['D']};
  const claims = Object.entries(rows).map(([name,deps])=>({...snapshot.project_claims[deps.length || name!=='D' ? 1 : 0],name,uses:deps.map(use)}));
  snapshot.project_claims=claims;
  let research={
    goals:['G','H','D'].map(name=>({name,state:'blocked'})),
    gaps:[{name:'B',count:2},{name:'A',count:1},{name:'C',count:1}],
    claims:claims.map(({name})=>({name,kind:'ABC'.includes(name)?'gap':'GHM'.includes(name)?'blocked':'unknown',via:({M:'B',G:'A',H:'C'})[name]})),
  };
  const w = await renderSnapshot(snapshot,{onNotebook:()=>({json:snapshot,research})});
  const d=w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-goals]').click();
    assert.ok(d.querySelector('.proof-edge[data-from="local:B"][data-to="local:M"]'));
    assert.equal(d.querySelectorAll('.proof-edge[data-from="local:M"]').length,2);
    const gap=d.querySelector('.proof-node[data-graph-name=B]');
    gap.focus();
    await w.glitnirPoll();
    assert.equal(d.activeElement.dataset.graphName,'B');
    assert.match(d.querySelector('.proof-node[data-graph-name=D] .proof-node-meta').textContent,/Needs review/);
    chooseClaim(d,'local:D');
    assert.doesNotMatch(d.querySelector('[data-relation=usedBy]').textContent,/None recorded/);
    research={goals:[{name:'gone',state:'missing'}],gaps:[],claims:[]};
    await w.glitnirPoll();
    assert.match(d.querySelector('#graph-view').textContent,/missing/i);
    d.querySelector('[data-act=graph-full]').click();
    assert.ok(d.querySelector('.proof-node[data-graph-name=D]'));
  } finally {w.close();}
});

test('goal scope follows an explicitly expanded imported dependency without losing its module',async()=>{
  const {main,linked}=notebooksWithUses();
  linked.preview.linked.compared=true;
  const research={goals:[{name:'Demo.floor',state:'blocked'}],gaps:[],
    claims:main.project_claims.map(row=>({name:row.name,kind:'unknown'}))};
  const w=await renderSnapshot(main,{onNotebook:()=>({json:main,research}),onLinked:()=>({json:linked})});
  const d=w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-goals]').click();
    chooseClaim(d,'local:Demo.floor');
    d.querySelector('[data-relation=uses] [data-graph-id="import:ThreeState:settled"]').click();
    d.querySelector('[data-act=graph-expand]').click();
    await new Promise(resolve=>setTimeout(resolve,50));
    chooseClaim(d,'import:ThreeState:first');
    assert.equal(d.querySelector('.proof-node.chosen').dataset.graphId,'import:ThreeState:first');
    assert.ok(d.querySelector('[data-act=graph-collapse]'));
  } finally {w.close();}
});

test('goal scope reserves room for a shared gap even when goals outnumber drawing slots', async()=>{
  const snapshot = projectNotebook();
  const names = Array.from({length:242},(_,i)=>'t'+i);
  const claims = ['gap', ...names].map(name=>({...snapshot.project_claims[1],name,
    uses:name==='gap'?[]:[{module:'D',name:'gap',in_notebook:true}]}));
  snapshot.project_claims=claims;
  const research={goals:names.map(name=>({name,state:'blocked'})),
    gaps:[{name:'gap',count:names.length}],claims:claims.map(({name})=>({name,kind:name==='gap'?'gap':'blocked'}))};
  const w=await renderSnapshot(snapshot,{onNotebook:()=>({json:snapshot,research})});
  const d=w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-goals]').click();
    assert.ok(d.querySelector('.proof-node.graph-gap'));
    assert.equal(d.querySelectorAll('.proof-node').length,240);
    assert.ok(d.querySelector('.proof-edge.graph-gap-path'));
    assert.match(d.querySelector('.graph-gap-link').textContent,/242 goals/);
  } finally {w.close();}
});

test('goal scope keeps the dependency between two saved goals after a gap is fixed', async()=>{
  const snapshot = projectNotebook();
  const names = ['base','first','two','three','last'];
  snapshot.project_claims=names.map((name,i)=>({...snapshot.project_claims[0],name,
    uses:i?[{module:'Demo',name:names[i-1],in_notebook:true}]:[]}));
  const research={goals:['first','last'].map(name=>({name,state:'unverified'})),
    gaps:[],claims:names.map(name=>({name,kind:'checked'}))};
  const w=await renderSnapshot(snapshot,{onNotebook:()=>({json:snapshot,research})});
  const d=w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    assert.equal(d.querySelector('[data-act=graph-goals]').getAttribute('aria-pressed'),'false');
    d.querySelector('[data-act=graph-goals]').click();
    assert.deepEqual([...d.querySelectorAll('.proof-node')].map(node=>node.dataset.graphName).sort(),['first','last']);
    assert.ok(d.querySelector('.proof-edge.folded[data-from="local:first"][data-to="local:last"]'));
    assert.equal(d.querySelector('.graph-gap-path,.graph-gap-link'),null);
    assert.match(d.querySelector('.graph-fold').textContent,/2 claims/);
  } finally {w.close();}
});

test('proof overview expands real sections and retains the gap across a 263-claim chain', async()=>{
  const snap=projectNotebook();
  const names=Array.from({length:263},(_,i)=>'sum_'+i);
  snap.cells=[{kind:'prose',markdown:'## Basics',start:1,end:1,text:'## Basics'}];
  snap.project_claims=names.map((name,i)=>{
    if(i===3)snap.cells.push({kind:'prose',markdown:'## Proofs <svg>',start:5,end:5,text:'## Proofs'});
    const n=i<3?i+2:i+3;
    snap.cells.push({index:snap.cells.length,kind:'source',start:n,end:n,claim:name,
      text:'theorem '+name+' : True := by '+(i===23?'sorry':'trivial')+'\n'});
    return {...snap.project_claims[Number(i>=23)],name,start_line:n,end_line:n,
      uses:i&&i!==23?[{in_notebook:true,module:'Demo',name:names[i-1]}]:[]};
  });
  const research={goals:[{name:'sum_256',state:'blocked'}],gaps:[{name:'sum_23',count:1}],
    claims:names.map((name,i)=>({name,kind:i===23?'gap':i>23?'blocked':'checked'}))};
  const calls=[];
  const w=await renderSnapshot(snap,{onNotebook:()=>({json:snap,research}),onProof:m=>{calls.push(m);return {status:'unavailable'};}});
  const d=w.document, button=(act,id='')=>d.querySelector('[data-act="overview-'+act+'"]'+(id?'[data-id="'+id+'"]':''));
  try{
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-overview]').click();
    assert.equal(d.querySelectorAll('.overview-section').length,2);
    const second=d.querySelector('.overview-section[data-card="1"]');
    assert.match(second.textContent,/Proofs <svg>/);
    assert.equal(second.querySelector('svg'),null);
    button('peek','1').click();
    assert.ok(button('claim','sum_23') && button('claim','sum_256'));
    assert.equal(calls.length,0);
    button('section','1').click();
    assert.ok(button('fold'));
    assert.ok(d.querySelectorAll('.overview-node').length<12);
    const mid=button('fold').dataset.id;
    button('fold').click();
    assert.ok(button('claim',mid));
    await w.glitnirPoll();
    assert.ok(button('claim',mid));
    button('claim','sum_23').click();
    assert.match(d.querySelector('.overview-proof').textContent,/sorry/);
    assert.match(d.querySelector('.overview-detail').textContent,/Proof gap/);
    assert.ok(d.querySelector('[data-act=graph-proof-steps]'));
    assert.equal(calls.length,0,'navigation does not check or request tactics');
    button('back').click();
    assert.ok(button('claim',mid));
    assert.equal(d.activeElement.dataset.id,'sum_23');
    const input=d.querySelector('.graph-search input');
    input.focus();
    input.value='259';input.dispatchEvent(new w.Event('input'));
    input.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    assert.match(d.querySelector('.overview-proof').textContent,/sum_256/);
    assert.ok(d.querySelector('#graph-results').hidden);
    assert.equal(d.activeElement,d.querySelector('.overview-map h2'));
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(d.activeElement,d.querySelector('.graph-search input'));
    d.querySelector('[data-act=graph-full]').click();
    assert.equal(d.querySelector('.overview-proof'),null);
    assert.ok(d.querySelector('.proof-node'));
    assert.doesNotMatch(w.glitnirWorkbench.proofGraphHTML(w.glitnirWorkbench.UI.data,{staticPage:true}),/overview-/);
  }finally{w.close();}
});

test('proof overview shows admissions even with no tracked goals and no known origin',async()=>{
  const snap=projectNotebook();
  const last={...snap.cells[3],index:5,start:18,end:21,claim:'Demo.last',text:snap.cells[3].text.replace('k_pos','last')};
  Object.assign(snap.cells[5],{index:6,start:22,end:22});
  snap.cells.splice(5,0,last);
  snap.project_claims.push({...snap.project_claims[0],name:'Demo.last',start_line:18,end_line:21});
  const w=await renderSnapshot(snap);
  const d=w.document;
  try{
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-overview]').click();
    assert.match(d.querySelector('.overview-caption').textContent,/1 with sorry/);
    d.querySelector('[data-act=overview-peek]').click();
    assert.match(d.querySelector('.overview-node[data-id="Demo.floor"]').textContent,/Contains sorry/);
    assert.doesNotMatch(d.querySelector('.overview-map').textContent,/Proof gap/);
  }finally{w.close();}
});

test('proof overview does not invent local gaps from unchecked or imported evidence',async()=>{
  const snap=projectNotebook({current:false});
  const w=await renderSnapshot(snap);
  const d=w.document;
  try{
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-overview]').click();
    assert.doesNotMatch(d.querySelector('.overview-map').textContent,/Proof gap/);
    assert.doesNotMatch(d.querySelector('.overview-caption').textContent,/with sorry/);
    d.querySelector('[data-act=overview-section]').click();
    assert.match(d.querySelector('.overview-map').textContent,/Out of date/);
    assert.ok(d.querySelector('[data-act=overview-claim][data-id="Demo.floor"]'));
  }finally{w.close();}
});

test('proof overview distinguishes changed inputs from statements and keeps earlier checks muted',async()=>{
  const snap=projectNotebook();
  snap.project_claims[0].not_rechecked=true;
  const research={goals:[{name:'Demo.floor',state:'changed',reason:'environment'}],
    gaps:[],claims:[{name:'Demo.floor',kind:'gap'}]};
  const w=await renderSnapshot(snap,{onNotebook:()=>({json:snap,research})});
  const d=w.document;
  try {
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-overview]').click();
    d.querySelector('[data-act=overview-section]').click();
    assert.match(d.querySelector('.overview-detail').textContent,/Inputs changed/);
    const earlier=d.querySelector('.overview-node[data-id="Demo.k_pos"]');
    assert.match(earlier.textContent,/Earlier check/);
    assert.ok(!earlier.querySelector('[data-tone=green]'));
    assert.match(d.querySelector('.overview-node[data-id="Demo.floor"]').textContent,/Proof gap/);
  } finally {w.close();}
});

test('proof overview follows the Derivation selection and shows only matching, qualified recorded steps',async()=>{
  for (const matched of [true,false]) {
    const snap=projectNotebook();
    const trace=goalTrace(snap.sha256,{saved:true,status:'partial',freshness:{status:matched?'matched':'stale'}});
    trace.nodes.push({...trace.nodes[0],id:5,text:'· unfold k',kind:'Lean.cdot'});
    trace.nodes.push({...trace.nodes[0],id:6,kind:'Lean.calcSteps',before:[],after:[]});
    trace.nodes.push({...trace.nodes[0],id:7,kind:'Lean.calcSteps',before:['⊢ retained goal']});
    const calls=[];
    const w=await renderSnapshot(snap,{onProof:message=>{calls.push(message.method);return trace;}});
    const d=w.document;
    try {
      const click=act=>d.querySelector('[data-act="'+act+'"]').click();
      d.querySelector('[data-mode=graph]').click();
      click('graph-overview');
      click('overview-section');
      click('overview-claim');
      click('graph-proof-steps');
      await new Promise(resolve=>setTimeout(resolve,70));
      click('explore-graph');
      assert.deepEqual(calls,['GET']);
      if (matched) {
        const picker=d.querySelector('.overview-steps select');
        assert.equal(picker.options.length,4);
        assert.ok(!picker.querySelector('option[value="6"]'));
        assert.ok(picker.querySelector('option[value="7"]'));
        assert.match(d.querySelector('.overview-steps').textContent,/errors/);
        picker.value='0';
        picker.dispatchEvent(new w.Event('change',{bubbles:true}));
        assert.match(d.querySelector('.overview-transition').textContent,/⊢ 0 < k.*⊢ 0 < 1 \/ 2/s);
        assert.ok(d.querySelector('.overview-line.selected [data-start="13"]'));
        assert.equal(d.querySelectorAll('.overview-line [tabindex="0"]').length,1);
        click('graph-proof-steps');
        const other=d.querySelector('[data-act=derivation-claim]');
        other.value='Demo.floor';
        other.dispatchEvent(new w.Event('change',{bubbles:true}));
        click('explore-graph');
        assert.match(d.querySelector('.overview-proof mark').textContent,/sorry/);
      }
      assert.equal(d.querySelector('.overview-steps'),null);
    } finally {w.close();}
  }
});

async function recordedOverview(snap, trace, proofIndex) {
  snap.preview.recorded = true;
  const page=await renderSnapshot(snap,{browser:true,onWindow:w=>{
    w.TextEncoder=TextEncoder;
    w.requestAnimationFrame = fn=>w.setTimeout(fn,0);
    w.HTMLElement.prototype.scrollIntoView = ()=>{};
    const data=w.document.createElement('script');
    data.type='application/json';
    data.id='revision';
    data.textContent=JSON.stringify({snapshot:snap,trace});
    w.document.body.append(data);
    if(proofIndex === 'browser') {
      w.history.replaceState(null,'','/account/odin/projects/00112233-0000-4000-8000-012345678901/notebooks/'+snap.sha256+'/reader#proof-0');
      w.claimActivity=(_names,_active,open)=>{w.openActivity=open;return {};};
    }else if(proofIndex !== undefined) {
      const link=w.document.createElement('meta');
      link.name='glitnir-desktop-link';
      Object.assign(link.dataset,{base:encodeURIComponent('https://example.test/notebook'),index:proofIndex,proof:'1'});
      w.document.head.append(link);
    }
    w.eval(readFileSync(path.resolve(__dirname,'../../dist/media/reader.js'),'utf8'));
  }});
  await new Promise(resolve=>page.requestAnimationFrame(resolve));
  return page;
}

function savedSteps(snap) {
  const trace=goalTrace(snap.sha256,{status:'partial',freshness:{status:'recorded'}});
  trace.nodes.pop();
  for (const node of trace.nodes) {
    node.start=Buffer.from(snap.cells.map(c=>c.text).join('')).indexOf(node.text);
    node.end=node.start+node.text.length;
  }
  return trace;
}

test('recorded overview folds only known links, flags admissions and omits local tracking',async()=>{
  const snap=projectNotebook();
  snap.cells=[];
  snap.project_claims=Array.from({length:16},(_,i)=>{
    const name='step_'+i;
    snap.cells.push({index:i,kind:'source',start:i+1,end:i+1,claim:name,text:'theorem '+name+' : True := by trivial\n'});
    return {name,start_line:i+1,end_line:i+1,status:i>=13?'admitted':'checked',current:i!==6&&i!==13,axioms:[],
      uses_truncated:i===8,not_rechecked:i===9,uses:i?[{name:'step_'+(i-1),module:'Demo',in_notebook:true}]:[]};
  });
  const w=await recordedOverview(snap);
  try {
    const d=w.document;
    d.querySelector('[data-mode=graph]').click();
    d.querySelector('[data-act=graph-overview]').click();
    assert.doesNotMatch(d.querySelector('.overview-map').textContent,/tracked goal/);
    assert.match(d.querySelector('.overview-caption').textContent,/3 with sorry/);
    d.querySelector('[data-act=overview-peek]').click();
    assert.match(d.querySelector('.overview-node[data-id="step_13"]').textContent,/Contains sorry/);
    assert.match(d.querySelector('.overview-node[data-id="step_13"]').textContent,/Out of date/);
    d.querySelector('[data-act=overview-section]').click();
    assert.ok(d.querySelector('.overview-fold'));
    for(const n of [6,8,9,13,14,15]) assert.ok(d.querySelector('.overview-node[data-id="step_'+n+'"]'));
    assert.equal(d.querySelector('.overview-map [data-tone=green],.overview-steps'),null);
  } finally {w.close();}
});

test('recorded overview opens shared proof links with historical steps and a path back',async()=>{
  const snap=projectNotebook();
  const trace=savedSteps(snap);
  const w=await recordedOverview(snap,trace,0);
  try {
    const d=w.document;
    assert.equal(d.activeElement.textContent,'Demo.k_pos');
    assert.match(d.querySelector('.overview-steps').textContent,/Some steps may be missing/);
    assert.equal(d.querySelector('.overview-picker select').options.length,2);
    d.querySelector('[data-act=overview-next]').click();
    assert.match(d.querySelector('.overview-line.selected').textContent,/norm_num/);
    assert.match(d.querySelector('.overview-transition').textContent,/⊢ 0 < 1 \/ 2/);
    assert.equal(d.querySelector('[data-act=claim-discussion]'),null);
    d.querySelector('.overview-detail [data-act=claim-link]').click();
    assert.equal(d.querySelector('.overview-detail input').value,'https://example.test/notebook#proof-0');
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(d.activeElement.dataset.id,'Demo.k_pos');
    d.querySelector('[data-act=overview-back]').click();
    assert.match(d.querySelector('.overview-map h2').textContent,/Notebook sections/);
  } finally {w.close();}
});

test('recorded overview fails closed on missing, stale, malformed or unrelated steps',async()=>{
  for(const change of [()=>null,t=>({...t,source_sha256:'b'.repeat(64)}),t=>({...t,status:'running'}),
    t=>({...t,freshness:{status:'matched'}}),t=>{t.nodes[0].before=[{}];return t;},
    t=>{t.nodes[0].range.end.line=15;return t;},t=>{t.nodes[0].declaration='Other.k_pos';return t;},
    t=>{t.nodes[0].text='bad';return t;},t=>{t.nodes.push(t.nodes[0]);return t;},
    t=>{t.nodes.push({...t.nodes[0],id:1});t.nodes[0].start--;return t;}]){
    const snap=projectNotebook();
    const trace=savedSteps(snap);
    trace.nodes.length=1;
    const w=await recordedOverview(snap,change(trace));
    try {
      const d=w.document;
      d.querySelector('[data-mode=graph]').click();
      for(const act of ['graph-overview','overview-section','overview-claim']) d.querySelector('[data-act='+act+']').click();
      assert.equal(d.querySelector('.overview-picker'),null);
      assert.match(d.querySelector('.overview-body').textContent,/No matching steps saved/);
      assert.ok(d.querySelector('.overview-line [data-act=source-lines]'));
      assert.equal(d.querySelector('.overview-detail [data-act=claim-link]'),null);
      assert.equal(w.glitnirHost.recordedTrace(snap.sha256,'Demo.k_pos'),null);
      d.querySelector('[data-act=explore-derivation]').click();
      d.querySelector('#graph-view [data-act=goal]')?.click();
      await new Promise(resolve=>w.requestAnimationFrame(resolve));
      assert.equal(d.querySelector('[data-act=derivation-step]'),null);
    } finally {w.close();}
  }
});

test('recorded overview finds unambiguous source declarations without a saved check',async()=>{
  const snap=projectNotebook();
  snap.project_claims=[];
  delete snap.cells[3].claim;
  const w=await recordedOverview(snap,savedSteps(snap));
  try {
    const d=w.document;
    d.querySelector('[data-mode=graph]').click();
    for (const act of ['graph-overview','overview-section','overview-claim']) d.querySelector('[data-act='+act+']').click();
    assert.equal(d.querySelectorAll('.overview-picker option').length,2);
  }finally{w.close();}
});

test('recorded overview keeps Back and notebook navigation on the correct theorem',async()=>{
  const snap=projectNotebook();
  snap.project_claims[1].uses=[{name:'Demo.k_pos',in_notebook:true,module:'Demo'}];
  const w=await recordedOverview(snap,savedSteps(snap),0);
  try {
    const d=w.document, wb=w.glitnirWorkbench, positions=[];
    wb.onProofSelected=name=>positions.push(name);
    d.querySelector('.overview-detail [data-act=graph-select]').click();
    d.querySelector('[data-act=overview-back]').click();
    assert.deepEqual(positions,['Demo.floor','Demo.k_pos']);
    d.querySelector('[data-act=graph-proof-steps]').click();
    const picker=d.querySelector('[data-act=derivation-claim]');
    picker.value='Demo.floor';
    picker.dispatchEvent(new w.Event('change',{bubbles:true}));
    assert.equal(positions.at(-1),'Demo.floor');
    d.querySelector('[data-act=explore-graph]').click();
    d.querySelector('[data-mode=doc]').click();
    wb.select('Demo.k_pos',true,true,true);
    d.querySelector('[data-mode=graph]').click();
    assert.equal(d.querySelector('.overview-proof'),null);
    assert.doesNotMatch(d.querySelector('#graph-detail h3').textContent,/floor/);
  }finally{w.close();}
});

test('recorded overview returns both the discussion badge and the button to the proof',async()=>{
  const snap=projectNotebook();
  const w=await recordedOverview(snap,savedSteps(snap),'browser');
  try {
    const messages=[];
    w.postMessage=(data,origin)=>messages.push({...data,origin});
    w.openActivity(0);
    w.document.querySelector('.overview-detail [data-act=claim-discussion]').click();
    assert.deepEqual(messages,Array(2).fill({openDiscussion:0,proof:true,origin:w.location.origin}));
    assert.equal(w.glitnirPoll,undefined,'the immutable revision must not poll and restore the old notebook selection');
  }finally{w.close();}
});

test('recorded overview refuses an ambiguous source even if the first tactic matches',async()=>{
  const snap=projectNotebook();
  snap.cells[4].claim=snap.cells[3].claim;
  const w=await recordedOverview(snap,savedSteps(snap),0);
  try {
    assert.equal(w.glitnirHost.recordedTrace(snap.sha256,'Demo.k_pos'),null);
    assert.equal(w.document.querySelector('.overview-picker'),null);
    assert.match(w.document.querySelector('.overview-body').textContent,/No matching declaration/);
  }finally{w.close();}
});
