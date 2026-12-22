/** A project inbox uses only threads returned by the authenticated server. */
import {randomUUID} from 'node:crypto';
import * as vscode from 'vscode';
import {Discussion, discussionList, requestDiscussion} from './discussion';
import type {GimleWindow} from './odin-session';

export async function projectInbox(gimle:GimleWindow, panels:Set<vscode.WebviewPanel>, pickers:Set<vscode.CancellationTokenSource>) {
  const session = gimle.current;
  if (!session || !vscode.workspace.isTrusted) return;
  const response = await fetch(session.origin+'/v1/odin/discussion-projects',{
    headers:{Authorization:'Bearer '+session.key},redirect:'error',signal:AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error();
  const projects:{id:string;name:string|null;example:string|null}[] = await response.json();
  if (gimle.current !== session) return;
  if (!projects.length) {
    await vscode.window.showInformationMessage('No notebooks shared with you or projects of your own yet.');
    return;
  }
  const picker = new vscode.CancellationTokenSource();
  pickers.add(picker);
  const choice = await Promise.resolve(vscode.window.showQuickPick(projects.map(item=>({
    label:item.name?.replaceAll('$','＄') || 'Shared project · '+item.id.slice(0,8),
    description:item.example?.replaceAll('$','＄') || item.id, id:item.id,
  })),{title:'Project discussions · '+session.account.login,placeHolder:'Choose a Gimle project',ignoreFocusOut:true},picker.token)).finally(()=>{pickers.delete(picker);picker.dispose();});
  if (!choice || gimle.current!==session || !vscode.workspace.isTrusted) return;
  const media = vscode.Uri.joinPath(vscode.Uri.file(__dirname),'media');
  const panel = vscode.window.createWebviewPanel('glitnir.discussions','Discussions · '+choice.label,vscode.ViewColumn.Active,
    {enableScripts:true,localResourceRoots:[media],retainContextWhenHidden:true});
  panels.add(panel);
  const web = panel.webview;
  const valid = () => panels.has(panel) && gimle.current===session && vscode.workspace.isTrusted;
  panel.onDidDispose(()=>panels.delete(panel));
  const resource = (file:string)=>web.asWebviewUri(vscode.Uri.joinPath(media,file));
  const nonce = randomUUID();
  let targets = new Map<string,Discussion>();
  let prior = new Map<string,Discussion>();
  let active:Discussion|undefined;
  web.onDidReceiveMessage(async message=>{
    if (!valid()) { panel.dispose(); return; }
    const {id,kind,body}=message;
    if (!Number.isSafeInteger(id)) return;
    try {
      let result;
      if (kind==='list') {
        result = await discussionList(session,choice.id,body.view,body.page);
        const next = new Map<string,Discussion>();
        for (const row of result.items) {
          const key = row.revision+'/'+row.idx;
          row.token = targets.get(key)?.token ?? randomUUID();
          const names:string[] = [];
          names[row.idx]=row.claim;
          next.set(key,{project:choice.id,revision:row.revision,sha:'',token:row.token,names,session});
        }
        prior = targets;
        targets = next;
        result.project = choice.id;
        result.login = session.account.login;
      } else if (kind==='open' && active && body.token===active.token) {
        const site = session.origin==='https://api.gimlelabs.com' ? 'https://app.gimlelabs.com' : session.origin;
        if (!active.names[body.index] || !Number.isSafeInteger(body.index)) throw new Error();
        result = await vscode.env.openExternal(vscode.Uri.parse(site+'/account/odin/projects/'+choice.id+'/notebooks/'+active.revision+'#claim-'+body.index));
      } else if (kind==='thread') {
        const target = active && active.token===body.token ? active : targets.get(body.revision+'/'+body.index) ?? prior.get(body.revision+'/'+body.index);
        if (!target || target.token!==body.token) throw new Error();
        active = target;
        result = await requestDiscussion(target,session,body);
      } else return;
      if (valid()) void web.postMessage({id,result});
    } catch (error) {
      if (valid() && error instanceof Error && error.message==='Access lost') { panel.dispose(); return; }
      if (valid()) void web.postMessage({id,error:true});
    }
  });
  web.html = `<!doctype html><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${web.cspSource}">
  <link rel="stylesheet" href="${resource('preview.css')}"><link rel="stylesheet" href="${resource('inbox.css')}">
  <body><main id="inbox"><div id="project"></div><h1>Discussions</h1>
  <nav aria-label="Discussion filters"><button data-view="unread">Unread</button><button data-view="open">Open</button><button data-view="resolved">Resolved</button><button data-view="mentions">Mentions</button><button data-view="assigned">Assigned to me</button></nav>
  <p role="status" id="status"></p><section id="rows"></section>
  <footer><button id="prev" hidden>Previous</button><button id="next" hidden>Next</button></footer></main>
  <script nonce="${nonce}" src="${resource('discussion.js')}"></script>
  <script nonce="${nonce}" src="${resource('inbox.js')}"></script></body>`;
}
