// Two ordinary launches use durable workspaceState. No --extensionTestsPath.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {resolveCliArgsFromVSCodeExecutablePath} = require('@vscode/test-electron');

const {VSCODE_EXECUTABLE_PATH: code, GLITNIR_TEST_VSIX: vsix, GLITNIR_GOAL_PYTHON: python} = process.env;
for (const value of [code, vsix, python]) assert.ok(path.isAbsolute(value));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glitnir-restart-')));
const at = name => path.join(root, name);
const profile = ['--user-data-dir', at('profile'), '--extensions-dir', at('extensions')];
const env = {HOME: os.homedir(), PATH: '/usr/bin:/bin', TMPDIR: root, LANG: 'en_US.UTF-8'};
try {
  for (const dir of ['driver', 'workspace', 'home', 'profile/User']) {
    fs.mkdirSync(at(dir), {recursive: true, mode: 0o700});
  }
  fs.writeFileSync(at('profile/User/settings.json'), JSON.stringify({
    'telemetry.telemetryLevel': 'off', 'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false, 'chat.disableAIFeatures': true,
    'window.restoreWindows': 'none', 'update.mode': 'none',
  }));
  const [cli, ...args] = resolveCliArgsFromVSCodeExecutablePath(code);
  execFileSync(cli, [...args, ...profile, '--install-extension', vsix], {
    env: {...env, ELECTRON_RUN_AS_NODE: '1'}, stdio: 'inherit',
  });
  const names = fs.readdirSync(at('extensions')).filter(n => n.startsWith('gimle.glitnirvs-'));
  assert.equal(names.length, 1);
  const modulePath = at('extensions/' + names[0] + '/dist/local-goal.js');
  fs.copyFileSync(path.join(__dirname, 'goal-restart.cjs'), at('driver/main.cjs'));
  fs.writeFileSync(at('driver/package.json'), JSON.stringify({
    name: 'goal-restart', publisher: 'local', version: '0.0.1', engines: {vscode: '^1.90.0'},
    main: './main.cjs', activationEvents: ['onStartupFinished'],
  }));
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  fs.writeFileSync(at('python'), '#!/bin/sh\nexport HOME=' + quote(at('home')) +
    '\ncd "$HOME" || exit 1\nexec ' + quote(python) + ' "$@"\n', {mode: 0o700});
  const settings = {GLITNIR_GOAL_PREVIEW: '1', GLITNIR_GOAL_PYTHON: at('python')};
  for (const key of ['GLITNIR_GOAL_JUDGE', 'GLITNIR_GOAL_SHA256', 'GLITNIR_GOAL_SCRATCH', 'ELAN_HOME']) {
    assert.ok(process.env[key]);
    settings[key] = process.env[key];
  }
  for (const action of ['freeze', 'reopen']) {
    fs.writeFileSync(at('run.json'), JSON.stringify({modulePath, action, settings}));
    execFileSync(code, [...profile, '--extensionDevelopmentPath=' + at('driver'),
      '--disable-extensions', '--disable-workspace-trust', '--skip-welcome',
      '--skip-release-notes', '--disable-updates', at('workspace')], {
      env, cwd: root, timeout: 720000, killSignal: 'SIGKILL', stdio: 'inherit',
    });
    assert.equal(fs.readFileSync(at(action), 'utf8'), 'passed');
  }
} finally {
  if (fs.existsSync(at('events'))) console.log(fs.readFileSync(at('events'), 'utf8'));
  fs.rmSync(root, {recursive: true, force: true});
}
