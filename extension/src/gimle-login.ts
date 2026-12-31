/** Local managed CLI bridge. Never run a workspace command or read shell output. */
import {spawn} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import * as vscode from 'vscode';

import {production} from './odin';

const connect = 'https://app.gimlelabs.com/signin?section=connect';

function cliEnvironment() {
  const home = homedir();
  const env:NodeJS.ProcessEnv = {HOME:home,PATH:'/usr/bin:/bin',GIMLE_API_URL:production,PYTHONNOUSERSITE:'1'};
  for (const name of ['DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR','LANG','TMPDIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return {home,env};
}

/** Probe the managed CLI without reading stdout or starting a device login when signed out. */
export async function existingLogin(signal:AbortSignal) {
  if (signal.aborted || !vscode.workspace.isTrusted || vscode.env.remoteName || process.platform === 'win32') return;
  const {home,env} = cliEnvironment();
  const exists = await new Promise<boolean>(resolve=>{
    const child = spawn(join(home,'.local','bin','gimle'),['whoami'],{
      cwd:home,env,shell:false,stdio:'ignore',signal,
    });
    child.on('error',()=>resolve(false));
    child.on('close',status=>resolve(status===0));
  });
  if (exists && !signal.aborted && vscode.workspace.isTrusted) return readLogin(signal);
}

export async function sharedLogin(signal:AbortSignal):Promise<string|undefined> {
  if (signal.aborted || !vscode.workspace.isTrusted) return;
  if (vscode.env.remoteName || process.platform === 'win32') {
    throw new Error('Shared sign-in needs a local macOS or Linux window. Choose Use an API key here.');
  }
  return vscode.window.withProgress({
    location:vscode.ProgressLocation.Notification, title:'Sign in with Gimle', cancellable:true,
  }, (progress,token)=>readLogin(signal,progress,token));
}

function readLogin(signal:AbortSignal, progress?:vscode.Progress<{message:string}>, token?:vscode.CancellationToken) {
  return new Promise<string|undefined>((resolve,reject)=>{
    const {home,env} = cliEnvironment();
    const child = spawn(join(home,'.local','bin','gimle'),['login','--vscode'],{
      cwd:home,env,shell:false,stdio:['ignore','ignore','ignore','pipe'],
    });
    let buffer='', code='', key='', done=false;
    const finish = (error?:string, result?:string)=>{
      if (done) return;
      done=true;
      signal.removeEventListener('abort',cancel);
      cancellation?.dispose();
      if (child.exitCode===null) child.kill();
      if (error) reject(new Error(error));
      else resolve(result);
    };
    const cancel = ()=>finish();
    const cancellation=token?.onCancellationRequested(cancel);
    signal.addEventListener('abort',cancel,{once:true});
    const failed = 'Could not sign in. Install or update the Gimle CLI from Gimle Setup, then run gimle login or choose Use an API key.';
    child.on('error',()=>finish(failed));
    child.on('close',status=>{
      if (status===0 && key && !buffer) finish(undefined,key);
      else finish(failed);
    });
    const channel=child.stdio[3]!;
    channel.on('error',()=>finish(failed));
    channel.on('data',(bytes:Buffer)=>{
      if (done) return;
      buffer+=bytes.toString('utf8');
      if (buffer.length>128) return finish(failed);
      while (buffer.includes('\n')) {
        const line=buffer.slice(0,buffer.indexOf('\n'));
        buffer=buffer.slice(line.length+1);
        if (!code && !key && /^[A-F0-9]{4}(-[A-F0-9]{4}){2}$/.test(line)) {
          if (!progress) return cancel();
          code=line;
          progress.report({message:'Enter '+code+' in your browser. Never share this code.'});
          const copy='Copy code and open Gimle';
          void Promise.resolve(vscode.window.showInformationMessage('Gimle sign-in code · '+code,{
            modal:true,detail:'Enter this code on the Gimle website within five minutes. Never share it.',
          },copy,'Open Gimle')).then(async choice=>{
            if (done || !choice) return cancel();
            if (choice===copy) await vscode.env.clipboard.writeText(code);
            if (!done && !await vscode.env.openExternal(vscode.Uri.parse(connect))) {
              finish('Could not open Gimle. Run gimle login in a terminal.');
            }
          }).catch(()=>finish(failed));
        } else if (!key && /^gimle_[A-Za-z0-9_-]{43}$/.test(line)) key=line;
        else return finish(failed);
      }
    });
    if (signal.aborted || token?.isCancellationRequested) cancel();
  });
}
