const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');

const { syncEdit } = require('../../dist/revision-transfer');
const file = (path, source) => ({ path, source });
const base = { config: { 'lean-toolchain': 'pinned' }, files: [file('A.lean', 'a'), file('B.lean', 'b')] };
const next = { ...base, files: [file('A.lean', 'c'), file('B.lean', 'b')] };
test('pull a single accepted edit into a matching checkout', () => {
  assert.equal(syncEdit(base, next, base, 'A.lean').source, 'c');
  for (const other of [
    { ...base, config: {} },
    { ...base, files: [] },
    next,
    { ...base, files: [...base.files, ...next.files] },
  ]) {
    assert.throws(() => syncEdit(base, next, other, 'A.lean'));
  }
  assert.throws(() => syncEdit(base, next, base, 'B.lean'));
  assert.throws(() =>
    syncEdit(base, { ...next, files: [file('A.lean', 'c'), file('B.lean', 'd')] }, base, 'A.lean'),
  );
  for (const path of ['../A.lean', '/A.lean', 'A\\B.lean', '.lake/Lean.lean', 'file:abc.lean']) {
    const make = (source) => ({ ...base, files: [file(path, source)] });
    assert.throws(() => syncEdit(make('a'), make('c'), make('a'), path));
  }
});

test('applying an accepted proof rechecks the clean buffer and never calls save', async () => {
  const { acceptSharedProof } = require('../../dist/accept-decision');
  const doc = { getText: () => 'old\r\n', positionAt: (i) => i, isDirty: false };
  const writes = [];
  const editor = {
    document: doc,
    edit: (fn) => {
      fn({ replace: (_, text) => writes.push(text) });
      return true;
    },
  };
  const api = { Range: class {} };
  const apply = () => acceptSharedProof(api, editor, doc, { before: 'old\n', source: 'new\n' });
  doc.isDirty = true;
  assert.equal(await apply(), false);
  doc.isDirty = false;
  doc.getText = () => 'local';
  assert.equal(await apply(), false);
  doc.getText = () => 'old\r\n';
  assert.equal(await apply(), true);
  assert.deepEqual(writes, ['new\n']);
});

test('native sharing confirms exactly which files will be sent and respects Cancel', async () => {
  const Module = require('node:module');
  const dialogs = [];
  const folder = { uri: { scheme: 'file', fsPath: '/project' } };
  const host = {
    workspace: { isTrusted: true, workspaceFolders: [folder], textDocuments: [] },
    window: {
      showQuickPick: async (items) => items[0],
      showInputBox: async () => 'Separate the two inequalities',
      showWarningMessage: async (...args) => {
        dialogs.push(args);
      },
    },
  };
  const files = [{ path: 'Demo.lean' }];
  const services = {
    vscode: host,
    './project-claims': { projectRoot: async (root) => root },
    './share-project': { projects: async () => [{ id: 'demo', label: 'Interval' }] },
    './project-version': {
      digest: () => 'hash',
      invitations: async () => [],
      captureProject: async () => ({ files, config: { 'lean-toolchain': 'pinned' } }),
      projectRequest: async (_session, _id, _version, body) => {
        assert.equal(body, undefined, 'Cancel must leave the project unchanged');
        return {
          owner: false,
          head: 'base',
          versions: [{ id: 'base', role: 'propose', num: 1, title: 'R1' }],
        };
      },
    },
  };
  const original = Module._load;
  Module._load = function (name, ...args) {
    return services[name] ?? original.call(this, name, ...args);
  };
  let openWorkspace;
  try {
    ({ openWorkspace } = require('../../dist/project-workspace'));
  } finally {
    Module._load = original;
  }
  const context = { workspaceState: { get: () => null } };
  const session = { current: { account: { login: 'collaborator' }, origin: 'https://example.org' } };
  const share = () => openWorkspace(context, session, new Set(), null, undefined, true);
  await share();
  files.push({ path: 'Helper.lean' });
  await share();
  assert.equal(dialogs[0][0], 'Share 1 Lean file with Interval?');
  assert.equal(dialogs[1][0], 'Share 2 Lean files with Interval?');
  for (const [, options, ...actions] of dialogs) {
    assert.equal(options.modal, true);
    assert.deepEqual(actions, ['Submit proof proposal']);
    assert.match(options.detail, /lean-toolchain\nDemo\.lean/);
  }
  assert.match(dialogs[1][1].detail, /Helper\.lean/);
});

async function nativeTransfer(t) {
  const Module = require('node:module');
  const id = 'a'.repeat(64);
  const title = 'Review accepted proof';
  const area = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'glitnir-transfer-')));
  t.after(() => fs.rm(area, { recursive: true, force: true }));
  const root = join(area, 'project');
  const alias = join(area, 'alias');
  await fs.mkdir(root);
  await fs.symlink(root, alias);
  const config = {
    ...base.config,
    'lakefile.toml': 'name="project"',
    'lake-manifest.json': '{"packages":[]}',
  };
  for (const [name, value] of Object.entries(config)) await fs.writeFile(join(root, name), value);
  for (const f of base.files) await fs.writeFile(join(root, f.path), f.source);
  const state = {
    area,
    root,
    alias,
    folder: alias,
    head: id,
    visible: true,
    answer: 'Apply to editor',
    documents: [],
    edits: [],
    opened: 0,
    live: false,
  };
  const host = {
    Uri: { file: (fsPath) => ({ scheme: 'file', fsPath }), from: (uri) => uri },
    Range: class {},
    workspace: {
      textDocuments: state.documents,
      openTextDocument: async (uri) => {
        state.opened++;
        const existing = state.documents.find((d) => d.uri.fsPath === uri.fsPath);
        if (existing) return existing;
        const doc = { uri, isDirty: false, getText: () => 'a', positionAt: (i) => i };
        state.documents.push(doc);
        return doc;
      },
      registerTextDocumentContentProvider: () => {
        state.live = true;
        return {
          dispose: () => {
            state.live = false;
          },
        };
      },
    },
    commands: {
      executeCommand: async (name, original, proposed, label) => {
        assert.equal(name, 'vscode.diff');
        assert.ok(label.includes(title));
        host.window.visibleTextEditors = state.visible ? [{ document: { uri: proposed } }] : [];
      },
    },
    window: {
      showWorkspaceFolderPick: async () => ({ uri: host.Uri.file(state.folder) }),
      showTextDocument: async (document) => {
        state.onShow?.();
        return {
          document,
          edit(fn) {
            fn({ replace: (_, text) => state.edits.push(text) });
            document.isDirty = true;
            return true;
          },
        };
      },
      showWarningMessage: async (message, ...actions) => {
        assert.equal(state.live, true);
        assert.match(message, /A\.lean/);
        assert.match(message, /Auto Save/);
        assert.deepEqual(actions, ['Apply to editor', 'Cancel']);
        state.onConfirm?.();
        return state.answer;
      },
    },
  };
  const services = {
    vscode: host,
    './project-version': {
      ...require('../../dist/project-version'),
      projectRequest: async (_s, _p, version) =>
        version === id
          ? { ...next, config, base: 'before' }
          : version
            ? { ...base, config }
            : {
                owner: true,
                head: state.head,
                versions: [{ id, base: 'before', submission: { decision: 'accept', path: 'A.lean' } }],
              },
    },
  };
  const original = Module._load;
  Module._load = function (name, ...args) {
    return services[name] ?? original.call(this, name, ...args);
  };
  let projectTransfer;
  try {
    delete require.cache[require.resolve('../../dist/project-transfer')];
    ({ projectTransfer } = require('../../dist/project-transfer'));
  } finally {
    Module._load = original;
  }
  state.transfer = () => projectTransfer({}, 'demo', id, 'sync', () => true);
  state.dirty = (path) => {
    state.documents.push({ uri: host.Uri.file(path), isDirty: true, getText: () => 'my edit' });
  };
  return state;
}

test('the native diff stays readable and requires explicit approval in the same window', async (t) => {
  const s = await nativeTransfer(t);
  s.answer = 'Cancel';
  assert.equal(await s.transfer(), false);
  assert.equal(s.live, false);
  s.answer = 'Apply to editor';
  s.visible = false;
  assert.equal(await s.transfer(), false);
  assert.deepEqual(s.edits, []);
  s.visible = true;
  assert.equal(await s.transfer(), true);
  assert.deepEqual(s.edits, ['c']);
  assert.equal(s.live, false);
});

test('dirty workspace aliases block sync before opening a second buffer', async (t) => {
  const s = await nativeTransfer(t);
  const linked = join(s.area, 'linked.lean');
  const hardlink = join(s.area, 'hardlink.lean');
  await fs.symlink(join(s.root, 'A.lean'), linked);
  await fs.link(join(s.root, 'A.lean'), hardlink);
  const paths = [join(s.root, 'A.lean'), join(s.alias, 'A.lean'), join(s.alias, 'New.lean'), linked, hardlink];
  for (const path of paths) {
    s.documents.length = 0;
    s.dirty(path);
    await assert.rejects(s.transfer(), /Save local edits first/, path);
    assert.equal(s.opened, 0);
    assert.equal(s.documents.length, 1);
    assert.equal(s.documents[0].getText(), 'my edit');
    assert.deepEqual(s.edits, []);
  }
});

test('a project edit via another alias during confirmation blocks the reviewed edit', async (t) => {
  const s = await nativeTransfer(t);
  s.folder = s.root;
  s.onConfirm = () => s.dirty(join(s.alias, 'B.lean'));
  await assert.rejects(s.transfer(), /Save local edits first/);
  assert.deepEqual(s.edits, []);
  assert.equal(s.live, false);
});

test('a dirty proof alias appearing as the editor opens stays the only dirty buffer', async (t) => {
  const s = await nativeTransfer(t);
  s.onShow = () => s.dirty(join(s.alias, 'A.lean'));
  await assert.rejects(s.transfer(), /Save local edits first/);
  assert.deepEqual(s.edits, []);
  const dirty = s.documents.filter((d) => d.isDirty);
  assert.deepEqual(dirty.map((d) => d.getText()), ['my edit']);
});

test('sync refuses a head change as the editor opens', async (t) => {
  const s = await nativeTransfer(t);
  s.onShow = () => {
    s.head = 'b'.repeat(64);
  };
  await assert.rejects(s.transfer(), /The project moved/);
  assert.deepEqual(s.edits, []);
});

test('a dirty file in another checkout with a similar name does not block sync', async (t) => {
  const s = await nativeTransfer(t);
  const other = join(s.area, 'project-copy');
  await fs.mkdir(other);
  await fs.writeFile(join(other, 'A.lean'), 'a');
  s.dirty(join(other, 'A.lean'));
  assert.equal(await s.transfer(), true);
  assert.deepEqual(s.edits, ['c']);
  assert.equal(await fs.readFile(join(s.root, 'A.lean'), 'utf8'), 'a');
});
