/** On-demand index of saved project checks. No Lean process or persistent cache. */
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, open, opendir, realpath} from 'node:fs/promises';
import * as path from 'node:path';

export interface ProjectClaim {
  file: string;
  name: string;
  line: number;
  status: string;
  changed: boolean;
  intactPrefix?: boolean;
  digest: string;
}
type FileState = 'inputs' | 'saved' | 'stale' | 'partial' | 'failed' | 'missing' | 'unreadable';
interface ProjectIndex {
  coverage: Map<string, FileState>;
  limited: boolean;
  changedInputs: Set<string>;
  modules: Map<string, string | null>;
  claims: ProjectClaim[];
  users: Map<ProjectClaim, Set<ProjectClaim>>;
  partial: boolean;
}
interface Reference {name: string; module: string; in_notebook: boolean}

export function excluded(name: string) {
  return name.startsWith('.') || name === 'node_modules';
}

async function lakeRoot(directory: string): Promise<boolean> {
  for (const name of ['lakefile.toml', 'lakefile.lean']) {
    try { await lstat(path.join(directory, name)); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  return false;
}

/** Never search an ancestor outside the selected workspace. */
export async function projectRoot(folder: string, active?: string): Promise<string> {
  const root = await realpath(folder);
  for (let dir = active ? path.dirname(await realpath(active)) : root; ; dir = path.dirname(dir)) {
    const relative = path.relative(root, dir);
    if (relative.split(path.sep).some(excluded) || path.isAbsolute(relative)) break;
    if (await lakeRoot(dir)) return dir;
    if (dir === root) break;
  }
  throw new Error('Open a Lean file in a Lake project or open its project folder.');
}

export async function readSaved(file: string, remaining = 16 * 1024 * 1024) {
  if (await realpath(file) !== file) throw new Error('Unavailable project file');
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 16 * 1024 * 1024 || info.size > remaining) {
      throw new Error('Unavailable project file');
    }
    const buffer = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < buffer.length) {
      const {bytesRead} = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) throw new Error('Project file changed');
      offset += bytesRead;
    }
    return buffer;
  } finally { await handle.close(); }
}

// Hash each byte at most once in source order. A matching prefix alone cannot
// establish command boundaries or dependency freshness after a file edit.
function prefixMatcher(bytes: Buffer) {
  const source = bytes.includes('\r\n') ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g,'\n')) : bytes;
  const hash = createHash('sha256');
  let line = 0, offset = 0;
  return (end:number, expected:string) => {
    if (!Number.isSafeInteger(end) || end <= line || !/^[a-f0-9]{64}$/.test(expected)) return false;
    let next = offset;
    while (line < end) {
      if (next > source.length) { offset = next; return false; }
      const newline = source.indexOf(10,next);
      next = (newline === -1 ? source.length : newline) + 1;
      line++;
    }
    hash.update(source.subarray(offset,next-1));
    const matches = hash.copy().digest('hex') === expected;
    hash.update(source.subarray(next-1,next));
    offset = next;
    return matches;
  };
}

export async function indexProject(root: string, cancelled = () => false, compareInputs = false): Promise<ProjectIndex> {
  const index: ProjectIndex = {coverage:new Map(), limited:false, changedInputs:new Set(), modules:new Map(), claims:[], users:new Map(), partial:false};
  const digests = new Map<string,string>();
  const files = new Map<string, Map<string, ProjectClaim>>();
  const references = new Map<ProjectClaim, Reference[]>();
  let bytes = 0, entries = 0, links = 0;
  const maxBytes = 64 * 1024 * 1024;
  const full = () => entries >= 25000 || bytes >= maxBytes || index.claims.length >= 20000;
  async function read(file: string) {
    const data = await readSaved(file, maxBytes - bytes);
    bytes += data.length;
    return data;
  }
  async function notebook(file: string) {
    const absolute = path.join(root, file);
    const sidecar = absolute.slice(0, -5) + '.glitnir.json';
    try { await lstat(sidecar); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      index.coverage.set(file, 'missing');
      index.partial = true;
      return;
    }
    const record = JSON.parse((await read(sidecar)).toString('utf8'));
    if (record?.format !== 'glitnir.project-checks/v2' || !Array.isArray(record.claims)) {
      index.partial = true;
      return;
    }
    if (record.source_sha256 === '' && !record.claims.length && !record.withheld) {
      index.coverage.set(file, 'missing');
      index.partial = true;
      return;
    }
    const stop = record.withheld;
    if (!/^[a-f0-9]{64}$/.test(record.source_sha256) ||
        (stop != null && (!Number.isSafeInteger(stop.from_line) || stop.from_line < 1 ||
          (stop.through_line !== undefined && (!Number.isSafeInteger(stop.through_line) || stop.through_line < stop.from_line - 1))))) {
      index.partial = true;
      return;
    }
    const bytes = await read(absolute);
    const raw = createHash('sha256').update(bytes).digest('hex');
    digests.set(file,raw);
    // Glitnir hashes notebook text with LF endings. Input manifests use the raw bytes.
    const digest = bytes.includes('\r\n') ? createHash('sha256').update(bytes.toString('utf8').replace(/\r\n/g,'\n')).digest('hex') : raw;
    const changed = digest !== record.source_sha256;
    if (changed || record.withheld) index.partial = true;
    const prefix = Number.isSafeInteger(stop?.through_line) && stop.from_line === stop.through_line + 1;
    index.coverage.set(file, changed ? 'stale' : !stop ? 'saved' : prefix ? 'partial' : 'failed');
    const local = new Map<string, ProjectClaim>();
    files.set(file, local);
    const matches = changed && compareInputs ? prefixMatcher(bytes) : undefined;
    for (const item of record.claims) {
      if (index.claims.length >= 20000) { index.limited = index.partial = true; break; }
      if (!item || typeof item.name !== 'string' || !item.name || local.has(item.name) ||
          !Number.isSafeInteger(item.start_line) || item.start_line < 1 || typeof item.status !== 'string') {
        index.coverage.set(file, 'unreadable');
        index.partial = true;
        continue;
      }
      const claim: ProjectClaim = {file, name:item.name, line:item.start_line, status:item.status, digest,
        changed:changed || 'fingerprint' in item};
      if (matches && !('fingerprint' in item) && item.end_line >= item.start_line &&
          matches(item.end_line,item.prefix_sha256)) claim.intactPrefix = true;
      index.claims.push(claim);
      local.set(item.name, claim);
      if (claim.changed || item.uses_truncated || !Array.isArray(item.uses)) index.partial = true;
      const uses: Reference[] = [];
      references.set(claim, uses);
      for (const use of Array.isArray(item.uses) ? item.uses : []) {
        if (++links > 100000) { index.partial = true; break; }
        if (typeof use?.name === 'string' && typeof use.module === 'string' && typeof use.in_notebook === 'boolean') uses.push(use);
        else index.partial = true;
      }
    }
  }
  async function visit(dir: string): Promise<void> {
    for await (const entry of await opendir(dir)) {
      if (cancelled()) return;
      if (full()) { index.limited = index.partial = true; return; }
      entries++;
      if (excluded(entry.name)) continue;
      const file = path.join(dir, entry.name);
      try {
        if (entry.isDirectory() && await realpath(file) === file && !await lakeRoot(file)) await visit(file);
        else if (entry.isFile() && entry.name.endsWith('.lean') && entry.name !== 'lakefile.lean') {
          const relative = path.relative(root, file).split(path.sep).join('/');
          index.coverage.set(relative, 'unreadable');
          await notebook(relative);
        }
      } catch { index.partial = true; if (entry.isDirectory()) index.limited = true; }
    }
  }
  // Compare only local Lean files discovered by the bounded walk. Manifest paths
  // are lookup keys, never authority to access files outside the scan.
  async function checkInputs() {
    for (const [file,state] of index.coverage) {
      if (cancelled()) return;
      if (!digests.has(file) || state === 'unreadable') continue;
      if (bytes >= maxBytes) { index.limited = true; break; }
      try {
        const manifest = path.join(root, file.slice(0,-5) + '.glitnir-inputs.json');
        const inputs = JSON.parse((await read(manifest)).toString('utf8'));
        if (inputs?.format !== 'glitnir.checked-inputs/v1' || !Array.isArray(inputs.files)) {
          index.limited = true;
          continue;
        }
        for (const input of inputs.files) {
          if (cancelled()) return;
          if (input?.root !== 'project' || !index.coverage.has(input.path) ||
              !/^[a-f0-9]{64}$/.test(input.digest)) continue;
          if (!digests.has(input.path)) {
            const source = await read(path.join(root,input.path));
            digests.set(input.path,createHash('sha256').update(source).digest('hex'));
          }
          if (digests.get(input.path) !== input.digest) {
            index.changedInputs.add(file);
            if (state === 'saved') index.coverage.set(file, 'inputs');
            break;
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') index.limited = true;
      }
    }
  }
  root = await realpath(root);
  await visit(root);
  if (compareInputs) await checkInputs();
  index.claims.sort((a,b) => a.file.localeCompare(b.file) || a.line - b.line);
  // Lean source roots can lie below the Lake root. Only resolve a unique
  // module suffix, never a short declaration name or a path from JSON.
  const modules = index.modules;
  for (const file of index.coverage.keys()) {
    const parts = file.slice(0,-5).split('/');
    while (parts.length) {
      const key = parts.join('.');
      modules.set(key, modules.has(key) ? null : file);
      parts.shift();
    }
  }
  for (const user of index.claims) {
    for (const use of references.get(user)!) {
      const file = use.in_notebook ? user.file : modules.get(use.module);
      const dependency = file && files.get(file)?.get(use.name);
      if (!dependency) { index.partial = true; continue; }
      if (!index.users.has(dependency)) index.users.set(dependency, new Set());
      index.users.get(dependency)!.add(user);
    }
  }
  return index;
}

/* Coverage counts describe saved results only. We do not infer claims from unchecked source. */
export function healthRows(index: ProjectIndex) {
  const rows = new Map([...index.coverage].map(([file,state]) =>
    [file, {file,state,checked:0,stale:0,review:0,unverified:0}]));
  for (const claim of index.claims) {
    const row = rows.get(claim.file)!;
    if (row.state === 'unreadable') continue;
    if (index.changedInputs.has(claim.file)) row.stale++;
    else if (claim.intactPrefix) row.unverified++;
    else if (claim.changed) row.stale++;
    else if (claim.status === 'checked') row.checked++;
    else row.review++;
  }
  return [...rows.values()].sort((a,b) => a.file.localeCompare(b.file));
}

/** Breadth first traversal gives each affected claim one shortest witness. */
export function dependents(index: ProjectIndex, start: ProjectClaim) {
  const seen = new Set([start]);
  const queue = [{claim:start, distance:0, via:start}];
  for (const {claim, distance} of queue) {
    for (const next of index.users.get(claim) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push({claim:next, distance:distance + 1, via:claim});
    }
  }
  return queue.slice(1);
}

/** Send only the reachable subgraph to Explore. Reserve a shortest path
 * to every displayed dependent before adding alternative connections. */
export function impactMap(index: ProjectIndex, start: ProjectClaim, limit = 240, upstream = false) {
  if (upstream) {
    const users:ProjectIndex['users'] = new Map();
    for (const [dependency,claims] of index.users) {
      for (const claim of claims) {
        if (!users.has(claim)) users.set(claim,new Set());
        users.get(claim)!.add(dependency);
      }
    }
    index = {...index,users};
  }
  const hits = dependents(index, start);
  const direct = hits.filter(hit => hit.distance === 1).length;
  const shown = [{claim:start, distance:0, via:start}, ...hits.slice(0, limit - 1)];
  const ids = new Map(shown.map(({claim}, id) => [claim,id]));
  const edges = shown.slice(1).map(({claim,via}) => [ids.get(via)!, ids.get(claim)!]);
  let omittedEdges = 0;
  for (const [from, id] of ids) {
    for (const user of index.users.get(from) ?? []) {
      const to = ids.get(user);
      if (to === undefined || (to > 0 && shown[to].via === from)) continue;
      if (edges.length < 2400) edges.push([id,to]);
      else omittedEdges++;
    }
  }
  const nodes = shown.map(({claim:{file,name,line,changed,status},distance}) => ({
    file, name, line, changed, distance,
    savedStatus: ['checked', 'admitted', 'assumptions'].includes(status) ? status : null,
  }));
  if (upstream) for (const edge of edges) edge.reverse();
  return {nodes, edges, direct, indirect:hits.length-direct, partial:index.partial,
    omittedNodes:hits.length+1-nodes.length, omittedEdges};
}

export interface RecheckPlan {
  files: {file:string; digest:string}[];
  partial: boolean;
}

/** Start with reachable claims, then respect every known dependency between
 * their files. A breadth-first walk alone can visit a user before its inputs. */
export function recheckPlan(index: ProjectIndex, start: ProjectClaim): RecheckPlan {
  const targets = new Map([[start.file,start.digest]]);
  for (const {claim} of dependents(index,start)) targets.set(claim.file,claim.digest);
  const users = new Map<string, Set<string>>();
  const incoming = new Map<string, number>();
  for (const file of targets.keys()) {
    if (index.coverage.get(file) === 'unreadable') throw new Error('Unreadable checks. Check the notebook individually.');
    users.set(file,new Set());
    incoming.set(file,0);
  }
  for (const [source,claims] of index.users) {
    const edges = users.get(source.file);
    if (!edges) continue;
    for (const {file} of claims) {
      if (!targets.has(file) || source.file === file || edges.has(file)) continue;
      edges.add(file);
      incoming.set(file,incoming.get(file)! + 1);
    }
  }
  const queue = [...targets.keys()].filter(file => !incoming.get(file));
  for (const file of queue) {
    for (const user of users.get(file)!) {
      const remaining = incoming.get(user)! - 1;
      incoming.set(user,remaining);
      if (!remaining) queue.push(user);
    }
  }
  if (queue.length !== targets.size) throw new Error('Saved dependencies form a cycle. Check the notebooks individually.');
  return {files:queue.map(file=>({file,digest:targets.get(file)!})),partial:index.partial};
}
