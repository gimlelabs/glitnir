/** Standalone preview. No notebook edits, remote requests or reusable status. */
import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, isAbsolute, join} from 'node:path';
import type * as vscode from 'vscode';

type API = typeof vscode;
type Request = {scope:string; op:string; [field:string]:unknown};
interface Receipt {
  schema:string;
  assignment:{goal_id:string; generation:number; scope:string; source_sha256:string};
  status:string;
  reason?:string;
  comparison:string;
  policy:string;
  replay:string;
  kernels:Record<string,string>;
  challenge_sha256:string;
  solution_sha256:string;
  provenance_sha256:string;
  verifier_build_sha256:string;
  used_axioms:string[];
}
interface Reply {
  schema:string;
  preview:boolean;
  error?:string;
  previous?:string;
  generation:number;
  goal_id:string;
  specification:string;
  target_axioms:string[];
  expression:string;
  skeleton:string;
  manifest:{challenge_sha256:string; policy:{permitted_axioms:string[]}};
  receipt:Receipt;
  latest?:Receipt;
}
const schema = 'glitnir.goal/v1';
const digest = (s:string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

// Use only an independently installed, explicitly opted-in interpreter.
// Never select a launcher, helper, cwd or pin from the loaded workspace.
export async function requestGoal(request:Request, token?:vscode.CancellationToken):Promise<Reply> {
  const python = process.env.GLITNIR_GOAL_PYTHON;
  if (!python || !isAbsolute(python) || process.env.GLITNIR_GOAL_PREVIEW !== '1') {
    throw Error('Install and pin the standalone preview before use.');
  }
  const args = ['-I', '-B', '-m', 'glitnir.service.local_goals'];
  if (['approve', 'retire', 'delete'].includes(request.op)) args.push('--owner');
  const env:NodeJS.ProcessEnv = {HOME:homedir(), PATH:'/usr/bin:/bin', PYTHONUTF8:'1'};
  for (const name of ['ELAN_HOME', 'GLITNIR_GOAL_PREVIEW', 'GLITNIR_GOAL_JUDGE',
    'GLITNIR_GOAL_SHA256', 'GLITNIR_GOAL_SCRATCH', 'GLITNIR_UNSANDBOXED']) env[name] = process.env[name];
  const input = JSON.stringify({...request, schema});
  if (Buffer.byteLength(input) > 1024**2 || token?.isCancellationRequested) throw Error('Request stopped.');
  return new Promise((resolve, reject) => {
    const child = execFile(python, args, {cwd:env.HOME, env, timeout:630000, maxBuffer:2*1024**2},
      (err, stdout) => {
        subscription?.dispose();
        if (err || token?.isCancellationRequested) return reject(Error('Local verifier unavailable or stopped.'));
        try {
          const reply:Reply = JSON.parse(stdout);
          if (reply.schema !== schema || reply.preview !== true || 'error' in reply) {
            throw Error(reply.error || 'Invalid response from local verifier.');
          }
          resolve(reply);
        } catch (failure) { reject(failure); }
      });
    const subscription = token?.onCancellationRequested(() => child.kill('SIGTERM'));
    child.stdin!.on('error', reject).end(input);
  });
}

async function saved(doc:vscode.TextDocument):Promise<string> {
  const file = doc.uri.fsPath;
  if (doc.uri.scheme !== 'file' || doc.isDirty || doc.isClosed || !file.endsWith('.lean') ||
      await realpath(file) !== file) throw Error('Save the standalone proof as a regular .lean file first.');
  for (let dir=dirname(file); ; dir=dirname(dir)) {
    for (const name of ['lakefile.toml','lakefile.lean']) {
      try { await lstat(join(dir,name)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      throw Error('Use ordinary project checking here. This preview supports standalone files only.');
    }
    if (dirname(dir) === dir) break;
  }
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    const bytes = Buffer.alloc(256*1024+1);
    if (!before.isFile() || before.size >= bytes.length ||
        (await handle.read(bytes)).bytesRead !== before.size) throw Error('Expected a bounded regular file.');
    const after = await lstat(file);
    const text = doc.getText();
    if (after.ino !== before.ino || after.dev !== before.dev || after.ctimeMs !== before.ctimeMs ||
        !bytes.subarray(0,before.size).equals(Buffer.from(text)) || doc.isDirty || doc.isClosed) {
      throw Error('The saved proof changed. Reopen it and retry.');
    }
    return text.replace(/\r\n/g,'\n');
  } finally { await handle.close(); }
}

function review(view:Reply):string {
  const visible = (s:string) => JSON.stringify(s).replace(/[\p{Cf}\p{Zl}\p{Zp}\p{Mn}]/gu,
    c => '\\u{' + c.codePointAt(0)!.toString(16) + '}');
  const detail = ['Goal.answer in standalone Init', view.goal_id, 'Input', visible(view.specification),
    'Resolved target', visible(view.expression), 'Target uses', view.target_axioms.join(', ') || 'None',
    'Allowed axioms', view.manifest.policy.permitted_axioms.join(', ') || 'None'].join('\n');
  if (detail.length > 2000) throw Error('Target is too large to review in this preview.');
  return detail;
}

function checkReceipt(r:Receipt, scope:string, view:Reply, source:string):void {
  const job = r.assignment;
  if (r.schema !== 'glitnir.goal.receipt/v1' || job.scope !== scope || job.generation !== view.generation ||
      job.goal_id !== view.goal_id || job.source_sha256 !== createHash('sha256').update(source).digest('hex') ||
      r.challenge_sha256 !== view.manifest.challenge_sha256) throw Error('Receipt is for a different check.');
  if (r.status === 'rejected') throw Error('Proof rejected (' + r.reason + '). Only edit the proof of Goal.answer.');
  if (r.status !== 'verified' || r.comparison !== 'matched' || r.replay !== 'passed' || r.policy !== 'passed' ||
      r.kernels?.['leanchecker-export/v1'] !== 'passed' || !Array.isArray(r.used_axioms) ||
      !r.used_axioms.every(a => view.manifest.policy.permitted_axioms.includes(a)) ||
      ![r.solution_sha256,r.provenance_sha256,r.verifier_build_sha256].every(digest)) {
    throw Error('Local verification evidence is incomplete.');
  }
}

const actions = ['Freeze or replace goal', 'Inspect approved goal', 'Verify saved proof',
  'View last successful receipt (historical)', 'Retire goal', 'Delete retired history'];

export async function localGoal(api:API, context:vscode.ExtensionContext, call= requestGoal):Promise<void> {
  const {window, workspace} = api;
  if (!workspace.isTrusted) throw Error('A trusted workspace is required.');
  if (!workspace.workspaceFolders?.length || workspace.workspaceFile?.scheme === 'untitled') {
    throw Error('Open a saved local workspace so its goal reference survives a restart.');
  }
  const action = await window.showQuickPick(actions, {title:'Standalone Init • unqualified local preview'});
  if (!action) return;
  const ref = 'glitnir.localGoal.scope';
  let scope = context.workspaceState.get<string>(ref);
  if (!scope) {
    scope = randomUUID();
    await context.workspaceState.update(ref, scope);
  }
  const show = async (content:string,language:string) => {
    const known = await api.languages.getLanguages();
    const document = await workspace.openTextDocument({
      content, language:known.includes(language) ? language : 'plaintext',
    });
    return window.showTextDocument(document);
  };
  if (action === actions[0]) {
    const specification = await window.showInputBox({prompt:'One closed Lean proposition in Init'});
    if (!specification) return;
    const goal = await call({op:'freeze', scope, specification, policy:'standard'});
    const button = goal.previous ? 'Replace goal' : 'Approve goal';
    if (await window.showWarningMessage('Review the resolved proposition before approval.',
      {modal:true,detail:review(goal) + (goal.previous ? '\nReplaces ' + goal.previous : '')}, button) !== button) return;
    await call({op:'approve',scope,generation:goal.generation,goal_id:goal.goal_id});
    await show(goal.skeleton,'lean4');
    return;
  }
  if (action === actions[3]) {
    const {latest} = await call({op:'history',scope});
    if (!latest) throw Error('No historical success for this workspace.');
    await show(JSON.stringify({historical:true, receipt:latest},null,2),'json');
    return;
  }
  const doc = window.activeTextEditor?.document;
  const version = doc?.version;
  const view = await call({op:action === actions[4] || action === actions[5] ? 'selection' : 'inspect',scope});
  const {generation,goal_id} = view;
  if (action === actions[5]) {
    if (goal_id) throw Error('Retire the goal first.');
    if (await window.showWarningMessage('Permanently delete all retired goal history for this workspace?',
      {modal:true}, 'Delete history') === 'Delete history') await call({op:'delete',scope,generation});
    return;
  }
  if (!digest(goal_id)) throw Error('Freeze and approve a goal first.');
  const binding = {scope, generation, goal_id};
  if (action === actions[1]) {
    if (await window.showInformationMessage('Approved standalone goal',
      {modal:true,detail:review(view)}, 'Open skeleton') === 'Open skeleton') await show(view.skeleton,'lean4');
  } else if (action === actions[4]) {
    if (await window.showWarningMessage('Retire this goal and preserve its history?',
      {modal:true,detail:view.specification + '\n\nGoal ID ' + goal_id}, 'Retire') === 'Retire') await call({op:'retire',...binding});
  } else if (action === actions[2]) {
    if (!doc) throw Error('Open the saved standalone proof.');
    const source = await saved(doc);
    if (doc.version !== version) throw Error('The proof changed. Retry verification.');
    const {receipt} = await call({op:'verify',...binding,source});
    checkReceipt(receipt,scope,view,source);
    const now = await call({op:'inspect',scope});
    if (now.generation !== generation || now.goal_id !== goal_id || await saved(doc) !== source ||
        doc.version !== version || window.activeTextEditor?.document !== doc) {
      throw Error('The goal or proof changed. See the historical receipt.');
    }
    void window.showInformationMessage('Preview verified the saved snapshot of Goal.answer for ' + goal_id.slice(0,12) + '.');
  }
}

export function registerLocalGoal(api:API, context:vscode.ExtensionContext):void {
  if (process.env.GLITNIR_GOAL_PREVIEW !== '1' || api.env.remoteName ||
      process.platform !== 'darwin' || process.arch !== 'arm64') return;
  void api.commands.executeCommand('setContext','glitnir.goalPreview',true);
  context.subscriptions.push(api.commands.registerCommand('glitnir.localGoal', async () => {
    try {
      await localGoal(api,context,async request => api.window.withProgress({
        location:api.ProgressLocation.Notification, title:'Glitnir • ' + request.op,
        cancellable:['verify','freeze'].includes(request.op),
      }, (_,token) => requestGoal(request,token)));
    } catch (error) {
      void api.window.showErrorMessage(error instanceof Error ? error.message : 'Local verifier unavailable.');
    }
  }));
}
