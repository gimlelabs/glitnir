const assert = require('node:assert/strict');
const {test} = require('node:test');
const {createHash}=require('node:crypto');
const {proofEdit,compareProof}=require('../../dist/proof-review');
const text='import Std\ntheorem sq (n : Nat) : n = n := by\n  sorry\n';
const digest=s=>createHash('sha256').update(s).digest('hex');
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
  const before={sha:digest(text),environment:'inputs',claims};
  const proposed={sha:digest(edit.after),environment:'inputs',claims:claims.map(c=>({...c,status:'checked'}))};
  const pins=[claims[2],claims.at(-1)];
  const result=compareProof(edit,before,proposed,pins);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.count,263);
  assert.deepEqual(result.rows.map(row=>row.depth),[0,1,2,undefined]);
  for(const change of [
    x=>x.environment='other',x=>x.sha='stale',x=>x.claims.pop(),x=>x.claims[0].end++,
    x=>x.claims[2].status='admitted',x=>x.claims[1].status='assumptions',
    x=>x.claims[42].canonical=digest('different'),x=>x.claims.at(-1).typeHash=digest('different'),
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
  assert.equal(observations.mock.callCount(),4); // Two reviews, no duplicate replay on apply or retry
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
