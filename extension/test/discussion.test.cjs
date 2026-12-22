const {test}=require('node:test');
const assert=require('node:assert/strict');
const {requestDiscussion}=require('../../dist/discussion');

test('only the exact shared claim can supply a discussion target',async()=>{
  const session={origin:'https://api.gimlelabs.com',key:'test'};
  const target={token:"current",session,project:'00112233-0000-4000-8000-012345678901',revision:'a'.repeat(64),sha:'b'.repeat(64),names:['ok']};
  const query={token:target.token,index:0,revision:target.revision,name:'ok'};
  const fake=async(url,options)=>{
    assert.equal(url,session.origin+'/v1/odin/projects/'+target.project+'/notebooks/'+target.revision+'/claims/0/discussion');
    assert.equal(options.redirect,'error');
    return Response.json({name:'ok',comments:[]});
  };
  await requestDiscussion(target,session,query,fake);
  for(const bad of [{token:'other-project'},{index:1},{index:'0'},{name:'else'},{revision:'different'},{text:'  '}]){
    await assert.rejects(requestDiscussion(target,session,{...query,...bad},fake));
  }
  await assert.rejects(requestDiscussion(target,{...session},query,fake));
});

test('the composer keeps a draft on reconnect and clears it on a project change',async t=>{
  const {JSDOM}=require('jsdom');
  const {window}=new JSDOM('<body></body>',{runScripts:'outside-only'});
  t.after(()=>window.close());
  const claim={name:'ok',type:'True'};
  const wb=window.glitnirWorkbench={UI:{data:{sha256:'saved',project_claims:[claim]}},linkedPath:()=>null,render(){}};
  window.glitnirHost={discussion:async()=>({statement:'True',allowed:true,comments:[],older:1})};
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  window.eval(require('node:fs').readFileSync(require.resolve('../media/discussion.js'),'utf8'));
  const bind=token=>window.dispatchEvent(new window.MessageEvent('message',{data:{
    type:'sharedRevision',token,project:token,sha:'saved',revision:'fixed',names:['ok'],
  }}));
  bind('first');
  const view=wb.inspectorExtensions[0];
  assert.match(view.render(claim),/Discuss claim/);
  view.action({dataset:{act:'claim-discussion',index:'0'}});
  await new Promise(resolve=>setImmediate(resolve));
  const dialog=window.document.querySelector('dialog');
  const draft=dialog.querySelector('textarea');
  assert.equal(dialog.querySelector('form').hidden,false);
  draft.value='Question';
  bind('first');
  assert.equal(draft.value,'Question');
  bind('second');
  assert.equal(dialog.open,false);
  assert.equal(draft.value,'');
  assert.equal(dialog.querySelector('[data-older]').onclick,null);
  wb.UI.data.sha256='edited';
  assert.equal(view.render(claim),'');
});
