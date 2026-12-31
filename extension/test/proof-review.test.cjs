const assert = require('node:assert/strict');
const {test} = require('node:test');
const {createHash}=require('node:crypto');
const {proofEdit,compareProof}=require('../../dist/proof-review');
const text='import Std\ntheorem sq (n : Nat) : n = n := by\n  sorry\n';
const digest=s=>createHash('sha256').update(s).digest('hex');
const pin=claim=>({name:claim.name,canonical_type_sha256:digest(claim.canonical),statement_environment_sha256:digest('inputs')});
function run(proofPreview='by\n  intro n\n  rfl'){
  return {theorem:'sq',proposition:'∀ n : Nat, n = n',attempts:[{checkId:'a',status:'checked',proofPreview}]};
}
test('stage only a checked proof for this admission, preserving its binder and suffix',()=>{
  const edit=proofEdit(run(),'a',Buffer.from(text),digest(text));
  assert.equal(edit.after,text.replace('sorry','rfl'));
  for(const proof of ['by\n  intro m\n  rfl','by\n  intro n\n  sorry','by\n  intro n\n  rfl\n  #eval 4','by\n  intro n\n  rfl\n  axiom bad : False']){
    assert.throws(()=>proofEdit(run(proof),'a',Buffer.from(text),digest(text)));
  }
});

test('compare every canonical statement and every pin, including indirect and unrelated claims',()=>{
  const edit=proofEdit(run(),'a',Buffer.from(text),digest(text));
  const names=['sq','direct','indirect',...Array.from({length:260},(_,i)=>'other'+i)];
  const claims=names.map((name,i)=>({name,status:i<3?'admitted':'checked',canonical:digest(name),
    typeHash:digest('printed '+name),start:2,end:3,uses:i===1||i===2?[names[i-1]]:[]}));
  const before={sha:digest(text),environment:digest('inputs'),claims};
  const proposed={sha:digest(edit.after),environment:digest('inputs'),claims:claims.map(c=>({...c,status:'checked'}))};
  const pins=[claims[2],claims.at(-1)].map(pin);
  assert.ok(compareProof(edit,before,proposed,[claims[2]]).issues.length);
  for (const key of ['canonical_type_sha256','statement_environment_sha256']) {
    assert.ok(compareProof(edit,before,proposed,[{...pins[0],[key]:digest('other')}]).issues.length);
  }
  proposed.claims.at(-1).typeHash=digest('display only');
  const result=compareProof(edit,before,proposed,pins);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.count,263);
  assert.deepEqual(result.rows.map(row=>row.depth),[0,1,2,undefined]);
  for(const change of [
    x=>x.environment='other',x=>x.sha='stale',x=>x.claims.pop(),x=>x.claims[0].end++,
    x=>x.claims[2].status='admitted',x=>x.claims[1].status='assumptions',
    x=>x.claims[42].canonical=digest('different'),
    x=>x.claims[20].name='other1',
  ]){
    const altered=structuredClone(proposed);
    change(altered);
    assert.ok(compareProof(edit,before,altered,pins).issues.length);
  }
  assert.ok(compareProof(edit,before,proposed,[{name:'missing'}]).issues.length);
  assert.throws(()=>proofEdit(run(),'a',Buffer.from('import Std\naxiom sq (n : Nat) : n = n\n'),digest('import Std\naxiom sq (n : Nat) : n = n\n')));
});

test('a saved snapshot must reproduce every checked theorem, including its proposition key',async()=>{
  const {checkSaved}=require('../../dist/project-recheck');
  const actual={type:'Nat',start_line:2,end_line:3,uses:[],name:'sq',status:'checked',proposition_sha256:'key'};
  const result={status:'checked_snapshot',environment_sha256:'snapshot',source_sha256:'source',theorems:[actual]};
  const server={request:async (url,method)=>method==='POST'?{status:202}:{status:200,json:{
    sha256:'source',preview:{project:{kind:'lake'},mode:'project',check:result}}}};
  const check=()=>checkSaved(server,'source',()=>{},{snapshot:'snapshot',claims:[{name:'sq',status:'checked',key:'key',typeHash:digest('Nat'),start:2,end:3,uses:[]}]});
  await check();
  actual.status='admitted';
  await assert.rejects(check,/snapshot/);
  actual.status='checked';
  actual.proposition_sha256='changed';
  await assert.rejects(check,/snapshot/);
});

test('only an unchanged, confirmed host proposal can replace the admission, retry or undo',async t=>{
  const {ProofAcceptance}=require('../../dist/accept-decision');
  const saved=require('../../dist/project-claims'),proofs=require('../../dist/proof-review');
  const after=text.replace('sorry','rfl');
  let disk=text,editor=text,approved=true,fail=true,edits=0,pins=[],changed=false;
  const document={version:1,getText:()=>editor,lineAt:i=>({text:editor.split('\n')[i]}),
    async save(){disk=editor;document.isDirty=false;return true;}};
  const api={
    Range:class {constructor(...at){this.at=at;}},
    WorkspaceEdit:class {replace(uri,range,value){this.range=range;this.value=value;}},
    window:{showWarningMessage:async (title,options,choice)=>approved?choice:undefined},
    workspace:{isTrusted:true,openTextDocument:async()=>document,async applyEdit(edit){
      assert.deepEqual(edit.range.at,[2,0,2,editor.split('\n')[2].length]);
      edits++;
      editor=editor.replace(/^  (sorry|rfl)$/m,edit.value);
      document.version++;
      document.isDirty=true;
      return true;
    }},
  };
  t.mock.method(saved,'readSaved',async()=>Buffer.from(disk));
  const claim=status=>({name:'sq',typeHash:digest('Nat'),canonical:'canonical',key:'key',uses:[],start:2,end:3,status});
  const phases=[];
  const observations=t.mock.method(proofs,'observe',async (python,file,env,signal,source,line)=>{
    const staged=line?after:source;
    return {sha:digest(staged),environment:changed?'changed':'same',snapshot:'snapshot',
      claims:[claim(staged===after?'checked':'admitted')]};
  });
  t.mock.method(proofs,'identity',async (python,file,env,signal,source,line)=>({
    sha:digest(line?after:source),snapshot:changed?'different':'snapshot',environment:'same',
  }));
  const backend={request:async (url,method)=>method==='POST'?{status:fail?409:202}:{status:200,json:{
    sha256:digest(disk),preview:{project:{kind:'lake'},mode:'project',check:{
      status:'checked_snapshot',environment_sha256:'snapshot',source_sha256:digest(disk),
      theorems:[{...claim(disk===after?'checked':'admitted'),type:'Nat',start_line:2,end_line:3,proposition_sha256:disk===after?digest('snapshot\0canonical'):'key'}]}}}}};
  const context={api,progress:phase=>phases.push(phase),uri:{fsPath:'Test.lean'},backend,pins:()=>pins,guard(){},guardPreview(){}};
  const session=new ProofAcceptance();
  const send=(kind,token)=>session.handle({kind,token,checkId:'a',sha:digest(text),replacement:'  sorry'},
    run(),context,'python',{},new AbortController().signal);
  await send('review');
  await send('review');
  assert.equal(observations.mock.callCount(),3);
  changed=true;
  await send('review');
  assert.equal(observations.mock.callCount(),5);
  changed=false;
  const {token}=await send('review');
  assert.ok(token);
  await assert.rejects(send('retry',token));
  await assert.rejects(send('apply','forged'));
  approved=false;
  assert.equal(await send('apply',token),null);
  approved=true;
  pins=[{name:'another'}];
  await assert.rejects(send('apply',token));
  pins=[];
  changed=true;
  await assert.rejects(send('apply',token));
  changed=false;
  document.version++;
  await assert.rejects(send('apply',token));
  assert.equal(edits,0);
  const current=(await send('review')).token;
  assert.equal((await send('apply',current)).verified,false);
  assert.equal(disk,after);
  fail=false;
  assert.equal((await send('retry',current)).verified,true);
  assert.equal(edits,1);
  assert.equal((await send('undo',current)).verified,true);
  assert.equal(disk,text);
  assert.equal(observations.mock.callCount(),9); // Changed project and document invalidate the baseline
  assert.ok(phases.some(phase=>phase.includes('saved notebook')));
  assert.ok(phases.some(phase=>phase.includes('proposed proof')));
  assert.ok(phases.some(phase=>phase.includes('project inputs')));
  await assert.rejects(send('apply',current));
});

test('saved comparison binds the same canonical expression to the new Lake snapshot only',()=>{
  const {expectedSaved}=require('../../dist/proof-review');
  const canonical='∀ n : Nat, n = n';
  const reviewed={sha:'proposal',environment:'env',snapshot:'before',claims:[
    {canonical,key:digest('before\0'+canonical)}]};
  const saved={sha:'proposal',environment:'env',snapshot:'after'};
  const expected=expectedSaved(reviewed,saved);
  assert.equal(expected.claims[0].key,digest('after\0'+canonical));
  assert.equal(reviewed.claims[0].key,digest('before\0'+canonical));
  assert.throws(()=>expectedSaved(reviewed,{...saved,environment:'changed'}));
  assert.throws(()=>expectedSaved(reviewed,{...saved,sha:'changed'}));
});

test('multiline Nat goals preserve declaration, binders and proof offsets',()=>{
  const {odinGoal}=require('../../dist/odin');
  const source='import Std\ntheorem sq\n    (left right : Nat)\n    (k : Nat) :\n    left + right + k =\n      left + right + k := by\n  sorry\n';
  const goal=odinGoal(Buffer.from(source),{name:'sq',line:2,sha:digest(source)});
  assert.deepEqual(goal,{theorem:'sq',proposition:'∀ left right k : Nat, left + right + k = left + right + k'});
  const attempt={...run('by\n  intro left right\n  intro k\n  rfl'),...goal};
  const edit=proofEdit(attempt,'a',Buffer.from(source),digest(source));
  assert.equal(edit.line,7);
  assert.equal(edit.start,2);
  assert.equal(edit.after,source.replace('sorry','rfl'));
  for(const bad of ['left k right','left right','left k','left right k other']){
    assert.throws(()=>proofEdit({...attempt,...run('by\n  intro '+bad+'\n  rfl'),...goal},'a',Buffer.from(source),digest(source)));
  }
  for(const altered of [source.replace('(k','(left'),source.replace('left +','other +'),
    source.replace('=','= -- hidden'),source.replace('Nat','Int'),source.replace('left right','left /- note -/ right')]){
    assert.throws(()=>odinGoal(Buffer.from(altered),{name:'sq',line:2,sha:digest(altered)}));
  }
});

test('project proofs bind the helper context, source and insertion point',()=>{
  const {localCandidate}=require('../../dist/odin-local');
  const source='def twice (n : Nat) := n + n\ntheorem helper (n : Nat) : twice n = n+n := by rfl\ntheorem sq (a b : Nat) :\n    twice a + b = a + a + b := by\n  sorry\n';
  const input={...run('by\n  intro a b\n  rw [helper]'),proposition:'∀ a b : Nat, twice a + b = a + a + b',
    project:{name:'demo'},sourceSha:digest(source),insertAfter:2};
  const trial=changes=>localCandidate({...input,...changes},'a',Buffer.from(source),digest(source));
  assert.equal(trial({}).insert_after_line,2);
  assert.equal(proofEdit(input,'a',Buffer.from(source),digest(source)).after,source.replace('sorry','rw [helper]'));
  for(const bad of [{project:undefined},{insertAfter:1},{sourceSha:'stale'},{proposition:'True'}]) assert.throws(()=>trial(bad));
});

test('a later assignment cannot disguise a nested admission as the entire proof',()=>{
  for(const suffix of ['by have h : True := by','by -- := by']){
    const nested=text.replace(':= by',':= '+suffix);
    assert.throws(()=>proofEdit(run(),'a',Buffer.from(nested),digest(nested)),/sorry/);
  }
});

test('unsupported Odin proofs explain the specific problem and a next step',()=>{
  const edit = proof=>proofEdit(run(proof),'a',Buffer.from(text),digest(text));
  assert.throws(()=>edit('by\n  intro x\n  rfl'),/intro n.*manually/);
  assert.throws(()=>edit('by\n  intro n\n  sorry'),/admission.*complete proof/);
  assert.throws(()=>edit('by\n  intro n\n  calc'),/tactic.*Try proof locally/);
});

test('stalled checker escalates cancellation and waits for exit despite stdin error',async t=>{
  const child=new (require('node:events').EventEmitter)(),kills=[];
  child.stdin=new (require('node:stream').PassThrough)();
  child.kill=signal=>kills.push(signal);
  let done;
  t.mock.method(require('node:child_process'),'execFile',(_cmd,_args,_opts,cb)=>{done=cb;return child;});
  let escalate;
  t.mock.method(global,'setTimeout',(fn,ms)=>{if(ms===5000) escalate=fn;return {};});
  const controller=new AbortController();
  const result=require('../../dist/proof-review').observe('python','file',{},controller.signal,text);
  controller.abort();
  child.stdin.emit('error',new Error('broken pipe'));
  assert.deepEqual(kills,['SIGTERM']);
  escalate();
  assert.deepEqual(kills,['SIGTERM','SIGKILL']);
  done(Error('exit'));
  await assert.rejects(result,/Local check stopped/);
});

test('incremental acceptance permits only unchanged unrelated admissions',()=>{
  const edit=proofEdit(run(),'a',Buffer.from(text),digest(text));
  const ax=[{name:'sorryAx',module:'Init.Prelude'}];
  const claims=['sq','dependent','unrelated','done'].map((name,i)=>({name,status:i===3?'checked':'admitted',
    canonical:name,typeHash:digest(name),uses:i===1?['sq']:[],start:2,end:3,dependencies:['sorryAx','Imported.foo'],axioms:i===3?[]:ax}));
  const before={sha:digest(text),environment:digest('inputs'),claims};
  const after={sha:digest(edit.after),environment:digest('inputs'),claims:claims.map((c,i)=>i<2?{...c,status:'checked',axioms:[]}:c)};
  const compare=(x,pins=[pin(claims[1])])=>compareProof(edit,before,x,pins);
  const ok=compare(after);
  assert.deepEqual(ok.issues,[]);
  assert.equal(ok.checked,3);
  assert.equal(ok.improved,2);
  assert.deepEqual(ok.remaining,['unrelated']);
  assert.ok(compare(after,[pin(claims[2])]).issues.length);
  for(const mutate of [
    c=>c[0].status='admitted',c=>c[3].status='admitted',c=>c[2].uses=['sq'],
    c=>c[2].axioms.push({name:'newAxiom'}),c=>delete c[2].axioms,c=>c[2].status='assumptions',
    c=>c[2].dependencies=['sorryAx','Imported.bar'],c=>delete c[2].dependencies,
    c=>c[2].canonical='changed',c=>c[0].uses=['unrelated'],c=>c[2].typeHash='different']){
    const copy=structuredClone(after);mutate(copy.claims);assert.ok(compare(copy).issues.length);
  }
});
