const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('welcome respects cancellation and resumes only in the chosen trusted folder', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitnir-start-'));
  t.after(() => fs.rm(temp, {recursive:true, force:true}));
  const file = fsPath => ({fsPath, scheme:'file', toString:() => fsPath});
  const media = file(path.resolve(__dirname, '../media'));
  const root = {uri:file(temp), name:'demo'};
  const state = new Map();
  const context = {subscriptions:[], extensionMode:1, globalState:{
    get:key => state.get(key), update:async (key,value) => state.set(key,value),
  }};
  let action, selected, opened, destination;
  const vscode = {
    env:{}, ExtensionMode:{Production:1}, ViewColumn:{Active:-1},
    Uri:{file, joinPath:(uri,name) => file(path.join(uri.fsPath,name))},
    commands:{registerCommand:()=>{}, executeCommand:async (cmd,folder) => {
      assert.equal(cmd,'vscode.openFolder');
      destination = folder;
    }},
    workspace:{isTrusted:true, workspaceFolders:[]},
    window:{
      createWebviewPanel:()=>({onDidDispose:()=>{}, webview:{
        asWebviewUri:uri=>uri, onDidReceiveMessage:callback=>{action=callback;},
      }}),
      showOpenDialog:async()=>selected,
      showErrorMessage:message=>assert.fail(message),
    },
  };
  const load = Module._load;
  let registerWelcome;
  try {
    Module._load = (id,...args) => id === 'vscode' ? vscode : load(id,...args);
    ({registerWelcome} = require('../../dist/welcome'));
  } finally { Module._load = load; }
  const register = first => registerWelcome(context,media,async uri=>{opened=uri;},first);
  register(true);
  await action('starter');
  assert.equal(destination, undefined);
  selected = [root.uri];
  await action('starter');
  assert.equal(destination, root.uri);
  vscode.workspace.workspaceFolders = [root];
  vscode.workspace.isTrusted = false;
  register(false);
  assert.deepEqual(await fs.readdir(temp), []);
  vscode.workspace.isTrusted = true;
  register(false);
  for (let i=0; !opened && i<100; i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(opened.fsPath, path.join(temp,'OddSum.lean'));
  assert.equal(state.get('starter.pendingFolder'), undefined);
});
