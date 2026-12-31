import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';

import {localProof} from './odin-local';
import {hasIdentity, type ProtectedTheorem} from './review';

export const digest = (value:string) => createHash('sha256').update(value).digest('hex');
export type ProofEdit = ReturnType<typeof proofEdit>;
type Axiom = {name:string; module:string|null};
type Claim = {
  axioms:Axiom[]; dependencies:string[];
  name:string; status:string; canonical:string; key:string; typeHash:string; start:number; end:number; uses:string[];
};
export type Observation = {sha:string; snapshot:string; environment:string; claims:Claim[]};

/** Keep the local declaration and its binder. Refuse ambiguous tactic layouts. */
export function proofEdit(run:Parameters<typeof localProof>[0], checkId:unknown, saved:Buffer, sha:unknown) {
  const {goal:{theorem,binders,declaration,end},index,original} = localProof(run,checkId,saved,sha);
  const before = saved.toString().replaceAll('\r\n','\n');
  const lines = before.split('\n');
  if (!/^:= +by *$/.test(declaration.slice(declaration.indexOf(':='))) || lines[end+1] !== '  sorry') {
    throw new Error('Automatic review replaces only a single sorry indented two spaces after “:= by”. Compare this proof manually in Source.');
  }
  const [by,...steps] = original.split('\n');
  const introduced:string[] = [];
  while (steps[0]?.startsWith('  intro ')) introduced.push(...steps.shift()!.slice(8).split(' '));
  const binder = binders.join(' ');
  if (by !== 'by' || !steps.length) {
    throw new Error('Automatic review needs a tactic proof starting with “by” on its own line. Try proof locally or adapt it in Source.');
  }
  if (introduced.join(' ') !== binder) {
    throw new Error((binder ? 'Expected “intro ' + binder + '” in declaration order.' : 'The theorem has no matching arguments for intro.') +
      ' Check the argument names and adapt the proof manually in Source.');
  }
  if (steps.some(step=>/\b(?:sorry|admit|axiom)\b/.test(step))) {
    throw new Error('The proof contains an admission or axiom. Ask for a complete proof before applying it.');
  }
  if (steps.some(step => !/^  (?:rw|have|rcases|rfl|omega|decide|simp|exact|apply|norm_num)\b[ a-zA-Z0-9_.,()[\]:+*%^=<>≤≥≠∨∧|;-]*$/u.test(step) ||
        /--|\b(?:unsafe|run_tac|native_decide|by_elab)\b/.test(step))) {
    throw new Error('This tactic or indentation is outside the supported arithmetic subset. Choose Try proof locally and inspect the proof in Source.');
  }
  const replacement = steps.join('\n');
  lines[end+1] = replacement;
  return {theorem, before, after:lines.join('\n'), line:end+2, start:index+1, declaration, original, binder, replacement};
}

async function requestObservation(identityOnly:boolean,python:string,file:string,env:NodeJS.ProcessEnv,signal:AbortSignal,
  saved:string, line=0, replacement='') {
  const sha = digest(saved);
  const output = await new Promise<string>((resolve,reject)=>{
    signal.throwIfAborted();
    let force:NodeJS.Timeout|undefined;
    let writeFailed = false;
    const child = execFile(python,['-I','-B','-m','glitnir.service.proof_review',file],
      {maxBuffer:16*1024*1024,
        env:{...env,GLITNIR_EXECUTION_BACKEND:'local',GLITNIR_UNSANDBOXED:'0'}},(error,out)=>{
        clearTimeout(deadline);
        clearTimeout(force);
        signal.removeEventListener('abort',cancel);
        if (signal.aborted) reject(new Error('Local check stopped.'));
        else if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(new Error('The local proof report exceeds the 16 MiB review limit.'));
        } else if (error || writeFailed || force) reject(new Error('Local review stopped. Check the matching Glitnir backend is installed.'));
        else resolve(out);
      });
    // Wait for the checker to release the Lean slot and its snapshot before retry.
    const cancel = ()=>{
      if (force) return;
      force = setTimeout(()=>child.kill('SIGKILL'),5000);
      child.kill('SIGTERM');
    };
    const deadline = setTimeout(cancel,300000);
    signal.addEventListener('abort',cancel,{once:true});
    child.stdin?.on('error',()=>{writeFailed = true;});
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
        Array.isArray(c.uses) && c.uses.every(name=>typeof name==='string') &&
        Array.isArray(c.dependencies) && c.dependencies.every(dep=>typeof dep==='string') &&
        Array.isArray(c.axioms) && c.axioms.every(a=>typeof a.name==='string' && (a.module===null || typeof a.module==='string')) && ['checked','admitted','assumptions'].includes(c.status))) {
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

/** Include the module so a shadowed name cannot disguise a new axiom. */
export function axiomKey(axioms:Axiom[]) {
  return JSON.stringify(axioms.map(a=>[a.module,a.name]).sort());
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
  for (const pin of pins) {
    const {name, canonical_type_sha256, statement_environment_sha256} = pin;
    const original = old.get(name), proposal = next.get(name);
    if (!hasIdentity(pin) || !original || proposal?.status !== 'checked' ||
        statement_environment_sha256 !== before.environment || statement_environment_sha256 !== after.environment ||
        canonical_type_sha256 !== digest(original.canonical) || canonical_type_sha256 !== digest(proposal.canonical)) {
      issues.push('Protected theorem failed · ' + name);
    }
  }
  const remaining:string[] = [];
  let improved = 0;
  for (const [name,c] of old) {
    const current = next.get(name);
    if (!c.canonical || current?.canonical !== c.canonical) issues.push('Statement changed or missing · ' + name);
    if (current?.status === 'checked') {
      if (c.status === 'admitted') improved++;
      if (current.uses.some(dep=>next.get(dep)?.status==='admitted')) issues.push('Depends on an admission · ' + name);
      continue;
    }
    // Only the single reviewed proof is edited. Unfinished work outside
    // both dependency chains must retain identical kernel evidence.
    if (!impact.has(name) && !protectedNames.has(name) && c.status === 'admitted' &&
        current?.status === 'admitted' && current.typeHash === c.typeHash &&
        Array.isArray(c.dependencies) && c.dependencies.includes('sorryAx') && !c.dependencies.includes(edit.theorem) &&
        JSON.stringify(c.dependencies) === JSON.stringify(current.dependencies) &&
        Array.isArray(c.axioms) && Array.isArray(current.axioms) && c.axioms.some(a=>a.name==='sorryAx') &&
        axiomKey(c.axioms) === axiomKey(current.axioms) && JSON.stringify(c.uses) === JSON.stringify(current.uses)) {
      remaining.push(name);
    } else issues.push('Requires a complete proof · ' + name);
  }
  const rows = [...new Set([...impact.keys(),...protectedNames,...remaining.slice(0,5)])].map(name=>({
    name,depth:impact.get(name),protected:protectedNames.has(name),
    before:old.get(name)?.status ?? 'missing',after:next.get(name)?.status ?? 'missing',
  }));
  return {rows,issues,improved,remaining,checked:after.claims.filter(c=>c.status==='checked').length,helpers:proposed?.uses ?? [],count:old.size,protectedCount:pins.length};
}
