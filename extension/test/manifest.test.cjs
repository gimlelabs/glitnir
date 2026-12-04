const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');

const manifest = JSON.parse(readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
const WHY = 'Extension and command and setting identifiers are part of the 1.x interface: removing or renaming one is a breaking change that needs 2.0.';

test('the extension identifier stays gimle.glitnir', () => {
  assert.equal(manifest.publisher, 'gimle', WHY);
  assert.equal(manifest.name, 'glitnir', WHY);
});

test('the contributed command identifiers are exactly the 1.x set', () => {
  const commands = manifest.contributes.commands.map(entry => entry.command).sort();
  assert.deepEqual(commands, [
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
  ], WHY);
});

test('the contributed setting identifiers are exactly the 1.x set', () => {
  const settings = Object.keys(manifest.contributes.configuration.properties).sort();
  assert.deepEqual(settings, [
    'glitnir.elaborationTimeoutMs',
    'glitnir.executionBackend',
    'glitnir.memoryLimitMb',
    'glitnir.offerBackendUpdate',
    'glitnir.pythonPath',
  ], WHY);
});
