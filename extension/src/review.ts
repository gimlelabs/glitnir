/** A user-selected saved-source comparison point, independent of check status. */
interface ReviewSource {
  sha256: string;
  cells: {index: number; kind: string; start: number; end: number; claim?: string; text: string}[];
  project_claims: {
    name: string; status: string; current: boolean | null; axioms?: unknown[]; uses?: {name: string; module?: string}[];
    type_sha256?: string; kernel_statement?: string; kernel_statement_shortened?: boolean;
    uses_truncated?: boolean; not_rechecked?: boolean;
  }[];
}

export interface ReviewPoint {
  source: ReviewSource;
  history: {at: string; sha256: string}[];
}

export function reviewSource(snapshot: ReviewSource): ReviewSource {
  return {
    sha256: snapshot.sha256,
    cells: snapshot.cells.map(({index, kind, start, end, claim, text}) => ({index, kind, start, end, claim, text})),
    project_claims: snapshot.project_claims.map(record => {
      const {name, status, current, axioms, type_sha256, kernel_statement,
        kernel_statement_shortened, uses_truncated, not_rechecked} = record;
      const uses = record.uses?.map(({name, module}) => ({name, module}));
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
