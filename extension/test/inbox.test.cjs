const test = require('node:test');
const assert = require('node:assert/strict');
const {discussionList} = require('../../dist/discussion');
test('the project inbox sends only fixed filters and a bounded page to the signed-in server',async()=>{
  const project='00112233-0000-4000-8000-012345678901';
  const session={origin:'https://api.gimlelabs.com',key:'test'};
  const fake=async(url,options)=>{
    assert.equal(url,session.origin+'/v1/odin/projects/'+project+'/discussions?view=unread&page=2');
    assert.equal(options.headers.Authorization,'Bearer test');
    assert.equal(options.redirect,'error');
    return Response.json({items:[],counts:{open:0,resolved:0,unread:0}});
  };
  await discussionList(session,project,'unread',2,fake);
  for (const [id,view,page] of [['../','open',1],[project,'all',1],[project,'open',-1]]) {
    await assert.rejects(discussionList(session,id,view,page,fake),/Invalid discussion list/);
  }
});

test('changing inbox filters ignores late responses and keeps a draft through a failed poll',async t=>{
  const {JSDOM}=require('jsdom');
  const {window}=new JSDOM('<body><div id="project"></div><button data-view="open"></button><button data-view="unread"></button><div id="status"></div><div id="rows"></div><button id="prev"></button><button id="next"></button><dialog open><textarea>Draft</textarea></dialog>',{runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>window.close());
  const sent=[];
  window.acquireVsCodeApi=()=>({postMessage:m=>sent.push(m)});
  let poll;
  window.setInterval=fn=>{poll=fn;};
  const doc=window.document;
  doc.querySelector('dialog').close=()=>doc.querySelector('dialog').removeAttribute('open');
  window.eval(require('node:fs').readFileSync(require.resolve('../media/inbox.js'),'utf8'));
  const deliver=async(id,claim,error=false)=>{
    const result={project:'project',login:'test',items:[{token:'token',revision:'fixed',claim,posted:100,preview:'<b>plain text</b>'}],counts:{open:2,unread:1},more:false};
    window.dispatchEvent(new window.MessageEvent('message',{data:{id,result,error}}));
    await new Promise(resolve=>setImmediate(resolve));
  };
  doc.querySelector('[data-view=unread]').click();
  await deliver(sent[0].id,'late');
  assert.equal(sent[1].body.view,'unread');
  assert.equal(doc.querySelector('#rows').textContent,'');
  await deliver(sent[1].id,'current');
  assert.equal(doc.querySelector('#rows strong').textContent,'current');
  assert.equal(doc.querySelector('#rows span').textContent,'<b>plain text</b>');
  void poll();
  await deliver(sent[2].id,'',true);
  assert.ok(doc.querySelector('dialog').open);
  assert.equal(doc.querySelector('textarea').value,'Draft');
});
