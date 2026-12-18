const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {JSDOM} = require('jsdom');

async function welcome(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitnir-start-'));
  t.after(() => fs.rm(temp, {recursive:true, force:true}));
  const file = fsPath => ({fsPath, scheme:'file', toString:() => fsPath});
  const media = file(path.resolve(__dirname, '../media'));
  const root = {uri:file(temp), name:'demo'};
  const state = new Map();
  const context = {subscriptions:[], extensionMode:1, globalStorageUri:file(path.join(temp,'storage')), globalState:{
    get:key => state.get(key), update:async (key,value) => state.set(key,value),
  }};
  const calls = {commands:[], links:[], errors:[], opened:[], dialogs:[]};
  const webview = {asWebviewUri:uri=>uri, onDidReceiveMessage:callback=>{calls.action=callback;}};
  const vscode = {
    env:{openExternal:async url=>{calls.links.push(url);return true;}}, ExtensionMode:{Production:1}, ViewColumn:{Active:-1},
    Uri:{file, parse:value=>value, joinPath:(uri,name) => file(path.join(uri.fsPath,name))},
    commands:{registerCommand:()=>{}, executeCommand:async (...args) => {calls.commands.push(args);}},
    workspace:{isTrusted:true, workspaceFolders:[], getWorkspaceFolder:()=>vscode.workspace.workspaceFolders[0]},
    window:{
      createWebviewPanel:()=>({onDidDispose:()=>{}, webview}),
      showOpenDialog:async()=>{calls.dialogs.push('open');return calls.selected && [calls.selected];},
      showSaveDialog:async()=>{calls.dialogs.push('save');return calls.selected;},
      showInformationMessage:async()=>calls.confirm,
      showErrorMessage:message=>calls.errors.push(message),
    },
  };
  const load = Module._load;
  let registerWelcome;
  try {
    Module._load = (id,...args) => id === 'vscode' ? vscode : load(id,...args);
    delete require.cache[require.resolve('../../dist/welcome')];
    ({registerWelcome} = require('../../dist/welcome'));
  } finally { Module._load = load; }
  const register = first => registerWelcome(context,media,async uri=>{calls.opened.push(uri.fsPath);},first);
  register(true);
  return {calls,register,webview,vscode,file,temp,root,state};
}

test('Try Glitnir opens the real starter without picking a folder and preserves edits', async t => {
  const {calls,webview,temp} = await welcome(t);
  const doc = new JSDOM(webview.html).window.document;
  assert.match(doc.querySelector('#starter').textContent,/Try Glitnir/);
  await calls.action('starter');
  const first = calls.opened[0];
  assert.ok(first.startsWith(path.join(temp,'storage')+path.sep));
  assert.match(await fs.readFile(first,'utf8'), /theorem odd_sum_even/);
  await fs.writeFile(first,'edited');
  await calls.action('starter');
  assert.notEqual(calls.opened[1],first);
  assert.equal(await fs.readFile(first,'utf8'),'edited');
  assert.deepEqual(calls.dialogs,[]);
  assert.deepEqual(calls.errors,[]);
});

test('create and open use distinct pickers and never overwrite a notebook', async t => {
  const {calls,file,temp,root,vscode} = await welcome(t);
  vscode.workspace.workspaceFolders = [root];
  await calls.action('create');
  await calls.action('existing');
  assert.deepEqual(calls.dialogs,['save','open']);
  assert.deepEqual(calls.opened,[]);
  calls.selected = file(path.join(temp,'New.lean'));
  await calls.action('create');
  const notebook = await fs.readFile(calls.selected.fsPath,'utf8');
  assert.match(notebook, /^\/-! # Two rows of seats/);
  assert.match(notebook, /theorem seats_in_two_rows[\s\S]*theorem extra_seats[\s\S]*rw \[seats_in_two_rows/);
  assert.doesNotMatch(notebook, /\bsorry\b/);
  await fs.writeFile(calls.selected.fsPath,'my work');
  await calls.action('create');
  assert.match(calls.errors[0],/already exists/);
  assert.equal(await fs.readFile(calls.selected.fsPath,'utf8'),'my work');
  await calls.action('existing');
  assert.deepEqual(calls.opened,[calls.selected.fsPath,calls.selected.fsPath]);
});

test('opening an outside file requires confirmation and resumes only in its trusted folder', async t => {
  const {calls,file,temp,root,vscode,register,state} = await welcome(t);
  calls.selected = file(path.join(temp,'Mine.lean'));
  await fs.writeFile(calls.selected.fsPath,'theorem one : True := by trivial');
  await calls.action('existing');
  assert.equal(calls.commands.length,0);
  calls.confirm='Open Folder';
  await calls.action('existing');
  assert.equal(calls.commands[0][0],'vscode.openFolder');
  assert.equal(calls.commands[0][1].fsPath,temp);
  vscode.workspace.workspaceFolders=[root];
  vscode.workspace.isTrusted=false;
  register(false);
  assert.deepEqual(calls.opened,[]);
  vscode.workspace.isTrusted=true;
  register(false);
  for (let i=0; !calls.opened.length && i<100; i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(calls.opened,[calls.selected.fsPath]);
  assert.equal(state.get('starter.pendingFolder'), undefined);
});

test('welcome opens the local guide and only the four known external destinations', async t => {
  const {calls,webview} = await welcome(t);
  const doc = new JSDOM(webview.html).window.document;
  for (const id of ['guide','gallery','agents','manual','updates']) {
    assert.ok(doc.getElementById(id));
    await calls.action(id);
  }
  assert.equal(calls.commands[0][0],'markdown.showPreview');
  assert.match(await fs.readFile(calls.commands[0][1].fsPath,'utf8'),/Try Glitnir/);
  await calls.action('https://example.com');
  assert.deepEqual(calls.links, ['https://notebooks.gimlelabs.com/', 'https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#coding-agents', 'https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md', 'https://glitnir.gimlelabs.com/ide/releases/']);
});

test('create does not write on folder cancellation or through an escaping directory link', async t => {
  const {calls,file,temp,vscode} = await welcome(t);
  const folder = path.join(temp,'project');
  await fs.mkdir(folder);
  calls.selected = file(path.join(temp,'New.lean'));
  await calls.action('create');
  await assert.rejects(fs.stat(calls.selected.fsPath), {code:'ENOENT'});
  vscode.workspace.workspaceFolders = [{uri:file(folder)}];
  await fs.symlink(temp,path.join(folder,'outside'));
  calls.selected = file(path.join(folder,'outside','Other.lean'));
  await calls.action('create');
  await assert.rejects(fs.stat(path.join(temp,'Other.lean')), {code:'ENOENT'});
  assert.equal(calls.errors.length,1);
});
