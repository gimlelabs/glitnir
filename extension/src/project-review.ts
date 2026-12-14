/** Native review controls. The webview never supplies revisions, file paths or commands. */
import {randomUUID} from 'node:crypto';
import * as vscode from 'vscode';

import {baselines, Change, compareProject} from './project-changes';

async function showDiff(row:Change, base:string) {
  const scheme = 'glitnir-changes-'+randomUUID();
  const left = vscode.Uri.from({scheme,path:'/baseline/'+row.file});
  const right = vscode.Uri.from({scheme,path:'/saved/'+row.file});
  const provider = vscode.workspace.registerTextDocumentContentProvider(scheme,{
    provideTextDocumentContent:uri=>uri.path===left.path ? row.before : row.after,
  });
  try {
    await vscode.commands.executeCommand('vscode.diff',left,right,row.file+' · '+base+' ↔ saved snapshot');
  } finally { provider.dispose(); }
}

export async function reviewProject(root:string, state:vscode.Memento, valid:()=>Promise<boolean>) {
  const choices = await baselines(root).catch(()=>{throw new Error('Open a Git project with local commits to compare changes.');});
  const selected = await vscode.window.showQuickPick(choices.map(item=>({...item,description:item.sha.slice(0,10)})),{
    title:'Compare saved project with a local branch or recent commit', matchOnDescription:true,
  });
  if (!selected || !await valid()) return;
  const report = await vscode.window.withProgress({
    title:'Comparing saved Lean files',location:vscode.ProgressLocation.Notification,cancellable:true,
  },async (_,token)=>{
    const result = await compareProject(root,selected.sha,()=>token.isCancellationRequested);
    return token.isCancellationRequested ? undefined : result;
  });
  if (!report || !await valid()) return;
  const {rows,limited} = report;
  if (!rows.length) {
    if (limited) void vscode.window.showWarningMessage('Comparison incomplete. No changes found in the files compared.');
    else void vscode.window.showInformationMessage('No saved Lean files or check records changed.');
    return;
  }
  const storage = 'glitnir.reviewedProjectChanges';
  const regressions = rows.reduce((n,row)=>n+row.regressions.length,0);
  while (await valid()) {
    const reviewed = new Set(state.get<string[]>(storage,[]));
    const count = rows.filter(row=>reviewed.has(row.key)).length;
    const picked = await vscode.window.showQuickPick(rows.map(row=>({
      label:row.file,
      description:[reviewed.has(row.key)?'Reviewed':'',row.kind,row.regressions.length?'Regression':''].filter(Boolean).join(' · '),
      detail:row.regressions[0] ?? row.details[0], row,
    })),{
      title:(limited?'Incomplete scan · ':'')+selected.description+' · '+regressions+' saved regressions · '+count+'/'+rows.length+' reviewed',
      placeHolder:'Saved snapshots only. Unsaved edits and dependency freshness are unverified.',
      matchOnDescription:true,matchOnDetail:true,
    });
    if (!picked || !await valid()) return;
    const row = picked.row;
    const actions = [
      ...(row.before!==row.after || row.kind==='Removed' || row.kind==='Added' ? [{label:'View source diff',action:'diff'}] : []),
      ...(row.key ? [{label:reviewed.has(row.key)?'Mark unreviewed':'Mark reviewed',action:'toggle'}] : []),
      ...row.regressions.map(label=>({label,description:'Previously checked',action:'back'})),
      ...row.details.map(label=>({label,action:'back'})),
    ];
    const choice = await vscode.window.showQuickPick(actions,{title:row.file+' · '+row.kind,placeHolder:'Saved claim changes · Esc to return'});
    if (!choice || !await valid()) continue;
    if (choice.action==='diff') {
      await showDiff(row,selected.description);
      const toggle = reviewed.has(row.key) ? 'Mark unreviewed' : 'Mark reviewed';
      const next = await vscode.window.showInformationMessage(row.file+' · saved snapshot',
        ...(row.key ? [toggle] : []),'Back to changes');
      if (!next || !await valid()) return;
      if (next !== toggle) continue;
    } else if (choice.action!=='toggle') continue;
    const keys = new Set(state.get<string[]>(storage,[]));
    if (reviewed.has(row.key)) keys.delete(row.key); else keys.add(row.key);
    await state.update(storage,[...keys].slice(-1000));
  }
}

export async function buildProject(root:string,valid:()=>Promise<boolean>) {
  const accepted = await vscode.window.showWarningMessage('Run lake build in this project?',{
    modal:true,detail:root+'\n\nThis runs project code locally outside the checker sandbox, may download dependencies and updates build files. Wait for the task to finish before rechecking proofs.',
  },'Run lake build');
  if (!accepted || !await valid()) return;
  const task = new vscode.Task({type:'glitnir-build'},vscode.TaskScope.Workspace,'Build project','Glitnir',
    new vscode.ProcessExecution('lake',['build'],{cwd:root}));
  await vscode.tasks.executeTask(task);
}
