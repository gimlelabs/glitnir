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
// network, and the committed record is never touched.
function corpusSnapshot() {
  const python = process.env.GLITNIR_BUILD_PYTHON || 'python3';
  const copy = mkdtempSync(path.join(os.tmpdir(), 'glitnir-compat-'));
  try {
    cpSync(RECORD, copy, {recursive: true});
    const code = 'import json, sys\nfrom pathlib import Path\nfrom glitnir.service.static_export import SavedNotebook\n'
      + 'with SavedNotebook(Path(sys.argv[1]) / "Compat.lean") as notebook:\n    print(json.dumps(notebook.snapshot()))\n';
    return JSON.parse(execFileSync(python, ['-I', '-c', code, copy], {encoding: 'utf8', maxBuffer: 64 << 20, timeout: 60000}));
  } finally { rmSync(copy, {recursive: true, force: true}); }
}

test('the frozen corpus notebook renders its fold, link, image and directive cards', async () => {
  const png = readFileSync(path.join(RECORD, 'assets/figure.png'));
  const window = await renderSnapshot(corpusSnapshot(), {onAsset: () => ({status: 200, data: png.toString('base64'), contentType: 'image/png'})});
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    const doc = window.document.getElementById('doc');

    // The level-2 `{fold}` heading becomes one collapsible section whose
    // summary is the heading's first paragraph.
    const folds = [...doc.querySelectorAll('details.proof-section')];
    assert.equal(folds.length, 1);
    assert.equal(folds[0].querySelector(':scope > summary .section-title').textContent, 'Saved statuses');
    assert.equal(folds[0].querySelector(':scope > summary .section-summary').textContent,
      'Each declaration below carries the status a project check must report for it.');
    assert.doesNotMatch(doc.textContent, /\{fold\}/);

    // The sibling link keeps its target; the image is read from assets/.
    const links = [...doc.querySelectorAll('a[data-act="open-notebook"]')];
    assert.equal(links.length, 1);
    assert.equal(links[0].dataset.link, 'Other.lean');
    const images = [...doc.querySelectorAll('img')];
    assert.equal(images.length, 1);
    assert.equal(images[0].alt, 'Figure');
    assert.match(images[0].getAttribute('src'), /^data:image\/png;base64,/);

    // One card per directive, whatever its content: with no provider
    // installed, the view card and the two others say so.
    assert.equal(doc.querySelectorAll('.view-cell').length, 1);
    assert.equal(doc.querySelectorAll('.directive-unavailable').length, 2);
    assert.match(doc.querySelector('.view-cell .def-kind').textContent, /samplebox/);
    const unavailable = [...doc.querySelectorAll('.directive-unavailable')].map(node => node.textContent.replace(/\s+/g, ' '));
    assert.ok(unavailable[0].includes('-- @evidence samplecount'));
    assert.ok(unavailable[1].includes('-- @decide sample_goal'));
  } finally { window.close(); }
});
