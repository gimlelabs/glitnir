/** Snapshot only the saved Lake inputs. Never evaluate a Lake file to discover sources. */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { indexProject, readSaved } from './project-claims';

export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const limit = 16 * 1024 * 1024;
type Session = { origin: string; key: string };

export async function captureProject(root: string) {
  const index = await indexProject(root, () => false, true);
  if (index.limited || !index.coverage.size || index.coverage.size > 256)
    throw Error('Choose a Lake project with 1–256 Lean files within the project scan limits.');
  let remaining = limit;
  async function text(file: string, optional = false) {
    try {
      const bytes = await readSaved(join(root, file), remaining);
      remaining -= bytes.length;
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (error) {
      if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw Error('Cannot read ' + file + '. Check saved files, links and the 16 MiB limit.');
    }
  }
  const config: Record<string, string> = {};
  config['lean-toolchain'] = await text('lean-toolchain');
  config['lake-manifest.json'] = await text('lake-manifest.json');
  const lake = await text('lakefile.toml', true);
  if (lake) config['lakefile.toml'] = lake;
  else config['lakefile.lean'] = await text('lakefile.lean');
  const files = [];
  for (const path of [...index.coverage.keys()].sort()) {
    const source = (await text(path)).replaceAll('\r\n', '\n');
    const hash = digest(source);
    const saved = JSON.parse((await text(path.slice(0, -5) + '.glitnir.json', true)) || 'null');
    const matched =
      saved?.format === 'glitnir.project-checks/v2' &&
      saved.source_sha256 === hash &&
      Array.isArray(saved.claims);
    const claims = matched
      ? saved.claims.map((c: any) => ({
          name: c.name,
          start: c.start_line,
          end: c.end_line,
          status: c.status,
          canonical: c.canonical_type_sha256 ?? null,
          uses: (c.uses ?? []).map((u: any) => {
            const local = u.in_notebook ? path : index.modules.get(u.module);
            return (local ? local.slice(0, -5).replaceAll('/', '.') : u.module) + ':' + u.name;
          }),
          axioms: (c.axioms ?? []).map((a: any) => a.name),
        }))
      : [];
    const partial =
      index.changedInputs.has(path) ||
      !matched ||
      !!saved.withheld ||
      saved.claims.some((c: any) => c.uses_truncated || c.fingerprint || !Array.isArray(c.uses));
    files.push({ path, source, digest: hash, claims, partial });
  }
  return { files, config };
}

export async function projectRequest(session: Session, id: string, version = '', body?: string) {
  if (!/^[a-f0-9-]{36}$/.test(id) || (version && !/^[a-f0-9]{64}$/.test(version)))
    throw Error('Invalid project revision.');
  if (body && Buffer.byteLength(body) > limit) throw Error('Project exceeds 16 MiB.');
  const response = await fetch(
    session.origin + '/v1/odin/projects/' + id + '/versions' + (version ? '/' + version : ''),
    {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + session.key, 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    },
  );
  if (response.status === 422 && body)
    throw Error(
      'Check the saved project and claim records. For a proof proposal, change one existing tactic proof and keep statements and Lake inputs unchanged.',
    );
  if (!response.ok)
    throw Error(
      'Cannot access project versions (' + response.status + '). Check your account and project inputs.',
    );
  const raw = await response.text();
  if (version && digest(raw) !== version) throw Error('Revision digest mismatch.');
  const result = JSON.parse(raw);
  if (body && result.id !== digest(body)) throw Error('Unexpected upload receipt.');
  return result;
}

/** Fetch only projects with explicit revision invitations. */
export async function invitations(session: Session) {
  const response = await fetch(session.origin + '/v1/odin/shared-versions', {
    headers: { Authorization: 'Bearer ' + session.key },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404) return [];
  if (!response.ok) throw Error('Could not load shared revisions.');
  const rows: { id: string; name: string }[] = await response.json();
  return rows
    .filter(
      (r) =>
        /^[a-f0-9-]{36}$/.test(r.id) &&
        typeof r.name === 'string' &&
        !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(r.name),
    )
    .map((r) => ({ id: r.id, label: r.name.replaceAll('$', '＄'), description: 'Shared with me · ' + r.id }));
}

const field = /^[^\x00-\x1f\u202a-\u202e\u2066-\u2069]{1,1024}$/;

/** Validate every operation that can dispatch an agent or spend a worker allowance. */
export function researchConsent(action: Record<string, unknown>): string | undefined {
  const { op, budget, alias, agents, claim, path, reader, job } = action;
  const valid = (value: unknown) => typeof value === 'string' && field.test(value);
  switch (op) {
    case 'proof':
    case 'study': {
      if (
        !valid(claim) ||
        !valid(path) ||
        typeof alias !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(alias) ||
        !Array.isArray(agents) ||
        !agents.every(valid) ||
        (op === 'proof'
          ? agents.length !== 1 || budget !== 1
          : typeof budget !== 'number' ||
            !Number.isInteger(budget) ||
            budget < 3 ||
            budget > 16 ||
            ![['codex'], ['codex', 'claude']].some(
              (group) => JSON.stringify(group) === JSON.stringify(agents),
            ))
      )
        throw Error('Invalid Odin request.');
      return (
        'Send the saved Lean file to Odin and its configured runners. Agent costs may apply.\n' +
        path +
        ' · ' +
        claim +
        '\nLake project ' +
        alias +
        ' · ' +
        agents.join(', ') +
        '\nProof attempts · ' +
        budget +
        (op === 'study' ? ' plus research turns' : '')
      );
    }
    case 'allowance':
      if (
        !valid(reader) ||
        typeof budget !== 'number' ||
        !Number.isInteger(budget) ||
        budget < 0 ||
        budget > 20
      )
        throw Error('Invalid verification allowance.');
      return (
        'Set the verification allowance on your personal workers to ' + budget + ' for reader ' + reader + '.'
      );
    case 'resume':
      if (!valid(job)) throw Error('Invalid study.');
      return 'Continue study ' + job + ' for one more round within its proof budget. Agent costs may apply.';
    case 'verify':
      return 'Submit this revision and its project inputs to the project owner’s enrolled verification worker.';
    case 'read':
    case 'private':
    case 'note':
    case 'link':
    case 'grant':
    case 'revoke':
    case 'accept':
    case 'reject':
    case 'protect':
    case 'stage':
    case 'cancel':
    case 'evidence':
      return;
    default:
      throw Error('Unknown revision operation.');
  }
}

/** Only explicit validation feedback can cross the webview boundary. */
export class RevisionInputError extends Error {}

/** Send a bounded revision action without exposing the client key to the webview. */
export async function collaborate(
  session: Session,
  id: string,
  version: string,
  action: Record<string, unknown>,
) {
  if (!/^[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9]{64}$/.test(version)) throw Error('Invalid revision');
  const response = await fetch(
    session.origin + '/v1/odin/projects/' + id + '/versions/' + version + '/collaboration',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + session.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(action),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    },
  );
  if ([409, 422].includes(response.status)) {
    const { detail } = await response.json();
    if (typeof detail === 'string') throw new RevisionInputError(detail.slice(0, 250));
  }
  if (!response.ok) throw Error('Check revision access.');
  return response.json();
}
