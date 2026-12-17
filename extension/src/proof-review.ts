import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';

import {localProof} from './odin-local';
import type {ProtectedTheorem} from './review';

export const digest = (value:string) => createHash('sha256').update(value).digest('hex');
export type ProofEdit = ReturnType<typeof proofEdit>;
type Claim = {
  name:string; status:string; canonical:string; key:string; typeHash:string; start:number; end:number; uses:string[];
};
export type Observation = {sha:string; snapshot:string; environment:string; claims:Claim[]};

/** Keep the local declaration and its binder. Refuse ambiguous tactic layouts. */
export function proofEdit(run:Parameters<typeof localProof>[0], checkId:unknown, saved:Buffer, sha:unknown) {
  const {goal:{theorem,binders,declaration,end},index,original} = localProof(run,checkId,saved,sha);
  const before = saved.toString().replaceAll('\r\n','\n');
  const lines = before.split('\n');
  if (!/^:= +by *$/.test(declaration.slice(declaration.indexOf(':='))) || lines[end+1] !== '  sorry') {
    throw new Error('Review needs a theorem ending in “:= by” followed by a single indented sorry.');
  }
  const [by,...steps] = original.split('\n');
  const introduced:string[] = [];
  while (steps[0]?.startsWith('  intro ')) introduced.push(...steps.shift()!.slice(8).split(' '));
  const binder = binders.join(' ');
  if (by !== 'by' || introduced.join(' ') !== binder || !steps.length ||
      steps.some(step => !/^  (?:rw|have|rcases|rfl|omega|decide|simp|exact|apply|norm_num)\b[ a-zA-Z0-9_.,()[\]:+*%^=<>≤≥≠∨∧|;-]*$/u.test(step) ||
        /--|\b(?:sorry|admit|axiom|unsafe|run_tac|native_decide|by_elab)\b/.test(step))) {
    throw new Error('This proof needs manual review. Only simple arithmetic tactics with matching binders can be applied.');
  }
  const replacement = steps.join('\n');
  lines[end+1] = replacement;
  return {theorem, before, after:lines.join('\n'), line:end+2, start:index+1, declaration, original, binder, replacement};
}

async function requestObservation(identityOnly:boolean,python:string,file:string,env:NodeJS.ProcessEnv,signal:AbortSignal,
  saved:string, line=0, replacement='') {
  const sha = digest(saved);
  const output = await new Promise<string>((resolve,reject)=>{
    const child = execFile(python,['-I','-B','-m','glitnir.service.proof_review',file],
      {signal,timeout:300000,maxBuffer:16*1024*1024,
        env:{...env,GLITNIR_EXECUTION_BACKEND:'local',GLITNIR_UNSANDBOXED:'0'}},(error,out)=>{
        if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(new Error('The local proof report exceeds the 16 MiB review limit.'));
        } else if (error) reject(new Error('Local review stopped. Check the matching Glitnir backend is installed.'));
        else resolve(out);
      });
    child.stdin?.on('error',reject);
    child.stdin?.end(JSON.stringify({sha,line,replacement,identityOnly}));
  });
  const result = JSON.parse(output);
  if (result.error) throw new Error(String(result.error));
  const hash = (value:unknown)=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
  if (!hash(result.environment) || !hash(result.snapshot) || !hash(result.sha)) {
    throw new Error('Incomplete snapshot identity. Review again.');
  }
  if (identityOnly) return result;
  if (!Array.isArray(result.claims) ||
      !result.claims.every((c:Claim)=>typeof c.canonical==='string' && c.canonical.length > 0 &&
        c.key===digest(result.snapshot+'\0'+c.canonical) && hash(c.typeHash) && typeof c.name==='string' &&
        Array.isArray(c.uses) && ['checked','admitted','assumptions'].includes(c.status))) {
    throw new Error('Incomplete Lean evidence. Review again.');
  }
  return result;
}

type Inputs = [python:string,file:string,env:NodeJS.ProcessEnv,signal:AbortSignal,
  saved:string,line?:number,replacement?:string];

export function observe(...args:Inputs):Promise<Observation> {
  return requestObservation(false,...args);
}

export function identity(...args:Inputs):Promise<Omit<Observation,'claims'>> {
  return requestObservation(true,...args);
}

/** The saved Lake snapshot also includes the new on-disk source. Bind the reviewed
 * expressions to that identity for comparison with the independent saved check. */
export function expectedSaved(reviewed:Observation, saved:Omit<Observation,'claims'>):Observation {
  if (saved.sha !== reviewed.sha || saved.environment !== reviewed.environment) {
    throw new Error('The saved proof or project differs from the proposal.');
  }
  return {...saved,claims:reviewed.claims.map(c=>({...c,key:digest(saved.snapshot+'\0'+c.canonical)}))};
}

/** Impact is explanatory. Every statement and every pin is checked, even off-path. */
export function compareProof(edit:ProofEdit, before:Observation, after:Observation, pins:ProtectedTheorem[]) {
  const issues:string[] = [];
  if (before.sha !== digest(edit.before) || after.sha !== digest(edit.after) ||
      !before.environment || before.environment !== after.environment) issues.push('Notebook or project inputs changed.');
  const old = new Map(before.claims.map(c=>[c.name,c]));
  const next = new Map(after.claims.map(c=>[c.name,c]));
  const target = old.get(edit.theorem);
  const proposed = next.get(edit.theorem);
  if (target?.status !== 'admitted' || target.start !== edit.start || target.end !== edit.line ||
      proposed?.start !== target.start || proposed.end !== edit.line + edit.replacement.split('\n').length-1) {
    issues.push('Lean could not confirm the exact admitted proof range.');
  }
  if (old.size !== before.claims.length || next.size !== after.claims.length || old.size !== next.size) {
    issues.push('The claim list changed or contains duplicates.');
  }
  const users = new Map<string,Set<string>>();
  for (const claim of [...before.claims,...after.claims]) {
    for (const name of claim.uses) {
      if (!users.has(name)) users.set(name,new Set());
      users.get(name)!.add(claim.name);
    }
  }
  const impact = new Map([[edit.theorem,0]]);
  for (const [name,depth] of impact) {
    for (const user of users.get(name) ?? []) if (!impact.has(user)) impact.set(user,depth+1);
  }
  const protectedNames = new Set(pins.map(p=>p.name));
  for (const {name,typeHash} of pins) {
    if (!typeHash || old.get(name)?.typeHash !== typeHash || next.get(name)?.typeHash !== typeHash ||
        next.get(name)?.status !== 'checked') issues.push('Protected theorem failed · ' + name);
  }
  for (const [name,c] of old) {
    const current = next.get(name);
    if (!c.canonical || current?.canonical !== c.canonical) issues.push('Statement changed or missing · ' + name);
    if (current?.status !== 'checked') issues.push('Requires a complete proof · ' + name);
  }
  const rows = [...new Set([...impact.keys(),...protectedNames])].map(name=>({
    name,depth:impact.get(name),protected:protectedNames.has(name),
    before:old.get(name)?.status ?? 'missing',after:next.get(name)?.status ?? 'missing',
  }));
  return {rows,issues,helpers:proposed?.uses ?? [],count:old.size,protectedCount:pins.length};
}
