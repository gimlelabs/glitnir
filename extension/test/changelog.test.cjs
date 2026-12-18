const assert = require('node:assert/strict');
const test = require('node:test');
const {changelog} = require('../scripts/changelog.cjs');

test('only the packaged version and earlier public releases with notes appear once', () => {
  const versions = ['2.0.4','2.0.3','2.0.2','2.0.1','2.0.0','1.7.0','1.6.0'];
  const releases = versions.map(v => ({tag_name:'v'+v, draft:v==='2.0.0', prerelease:v==='2.0.1'}));
  const result = changelog('2.0.3', releases, v => v==='1.6.0' ? null : '# Glitnir '+v+'\n\n## Feature\n\nText.');
  assert.deepEqual(result.match(/^## .+$/gm), ['## 2.0.3','## 2.0.2','## 1.7.0']);
  assert.match(result, /### Feature/);
  assert.throws(() => changelog('2.0.3', [], () => null), /Missing/);
});

test('relative links resolve from the tagged notes directory', () => {
  const result = changelog('2.0.3', [], () => '[Guide](../guide.md) [Site](https://gimlelabs.com/)');
  assert.match(result, /blob\/v2\.0\.3\/docs\/guide.md/);
  assert.ok(result.includes('[Site](https://gimlelabs.com/)'));
});

test('both clean packaging jobs generate and verify the native changelog', () => {
  for (const name of ['check', 'candidate']) {
    const workflow = require('node:fs').readFileSync(
      require('node:path').resolve(__dirname, '../../.github/workflows/' + name + '.yml'), 'utf8');
    assert.match(workflow, /node extension\/scripts\/changelog\.cjs[\s\S]*npm run package[\s\S]*extension\/changelog\.md[\s\S]*Content\.Changelog/);
  }
});
