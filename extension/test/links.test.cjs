const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {revisionSource, downloadClaim} = require('../../dist/claim-link');

test('only an exact committed file supplies the path and full repository revision', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'claim-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const git = (...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  git('init','-q');
  fs.mkdirSync(path.join(root,'More'));
  const file = path.join(root,'More','Demo.lean');
  const bytes = Buffer.from('theorem first : True := by trivial\n');
  fs.writeFileSync(file,bytes);
  assert.equal(await revisionSource(file,bytes),undefined);
  git('add','More/Demo.lean');
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-qm','Initial');
  assert.deepEqual(await revisionSource(file,bytes),{commit:git('rev-parse','HEAD'),path:'More/Demo.lean'});
  assert.equal(await revisionSource(file,Buffer.from('different')),undefined);
});

test('open a shared claim only from the signed-in origin at the exact digest and index', async () => {
  const project='00112233-0000-4000-8000-012345678901';
  const account={origin:'https://api.gimlelabs.com',key:'test'};
  const body=JSON.stringify({snapshot:{project_claims:[{name:'first'}],preview:{recorded:true}}});
  const revision=createHash('sha256').update(body).digest('hex');
  const link='https://app.gimlelabs.com/account/odin/projects/'+project+'/notebooks/'+revision+'#claim-0';
  let calls=0;
  const send=async(url,init)=>{
    calls++;
    assert.equal(url,account.origin+'/v1/odin/projects/'+project+'/notebooks/'+revision);
    assert.equal(init.redirect,'error');
    return new Response(body);
  };
  for (const bad of [link.replace('app.gimlelabs.com','example.org'),link+'?query',link.replace('#claim-0',''),link.replace('https://','https://user@')])
    await assert.rejects(downloadClaim(account,bad,send));
  assert.equal(calls,0);
  assert.equal((await downloadClaim(account,link,send)).name,'first');
  const proof=await downloadClaim(account,link.replace('#claim-','#proof-'),send);
  assert.equal(proof.proof,true);
  assert.equal(proof.index,0);
  await assert.rejects(downloadClaim(account,link.replace('#claim-','#proof-0'),send));
  await assert.rejects(downloadClaim(account,link.slice(0,-1)+'1',send));
  await assert.rejects(downloadClaim(account,link,async()=>new Response(body+' ')));
  await assert.rejects(downloadClaim(account,link,async()=>new Response('',{status:404})));
});

test('a shared claim keeps notebook text inert and omits the editor bridge',()=>{
  const {previewPage} = require('./webview-page.cjs');
  const {JSDOM} = require('jsdom');
  const body = {snapshot:{file:'</script><script>unexpected()</script>$&'}};
  const page = previewPage(undefined,{body,index:0,revision:'f'.repeat(64),base:'https://app.gimlelabs.com'});
  const {window} = new JSDOM(page);
  try {
    const doc = window.document;
    assert.deepEqual(JSON.parse(doc.querySelector('#revision').textContent),body);
    assert.ok(doc.querySelector('script[src$="/reader.js"]'));
    assert.equal(doc.querySelector('#open-source,script[src$="/bridge.js"],script[src$="/review.js"],script:not([nonce])'),null);
  } finally {window.close();}
});
