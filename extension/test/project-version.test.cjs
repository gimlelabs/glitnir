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
