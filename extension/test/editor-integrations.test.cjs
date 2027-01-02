const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');

function load(trusted = true) {
  const exports = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../../dist/editor-integrations'), 'utf8'), {
    exports, require: name => {
      assert.equal(name, 'vscode');
      return {workspace: {isTrusted: trusted}, Disposable: class {constructor(dispose) {this.dispose=dispose;}}};
    },
  });
  return exports;
}

test('core defaults to local and refuses a missing remote editor integration', async () => {
  const {EditorIntegrations} = load();
  const registry = new EditorIntegrations(() => {});
  assert.equal((await registry.environment({}, 'local')).GLITNIR_EXECUTION_BACKEND, 'local');
  await assert.rejects(registry.environment({}, 'example'), /Install the example/);
});

test('local checks drop inherited tokens even after a provider is uninstalled', async () => {
  const {localEnvironment, EditorIntegrations} = load();
  const parent = {PATH: '/usr/bin', GLITNIR_SERVER_TOKEN: 'stale', GLITNIR_EXAMPLE_TOKEN: 'inherited', GLITNIR_EXECUTION_BACKEND: 'missing'};
  const local = localEnvironment(parent);
  assert.deepEqual({...local}, {PATH: '/usr/bin', GLITNIR_EXECUTION_BACKEND: 'local'});
  const registry = new EditorIntegrations(() => {});
  await assert.rejects(registry.environment({}, 'missing'), /glitnir.executionBackend.*local/);
  registry.register({name: 'example', environment: async () => ({GLITNIR_EXAMPLE_TOKEN: 'selected'})});
  const selected = {...local, ...await registry.environment({}, 'example')};
  assert.equal(selected.GLITNIR_EXAMPLE_TOKEN, 'selected');
  assert.equal(selected.GLITNIR_EXECUTION_BACKEND, 'example');
  assert.equal(parent.GLITNIR_EXAMPLE_TOKEN, 'inherited');
});

test('execution registrations are scoped and check their variable names', async () => {
  const {EditorIntegrations} = load();
  let invalidated = 0;
  const registry = new EditorIntegrations(() => invalidated++);
  const provider = {name: 'example', environment: async () => ({GLITNIR_EXECUTION_BACKEND: 'example'})};
  const registration = registry.register(provider);
  assert.equal(invalidated, 1);
  assert.equal((await registry.environment({}, 'example')).GLITNIR_EXECUTION_BACKEND, 'example');
  assert.throws(() => registry.register(provider), /duplicate/);
  assert.throws(() => registry.register({...provider, name: 'other', environmentVariables: ['PATH']}), /environment variable/);
  registration.dispose(); registration.dispose();
  assert.equal(invalidated, 2);
  await assert.rejects(registry.environment({}, 'example'), /Install/);
});

test('workspace trust is checked before invoking optional credential callbacks', async () => {
  const {EditorIntegrations} = load(false);
  const registry = new EditorIntegrations(() => {});
  registry.register({name: 'example', environment: () => {throw Error('credential read');}});
  await assert.rejects(registry.environment({}, 'example'), /Trust/);
});

test('public manifest and build output contain no bundled notebook request controls', () => {
  const manifest = require('../../package.json');
  assert.ok(!JSON.stringify(manifest.contributes).match(/taskvalet|handoff|sendNotebook/i));
  for (const name of ['handoff.js', 'handoff-panel.js', 'handoff-journal.js', 'compute-settings.js']) {
    assert.ok(!fs.existsSync(require('node:path').resolve(__dirname, '../../dist', name)), name);
  }
  assert.ok(!fs.existsSync(require('node:path').resolve(__dirname, '../../dist/media/research.js')));
});

test('only the selected execution provider runs and cannot replace user selection', async () => {
  const {EditorIntegrations} = load();
  const registry = new EditorIntegrations(() => {});
  registry.register({name: 'other', environmentVariables: ['GLITNIR_OTHER_TOKEN'], environment: async () => {throw Error('wrong provider');}});
  registry.register({name: 'example', environment: async () => ({GLITNIR_EXECUTION_BACKEND: 'other', GLITNIR_EXAMPLE_TOKEN: 'selected'})});
  const local = await registry.environment({}, 'local');
  assert.equal(local.GLITNIR_EXECUTION_BACKEND, 'local');
  assert.equal(local.GLITNIR_OTHER_TOKEN, '');
  const selected = await registry.environment({}, 'example');
  assert.equal(selected.GLITNIR_EXECUTION_BACKEND, 'example');
  assert.equal(selected.GLITNIR_EXAMPLE_TOKEN, 'selected');
  assert.equal(selected.GLITNIR_OTHER_TOKEN, '');
});
