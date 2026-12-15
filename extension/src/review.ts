/** A user-selected saved-source comparison point, independent of check status. */
interface ReviewSource {
  project_withheld?: {through_line?: number};
  preview?: {check?: {status: string; through_line?: number; withheld?: {from_line?: number}; source_sha256?: string}};
  sha256: string;
  cells: {index: number; kind: string; start: number; end: number; claim?: string; text: string}[];
  project_claims: {
    name: string; status: string; current: boolean | null; axioms?: unknown[]; uses?: {name: string; module?: string; in_notebook?: boolean}[];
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
  return {
    ...(snapshot.project_withheld ? {project_withheld: {through_line: snapshot.project_withheld.through_line}} : {}),
    ...(check ? {preview: {check: {status: check.status, through_line: check.through_line,
      withheld: check.withheld ? {from_line: check.withheld.from_line} : undefined,
      source_sha256: check.source_sha256}}} : {}),
    sha256: snapshot.sha256,
    cells: snapshot.cells.map(({index, kind, start, end, claim, text}) => ({index, kind, start, end, claim, text})),
    project_claims: snapshot.project_claims.map(record => {
      const {name, status, current, axioms, type_sha256, kernel_statement,
        kernel_statement_shortened, uses_truncated, not_rechecked} = record;
      const uses = record.uses?.map(({name, module, in_notebook}) => ({name, module, in_notebook}));
      return {name, status, current, axioms, uses, type_sha256, kernel_statement,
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

export interface ProtectedTheorem {
  name: string;
  typeHash?: string;
}

export function updateProtection(source: ReviewSource, pins: ProtectedTheorem[],
  action: 'protect' | 'unprotect', name: string): ProtectedTheorem[] {
  const others = pins.filter(pin => pin.name !== name);
  if (action === 'unprotect') return others;
  const claim = source.project_claims.find(record => record.name === name);
  if (!claim || claim.not_rechecked || claim.current === false || !claim.type_sha256) {
    throw new Error('Check this theorem before protecting its statement.');
  }
  if (others.length !== pins.length) return pins;
  return [...pins, {name, typeHash: claim.type_sha256}];
}
