import * as vscode from 'vscode';

import {notebookMatch, odinTarget, readOdin} from './odin';

/** One explicit connection per notebook preview. Credentials never cross the webview bridge. */
export class OdinSession {
  constructor(private readonly development: boolean) {}

  private connection?: {target: ReturnType<typeof odinTarget>; key: string; owner: string};
  private pending?: AbortController;
  private disposed = false;

  dispose() {
    this.disposed = true;
    this.disconnect();
  }

  disconnect() {
    this.pending?.abort();
    this.connection = undefined;
  }

  async handle(action: unknown, folder: string, file: string) {
    if (action === 'disconnect') { this.disconnect(); return null; }
    if (this.pending || this.disposed || !vscode.workspace.isTrusted) throw new Error('Odin is unavailable.');
    const controller = this.pending = new AbortController();
    const cancellation = new vscode.CancellationTokenSource();
    controller.signal.addEventListener('abort', () => cancellation.cancel(), {once:true});
    const deadline = setTimeout(() => controller.abort(), 120000);
    try {
      let connection = this.connection;
      if (action === 'open') {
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
      if (!vscode.workspace.isTrusted || controller.signal.aborted) return null;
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
      throw error;
    } finally {
      clearTimeout(deadline);
      cancellation.dispose();
      this.pending = undefined;
    }
  }
}
