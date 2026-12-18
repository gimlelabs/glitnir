const assert = require('node:assert/strict');
const Module = require('node:module');
const {test} = require('node:test');
const {production} = require('../../dist/odin');

const valid = 'gimle_' + 'a'.repeat(43);
const fake = {__esModule:true,workspace:{isTrusted:true},window:{}};
const original = Module._load;
Module._load = function(name,...args) {return name==='vscode' ? fake : original.call(this,name,...args);};
let client;
try { client=require('../../dist/odin-key'); } finally { Module._load=original; }

function fixture(t) {
  const values = new Map(), calls = [];
  const secrets = {
    async get(name) {return values.get(name);},
    async store(name,value) {values.set(name,value);},
    async delete(name) {values.delete(name);},
  };
  const controller = new AbortController();
  const connect = (origin=production)=>client.connectOdin(origin,secrets,controller.signal,{});
  fake.window.showInputBox=async options=>{calls.push(options);return valid;};
  fake.window.showQuickPick=async options=>options[1];
  fake.window.showWarningMessage=async()=>{};
  t.mock.method(global,'fetch',async()=>Response.json({login:'reader',id:'user'}));
  return {values,calls,connect,secrets,controller};
}

test('client prompt explains wrong key types and links directly to the key section',async t=>{
  const {connect,calls}=fixture(t);
  await connect();
  const prompt=calls[0];
  assert.ok(prompt.password);
  assert.match(prompt.prompt,/https:\/\/app.gimlelabs.com\/account\/setup#keys/);
  assert.match(prompt.validateInput('gimle_odin_'+'x'.repeat(43)),/Odin runner/);
  assert.match(prompt.validateInput('gimle_worker_'+'x'.repeat(43)),/Glitnir worker/);
  assert.match(prompt.validateInput('partial'),/client API key/);
  assert.equal(prompt.validateInput(' '+valid+' '),undefined);
});

test('verified production key is reused only after opt-in and can be forgotten',async t=>{
  const {connect,values,calls,secrets}=fixture(t);
  assert.equal((await connect()).key,valid);
  assert.equal(values.get(client.odinSecret),valid);
  assert.equal((await connect()).account.login,'reader');
  assert.equal(calls.length,1);
  await client.forgetOdinKey(secrets);
  fake.window.showQuickPick=async options=>{
    if (options[0] === 'Sign in with Gimle') return options[1];
    assert.match(options[0],/this window until disconnected/);
    return options[0];
  };
  await connect();
  assert.equal(calls.length,2);
  assert.equal(values.size,0);
  fake.window.showQuickPick=async()=>undefined;
  assert.equal(await connect(),undefined);
  assert.equal(values.size,0);
});

test('loopback never reads or writes production keys, including on login failure',async t=>{
  const {connect,values,secrets,calls}=fixture(t);
  let accesses=0;
  secrets.get=secrets.store=secrets.delete=async()=>{++accesses;};
  await connect('http://127.0.0.1:8000');
  assert.match(calls[0].prompt,/local test key/i);
  assert.doesNotMatch(calls[0].prompt,/app.gimlelabs.com/);
  global.fetch.mock.mockImplementation(async()=>new Response(null,{status:401}));
  await assert.rejects(connect('http://127.0.0.1:8000'),/denied/);
  assert.equal(accesses,0);
  assert.equal(values.size,0);
});

test('denied credentials prompt for replacement while outages preserve the saved key',async t=>{
  const {connect,values,calls}=fixture(t);
  values.set(client.odinSecret,'gimle_'+'z'.repeat(43));
  global.fetch.mock.mockImplementation(async()=>new Response(null,{status:503}));
  await assert.rejects(connect(),/unavailable/);
  assert.equal(values.size,1);
  global.fetch.mock.mockImplementation(async()=>new Response(null,{status:401}));
  await assert.rejects(connect(),/denied/);
  assert.equal(values.size,0);
  assert.equal(calls.length,1);
});

test('disconnect during the save choice cancels storage',async t=>{
  const {connect,controller,values}=fixture(t);
  fake.window.showQuickPick=async options=>{controller.abort();return options[1];};
  assert.equal(await connect(),undefined);
  assert.equal(controller.signal.aborted,true);
  assert.equal(values.size,0);
});

test('secure storage errors stay private and still allow one connection',async t=>{
  const {connect,secrets,values}=fixture(t);
  const warnings=[];
  fake.window.showWarningMessage=async message=>warnings.push(message);
  secrets.store=async()=>{throw new Error(valid);};
  assert.equal((await connect()).key,valid);
  secrets.get=async()=>{throw new Error(valid);};
  assert.equal((await connect()).key,valid);
  assert.equal(warnings.length,2);
  assert.ok(warnings.every(message=>!message.includes(valid)));
  assert.equal(values.size,0);
});

test('forget waits for a pending save in another preview',async t=>{
  const {connect,secrets,values}=fixture(t);
  let release,started;
  const saving=new Promise(resolve=>{started=resolve;});
  secrets.store=async(name,value)=>{
    started();
    await new Promise(resolve=>{release=resolve;});
    values.set(name,value);
  };
  const pending=connect();
  await saving;
  const forget=client.forgetOdinKey(secrets);
  release();
  await Promise.all([pending,forget]);
  assert.equal(values.size,0);
});

test('Open run remembers a verified key for Ask Odin without exposing it in the view',async t=>{
  const {secrets,values}=fixture(t);
  const fs=require('node:fs/promises'), path=require('node:path');
  const {createHash,randomUUID}=require('node:crypto');
  const dir=await fs.realpath(await fs.mkdtemp(path.join(require('node:os').tmpdir(),'odin-login-')));
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const file=path.join(dir,'Notebook.lean'), source='theorem demo : 1 = 1 := by rfl';
  await fs.writeFile(file,source);
  fake.CancellationTokenSource=class {token={isCancellationRequested:false};cancel(){} dispose(){}};
  Module._load=function(name,...args) {return name==='vscode' ? fake : original.call(this,name,...args);};
  let OdinSession;
  try { ({OdinSession}=require('../../dist/odin-session')); } finally { Module._load=original; }
  const id=randomUUID();
  let passwords=0, picks=0;
  fake.window.showInputBox=async options=>{
    assert.ok(options.password, 'Opening Odin must not ask for a run ID');
    ++passwords;
    assert.match(options.validateInput('gimle_odin_bad'),/setup#keys/);
    return valid;
  };
  fake.window.showQuickPick=async (items,opts)=>{
    if (opts.canPickMany) {++picks;return undefined;}
    return items[1];
  };
  global.fetch.mock.mockImplementation(async(url,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer '+valid);
    assert.equal(opts.method,'GET');
    if (url.endsWith('/me')) return Response.json({login:'reader',id:'user'});
    if (url.endsWith('/runners')) return Response.json({runners:[{agents:['Demo'],name:'Mac',status:'connected'}]});
    if (url.endsWith('/runs')) return Response.json({runs:[{id,theorem:'demo',proof_status:'checking',submitted_at:123,source:'private input'}]});
    if (url.endsWith('/workers')) return Response.json([{headless:true,status:'Ready'}]);
    assert.equal(url,production+'/v1/odin/runs/'+id);
    return Response.json({id,theorem:'demo',proposition:'1 = 1',state:'queued',attempts:[]});
  });
  const accountWindow = {};
  const initial = new OdinSession(false,secrets,undefined,accountWindow);
  assert.deepEqual(await initial.handle('signIn',dir,file,()=>false),{login:'reader'});
  initial.dispose();
  const session=new OdinSession(false,secrets,undefined,accountWindow);
  const lookups = t.mock.method(secrets,'get');
  const directory=await session.handle('open',dir,file,()=>false);
  assert.deepEqual(directory,{login:'reader',pool:'ready',runs:[{id,theorem:'demo',status:'checking',at:123000}]});
  global.fetch.mock.mockImplementationOnce(async()=>{throw new TypeError('offline');});
  assert.deepEqual(await session.handle('runs',dir,file,()=>false),{refreshUnavailable:true});
  assert.deepEqual(await session.handle('runs',dir,file,()=>false),directory);
  assert.equal(lookups.mock.callCount(),0,'a second notebook reuses this window’s sign-in');
  const view=await session.handle({kind:'central',id},dir,file,()=>false);
  assert.equal(view.id,id);
  assert.ok(!JSON.stringify(view).includes(valid));
  await session.handle('disconnect',dir,file,()=>false);
  await assert.rejects(session.handle({kind:'central',id},dir,file,()=>false),/Open Odin/);
  session.dispose();
  assert.equal(values.get(client.odinSecret),valid);
  const next=new OdinSession(false,secrets);
  const sha=createHash('sha256').update(source).digest('hex');
  assert.equal(await next.handle({kind:'ask',sha,line:1,name:'demo',seconds:60},dir,file,()=>false),null);
  const delayed = new OdinSession(false,secrets,{list:()=>[],remember:async()=>{delayed.disconnect();}});
  await delayed.handle('open',dir,file,()=>false);
  assert.equal(await delayed.handle({kind:'central',id},dir,file,()=>false),null);
  await assert.rejects(delayed.handle('refresh',dir,file,()=>false),/Open an Odin run/);
  const other = new OdinSession(false,secrets);
  await other.handle('open',dir,file,()=>false);
  await assert.rejects(other.handle({kind:'central',id:randomUUID()},dir,file,()=>false),/Open Odin/);
  assert.equal(passwords,1);
  assert.equal(picks,1);
});

test('shared sign-in uses the managed client without saving a second copy',async t=>{
  const {connect,calls,values}=fixture(t);
  const broker=require('../../dist/gimle-login');
  t.mock.method(broker,'sharedLogin',async()=>valid);
  fake.window.showQuickPick=async items=>items[0];
  assert.equal((await connect()).key,valid);
  assert.equal(calls.length,0);
  assert.equal(values.size,0);
});

test('local bridge accepts only the client key and opens a fixed browser page',async t=>{
  const {EventEmitter}=require('node:events');
  const broker=require('../../dist/gimle-login');
  const pages=[], messages=[];
  fake.env={openExternal:async url=>{pages.push(url);return true;}};
  fake.Uri={parse:url=>url};
  fake.window.showInformationMessage=async()=> "Open Gimle";
  fake.ProgressLocation={Notification:15};
  fake.window.withProgress=(_,work)=>work({report:({message})=>messages.push(message)},{onCancellationRequested:()=>({dispose(){}})});
  let payload='ABCD-1234-EF12\n'+valid+'\n';
  t.mock.method(require('node:child_process'),'spawn',(file,args,opts)=>{
    assert.ok(file.endsWith('/.local/bin/gimle'));
    assert.deepEqual(args,['login','--vscode']);
    assert.equal(opts.env.GIMLE_API_URL,production);
    assert.deepEqual(opts.stdio,['ignore','ignore','ignore','pipe']);
    const child=Object.assign(new EventEmitter(),{stdio:[null,null,null,new EventEmitter()],exitCode:0});
    queueMicrotask(()=>{
      child.stdio[3].emit('data',Buffer.from(payload.slice(0,8)));
      child.stdio[3].emit('data',Buffer.from(payload.slice(8)));
      setImmediate(()=>child.emit('close',0));
    });
    return child;
  });
  const signal=new AbortController().signal;
  assert.equal(await broker.sharedLogin(signal),valid);
  assert.deepEqual(pages,['https://app.gimlelabs.com/signin?section=connect']);
  assert.match(messages[0],/ABCD-1234-EF12/);
  payload='gimle_odin_'+'x'.repeat(43)+'\n';
  await assert.rejects(broker.sharedLogin(signal),/Could not sign in/);
  fake.env.remoteName='ssh-remote';
  await assert.rejects(broker.sharedLogin(signal),/local macOS/);
  fake.env.remoteName=undefined;
});

test('Odin browser approval can finish before the bridge timeout',async()=>{
  const vm=require('node:vm');
  const window={addEventListener(){}};
  const calls=[];
  vm.runInNewContext(require('node:fs').readFileSync('extension/media/bridge.js','utf8'),{
    acquireVsCodeApi:()=>({postMessage(){}}),window,document:{readyState:'loading',addEventListener(){}},
    setTimeout:(_,ms)=>calls.push(ms)
  });
  void window.glitnirHost.odinRun('open');
  assert.ok(calls.includes(390000));
});

test('proof progress belongs only to its pending request',async()=>{
  const phases=[];
  let receive,request;
  const window={addEventListener(type,fn){if(type==='message')receive=fn;}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync('extension/media/bridge.js','utf8'),{
    acquireVsCodeApi:()=>({postMessage(msg){request=msg;}}),window,document:{readyState:'loading',addEventListener(){}},
    setTimeout,clearTimeout
  });
  const result=window.glitnirHost.odinRun({kind:'review'},phase=>phases.push(phase));
  const {id}=request;
  receive({data:{type:'proofProgress',id:id+1,phase:'wrong'}});
  receive({data:{type:'proofProgress',id,phase:'Checking 263 claims'}});
  receive({data:{type:'response',id,status:200,json:null}});
  await result;
  receive({data:{type:'proofProgress',id,phase:'late'}});
  assert.deepEqual(phases,['Checking 263 claims']);
});

test('review cancellation token is single-use and cannot stop a later review',async()=>{
  fake.CancellationTokenSource=class {cancel(){} dispose(){}};
  Module._load=function(name,...args){return name==='vscode'?fake:original.call(this,name,...args);};
  let session;
  try {session=new (require('../../dist/odin-session').OdinSession)(false,{});}
  finally {Module._load=original;}
  session.run={id:'run'};
  session.proofs.handle=async(_input,_run,context,_python,_env,signal)=>{
    context.progress('checking');
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    throw Error('aborted');
  };
  const cancel=token=>session.handle({kind:'cancelReview',token});
  let previous='wrong';
  for(let i=0;i<2;i++){
    let ready;
    const token=new Promise(resolve=>{ready=resolve;});
    const pending=session.handle({kind:'review',id:'run'},'','','','python',{},
      {progress:(_phase,id)=>ready(id)});
    const current=await token;
    assert.equal(await cancel(previous),false);
    assert.equal(await cancel(current),true);
    assert.equal(await cancel(current),false);
    assert.deepEqual(await pending,{cancelled:true});
    previous=current;
  }
});

test('silent restore honours saved-key precedence, never prompts and tolerates missing credentials',async t=>{
  const {secrets,values,calls,controller}=fixture(t);
  const broker=require('../../dist/gimle-login');
  let probes=0;
  t.mock.method(broker,'existingLogin',async()=>{probes++;return undefined;});
  fake.window.showQuickPick=async()=>assert.fail('silent restore prompted');
  values.set(client.odinSecret,valid);
  const result=await client.restoreGimle(secrets,controller.signal);
  assert.equal(result.account.login,'reader');
  assert.equal(probes,0);
  global.fetch.mock.mockImplementation(async()=>{throw new Error('offline');});
  assert.equal(await client.restoreGimle(secrets,controller.signal),undefined);
  assert.equal(values.get(client.odinSecret),valid);
  values.clear();
  assert.equal(await client.restoreGimle(secrets,controller.signal),undefined);
  assert.equal(probes,1);
  assert.equal(calls.length,0);
});

test('silent CLI probe stops on missing credentials and cancels a late device challenge', {skip:process.platform==='win32'}, async t=>{
  const {EventEmitter}=require('node:events');
  const broker=require('../../dist/gimle-login');
  const commands=[];
  let status=1, killed=false;
  fake.env={openExternal:()=>assert.fail('silent restore opened the browser')};
  fake.window.showInformationMessage=()=>assert.fail('silent restore prompted');
  t.mock.method(require('node:child_process'),'spawn',(_,args,opts)=>{
    commands.push(args);
    const child=Object.assign(new EventEmitter(),{stdio:[null,null,null,new EventEmitter()],exitCode:null,kill(){killed=true;}});
    if (args[0]==='whoami') {
      assert.equal(opts.stdio,'ignore');
      queueMicrotask(()=>child.emit('close',status));
    } else queueMicrotask(()=>child.stdio[3].emit('data',Buffer.from('ABCD-1234-EF12\n')));
    return child;
  });
  const signal=new AbortController().signal;
  assert.equal(await broker.existingLogin(signal),undefined);
  assert.deepEqual(commands,[['whoami']]);
  status=0;
  assert.equal(await broker.existingLogin(signal),undefined);
  assert.ok(killed);
});
