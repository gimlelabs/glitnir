/** Compare local snapshots without checking out revisions or invoking Git filters. */
import {createHash} from 'node:crypto';
import * as path from 'node:path';

import {gitRead} from './git-history';
import {excluded, indexProject, readSaved} from './project-claims';

const revision = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const digest = (text:string) => createHash('sha256').update(text).digest('hex');
const normalize = (text:string) => text.replace(/\r\n/g,'\n');

export async function baselines(root:string) {
  const branches = await gitRead(root,['for-each-ref','--count=100','--format=%(objectname)%00%(refname)','refs/heads']);
  const commits = await gitRead(root,['log','-30','--format=%H%x00%s']);
  const parse = (text:string) => text.trimEnd().split('\n').map(line=>{
    const [sha,label] = line.split('\0');
    return {sha,label:label || '(no subject)'};
  }).filter(item=>revision.test(item.sha) && item.label);
  const recent = parse(commits);
  return [
    ...recent.slice(0,1).map(item=>({...item,label:'HEAD · '+item.label})),
    ...parse(branches).map(item=>({...item,label:item.label.replace(/^refs\/heads\//,'')})),
    ...recent.slice(1),
  ];
}

function statuses(source:string, record:string | undefined) {
  if (!record) return;
  try {
    const data = JSON.parse(record);
    if (data.format !== 'glitnir.project-checks/v2' || data.withheld != null ||
        data.source_sha256 !== digest(normalize(source)) || !Array.isArray(data.claims)) return;
    const results = new Map<string,string>();
    for (const claim of data.claims) {
      if (typeof claim.name !== 'string' || !claim.name || results.has(claim.name) ||
          !Number.isSafeInteger(claim.start_line) || claim.start_line < 1 ||
          !['checked','admitted','assumptions'].includes(claim.status)) return;
      results.set(claim.name,claim.example ? 'anonymous example' : 'fingerprint' in claim ? 'unverified' : claim.status);
    }
    return results;
  } catch { return; }
}

export interface Change {
  file:string;
  kind:string;
  key:string;
  before:string;
  after:string;
  comparison:'comparable'|'recheck'|'unavailable';
  regressions:string[];
  details:string[];
}

function compare(file:string, key:string, oldText?:string, newText?:string, oldRecord?:string, newRecord?:string): Change {
  const before = oldText ?? '', after = newText ?? '';
  const kind = oldText === undefined ? 'Added' : newText === undefined ? 'Removed' :
    before !== after ? 'Source changed' : 'Results changed';
  const previous = statuses(before,oldRecord), current = statuses(after,newRecord);
  const regressions:string[] = [], details:string[] = [];
  if (previous && current) {
    for (const [name,status] of previous) {
      const next = current.get(name);
      if (status==='anonymous example' || next==='anonymous example') {
        details.push('Anonymous example · not compared');
        continue;
      }
      if (status === next) continue;
      if (status === 'checked' && (next === 'admitted' || next === 'assumptions')) {
        regressions.push(name+' → '+next);
      } else details.push(name+' · '+status+' → '+(next ?? 'no result'));
    }
    for (const [name,status] of current) if (!previous.has(name)) details.push(name+' · new · '+status);
    if (!details.length && !regressions.length) details.push('Saved claim statuses unchanged');
  } else details.push('No comparable checks · missing, incomplete or outdated results');
  const verified = (results:Map<string,string> | undefined) => results && ![...results.values()].includes('unverified');
  const comparison = !verified(previous) || newText===undefined || !key ? 'unavailable' :
    verified(current) ? 'comparable' : 'recheck';
  return {file,key,kind,before,after,comparison,regressions,details};
}

async function trackedFiles(root:string, sha:string) {
  const listing = await gitRead(root,['ls-tree','-r','-z',sha,'--','.']);
  const files = new Map<string,string>();
  const nested = new Set<string>();
  for (const entry of listing.split('\0')) {
    if (!entry) continue;
    const [mode,type,id] = entry.slice(0,entry.indexOf('\t')).split(' ');
    const file = entry.slice(entry.indexOf('\t')+1);
    if (file.split('/').includes('') || file.includes('\uFFFD') || /[\\\x00-\x1f]/.test(file)) throw new Error('Unsupported Git filename.');
    if (file.split('/').some(excluded)) continue;
    if (/\/lakefile\.(lean|toml)$/.test(file)) nested.add(path.posix.dirname(file));
    if (type === 'blob' && mode.startsWith('100') && revision.test(id)) files.set(file,id);
  }
  for (const file of files.keys()) {
    for (let dir=path.posix.dirname(file);dir!=='.';dir=path.posix.dirname(dir)) {
      if (nested.has(dir)) { files.delete(file); break; }
    }
  }
  return files;
}

/** Only current index entries authorize filesystem reads. Git paths are lookup keys. */
export async function compareProject(root:string, sha:string, cancelled:()=>boolean) {
  if (!revision.test(sha)) throw new Error('Select a local commit.');
  const tracked = await trackedFiles(root,sha);
  const index = await indexProject(root,cancelled);
  const names = new Set([...index.coverage.keys(), ...[...tracked.keys()].filter(file=>
    file.endsWith('.lean') && path.posix.basename(file)!=='lakefile.lean')]);
  const rows:Change[] = [];
  let remaining = 32 * 1024 * 1024, reads = 0, limited = index.limited;
  async function pair(file:string, present:boolean) {
    const id = tracked.get(file);
    let bytes:Buffer | undefined;
    if (present) {
      try { bytes = await readSaved(path.join(root,file),remaining); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || file.endsWith('.lean')) throw error;
      }
    }
    const current = bytes?.toString('utf8');
    remaining -= bytes?.length ?? 0;
    if (!id) return [undefined,current];
    if (bytes && createHash(id.length===40?'sha1':'sha256').update('blob '+bytes.length+'\0').update(bytes).digest('hex')===id) {
      return [current,current];
    }
    if (++reads>400 || cancelled()) throw new Error('Comparison stopped.');
    const previous = await gitRead(root,['cat-file','blob',id]);
    remaining -= Buffer.byteLength(previous);
    if (remaining<0) throw new Error('Comparison too large.');
    return [previous,current];
  }
  for (const file of names) {
    if (cancelled() || rows.length>=200 || remaining<=0 || reads>=400) { limited=true; break; }
    const present = index.coverage.has(file);
    if (!present && index.limited) continue;
    try {
      const [oldText,newText] = await pair(file,present);
      let oldRecord, newRecord;
      try {
        [oldRecord,newRecord] = await pair(file.slice(0,-5)+'.glitnir.json',present);
      } catch {
        limited = true;
        if (oldText!==newText) rows.push(compare(file,'',oldText,newText));
        continue;
      }
      if (oldText===newText && oldRecord===newRecord) continue;
      const key = digest(JSON.stringify([root,sha,file,oldText,newText,oldRecord,newRecord]));
      rows.push(compare(file,key,oldText,newText,oldRecord,newRecord));
    } catch { limited=true; }
  }
  rows.sort((a,b)=>b.regressions.length-a.regressions.length || a.file.localeCompare(b.file));
  return {rows,limited};
}
