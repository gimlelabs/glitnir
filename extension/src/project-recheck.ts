/** Run one whole-file check in a dedicated server, using the preview protocol. */
import {setTimeout as delay} from 'node:timers/promises';

import {axiomKey, digest as hashText, type Observation} from './proof-review';
import type {Backend} from './backend';
import type {RecheckPlan} from './project-claims';

/** Impact already names a single notebook. Confirm batches in their actual run order. */
export function recheckConfirmation(plan: RecheckPlan, page = 0) {
  const count = plan.files.length;
  if (count === 1) return;
  const start = page * 10;
  const order = plan.files.slice(start,start+10).map(({file},i) => `${start+i+1}. ${file}`);
  const detail = [
    ...order,
    '',
    'Checks saved files in order and stops at the first failure. Rebuild changed imports first.',
    ...(plan.partial ? ['Saved dependencies are incomplete. Other notebooks may need checking.'] : []),
  ].join('\n');
  return {title:`Recheck ${count} notebooks?`, detail, more:start+order.length < count};
}

export async function checkSaved(server: Pick<Backend,'request'>, digest: string, guard: () => void, expected?: Observation) {
  async function snapshot() {
    guard();
    const {status,json} = await server.request('/api/notebook');
    guard();
    if (status !== 200 || json?.error || json?.preview?.project?.kind !== 'lake' ||
        json.preview.mode !== 'project' || json.preview.lean?.supported === false) {
      throw new Error('This notebook is unavailable for a Lake check.');
    }
    if (json.sha256 !== digest) throw new Error('Saved source changed. Refresh Project health or reopen the impact graph.');
    return json.preview.check;
  }
  await snapshot();
  guard();
  const reply = await server.request('/api/project/check','POST',JSON.stringify({sha256:digest}));
  if (reply.status !== 202) throw new Error(reply.json?.error || 'Check could not start.');
  for (;;) {
    const result = await snapshot();
    if (result?.status === 'running') { await delay(500); continue; }
    if (result?.status !== 'checked_snapshot' || result.source_sha256 !== digest ||
        result.withheld || result.through_line != null || result.message?.includes('Results could not be saved')) {
      throw new Error(result?.withheld?.message || result?.message || 'Check did not complete.');
    }
    if (expected && (result.environment_sha256 !== expected.snapshot ||
        !Array.isArray(result.theorems) || result.theorems.length !== expected.claims.length ||
        expected.claims.some(({name,status,key,typeHash,start,end,uses,axioms},i)=>{
          const claim = result.theorems[i];
          return claim?.name !== name || claim.status !== status || claim.proposition_sha256 !== key ||
            (axioms && (!Array.isArray(claim.axioms) || axiomKey(axioms) !== axiomKey(claim.axioms))) ||
            typeof claim.type !== 'string' || hashText(claim.type) !== typeHash ||
            claim.start_line !== start || claim.end_line !== end || claim.uses_truncated ||
            !Array.isArray(claim.uses) || JSON.stringify(uses) !== JSON.stringify(
              claim.uses.filter((u:{in_notebook:boolean})=>u.in_notebook).map((u:{name:string})=>u.name));
        }))) {
      throw new Error('Saved check did not match the reviewed project snapshot.');
    }
    return result.message?.includes('Results were saved, but') ? String(result.message) : undefined;
  }
}

/** One owned server at a time. Never advance on a cancelled or incomplete check. */
export async function runChecks(
  files: {file:string;digest:string}[],
  start: (file:string) => Promise<Pick<Backend,'request'|'close'>>,
  guard: () => void,
  completed: (file:string,warning?:string) => void,
) {
  for (const {file,digest} of files) {
    guard();
    const server = await start(file);
    let warning;
    try { warning = await checkSaved(server,digest,guard); }
    finally { await server.close(); }
    completed(file,warning);
    guard();
  }
}
