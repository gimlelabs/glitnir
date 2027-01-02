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
  const upstream = require('../../dist/project-claims').impactMap(index,hits[2].claim,240,true);
  assert.deepEqual(upstream.nodes.map(n=>n.file),['Review.lean','Review.lean','Review.lean','Lib/Base.lean']);
  assert.deepEqual(upstream.nodes.map(n=>n.distance),[0,1,1,2]);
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
    {name:'start'}, {name:'a',uses:[local('start')],status:'admitted'}, {name:'b',uses:[local('start')],status:'unknown'},
    {name:'end',uses:[local('a'),local('b')],fingerprint:'a'.repeat(64)},
  ]);
  const index = await indexProject(root);
  const {impactMap} = require('../../dist/project-claims');
  const map = impactMap(index,index.claims[0]);
  assert.deepEqual(map.nodes.map(n=>n.distance),[0,1,1,2]);
  assert.deepEqual(map.edges,[[0,1],[0,2],[1,3],[2,3]]);
  assert.equal(map.nodes[3].changed,true);
  assert.deepEqual(map.nodes.map(n => n.savedStatus), ['checked', 'admitted', null, 'checked']);
  assert.equal(map.partial,true);
  assert.equal(map.direct,2);
  assert.equal(map.indirect,1);
  assert.ok(!JSON.stringify(map).includes(root));
  assert.ok(!JSON.stringify(map).includes('digest'));
  const upstream = impactMap(index,index.claims[3],240,true);
  assert.deepEqual(upstream.nodes.map(n=>n.name),['end','a','b','start']);
  assert.deepEqual(upstream.edges,[[1,0],[2,0],[3,1],[3,2]]);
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
  let session, plan;
  try { session = require('../../dist/project-search').projectImpactSession(uri,()=>true,(_,value)=>{plan=value;}); }
  finally { Module._load=original; }
  const first = await session({action:'impact', name:'first'});
  assert.equal(first.notebookFile, 'Demo.lean');
  assert.equal(first.recheckCount,1);
  assert.equal(first.prerequisites.notebookFile, 'Demo.lean');
  await assert.rejects(session({action:'recheck',token:'fake'}));
  await session({action:'recheck',token:first.token,file:'../Other.lean'});
  assert.deepEqual(plan.files.map(f=>f.file),['Demo.lean']);
  const request = {action:'source',token:first.token,id:0};
  await assert.rejects(session({...request,id:1}));
  await assert.rejects(session({...request,token:'fake'}));
  await session({action:'impact',name:'second',token:first.token});
  await session({...request,token:first.prerequisites.token});
  await assert.rejects(session({action:'recheck',token:first.prerequisites.token}));
  await session(request);
  assert.equal(opened,2);
  await save('Other',[{name:'user',uses:[{module:'Demo',name:'first',in_notebook:false}]}]);
  const multi = await session({action:'impact', name:'first', token:first.token});
  assert.equal(multi.recheckCount,2);
  assert.equal(multi.prerequisites.recheckCount,undefined);
  await session({action:'recheck',token:multi.token});
  assert.deepEqual(plan.files.map(f=>f.file),['Demo.lean','Other.lean']);
  attached = false;
  await assert.rejects(session(request));
  assert.equal(opened,2);
});

test('project health separates stale claims, stopped checks and files without records', async t => {
  const {root,save} = await project(t);
  await save('Current', [{name:'ok'}, {name:'unfinished',status:'admitted'}, {name:'axiom',status:'assumptions'}]);
  await save('Old', [{name:'former'}]);
  await fs.appendFile(path.join(root,'Old.lean'),'-- edit');
  await save('Partial', [{name:'one'}, {name:'two',fingerprint:'f'.repeat(64)}]);
  await save('Failed', []);
  for (const [file,withheld] of [['Partial',{from_line:2,through_line:1}], ['Failed',{from_line:1}]]) {
    const target = path.join(root,file+'.glitnir.json');
    const record = JSON.parse(await fs.readFile(target,'utf8'));
    await fs.writeFile(target,JSON.stringify({...record,withheld}));
  }
  await fs.writeFile(path.join(root,'Fresh.lean'),'');
  await fs.writeFile(path.join(root,'Broken.lean'),'');
  await fs.writeFile(path.join(root,'Broken.glitnir.json'),'{');
  const index = await indexProject(root);
  const rows = require('../../dist/project-claims').healthRows(index);
  assert.deepEqual(rows.map(r=>[r.file,r.state,r.checked,r.stale,r.review]), [
    ['Broken.lean','unreadable',0,0,0],['Current.lean','saved',1,0,2],
    ['Failed.lean','failed',0,0,0],['Fresh.lean','missing',0,0,0],
    ['Old.lean','stale',0,1,0],['Partial.lean','partial',1,1,0],
  ]);
  assert.equal(JSON.stringify(rows).includes(root), false);
});

test('project health opens unrecorded sources by current preview ID only', async t => {
  const {root,save} = await project(t);
  const file = path.join(root,'Main.lean');
  await fs.writeFile(file,'');
  const uri = {scheme:'file',fsPath:file};
  const calls = [];
  let attached = true;
  const fake = {
    env:{}, ProgressLocation:{Notification:1}, Uri:{file:fsPath=>({fsPath})},
    workspace:{isTrusted:true, getWorkspaceFolder:()=>attached ? {uri:{scheme:'file',fsPath:root}} : undefined},
    window:{withProgress:(_,fn)=>fn({},{}),showTextDocument:async target=>calls.push(target.fsPath)},
  };
  const opened=[];
  fake.commands={executeCommand:async(command,uri)=>opened.push([command,uri.fsPath])};
  const Module = require('node:module');
  const original = Module._load;
  const key = require.resolve('../../dist/project-search');
  const cached = require.cache[key];
  delete require.cache[key];
  Module._load = function(name,...args) {return name==='vscode' ? fake : original.call(this,name,...args);};
  let session;
  const plans = [];
  try { session = require(key).projectHealthSession(uri,()=>true,(_,plan)=>plans.push(plan)); }
  finally { Module._load=original; if (cached) require.cache[key]=cached; else delete require.cache[key]; }
  const first = await session({action:'scan'});
  const map=await session({action:'overview'});
  assert.equal(map.active,'Main.lean');
  await assert.rejects(session({action:'preview',token:first.token,id:0}));
  await session({action:'preview',token:map.token,id:0});
  assert.deepEqual(opened,[['glitnir.openPreview',path.join(await fs.realpath(root),'Main.lean')]]);
  await assert.rejects(session({action:'preview',token:map.token,id:1}));
  assert.equal(first.rows[0].state,'missing');
  const action = {action:'open',token:first.token,id:0};
  await session(action);
  await assert.rejects(session({...action,id:-1}));
  await session({...action,action:'recheck'});
  assert.deepEqual(plans,[{files:[{file:'Main.lean',digest:createHash('sha256').update('').digest('hex')}],partial:false}]);
  await assert.rejects(session({...action,action:'recheck',token:'old'}));
  const second = await session({action:'scan'});
  await assert.rejects(session(action));
  action.token = second.token;
  const ref = {module:'Base',name:'helper',in_notebook:false};
  await save('Base',[{name:'helper'}]);
  await save('Result',[{name:'first',uses:[ref]},{name:'second',uses:[ref]}]);
  const next = await session({action:'overview'});
  assert.deepEqual(next.links.map(pair=>pair.map(id=>next.rows[id].file)),[['Base.lean','Result.lean']]);
  await assert.rejects(session({action:'preview',token:map.token,id:0}));
  const preview = {action:'preview',token:next.token,id:next.rows.findIndex(row=>row.file==='Main.lean')};
  attached = false;
  await assert.rejects(session(action));
  await assert.rejects(session(preview));
  attached = true;
  await fs.rename(file,file+'.bak');
  await fs.symlink(file+'.bak',file);
  await assert.rejects(session(action));
  await assert.rejects(session(preview));
  assert.deepEqual(calls,[path.join(await fs.realpath(root),'Main.lean')]);
});

test('project health excludes evidence-only records and corrupt check data from totals', async t => {
  const {root,save} = await project(t);
  for (const [file,override] of Object.entries({
    Evidence:{source_sha256:'',claims:[]}, Invalid:{withheld:{}},
    Mixed:{claims:[{name:'ok',status:'checked',start_line:1},null]},
  })) {
    await save(file,[{name:'ok'}]);
    const target = path.join(root,file+'.glitnir.json');
    await fs.writeFile(target,JSON.stringify({...JSON.parse(await fs.readFile(target,'utf8')),...override}));
  }
  const rows = require('../../dist/project-claims').healthRows(await indexProject(root));
  assert.deepEqual(rows.map(r=>[r.file,r.state,r.checked]), [
    ['Evidence.lean','missing',0],['Invalid.lean','unreadable',0],['Mixed.lean','unreadable',0],
  ]);
});

test('project health detects changed local inputs even for unchanged importing files', async t => {
  const {root,save} = await project(t);
  await save('Review', [{name:'result'}]);
  await fs.writeFile(path.join(root,'Base.lean'),'original');
  const digest = createHash('sha256').update('original').digest('hex');
  await fs.writeFile(path.join(root,'Review.glitnir-inputs.json'), JSON.stringify({
    format:'glitnir.checked-inputs/v1',files:[
      {root:'project',path:'Base.lean',digest},
      {root:'project',path:'../Outside.lean',digest},
      {root:'toolchain',path:'Base.lean',digest:'f'.repeat(64)},
    ],
  }));
  const rows = async () => require('../../dist/project-claims').healthRows(await indexProject(root, undefined, true));
  assert.equal((await rows())[1].checked,1);
  await fs.writeFile(path.join(root,'Base.lean'),'edited');
  assert.deepEqual((await rows())[1],{file:'Review.lean',state:'inputs',stale:1,checked:0,review:0,unverified:0});
  assert.equal((await indexProject(root)).claims[0].changed,false);
});

test('recheck plan orders whole files across diamonds, deduplicates and detects cycles', async t => {
  const {root,save} = await project(t);
  const use = name => ({name,module:name,in_notebook:false});
  await save('Start',[{name:'Start'}]);
  await save('Z',[{name:'Z',uses:[use('Start')]}]);
  await save('A',[{name:'A',uses:[use('Start'),use('Z')]},{name:'also',uses:[use('Start')]}]);
  await save('Other',[{name:'Other'}]);
  const index = await indexProject(root);
  const start = index.claims.find(c=>c.name==='Start');
  const {recheckPlan} = require('../../dist/project-claims');
  const plan = recheckPlan(index,start);
  assert.deepEqual(plan.files.map(f=>f.file),['Start.lean','Z.lean','A.lean']);
  assert.equal(plan.files[0].digest,start.digest);
  index.users.set(index.claims.find(c=>c.name==='A'),new Set([start]));
  assert.throws(()=>recheckPlan(index,start),/cycle/i);
});

test('affected check pins the source and rejects incomplete, unsaved and failed runs', async () => {
  const {checkSaved} = require('../../dist/project-recheck');
  const digest = 'b'.repeat(64);
  const calls = [];
  let result = {status:'checked_snapshot',source_sha256:digest,through_line:null,withheld:null};
  const server = {request:async (url,method,body) => {
    if (method === 'POST') { calls.push([url,JSON.parse(body)]); return {status:202}; }
    return {status:200,json:{sha256:digest,preview:{mode:'project',project:{kind:'lake'},check:result}}};
  }};
  await assert.rejects(checkSaved(server,'c'.repeat(64),()=>{}),/changed/);
  assert.equal(calls.length,0);
  await checkSaved(server,digest,()=>{});
  assert.deepEqual(calls,[['/api/project/check',{sha256:digest}]]);
  result = {...result,withheld:{message:'Lean error'}};
  await assert.rejects(checkSaved(server,digest,()=>{}),/Lean error/);
  result = {...result,withheld:null,message:'Results could not be saved: locked'};
  await assert.rejects(checkSaved(server,digest,()=>{}),/locked/);
  result = {...result,message:'Results were saved, but inputs could not be written.'};
  assert.match(await checkSaved(server,digest,()=>{}),/could not be written/);
  result = {status:'unavailable',message:'Lean is busy'};
  await assert.rejects(checkSaved(server,digest,()=>{}),/busy/);
});

test('affected checks stop on first failure or cancellation and close each server', async () => {
  const {runChecks} = require('../../dist/project-recheck');
  const files = ['A','B','C'].map(file=>({file,digest:'a'.repeat(64)}));
  for (const reason of ['cancel','failed','edited']) {
    const opened = [], closed = [];
    let complete = 0, stopped = false;
    const guard = () => { if (stopped) throw new Error(reason); };
    const start = async file => {
      opened.push(file);
      return {
        close: async () => {closed.push(file);},
        request: async (url,method) => {
          if (method === 'POST') {
            if (file === 'B' && reason !== 'failed') stopped = true;
            return {status:202};
          }
          const check = file === 'B' ? {status:'unavailable',message:'failed'} :
            {status:'checked_snapshot',source_sha256:files[0].digest};
          return {status:200,json:{sha256:files[0].digest,preview:{project:{kind:'lake'},mode:'project',check}}};
        },
      };
    };
    await assert.rejects(runChecks(files,start,guard,()=>{complete++;}),new RegExp(reason));
    assert.deepEqual(opened,['A','B']);
    assert.deepEqual(closed,opened);
    assert.equal(complete,1);
  }
});

test('recheck plan matches the backend digest for CRLF notebook text', async t => {
  const {root,save} = await project(t);
  await save('Main',[{name:'first'},{name:'second'}]);
  const file = path.join(root,'Main.lean');
  const source = await fs.readFile(file,'utf8');
  await fs.writeFile(file,source.replaceAll('\n','\r\n'));
  const index = await indexProject(root);
  assert.equal(index.claims[0].changed,false);
  assert.equal(index.claims[0].digest,createHash('sha256').update(source).digest('hex'));
});

test('project comparison separates checked regressions from gaps, detects record-only edits and invalidates review', async t => {
  const {compareProject,baselines} = require('../../dist/project-changes');
  const {root,save} = await project(t);
  const git = (...args) => require('node:child_process').execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  git('init','-q');
  for (const file of ['A','B','C','Deleted','Same','D','E']) await save(file,[{name:'proof'}]);
  git('add','--','*.lean','*.json','lakefile.toml');
  git('-c','user.name=Test','-c','user.email=test@example.org','-c','commit.gpgsign=false','commit','-qm','Initial');
  const sha = git('rev-parse','HEAD');
  assert.ok((await baselines(root)).some(item=>item.sha===sha));
  await save('A',[{name:'proof',status:'admitted'}]);
  await save('B',[{name:'proof',status:'assumptions'}]);
  await fs.appendFile(path.join(root,'B.lean'),' -- edited');
  await fs.rm(path.join(root,'C.glitnir.json'));
  await fs.rm(path.join(root,'Deleted.lean'));
  await save('New',[{name:'new'}]);
  await save('D',[{name:'proof',status:'admitted',fingerprint:'old'}]);
  await save('E',[{name:'proof',status:'admitted'},{name:'proof'}]);
  const scan = async () => compareProject(await fs.realpath(root),sha,()=>false);
  const report = await scan();
  assert.equal(report.limited,false);
  assert.deepEqual(report.rows.map(row=>row.file).sort(),['A.lean','B.lean','C.lean','D.lean','Deleted.lean','E.lean','New.lean']);
  assert.deepEqual(report.rows.flatMap(row=>row.regressions),['proof → admitted']);
  const filesWith = status=>report.rows.filter(row=>row.comparison===status).map(row=>row.file);
  assert.deepEqual(filesWith('recheck'),['B.lean','C.lean','D.lean','E.lean']);
  assert.deepEqual(filesWith('unavailable'),['Deleted.lean','New.lean']);
  await save('Same',[{name:'proof',example:true,status:'admitted'}]);
  assert.deepEqual((await scan()).rows.flatMap(row=>row.regressions),['proof → admitted']);
  const before = report.rows.find(row=>row.file==='A.lean');
  assert.equal(before.kind,'Results changed');
  await save('A',[{name:'proof',status:'assumptions'}]);
  const after = (await scan()).rows.find(row=>row.file==='A.lean');
  assert.notEqual(after.key,before.key);
  assert.deepEqual(after.regressions,['proof → assumptions']);
  await assert.rejects(compareProject(root,'--help',()=>false));
  await fs.symlink(path.join(root,'Same.lean'),path.join(root,'Linked.lean'));
  assert.ok(!(await scan()).rows.some(row=>row.file==='Linked.lean'));
});

test('empty commit subject stays HEAD and unavailable checks preserve the source diff',async t=>{
  const {root,save} = await project(t);
  const git = (...args) => require('node:child_process').execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.org','-c','commit.gpgsign=false',...args],{cwd:root,encoding:'utf8'}).trim();
  const {compareProject,baselines} = require('../../dist/project-changes');
  await save('Main',[{name:'original'}]);
  git('init','-q');
  git('add','--','Main.lean','Main.glitnir.json');
  git('commit','-qm','Initial');
  git('commit','--allow-empty','--allow-empty-message','-qm','');
  const head = git('rev-parse','HEAD');
  assert.equal((await baselines(root))[0].sha,head);
  await fs.appendFile(path.join(root,'Main.lean'),' -- new');
  await fs.rm(path.join(root,'Main.glitnir.json'));
  await fs.symlink(path.join(root,'Main.lean'),path.join(root,'Main.glitnir.json'));
  const result = await compareProject(await fs.realpath(root),head,()=>false);
  assert.equal(result.limited,true);
  assert.equal(result.rows[0].kind,'Source changed');
  assert.match(result.rows[0].after,/new/);
  assert.equal(result.rows[0].key,'');
});

test('native review uses inert diff snapshots and only saves progress after explicit action',async t=>{
  const {root,save} = await project(t);
  const git = (...args) => require('node:child_process').execFileSync('git',args,{cwd:root});
  await save('Main',[{name:'proof'},{name:'other'}]);
  git('init','-q');
  git('add','--','Main.lean','Main.glitnir.json');
  git('-c','user.name=Test','-c','user.email=test@example.org','-c','commit.gpgsign=false','commit','-qm','Initial');
  await fs.appendFile(path.join(root,'Main.lean'),' -- edit');
  const keys = [],tasks = [],commands = new Map(),bars = [];
  let active,close,changed,reviewError;
  const disposable = {dispose(){}};
  const opened = Promise.withResolvers();
  let provider,step=0,confirm=false;
  const fake = {
    Uri:{from:input=>input},ProgressLocation:{Notification:1},
    window:{
      withProgress:(_,fn)=>fn({},{}),
      tabGroups:{all:[],onDidChangeTabs:fn=>{close=fn;return disposable;}},
      showErrorMessage:message=>{reviewError=message;opened.reject(new Error(message));},
      get activeTextEditor(){return active;},
      onDidChangeActiveTextEditor:fn=>{changed=fn;return disposable;},
      createStatusBarItem:()=>{
        const bar={show(){this.visible=true;},hide(){this.visible=false;},dispose(){this.hide();}};
        bars.push(bar);
        return bar;
      },
      showQuickPick:async (items,options)=>{
        step++;
        if (step===2) {
          assert.match(options.title,/1 file needs recheck/);
          assert.doesNotMatch(options.title,/0 saved regressions/);
        }
        if (step===4) {
          assert.match(items[0].description,/Reviewed/);
          assert.ok(bars.some(bar=>bar.visible && bar.text==='Mark unreviewed'));
          return;
        }
        if (step===5) {
          assert.doesNotMatch(items[0].description,/Reviewed/);
          assert.match(options.title,/2 saved regressions/);
          assert.match(items[0].description,/2 regressions/);
          assert.match(items[0].detail,/proof → admitted.*other → assumptions/);
          return;
        }
        return items[0];
      },
      showInformationMessage:()=>assert.fail('diff must not wait on a notification'),
      showWarningMessage:async (text,options,label)=>{assert.equal(options.modal,true);return confirm?label:undefined;},
    },
    StatusBarAlignment:{Left:1},
    env:{},TabInputTextDiff:class {constructor(modified){this.modified=modified;}},
    workspace:{isTrusted:true,getWorkspaceFolder:()=>({uri:{scheme:'file',fsPath:root}}),
      registerTextDocumentContentProvider:(_,value)=>{provider=value;return {dispose(){provider=null;}};}},
    commands:{registerCommand:(id,fn)=>{commands.set(id,fn);return {dispose(){commands.delete(id);}};},
      executeCommand:async (command,left,right)=>{
      active={document:{uri:right}};
      setImmediate(opened.resolve);
      assert.equal(command,'vscode.diff');
      assert.match(left.scheme,/^glitnir-changes-/);
      assert.equal(provider.provideTextDocumentContent(left)+' -- edit',provider.provideTextDocumentContent(right));
    }},
    TaskScope:{Workspace:1},ProcessExecution:class {constructor(...args){this.args=args;}},
    Task:class {constructor(id,scope,label,source,execution){this.execution=execution;}},
    tasks:{executeTask:async task=>tasks.push(task.execution.args)},
  };
  const Module = require('node:module');
  const original = Module._load;
  const key = require.resolve('../../dist/project-review');
  const search = require.resolve('../../dist/project-search');
  for (const id of [key,search]) {
    const cached = require.cache[id];
    delete require.cache[id];
    t.after(()=>{delete require.cache[id];if(cached) require.cache[id]=cached;});
  }
  Module._load = function(name,...args) {return name==='vscode' ? fake : original.call(this,name,...args);};
  let api,session;
  const state={get:()=>keys,update:(_,values)=>keys.splice(0,keys.length,...values)};
  const uri={scheme:'file',fsPath:path.join(root,'Main.lean')};
  try {
    api=require(key);
    session=require(search).projectHealthSession(uri,()=>true,()=>{},state);
  } finally {Module._load=original;}
  await session({action:'changes'});
  await opened.promise;
  assert.equal((await session({action:'scan'})).rows.length,1);
  assert.equal(step,3);
  assert.equal(keys.length,0);
  const editor=active;
  active=undefined;
  changed();
  assert.ok(bars.every(bar=>!bar.visible));
  active=editor;
  changed();
  const click = label=>commands.get(bars.find(bar=>bar.visible && bar.text.includes(label)).command)();
  await click('Mark reviewed');
  assert.equal(step,4);
  await save('Main',[{name:'proof',status:'admitted'},{name:'other',status:'assumptions'}]);
  await click('Back to changes');
  assert.equal(step,5);
  assert.equal(reviewError,undefined);
  close({closed:[{input:new fake.TabInputTextDiff(editor.document.uri)}]});
  assert.equal(commands.size,0);
  assert.equal(provider,null);
  assert.match(keys[0],/^[0-9a-f]{64}$/);
  await api.buildProject(root,async()=>true);
  confirm=true;
  await api.buildProject(root,async()=>false);
  assert.equal(tasks.length,0);
  await api.buildProject(root,async()=>true);
  assert.deepEqual(tasks,[['lake',['build'],{cwd:root}]]);
});

test('health distinguishes intact prefixes above a prose edit from stale results without marking them checked',async t=>{
  const {root,save} = await project(t);
  await save('Main',[{name:'first'},{name:'later'}]);
  const source = path.join(root,'Main.lean');
  const record = path.join(root,'Main.glitnir.json');
  const data = JSON.parse(await fs.readFile(record,'utf8'));
  const lines = (await fs.readFile(source,'utf8')).split('\n');
  data.claims.forEach((claim,i)=>{
    claim.end_line=i+1;
    claim.prefix_sha256=createHash('sha256').update(lines.slice(0,i+1).join('\n')).digest('hex');
  });
  await fs.writeFile(record,JSON.stringify(data));
  await fs.writeFile(source,[lines[0],'-- prose',lines[1]].join('\r\n'));
  const health = async()=>require('../../dist/project-claims').healthRows(await indexProject(root,undefined,true))[0];
  assert.deepEqual(await health(),{file:'Main.lean',state:'stale',checked:0,review:0,stale:1,unverified:1});
  data.claims[0].fingerprint='old';
  await fs.writeFile(record,JSON.stringify(data));
  assert.equal((await health()).stale,2);
});

test('health stops matching prefixes at EOF even when a later record repeats the missing line',async t=>{
  const {root,save} = await project(t);
  await save('Short',[{name:'first'},{name:'later'}]);
  const record=path.join(root,'Short.glitnir.json');
  const data=JSON.parse(await fs.readFile(record,'utf8'));
  for (const claim of data.claims) {
    claim.end_line=2;
    claim.prefix_sha256=createHash('sha256').update('short').digest('hex');
  }
  await fs.writeFile(record,JSON.stringify(data));
  await fs.writeFile(path.join(root,'Short.lean'),'short');
  const index=await indexProject(root,undefined,true);
  assert.equal(require('../../dist/project-claims').healthRows(index)[0].stale,2);
});

test('Impact skips single-file confirmation and lists multi-file plans in dependency order', () => {
  const {recheckConfirmation} = require('../../dist/project-recheck');
  const files = ['Z.lean','A.lean','End.lean'].map(file=>({file}));
  assert.equal(recheckConfirmation({files:files.slice(0,1),partial:true}),undefined);
  const batch = recheckConfirmation({files,partial:false});
  assert.equal(batch.title,'Recheck 3 notebooks?');
  assert.match(batch.detail,/1\. Z\.lean\n2\. A\.lean\n3\. End\.lean/);
  assert.doesNotMatch(batch.detail,/incomplete/);
  assert.match(recheckConfirmation({files,partial:true}).detail,/incomplete/);
  const long = {files:Array(4).fill(files).flat()};
  assert.equal(recheckConfirmation(long).more,true);
  assert.match(recheckConfirmation(long,1).detail,/11\. A\.lean\n12\. End\.lean/);
  assert.equal(recheckConfirmation(long,1).more,false);
});
