const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {test} = require('node:test');

const vectors = require('../../docs/immutable-goals/vectors.json');

test('goal IDs bind the canonical manifest bytes across implementations', () => {
  const ids = new Set();
  for (const {canonical, goal_id} of vectors.manifests) {
    // All keys and strings in this version use a restricted ASCII alphabet.
    const decoded = JSON.parse(canonical);
    const sorted = (key, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value;
    assert.equal(JSON.stringify(decoded, sorted), canonical);
    const id = createHash('sha256').update('glitnir.goal/v1\0').update(canonical).digest('hex');
    assert.equal(id, goal_id);
    assert.ok(!ids.has(id));
    ids.add(id);
  }
  assert.ok(ids.size >= 3);
});
