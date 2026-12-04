const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {cpSync, mkdtempSync, readFileSync, rmSync} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {renderSnapshot} = require('./renderer-fixture.cjs');

const RECORD = path.resolve(__dirname, '../../backend/tests/fixtures/compat/records/glitnir-0.2.3');

// The renderer's snapshot of the frozen corpus notebook, read by the backend
// from a temporary copy of the record. Nothing is checked or run: no Lean, no
// network, and the committed record is never touched. Provider discovery is
// emptied first, so the snapshot does not depend on what is installed.
function corpusSnapshot() {
  const python = process.env.GLITNIR_BUILD_PYTHON || 'python3';
  const copy = mkdtempSync(path.join(os.tmpdir(), 'glitnir-compat-'));
  try {
    cpSync(RECORD, copy, {recursive: true});
    const code = 'import json, sys\nfrom pathlib import Path\nimport glitnir.providers\n'
      + 'glitnir.providers._entry_points = lambda: []\n'
      + 'from glitnir.service.static_export import SavedNotebook\n'
      + 'with SavedNotebook(Path(sys.argv[1]) / "Compat.lean") as notebook:\n    print(json.dumps(notebook.snapshot()))\n';
    return JSON.parse(execFileSync(python, ['-I', '-c', code, copy], {encoding: 'utf8', maxBuffer: 64 << 20, timeout: 60000}));
  } finally { rmSync(copy, {recursive: true, force: true}); }
}

test('the frozen corpus notebook snapshot carries its cells, headings, link, image and directives', () => {
  const snapshot = corpusSnapshot();

  // One prose cell first, then source cells; the four claims (the example
  // under a checker-generated name) are the claim cells.
  const [prose, ...source] = snapshot.cells;
  assert.equal(prose.kind, 'prose');
  assert.ok(source.every(cell => cell.kind === 'source'));
  const claims = source.filter(cell => cell.claim).map(cell => cell.claim);
  assert.deepEqual(claims.slice(0, 3), ['checked_claim', 'admitted_claim', 'assumed_claim']);
  assert.equal(claims.length, 4);

  // Headings, the folded section, the sibling link and the image, as the
  // prose cell's Markdown carries them.
  const lines = prose.markdown.split('\n');
  assert.deepEqual(lines.filter(line => line.startsWith('#')), ['# Compatibility notebook', '## Saved statuses {fold}']);
  assert.ok(prose.markdown.includes('[Other](Other.lean)'));
  assert.ok(prose.markdown.includes('![Figure](assets/figure.png)'));
  assert.ok(snapshot.references.some(reference => reference.file === 'Other.lean'));
  assert.deepEqual(snapshot.assets.map(asset => [asset.path, asset.status]), [['assets/figure.png', 'ok']]);

  // One entry per directive.
  assert.deepEqual(snapshot.views.map(view => [view.kind, view.name, view.using]), [['samplebox', 'checked_claim', []]]);
  assert.deepEqual(snapshot.evidence.map(card => [card.verb, card.target]), [['samplecount', 'checked_claim']]);
  assert.deepEqual(snapshot.decisions.map(card => [card.name, card.kind, card.goal]), [['sample_goal', 'sample', 'sample True']]);
});

test('the frozen corpus notebook renders its folded section', async () => {
  const png = readFileSync(path.join(RECORD, 'assets/figure.png'));
  const window = await renderSnapshot(corpusSnapshot(), {onAsset: () => ({status: 200, data: png.toString('base64'), contentType: 'image/png'})});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(window.document.getElementById('doc').querySelector('details'));
  } finally { window.close(); }
});
