/** Read a single Odin Prover run. Remote receipts never enter notebook check records. */
import {createHash} from 'node:crypto';
import * as path from 'node:path';

import {projectRoot, readSaved} from './project-claims';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const standard = new Set(['propext', 'Classical.choice', 'Quot.sound']);
const production = 'https://api.gimlelabs.com';

export function odinTarget(input: string, development = false) {
  const local = /^(http:\/\/127\.0\.0\.1:([1-9]\d{0,4}))\/v1\/odin\/runs\/([a-f0-9-]+)$/i.exec(input);
  const link = /^https:\/\/app\.gimlelabs\.com\/account\/odin\/([a-f0-9-]+)\/?$/i.exec(input);
  const id = (local?.[3] ?? link?.[1] ?? input).toLowerCase();
  if (!uuid.test(id) || (local && (!development || Number(local[2]) > 65535))) throw new Error('Enter an Odin Prover run UUID.');
  return {id, origin:local?.[1] ?? production};
}

class OdinError extends Error {}
function requireField(value: unknown): asserts value {
  if (!value) throw new OdinError('Odin returned inconsistent run or check data. Refresh to try again.');
}
function record(value: unknown): Record<string, unknown> {
  requireField(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function field(value: unknown, limit: number, pattern?: RegExp): string {
  requireField(typeof value === 'string' && value.length && value.length <= limit &&
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value) && (!pattern || pattern.test(value)));
  return value;
}

async function boundedJson(response: Response) {
  if (response.status === 401 || response.status === 403) throw new OdinError('Gimle denied access. Reconnect with a client API key.');
  if (response.status === 404) throw new OdinError('Run or check unavailable to this account. Check the Prover run ID.');
  if (!response.ok || !response.body) throw new OdinError('Gimle is unavailable. Try again later.');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      requireField(size <= 512 * 1024);
      parts.push(value);
    }
    return record(JSON.parse(Buffer.concat(parts).toString('utf8')));
  } finally { await reader.cancel(); }
}

function projectInfo(value: unknown) {
  if (value === undefined) return;
  const p = record(value);
  return {name:field(p.name,48,/^[\w-]+$/), path:field(p.path,512,/^[^\n\t]+$/), manifest_sha256:field(p.manifest_sha256,64,digest)};
}

// Display only. Odin indents every submitted line by four spaces, including blank
// lines. Recognize only the complete current or legacy wrapper. Never edit or
// verify a notebook using this excerpt.
function proofPreview(block: string, header: string, target: string): string | undefined {
  const lines = block.slice(header.length).split('\n');
  if (lines[0] === '  unfold ' + target) lines.shift();
  if (lines.shift() !== '  exact (' || lines.pop() !== '  )') return;
  if (!lines.length || !lines.every(line => line.startsWith('    '))) return;
  return lines.map(line => line.slice(4)).join('\n') || undefined;
}

interface Attempt {
  agent: string;
  status: string;
  checkId?: string;
  block?: string;
  proofPreview?: string;
  axioms?: string[];
  message?: string;
  verifier?: string;
}

export async function readOdin(target: ReturnType<typeof odinTarget>, key: string, signal: AbortSignal, fetcher = fetch) {
  const get = async (route: string) => {
    try {
      return await boundedJson(await fetcher(target.origin + route, {
        method:'GET', redirect:'error', credentials:'omit', cache:'no-store', signal,
        headers:{Authorization:'Bearer ' + key, Accept:'application/json'},
      }));
    } catch (error) {
      if (error instanceof OdinError) throw error;
      throw new OdinError('Could not read Odin. Check your connection and try again.');
    }
  };
  const account = await get('/v1/me');
  const login = field(account.login,128,/^[^\n\t]+$/);
  const owner = field(account.id,128);
  const run = await get('/v1/odin/runs/' + target.id);
  requireField(run.id === target.id && Array.isArray(run.attempts) && run.attempts.length <= 4);
  const theorem = field(run.theorem,80,/^[a-zA-Z][a-zA-Z0-9_]*$/);
  const proposition = field(run.proposition,3000,/^[^\n]+$/);
  const state = field(run.state,40,/^(queued|running|completed|interrupted|cancelled|timed_out)$/);
  const project = projectInfo(run.project);
  const unfinished = ['interrupted','cancelled','timed_out'].includes(state) ? state : 'waiting';
  const attempts: Attempt[] = [];
  let sourceSha: string | undefined;
  for (const raw of run.attempts) {
    const item = record(raw);
    const agent = field(item.agent,32,/^[\w-]+$/);
    requireField(!attempts.some(a => a.agent === agent));
    if (item.check_id === undefined) {
      requireField(item.failure || state !== 'completed');
      attempts.push({agent, status:item.failure ? field(item.failure,40,/^(no_proof|timed_out|agent_error|project_changed|candidate_too_large)$/) : unfinished});
      continue;
    }
    requireField(!item.failure);
    const checkId = field(item.check_id,36,uuid);
    requireField(!attempts.some(a => a.checkId === checkId));
    const status = field(item.check_status,40,/^(queued|running|interrupted|timed_out|cancelled|checked|rejected|unavailable)$/);
    if (!['checked','rejected','unavailable'].includes(status)) {
      attempts.push({agent,status,checkId});
      continue;
    }
    const check = await get('/v1/glitnir/checks/' + checkId);
    const spec = record(check.check), candidate = record(spec.candidate), receipt = record(check.receipt);
    const source = field(check.source,32000), block = field(candidate.block,32000);
    const targetName = 'gimleOdinTarget_' + target.id.replaceAll('-','');
    const declaration = 'set_option autoImplicit false\ndef ' + targetName + ' : Prop := (' + proposition + ')\n';
    const header = 'theorem ' + theorem + ' : ' + targetName + ' := by\n';
    const prefix = project ? declaration + header : header;
    const line = candidate.insert_after_line;
    requireField(check.id === checkId && check.state === 'completed' && spec.mode === 'candidate' &&
      candidate.theorem === theorem && Number.isSafeInteger(line) && Number(line) > 0 &&
      JSON.stringify(projectInfo(spec.project)) === JSON.stringify(project) &&
      block.startsWith(prefix) && (project ? line === run.insert_after_line : source === declaration && line === 2) &&
      (receipt.theorem === undefined || receipt.theorem === theorem) &&
      receipt.verdict === status && receipt.checker === 'glitnir.headless/v1' &&
      receipt.source_sha256 === sha(source) && (!sourceSha || sourceSha === receipt.source_sha256) &&
      receipt.check_sha256 === sha(JSON.stringify(spec)));
    sourceSha = receipt.source_sha256;
    const axioms = receipt.axioms;
    requireField(axioms === undefined || (Array.isArray(axioms) && axioms.length <= 64));
    const names = axioms?.map(name => field(name,512));
    if (status === 'checked') {
      requireField(receipt.theorem === theorem && receipt.toolchain === 'leanprover/lean4:v4.36.0' &&
        names && names.every(name => standard.has(name)));
      field(receipt.environment_sha256,64,digest);
      field(receipt.proposition_sha256,64,digest);
    }
    attempts.push({agent,status,checkId,block,axioms:names,
      proofPreview:proofPreview(block, prefix, targetName),
      verifier:check.verifier ? field(check.verifier,128) : undefined,
      message:receipt.message ? field(receipt.message,4096) : undefined});
  }
  return {id:target.id,origin:target.origin,owner,login,theorem,proposition,state,attempts,project,sourceSha,readAt:Date.now()};
}

/** Only compare the trusted editor file. A remote path must never select a local file. */
export async function notebookMatch(run: Awaited<ReturnType<typeof readOdin>>, folder: string, file: string) {
  if (!run.project || !run.sourceSha) return false;
  try {
    const root = await projectRoot(folder,file);
    return path.relative(root,file).split(path.sep).join('/') === run.project.path &&
      sha(await readSaved(path.join(root,'lake-manifest.json'))) === run.project.manifest_sha256 &&
      sha(await readSaved(file)) === run.sourceSha;
  } catch { return false; }
}
