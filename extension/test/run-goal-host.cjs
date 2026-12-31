// Run packaged editor actions in two fresh Node processes with scripted VS Code
// prompts and workspace storage. The normal host suite tests actual editors.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const {GLITNIR_TEST_VSIX, ELAN_HOME, GLITNIR_GOAL_PYTHON, GLITNIR_GOAL_JUDGE,
  GLITNIR_GOAL_SHA256, GLITNIR_GOAL_SCRATCH} = process.env;
for (const setting of [GLITNIR_TEST_VSIX, ELAN_HOME, GLITNIR_GOAL_PYTHON, GLITNIR_GOAL_JUDGE]) {
  assert.ok(path.isAbsolute(setting));
}
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'glitnir-offline-')));
try {
  const home = path.join(root,'home');
  fs.mkdirSync(home,{mode:0o700});
  fs.mkdirSync(path.join(root,'workspace'));
  execFileSync('unzip',['-q',GLITNIR_TEST_VSIX,'extension/dist/local-goal.js','-d',root]);
  for (const action of ['freeze','reopen']) {
    execFileSync(process.execPath,[path.join(__dirname,'goal-host.cjs'),root,action],{
      env:{HOME:home,GLITNIR_GOAL_PREVIEW:'1',ELAN_HOME,GLITNIR_GOAL_PYTHON,
        GLITNIR_GOAL_JUDGE,GLITNIR_GOAL_SHA256,GLITNIR_GOAL_SCRATCH,PATH:'/usr/bin:/bin'},
      cwd:root,timeout:700000,stdio:'inherit',
    });
  }
} finally { fs.rmSync(root,{recursive:true,force:true}); }
