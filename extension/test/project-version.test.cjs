const test = require('node:test');
const assert = require('node:assert/strict');
const { compare, graph } = require('../media/project-model.js');
const claim = (name, start, uses = []) => ({
  name,
  start,
  end: start,
  canonical: 'a',
  status: 'checked',
  uses,
  axioms: [],
});
test('a replaced proof taints unchanged claims across files', () => {
  const a = {
    files: [
      { path: 'A.lean', source: 'rfl', claims: [claim('a', 1)] },
      { path: 'B.lean', source: 'exact a', claims: [claim('b', 1, ['A:a'])] },
    ],
    config: {},
  };
  const b = structuredClone(a);
  b.files[0].source = 'sorry';
  b.files[0].claims[0].axioms = ['sorryAx'];
  const m = graph(b);
  assert.deepEqual([...m.affected], ['A:a', 'B:b']);
  assert.equal(compare(graph(a), m)[0].kind, 'New admission');
  b.files[1].claims[0].canonical = 'b';
  assert.equal(compare(graph(a), graph(b))[1].kind, 'Statement changed');
});
test('capture includes only Lake inputs and rejects stale evidence and symlinks', async (t) => {
  const fs = require('node:fs/promises'),
    path = require('node:path');
  const { captureProject } = require('../../dist/project-version');
  const folder = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'workspace-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const root = await fs.realpath(folder);
  for (const [name, value] of Object.entries({
    'lean-toolchain': 'v4',
    'lakefile.toml': 'name="test"',
    'lake-manifest.json': '{"packages":[]}',
    'A.lean': 'theorem a : True := by sorry',
    'A.glitnir.json': '{"source_sha256":"old","claims":[]}',
    'private.txt': 'secret',
  }))
    await fs.writeFile(path.join(root, name), value);
  await fs.symlink(path.join(root, 'private.txt'), path.join(root, 'Other.lean'));
  const snapshot = await captureProject(root);
  assert.equal(snapshot.files.length, 1);
  assert.equal(snapshot.files[0].partial, true);
  assert.equal(JSON.stringify(snapshot).includes('secret'), false);
});
test('partial evidence and a transitive admission remain visible together', () => {
  const a = { files: [{ path: 'A.lean', source: 'exact h', claims: [claim('a', 1)] }] };
  const b = structuredClone(a);
  b.files[0].claims[0].axioms = ['sorryAx'];
  b.files.push({ path: 'B.lean', source: 'by admit', partial: true, claims: [] });
  const m = graph(b);
  assert.equal(m.partial, true);
  assert.equal(m.direct.size, 0);
  assert.equal(m.affected.size, 1);
  assert.deepEqual(m.warnings, ['B.lean']);
  assert.equal(compare(graph(a), m)[0].risk, true);
});
test('collaboration requests are scoped to a complete revision and never follow redirects', async (t) => {
  const { collaborate } = require('../../dist/project-version');
  const session = { origin: 'https://test.invalid', key: 'test' },
    project = 'a'.repeat(36),
    version = 'b'.repeat(64);
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(
      url,
      session.origin + '/v1/odin/projects/' + project + '/versions/' + version + '/collaboration',
    );
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), { op: 'read' });
    return Response.json({ notes: [] });
  });
  await assert.rejects(collaborate(session, project, '../other', { op: 'read' }));
  assert.deepEqual(await collaborate(session, project, version, { op: 'read' }), { notes: [] });
});

test('revision dialogs remain scoped during slow refresh and permission changes', async (t) => {
  const { JSDOM } = require('jsdom');
  const { readFileSync } = require('node:fs');
  const { window } = new JSDOM('<div id="project-workspace"></div>', { runScripts: 'outside-only' });
  t.after(() => window.close());
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.glitnirProject = { graph, compare };
  const version = { id: 'a'.repeat(64), state: 'current', title: 'First', num: 1 };
  const snapshot = {
    config: { 'lean-toolchain': 'v4', 'lake-manifest.json': '{"packages":[]}' },
    files: [{ path: 'A.lean', source: 'rfl', claims: [claim('a', 1)] }],
  };
  const history = {
    owner: true,
    name: 'Demo',
    head: version.id,
    versions: [version],
    memory: [
      {
        version: version.id,
        path: 'A.lean',
        claim: 'a',
        text: 'Question <img>',
        kind: 'question',
        author: 'alice',
        created: 1,
      },
    ],
  };
  const response = (data) => ({ ok: true, json: async () => data });
  window.fetch = async (url) =>
    response(
      url.endsWith('collaboration')
        ? { role: 'owner', notes: [], readers: [] }
        : url.endsWith('data')
          ? history
          : snapshot,
    );
  window.eval(readFileSync(require.resolve('../media/project-workspace.js'), 'utf8'));
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await tick();
  const root = window.document.querySelector('div').shadowRoot;
  const get = (selector) => root.querySelector(selector);
  get('[data-action="tab:3"]').click();
  await tick();
  assert.match(get('main').textContent, /Question <img>/);
  assert.equal(get('main img'), null);
  get('#memorySearch').value = 'missing';
  get('#memorySearch').dispatchEvent(new window.Event('input'));
  assert.equal(get('[data-action="memory:0"]'), null);
  get('#memorySearch').value = 'alice';
  get('#memorySearch').dispatchEvent(new window.Event('input'));
  get('[data-action="memory:0"]').click();
  await tick();
  assert.match(get('dialog').textContent, /A.lean/);
  get('[data-action=close]').click();
  get('[data-action=access]').click();
  const errors = [];
  window.addEventListener('error', (e) => errors.push(e.message));
  get('#role').dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.deepEqual(errors, []);
  assert.equal(get('dialog').dataset.revision, version.id);
  let resolve;
  window.fetch = () =>
    new Promise((done) => {
      resolve = done;
    });
  get('[data-action=reload]').click();
  assert.equal(get('main').inert, true);
  assert.equal(get('dialog').open, false);
  resolve({ ok: false });
  await tick();
  assert.equal(get('main').inert, false);
  assert.equal(get('#role'), null);
  assert.match(get('main').textContent, /unavailable/);
});

test('missing statements and untrusted assumptions cannot disappear from review', () => {
  const view = (fields) =>
    graph({ files: [{ path: 'A.lean', source: 'rfl', claims: [{ ...claim('a', 1), ...fields }] }] });
  const clean = view({}),
    missing = view({ canonical: null });
  for (const pair of [
    [clean, missing],
    [missing, clean],
  ])
    assert.equal(compare(...pair)[0]?.kind, 'Statement comparison unavailable');
  assert.equal(missing.partial, true);
  assert.equal(view({ axioms: ['Classical.choice', 'propext', 'Quot.sound'] }).partial, false);
  assert.equal(view({ axioms: ['UnprovedLemma'] }).partial, true);
});

test('large proposal review exposes assumptions, preserves navigation and skips long lists', async (t) => {
  const { JSDOM } = require('jsdom');
  const { window } = new JSDOM('<div id="project-workspace"></div>', { runScripts: 'outside-only' });
  t.after(() => window.close());
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.glitnirProject = { graph, compare };
  const first = { id: 'a'.repeat(64), state: 'current', title: 'First', num: 1 };
  const second = {
    id: 'b'.repeat(64),
    base: first.id,
    state: 'proposal',
    title: 'Second',
    num: 2,
    submission: { claim: 'a0', path: 'A.lean', author: 'guest' },
  };
  const history = { owner: true, name: 'Demo', head: first.id, versions: [second, first], memory: [] };
  const snapshot = (next) => ({
    config: { 'lean-toolchain': 'v4', 'lake-manifest.json': '{"packages":[]}' },
    files: [
      {
        path: 'A.lean',
        source: (next ? 'simp' : 'rfl') + '\n' + 'rfl\n'.repeat(262),
        claims: Array.from({ length: 263 }, (_, i) => ({
          ...claim('a' + i, i + 1, next && i ? ['A:a0'] : []),
          axioms: next ? ['propext'] : [],
        })),
      },
    ],
  });
  const proposed = snapshot(true);
  window.fetch = async (url) => ({
    ok: true,
    json: async () =>
      url.endsWith('collaboration')
        ? {
            role: 'owner',
            notes: [{ claim: 'a0', kind: 'dead_end', text: 'Try another approach' }],
            readers: [],
          }
        : url.endsWith('data')
          ? history
          : url.endsWith(second.id)
            ? proposed
            : snapshot(false),
  });
  window.eval(require('node:fs').readFileSync(require.resolve('../media/project-workspace.js'), 'utf8'));
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await tick();
  const root = window.document.querySelector('div').shadowRoot;
  const get = (selector) => root.querySelector(selector);
  const action = (key) => get('[data-action="' + key + '"]');
  assert.match(action('jump:0').textContent, /Failed attempt/);
  action('tab:1').click();
  await tick();
  assert.ok(root.activeElement);
  assert.equal(root.activeElement, get('.tabs [aria-current="page"]'));
  action('review:2').click();
  await tick();
  assert.match(get('.review-box').textContent, /propext.*263 claims/);
  action('approve').click();
  assert.match(get('dialog').textContent, /propext.*263 claims/);
  action('close').click();
  action('pick:262').click();
  assert.equal(root.activeElement, get('#change-detail'));
  assert.match(get('#change-detail').textContent, /Added dependencies.*A:a0/);
  action('back-to-changes').click();
  assert.equal(root.activeElement, action('pick:262'));
  action('selected-change').click();
  assert.equal(root.activeElement, get('#change-detail'));
  get('#From').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick();
  assert.equal(root.activeElement, get('#From'));
  action('tab:3').click();
  await tick();
  assert.doesNotMatch(get('.title').textContent, /R2 · Proposal/);
  assert.match(get('.title').textContent, /Shared revision R1/);
  action('tab:1').click();
  await tick();
  assert.doesNotMatch(get('.title').textContent, /R2 · Proposal/);

  proposed.files[0].claims[0].axioms = ['UnprovedLemma'];
  proposed.files.push({ path: 'Stale.lean', source: '', claims: [], partial: true });
  action('reload').click();
  await tick();
  action('tab:2').click();
  await tick();
  assert.match(get('main').textContent, /Nonstandard axioms · UnprovedLemma/);
  assert.match(get('main').textContent, /Impact may be incomplete/);
  assert.equal(action('approve'), null);
});
