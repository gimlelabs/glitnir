const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {indexProject, dependents} = require('../../dist/project-claims');

async function project(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitnir-index-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  await fs.writeFile(path.join(root, 'lakefile.toml'), 'name="demo"');
  async function save(file, claims) {
    const source = claims.map(c => 'theorem ' + c.name + ' : True := trivial').join('\n');
    const base = path.join(root, file);
    await fs.mkdir(path.dirname(base), {recursive:true});
    await fs.writeFile(base+'.lean', source);
    await fs.writeFile(base+'.glitnir.json', JSON.stringify({
      format:'glitnir.project-checks/v2', source_sha256:createHash('sha256').update(source).digest('hex'),
      withheld:null, claims:claims.map((c,i) => ({start_line:i+1,status:'checked',uses:[],...c})),
    }));
  }
  return {root, save};
}

test('project impact follows exact cross-file and local references once, including cycles', async t => {
  const {root,save} = await project(t);
  const external = {module:'Lib.Base', name:'Demo.base', in_notebook:false};
  await save('Lib/Base', [{name:'Demo.base'}]);
  await save('Other', [{name:'Demo.base'}]);
  await save('Review', [
    {name:'middle', uses:[external, {module:'Review', name:'result', in_notebook:true}]},
    {name:'other', uses:[external]},
    {name:'result', uses:['middle','other'].map(name=>({module:'Review', name, in_notebook:true}))},
  ]);
  const index = await indexProject(root);
  assert.equal(index.claims.length, 5);
  assert.equal(index.partial, false);
  const chosen = index.claims.find(c=>c.file==='Lib/Base.lean');
  const hits = dependents(index,chosen);
  assert.deepEqual(hits.map(h=>[h.claim.name,h.distance]), [['middle',1],['other',1],['result',2]]);
  assert.equal(hits[2].via.name,'middle');
  assert.deepEqual(dependents(index,index.claims.find(c=>c.file==='Other.lean')), []);
});

test('project scan skips external and nested projects and reports partial or changed results', async t => {
  const {root,save} = await project(t);
  for (const name of ['Old','.lake/Dependency','nested/Test','Truncated']) {
    await save(name,[{name,uses_truncated:name==='Truncated'}]);
  }
  await fs.writeFile(path.join(root,'nested/lakefile.lean'),'');
  await fs.symlink(path.join(root,'nested'),path.join(root,'alias'));
  await fs.writeFile(path.join(root,'Bad.glitnir.json'),'{');
  await fs.writeFile(path.join(root,'Bad.lean'),'');
  await fs.appendFile(path.join(root,'Old.lean'),'\n-- changed');
  const index = await indexProject(root);
  assert.deepEqual(index.claims.map(c=>c.name),['Old','Truncated']);
  assert.equal(index.claims[0].changed,true);
  assert.equal(index.claims[1].changed,false);
  assert.equal(index.partial,true);
});

test('project search commands are discoverable from the command palette', () => {
  const commands = require('../../package.json').contributes.commands.map(item=>item.command);
  assert.ok(commands.includes('glitnir.findProjectClaim'));
  assert.ok(commands.includes('glitnir.showClaimImpact'));
});

test('partial checks keep old claims historical even with unchanged source', async t => {
  const {root,save} = await project(t);
  await save('Review', [{name:'current'}, {name:'previous', fingerprint:'d'.repeat(64)}]);
  const index = await indexProject(root);
  assert.deepEqual(index.claims.map(c=>c.changed), [false,true]);
  assert.equal(index.partial,true);
});

test('unrecorded modules still make a suffix ambiguous', async t => {
  const {root,save} = await project(t);
  await save('Other/Lib/Base', [{name:'base'}]);
  await save('Review', [{name:'result', uses:[{module:'Lib.Base',name:'base',in_notebook:false}]}]);
  await fs.mkdir(path.join(root,'Lib'));
  await fs.writeFile(path.join(root,'Lib/Base.lean'),'');
  const index = await indexProject(root);
  assert.deepEqual(dependents(index,index.claims.find(c=>c.name==='base')),[]);
  assert.equal(index.partial,true);
});

test('an active package under .lake cannot redirect the project search', async t => {
  const {root,save} = await project(t);
  const {projectRoot} = require('../../dist/project-claims');
  await save('.lake/packages/Dep/Test', [{name:'dep'}]);
  await fs.writeFile(path.join(root,'.lake/packages/Dep/lakefile.toml'),'');
  await assert.rejects(projectRoot(root,path.join(root,'.lake/packages/Dep/Test.lean')), /Lake project/);
});

test('impact map includes both arms of a diamond, badges and bounded connected links', async t => {
  const {root,save} = await project(t);
  const local = name => ({module:'Demo',name,in_notebook:true});
  await save('Demo', [
    {name:'start'}, {name:'a',uses:[local('start')]}, {name:'b',uses:[local('start')]},
    {name:'end',uses:[local('a'),local('b')],fingerprint:'a'.repeat(64)},
  ]);
  const index = await indexProject(root);
  const {impactMap} = require('../../dist/project-claims');
  const map = impactMap(index,index.claims[0]);
  assert.deepEqual(map.nodes.map(n=>n.distance),[0,1,1,2]);
  assert.deepEqual(map.edges,[[0,1],[0,2],[1,3],[2,3]]);
  assert.equal(map.nodes[3].changed,true);
  assert.equal(map.partial,true);
  assert.equal(map.direct,2);
  assert.equal(map.indirect,1);
  assert.ok(!JSON.stringify(map).includes(root));
  assert.ok(!JSON.stringify(map).includes('digest'));
  const limited = impactMap(index,index.claims[0],3);
  assert.equal(limited.omittedNodes,1);
  assert.deepEqual(limited.edges,[[0,1],[0,2]]);
});

test('impact source access stays tied to the displayed map and its workspace', async t => {
  const {root,save} = await project(t);
  await save('Demo', [{name:'first'}, {name:'second'}]);
  const Module = require('node:module');
  const original = Module._load;
  const uri = {scheme:'file',fsPath:path.join(root,'Demo.lean')};
  let attached = true, opened = 0;
  const fake = {
    env:{}, ProgressLocation:{Notification:1}, Uri:{file:fsPath=>({fsPath})},
    workspace:{isTrusted:true, getWorkspaceFolder:()=>attached ? {uri:{scheme:'file',fsPath:root}} : undefined,
      openTextDocument:async()=>({isDirty:true})},
    window:{withProgress:(_,fn)=>fn({},{}),showTextDocument:async()=>{opened++;},showWarningMessage:()=>{}},
  };
  Module._load = function(name,...args) {return name==='vscode' ? fake : original.call(this,name,...args);};
  let session;
  try { session = require('../../dist/project-search').projectImpactSession(uri,()=>true); }
  finally { Module._load=original; }
  const first = await session({action:'impact', name:'first'});
  const request = {action:'source',token:first.token,id:0};
  await assert.rejects(session({...request,id:1}));
  await assert.rejects(session({...request,token:'fake'}));
  await session({action:'impact',name:'second',token:first.token});
  await session(request);
  assert.equal(opened,1);
  attached = false;
  await assert.rejects(session(request));
  assert.equal(opened,1);
});
