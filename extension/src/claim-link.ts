/** Resolve immutable claim links without interpreting a shared path as a local file. */
import {createHash} from 'node:crypto';
import {dirname, relative, sep} from 'node:path';
import {gitRead} from './git-history';

export async function revisionSource(file:string, bytes:Buffer) {
  const git = async (...args:string[]) => (await gitRead(dirname(file),args)).trimEnd();
  try {
    const root = await git('rev-parse','--show-toplevel');
    const commit = await git('rev-parse','--verify','HEAD^{commit}');
    const path = relative(root,file).split(sep).join('/');
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(path)
      || path.split('/').some(part=>!part || part==='..')) return;
    const entry = await git('ls-tree','-z','--full-tree',commit,'--',path);
    const blob = createHash(commit.length===40?'sha1':'sha256').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    if (['100644','100755'].some(mode=>entry===mode+' blob '+blob+'\t'+path+'\0')) return {commit,path};
  } catch { /* Loose files and unavailable Git still support snapshot links. */ }
}

export function projectSite(origin:string) {
  return origin==='https://api.gimlelabs.com' ? 'https://app.gimlelabs.com' : origin;
}

export async function downloadClaim(account:{origin:string;key:string}, link:string, send=fetch) {
  const site = projectSite(account.origin);
  const match = /^\/account\/odin\/projects\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\/notebooks\/([a-f0-9]{64})#(claim|proof)-(0|[1-9]\d{0,8})$/.exec(link.slice(site.length));
  if (!link.startsWith(site) || !match) throw new Error('Invalid claim link.');
  const [,project,revision,view,position] = match;
  const response = await send(account.origin+'/v1/odin/projects/'+project+'/notebooks/'+revision,{
    headers:{Authorization:'Bearer '+account.key},redirect:'error',signal:AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Check revision access.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length>4*1024*1024 || createHash('sha256').update(bytes).digest('hex')!==revision)
    throw new Error('Unexpected shared revision.');
  const body = JSON.parse(bytes.toString('utf8'));
  const claims = body.snapshot?.project_claims;
  const index = Number(position);
  const name = claims?.[index]?.name;
  if (!body.snapshot?.preview?.recorded || !Array.isArray(claims) || typeof name!=='string' || !name ||
      claims.filter(c=>c?.name===name).length!==1) throw new Error('Claim unavailable.');
  return {body,name,index,revision,base:link.split('#')[0],proof:view==='proof'};
}
