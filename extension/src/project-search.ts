/** VS Code navigation for the saved claim graph of one local Lake project. */
import {createHash, randomUUID} from 'node:crypto';
import {realpath} from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

import {dependents, impactMap, indexProject, ProjectClaim, projectRoot} from './project-claims';

function row(claim: ProjectClaim) {
  return {
    label: claim.name,
    description: `${claim.file} · line ${claim.line}`,
    detail: claim.changed ? 'Source changed or not rechecked' : `Saved status · ${claim.status}`,
    claim,
  };
}

async function reveal(root: string, claim: ProjectClaim) {
  const file = path.join(root, claim.file);
  if (!vscode.workspace.isTrusted || await realpath(file) !== file) throw new Error('Project file changed. Search again.');
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  if (claim.changed || document.isDirty || claim.line > document.lineCount ||
      createHash('sha256').update(document.getText()).digest('hex') !== claim.digest) {
    await vscode.window.showTextDocument(document);
    void vscode.window.showWarningMessage('The source changed or the claim was not rechecked. Opened the file without jumping to a saved line.');
    return;
  }
  const position = new vscode.Position(claim.line - 1, 0);
  await vscode.window.showTextDocument(document, {selection:new vscode.Range(position, position)});
}

async function workspaceRoot(active: vscode.Uri | undefined) {
  if (!vscode.workspace.isTrusted || vscode.env.remoteName) throw new Error('Open a trusted local Lake project first.');
  const folders = vscode.workspace.workspaceFolders ?? [];
  const folder = active ? vscode.workspace.getWorkspaceFolder(active) : folders.length === 1 ? folders[0] : undefined;
  if (!folder || folder.uri.scheme !== 'file') throw new Error('Open a Lean file in a local workspace folder first.');
  return projectRoot(folder.uri.fsPath, active?.fsPath);
}

async function loadProject(active: vscode.Uri | undefined) {
  const root = await workspaceRoot(active);
  const index = await vscode.window.withProgress({
    title:'Reading saved Glitnir checks', location:vscode.ProgressLocation.Notification, cancellable:true,
  }, async (_, token) => {
    const result = await indexProject(root, () => token.isCancellationRequested);
    return token.isCancellationRequested ? undefined : result;
  });
  if (!index) return;
  if (!index.claims.length) {
    void vscode.window.showInformationMessage('No saved Glitnir claims found. Check a notebook in this Lake project first.');
    return;
  }
  return {root, index};
}

async function pickClaim(index: Awaited<ReturnType<typeof indexProject>>, title: string) {
  const scope = index.partial ? 'Partial · saved checks only' : 'Saved checks only';
  return vscode.window.showQuickPick(index.claims.map(row), {
    title:`${title} · ${index.claims.length} claims · ${scope}`,
    placeHolder:'Search by claim, file or saved status', matchOnDescription:true, matchOnDetail:true,
  });
}

export async function searchProject(active: vscode.Uri | undefined, impact: boolean) {
  const project = await loadProject(active);
  if (!project) return;
  const {root, index} = project;
  const scope = index.partial ? 'Partial · saved checks only' : 'Saved checks only';
  const selection = await pickClaim(index, impact ? 'Show Claim Impact' : 'Find Project Claim');
  if (!selection) return;
  if (!impact) return reveal(root, selection.claim);
  const hits = dependents(index, selection.claim);
  if (!hits.length) {
    void vscode.window.showInformationMessage(`No recorded dependents found for ${selection.label}. ${scope}. Other uses may exist.`);
    return;
  }
  const direct = hits.filter(hit => hit.distance === 1).length;
  const target = await vscode.window.showQuickPick(hits.map(({claim, distance, via}) => {
    const item = row(claim);
    const relationship = distance === 1 ? 'Direct' : `Indirect · ${distance} steps via ${via.name}`;
    return {...item, detail:`${relationship} · ${item.detail}`};
  }), {
    title:`${selection.label} · ${direct} direct · ${hits.length - direct} indirect · ${scope}`,
    placeHolder:'Potential impact · select a dependent to open its source', matchOnDescription:true, matchOnDetail:true,
  });
  if (target) await reveal(root, target.claim);
}

/** Retain the displayed map while its replacement is in flight. The webview
 * supplies only a per-preview token and integer, never a filesystem path. */
export function projectImpactSession(uri: vscode.Uri, current: () => boolean) {
  const maps = new Map<string,{root:string; claims:ProjectClaim[]}>();
  let busy = false;
  return async (body: {action?:string; token?:string; id?:number; module?:string; name?:string}) => {
    if (!current() || !vscode.workspace.isTrusted) throw new Error('Preview unavailable.');
    if (body?.action === 'source') {
      const source = body.token && maps.get(body.token);
      const id = body.id;
      if (!source || typeof id !== 'number' || !Number.isSafeInteger(id) || !source.claims[id] ||
          await workspaceRoot(uri) !== source.root || !current()) {
        throw new Error('Search again to refresh the claim list.');
      }
      await reveal(source.root, source.claims[id]);
      return null;
    }
    if (busy || !['search','impact'].includes(body?.action ?? '')) throw new Error('Project search unavailable.');
    busy = true;
    try {
      const project = await loadProject(uri);
      if (!project || !current()) return null;
      const {root,index} = project;
      const file = body.module === undefined
        ? path.relative(root, await realpath(uri.fsPath)).split(path.sep).join('/')
        : index.modules.get(body.module);
      const start = body.action === 'search'
        ? (await pickClaim(index, 'Explore claim impact'))?.claim
        : index.claims.find(c => c.file === file && c.name === body.name);
      if (!start && body.action === 'impact') throw new Error('No matching saved check. Check the notebook or search the project.');
      if (!start || await workspaceRoot(uri) !== root || !current()) return null;
      const map = impactMap(index,start);
      const byFile = new Map(index.claims.map(c => [JSON.stringify([c.file,c.name]),c]));
      const claims = map.nodes.map(c => byFile.get(JSON.stringify([c.file,c.name]))!);
      for (const token of maps.keys()) if (token !== body.token) maps.delete(token);
      const token = randomUUID();
      maps.set(token, {root, claims});
      return {...map, token};
    } finally { busy = false; }
  };
}
