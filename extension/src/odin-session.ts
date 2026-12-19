import {createHash, randomUUID} from 'node:crypto';

import * as vscode from 'vscode';

import {ProofAcceptance, ProofContext} from './accept-decision';
import {OdinUnavailable, lakeGoal, notebookMatch, odinGoal, odinRequest, odinRunners, odinTarget, production, readOdin, recentOdinRuns, submitOdin, verificationPool} from './odin';
import {connectOdin} from './odin-key';
import {localCandidate, tryCandidate} from './odin-local';
import {readSaved} from './project-claims';
import {planSnapshot, planToken, proofPlan} from './proof-plan';
import {identity, observe} from './proof-review';
import {reviewSource} from './review';
import {RunHistory} from './run-history';

type Selection = {line:unknown; name:unknown; sha:unknown; seconds:unknown; lakeToken?:unknown; planToken?:unknown};

function lakeToken(goal:Awaited<ReturnType<typeof lakeGoal>>) {
  return createHash('sha256').update(JSON.stringify(goal)).digest('hex');
}

async function chooseAgents(runners:Awaited<ReturnType<typeof odinRunners>>, login:string, token:vscode.CancellationToken) {
  if (!runners.length) throw new Error('No compatible Odin runners are connected. Start or update your runner, then choose agents again.');
  const options = runners.map(runner => ({
    label:runner.name.replaceAll('$','＄'),
    description:runner.status === 'busy' ? 'Busy · may queue' : 'Connected',
    detail:(runner.projectName ? 'Lake · ' + runner.projectName + ' · ' : '') + runner.agents.join(' · '),
    runner,
  }));
  const choice = options.length === 1 ? options[0] : await vscode.window.showQuickPick(options, {
    title:'Ask Odin · ' + login, placeHolder:'Choose an agent list. Any matching runner can take the job.',
    ignoreFocusOut:true, matchOnDetail:true,
  },token);
  if (!choice || token.isCancellationRequested) return;
  const picks = await vscode.window.showQuickPick(choice.runner.agents.map(label => ({label})), {
    title:'Ask Odin · ' + choice.label + ' · ' + choice.description,
    placeHolder:'Select agents, then press Enter. Any matching runner can take the job.',
    canPickMany:true,ignoreFocusOut:true,
  },token);
  if (!picks) return;
  if (!picks.length) throw new Error('Select at least one agent to ask Odin.');
  return {agents:picks.map(item => item.label).sort(),projectName:choice.runner.projectName};
}

/** One explicit connection per notebook preview. Credentials never cross the webview bridge. */
type SignedIn = NonNullable<Awaited<ReturnType<typeof connectOdin>>> & {origin:string};

/** Window-local only. Credentials and account IDs must never reach the webview. */
export type GimleWindow = {current?:SignedIn; signingIn?:boolean};

export class OdinSession {
  constructor(private readonly development: boolean, private readonly secrets: vscode.SecretStorage, private readonly history?:RunHistory, private readonly gimle:GimleWindow = {}) {}

  private readonly proofs = new ProofAcceptance();
  private connection?: {target: ReturnType<typeof odinTarget>; key: string; owner: string};
  private run?: Awaited<ReturnType<typeof readOdin>>;
  private browsing?:SignedIn;
  private listed = new Set<string>();
  private pending?: AbortController;
  private reviewToken?: string;
  private readonly retries = new Map<string,string>();
  private disposed = false;

  dispose() {
    this.disposed = true;
    this.disconnect();
  }

  disconnect() {
    this.proofs.clear();
    this.pending?.abort();
    this.browsing = undefined;
    this.listed.clear();
    this.connection = undefined;
    this.run = undefined;
  }

  async handle(action: unknown, folder: string, file: string, dirty:()=>boolean, python?:string, env?:NodeJS.ProcessEnv, context?:ProofContext) {
    if (action === 'disconnect') { this.disconnect(); return null; }
    const input = action && typeof action === 'object' ? action as Selection & {kind:unknown; id:unknown; checkId:unknown; token:unknown} : undefined;
    if (input?.kind === 'cancelReview') {
      if (!this.reviewToken || input.token !== this.reviewToken || !this.pending) return false;
      this.reviewToken = undefined;
      this.pending.abort();
      return true;
    }
    if (this.pending || this.disposed || !vscode.workspace.isTrusted) throw new Error('Odin is unavailable.');
    const goal = async () => {
      const saved = await readSaved(file);
      if (dirty()) throw new Error('Save your Lean edits before asking Odin.');
      return odinGoal(saved, input!);
    };
    const projectGoal = async ()=>{
      const lake = await lakeGoal(folder,file,input!);
      if (dirty() || !vscode.workspace.isTrusted) throw new Error('Save your Lean edits before asking Odin.');
      return lake;
    };
    const validatePlan = async ()=>{
      if (!input || input.kind === 'history' || !context) return;
      const response = await planSnapshot(context.backend,this.pending?.signal);
      if (response?.status === 200 && response.json && !response.json.error && !dirty()) {
        const current = reviewSource(response.json);
        const row = proofPlan(current).find(item=>item.name === input.name);
        if (!row && input.planToken === undefined) return;
        if (input.sha === current.sha256 && input.planToken === planToken(current) && row?.ready) return;
      }
      throw new Error('Proof dependencies changed or need a check. Reopen the proof queue.');
    };
    if (input?.kind === 'preview') {
      let standalone;
      try { standalone = await goal(); } catch { /* Local definitions may require Lake. */ }
      try {
        const lake = await projectGoal();
        return {theorem:lake.theorem,proposition:lake.proposition,requiresLake:!standalone,local:this.development,
          lake:{path:lake.path,bytes:Buffer.byteLength(lake.source),manifest:lake.manifest_sha256,
            source:lake.source,token:lakeToken(lake)}};
      } catch (error) {
        if (!standalone) throw error;
        return {...standalone,local:this.development};
      }
    }
    const controller = this.pending = new AbortController();
    const cancellation = new vscode.CancellationTokenSource();
    controller.signal.addEventListener('abort', () => cancellation.cancel(), {once:true});
    let submitted: string | undefined;
    const deadline = setTimeout(() => controller.abort(), 360000);
    try {
      const projectMatches = async () => {
        const run = this.run;
        if (run?.project && !await notebookMatch(run,folder,file)) {
          throw new Error('Lake project, manifest or source changed. Refresh the run before reviewing.');
        }
        if (controller.signal.aborted || this.run !== run || !vscode.workspace.isTrusted) throw new Error('Review unavailable.');
      };
      if (input && ['review','apply','undo','retry'].includes(String(input.kind))) {
        if (!python || !context || !this.run || this.run.id !== input.id) throw new Error('Reopen the Odin run.');
        if (input.kind === 'review' || input.kind === 'apply') await projectMatches();
        const token = input.kind === 'review' ? randomUUID() : undefined;
        const progress = (phase:string)=>{
          if (controller.signal.aborted) return;
          this.reviewToken = token;
          context.progress(phase,token);
        };
        try {
          return await this.proofs.handle(input,this.run,{...context,projectMatches,progress},python,env ?? process.env,controller.signal);
        } catch (error) {
          if (token && controller.signal.aborted && this.run && !this.reviewToken) return {cancelled:true};
          throw error;
        } finally {
          this.reviewToken = undefined;
        }
      }
      this.proofs.clear();
      if (input?.kind === 'trial') {
        const run = this.run;
        if (!python || !run || run.id !== input.id || typeof input.sha !== 'string' || dirty()) {
          throw new Error('Save the notebook and refresh before trying this proof.');
        }
        await projectMatches();
        const saved = await readSaved(file);
        const candidate = localCandidate(run,input.checkId,saved,input.sha);
        const current = async () => {
          await projectMatches();
          const latest = await readSaved(file);
          return !controller.signal.aborted && vscode.workspace.isTrusted && !dirty() && saved.equals(latest);
        };
        const choice = await vscode.window.showWarningMessage('Try ' + candidate.theorem + ' locally?', {
          modal:true, detail:'Run the agent’s Lean code in the local sandbox using the saved lines before this theorem. No edits or uploads. Later claims will not be checked.',
        },'Try proof');
        if (choice !== 'Try proof') return null;
        if (!await current()) throw new Error('Notebook changed. Refresh Review first.');
        const result = await tryCandidate(python,file,input.sha,candidate,controller.signal,env);
        if (!await current()) throw new Error('Notebook changed. Refresh Review first.');
        return result;
      }
      let connection = this.connection;
      let storageError = false;
      if (input?.kind === 'forget' && this.history && this.browsing) {
        return this.history.forget(input.id,this.browsing.origin,this.browsing.account.owner);
      }
      const signIn = async () => {
        if (this.gimle.current) return this.gimle.current;
        let origin = production;
        if (this.development) {
          const port = await vscode.window.showInputBox({title:'Local Odin test server port', ignoreFocusOut:true,
            validateInput:value => /^[1-9]\d{0,4}$/.test(value) && Number(value)<=65535 ? undefined : 'Enter a loopback port.'},cancellation.token);
          if (!port) return null;
          origin = 'http://127.0.0.1:' + port;
        }
        const login = await connectOdin(origin,this.secrets,controller.signal,cancellation.token);
        if (!login || controller.signal.aborted) return null;
        return {...login,origin};
      };
      if (action === 'signIn') {
        if (this.gimle.signingIn) throw new Error('Finish signing in from the other notebook first.');
        this.gimle.signingIn = true;
        try {
          const session = await signIn();
          if (!session || controller.signal.aborted || !vscode.workspace.isTrusted) return null;
          this.gimle.current = session;
          return {login:session.account.login};
        } finally { this.gimle.signingIn = false; }
      }
      if (action === 'open' || action === 'runs') {
        const session = action === 'open' ? await signIn() : this.browsing;
        if (!session) return null;
        const {origin,key,account} = session;
        const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
        const [runs,pool] = await Promise.all([
          recentOdinRuns(origin,key,signal), verificationPool(origin,key,signal),
        ]);
        if (controller.signal.aborted || !vscode.workspace.isTrusted) return null;
        this.connection = undefined;
        this.run = undefined;
        this.proofs.clear();
        this.browsing = session;
        this.listed = new Set(runs?.map(run=>run.id));
        if (!runs) return {login:account.login,pool,runs:[],unsupported:true};
        const linked = new Set(this.history?.list(origin,account.owner).map(item=>item.id));
        return {login:account.login,pool,runs:runs.map(run=>linked.has(run.id) ? {...run,linked:true} : run)};
      }
      if (input?.kind === 'ask' || input?.kind === 'history') {
        await validatePlan();
        if (connection) throw new Error('Disconnect the current run first.');
        const lake = input.kind === "history" || input.lakeToken === undefined ? undefined : await projectGoal();
        const changed = new Error('Lake project or notebook changed. Preview the request again.');
        if (lake && input.lakeToken !== lakeToken(lake)) throw changed;
        const preview = input.kind === "ask" ? lake ?? await goal() : undefined;
        const login = await signIn();
        if (!login || controller.signal.aborted || !vscode.workspace.isTrusted) return null;
        const {origin,key,account} = login;
        if (!preview) {
          this.listed.clear();
          this.browsing = login;
          return this.history?.list(origin,account.owner) ?? [];
        }
        const offers = ()=>odinRunners(origin,key,controller.signal,fetch,lake?.manifest_sha256);
        const runners = await offers();
        if (lake && !runners.length) throw new Error('No runner advertises this Lake manifest. Connect an updated Odin runner with this project and a matching verification worker.');
        const selection = await chooseAgents(runners,account.login,cancellation.token);
        if (!selection || controller.signal.aborted) return null;
        const {agents,projectName} = selection;
        if (lake && !projectName) throw changed;
        const payload = lake && projectName ? {project:{name:projectName,path:lake.path,manifest_sha256:lake.manifest_sha256},
          source:lake.source,insert_after_line:lake.insert_after_line} : undefined;
        const request = odinRequest(preview,{agents:agents.join(','),seconds:input.seconds},randomUUID(),payload);
        const fingerprint = createHash('sha256').update(JSON.stringify({...request,request_id:undefined,origin,owner:account.owner})).digest('hex');
        request.request_id = this.retries.get(fingerprint) ?? request.request_id;
        const confirm = lake ? 'Share file and start run' : 'Start run';
        const scope = lake ? 'Send the entire saved file (including comments) · ' + lake.path + ' · ' +
          Buffer.byteLength(lake.source) + ' bytes. Lake project ' + projectName + ' · manifest ' + lake.manifest_sha256 +
          '. Any matching runner, its agent providers and a verification worker may access the file.' :
          'Only the theorem name, goal, options and request ID are sent.';
        const choice = await vscode.window.showWarningMessage('Start an Odin run for ' + request.theorem + '?', {
          modal:true, detail:[request.proposition,
            ...(input.planToken ? ['Check the saved notebook with local Lean before sending.'] : []), request.agents.join(', ') + ' · ' + request.attempt_timeout_seconds + ' seconds each · ' +
            request.agents.length * request.attempt_timeout_seconds + ' agent-seconds maximum',
            account.login + ' · ' + origin, scope + ' Agents may incur costs. Disconnecting will not stop them.'].join('\n\n'),
        }, confirm);
        if (choice !== confirm || controller.signal.aborted) return null;
        if (input.planToken) {
          context?.progress('Checking saved proof dependencies before sending');
          if (!python || !context) throw changed;
          context.guard();
          const source = (await readSaved(file)).toString().replaceAll('\r\n','\n');
          const result = await observe(python,file,env ?? process.env,controller.signal,source);
          const target = result.claims.find(row=>row.name === input.name);
          const checked = new Set(result.claims.filter(row=>row.status === 'checked').map(row=>row.name));
          if (result.sha !== input.sha || target?.status !== 'admitted' ||
              target.uses.some(name=>!checked.has(name)) || !source.split('\n').slice(target.start-1,target.end).includes('  sorry')) {
            throw new Error('The saved proof or its prerequisites changed. Check the notebook and review the plan.');
          }
          const fresh = await identity(python,file,env ?? process.env,controller.signal,source);
          if (fresh.sha !== result.sha || fresh.environment !== result.environment || fresh.snapshot !== result.snapshot) throw changed;
          context.guard();
        }
        if (input.planToken) context?.progress('Confirming runner availability and project inputs');
        const latest = await offers();
        if (!latest.some(runner => runner.projectName===projectName && agents.every(name => runner.agents.includes(name)))) {
          throw new Error('Those agents are no longer available together. Choose agents again.');
        }
        await validatePlan();
        if (lake) {
          if (lakeToken(await projectGoal()) !== input.lakeToken) throw changed;
        } else await goal();
        if (!vscode.workspace.isTrusted || controller.signal.aborted) return null;
        this.retries.set(fingerprint,request.request_id);
        if (input.planToken) context?.progress('Sending confirmed request to Odin');
        const id = await submitOdin(origin,key,request,controller.signal);
        submitted = id;
        if (this.history) {
          try { await this.history.remember({id,origin,owner:account.owner,theorem:preview.theorem}); }
          catch { storageError = true; }
        }
        connection = {target:{origin,id},key,owner:account.owner};
      } else if (input?.kind === 'resume' && this.history) {
        if (!this.browsing) throw new Error('Sign in to see recent runs.');
        const {origin,key,account} = this.browsing;
        const target = this.history.resolve(input.id,origin,account.owner);
        connection = {target,key,owner:account.owner};
      } else if (input?.kind === 'central') {
        if (!this.browsing || typeof input.id !== 'string' || !this.listed.has(input.id)) {
          throw new Error('Open Odin to choose a recent run.');
        }
        const {origin,key,account} = this.browsing;
        connection = {target:{origin,id:input.id},key,owner:account.owner};
      } else if (action === 'paste') {
        const input = await vscode.window.showInputBox({
          title:'Open Odin Prover run · Read only', prompt:'Paste a Gimle run link or ID. No notebook data will be sent.',
          placeHolder:'Odin Prover link or UUID', ignoreFocusOut:true,
          validateInput:text => { try { odinTarget(text.trim(), this.development); } catch { return 'Enter a Prover run link or UUID.'; } },
        }, cancellation.token);
        if (!input || controller.signal.aborted) return null;
        const target = odinTarget(input.trim(), this.development);
        if (this.gimle.current && target.origin !== this.gimle.current.origin) throw new Error('Choose a run on the connected server.');
        const login = this.gimle.current ?? (this.browsing?.origin === target.origin ? this.browsing :
          await connectOdin(target.origin,this.secrets,controller.signal,cancellation.token));
        if (!login || controller.signal.aborted) return null;
        connection = {target,key:login.key,owner:login.account.owner};
      } else if (action !== 'refresh' || !connection) {
        throw new Error('Open an Odin run first.');
      }
      if (!vscode.workspace.isTrusted || controller.signal.aborted) {
        if (submitted) throw new Error('Disconnected');
        return null;
      }
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const run = await readOdin(connection.target, connection.key, controller.signal);
        if (connection.owner && connection.owner !== run.owner) throw new Error('Gimle account changed. Reconnect to Odin.');
        const matches = await notebookMatch(run, folder, file);
        if (controller.signal.aborted || !vscode.workspace.isTrusted) return null;
        const fromDirectory = input?.kind === 'central' || (action === 'refresh' && this.listed.size > 0);
        if (!fromDirectory) {
          this.browsing = undefined;
          this.listed.clear();
        }
        if (this.history && action !== 'refresh' && !submitted) {
          try { await this.history.remember(run); } catch { storageError = true; }
        }
        if (controller.signal.aborted || !vscode.workspace.isTrusted) return null;
        this.run = run;
        this.connection = {...connection, owner:run.owner};
        const {owner, ...view} = run;
        return {...view, matches, fromDirectory, hasRuns:this.history?.available, storageError};
      } finally { clearTimeout(timer); }
    } catch (error) {
      if (input && ['trial','review','apply','undo','retry'].includes(String(input.kind))) throw error;
      if (error instanceof OdinUnavailable && (action === 'refresh' || action === 'runs') &&
          !controller.signal.aborted && vscode.workspace.isTrusted) return {refreshUnavailable:true};
      this.disconnect();
      if (submitted) throw new Error('Odin accepted run ' + submitted + '. Use Open Odin to reconnect. Do not start another run.');
      throw error;
    } finally {
      clearTimeout(deadline);
      cancellation.dispose();
      this.pending = undefined;
    }
  }
}
