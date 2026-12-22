/** Host-only binding. A preview never chooses the project, server or credentials. */
import type {GimleWindow} from './odin-session';

type Login = Pick<NonNullable<GimleWindow['current']>, 'origin'|'key'>;
export type Receipt = {project:string; revision:string; sha:string; names:string[]};
export type Discussion = Receipt & {session:Login; token:string};

export async function requestDiscussion(target:Discussion, session:Login|undefined, query:any, send=fetch) {
  const index = query?.index;
  const action = query?.action;
  const summary = action === 'summary';
  const posting = query?.text !== undefined;
  const change = ['resolve','reopen','seen','assign'].includes(action);
  if (!session || target.session !== session || query?.token !== target.token || query?.revision !== target.revision ||
      !/^[a-f0-9]{64}$/.test(target.revision) || !/^[a-f0-9-]{36}$/.test(target.project) ||
      (action !== undefined && !summary && !change) || (posting && action !== undefined) ||
      (action==='assign' && (typeof query.assignee!=='string' || !/^(owner|reader-[a-f0-9]{8})?$/.test(query.assignee))) ||
      (change && (!Number.isSafeInteger(query.latest) || query.latest <= 0)) ||
      (!summary && (!Number.isSafeInteger(index) || index < 0 || !target.names[index] || target.names[index] !== query.name)) ||
      (query.before !== undefined && (!Number.isSafeInteger(query.before) || query.before < 0)) ||
      (posting && (typeof query.text !== 'string' || !query.text.trim() || query.text.length > 2000 ||
       typeof query.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(query.nonce)))) throw new Error('Invalid discussion target.');
  const url = session.origin+'/v1/odin/projects/'+target.project+'/notebooks/'+target.revision+
    (summary ? '/discussions' : '/claims/'+index+'/discussion'+(query.before ? '?before='+query.before : ''));
  const response = await send(url,{
    method:posting || change ? 'POST':'GET', redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+session.key,'Content-Type':'application/json'},
    body:change ? JSON.stringify({action,latest:query.latest,assignee:action==='assign'?query.assignee:undefined}) : posting ? JSON.stringify({text:query.text,nonce:query.nonce}) : undefined,
  });
  if (!response.ok) throw new Error('Discussion unavailable.');
  const result = await response.json();
  if (summary && Array.isArray(result)) return result;
  if (result?.name !== target.names[index] || !Array.isArray(result.comments)) throw new Error('Discussion mismatch.');
  return result;
}

export async function discussionList(session:Login, project:string, view:string, page:number, send=fetch) {
  if (!/^[a-f0-9-]{36}$/.test(project) || !['unread','open','resolved','mentions','assigned'].includes(view) ||
      !Number.isSafeInteger(page) || page<1 || page>1000000) throw new Error('Invalid discussion list.');
  const url = session.origin+'/v1/odin/projects/'+project+'/discussions?view='+view+'&page='+page;
  const response = await send(url,{headers:{Authorization:'Bearer '+session.key},redirect:'error',signal:AbortSignal.timeout(15000)});
  if ([401,403,404].includes(response.status)) throw new Error('Access lost');
  if (!response.ok) throw new Error('Discussions unavailable.');
  return response.json();
}
