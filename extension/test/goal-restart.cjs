// Test-only development extension in a disposable, offline Code profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const root = path.dirname(__dirname);
const log = message => fs.appendFileSync(path.join(root, 'events'), message + '\n');

async function exercise(context) {
  const {modulePath, action, settings} = JSON.parse(fs.readFileSync(path.join(root, 'run.json'), 'utf8'));
  const {localGoal, requestGoal} = require(modulePath);
  Object.assign(process.env, settings);
  const scope = () => context.workspaceState.get('glitnir.localGoal.scope');
  const file = path.join(root, 'workspace', 'Goal.lean');
  const binding = path.join(root, 'approved.json');
  assert.equal(vscode.workspace.workspaceFolders[0].uri.fsPath, path.dirname(file));
  let selection, shown, lastMessage, id;
  const api = {
    workspace: vscode.workspace, languages: vscode.languages,
    window: {
      get activeTextEditor() { return vscode.window.activeTextEditor; },
      showQuickPick: async items => items[selection],
      showInputBox: async () => 'Nat.zero ≠ Nat.succ Nat.zero',
      showWarningMessage: async (_, options, button) => {
        assert.match(options.detail, /Nat\.succ/);
        return button;
      },
      showInformationMessage: async message => { lastMessage = message; },
      showTextDocument: async doc => {
        assert.ok(doc.isUntitled);
        const editor = await vscode.window.showTextDocument(doc);
        shown = editor.document.getText();
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      },
    },
  };
  const run = async index => {
    selection = index;
    await localGoal(api, context, async request => {
      log(action + ' starting ' + request.op);
      const result = await requestGoal(request);
      if (result.goal_id) {
        id ??= result.goal_id;
        assert.equal(result.goal_id, id);
      }
      if (result.receipt) {
        assert.equal(result.receipt.assignment.goal_id, id);
        assert.equal(result.receipt.assignment.scope, scope());
      }
      log(action + ' completed ' + request.op);
      return result;
    });
  };
  if (action === 'freeze') {
    assert.equal(scope(), undefined);
    await run(0);
    assert.ok(scope() && id);
    assert.match(shown, /theorem Goal.answer/);
    fs.writeFileSync(file, shown.replace('by sorry', 'Nat.zero_ne_one'), {flag: 'wx'});
    fs.writeFileSync(binding, JSON.stringify({scope: scope(), id}), {flag: 'wx'});
  } else {
    const expected = JSON.parse(fs.readFileSync(binding, 'utf8'));
    assert.equal(scope(), expected.scope);
    await run(1);
    assert.equal(id, expected.id);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
    await run(2);
    assert.match(lastMessage, /Preview verified the saved snapshot/);
    log(lastMessage);
    await run(4);
    await run(3);
    const history = JSON.parse(shown);
    assert.ok(history.historical && history.receipt.status === 'verified');
    assert.equal(history.receipt.assignment.goal_id, id);
  }
  log(action + ' passed ' + id + ' ' + scope());
  fs.writeFileSync(path.join(root, action), 'passed');
}

exports.activate = context => {
  exercise(context).catch(error => log(error.stack)).finally(() => {
    void vscode.commands.executeCommand('workbench.action.quit');
  });
};
