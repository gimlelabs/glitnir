/** VS Code navigation for the saved claim graph of one local Lake project. */
import {createHash, randomUUID} from 'node:crypto';
import {lstat, realpath} from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

import {dependents, healthRows, impactMap, indexProject, ProjectClaim, projectRoot, readSaved, recheckPlan, RecheckPlan} from './project-claims';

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
      createHash('sha256').update(document.getText().replace(/\r\n/g,'\n')).digest('hex') !== claim.digest) {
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

async function loadProject(active: vscode.Uri | undefined, mode: 'claims' | 'health' = 'claims') {
  const root = await workspaceRoot(active);
  const index = await vscode.window.withProgress({
    title:'Reading saved Glitnir checks', location:vscode.ProgressLocation.Notification, cancellable:true,
  }, async (_, token) => {
    const result = await indexProject(root, () => token.isCancellationRequested, mode === 'health');
    return token.isCancellationRequested ? undefined : result;
  });
  if (!index) return;
  if (mode === 'claims' && !index.claims.length) {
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
export function projectImpactSession(uri: vscode.Uri, current: () => boolean,
    recheck?: (root:string, plan:RecheckPlan, token:string) => void) {
  const maps = new Map<string,{pair:string; root:string; claims:ProjectClaim[]; plan:RecheckPlan | Error}>();
  let busy = false;
  return async (body: {action?:string; token?:string; id?:number; module?:string; name?:string}) => {
    if (!current() || !vscode.workspace.isTrusted) throw new Error('Preview unavailable.');
    if (body?.action === 'recheck') {
      const token = body.token;
      const shown = token && maps.get(token);
      if (!token || !shown || !recheck || await workspaceRoot(uri) !== shown.root || !current()) {
        throw new Error('Reopen the impact graph before rechecking.');
      }
      if (shown.plan instanceof Error) throw shown.plan;
      recheck(shown.root,shown.plan,token);
      return null;
    }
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
      const notebookFile = path.relative(root, await realpath(uri.fsPath)).split(path.sep).join('/');
      const file = body.module === undefined ? notebookFile : index.modules.get(body.module);
      const start = body.action === 'search'
        ? (await pickClaim(index, 'Explore claim impact'))?.claim
        : index.claims.find(c => c.file === file && c.name === body.name);
      if (!start && body.action === 'impact') throw new Error('No matching saved check. Check the notebook or search the project.');
      if (!start || await workspaceRoot(uri) !== root || !current()) return null;
      const map = impactMap(index,start);
      const upstream = impactMap(index,start,240,true);
      const byFile = new Map(index.claims.map(c => [JSON.stringify([c.file,c.name]),c]));
      const claims = map.nodes.map(c => byFile.get(JSON.stringify([c.file,c.name]))!);
      const paired = body.token && maps.get(body.token)?.pair;
      for (const token of maps.keys()) if (token !== body.token && token !== paired) maps.delete(token);
      const token = randomUUID();
      // Preserve source navigation even when cyclic records prevent a safe order.
      let plan: RecheckPlan | Error;
      try { plan = recheckPlan(index,start); }
      catch (error) { plan = error instanceof Error ? error : new Error(String(error)); }

      const upstreamClaims = upstream.nodes.map(c => byFile.get(JSON.stringify([c.file,c.name]))!);
      const other = randomUUID();
      maps.set(token,{pair:other,root,claims,plan});
      maps.set(other,{pair:token,root,claims:upstreamClaims,plan:new Error('Select affected proofs before rechecking.')});
      const scope = plan instanceof Error ? {recheckError:plan.message} : {recheckCount:plan.files.length};
      return {...map, ...scope, token, notebookFile, prerequisites:{...upstream,token:other,notebookFile}};
    } finally { busy = false; }
  };
}


/** File IDs refer only to the most recent report in this preview. */
export function projectHealthSession(uri: vscode.Uri, current: () => boolean,
  recheck:(root:string,plan:RecheckPlan)=>void, state:vscode.Memento) {
  let report: {token:string; root:string; files:string[]} | undefined;
  let overview: typeof report;
  let busy = false;
  async function run(work:()=>Promise<void>) {
    if (busy) {
      void vscode.window.showWarningMessage('Project scan in progress.');
      return;
    }
    busy = true;
    try { await work(); }
    catch (error) { void vscode.window.showErrorMessage(error instanceof Error ? error.message : 'Project action failed.'); }
    finally { busy = false; }
  }
  return async (body: {action?:string; token?:string; id?:number}) => {
    if (!current() || !vscode.workspace.isTrusted) throw new Error('Preview unavailable.');
    if (body?.action === 'changes' || body?.action === 'build') {
      if (busy) throw new Error('Project scan in progress.');
      void run(async ()=>{
        const root = await workspaceRoot(uri);
        const valid = async () => current() && vscode.workspace.isTrusted && await workspaceRoot(uri) === root;
        const {buildProject,reviewProject} = await import('./project-review');
        if (!await valid()) throw new Error('Project changed.');
        if (body.action === 'changes') await reviewProject(root,state,valid,run);
        else await buildProject(root,valid);
      });
      return null;
    }
    if (body?.action === 'open' || body?.action === 'recheck' || body?.action === 'preview') {
      if (busy) throw new Error('Another project action is in progress.');
      const preview = body.action === 'preview';
      const shown = preview ? overview : report;
      const id = body.id;
      if (!shown || body.token !== shown.token || typeof id !== 'number' || !Number.isSafeInteger(id) ||
          !shown.files[id]) throw new Error('Refresh project health to open this file.');
      const file = path.join(shown.root, shown.files[id]);
      const valid = await realpath(file).then(resolved => resolved === file, () => false);
      if (!valid || !await lstat(file).then(info => info.isFile(), () => false) ||
          await workspaceRoot(vscode.Uri.file(file)) !== shown.root || await workspaceRoot(uri) !== shown.root ||
          !current() || !vscode.workspace.isTrusted || shown !== (preview ? overview : report)) {
        throw new Error('Project changed. Refresh the project view.');
      }
      if (preview) {
        await vscode.commands.executeCommand('glitnir.openPreview',vscode.Uri.file(file));
        return null;
      }
      if (body.action === 'recheck') {
        const source = (await readSaved(file)).toString('utf8').replace(/\r\n/g,'\n');
        const digest = createHash('sha256').update(source).digest('hex');
        if (!current() || shown !== report || !vscode.workspace.isTrusted) throw new Error('Refresh project health.');
        recheck(shown.root,{files:[{file:shown.files[id],digest}],partial:false});
      } else await vscode.window.showTextDocument(vscode.Uri.file(file), {preview:true});
      return null;
    }
    if (!['scan','overview'].includes(body?.action ?? '') || busy) throw new Error('Project scan unavailable.');
    busy = true;
    try {
      const project = await loadProject(uri, 'health');
      if (!project || await workspaceRoot(uri) !== project.root || !current() || !vscode.workspace.isTrusted) return null;
      const rows = healthRows(project.index);
      const snapshot = {token:randomUUID(),root:project.root,files:rows.map(row=>row.file)};
      if (body.action === 'overview') {
        // Keep Health actions valid when the user explores a project in another tab.
        const active = path.relative(project.root,await realpath(uri.fsPath)).split(path.sep).join('/');
        overview = snapshot;
        const ids = new Map(snapshot.files.map((file,id)=>[file,id]));
        const links = new Map<string,[number,number]>();
        let partial = project.index.partial || project.index.limited;
        outer: for (const [dependency,users] of project.index.users) {
          const from = ids.get(dependency.file);
          for (const user of users) {
            const to = ids.get(user.file);
            if (from === undefined || to === undefined || from === to) continue;
            if (links.size >= 500) { partial = true; break outer; }
            links.set(from + '-' + to, [from,to]);
          }
        }
        return {token:snapshot.token, rows, partial, links:[...links.values()],
          active:ids.has(active) ? active : null, name:path.basename(project.root)};
      }
      report = snapshot;
      return {token:report.token, rows, limited:project.index.limited};
    } finally { busy = false; }
  };
}
