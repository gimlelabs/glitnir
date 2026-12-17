import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';

import {goalHeader, readOdin} from './odin';

type Run = Awaited<ReturnType<typeof readOdin>>;
const digest = (data:Buffer|string) => createHash('sha256').update(data).digest('hex');

/** Reconstruct only a goal we could submit ourselves. Never use a remote path or insertion point. */
export function localProof(run:Run, checkId:unknown, saved:Buffer, sha:unknown) {
  const attempt = run.attempts.find(a => a.checkId && a.checkId === checkId);
  if (attempt?.status !== 'checked' || !attempt.proofPreview) {
    throw new Error('Choose a worker-checked proof.');
  }
  saved = Buffer.from(saved.toString('utf8').replaceAll('\r\n','\n'));
  if (digest(saved) !== sha) throw new Error('Notebook changed. Refresh Review first.');
  const {theorem} = run;
  const declaration = new RegExp('^(?:theorem|lemma) +' + theorem + '(?=[ (:]|$)');
  const lines = saved.toString('utf8').split(/\r?\n/);
  const index = lines.findIndex(line => declaration.test(line));
  if (index < 1 || lines.some((line,i) => i > index && declaration.test(line))) {
    throw new Error('Local trials need one matching declaration after the first line.');
  }
  if (run.project && (run.sourceSha !== sha || run.insertAfter !== index)) {
    throw new Error('The saved file or insertion point differs from this Lake run.');
  }
  const goal = goalHeader(saved,{name:theorem,line:index+1,sha},Boolean(run.project));
  if (goal.proposition !== run.proposition) throw new Error('The saved goal differs from this run.');
  return {goal,index,original:attempt.proofPreview};
}

export function localCandidate(run:Run, checkId:unknown, saved:Buffer, sha:unknown) {
  const {goal,index,original} = localProof(run,checkId,saved,sha);
  return {theorem:goal.theorem,insert_after_line:index,block:'theorem ' + goal.theorem + ' : ' + goal.proposition + ' := ' + original};
}

/** Run the installed backend's sandboxed candidate check without writing notebook records. */
export async function tryCandidate(python:string, file:string, source_sha256:string,
  candidate:ReturnType<typeof localCandidate>, signal:AbortSignal, env:NodeJS.ProcessEnv = process.env) {
  const stdout = await new Promise<string>((resolve,reject) => {
    const child = execFile(python,['-I','-B','-m','glitnir.service.headless',file],
      {signal,timeout:300000,maxBuffer:1024*1024,
        env:{...env,GLITNIR_EXECUTION_BACKEND:'local',GLITNIR_UNSANDBOXED:'0'}},(error,out) => {
        if (error) reject(new Error('Local check stopped or unavailable. Check your Glitnir setup.'));
        else resolve(out);
      });
    child.stdin?.on('error',()=>reject(new Error('Cannot send proof to the local checker.')));
    child.stdin?.end(JSON.stringify({source_sha256,candidate}));
  });
  const reply = JSON.parse(stdout);
  if (reply.schema !== 'glitnir.headless/v1' || reply.mode !== 'candidate' ||
      reply.source_sha256 !== source_sha256 || reply.candidate_sha256 !== digest(candidate.block) ||
      reply.theorem !== candidate.theorem || reply.insert_after_line !== candidate.insert_after_line) {
    throw new Error('Unexpected local check result.');
  }
  const {status,message} = reply.result;
  if (status === 'checked') return {passed:true, message:'Checked with the saved lines before this theorem. No edits made.'};
  const reason = status === 'rejected' ? 'Rejected locally. ' : 'Local check unavailable. ';
  return {passed:false, message:reason + String(message).slice(0,512)};
}
