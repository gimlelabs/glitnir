const assert = require('node:assert/strict');
const {test} = require('node:test');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');

/** The frozen sample provider wheel, built once and never rebuilt within 1.x. */
const WHEEL = path.join(__dirname, '..', '..', 'backend', 'tests', 'fixtures', 'sample_provider', 'glitnir_sample_provider-1.0.0-py3-none-any.whl');

/** The compiled extension-packages module, with `vscode` replaced by an empty fake. */
function load() {
  const original = Module._load;
  Module._load = function(name, ...args) { return name === 'vscode' ? {} : original.call(this, name, ...args); };
  try {
    delete require.cache[require.resolve('../../dist/extension-packages')];
    return require('../../dist/extension-packages');
  } finally { Module._load = original; }
}
const packages = load();

test('wheel inspection accepts the frozen sample provider wheel', async () => {
  const info = await packages.inspectWheel(path.basename(WHEEL), await fs.readFile(WHEEL));
  assert.deepEqual(info, {
    name: 'glitnir-sample-provider', version: '1.0.0', entryPoints: ['sample'],
    extras: [], requirements: [], commands: [],
  });
});

test('the archive prepared for uv from the frozen wheel re-inspects to the same info', async () => {
  const {info, wheel} = await packages.prepareWheel(path.basename(WHEEL), await fs.readFile(WHEEL));
  assert.equal(info.name, 'glitnir-sample-provider');
  const again = await packages.inspectWheel(path.basename(WHEEL), wheel);
  assert.deepEqual(again, info);
});
