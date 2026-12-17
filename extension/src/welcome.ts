import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import * as vscode from 'vscode';
import {insideFolder, saveStarter} from './starter';

const pendingKey = 'starter.pendingFolder';
const shown = 'starter.welcomeShown';
type Pending = {folder: string; expires: number};

/** Only an explicit folder selection may continue across a window reload. */
export function registerWelcome(context: vscode.ExtensionContext, media: vscode.Uri,
                                open: (file: vscode.Uri, starter?: boolean) => Promise<void>, firstInstall: boolean): void {
  let panel: vscode.WebviewPanel | undefined;
  let busy = false;
  const local = !vscode.env.remoteName && process.platform !== 'win32';
  const folders = () => vscode.workspace.workspaceFolders ?? [];
  const fail = (error: unknown) => vscode.window.showErrorMessage(String(error));

  async function create(folder: vscode.Uri) {
    if (!vscode.workspace.isTrusted || folder.scheme !== 'file' ||
        !folders().some(root => root.uri.toString() === folder.toString())) {
      throw new Error('Open a trusted local folder to start your notebook.');
    }
    const source = await readFile(vscode.Uri.joinPath(media, 'OddSum.lean').fsPath, 'utf8');
    const file = await saveStarter(folder.fsPath, source);
    await open(vscode.Uri.file(file), true);
  }

  async function start(action: string) {
    if (busy) return;
    busy = true;
    try {
      if (action === 'existing') {
        const files = await vscode.window.showOpenDialog({canSelectMany:false, filters: {Lean: ['lean']}, openLabel:'Open in Glitnir'});
        const file = files?.[0];
        if (!file) return;
        const root = vscode.workspace.getWorkspaceFolder(file);
        if (!vscode.workspace.isTrusted || file.scheme !== 'file' || !root ||
            root.uri.scheme !== 'file' || !await insideFolder(root.uri.fsPath, file.fsPath)) {
          throw new Error('Open the folder containing this file in VS Code and trust it before using Glitnir.');
        }
        await open(file);
        return;
      }
      if (action !== 'starter') return;
      const roots = folders();
      if (roots.length) {
        const picked = await vscode.window.showQuickPick([
          ...roots.map(root => ({label:root.name, description:root.uri.fsPath, folder:root.uri})),
          {label:'Choose another folder…', folder:undefined},
        ], {title:'Save your first notebook', placeHolder:'Choose a folder for OddSum.lean'});
        if (!picked) return;
        if (picked.folder) return await create(picked.folder);
      }
      const chosen = await vscode.window.showOpenDialog({canSelectFolders:true, canSelectFiles:false,
        canSelectMany:false, title:'Choose a folder for OddSum.lean', openLabel:'Open folder for OddSum.lean'});
      const folder = chosen?.[0];
      if (!folder || folder.scheme !== 'file') return;
      if (roots.some(root => root.uri.toString() === folder.toString())) return await create(folder);
      await context.globalState.update(pendingKey, {folder:folder.toString(), expires:Date.now()+300000});
      try {
        await vscode.commands.executeCommand('vscode.openFolder', folder, {forceNewWindow:roots.length > 0});
      } catch (error) {
        await context.globalState.update(pendingKey, undefined);
        throw error;
      }
    } finally { busy = false; }
  }

  function show() {
    if (!local) return vscode.window.showInformationMessage('Open Glitnir in a local macOS or Linux window.');
    if (panel) { panel.reveal(); return; }
    panel = vscode.window.createWebviewPanel('glitnir.welcome', 'Welcome to Glitnir', vscode.ViewColumn.Active,
      {enableScripts:true, localResourceRoots:[media]});
    panel.onDidDispose(() => { panel = undefined; });
    const view = panel.webview;
    const asset = (name:string) => view.asWebviewUri(vscode.Uri.joinPath(media, name));
    const nonce = randomBytes(24).toString('hex');
    view.html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${view.cspSource}; style-src ${view.cspSource}; script-src 'nonce-${nonce}'">
      <link rel="stylesheet" href="${asset('welcome.css')}"></head><body>
      <main><div><h1>Welcome to Glitnir<span>.</span></h1>
      <p>Explore mathematics with your coding agents in Lean notebooks.</p>
      <button id="starter">Open your first notebook →</button>
      <button id="existing">Open an existing Lean file</button></div>
      <svg width="0" height="0" aria-hidden="true"><filter id="cut" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 -1 -3 -5 1 6.8"/>
      <feMorphology operator="erode" radius="1" result="inside"/><feComposite in="SourceGraphic" in2="inside" operator="in"/></filter></svg>
      <img class="scribe" src="${asset('glitnir.webp')}" alt=""></main>
      <img class="land" src="${asset('workspace-meadow.webp')}" alt="">
      <script nonce="${nonce}">const host = acquireVsCodeApi();
      for (const button of document.querySelectorAll('button')) button.onclick = () => host.postMessage(button.id);</script></body></html>`;
    view.onDidReceiveMessage(action => start(action).catch(fail));
  }
  context.subscriptions.push(vscode.commands.registerCommand('glitnir.welcome', show));
  if (!local || !vscode.workspace.isTrusted) return;
  const pending = context.globalState.get<Pending>(pendingKey);
  const target = folders().find(root => root.uri.toString() === pending?.folder);
  if (pending && target && pending.expires > Date.now() && folders().length === 1) {
    void context.globalState.update(pendingKey, undefined).then(() => create(target.uri).catch(fail));
  } else if (context.extensionMode === vscode.ExtensionMode.Production && !context.globalState.get(shown)) {
    void context.globalState.update(shown, true);
    if (firstInstall) show();
  }
}
