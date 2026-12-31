/** Explicit sharing from an open Glitnir preview. No background uploads. */
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {realpath} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import {promisify} from 'node:util';
import * as vscode from 'vscode';

import {projectSite, revisionSource} from './claim-link';
import type {Discussion} from './discussion';
import type {GimleWindow, OdinSession} from './odin-session';
import {readSaved} from './project-claims';
import {projects, uploadRevision} from './share-project';

type Notebook = {uri:vscode.Uri; python:string; odin:OdinSession; discussion?:Discussion};
const limit = 4 * 1024 * 1024;

export async function shareNotebook(preview:Notebook|undefined, gimle:GimleWindow, dirty:()=>boolean, announceLogin:()=>void, bind:(discussion:Omit<Discussion,'token'>)=>void) {
  if (!preview || !vscode.workspace.isTrusted) throw new Error('Open a notebook in a trusted Glitnir preview first.');
  if (dirty()) throw new Error('Save your Lean edits before sharing.');
  const file = await realpath(preview.uri.fsPath);
  if (!gimle.current) {
    await preview.odin.handle('signIn',dirname(file),file,dirty);
    announceLogin();
  }
  const session = gimle.current;
  if (!session) return;
  const items = await projects(session);
  if (!items.length) {
    const action = 'Open projects';
    if (await vscode.window.showInformationMessage('Create a private Gimle project, then share again.', action) === action) {
      const web = projectSite(session.origin);
      await vscode.env.openExternal(vscode.Uri.parse(web + '/account/odin/projects'));
    }
    return;
  }
  const project = await vscode.window.showQuickPick(items,{title:'Share a notebook · '+session.account.login,placeHolder:'Choose a private Gimle project'});
  if (!project) return;

  const source = await readSaved(file,limit);
  const digest = createHash('sha256').update(source.toString('utf8').replaceAll('\r\n','\n')).digest('hex');
  const {stdout:raw} = await promisify(execFile)(preview.python,[
    '-I','-B',join(__dirname,'reader.py'),'--revision',file,
  ],{timeout:30000,maxBuffer:limit,encoding:'utf8'}).catch(()=>{
    throw new Error('Could not prepare this notebook. Check the backend and the 4 MiB snapshot limit.');
  });
  const payload = JSON.parse(raw);
  const {snapshot,trace} = payload;
  const repository = await revisionSource(file,source);
  const body = repository ? JSON.stringify({...payload,repository}) : raw;
  if (Buffer.byteLength(body)>limit) throw new Error('This snapshot exceeds 4 MiB.');
  if (snapshot.sha256 !== digest || snapshot.preview.recorded !== true) throw new Error('The saved notebook changed. Try again.');
  const receipt = preview.discussion;
  const previous = receipt?.session===session && receipt.project===project.id ? receipt.revision : undefined;
  const confirm = 'Share revision';
  const choice = await vscode.window.showWarningMessage('Share '+basename(file)+' with '+project.label+'?',{
    modal:true,
    detail:'Private to '+session.account.login+' · '+session.origin+'\nProject '+project.id+'\n\nSend the complete saved source, prose, saved results'+(trace?' and recorded proof goals':'')+
      (repository ? '. Include Git commit '+repository.commit+' and path '+repository.path : '. Snapshot only. No matching Git commit')+
      (previous ? '. Match checked claims against '+previous.slice(0,12)+' by unique name and canonical Lean statement. Access and assignments stay with the original revision' : '')+
      '. The project keeps this snapshot even after you edit the file.\n\nSource '+digest.slice(0,12)+' · '+Math.ceil(Buffer.byteLength(body)/1024)+' KiB',
  },confirm);
  if (choice !== confirm) return;
  if (await realpath(preview.uri.fsPath) !== file) throw new Error('The notebook moved. Open it again.');
  const latest = await readSaved(file,limit);
  if (!source.equals(latest) || dirty() || !vscode.workspace.isTrusted || session !== gimle.current) throw new Error('The notebook or account changed. Share again.');
  let carried = '';
  const link = await uploadRevision(session,project.id,body,fetch,previous,count=>{
    carried = ' · '+count+' discussion'+(count===1?'':'s')+' carried forward';
  });
  if (gimle.current !== session || !vscode.workspace.isTrusted) return;
  bind({session,project:project.id,revision:link.slice(-64),sha:digest,
    names:snapshot.project_claims.map((claim:{name:string})=>claim.name)});
  const open = 'Open in browser';
  const result = await vscode.window.showInformationMessage('Saved to '+project.label+' · Revision '+link.slice(-64,-52)+carried,open,'Copy link');
  if (result === open) await vscode.env.openExternal(vscode.Uri.parse(link));
  if (result === 'Copy link') await vscode.env.clipboard.writeText(link);
}
