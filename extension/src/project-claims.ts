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
  digest: string;
}
interface ProjectIndex {
  modules: Map<string, string | null>;
  claims: ProjectClaim[];
  users: Map<ProjectClaim, Set<ProjectClaim>>;
  partial: boolean;
}
interface Reference {name: string; module: string; in_notebook: boolean}

function excluded(name: string) {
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

export async function indexProject(root: string, cancelled = () => false): Promise<ProjectIndex> {
  const index: ProjectIndex = {modules:new Map(), claims:[], users:new Map(), partial:false};
  const sources: string[] = [];
  const files = new Map<string, Map<string, ProjectClaim>>();
  const references = new Map<ProjectClaim, Reference[]>();
  let bytes = 0, entries = 0, links = 0;
  const maxBytes = 64 * 1024 * 1024;
  const full = () => entries >= 25000 || bytes >= maxBytes || index.claims.length >= 20000;
  async function read(file: string) {
    if (await realpath(file) !== file) throw new Error('Unavailable project file');
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 16 * 1024 * 1024 || bytes + info.size > maxBytes) {
        throw new Error('Unavailable project file');
      }
      bytes += info.size;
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
  async function notebook(file: string) {
    const absolute = path.join(root, file);
    const record = JSON.parse((await read(absolute.slice(0, -5) + '.glitnir.json')).toString('utf8'));
    if (record?.format !== 'glitnir.project-checks/v2' || !Array.isArray(record.claims)) {
      index.partial = true;
      return;
    }
    const digest = createHash('sha256').update(await read(absolute)).digest('hex');
    const changed = digest !== record.source_sha256;
    if (changed || record.withheld) index.partial = true;
    const local = new Map<string, ProjectClaim>();
    files.set(file, local);
    for (const item of record.claims) {
      if (index.claims.length >= 20000) { index.partial = true; break; }
      if (!item || typeof item.name !== 'string' || !item.name || local.has(item.name) ||
          !Number.isSafeInteger(item.start_line) || item.start_line < 1 || typeof item.status !== 'string') {
        index.partial = true;
        continue;
      }
      const claim = {file, name:item.name, line:item.start_line, status:item.status, digest,
        changed:changed || 'fingerprint' in item};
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
      if (full()) { index.partial = true; return; }
      entries++;
      if (excluded(entry.name)) continue;
      const file = path.join(dir, entry.name);
      try {
        if (entry.isDirectory() && await realpath(file) === file && !await lakeRoot(file)) await visit(file);
        else if (entry.isFile() && entry.name.endsWith('.lean') && entry.name !== 'lakefile.lean') {
          const relative = path.relative(root, file).split(path.sep).join('/');
          sources.push(relative);
          await notebook(relative);
        }
      } catch { index.partial = true; }
    }
  }
  root = await realpath(root);
  await visit(root);
  index.claims.sort((a,b) => a.file.localeCompare(b.file) || a.line - b.line);
  // Lean source roots can lie below the Lake root. Only resolve a unique
  // module suffix, never a short declaration name or a path from JSON.
  const modules = index.modules;
  for (const file of sources) {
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
export function impactMap(index: ProjectIndex, start: ProjectClaim, limit = 240) {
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
  const nodes = shown.map(({claim:{file,name,line,changed},distance}) => ({file,name,line,changed,distance}));
  return {nodes, edges, direct, indirect:hits.length-direct, partial:index.partial,
    omittedNodes:hits.length+1-nodes.length, omittedEdges};
}
