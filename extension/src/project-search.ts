/** VS Code navigation for the saved claim graph of one local Lake project. */
import {createHash} from 'node:crypto';
import {realpath} from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

import {dependents, indexProject, ProjectClaim, projectRoot} from './project-claims';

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

export async function searchProject(active: vscode.Uri | undefined, impact: boolean) {
  if (!vscode.workspace.isTrusted || vscode.env.remoteName) throw new Error('Open a trusted local Lake project first.');
  const folders = vscode.workspace.workspaceFolders ?? [];
  const folder = active ? vscode.workspace.getWorkspaceFolder(active) : folders.length === 1 ? folders[0] : undefined;
  if (!folder || folder.uri.scheme !== 'file') throw new Error('Open a Lean file in a local workspace folder first.');
  const root = await projectRoot(folder.uri.fsPath, active?.fsPath);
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
  const scope = index.partial ? 'Partial · saved checks only' : 'Saved checks only';
  const selection = await vscode.window.showQuickPick(index.claims.map(row), {
    title:`${impact ? 'Show Claim Impact' : 'Find Project Claim'} · ${index.claims.length} claims · ${scope}`,
    placeHolder:'Search by claim, file or saved status', matchOnDescription:true, matchOnDetail:true,
  });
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
