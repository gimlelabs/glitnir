/** Host-only binding. A preview never chooses the project, server or credentials. */
import type {GimleWindow} from './odin-session';

type Login = Pick<NonNullable<GimleWindow['current']>, 'origin'|'key'>;
export type Receipt = {project:string; revision:string; sha:string; names:string[]};
export type Discussion = Receipt & {session:Login; token:string};

export async function requestDiscussion(target:Discussion, session:Login|undefined, query:any, send=fetch) {
  const index = query?.index;
  const posting = query?.text !== undefined;
  if (!session || target.session !== session || query?.token !== target.token || query?.revision !== target.revision ||
      !/^[a-f0-9]{64}$/.test(target.revision) || !/^[a-f0-9-]{36}$/.test(target.project) ||
      !Number.isSafeInteger(index) || index < 0 || !target.names[index] || target.names[index] !== query.name ||
      (query.before !== undefined && (!Number.isSafeInteger(query.before) || query.before < 0)) ||
      (posting && (typeof query.text !== 'string' || !query.text.trim() || query.text.length > 2000 ||
       typeof query.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(query.nonce)))) throw new Error('Invalid discussion target.');
  const url = session.origin+'/v1/odin/projects/'+target.project+'/notebooks/'+target.revision+
    '/claims/'+index+'/discussion'+(query.before ? '?before='+query.before : '');
  const response = await send(url,{
    method:posting ? 'POST':'GET', redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+session.key,'Content-Type':'application/json'},
    body:posting ? JSON.stringify({text:query.text,nonce:query.nonce}) : undefined,
  });
  if (!response.ok) throw new Error('Discussion unavailable.');
  const result = await response.json();
  if (result?.name !== target.names[index] || !Array.isArray(result.comments)) throw new Error('Discussion mismatch.');
  return result;
}
