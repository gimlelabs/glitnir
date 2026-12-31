const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {localGoal} = require('../../dist/local-goal');

const sha = s => createHash('sha256').update(s).digest('hex');
const spec = 'Nat.zero ≠ Nat.succ Nat.zero';
const key = sha('test');

async function editor(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'goal-editor-')));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const file = path.join(root, 'Example.lean');
  const doc = {uri:{scheme:'file', fsPath:file}, version:1, getText:()=>doc.content};
  const save = async text => { doc.content=text; await fs.writeFile(file, text); };
  await save('proof');
  const messages = [], opened = [], state = new Map();
  const context = {workspaceState:{get:k=>state.get(k), update:(k,v)=>state.set(k,v)}};
  const api = {
    languages:{getLanguages:async ()=>['plaintext']},
    workspace:{isTrusted:true,workspaceFolders:[root],openTextDocument:async ({content})=>content},
    window:{
      activeTextEditor:{document:doc},
      showQuickPick:async items=>items[api.action],
      showInputBox:async ()=>spec,
      showWarningMessage:async (m,opts,action)=>api.confirm && action,
      showInformationMessage:async m=>messages.push(m),
      showTextDocument:async text=>opened.push(text),
    },
  };
  return {api,doc,save,file,state,opened,messages,run:(n,call)=>{
    api.action=n;
    return localGoal(api,context,call);
  }};
}

test('standalone preview guards the saved bytes, selection and receipt', async t=>{
  const e=await editor(t);
  let generation=1, mutate=()=>{}, hash=sha('proof');
  const call=async ({op,scope})=>{
    if(op==='inspect') return {generation,goal_id:key,manifest:{challenge_sha256:key,policy:{permitted_axioms:[]}}};
    await mutate();
    return {receipt:{schema:'glitnir.goal.receipt/v1',status:'verified',assignment:{scope,goal_id:key,generation:1,source_sha256:hash}, challenge_sha256:key,solution_sha256:key,provenance_sha256:key,verifier_build_sha256:key,comparison:'matched',replay:'passed',policy:'passed',kernels:{'leanchecker-export/v1':'passed'},used_axioms:[]}};
  };
  e.doc.isDirty=true;
  await assert.rejects(e.run(2,call));
  e.doc.isDirty=false;
  mutate=()=>fs.writeFile(e.file,'external');
  await assert.rejects(e.run(2,call));
  await e.save('proof');
  mutate=()=>generation++;
  await assert.rejects(e.run(2,call));
  generation=1; mutate=()=>{}; hash=key;
  await assert.rejects(e.run(2,call));
  assert.deepEqual(e.messages,[]);
  hash=sha('proof');
  await e.run(2,call);
  assert.match(e.messages[0],/Preview.*saved snapshot/);
  await fs.writeFile(path.join(path.dirname(e.file),'lakefile.toml'),'');
  await assert.rejects(e.run(2,call),/standalone/);
});

test('approval requires a modal action and persists only a reference', async t=>{
  const e=await editor(t);
  const ops=[];
  const call=async ({op})=>{
    ops.push(op);
    return {goal_id:key,generation:0,skeleton:'test',specification:spec,target_axioms:[],expression:'resolved',manifest:{policy:{permitted_axioms:[]}}};
  };
  await e.run(0,call);
  assert.deepEqual(ops,['freeze']);
  e.api.confirm=true;
  await e.run(0,call);
  assert.deepEqual(ops,['freeze','freeze','approve']);
  assert.deepEqual(e.opened,['test']);
  e.api.workspace.workspaceFolders=[];
  await assert.rejects(e.run(0,call),/saved local workspace/);
  assert.equal(e.state.size,1);
  assert.match([...e.state.values()][0],/^[a-f0-9-]{36}$/);
});

test('retirement uses metadata even while the Lean slot is busy', async t=>{
  const e=await editor(t);
  const ops=[];
  e.api.confirm=true;
  await e.run(4,async request=>{
    ops.push(request.op);
    if(request.op==='inspect') throw Error('busy');
    if(request.op==='retire') assert.equal(request.generation,3);
    return {goal_id:key,generation:3,specification:spec};
  });
  assert.deepEqual(ops,['selection','retire']);
});
