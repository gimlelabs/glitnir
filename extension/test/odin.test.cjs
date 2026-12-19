const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const {test} = require('node:test');
const {odinTarget, readOdin} = require('../../dist/odin');
const sha = value => createHash('sha256').update(value).digest('hex');

function fixture() {
  const id = randomUUID(), checkId = randomUUID();
  const project = {name:'demo', path:'Notebook.lean', manifest_sha256:sha('{}')};
  const source = 'theorem foo : True := by sorry';
  const block = 'set_option autoImplicit false\ndef gimleOdinTarget_' + id.replaceAll('-','') + ' : Prop := (True)\ntheorem foo : gimleOdinTarget_' + id.replaceAll('-','') + ' := by\n  trivial';
  const spec = {mode:'candidate', candidate:{block, theorem:'foo', insert_after_line:1}, project};
  const receipt = {checker:'glitnir.headless/v1', verdict:'checked', theorem:'foo', axioms:[],
    toolchain:'leanprover/lean4:v4.36.0', source_sha256:sha(source), check_sha256:sha(JSON.stringify(spec)),
    environment_sha256:sha('env'), proposition_sha256:sha('p')};
  const check = {id:checkId, state:'completed', source, receipt, check:spec};
  const run = {id, theorem:'foo', proposition:'True', project, insert_after_line:1, state:'completed',
    proof_status:'verified', attempts:[{agent:'A',check_id:checkId,check_status:'checked'},{agent:'B',failure:'timed_out'}]};
  const target = odinTarget(id);
  const routes = {'/v1/me':{id:'owner',login:'reader'}, ['/v1/odin/runs/'+id]:run, ['/v1/glitnir/checks/'+checkId]:check};
  const requests = [];
  const fetcher = async (url, opts) => {
    requests.push([url,opts]);
    return Response.json(routes[new URL(url).pathname]);
  };
  return {run, check, requests, read:()=>readOdin(target,'secret',new AbortController().signal,fetcher)};
}

test('Odin targets are explicit and cannot redirect credentials to a workspace URL', () => {
  const id = randomUUID();
  assert.equal(odinTarget(id).origin,'https://api.gimlelabs.com');
  assert.throws(()=>odinTarget('http://127.0.0.1:8000/v1/odin/runs/'+id));
  assert.equal(odinTarget('http://127.0.0.1:8000/v1/odin/runs/'+id,true).origin,'http://127.0.0.1:8000');
  for (const prefix of ['https://other.invalid/', 'http://127.0.0.1:80@other.invalid/v1/odin/runs/', '../']) {
    assert.throws(()=>odinTarget(prefix+id));
  }
});

test('read only the account, selected run and its linked checks without uploading source', async () => {
  const {read,requests,check} = fixture();
  const view = await read();
  assert.deepEqual(view.attempts.map(x=>x.status),['checked','timed_out']);
  assert.equal(view.sourceSha,check.receipt.source_sha256);
  assert.equal(requests.length,3);
  assert.ok(requests.every(([url,o])=>url.startsWith('https://api.gimlelabs.com/v1/') && o.method==='GET' && o.redirect==='error' && !o.body));
  assert.ok(!JSON.stringify(view).includes(check.source));
});

test('never trust aggregate proof status or a mismatched receipt', async () => {
  for (const change of [
    f=>f.check.source+='x', f=>f.check.id=randomUUID(), f=>f.check.check.candidate.block+='x',
    f=>f.run.project={...f.run.project,path:'Else.lean'}, f=>f.check.receipt.axioms=['sorryAx'],
    f=>f.run.proposition='False', f=>f.check.receipt.theorem='other', f=>f.run.attempts[0].check_id='../other'
  ]) {
    const f=fixture(); change(f);
    await assert.rejects(f.read());
  }
});

test('pending attempts remain visible alongside a completed attempt', async () => {
  const f=fixture();
  f.run.attempts[1]={agent:'B',check_id:randomUUID(),check_status:'queued'};
  const view=await f.read();
  assert.equal(view.attempts[1].status,'queued');
});

test('interruption is terminal for both the run and individual checks', async () => {
  const f=fixture();
  f.run.attempts[1]={agent:'B',check_id:randomUUID(),check_status:'interrupted'};
  assert.deepEqual((await f.read()).attempts.map(a=>a.status),['checked','interrupted']);
  f.run.state='cancelled';
  f.run.attempts=[{agent:'B'}];
  assert.equal((await f.read()).attempts[0].status,'cancelled');
});

test('a different theorem cannot reuse the generated target declaration', async () => {
  const f=fixture(), spec=f.check.check;
  spec.candidate.block=spec.candidate.block.split('\ntheorem')[0]+'\ntheorem foo : False := by sorry';
  f.check.receipt.check_sha256=sha(JSON.stringify(spec));
  await assert.rejects(f.read());
});

test('pasting a Workspace Prover link selects only the fixed production API', () => {
  const id=randomUUID();
  assert.deepEqual(odinTarget('https://app.gimlelabs.com/account/odin/'+id),odinTarget(id));
  assert.throws(()=>odinTarget('https://app.gimlelabs.com/account/odin/research/'+id));
});

test('project match requires the same saved bytes, relative path and manifest', async t => {
  const fs=require('node:fs/promises'), path=require('node:path');
  const {notebookMatch}=require('../../dist/odin');
  const dir=await fs.realpath(await fs.mkdtemp(path.join(require('node:os').tmpdir(),'odin-')));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'Notebook.lean'), manifest=path.join(dir,'lake-manifest.json');
  const f=fixture(), run=await f.read();
  await fs.writeFile(path.join(dir,'lakefile.toml'),'name = "demo"');
  await fs.writeFile(file,f.check.source);
  await fs.writeFile(manifest,'{}');
  assert.equal(await notebookMatch(run,dir,file),true);
  await fs.appendFile(file,' ');
  assert.equal(await notebookMatch(run,dir,file),false);
  await fs.writeFile(file,f.check.source);
  await fs.appendFile(manifest,' ');
  assert.equal(await notebookMatch(run,dir,file),false);
  await fs.writeFile(manifest,'{}');
  run.project.path='../Notebook.lean';
  assert.equal(await notebookMatch(run,dir,file),false);
});

test('read errors never echo credentials, raw server output or oversized responses', async () => {
  for (const fetcher of [
    async()=>new Response('private response',{status:401}),
    async()=>new Response('private response',{status:404}),
    async()=>new Response('x'.repeat(530000)),
    async()=>{ throw new Error('private token'); },
  ]) {
    await assert.rejects(readOdin(odinTarget(randomUUID()),'private token',new AbortController().signal,fetcher),
      error=>!error.message.includes('private'));
  }
});

test('Odin displays the whole proof term while keeping the original verification block', async () => {
  for (const standalone of [true,false]) for (const legacy of [true,false]) {
    const f=fixture(), spec=f.check.check;
    const target='gimleOdinTarget_'+f.run.id.replaceAll('-','');
    if (standalone) {
      delete f.run.project;
      delete spec.project;
      f.check.source=spec.candidate.block.split('theorem foo')[0];
      f.check.receipt.source_sha256=sha(f.check.source);
      spec.candidate.block=spec.candidate.block.slice(f.check.source.length);
      spec.candidate.insert_after_line=2;
    }
    const proof='by\n  -- exact (\n\n  exact (by\n    trivial)';
    const unfold=legacy ? '' : '  unfold '+target+'\n';
    const block=spec.candidate.block.replace('  trivial',unfold+'  exact (\n    '+proof.replaceAll('\n','\n    ')+'\n  )');
    for (const candidate of [block,block+'\n#check foo',block.replace('    by','  by')]) {
      spec.candidate.block=candidate;
      f.check.receipt.check_sha256=sha(JSON.stringify(spec));
      const [attempt]=(await f.read()).attempts;
      assert.equal(attempt.block,candidate);
      assert.equal(attempt.proofPreview,candidate===block ? proof : undefined);
    }
  }
});

test('Ask Odin closes a simple Nat binder and refuses stale or ambiguous source', () => {
  const {odinGoal}=require('../../dist/odin');
  const source='-- private\ntheorem square (n : Nat) : n * n % 4 = 0 ∨ n * n % 4 = 1 := by\n  sorry';
  const goal=(text,hash=sha(text),line=2)=>odinGoal(Buffer.from(text),{name:'square',sha:hash,line});
  assert.deepEqual(goal(source),{theorem:'square',proposition:'∀ n : Nat, n * n % 4 = 0 ∨ n * n % 4 = 1'});
  assert.throws(()=>goal('/-!\ntheorem square : 1 = 2 := by sorry\n-/\ntheorem square\n : True := by trivial',undefined,4),/handoff/);
  assert.throws(()=>goal(source,sha('old')),/changed/);
  for(const text of [source.replace('n * n','nn'),source.replace('n * n','n2'),source.replace('n * n','oddSum n'),source.replace('Nat','Real'),
    source.replace('n * n','n\n* n'),source.replace('n * n','n -- hidden'),source.replace('n * n','2'.repeat(1501))]){
    assert.throws(()=>goal(text),/handoff/);
  }
  assert.equal(goal('lemma square : 1 + 1 = 2 := by decide',undefined,1).proposition,'1 + 1 = 2');
});

test('Ask Odin sends only the previewed standalone request to the fixed API', async () => {
  const {odinRequest,submitOdin}=require('../../dist/odin');
  const goal={theorem:'square',proposition:'2 * 2 = 4'};
  const id=randomUUID(), request=odinRequest(goal,{agents:'A, B',seconds:60,source:'private'},randomUUID());
  assert.deepEqual(Object.keys(request).sort(),['agents','attempt_timeout_seconds','proposition','request_id','theorem']);
  for(const agents of ['','A,A','a,b,c,d,e','A/B','A,']) assert.throws(()=>odinRequest(goal,{agents,seconds:60},id));
  for(const seconds of [0,301,6.1,'30']) assert.throws(()=>odinRequest(goal,{agents:'A',seconds},id));
  const result=await submitOdin(odinTarget(id).origin,'key',request,new AbortController().signal,async(url,options)=>{
    assert.equal(url,'https://api.gimlelabs.com/v1/odin/runs');
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),request);
    return Response.json({id},{status:202});
  });
  assert.equal(result,id);
});

test('Ask Odin requires confirmation on unchanged trusted source and reuses an uncertain POST', async t => {
  const Module=require('node:module'), fs=require('node:fs/promises'), path=require('node:path');
  const dir=await fs.realpath(await fs.mkdtemp(path.join(require('node:os').tmpdir(),'ask-')));
  const file=path.join(dir,'Notebook.lean'), source='theorem square : 2 * 2 = 4 := by decide';
  await fs.writeFile(file,source);
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  let confirm, dirty=false, cancel=false, stale=false;
  const roster={name:'Laptop',agents:['Codex','Local'],status:'connected'};
  let reads=0;
  const vscode={workspace:{isTrusted:true}, CancellationTokenSource:class {token={isCancellationRequested:false}; cancel(){} dispose(){}},
    window:{showQuickPick:async(items,opts)=>{
      if (!opts.canPickMany) return items[0]==="Sign in with Gimle"?items[1]:items[0];
      assert.deepEqual(items.map(item=>item.label),roster.agents);
      return cancel ? undefined : items;
    },showInputBox:async()=>'gimle_'+'a'.repeat(43),showWarningMessage:async(_,opts)=>{
      assert.match(opts.detail,/reader · https:\/\/api.gimlelabs.com/);
      return confirm();
    }}};
  const original=Module._load;
  Module._load=function(name,...args){ return name==='vscode' ? vscode : original.call(this,name,...args); };
  let OdinSession;
  try { ({OdinSession}=require('../../dist/odin-session')); } finally { Module._load=original; }
  const posts=[], id=randomUUID();
  t.mock.method(global,'fetch',async(url,options)=>{
    if (url.endsWith('/runners?projects=true')) return Response.json({runners:[roster]});
    if (url.endsWith('/runners')) {
      ++reads;
      return Response.json({runners:stale && reads>1 ? roster.agents.map(name=>({...roster,agents:[name]})) : [roster,{name:'Other',agents:['B'],status:'busy'}]});
    }
    if (url.endsWith('/me')) return Response.json({login:'reader',id:'user'});
    if (options.method==='POST') {
      posts.push(JSON.parse(options.body));
      if (posts.length===1) throw new Error('dropped');
      return Response.json({id},{status:202});
    }
    throw new Error('read failed');
  });
  const references=[];
  const session=new OdinSession(false,undefined,{remember:async ref=>references.push(ref)});
  const ask=()=>session.handle({kind:'ask',sha:sha(source),line:1,name:'square',agents:'A',seconds:60},dir,file,()=>dirty);
  cancel=true;
  assert.equal(await ask(),null);
  cancel=false;
  stale=true;
  reads=0;
  confirm=()=>'Start run';
  await assert.rejects(ask(),/available/);
  stale=false;
  confirm=()=>undefined;
  assert.equal(await ask(),null);
  confirm=()=>{dirty=true;return 'Start run';};
  await assert.rejects(ask(),/Save/);
  dirty=false;
  confirm=()=>{vscode.workspace.isTrusted=false;return 'Start run';};
  assert.equal(await ask(),null);
  vscode.workspace.isTrusted=true;
  confirm=async()=>{await fs.writeFile(file,source+' ');return 'Start run';};
  await assert.rejects(ask(),/changed/);
  await fs.writeFile(file,source);
  assert.equal(posts.length,0);
  confirm=()=>'Start run';
  await assert.rejects(ask(),/unconfirmed/);
  await assert.rejects(ask(),new RegExp(id));
  assert.deepEqual(references.map(ref=>ref.id),[id]);
  assert.deepEqual(posts[0],posts[1]);
  assert.deepEqual(posts[0].agents,roster.agents);
  const lakeText='def oddSum (n : Nat) := n\ntheorem square (n : Nat) : oddSum n = n := by\n  sorry';
  const manifest=path.join(dir,'lake-manifest.json');
  await fs.writeFile(manifest,'{}');
  await fs.writeFile(path.join(dir,'lakefile.toml'),'name = "demo"');
  await fs.writeFile(file,lakeText);
  const target={name:'square',line:2,sha:sha(lakeText)};
  const call=(kind,lakeToken)=>session.handle({...target,kind,lakeToken,seconds:60},dir,file,()=>false);
  const lake=await call('preview');
  const start=()=>call('ask',lake.lake.token);
  roster.projects={demo:sha('{}')};
  confirm=async()=>{await fs.writeFile(manifest,'{ }');return 'Share file and start run';};
  await assert.rejects(start(),/changed/);
  await fs.writeFile(manifest,'{}');
  confirm=()=>{roster.projects={};return 'Share file and start run';};
  await assert.rejects(start(),/available/);
  assert.equal(posts.length,2);
  await fs.writeFile(file,source);
  confirm=()=>{session.dispose(); return 'Start run';};
  assert.equal(await ask(),null);
  assert.equal(posts.length,2);
});

test('Odin discovery uses account credentials, keeps rosters separate and rejects malformed offers', async () => {
  const {odinRunners}=require('../../dist/odin');
  const origin='https://api.gimlelabs.com';
  const read=runners=>odinRunners(origin,'secret',new AbortController().signal,async(url,options)=>{
    assert.equal(url,origin+'/v1/odin/runners');
    assert.equal(options.headers.Authorization,'Bearer secret');
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    return Response.json({runners});
  });
  const a={name:'Laptop',agents:['A','B'],status:'connected'};
  const b={name:'Desktop',agents:['C'],status:'busy'};
  assert.deepEqual(await read([b,a]),[a,b]);
  assert.deepEqual(await read([]),[]);
  await assert.rejects(odinRunners(origin,'secret',new AbortController().signal,
    async()=>new Response(null,{status:404})),/Runner discovery is unavailable/);
  for(const entry of [{agents:[]},{agents:['A','A']},{agents:['A/B']},{status:'offline'},{name:'A\nB'}]){
    await assert.rejects(read([{...a,...entry}]));
  }
});

test('local Odin trials require one matching saved goal and a checked host attempt', () => {
  const {localCandidate} = require('../../dist/odin-local');
  const saved = Buffer.from('import Std\ntheorem sq (n : Nat) : n = n := by sorry');
  const run = {theorem:'sq', proposition:'∀ n : Nat, n = n',attempts:[
    {checkId:'a', status:'checked',proofPreview:'by intro n; rfl'}]};
  const build = (file=saved, id='a') => localCandidate(run,id,file,sha(file));
  assert.deepEqual(build(),{theorem:'sq',insert_after_line:1,block:'theorem sq : ∀ n : Nat, n = n := by intro n; rfl'});
  assert.deepEqual(localCandidate(run,'a',Buffer.from(String(saved).replace('\n','\r\n')),sha(saved)),build());
  assert.throws(()=>build(saved,'b'));
  assert.throws(()=>build(Buffer.from(saved+'\n'+saved)));
  assert.throws(()=>build(Buffer.from(String(saved).replace('n = n','n = 0'))));
  assert.throws(()=>localCandidate(run,'a',saved,sha('stale')));
  run.attempts[0].status='rejected';
  assert.throws(()=>build());
});

test('verification pool distinguishes busy, offline and missing telemetry',async()=>{
  const {verificationPool} = require('../../dist/odin');
  const pool = workers=>verificationPool('https://example.org','key',new AbortController().signal,
    async url=>{assert.ok(url.endsWith('/v1/glitnir/workers'));return Response.json(workers);});
  assert.equal(await pool([]),'offline');
  assert.equal(await pool([{headless:true,status:'Busy'}]),'busy');
  assert.equal(await pool([{headless:true,status:'Ready'}]),'ready');
  assert.equal(await pool({}),'unknown');
  assert.equal(await pool([{}]),'unknown');
});

test('Lake request binds the saved source and manifest and discovers exact runner projects',async t=>{
  const {lakeGoal,odinRunners}=require('../../dist/odin');
  const fs=require('node:fs/promises'),path=require('node:path');
  const dir=await fs.realpath(await fs.mkdtemp(path.join(require('node:os').tmpdir(),'odin-lake-')));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'OddSums.lean');
  const text='def oddSum (n : Nat) := n\ntheorem sq (n : Nat) : oddSum n = n := by\n  sorry\n-- '+'a'.repeat(62000);
  await fs.writeFile(path.join(dir,'lakefile.toml'),'name = "notebook"');
  await fs.writeFile(path.join(dir,'lake-manifest.json'),'{}');
  await fs.writeFile(file,text);
  const select={name:'sq',line:2,sha:sha(text)};
  const goal=await lakeGoal(dir,file,select);
  assert.equal(goal.proposition,'∀ n : Nat, oddSum n = n');
  assert.equal(goal.source,text);
  assert.equal(goal.path,'OddSums.lean');
  assert.equal(goal.insert_after_line,1);
  assert.equal(goal.manifest_sha256,sha('{}'));
  const signal=new AbortController().signal;
  const list=await odinRunners('https://api.gimlelabs.com','key',signal,async url=>{
    assert.match(url,/projects=true/);
    return Response.json({runners:[{name:'Mac',status:'connected',agents:['A'],projects:{math:sha('{}'),other:sha('old')}}]});
  },goal.manifest_sha256);
  assert.deepEqual(list.map(r=>r.projectName),['math']);
  await fs.writeFile(file,text+'x'.repeat(3000));
  await assert.rejects(lakeGoal(dir,file,select),/64,000/);
});

test('central Odin summaries are bounded, read only and distinguish unsupported servers from an empty account',async()=>{
  const {production,recentOdinRuns}=require('../../dist/odin');
  const list=(runs,status=200)=>recentOdinRuns(production,'client',new AbortController().signal,async(url,options)=>{
    assert.equal(url,production+'/v1/odin/runs');
    assert.equal(options.method,'GET');
    assert.equal(options.body,undefined);
    assert.equal(options.redirect,'error');
    return Response.json({runs},{status});
  });
  const row={id:randomUUID(),theorem:'foo',submitted_at:null,proof_status:'verified'};
  assert.deepEqual(await list([]),[]);
  assert.equal(await list([],405),undefined);
  await assert.rejects(list([],401));
  for (const data of [[row,row],Array(11).fill(row),[{...row,id:'invalid'}],[{...row,proof_status:'approved'}],
    [{...row,submitted_at:-1}],[{...row,theorem:'<img>'}]]) await assert.rejects(list(data));
});
