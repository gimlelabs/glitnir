/** Read a single Odin Prover run. Remote receipts never enter notebook check records. */
import {createHash} from 'node:crypto';
import * as path from 'node:path';

import {projectRoot, readSaved} from './project-claims';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const standard = new Set(['propext', 'Classical.choice', 'Quot.sound']);
export const production = 'https://api.gimlelabs.com';

export function odinTarget(input: string, development = false) {
  const local = /^(http:\/\/127\.0\.0\.1:([1-9]\d{0,4}))\/v1\/odin\/runs\/([a-f0-9-]+)$/i.exec(input);
  const link = /^https:\/\/app\.gimlelabs\.com\/account\/odin\/([a-f0-9-]+)\/?$/i.exec(input);
  const id = (local?.[3] ?? link?.[1] ?? input).toLowerCase();
  if (!uuid.test(id) || (local && (!development || Number(local[2]) > 65535))) throw new Error('Enter an Odin Prover run UUID.');
  return {id, origin:local?.[1] ?? production};
}

class OdinError extends Error {}
export class OdinUnavailable extends OdinError {}
export class OdinKeyRejected extends OdinError {}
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

async function boundedJson(response: Response, pool = false): Promise<Record<string,unknown>> {
  if (response.status === 401) throw new OdinKeyRejected('Gimle denied access. Check your client API key.');
  if (response.status === 403) throw new OdinError('Gimle denied access. Reconnect with a client API key.');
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
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
    return pool ? {workers:value} : record(value);
  } finally { await reader.cancel(); }
}

function projectInfo(value: unknown) {
  if (value === undefined) return;
  const p = record(value);
  return {name:field(p.name,48,/^[\w-]+$/), path:field(p.path,512,/^[^\n\t]+$/), manifest_sha256:field(p.manifest_sha256,64,digest)};
}

// Recognize only the complete current or legacy wrapper. The extracted text
// is an untrusted proposal. Only the local checker can authorize a reviewed
// replacement, and the host always derives its range from the saved source.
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

function odinReader(origin:string, key:string, signal:AbortSignal, fetcher:typeof fetch) {
  return async (route: string) => {
    try {
      const response = await fetcher(origin + route, {
        method:'GET', redirect:'error', credentials:'omit', cache:'no-store', signal,
        headers:{Authorization:'Bearer ' + key, Accept:'application/json'},
      });
      if (route === '/v1/odin/runs' && [404,405].includes(response.status)) {
        return {directoryUnavailable:true} as Record<string,unknown>;
      }
      if (route === '/v1/odin/runners' && response.status === 404) {
        throw new OdinError('Runner discovery is unavailable on this version of the Gimle API.');
      }
      if (response.status >= 500) throw new OdinUnavailable('Odin is temporarily unavailable.');
      return await boundedJson(response, route === '/v1/glitnir/workers');
    } catch (error) {
      if (error instanceof OdinError) throw error;
      throw new OdinUnavailable('Could not read Odin. Check your connection and try again.');
    }
  };
}

export async function odinAccount(origin:string, key:string, signal:AbortSignal, fetcher=fetch) {
  const get = odinReader(origin,key,signal,fetcher);
  const account = await get('/v1/me');
  const login = field(account.login,128,/^[^\n\t]+$/);
  const owner = field(account.id,128);
  return {login,owner};
}

/** Recent account summaries are for navigation only, never proof evidence. */
export async function recentOdinRuns(origin:string, key:string, signal:AbortSignal, fetcher=fetch) {
  const get = odinReader(origin,key,signal,fetcher);
  const {runs,directoryUnavailable} = await get('/v1/odin/runs');
  if (directoryUnavailable) return;
  requireField(Array.isArray(runs) && runs.length <= 10);
  const seen = new Set<string>();
  return runs.map(raw => {
    const row = record(raw);
    const id = field(row.id,36,uuid);
    requireField(!seen.has(id));
    seen.add(id);
    const theorem = field(row.theorem,80,/^[a-zA-Z][a-zA-Z0-9_]*$/);
    const status = field(row.proof_status,40,/^(queued|running|checking|verified|no_verified_proof|interrupted|cancelled|timed_out)$/);
    const at = row.submitted_at;
    requireField(at === null || (typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000));
    return {id,theorem,status,at:at === null ? null : at * 1000};
  });
}

export async function readOdin(target: ReturnType<typeof odinTarget>, key: string, signal: AbortSignal, fetcher = fetch) {
  const get = odinReader(target.origin,key,signal,fetcher);
  const {login,owner} = await odinAccount(target.origin,key,signal,fetcher);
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
    const source = field(check.source,project ? 64000 : 32000), block = field(candidate.block,32000);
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
  const pool = attempts.some(a => ['queued','waiting','running'].includes(a.status)) || ['queued','running'].includes(state)
    ? await verificationPool(target.origin,key,signal,fetcher) : undefined;
  return {insertAfter:project ? run.insert_after_line : undefined,pool,id:target.id,origin:target.origin,owner,login,theorem,proposition,state,attempts,project,sourceSha,readAt:Date.now()};
}

/** Only compare the trusted editor file. A remote path must never select a local file. */
export async function notebookMatch(run: Awaited<ReturnType<typeof readOdin>>, folder: string, file: string) {
  if (!run.project || !run.sourceSha) return false;
  try {
    const root = await projectRoot(folder,file);
    return path.relative(root,file).split(path.sep).join('/') === run.project.path &&
      sha(await readSaved(path.join(root,'lake-manifest.json'))) === run.project.manifest_sha256 &&
      sha((await readSaved(file)).toString('utf8').replaceAll('\r\n','\n')) === run.sourceSha;
  } catch { return false; }
}

type GoalSelection = {name:unknown; sha:unknown; line:unknown};

/** Bound the source excerpt before folding whitespace. Keep the original line numbers for Lean. */
export function goalHeader(saved:Buffer, selection:GoalSelection, project=false) {
  const text = saved.toString('utf8').replaceAll('\r\n','\n');
  if (sha(text) !== selection.sha) throw new Error('Notebook changed. Refresh Review first.');
  const unsupported = new Error('Use an arithmetic statement with explicit Nat binders. For local definitions, use a prepared Lake project or copy a handoff with Leave feedback.');
  if (typeof selection.line !== 'number' || !Number.isSafeInteger(selection.line) || selection.line < 1) throw unsupported;
  const lines = text.split('\n');
  const start = selection.line-1;
  let end = start;
  while (end < lines.length && end-start < 64 && !lines[end].includes(':=')) end++;
  if (end >= lines.length || end-start >= 64) throw unsupported;
  const header = lines.slice(start,end+1);
  if (header.slice(1).some(line=>!/^ +\S/.test(line))) throw unsupported;
  const declaration = header.join('\n');
  const signature = declaration.split(':=',1)[0];
  if (signature.length > 4096 || /--|\/-|\r/.test(signature)) throw unsupported;
  const flat = signature.replace(/[ \n]+/g,' ').trimEnd();
  const match = /^(?:theorem|lemma) ([A-Za-z][A-Za-z0-9_]{0,79})(?=[ (:])/.exec(flat);
  if (!match || match[1] !== selection.name) throw unsupported;
  const binders:string[] = [];
  let rest = flat.slice(match[0].length).trimStart();
  while (rest.startsWith('(')) {
    const group = /^\(([a-zA-Z][a-zA-Z0-9_]*(?: [a-zA-Z][a-zA-Z0-9_]*)*) ?: ?Nat\)/.exec(rest);
    if (!group) throw unsupported;
    binders.push(...group[1].split(' '));
    rest = rest.slice(group[0].length).trimStart();
  }
  if (!rest.startsWith(':') || new Set(binders).size !== binders.length) throw unsupported;
  const expression = rest.slice(1).trim();
  const names = new Set(binders);
  if (project) {
    for (let i=0;i<start;i++) {
      const local = /^(?:def|abbrev) +([A-Za-z][A-Za-z0-9_]*)\b/.exec(lines[i]);
      if (local) names.add(local[1]);
    }
  }
  const arithmetic = expression.replace(/\b[A-Za-z][A-Za-z0-9_]*\b/g,name=>names.has(name)?'0':name);
  if (!/^[0-9 ()+*%^=<>≤≥≠∨∧-]+$/.test(arithmetic) || !/[=<>≤≥≠]/.test(arithmetic)) throw unsupported;
  const proposition = binders.length ? '∀ ' + binders.join(' ') + ' : Nat, ' + expression : expression;
  if (proposition.length > 1500) throw unsupported;
  return {theorem:match[1],proposition,binders,declaration,end};
}

/** A prepared runner already has the project. No paths or file bodies come from the webview. */
export async function lakeGoal(folder:string,file:string,selection:GoalSelection) {
  const root = await projectRoot(folder,file);
  const relative = path.relative(root,file).split(path.sep).join('/');
  if (!relative.endsWith('.lean') || relative.length>512 || relative.split('/').length>64 ||
      relative.split('/').some(part=>!part || part==='.' || part==='..') || /[\\:\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(relative)) {
    throw new Error('Use a portable Lean path inside the Lake project.');
  }
  const saved = await readSaved(file);
  if (saved.length>64000) throw new Error('Lake submissions support up to 64,000 bytes.');
  const source = saved.toString('utf8').replaceAll('\r\n','\n');
  if (!Buffer.from(saved.toString('utf8')).equals(saved)) throw new Error('Save the file as UTF-8.');
  field(source,64000);
  const {theorem,proposition} = goalHeader(saved,selection,true);
  const insert_after_line = Number(selection.line)-1;
  if (insert_after_line<1) throw new Error('Lake runs need a line before the theorem.');
  const manifest_sha256 = sha(await readSaved(path.join(root,'lake-manifest.json')));
  return {theorem,proposition,source,path:relative,manifest_sha256,insert_after_line};
}

type LakeContext = {
  project:{name:string;path:string;manifest_sha256:string}; source:string; insert_after_line:number;
};

/** Standalone requests omit all notebook data. */
export function odinGoal(saved:Buffer, selection:GoalSelection) {
  const {theorem,proposition} = goalHeader(saved,selection);
  return {theorem,proposition};
}

export function odinRequest(goal: ReturnType<typeof odinGoal>, options: {agents:unknown; seconds:unknown}, id:string, context?:LakeContext) {
  const agents = typeof options.agents === 'string' ? options.agents.split(',').map(name => name.trim()) : [];
  const seconds = options.seconds;
  if (!agents.length || agents.length > 4 || new Set(agents).size !== agents.length ||
      agents.some(name => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(name))) {
    throw new Error('Enter one to four distinct runner agent names, separated by commas.');
  }
  if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 5 || seconds > 300) {
    throw new Error('Choose 5 to 300 seconds per attempt.');
  }
  return {...(context ? {context}:{}),request_id:id,theorem:goal.theorem,proposition:goal.proposition,agents,attempt_timeout_seconds:seconds};
}

export async function submitOdin(origin:string, key:string, request:ReturnType<typeof odinRequest>, signal:AbortSignal, fetcher=fetch) {
  try {
    const response = await fetcher(origin + '/v1/odin/runs', {
      method:'POST', redirect:'error', credentials:'omit', cache:'no-store', signal,
      headers:{Authorization:'Bearer ' + key, 'Content-Type':'application/json'}, body:JSON.stringify(request),
    });
    const data = await boundedJson(response);
    return field(data.id,36,uuid);
  } catch {
    throw new OdinError('Submission unconfirmed. Check Odin before starting another run. Request ' + request.request_id);
  }
}

/** Recent offers are snapshots. Scheduling matches agent names, never a machine ID. */
export async function odinRunners(origin:string, key:string, signal:AbortSignal, fetcher=fetch, manifest?:string) {
  const get = odinReader(origin,key,signal,fetcher);
  const {runners} = await get('/v1/odin/runners' + (manifest?'?projects=true':''));
  requireField(Array.isArray(runners));
  return runners.flatMap<{name:string;status:string;agents:string[];projectName?:string}>(raw => {
    const runner = record(raw);
    const name = field(runner.name,160,/^[^\n\r\t]+$/);
    const status = field(runner.status,12,/^(connected|busy)$/);
    requireField(Array.isArray(runner.agents) && runner.agents.length >= 1 && runner.agents.length <= 4);
    const agents = runner.agents.map(item => field(item,32,/^[A-Za-z0-9][A-Za-z0-9_-]*$/));
    requireField(new Set(agents).size === agents.length);
    if (!manifest) return [{name,status,agents}];
    const projects = record(runner.projects ?? {});
    return Object.entries(projects).filter(([,hash])=>hash===manifest).map(([alias])=>({
      name,status,agents,projectName:field(alias,48,/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/),
    }));
  }).sort((a,b) => Number(a.status === 'busy') - Number(b.status === 'busy'));
}

/** Pool visibility is optional and must never prevent reading an existing run. */
export async function verificationPool(origin:string,key:string,signal:AbortSignal,fetcher=fetch) {
  try {
    const get = odinReader(origin,key,AbortSignal.any([signal,AbortSignal.timeout(2500)]),fetcher);
    const {workers} = await get('/v1/glitnir/workers');
    requireField(Array.isArray(workers));
    const states = workers.map(raw => {
      const worker = record(raw);
      requireField(typeof worker.headless === 'boolean');
      const status = field(worker.status,32,/^(Ready|Busy|Offline|Legacy|Never connected)$/);
      return worker.headless ? status : undefined;
    });
    return states.includes('Ready') ? 'ready' : states.includes('Busy') ? 'busy' : 'offline';
  } catch { return 'unknown'; }
}
