const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');

const manifest = JSON.parse(readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
const WHY = 'Extension and command and setting identifiers are part of the 1.x interface: removing or renaming one is a breaking change that needs 2.0.';

// The identifiers pinned as stable for 1.x. A later 1.x release may contribute
// more; each of these must stay contributed under its exact name.
const STABLE_COMMANDS = [
  'glitnir.copyValidationCommand',
  'glitnir.installExtensionPackage',
  'glitnir.openPreview',
  'glitnir.openSettings',
  'glitnir.revealCell',
  'glitnir.reviewHelp',
  'glitnir.reviewNext',
  'glitnir.reviewPrevious',
  'glitnir.setup',
  'glitnir.setupAgent',
  'glitnir.setupBackendForThisVersion',
];
const STABLE_SETTINGS = [
  'glitnir.elaborationTimeoutMs',
  'glitnir.executionBackend',
  'glitnir.memoryLimitMb',
  'glitnir.offerBackendUpdate',
  'glitnir.pythonPath',
];

test('the Marketplace identity is Glitnir Notebooks from v1.0.2', () => {
  assert.equal(manifest.publisher, 'gimle', WHY);
  assert.equal(manifest.name, 'glitnirvs', WHY);
  assert.equal(manifest.displayName, 'Glitnir Notebooks');
});

test('every stable 1.x command identifier is still contributed', () => {
  const commands = new Set(manifest.contributes.commands.map(entry => entry.command));
  assert.deepEqual(STABLE_COMMANDS.filter(command => !commands.has(command)), [], WHY);
});

test('every stable 1.x setting identifier is still contributed', () => {
  const settings = new Set(Object.keys(manifest.contributes.configuration.properties));
  assert.deepEqual(STABLE_SETTINGS.filter(setting => !settings.has(setting)), [], WHY);
});
