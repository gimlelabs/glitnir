import {proofPlan} from './proof-plan';
import {hasIdentity, statementIdentity, type ProtectedTheorem, type ReviewPoint} from './review';

type Source = ReviewPoint['source'];
type Row = Source['project_claims'][number];
export type ResearchGoal = ProtectedTheorem;
export const researchGoal = statementIdentity;

export function loadGoals(saved?: ResearchGoal[], legacy?: ResearchGoal): ResearchGoal[] {
  // A deliberately emptied collection must never resurrect the old focus.
  return saved ?? (legacy ? [legacy] : []);
}

export function updateGoals(source: Source, goals: ResearchGoal[],
  action: 'goal' | 'updateGoal' | 'prioritizeGoal' | 'clearGoal', name: string) {
  const index = goals.findIndex(goal => goal.name === name);
  if (typeof name !== 'string' || (action === 'goal') !== (index === -1)) {
    throw new Error('Tracked goals changed. Refresh Review first.');
  }
  const next = goals.slice();
  if (action === 'goal') next.push(researchGoal(source, name));
  else if (action === 'updateGoal') next[index] = researchGoal(source, name);
  else if (action === 'prioritizeGoal') next.unshift(...next.splice(index, 1));
  else next.splice(index, 1);
  if (Buffer.byteLength(JSON.stringify(next)) > 1_000_000) throw new Error('Tracked goals exceed 1 MB.');
  return next;
}

type Evidence = {
  name: string;
  kind: 'checked' | 'gap' | 'blocked' | 'unknown';
  via?: string;
};
const standard = new Set(['propext', 'Classical.choice', 'Quot.sound']);

/** Index saved evidence once. A trace explains a recorded result, never authorizes proof work. */
export function researchOverview(source: Source, goals: ResearchGoal[], plan = proofPlan(source)) {
  const rows = new Map(source.project_claims.map(row => [row.name, row]));
  const unique = rows.size === source.project_claims.length;
  const claims: Evidence[] = source.project_claims.map(({name}) => ({name, kind:'unknown'}));
  const evidence = new Map(claims.map(item => [item.name, item]));
  const dependents = new Map<string, string[]>();
  const pending = new Map<string, number>();
  const uncertain = new Set<string>();
  const checked: string[] = [];
  const gaps: string[] = [];
  const admitted = new Set<string>();

  function record(name: string) {
    const item = evidence.get(name)!;
    if (admitted.has(name)) {
      // An imported admission may explain sorryAx without a local gap.
      if (rows.get(name)!.uses!.some(edge => !edge.in_notebook)) return;
      item.kind = 'gap';
      gaps.push(name);
    } else {
      item.kind = 'checked';
      checked.push(name);
    }
  }

  for (const row of rows.values()) {
    const {name, uses} = row;
    if (!unique || row.current === false || row.not_rechecked || !uses || row.uses_truncated || !row.axioms) continue;
    const axioms = row.axioms.map(a => (a as {name?: string})?.name);
    if (row.status === 'admitted' && axioms.includes('sorryAx')) admitted.add(name);
    else if (row.status !== 'checked' || axioms.some(a => !a || !standard.has(a))) continue;
    if (row.current !== true) uncertain.add(name);
    const local = new Set(uses.filter(edge => edge.in_notebook).map(edge => edge.name));
    for (const dependency of local) {
      if (!dependents.has(dependency)) dependents.set(dependency, []);
      dependents.get(dependency)!.push(name);
    }
    pending.set(name, local.size);
    if (!local.size) record(name);
  }
  // Peel off checked leaves. Cycles, missing claims and unknown evidence never complete.
  for (const name of checked) {
    for (const user of dependents.get(name) ?? []) {
      if (uncertain.has(name)) uncertain.add(user);
      const left = pending.get(user)! - 1;
      pending.set(user, left);
      if (!left) record(user);
    }
  }
  // One multi-source BFS. Only send the next edge, even for thousands of goals.
  for (const name of gaps) {
    for (const user of dependents.get(name) ?? []) {
      const item = evidence.get(user)!;
      if (!admitted.has(user) || item.kind !== 'unknown') continue;
      item.kind = 'blocked';
      item.via = name;
      gaps.push(user);
    }
  }

  const check = source.preview?.check;
  const incomplete = check?.status !== 'checked_snapshot' || check.source_sha256 !== source.sha256 ||
    check.through_line != null || Boolean(check.withheld || source.project_withheld);
  const ready = new Set(plan.filter(item => item.ready).map(item => item.name));
  function status(goal: ResearchGoal) {
    const {name} = goal;
    const target = rows.get(name);
    if (!target) return {name, state:'missing'};
    if (!unique || target.current === false || target.not_rechecked) return {name, state:'stale'};
    if (!hasIdentity(goal) || !hasIdentity(target)) return {name, state:'reselect'};
    if (goal.canonical_type_sha256 !== target.canonical_type_sha256) return {name, state:'changed', reason:'statement'};
    if (goal.statement_environment_sha256 !== target.statement_environment_sha256) return {name, state:'changed', reason:'environment'};
    if (evidence.get(name)?.kind !== 'checked') {
      const next = nearestReady(rows, ready, name);
      return next ? {name, state:'open', next} : {name, state:'blocked'};
    }
    if (incomplete) return {name, state:'incomplete'};
    const verified = source.preview?.freshness?.status === 'compared' && !uncertain.has(name);
    return {name, state:verified ? 'checked' : 'unverified', other:plan.length};
  }
  return {claims, goals:goals.map(status)};
}

/** Readiness is governed by proofPlan, which has stricter requirements than the graph. */
function nearestReady(rows: Map<string, Row>, ready: Set<string>, name: string) {
  if (!ready.size) return;
  const queue = new Set([name]);
  for (const key of queue) {
    const row = rows.get(key);
    if (!row || row.current === false || row.not_rechecked || row.uses_truncated || !row.uses) continue;
    if (ready.has(key)) return key;
    for (const edge of row.uses) if (edge.in_notebook) queue.add(edge.name);
  }
}

export function researchNext(source: Source, goal: ResearchGoal) {
  return researchOverview(source, [goal]).goals[0];
}

/** Project only display evidence into Explore, never a proof assignment or workspace identity. */
export function goalGraph(source: Source, goals: ResearchGoal[]) {
  if (!goals.length) return;
  const {claims, goals: tracked} = researchOverview(source, goals, []);
  const check = source.preview?.check;
  // A reopened notebook can have saved records and no check in this process.
  const saved = !check;
  const incomplete = Boolean(source.project_withheld || check && (check.status !== 'checked_snapshot' ||
    check.source_sha256 !== source.sha256 || check.through_line != null || check.withheld));
  const rows = new Map(source.project_claims.map(row => [row.name, row]));
  const kinds = new Map(claims.map(item => [item.name,item.kind]));
  const counts = new Map<string,number>();
  // Count each goal once per gap, even if several paths converge on it.
  // Bound work on dense files. Never present a partial ranking as complete.
  let budget = 200_000;
  for (const goal of tracked) {
    if (incomplete || goal.state !== 'blocked') continue;
    const visit = new Set([goal.name]);
    for (const name of visit) {
      if (kinds.get(name) === 'gap') counts.set(name, (counts.get(name) ?? 0) + 1);
      if (kinds.get(name) !== 'blocked') continue;
      for (const edge of rows.get(name)?.uses ?? []) {
        if (--budget < 0) return {claims, goals:tracked, gaps:[], saved, incomplete, limited:true};
        if (edge.in_notebook) visit.add(edge.name);
      }
    }
  }
  const gaps = [...counts].map(([name,count]) => ({name,count})).sort((a,b) => b.count - a.count);
  return {claims, goals:tracked, gaps, saved, incomplete};
}
