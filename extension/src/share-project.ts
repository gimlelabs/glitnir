/** Upload only the reviewed, immutable bytes to the signed-in Gimle account. */
import {createHash} from 'node:crypto';

type Account = {origin:string; key:string};
const projectId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const sha = (body:string) => createHash('sha256').update(body).digest('hex');

export async function projects(session:Account) {
  const response = await fetch(session.origin+'/v1/odin/projects', {
    headers:{Authorization:'Bearer '+session.key}, redirect:'error', signal:AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Cannot list projects. Check your Gimle sign-in.');
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error('Invalid project list.');
  return items.filter(p => typeof p?.id === 'string' && projectId.test(p.id) &&
    typeof p.name === 'string' && !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(p.name))
    .map(p => ({label:String(p.name).replaceAll('$','＄'), description:String(p.id), id:String(p.id)}));
}

export async function uploadRevision(session:Account, project:string, body:string, send=fetch, previous?:string, report?:(count:number)=>void) {
  if (!projectId.test(project) || (previous!==undefined && !/^[a-f0-9]{64}$/.test(previous))) throw new Error('Invalid project.');
  const response = await send(session.origin+'/v1/odin/projects/'+project+'/notebooks'+(previous?'?previous='+previous:''), {
    method:'POST', headers:{Authorization:'Bearer '+session.key,'Content-Type':'application/json'},
    body, redirect:'error', signal:AbortSignal.timeout(20000),
  });
  if (response.status !== 201) throw new Error('Gimle could not save this revision. Check project access and reader availability.');
  const revision = sha(body);
  const saved = await response.json();
  if (saved?.revision !== revision) throw new Error('Gimle returned a different revision. Check the project before retrying.');
  if (Number.isSafeInteger(saved.carried)) report?.(saved.carried);
  const web = session.origin === 'https://api.gimlelabs.com' ? 'https://app.gimlelabs.com' : session.origin;
  return web+'/account/odin/projects/'+project+'/notebooks/'+revision;
}
