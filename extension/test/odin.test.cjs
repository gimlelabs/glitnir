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
