import {randomBytes} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {insideFolder, saveStarter} from './starter';

const pendingKey = 'starter.pendingFolder';
const shown = 'starter.welcomeShown';
type Pending = {folder: string; name: string; expires: number};

const guide = 'https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md';
const links = new Map([
  ['gallery', 'https://notebooks.gimlelabs.com/'],
  ['agents', guide + '#coding-agents'],
  ['manual', guide],
  ['updates', 'https://glitnir.gimlelabs.com/ide/releases/'],
]);

/** Only an explicit folder selection may continue across a window reload. */
export function registerWelcome(context: vscode.ExtensionContext, media: vscode.Uri,
                                open: (file: vscode.Uri, starter?: boolean) => Promise<void>, firstInstall: boolean): void {
  let panel: vscode.WebviewPanel | undefined;
  let busy = false;
  const local = !vscode.env.remoteName && process.platform !== 'win32';
  const folders = () => vscode.workspace.workspaceFolders ?? [];
  const fail = (error: unknown) => vscode.window.showErrorMessage(String(error));

  async function openSelected(file: vscode.Uri, create = false) {
    if (file.scheme !== 'file' || !file.fsPath.endsWith('.lean')) throw new Error('Choose a local .lean file.');
    const root = vscode.workspace.getWorkspaceFolder(file);
    const folder = vscode.Uri.file(path.dirname(file.fsPath));
    if (root) {
      const target = create ? folder : file;
      if (root.uri.scheme !== 'file' || !await insideFolder(root.uri.fsPath, target.fsPath)) {
        throw new Error('Choose a file inside the trusted folder.');
      }
    } else {
      const confirm = create ? 'Create and Open Folder' : 'Open Folder';
      const choice = await vscode.window.showInformationMessage('Open the notebook folder in VS Code?', {
        modal: true, detail: folder.fsPath + '\nOnly open and trust this folder if you know its contents.',
      }, confirm);
      if (choice !== confirm) return;
    }
    if (!vscode.workspace.isTrusted) throw new Error('Open a trusted window to use Glitnir.');
    if (create) {
      try {
        const template = await readFile(vscode.Uri.joinPath(media, 'NewNotebook.lean').fsPath, 'utf8');
        await writeFile(file.fsPath, template, {flag: 'wx'});
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('That notebook already exists. Open it or choose another name.');
        throw error;
      }
    }
    if (root) return open(file);
    await context.globalState.update(pendingKey, {
      folder: folder.toString(), name: path.basename(file.fsPath), expires: Date.now() + 300000,
    });
    try {
      await vscode.commands.executeCommand('vscode.openFolder', folder, {forceNewWindow: folders().length > 0});
    } catch (error) {
      await context.globalState.update(pendingKey, undefined);
      throw error;
    }
  }

  async function start(action: string) {
    if (busy) return;
    busy = true;
    try {
      if (action === 'guide') {
        await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.joinPath(media, 'getting-started.md'));
        return;
      }
      const url = links.get(action);
      if (url) {
        if (!await vscode.env.openExternal(vscode.Uri.parse(url))) throw new Error('Could not open ' + url);
        return;
      }
      if (!vscode.workspace.isTrusted) throw new Error('Open a trusted window to use Glitnir.');
      if (action === 'starter') {
        const folder = vscode.Uri.joinPath(context.globalStorageUri, 'examples');
        await mkdir(folder.fsPath, {recursive: true});
        const source = await readFile(vscode.Uri.joinPath(media, 'OddSum.lean').fsPath, 'utf8');
        const file = await saveStarter(folder.fsPath, source);
        await open(vscode.Uri.file(file), true);
      } else if (action === 'create') {
        const root = folders()[0]?.uri;
        const file = await vscode.window.showSaveDialog({
          title: 'Create a notebook', saveLabel: 'Create notebook', filters: {Lean: ['lean']},
          defaultUri: root && vscode.Uri.joinPath(root, 'Notebook.lean'),
        });
        if (file) await openSelected(file, true);
      } else if (action === 'existing') {
        const files = await vscode.window.showOpenDialog({
          title: 'Open a notebook', canSelectMany: false, filters: {Lean: ['lean']}, openLabel: 'Open in Glitnir',
        });
        if (files?.[0]) await openSelected(files[0]);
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
      <main><section><div class="intro"><h1>Welcome to Glitnir<span>.</span></h1>
      <p>Explore mathematics with your coding agents in Lean notebooks.</p>
      <button id="starter">Try Glitnir <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>
      <div class="actions">
        <button id="create"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3H5v18h14V9l-6-6v6h6M9 15h6m-3-3v6"/></svg>Create a notebook</button>
        <button id="existing"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19V5h7l2 3h8v3M3 19l3-8h16l-3 8z"/></svg>Open a notebook</button>
      </div></div>
      <svg width="0" height="0" aria-hidden="true"><filter id="cut" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 -1 -3 -5 1 6.8"/>
      <feMorphology operator="erode" radius="1" result="inside"/><feComposite in="SourceGraphic" in2="inside" operator="in"/></filter></svg>
      <img class="scribe" src="${asset('glitnir.webp')}" alt=""></section>
      <nav aria-label="Learn and explore">
        <h2>Learn &amp; explore</h2>
        <div class="links">
          <button id="guide"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/></svg>Getting started</button>
          <button id="gallery"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/></svg>Explore example notebooks</button>
          <button id="agents"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg>Coding agent setup guide</button>
          <button id="manual"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14"/></svg>User guide</button>
          <button id="updates"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2"/></svg>What’s new</button>
        </div>
      </nav></main>
      <img class="land" src="${asset('workspace-meadow.webp')}" alt="">
      <script nonce="${nonce}">const host = acquireVsCodeApi();
      for (const button of document.querySelectorAll('button')) button.onclick = () => host.postMessage(button.id);</script></body></html>`;
    view.onDidReceiveMessage(action => start(action).catch(fail));
  }
  context.subscriptions.push(vscode.commands.registerCommand('glitnir.welcome', show));
  if (!local || !vscode.workspace.isTrusted) return;
  const pending = context.globalState.get<Pending>(pendingKey);
  const target = folders().find(root => root.uri.toString() === pending?.folder);
  if (pending && target && pending.expires > Date.now() && folders().length === 1 &&
      typeof pending.name === 'string' && pending.name === path.basename(pending.name) && pending.name.endsWith('.lean')) {
    void context.globalState.update(pendingKey, undefined).then(() => openSelected(vscode.Uri.joinPath(target.uri, pending.name)).catch(fail));
  } else if (context.extensionMode === vscode.ExtensionMode.Production && !context.globalState.get(shown)) {
    void context.globalState.update(shown, true);
    if (firstInstall) show();
  }
}
