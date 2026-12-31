const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const [root,prompt] = process.argv.slice(2);
const state = path.join(root,'workspaceState.json');
const context = {workspaceState:{
  get:key=>fs.existsSync(state) ? JSON.parse(fs.readFileSync(state,'utf8'))[key] : undefined,
  update:async (key,value)=>fs.writeFileSync(state,JSON.stringify({[key]:value}),{flag:'wx'}),
}};

async function exercise(context, log) {
  assert.equal(os.homedir(),path.join(root,'home'));
  const {localGoal, requestGoal} = require(path.join(root,'extension/dist/local-goal.js'));
  log('Opening isolated workspace for ' + prompt);
  const file = path.join(root,'workspace','Goal.lean');
  const messages = [];
  let action, document, shown;
  const api = {workspace:{
    isTrusted:true,workspaceFolders:[path.dirname(file)],
    openTextDocument:async ({content})=>content,
  },languages:{getLanguages:async ()=>['plaintext']},window:{
    get activeTextEditor() {return {document};},
    showQuickPick:async items=>items[action],
    showInputBox:async ()=>'Nat.zero ≠ Nat.succ Nat.zero',
    showWarningMessage:async (_,opts,button)=>{
      assert.match(opts.detail,/Nat\.succ/);
      if (button !== 'Retire') assert.match(opts.detail,/Target uses\nNone/);
      return button;
    },
    showInformationMessage:async m=>messages.push(m),
    showTextDocument:async text=>{shown=text;},
  }};
  const run = async n=>{
    action=n;
    await localGoal(api,context,async request=>{
      log('Starting ' + request.op);
      const result = await requestGoal(request);
      log('Completed ' + request.op);
      return result;
    });
  };
  if (prompt === 'freeze') {
    await run(0);
    assert.match(shown,/theorem Goal.answer/);
    fs.writeFileSync(file,shown.replace('by sorry','Nat.zero_ne_one'));
    log('Approved and saved standalone proof in temporary workspace');
  } else {
    assert.ok(context.workspaceState.get('glitnir.localGoal.scope'));
    await run(1);
    const source=fs.readFileSync(file,'utf8');
    document={uri:{fsPath:file,scheme:'file'},version:1,isDirty:false,getText:()=>source};
    await run(2);
    assert.match(messages.at(-1),/Preview verified the saved snapshot/);
    log(messages.at(-1));
    await run(4);
    await run(3);
    const history=JSON.parse(shown);
    assert.ok(history.historical && history.receipt.status==='verified');
    log('Retired after restart and recovered historical receipt');
  }
  log('passed');
}

exercise(context,console.log).catch(error=>{console.error(error);process.exitCode=1;});
