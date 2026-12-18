import {proofPlan} from './proof-plan';
import type {ReviewPoint} from './review';

type Source = ReviewPoint['source'];
export type ResearchGoal = {name:string; typeHash?:string};

/** Save only an identifier and the statement fingerprint, never a proof verdict. */
export function researchGoal(source:Source,name:unknown):ResearchGoal {
  const match = source.project_claims.filter(row=>row.name === name);
  if (typeof name !== 'string' || !name || match.length !== 1 || !/^[a-f0-9]{64}$/.test(match[0].type_sha256 ?? '') || match[0].not_rechecked || match[0].current === false) {
    throw new Error('Check this theorem before setting it as your goal.');
  }
  return {name,typeHash:match[0].type_sha256};
}

/** Walk toward the closest actionable gap without confusing unrelated admissions with the goal. */
export function researchNext(source:Source,goal:ResearchGoal) {
  const {name,typeHash} = goal;
  const rows = new Map(source.project_claims.map(row=>[row.name,row]));
  const target = rows.get(name);
  if (!target) return {name,state:'missing'};
  if (target.current === false || target.not_rechecked || rows.size !== source.project_claims.length) return {name,state:'stale'};
  if (!typeHash || typeHash !== target.type_sha256) return {name,state:'changed'};
  const plan = new Map(proofPlan(source).map(item=>[item.name,item]));
  const queue = [name];
  const visited = new Set(queue);
  const incomplete = source.preview?.check?.status !== 'checked_snapshot' ||
    source.preview.check.source_sha256 !== source.sha256 || source.preview.check.through_line != null ||
    Boolean(source.preview.check.withheld || source.project_withheld);
  let uncertain = source.preview?.freshness?.status !== 'compared';
  let blocked = false;
  for (const key of queue) {
    const row = rows.get(key);
    if (!row || row.current === false || row.not_rechecked || row.uses_truncated || !row.uses) {
      blocked = true;
      continue;
    }
    const gap = plan.get(key);
    if (gap?.ready) return {name,state:'open',next:key};
    if (row.current !== true) uncertain = true;
    if (row.status !== 'checked' || !row.axioms ||
        row.axioms.some(a=>!['propext','Classical.choice','Quot.sound'].includes((a as {name:string})?.name))) blocked = true;
    for (const use of row.uses) {
      if (use.in_notebook && !visited.has(use.name)) {
        queue.push(use.name);
        visited.add(use.name);
      }
    }
  }
  if (blocked || cyclic(source,visited)) return {name,state:'blocked'};
  if (incomplete) return {name,state:'incomplete'};
  const other = [...plan.keys()].filter(key=>!visited.has(key)).length;
  return {name,state:uncertain ? 'unverified' : 'checked',other};
}

/** Peel off leaves so shared lemmas count once, while cycles remain. */
function cyclic(source:Source,reachable:Set<string>) {
  const edges = new Map<string,string[]>();
  const incoming = new Map([...reachable].map(name=>[name,0]));
  for (const row of source.project_claims) {
    if (!reachable.has(row.name)) continue;
    const uses = (row.uses ?? []).filter(use=>use.in_notebook).map(use=>use.name);
    edges.set(row.name,uses);
    for (const key of uses) incoming.set(key,incoming.get(key)!+1);
  }
  const queue = [...reachable].filter(key=>!incoming.get(key));
  for (const key of queue) {
    for (const next of edges.get(key) ?? []) {
      const remaining = incoming.get(next)!-1;
      incoming.set(next,remaining);
      if (!remaining) queue.push(next);
    }
  }
  return queue.length !== reachable.size;
}
