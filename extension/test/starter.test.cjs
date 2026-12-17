const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {saveStarter} = require('../../dist/starter');
const {verified} = require('../media/starter');

test('first notebook never replaces user work or follows a colliding link', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'glitnir-first-'));
  t.after(() => fs.rm(folder, {recursive:true, force:true}));
  const file = await saveStarter(folder, 'example');
  assert.equal(await fs.readFile(file, 'utf8'), 'example');
  assert.equal(await saveStarter(folder, 'example'), file);
  await fs.writeFile(file, 'mine');
  await fs.symlink(file, path.join(folder, 'OddSum-2.lean'));
  assert.equal(await saveStarter(folder, 'example'), path.join(folder, 'OddSum-3.lean'));
  assert.equal(await fs.readFile(file, 'utf8'), 'mine');
});

test('starter celebrates only a current, fully checked proof', () => {
  const claim = {name:'odd_sum_even', status:'checked', current:true};
  const data = {preview:{mode:'project'}, checking:[], project_claims:[claim]};
  assert.equal(verified(data), true);
  for (const change of [{status:'admitted'}, {current:null}, {current:false}, {not_rechecked:true}])
    assert.equal(verified({...data, project_claims:[{...claim,...change}]}), false);
  for (const change of [{preview:{mode:'project', freshness:{status:'checking'}}}, {checking:[1]}, {error:'failed'}, {project_withheld:{}}])
    assert.equal(verified({...data,...change}), false);
});

test('interrupted rechecks and save diagnostics remain visible', () => {
  const data = {checking:[], project_claims:[{name:'odd_sum_even',status:'checked',current:true}]};
  for (const change of [{check:{status:'unavailable'}}, {freshness:{status:'unavailable'}}, {check:{status:'checked_snapshot',message:'Results could not be saved: disk full'}}])
    assert.equal(verified({...data,preview:{mode:'project',...change}}), false);
});

test('rejects existing files reached through an escaping directory link', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'glitnir-trust-'));
  t.after(() => fs.rm(folder, {recursive:true, force:true}));
  const root = path.join(folder, 'root');
  await fs.mkdir(root);
  await fs.symlink(folder, path.join(root,'escape'));
  const {insideFolder} = require('../../dist/starter');
  assert.equal(await insideFolder(root, await saveStarter(root,'a')), true);
  await saveStarter(folder,'b');
  assert.equal(await insideFolder(root, path.join(root,'escape','OddSum.lean')), false);
});
