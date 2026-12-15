import {randomUUID} from 'node:crypto';

import * as vscode from 'vscode';

import {notebookMatch, odinAccount, odinGoal, odinRequest, odinTarget, production, readOdin, submitOdin} from './odin';

import {readSaved} from './project-claims';

type Selection = {line:unknown; name:unknown; sha:unknown; agents:unknown; seconds:unknown};

/** One explicit connection per notebook preview. Credentials never cross the webview bridge. */
export class OdinSession {
  constructor(private readonly development: boolean) {}

  private connection?: {target: ReturnType<typeof odinTarget>; key: string; owner: string};
  private pending?: AbortController;
  private readonly retries = new Map<string,string>();
  private disposed = false;

  dispose() {
    this.disposed = true;
    this.disconnect();
  }

  disconnect() {
    this.pending?.abort();
    this.connection = undefined;
  }

  async handle(action: unknown, folder: string, file: string, dirty:()=>boolean) {
    if (action === 'disconnect') { this.disconnect(); return null; }
    if (this.pending || this.disposed || !vscode.workspace.isTrusted) throw new Error('Odin is unavailable.');
    const input = action && typeof action === 'object' ? action as Selection & {kind:unknown} : undefined;
    const goal = async () => {
      const saved = await readSaved(file);
      if (dirty()) throw new Error('Save your Lean edits before asking Odin.');
      return odinGoal(saved, input!);
    };
    if (input?.kind === 'preview') return goal();
    const controller = this.pending = new AbortController();
    const cancellation = new vscode.CancellationTokenSource();
    controller.signal.addEventListener('abort', () => cancellation.cancel(), {once:true});
    let submitted: string | undefined;
    const deadline = setTimeout(() => controller.abort(), 120000);
    try {
      let connection = this.connection;
      if (input?.kind === 'ask') {
        if (connection) throw new Error('Disconnect the current run first.');
        const request = odinRequest(await goal(),input,randomUUID());
        let origin = production;
        if (this.development) {
          const port = await vscode.window.showInputBox({title:'Local Odin test server port', ignoreFocusOut:true,
            validateInput:value => /^[1-9]\d{0,4}$/.test(value) && Number(value)<=65535 ? undefined : 'Enter a loopback port.'},cancellation.token);
          if (!port) return null;
          origin = 'http://127.0.0.1:' + port;
        }
        const key = await vscode.window.showInputBox({
          title:'Ask Odin · ' + origin, password:true, ignoreFocusOut:true,
          prompt:(this.development ? 'Local test key only. ' : '') + 'Enter a Gimle client key. You will confirm before sending the goal.',
          validateInput:text => /^gimle_[A-Za-z0-9_-]{43}$/.test(text.trim()) ? undefined : 'Enter a client API key.',
        }, cancellation.token);
        if (!key || controller.signal.aborted) return null;
        const account = await odinAccount(origin,key.trim(),controller.signal);
        if (controller.signal.aborted) return null;
        const fingerprint = JSON.stringify({...request,request_id:undefined,origin,owner:account.owner});
        request.request_id = this.retries.get(fingerprint) ?? request.request_id;
        const choice = await vscode.window.showWarningMessage('Start an Odin run for ' + request.theorem + '?', {
          modal:true, detail:[request.proposition, request.agents.join(', ') + ' · ' + request.attempt_timeout_seconds + ' seconds each',
            account.login + ' · ' + origin, 'Only the theorem name, goal, options and request ID are sent. Agents may incur costs. Disconnecting will not stop them.'].join('\n\n'),
        }, 'Start run');
        if (choice !== 'Start run' || controller.signal.aborted) return null;
        await goal();
        if (!vscode.workspace.isTrusted || controller.signal.aborted) return null;
        this.retries.set(fingerprint,request.request_id);
        const id = await submitOdin(origin,key.trim(),request,controller.signal);
        submitted = id;
        connection = {target:{origin,id},key:key.trim(),owner:account.owner};
      } else if (action === 'open') {
        const input = await vscode.window.showInputBox({
          title:'Open Odin Prover run · Read only', prompt:'Paste a Gimle run link or ID. No notebook data will be sent.',
          placeHolder:'Odin Prover link or UUID', ignoreFocusOut:true,
          validateInput:text => { try { odinTarget(text.trim(), this.development); } catch { return 'Enter a Prover run link or UUID.'; } },
        }, cancellation.token);
        if (!input || controller.signal.aborted) return null;
        const target = odinTarget(input.trim(), this.development);
        const key = await vscode.window.showInputBox({
          title:'Read Odin run from ' + target.origin, password:true, ignoreFocusOut:true,
          prompt:(target.origin.startsWith('http:') ? 'Local server. Use a local test key only. ' : '') +
            'Enter a Gimle client API key. Held only until disconnect or preview close.',
          validateInput:text => /^gimle_[A-Za-z0-9_-]{43}$/.test(text.trim()) ? undefined : 'Enter a client API key, not a worker or runner key.',
        }, cancellation.token);
        if (!key || controller.signal.aborted) return null;
        connection = {target, key:key.trim(), owner:''};
      } else if (action !== 'refresh' || !connection) {
        throw new Error('Open an Odin run first.');
      }
      if (!vscode.workspace.isTrusted || controller.signal.aborted) {
        if (submitted) throw new Error('Disconnected');
        return null;
      }
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const run = await readOdin(connection.target, connection.key, controller.signal);
        if (connection.owner && connection.owner !== run.owner) throw new Error('Gimle account changed. Reconnect to Odin.');
        const matches = await notebookMatch(run, folder, file);
        if (controller.signal.aborted || !vscode.workspace.isTrusted) return null;
        this.connection = {...connection, owner:run.owner};
        const {owner, ...view} = run;
        return {...view, matches};
      } finally { clearTimeout(timer); }
    } catch (error) {
      this.disconnect();
      if (submitted) throw new Error('Odin accepted run ' + submitted + '. Use Open Odin run to reconnect. Do not start another run.');
      throw error;
    } finally {
      clearTimeout(deadline);
      cancellation.dispose();
      this.pending = undefined;
    }
  }
}
