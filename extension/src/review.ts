import {createHash} from 'node:crypto';

/** A user-selected saved-source comparison point, independent of check status. */
interface ReviewSource {
  project_withheld?: {through_line?: number};
  preview?: {freshness?:{status:string}; check?: {status: string; environment_sha256?:string; through_line?: number; withheld?: {from_line?: number}; source_sha256?: string}};
  sha256: string;
  cells: {index: number; kind: string; start: number; end: number; claim?: string; text: string}[];
  project_claims: {
    name: string; status: string; current: boolean | null; axioms?: unknown[]; uses?: {name: string; module?: string; in_notebook?: boolean}[];
    canonical_type_sha256?: string; statement_environment_sha256?: string;
    type_sha256?: string; kernel_statement?: string; kernel_statement_shortened?: boolean;
    uses_truncated?: boolean; not_rechecked?: boolean;
  }[];
}

export interface ReviewPoint {
  source: ReviewSource;
  history: {at: string; sha256: string}[];
}

export function reviewSource(snapshot: ReviewSource): ReviewSource {
  const check = snapshot.preview?.check;
  const freshness = snapshot.preview?.freshness;
  return {
    ...(snapshot.project_withheld ? {project_withheld: {through_line: snapshot.project_withheld.through_line}} : {}),
    ...(check || freshness ? {preview: {
      freshness:freshness && {status:freshness.status},
      check: check && {status: check.status, environment_sha256:check.environment_sha256, through_line: check.through_line,
      withheld: check.withheld ? {from_line: check.withheld.from_line} : undefined,
      source_sha256: check.source_sha256}}} : {}),
    sha256: snapshot.sha256,
    cells: snapshot.cells.map(({index, kind, start, end, claim, text}) => ({index, kind, start, end, claim, text})),
    project_claims: snapshot.project_claims.map(record => {
      const {name, status, current, axioms, type_sha256, canonical_type_sha256, statement_environment_sha256, kernel_statement,
        kernel_statement_shortened, uses_truncated, not_rechecked} = record;
      const uses = record.uses?.map(({name, module, in_notebook}) => ({name, module, in_notebook}));
      return {name, status, current, axioms, uses, type_sha256, canonical_type_sha256, statement_environment_sha256, kernel_statement,
        kernel_statement_shortened, uses_truncated, not_rechecked};
    }),
  };
}

export function markReviewed(source: ReviewSource, previous?: ReviewPoint): ReviewPoint {
  if (!/^[a-f0-9]{64}$/.test(source.sha256) || Buffer.byteLength(JSON.stringify(source)) > 1_000_000) {
    throw new Error('Review points require a saved notebook under 1 MB including its claim data.');
  }
  const history = [{at: new Date().toISOString(), sha256: source.sha256}, ...(previous?.history ?? [])].slice(0, 20);
  return {source, history};
}

/** Both digests are absent on legacy workspace entries. Never upgrade by name. */
export interface ProtectedTheorem {
  name: string;
  canonical_type_sha256?: string;
  statement_environment_sha256?: string;
}

export function hasIdentity(row: ProtectedTheorem): boolean {
  return [row.canonical_type_sha256, row.statement_environment_sha256]
    .every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value));
}

export function statementIdentity(source: ReviewSource, name: unknown): ProtectedTheorem {
  const matches = source.project_claims.filter(row => row.name === name);
  const claim = matches[0];
  if (typeof name !== 'string' || !name || matches.length !== 1 || claim.not_rechecked ||
      claim.current === false || !hasIdentity(claim)) {
    throw new Error('Check this theorem before selecting its statement.');
  }
  const {canonical_type_sha256, statement_environment_sha256} = claim;
  return {name, canonical_type_sha256, statement_environment_sha256};
}

/** Actions bind the entire displayed observation, including freshness and saved selections. */
export function reviewTokens(current: ReviewSource, previous: ReviewPoint | undefined,
  pins: ProtectedTheorem[], goals: ProtectedTheorem[] = []) {
  const digest = (items: unknown[]) => createHash('sha256').update(JSON.stringify(items)).digest('hex');
  const comparisonId = digest([current, previous?.history]);
  return {comparisonId, token: digest([comparisonId, pins, goals]), goalToken: digest(['goal', comparisonId, pins, goals])};
}

export function updateProtection(source: ReviewSource, pins: ProtectedTheorem[],
  action: 'protect' | 'unprotect', name: string): ProtectedTheorem[] {
  const others = pins.filter(pin => pin.name !== name);
  if (action === 'unprotect') return others;
  const selection = statementIdentity(source, name);
  if (others.length !== pins.length) return pins;
  return [...pins, selection];
}

export type ReviewMarks = [string, string][];

/** Bind each mark to the evidence the reader saw. Unmapped rows use the full saved source. */
export function reviewProgress(source: ReviewSource, saved: ReviewMarks) {
  const cells = new Map(source.cells.filter(cell => cell.claim).map(cell => [cell.claim, cell.text]));
  const claims = new Map(source.project_claims.map(claim => [claim.name, claim]));
  // Hash dependencies before their users without recursing down long proofs.
  const hashes = new Map<string, string>();
  function fingerprint(name: string): string {
    const stack = [name];
    const visiting = new Set<string>();
    while (stack.length) {
      const item = stack[stack.length - 1];
      if (hashes.has(item)) {
        stack.pop();
        continue;
      }
      const claim = claims.get(item);
      const uses = claim?.uses?.filter(use => use.in_notebook).map(use => use.name) ?? [];
      if (!visiting.has(item)) {
        visiting.add(item);
        stack.push(...uses.filter(dep => !visiting.has(dep) && !hashes.has(dep)));
        continue;
      }
      const evidence = [cells.get(item) ?? source.sha256, claim, uses.map(dep => hashes.get(dep) ?? source.sha256)];
      hashes.set(item, createHash('sha256').update(JSON.stringify(evidence)).digest('hex'));
      visiting.delete(item);
      stack.pop();
    }
    return hashes.get(name)!;
  }
  const valid = new Map(saved.filter(([name, hash]) => fingerprint(name) === hash));
  return {
    names: [...valid.keys()],
    update(action: 'mark' | 'unmark', name: string): ReviewMarks {
      if (typeof name !== 'string' || !name || name.length > 4096) throw new Error('Invalid review item.');
      const marks = new Map(valid);
      if (action === 'mark') marks.set(name, fingerprint(name));
      else marks.delete(name);
      const entries = [...marks.entries()];
      if (Buffer.byteLength(JSON.stringify(entries)) > 1_000_000) throw new Error('Review marks exceed 1 MB.');
      return entries;
    },
  };
}
