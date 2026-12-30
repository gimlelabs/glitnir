const test = require('node:test');
const assert = require('node:assert/strict');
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

test('the native diff stays readable and requires explicit approval in the same window', async () => {
  const Module = require('node:module');
  const id = 'a'.repeat(64);
  const title = 'Review accepted proof';
  let answer,
    live,
    visible,
    applied = 0;
  const host = {
    Uri: { file: (fsPath) => ({ fsPath }), from: (uri) => uri },
    workspace: {
      textDocuments: [],
      openTextDocument: async () => ({}),
      registerTextDocumentContentProvider: () => {
        live = true;
        return {
          dispose: () => {
            live = false;
          },
        };
      },
    },
    commands: {
      executeCommand: async (name, original, proposed, label) => {
        assert.equal(name, 'vscode.diff');
        assert.ok(label.includes(title));
        host.window.visibleTextEditors = visible ? [{ document: { uri: proposed } }] : [];
      },
    },
    window: {
      showWorkspaceFolderPick: async () => ({ uri: { scheme: 'file', fsPath: '/project' } }),
      showTextDocument: async () => ({}),
      showWarningMessage: async (message, ...actions) => {
        assert.equal(live, true);
        assert.match(message, /A\.lean/);
        assert.match(message, /Auto Save/);
        assert.deepEqual(actions, ['Apply to editor', 'Cancel']);
        return answer;
      },
    },
  };
  const services = {
    vscode: host,
    './project-claims': { projectRoot: async () => '/project' },
    './project-version': {
      captureProject: async () => base,
      projectRequest: async (_s, _p, version) =>
        version === id
          ? { ...next, base: 'before' }
          : version
            ? base
            : {
                owner: true,
                head: id,
                versions: [{ id, base: 'before', submission: { decision: 'accept', path: 'A.lean' } }],
              },
    },
    './accept-decision': {
      acceptSharedProof: async () => {
        applied++;
        return true;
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
  const transfer = () => projectTransfer({}, 'demo', id, 'sync', () => true);
  visible = true;
  answer = 'Cancel';
  assert.equal(await transfer(), false);
  assert.equal(live, false);
  answer = 'Apply to editor';
  visible = false;
  assert.equal(await transfer(), false);
  assert.equal(applied, 0);
  visible = true;
  assert.equal(await transfer(), true);
  assert.equal(applied, 1);
  assert.equal(live, false);
});
