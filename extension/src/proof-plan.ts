import {createHash} from 'node:crypto';

import type {Backend} from './backend';
import type {ReviewPoint} from './review';

type Source = ReviewPoint['source'];
const standard = new Set(['propext','Classical.choice','Quot.sound']);

/** Only recorded edges count. Remove checked prerequisites in dependency order.
 * Cycles, missing records and incomplete evidence stay unresolved. */
export function proofPlan(source:Source) {
  const claims = new Map(source.project_claims.map(row=>[row.name,row]));
  const unique = claims.size === source.project_claims.length;
  const waiting = new Map<string,Set<string>>();
  const dependents = new Map<string,string[]>();
  const complete = new Set<string>();
  const checked:string[] = [];
  for (const row of claims.values()) {
    const deps = new Set(row.uses?.filter(use=>use.in_notebook).map(use=>use.name));
    waiting.set(row.name,deps);
    for (const key of deps) {
      if (!dependents.has(key)) dependents.set(key,[]);
      dependents.get(key)!.push(row.name);
    }
    const comparison = source.preview?.freshness?.status;
    if (!unique || (comparison && comparison !== 'compared') || source.project_withheld ||
        row.uses?.some(use=>!use.in_notebook) ||
        (row.current !== true && !(row.status === 'admitted' && row.current === null && comparison === 'compared')) || row.not_rechecked || row.uses_truncated ||
        !row.uses || !row.axioms || row.axioms.some(item=>{
          const name = (item as {name?:string})?.name;
          return !name || (!standard.has(name) && !(row.status === 'admitted' && name === 'sorryAx'));
        })) continue;
    complete.add(row.name);
    if (!deps.size && row.status === 'checked') checked.push(row.name);
  }
  for (const key of checked) {
    for (const next of dependents.get(key) ?? []) {
      const remaining = waiting.get(next)!;
      remaining.delete(key);
      if (!remaining.size && complete.has(next) && claims.get(next)?.status === 'checked') checked.push(next);
    }
  }
  return [...claims.values()].filter(row=>row.status === 'admitted').map(row=>{
    const pending = [...waiting.get(row.name)!];
    return {name:row.name,ready:complete.has(row.name) && !pending.length,waiting:pending,
      unblocks:dependents.get(row.name)?.length ?? 0};
  });
}

export function planToken(source:Source) {
  return createHash('sha256').update(JSON.stringify([source.sha256,source.project_claims,source.preview,source.project_withheld])).digest('hex');
}

/** Background comparisons are delivered once, so a second reader may see checking. */
export async function planSnapshot(backend:Pick<Backend,'request'>,signal?:AbortSignal) {
  const end = Date.now()+(signal ? 30000 : 8000);
  for (;;) {
    signal?.throwIfAborted();
    const response = await backend.request('/api/notebook');
    const data = response.json;
    if (response.status !== 200 || data?.preview?.freshness?.status !== 'checking' || Date.now() >= end) return response;
    // Review binds its baseline and protection tokens to every claim, even with no admissions.
    if (signal && !data.project_claims?.some((row:{status:string})=>row.status === 'admitted')) return response;
    await new Promise(resolve=>setTimeout(resolve,300));
  }
}
