/** Native review controls. The webview never supplies revisions, file paths or commands. */
import {randomUUID} from 'node:crypto';
import * as vscode from 'vscode';

import {baselines, Change, compareProject} from './project-changes';

type Run = (work:()=>Promise<void>)=>Promise<void>;
type Baseline = {sha:string; description:string};
const storage = 'glitnir.reviewedProjectChanges';
const reviewedKeys = (state:vscode.Memento) => new Set(state.get<string[]>(storage,[]));

// Memento has no change event. Keep open diff controls in sync with picker actions.
const reviewListeners = new Set<()=>void>();

async function mark(state:vscode.Memento,key:string,reviewed:boolean) {
  const keys = reviewedKeys(state);
  if (reviewed) keys.add(key); else keys.delete(key);
  await state.update(storage,[...keys].slice(-1000));
  for (const refresh of reviewListeners) refresh();
}

function summary(rows:Change[],limited:boolean) {
  const regressions = rows.reduce((n,row)=>n+row.regressions.length,0);
  const pending = rows.filter(row=>row.comparison==='recheck').length;
  const unavailable = rows.filter(row=>row.comparison==='unavailable').length;
  return [
    limited && 'Incomplete scan',
    (regressions || !(limited || pending || unavailable)) && regressions+' saved regression'+(regressions===1?'':'s'),
    pending && pending+(pending===1?' file needs recheck':' files need recheck'),
    unavailable && unavailable+(unavailable===1?' file':' files')+' without comparison',
  ].filter(Boolean).join(' · ');
}

// The diff can stay open long after the scan ends. Keep actions local to its snapshot.
function diffActions(scheme:string,key:string,state:vscode.Memento,resume:(markAs?:boolean)=>Promise<void>) {
  const resources:vscode.Disposable[] = [];
  const active = ()=>vscode.window.activeTextEditor?.document.uri.scheme===scheme;
  function button(id:string,label:string,action:()=>Promise<void>) {
    const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left,100);
    item.text = label;
    item.command = scheme+'.'+id;
    resources.push(item,vscode.commands.registerCommand(item.command,()=>active() && action()));
    return item;
  }
  const back = button('back','Back to changes',()=>resume());
  let reviewed = reviewedKeys(state).has(key);
  const toggle = key ? button('mark','',()=>resume(!reviewed)) : undefined;
  function refresh() {
    reviewed = reviewedKeys(state).has(key);
    if (toggle) toggle.text = reviewed ? 'Mark unreviewed' : 'Mark reviewed';
    if (active()) { back.show(); toggle?.show(); }
    else { back.hide(); toggle?.hide(); }
  }
  reviewListeners.add(refresh);
  resources.push(vscode.window.onDidChangeActiveTextEditor(refresh),
    vscode.window.tabGroups.onDidChangeTabs(({closed})=>{
      const matches = (tab:vscode.Tab)=>tab.input instanceof vscode.TabInputTextDiff && tab.input.modified.scheme===scheme;
      if (closed.some(matches) && !vscode.window.tabGroups.all.some(group=>group.tabs.some(matches))) {
        reviewListeners.delete(refresh);
        for (const resource of resources) resource.dispose();
      }
    }));
  refresh();
}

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
  return scheme;
}

export async function reviewProject(root:string, state:vscode.Memento, valid:()=>Promise<boolean>, run:Run) {
  const choices = await baselines(root).catch(()=>{throw new Error('Open a Git project with local commits to compare changes.');});
  const selected = await vscode.window.showQuickPick(choices.map(item=>({...item,description:item.sha.slice(0,10)})),{
    title:'Compare saved project with a local branch or recent commit', matchOnDescription:true,
  });
  if (selected) await showChanges(root,state,valid,run,selected);
}

async function showChanges(root:string,state:vscode.Memento,valid:()=>Promise<boolean>,run:Run,selected:Baseline) {
  if (!await valid()) return;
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
  const headline = summary(rows,limited);
  while (await valid()) {
    const reviewed = reviewedKeys(state);
    const count = rows.filter(row=>reviewed.has(row.key)).length;
    const picked = await vscode.window.showQuickPick(rows.map(row=>({
      label:row.file,
      description:[reviewed.has(row.key)?'Reviewed':'',row.kind,
        row.regressions.length && row.regressions.length+' regression'+(row.regressions.length===1?'':'s'),
        row.comparison==='recheck' && 'Needs recheck',
        row.comparison==='unavailable' && 'No comparison'].filter(Boolean).join(' · '),
      detail:row.regressions.slice(0,2).join(' · ') || row.details[0], row,
    })),{
      title:headline+' · '+count+'/'+rows.length+' reviewed · '+selected.description,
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
      const scheme = await showDiff(row,selected.description);
      attachReview(scheme,row.key,root,state,valid,run,selected);
      return;
    }
    if (choice.action==='toggle') await mark(state,row.key,!reviewed.has(row.key));
  }
}

// Avoid retaining the report and its source strings while the editor is open.
function attachReview(scheme:string,key:string,root:string,state:vscode.Memento,valid:()=>Promise<boolean>,run:Run,selected:Baseline) {
  diffActions(scheme,key,state,markAs=>run(async ()=>{
    if (!await valid()) throw new Error('Reopen Project changes from the current notebook.');
    if (key && markAs!==undefined) await mark(state,key,markAs);
    await showChanges(root,state,valid,run,selected);
  }));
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
