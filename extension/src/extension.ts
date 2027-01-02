import {createHash, randomUUID} from 'node:crypto';
import {lstat, realpath} from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {EditorIntegrations} from './editor-integrations';
import {Backend, heldWhileDirty} from './backend';
import {registerLocalGoal} from './local-goal';
import {registerWelcome} from './welcome';
import {previewHtml} from './webview';
import {EnvironmentSetup, openSetupGuide} from './setup';
import {ExtensionPackages} from './extension-packages';
import {BackendUpgrade} from './backend-upgrade';
import {setupAgent} from './agent-setup';
import {sourceCell, sourceTactic, cellAtLine} from './navigation';
import {validationCommand} from './validation-command';
import {planSnapshot, planToken, proofPlan} from './proof-plan';
import {goalGraph, loadGoals, ResearchGoal, researchOverview, updateGoals} from './research';
import {markReviewed, ProtectedTheorem, ReviewMarks, ReviewPoint, reviewProgress, reviewSource, reviewTokens, updateProtection} from './review';
import {forgetOdinKey, restoreGimle} from './odin-key';
import {OdinKeyRejected, verificationPool} from './odin';
import {GimleWindow, OdinSession} from './odin-session';
import {RunHistory} from './run-history';
import {readSession} from './review-session';
import {projectHealthSession, projectImpactSession, searchProject} from './project-search';
import {projectRoot, RecheckPlan} from './project-claims';
import {Discussion, Receipt, requestDiscussion} from './discussion';
import {readSaved} from './project-claims';
import {projectInbox} from './inbox';
import {downloadClaim, projectSite} from './claim-link';
import {openWorkspace} from './project-workspace';
import {shareNotebook} from './share-notebook';
import {recheckConfirmation, runChecks} from './project-recheck';
import {GitHistory} from './git-history';
import {acceptDecision, reviewDecision} from './accept-decision';

const executionSettings = ['pythonPath', 'executionBackend', 'elaborationTimeoutMs', 'memoryLimitMb'];

interface Preview {
  discussion?: Discussion;
  odin: OdinSession;
  panel: vscode.WebviewPanel;
  backend: Backend;
  uri: vscode.Uri;
  /** The backend's Python, so changing its packages closes exactly its previews. */
  python: string;
  ready: boolean;
  accepting: boolean;
  leanJob?: {id: string; owner: Backend};
  leanJobOwners?: Map<string, Backend>;
  exportTarget?: {token: string; uri: vscode.Uri};
  pendingReveal?: {type: string; index: number; sha256: string; line?: number; character?: number};
}

const LEAN_JOB_ID = /^[0-9a-f]{32}$/;
const LEAN_JOB_LABELS: ReadonlyMap<string, string> = new Map([
  ['check', 'Check notebook'], ['proof', 'Record proof goals'],
  ['view', 'Draw notebook view'], ['evidence', 'Run evidence'],
  ['decision', 'Prepare proposed proof'], ['candidate', 'Check proposed proof'],
]);
const LEAN_JOB_STATES: ReadonlyMap<string, string> = new Map([
  ['running', 'Running'], ['waiting', 'Waiting for Lean'], ['stopping', 'Stopping'],
]);

async function stopLeanJob(owner: Backend, id: string): Promise<boolean> {
  if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
  const reply = await owner.request('/api/lean/jobs/cancel', 'POST', JSON.stringify({id}));
  if (reply.status !== 200) throw new Error(reply.json?.error || 'Could not stop the Lean job.');
  return reply.json?.cancelled === true;
}

async function writeHTMLExport(target: vscode.Uri, html: string): Promise<void> {
  const directory = await realpath(path.dirname(target.fsPath));
  const destination = vscode.Uri.file(path.join(directory, path.basename(target.fsPath)));
  const temporary = vscode.Uri.file(path.join(directory, `.${path.basename(target.fsPath)}.${randomUUID()}.tmp`));
  let cleanup = false;
  try {
    await vscode.workspace.fs.writeFile(temporary, Buffer.from(html, 'utf8'));
    cleanup = true;
    // Replacing the directory entry does not follow an existing destination
    // symlink, and a random same-directory temporary keeps the rename atomic.
    await vscode.workspace.fs.rename(temporary, destination, {overwrite: true});
    cleanup = false;
  } finally {
    if (cleanup) {
      try { await vscode.workspace.fs.delete(temporary); } catch { /* Best-effort cleanup after a failed export. */ }
    }
  }
}

const previews = new Map<string, Preview>();
const stopping = new Set<Promise<void>>();
let shuttingDown = false;
let setup: EnvironmentSetup | undefined;
let packages: ExtensionPackages | undefined;
let upgrade: BackendUpgrade | undefined;

/** Register a source-preserving preview; the Python checker owns every status. */
export function activate(context: vscode.ExtensionContext) {
  registerLocalGoal(vscode, context);
  shuttingDown = false;
  const output = vscode.window.createOutputChannel('Glitnir');
  setup = new EnvironmentSetup(context, output);
  context.subscriptions.push(output);
  const gimle:GimleWindow = {};
  const inboxes = new Set<vscode.WebviewPanel>();
  const pickers = new Set<vscode.CancellationTokenSource>();
  const restore = new AbortController();
  let restoring:Promise<void>|undefined;
  context.subscriptions.push({dispose:()=>restore.abort()});
  function receiptKey(preview:Preview, session:NonNullable<GimleWindow['current']>) {
    return 'discussion.v1.'+createHash('sha256').update(JSON.stringify([
      session.origin,session.account.owner,preview.uri.toString(),
    ])).digest('hex');
  }
  function bindDiscussion(preview:Preview, shared?:Omit<Discussion,'token'>) {
    const session = gimle.current;
    if (!session || !vscode.workspace.isTrusted) return;
    const key = receiptKey(preview,session);
    if (shared && shared.session !== session) return;
    const previous = preview.discussion;
    const saved = shared ?? context.workspaceState.get<Receipt>(key);
    if (!saved) {
      preview.discussion = undefined;
      void preview.panel.webview.postMessage({type:'discussionCleared'});
      return;
    }
    const {sha,project,revision,names} = saved;
    const same = previous?.session === session && previous.project === project && previous.revision === revision;
    const token = same ? previous.token : randomUUID();
    preview.discussion = same ? previous : {sha,project,revision,names,session,token};
    if (shared) void context.workspaceState.update(key,{sha,project,revision,names});
    void preview.panel.webview.postMessage({type:'sharedRevision',site:projectSite(session.origin),sha,revision,names,project,token,login:session.account.login});
  }
  function announceLogin() {
    if (!gimle.current || !vscode.workspace.isTrusted) return;
    for (const other of previews.values()) {
      if (other.ready) bindDiscussion(other);
      if (other.ready) void other.panel.webview.postMessage({type:'gimleConnected',login:gimle.current.account.login});
    }
  }
  function restoreAccount() {
    if (restoring || restore.signal.aborted || context.extensionMode !== vscode.ExtensionMode.Production) return restoring;
    const signal = AbortSignal.any([restore.signal,AbortSignal.timeout(15000)]);
    return restoring = restoreGimle(context.secrets,signal).then(session=>{
      if (!session || signal.aborted || !vscode.workspace.isTrusted || gimle.current || gimle.signingIn) return;
      gimle.current = session;
      announceLogin();
    });
  }
  let environmentEpoch = 0;
  let rechecking = false;
  let batchOwner: {backend:Backend; uri:vscode.Uri; stop:()=>void} | undefined;
  const jobOwners = () => batchOwner ? [...previews.values(),batchOwner] : [...previews.values()];
  /** Like a `glitnir.pythonPath` change: previews served by `python` close so reopening loads its providers again. */
  function closePreviewsUsing(python: string): boolean {
    environmentEpoch++;
    let closed = false;
    for (const preview of [...previews.values()]) {
      if (preview.python === python) { preview.panel.dispose(); closed = true; }
    }
    return closed;
  }
  const integrations = new EditorIntegrations(() => {
    environmentEpoch++;
    for (const preview of [...previews.values()]) preview.panel.dispose();
  });
  packages = new ExtensionPackages(context, output, setup, closePreviewsUsing);
  upgrade = new BackendUpgrade(context, output, setup, packages);
  setup.upgrade = upgrade;
  // After an extension update, offer this build's backend once; nothing downloads without the click.
  const firstInstall = context.extensionMode === vscode.ExtensionMode.Production &&
    !context.globalState.keys().length && !context.workspaceState.keys().length;
  if (!firstInstall) void upgrade.offer().catch(error => output.appendLine(`Glitnir backend update check failed: ${error}`));
  const media = vscode.Uri.joinPath(context.extensionUri, 'dist', 'media');
  registerWelcome(context, media, openPreview, firstInstall);

  function dirty(): boolean {
    // Include imported files: the backend always reads their saved versions too.
    return vscode.workspace.textDocuments.some(d => d.isDirty && d.uri.path.endsWith('.lean'));
  }
  function updateState(): void {
    for (const preview of previews.values()) {
      void preview.panel.webview.postMessage({type: 'editorState', dirty: dirty()});
    }
  }
  function stop(preview: Preview): void {
    const promise = preview.backend.close();
    stopping.add(promise);
    void promise.finally(() => stopping.delete(promise));
  }

  async function listLeanJobs(preview: Preview) {
    if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
    const replies = await Promise.all(jobOwners().filter(p => p.backend.running && p.backend.port).map(async ({backend, uri}) => {
      try {
        const reply = await backend.request('/api/lean/jobs');
        if (reply.status === 200 && Array.isArray(reply.json?.jobs)) return {owner: backend, uri, jobs: reply.json.jobs};
      } catch { /* A preview may have closed during the request. */ }
      return {owner: backend, uri, jobs: null};
    }));
    const owners = new Map<string, Backend>();
    const jobs = replies.flatMap(({owner, uri, jobs}) => (jobs ?? []).flatMap((job: any) => {
      if (typeof job?.id !== 'string' || !LEAN_JOB_ID.test(job.id) || typeof job.file !== 'string') return [];
      const label = job.kind === 'view' && typeof job.detail === 'string' && job.detail
        ? `Rendering ${job.detail}` : LEAN_JOB_LABELS.get(job.kind) || 'Lean job';
      const state = LEAN_JOB_STATES.get(job.state);
      if (!state) return [];
      const canStop = job.can_stop === true;
      if (canStop) owners.set(job.id, owner);
      return [{id: job.id, label, file: vscode.workspace.asRelativePath(uri, true), state, canStop}];
    }));
    preview.leanJobOwners = owners;
    const requests = (await Promise.all([...integrations.entries.values()].map(item => item.jobs?.() ?? []))).flat();
    return {jobs: [...jobs, ...requests], incomplete: replies.some(reply => reply.jobs === null)};
  }

  async function openPreview(requested?: vscode.Uri, starter = false): Promise<void> {
    if (shuttingDown) return;
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before starting Glitnir.');
    if (vscode.env.remoteName) throw new Error('This first preview supports local VS Code windows. Open the project locally.');
    if (process.platform === 'win32') throw new Error('The Glitnir checker currently supports Linux and macOS.');
    const selected = requested ?? vscode.window.activeTextEditor?.document.uri;
    if (!selected || selected.scheme !== 'file' || !selected.path.endsWith('.lean')) throw new Error('Open a saved .lean file first.');
    if ((await lstat(selected.fsPath)).isSymbolicLink()) throw new Error('Open the original Lean file instead of a symbolic link, so imports and metadata have one location.');
    const uri = selected;
    const key = await realpath(uri.fsPath);
    if (shuttingDown) return;
    const existing = previews.get(key);
    if (existing && !existing.backend.running) existing.panel.dispose();
    // Read saved files through the backend; loading a Lean text document here
    // would start the Lean extension even when the user only wants to read.
    if (previews.has(key)) { previews.get(key)!.panel.reveal(); return; }
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before starting Glitnir.');
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const cwd = folder?.uri.fsPath ?? path.dirname(uri.fsPath);
    const config = vscode.workspace.getConfiguration('glitnir', uri);
    const memorySetting = config.inspect<number>('memoryLimitMb');
    const memoryLimitChosen = memorySetting?.globalValue !== undefined
      || memorySetting?.workspaceValue !== undefined || memorySetting?.workspaceFolderValue !== undefined;
    const epoch = environmentEpoch;
    const environment = await setup!.resolve(uri);
    if (!environment && starter && !shuttingDown) {
      void vscode.window.showInformationMessage('Notebook saved at ' + uri.fsPath, 'Open in Glitnir')
        .then(choice => { if (choice) void vscode.commands.executeCommand('glitnir.openPreview', uri); });
    }
    if (!environment || shuttingDown) return;
    if (epoch !== environmentEpoch) throw new Error('Glitnir settings changed during setup. Open the preview again.');
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before starting Glitnir.');
    if (previews.has(key)) { previews.get(key)!.panel.reveal(); return; }
    const computeEnv = await integrations.environment(uri, config.get<string>('executionBackend', 'local'));
    if (epoch !== environmentEpoch || shuttingDown) throw new Error('Glitnir settings changed. Open the preview again.');
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before starting Glitnir.');
    if (previews.has(key)) { previews.get(key)!.panel.reveal(); return; }
    const localEnv = {...(environment.processEnv ?? process.env),
        GLITNIR_ELABORATION_TIMEOUT_MS: String(config.get<number>('elaborationTimeoutMs', 600000)),
        // Left unset unless the user chose a value: the backend then sizes the default to the machine.
        ...(memoryLimitChosen ? {GLITNIR_MEMORY_LIMIT_MB: String(config.get<number>('memoryLimitMb', 16384))} : {})};
    const startServer = (file: string) => new Backend({
      python: environment.python, cwd, args: ['-I', '-B', '-u', '-m', 'glitnir.notebook', 'serve', file, '--port', '0'],
      env: {...localEnv, ...computeEnv, PYTHONUNBUFFERED: '1'},
      // Project cancellation stops Lean first, then removes its large snapshot.
      shutdownTimeoutMs: 60000,
      log: text => output.append(`[${path.basename(file)}] ${text}`),
    });
    const backend = startServer(uri.fsPath);
    let panel: vscode.WebviewPanel;
    try {
      panel = vscode.window.createWebviewPanel('glitnir.notebook', `Glitnir: ${path.basename(uri.fsPath)}`, vscode.ViewColumn.Active, {
        enableScripts: true, localResourceRoots: [media, ...[...integrations.entries.values()].map(item => item.resources)], retainContextWhenHidden: true,
      });
    } catch (error) { await backend.close(); throw error; }
    const development = context.extensionMode !== undefined && context.extensionMode === vscode.ExtensionMode.Development;
    const history = new RunHistory(context.workspaceState,uri.toString(),development);
    const odin = new OdinSession(development, context.secrets, history, gimle);
    const preview: Preview = {odin, panel, backend, uri, python: environment.python, ready: false, accepting: false};
    previews.set(key, preview);
    const gitHistory = new GitHistory(key);
    // Watch the parent so atomic replacements and loose files outside the
    // workspace are included. Match the filename literally, not as a glob.
    const source = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(uri.fsPath), '*'));
    const sourceChanged = (changed: vscode.Uri) => {
      if (changed.fsPath === uri.fsPath + '.glitnir-session.json') {
        void panel.webview.postMessage({type: 'reviewSessionChanged'});
        return;
      }
      if (changed.fsPath !== uri.fsPath) return;
      void panel.webview.postMessage({type: 'environmentChanged'});
      void panel.webview.postMessage({type: 'sourceChanged'});
    };
    const sourceEvents = [source.onDidChange(sourceChanged), source.onDidCreate(sourceChanged), source.onDidDelete(sourceChanged)];
    panel.onDidDispose(() => {
      odin.dispose();
      source.dispose(); sourceEvents.forEach(event => event.dispose());
      previews.delete(key); stop(preview);
    });
    async function replyToPreview(id: number, status: number, json: unknown): Promise<void> {
      // The request can finish after this preview closes or is replaced.
      if (previews.get(key) !== preview) return;
      try {
        await panel.webview.postMessage({type: 'response', id, status, json});
      } catch (error) {
        if (previews.get(key) === preview) output.appendLine(`Could not send reply to the preview: ${error}`);
      }
    }
    const positionKey = 'atlas.position.' + uri.toString();
    const currentPreview = () => previews.get(key) === preview;
    function guardPreview() {
      if (!currentPreview() || !vscode.workspace.isTrusted || shuttingDown || epoch !== environmentEpoch ||
          vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath !== cwd) {
        throw new Error('Notebook or workspace changed. Reopen the preview.');
      }
    }
    function guardRecheck() {
      guardPreview();
      if (dirty()) throw new Error('Save or revert unsaved Lean files before rechecking.');
    }

    let impactRun: {id:string; cancel:()=>void} | undefined;
    async function runRecheck(root: string, plan: RecheckPlan, impactToken?: string) {
      const count = plan.files.length;
      const label = count === 1 ? '1 notebook' : `${count} notebooks`;
      // Project health can target an arbitrary file outside the active notebook.
      if (count === 1 && !impactToken) {
        const choice = await vscode.window.showInformationMessage(`Recheck ${plan.files[0].file}?`,
          {modal:true,detail:'Checks the saved file. Rebuild changed imports first.'}, 'Recheck');
        if (choice !== 'Recheck') return;
      }
      let page = 0;
      for (let batch = recheckConfirmation(plan); batch; batch = recheckConfirmation(plan,page)) {
        const options = ['Recheck', ...(page ? ['Previous'] : []), ...(batch.more ? ['Next'] : [])];
        const choice = await vscode.window.showInformationMessage(batch.title, {modal:true,detail:batch.detail}, ...options);
        if (choice === 'Recheck') break;
        if (choice !== 'Next' && choice !== 'Previous') return;
        guardRecheck();
        page += choice === 'Next' ? 1 : -1;
      }
      guardRecheck();
      const job = Promise.resolve(vscode.window.withProgress({
        location:vscode.ProgressLocation.Notification, title:count === 1 ? 'Rechecking notebook' : `Rechecking ${label}`, cancellable:true,
      }, async (progress, token) => {
        let done = 0, cancelled = false, changed = false;
        const warnings: string[] = [];
        const touched = new Set<string>();
        const reportImpact = () => {
          if (impactRun && currentPreview() && done < count) void panel.webview.postMessage({type:'recheckProgress',progress:{
            token:impactToken, run:impactRun.id, current:done+1, total:count, file:plan.files[done].file, cancelling:cancelled,
          }});
        };
        const cancel = () => {
          if (cancelled) return;
          cancelled = true;
          reportImpact();
          void batchOwner?.backend.close();
        };
        if (impactToken) impactRun = {id:randomUUID(),cancel};
        const interrupt = () => { changed = true; cancel(); };
        const inputChanged = (input: vscode.Uri) => {
          if (input.fsPath.startsWith(root + path.sep)) interrupt();
        };
        const listeners = [
          token.onCancellationRequested(cancel), panel.onDidDispose(cancel),
          vscode.workspace.onDidChangeWorkspaceFolders(interrupt),
          dependencyChanges.onDidChange(inputChanged), dependencyChanges.onDidCreate(inputChanged),
          dependencyChanges.onDidDelete(inputChanged),
        ];
        const guard = () => {
          guardRecheck();
          if (cancelled || token.isCancellationRequested) throw new Error('Cancelled');
        };
        try {
          await runChecks(plan.files, async file => {
            const target = path.join(root,file);
            const workspace = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(target));
            if (!workspace || workspace.uri.fsPath !== cwd || await realpath(target) !== target ||
                !(await lstat(target)).isFile() || await projectRoot(cwd,target) !== root) {
              throw new Error('Project changed. Refresh Project health or reopen the impact graph.');
            }
            guard();
            progress.report({message:count === 1 ? file : `${done+1}/${count} · ${file}`});
            reportImpact();
            touched.add(target);
            const server = startServer(target);
            batchOwner = {backend:server,uri:vscode.Uri.file(target),stop:cancel};
            return server;
          },guard,(file,warning) => {
            if (warning) warnings.push(`${file}: ${warning}`);
            done++;
            progress.report({increment:100/count});
          });
          void vscode.window.showInformationMessage(`Rechecked ${label}. Review saved results in Project health.`);
        } catch (error) {
          if (!currentPreview() || shuttingDown) return;
          const summary = count === 1 ? plan.files[0].file : `${done} of ${count} notebooks completed.`;
          if (changed) throw new Error(`Project inputs changed. Refresh Project health or reopen the impact graph. ${summary}`);
          if (cancelled || token.isCancellationRequested) void vscode.window.showInformationMessage(`Recheck cancelled. ${summary}`);
          else throw new Error(`${plan.files[done]?.file ?? 'Recheck'}: ${error instanceof Error ? error.message : error}${count > 1 ? ' ' + summary : ''}`);
        } finally {
          if (impactRun) {
            impactRun = undefined;
            if (currentPreview()) void panel.webview.postMessage({type:'recheckProgress',progress:null});
          }
          batchOwner = undefined;
          for (const listener of listeners) listener.dispose();
          if (touched.size) touched.add(key);
          for (const file of touched) void previews.get(file)?.panel.webview.postMessage({type:'recordsChanged'});
          if (warnings.length) {
            output.appendLine(warnings.join('\n'));
            void vscode.window.showWarningMessage('Some check results have unverified inputs. See Glitnir output.');
          }
        }
      }));
      stopping.add(job);
      try { await job; } finally { stopping.delete(job); }
    }
    const requestRecheck = (root:string,plan:RecheckPlan,impactToken?:string) => {
      guardRecheck();
      if (rechecking) throw new Error('A project recheck is already in progress.');
      rechecking = true;
      void runRecheck(root,plan,impactToken).catch(error => {
        if (currentPreview()) void vscode.window.showErrorMessage(error.message);
      }).finally(() => { rechecking = false; });
    };
    const projectImpact = projectImpactSession(uri,currentPreview,requestRecheck);
    const goalKey = 'research.v2.' + uri.toString();
    const trackedGoals = () => loadGoals(context.workspaceState?.get<ResearchGoal[]>(goalKey),
      context.workspaceState?.get<ResearchGoal>('research.v1.' + uri.toString()));
    const projectHealth = projectHealthSession(uri,currentPreview,requestRecheck,context.workspaceState);
    let reviewWritePending = false;
    panel.webview.onDidReceiveMessage(async message => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'claimDiscussion' && Number.isSafeInteger(message.id)) {
        const target = preview.discussion;
        try {
          if (!target || !currentPreview() || !vscode.workspace.isTrusted) throw new Error();
          const source = await readSaved(key);
          const sha = createHash('sha256').update(source.toString('utf8').replaceAll('\r\n','\n')).digest('hex');
          if (dirty() || target.sha !== sha || preview.discussion !== target) throw new Error();
          const result = await requestDiscussion(target,gimle.current,message.body);
          if (preview.discussion !== target || gimle.current !== target.session || !vscode.workspace.isTrusted) throw new Error();
          await replyToPreview(message.id,200,result);
        } catch { await replyToPreview(message.id,409,{error:'Check access and the shared source.'}); }
        return;
      }
      if (message.type === 'integration' || message.type === 'openNotebookRequest') {
        try {
          if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
          for (const integration of integrations.entries.values()) {
            if (await integration.message?.(message, {uri, python: environment.python, post: value => panel.webview.postMessage(value)})) break;
          }
        } catch { void vscode.window.showErrorMessage('Editor integration could not handle the request.'); }
        return;
      }
      if (message.type === 'cancelRecheck') {
        if (impactRun && message.run === impactRun.id && currentPreview()) impactRun.cancel();
        return;
      }
      if (['projectImpact', 'projectHealth'].includes(message.type) && Number.isSafeInteger(message.id)) {
        const handler = message.type === 'projectHealth' ? projectHealth : projectImpact;
        try { await replyToPreview(message.id, 200, await handler(message.body)); }
        catch (error) { await replyToPreview(message.id, 409, {error:String(error)}); }
        return;
      }
      if (message.type === 'listLeanJobs' && Number.isSafeInteger(message.id)) {
        const response = await listLeanJobs(preview).then(
          json => ({status: 200, json}),
          () => ({status: 409, json: {}}),
        );
        await replyToPreview(message.id, response.status, response.json);
        return;
      }
      if (message.type === 'stopLeanJob' && Number.isSafeInteger(message.id)) {
        const id = message.body;
        const owner = preview.leanJob?.id === id ? preview.leanJob?.owner : preview.leanJobOwners?.get(id);
        let status = 200;
        let cancelled = false;
        try {
          cancelled = owner ? await stopLeanJob(owner, id) : false;
          if (cancelled && batchOwner && owner === batchOwner.backend) batchOwner.stop();
        } catch (error) {
          status = 409;
          if (previews.get(key) === preview) void vscode.window.showErrorMessage(String(error));
        }
        await replyToPreview(message.id, status, {cancelled});
        return;
      }
      if (message.type === 'odinRun' && Number.isSafeInteger(message.id)) {
        const session = gimle.current;
        try {
          if (message.body === 'signIn') restore.abort();
          if (message.body === 'workers' && session && vscode.workspace.isTrusted) {
            const status = await verificationPool(session.origin,session.key,AbortSignal.timeout(3500));
            await replyToPreview(message.id,200,gimle.current === session ? status : 'unknown');
            return;
          }
          if (message.body === 'signOut') {
            disconnectOdin();
            await replyToPreview(message.id, 200, null);
            return;
          }
          if (!gimle.current && !['signIn','disconnect'].includes(message.body)) throw new Error('Sign in with Gimle first.');
          const reviewing = ['review','apply','undo','retry'].includes(message.body?.kind);
          if (reviewing) {
            if (!folder) throw new Error('Open the Lake project folder in VS Code, then reopen this notebook to review the proof.');
            guardRecheck();
            if (config.get<string>('executionBackend','local') !== 'local') throw new Error('Proof review requires local checking.');
            if (preview.accepting || reviewWritePending) throw new Error('Another review is in progress.');
            preview.accepting = reviewWritePending = true;
          }
          let run;
          try {
            run = await odin.handle(message.body, cwd, key, dirty, environment.python, localEnv, {
              api:vscode,uri,backend,guard:guardRecheck,guardPreview,
              progress:(phase,cancelToken)=>{
                if (currentPreview()) void panel.webview.postMessage({type:'proofProgress',id:message.id,phase,cancelToken});
              },
              pins:()=>context.workspaceState.get<ProtectedTheorem[]>('protected.v1.' + uri.toString(),[]),
            });
          } finally {
            if (reviewing) preview.accepting = reviewWritePending = false;
          }
          if (message.body === 'signIn') announceLogin();
          await replyToPreview(message.id, 200, run);
        } catch (error) {
          if (error instanceof OdinKeyRejected && session && session === gimle.current) disconnectOdin(true);
          await replyToPreview(message.id, 400, {error:error instanceof Error ? error.message : 'Odin unavailable.'});
        }
        return;
      }
      if (message.type === 'reviewPoint' && Number.isSafeInteger(message.id)) {
        const storageKey = 'review.v1.' + uri.toString();
        let writing = false;
        try {
          if (!vscode.workspace.isTrusted) throw new Error('Workspace trust is required.');
          const action = message.body?.action;
          const response = await planSnapshot(backend);
          if (response.status !== 200 || response.json?.error || dirty() || response.json.sha256 !== message.body?.sha256) {
            throw new Error('Save Lean edits and reopen Changes after the notebook refreshes.');
          }
          if (!vscode.workspace.isTrusted || previews.get(key) !== preview) throw new Error('Review unavailable.');
          const current = reviewSource(response.json);
          if (action !== 'read' && reviewWritePending) throw new Error('Review is being updated. Please retry.');
          writing = action !== 'read';
          if (writing) reviewWritePending = true;
          const stored = context.workspaceState.get<Partial<ReviewPoint> & {marks?: ReviewMarks}>(storageKey);
          const previous = stored?.source && stored.history ? {source: stored.source, history: stored.history} : undefined;
          const pinKey = 'protected.v1.' + uri.toString();
          const pins = context.workspaceState.get<ProtectedTheorem[]>(pinKey, []);
          const goals = trackedGoals();
          const {goalToken, comparisonId, token} = reviewTokens(current, previous, pins, goals);
          const progress = reviewProgress(current, stored?.marks ?? []);
          let json: object = {};
          if (action === 'read') {
            const session = previous && await readSession(key, previous.source.sha256, current.sha256, previous.history[0]?.at);
            const plan = proofPlan(current);
            const research = researchOverview(current, goals, plan);
            json = {current, previous, token, pins, goalToken, research, plan, planToken:planToken(current), hasRuns:history.available, comparisonId, reviewed: progress.names, session};
          } else if (action === 'goal' || action === 'updateGoal' || action === 'prioritizeGoal' || action === 'clearGoal') {
            if (goalToken !== message.body.token) throw new Error('Review changed. Refresh before updating your research goal.');
            await context.workspaceState.update(goalKey, updateGoals(current, goals, action, message.body.name));
          } else if (action === 'mark' || action === 'unmark') {
            if (token !== message.body.token) throw new Error('Comparison changed. Refresh Review before marking this item.');
            const marks = progress.update(action, message.body.name);
            await context.workspaceState.update(storageKey, {...previous, marks});
            json = {reviewed: marks.map(([name]) => name)};
          } else if (action === 'protect' || action === 'unprotect') {
            if (token !== message.body.token) throw new Error('Review changed. Refresh before updating protection.');
            await context.workspaceState.update(pinKey, updateProtection(current, pins, action, message.body.name));
          } else if (action === 'save' || action === 'clear') {
            if (token !== message.body.token) throw new Error('Notebook or review point changed. Reopen Changes before confirming.');
            if (action === 'save' && current.preview?.check?.status === 'running') throw new Error('Wait for Check to finish before setting a baseline.');
            const point = action === 'save' ? markReviewed(current, previous) : undefined;
            await context.workspaceState.update(storageKey, point);
          } else throw new Error('Unknown review action.');
          await panel.webview.postMessage({type: 'response', id: message.id, status: 200, json});
        } catch (error) {
          await panel.webview.postMessage({type: 'response', id: message.id, status: 409, json: {error: String(error)}});
        } finally {
          if (writing) reviewWritePending = false;
        }
        return;
      }
      if (message.type === 'atlasPosition') {
        if (typeof message.body === 'string' && message.body.length <= 4096 && vscode.workspace.isTrusted) {
          try { await context.workspaceState.update(positionKey, message.body); }
          catch { /* Reading still works when workspace storage is unavailable. */ }
        }
        return;
      }
      if (message.type === 'ready') {
        preview.ready = true;
        if (vscode.workspace.isTrusted) {
          if (gimle.current) bindDiscussion(preview);
          if (gimle.current) void panel.webview.postMessage({type:'gimleConnected',login:gimle.current.account.login});
          else restoreAccount();
          const pins = context.workspaceState.get<ProtectedTheorem[]>('protected.v1.' + uri.toString());
          if (pins?.length) void panel.webview.postMessage({type: 'protectedTheorems', pins});
        }
        updateState();
        for (const integration of integrations.entries.values()) {
          void integration.ready?.({uri, python: environment.python, post: value => panel.webview.postMessage(value)}).catch(() => {});
        }
        if (preview.pendingReveal) {
          void panel.webview.postMessage(preview.pendingReveal);
          preview.pendingReveal = undefined;
        }
        return;
      }
      if (['gitHistory', 'gitDiff'].includes(message.type) && Number.isSafeInteger(message.id)) {
        try {
          if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
          const json = message.type === 'gitHistory' ? await gitHistory.read() : {diff: await gitHistory.diff(message.body)};
          await panel.webview.postMessage({type: 'response', id: message.id, status: 200, json});
        } catch (error) {
          await panel.webview.postMessage({type: 'response', id: message.id, status: 409, json: {error: String(error)}});
        }
        return;
      }
      if (message.type === 'clipboard' && Number.isSafeInteger(message.id)) {
        try {
          if (typeof message.body !== 'string' || message.body.length > 100000) throw new Error('Invalid clipboard text.');
          await vscode.env.clipboard.writeText(message.body);
          await panel.webview.postMessage({type: 'response', id: message.id, status: 200});
        } catch {
          await panel.webview.postMessage({type: 'response', id: message.id, status: 400});
        }
        return;
      }
      if (message.type === 'giveFeedback') {
        await vscode.commands.executeCommand('glitnir.giveFeedback');
        return;
      }
      if (message.type === 'external') {
        try {
          if (typeof message.href !== 'string' || message.href.length > 4096 || /\s/.test(message.href)) throw new Error();
          const parsed = new URL(message.href);
          if (!(parsed.protocol === 'https:' && parsed.hostname
              || parsed.protocol === 'mailto:' && parsed.pathname)) throw new Error();
          await vscode.env.openExternal(vscode.Uri.parse(message.href, true));
        } catch { void vscode.window.showErrorMessage('Invalid external link.'); }
        return;
      }
      if (message.type === 'source') {
        try {
          const document = await vscode.workspace.openTextDocument(uri);
          if (message.index === undefined) {
            await vscode.window.showTextDocument(document, {viewColumn: vscode.ViewColumn.One});
          } else {
            if (document.isDirty) throw new Error('Save or revert the Lean file before selecting a saved notebook cell.');
            const snapshot = (await backend.request('/api/notebook')).json;
            if (typeof message.sha256 !== 'string') throw new Error('Missing saved notebook identity.');
            const bounds = sourceCell(snapshot, document.getText(), message.index, message.sha256, message.range);
            const observed = message.trace ? (await backend.request('/api/proof/trace')).json : undefined;
            const tactic = message.trace ? sourceTactic(snapshot, document.getText(), message.index, message.sha256, observed, message.trace) : undefined;
            const range = tactic ? new vscode.Range(tactic.start.line - 1, tactic.start.character, tactic.end.line - 1, tactic.end.character)
              : new vscode.Range(bounds.start - 1, 0, bounds.end - 1, document.lineAt(bounds.end - 1).text.length);
            const editor = await vscode.window.showTextDocument(document, {viewColumn: vscode.ViewColumn.One});
            if (document.isDirty) throw new Error('The Lean file changed while opening it. Save and try again.');
            sourceCell(snapshot, document.getText(), message.index, message.sha256, message.range);
            editor.selection = new vscode.Selection(range.start, range.start);
            editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
          }
        }
        catch (error) { void vscode.window.showErrorMessage(String(error)); }
        return;
      }
      if (message.type === 'acceptDecision') {
        // The preview names only a decision; its block comes from the backend.
        if (preview.accepting) { void vscode.window.showErrorMessage('A decision is already being accepted.'); return; }
        preview.accepting = true;
        try {
          if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
          const document = await vscode.workspace.openTextDocument(uri);
          const accepted = await acceptDecision(vscode, document, path => backend.request(path), message.key,
            proposal => reviewDecision(vscode, document, proposal));
          if (!accepted) return;
          void vscode.window.showInformationMessage('Proposal saved. Run Check to verify the updated notebook.');
        } catch (error) { void vscode.window.showErrorMessage(String(error)); }
        finally { preview.accepting = false; }
        return;
      }
      if (message.type === 'exportTarget' && Number.isSafeInteger(message.id)) {
        preview.exportTarget = undefined;
        try {
          if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
          if (!Array.isArray(message.body) || message.body.length > 512
              || message.body.some((module: unknown) => typeof module !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(module))) {
            throw new Error('Invalid sibling export list.');
          }
          const modules = [...new Set<string>(message.body)].sort();
          const target = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(uri.fsPath.replace(/\.lean$/i, '') + '.html'),
            filters: {'HTML page': ['html']}, title: 'Export saved notebook as HTML',
          });
          if (!target) {
            void panel.webview.postMessage({type: 'response', id: message.id, status: 200, json: {saved: false, siblings: []}});
            return;
          }
          if (target.scheme !== 'file' || !target.fsPath.endsWith('.html')) throw new Error('Choose a local .html file for the export.');
          const directory = await realpath(path.dirname(target.fsPath));
          const destination = vscode.Uri.file(path.join(directory, path.basename(target.fsPath)));
          const siblings: string[] = [];
          await Promise.all(modules.map(async module => {
            try {
              if ((await lstat(path.join(directory, `${module}.html`))).isFile()) siblings.push(module);
            } catch { /* A missing or unreadable sibling is plain text in the export. */ }
          }));
          siblings.sort();
          const token = randomUUID();
          preview.exportTarget = {token, uri: destination};
          void panel.webview.postMessage({type: 'response', id: message.id, status: 200, json: {saved: true, token, siblings}});
        } catch (error) {
          void panel.webview.postMessage({type: 'response', id: message.id, status: 409, json: {error: String(error)}});
        }
        return;
      }
      if (message.type === 'export' && Number.isSafeInteger(message.id)) {
        try {
          if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
          const prepared = preview.exportTarget;
          const bodyObject = message.body && typeof message.body === 'object' && !Array.isArray(message.body);
          const structured = typeof message.token === 'string' || bodyObject;
          if (structured) preview.exportTarget = undefined;
          const html = bodyObject ? message.body.html : message.body;
          if (typeof html !== 'string' || Buffer.byteLength(html) > 20_000_000) throw new Error('Invalid or oversized HTML export.');
          let target: vscode.Uri | undefined;
          if (structured) {
            const token = bodyObject ? message.body.token : message.token;
            if (!prepared || typeof token !== 'string' || token !== prepared.token) throw new Error('Invalid or expired HTML export destination.');
            target = prepared.uri;
          } else {
            preview.exportTarget = undefined;
            target = await vscode.window.showSaveDialog({
              defaultUri: vscode.Uri.file(uri.fsPath.replace(/\.lean$/i, '') + '.html'),
              filters: {'HTML page': ['html']}, title: 'Export saved notebook as HTML',
            });
          }
          if (target) {
            if (target.scheme !== 'file' || !target.fsPath.endsWith('.html')) throw new Error('Choose a local .html file for the export.');
            await writeHTMLExport(target, html);
          }
          void panel.webview.postMessage({type: 'response', id: message.id, status: 200, json: {saved: !!target}});
        } catch (error) {
          void panel.webview.postMessage({type: 'response', id: message.id, status: 409, json: {error: String(error)}});
        }
        return;
      }
      if (message.type === 'reference' && typeof message.module === 'string') {
        try {
          if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
          const snapshot = (await backend.request('/api/notebook')).json;
          const link = snapshot.references?.find((item: any) => item.module === message.module);
          if (!link || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(link.module)) throw new Error('This notebook is no longer available.');
          await openPreview(vscode.Uri.file(path.join(path.dirname(uri.fsPath), `${link.module}.lean`)));
        } catch (error) { void vscode.window.showErrorMessage(String(error)); }
        return;
      }
      if (message.type === 'prepareCheck' && Number.isSafeInteger(message.id)) {
        const reply = (status: number, json: object) => panel.webview.postMessage({type: 'response', id: message.id, status, json});
        try {
          if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
          if (preview.accepting) throw new Error('Wait for proof review to finish.');
          const unsaved = vscode.workspace.textDocuments.filter(d => d.isDirty && d.uri.path.endsWith('.lean'));
          const document = unsaved.find(d => d.uri.scheme === 'file' && d.uri.fsPath === uri.fsPath);
          if (unsaved.some(d => d !== document)) throw new Error('Save or revert other unsaved Lean files before checking.');
          if (!document) { await reply(200, {sha256: null}); return; }
          if (!await document.save() || document.isDirty) throw new Error('Glitnir could not save the notebook. Check the editor and try again.');
          if (previews.get(key) !== preview || !vscode.workspace.isTrusted) throw new Error('The notebook preview changed. Open it again before checking.');
          const savedText = document.getText().replace(/\r\n/g, '\n');
          const savedVersion = document.version;
          const snapshot = await backend.request('/api/notebook');
          const sha256 = snapshot.json?.sha256;
          if (snapshot.status !== 200 || snapshot.json?.error || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
            throw new Error('Glitnir could not read the notebook after saving.');
          }
          // VS Code can omit a UTF-8 BOM from getText(); the backend includes it.
          const matchesSave = [savedText, '\uFEFF' + savedText].some(text => createHash('sha256').update(text).digest('hex') === sha256);
          if (!matchesSave || document.version !== savedVersion || dirty()) throw new Error('Lean files changed while saving. Try Check again.');
          updateState();
          await reply(200, {sha256});
        } catch (error) {
          await reply(409, {error: error instanceof Error ? error.message : String(error)});
        }
        return;
      }
      if (message.type !== 'request' || !Number.isSafeInteger(message.id) || typeof message.path !== 'string') return;
      const method = message.method ?? 'GET';
      try {
        if (!vscode.workspace.isTrusted) throw new Error('The workspace is no longer trusted.');
        if (heldWhileDirty(message.path, method, dirty())) throw new Error('Save or revert unsaved Lean files before running preview actions. The preview shows saved files.');
        if (message.body !== undefined && typeof message.body !== 'string') throw new Error('Invalid request body');
        const reply = await backend.request(message.path, method, message.body);
        if (reply.status === 200 && (message.path === '/api/notebook' || message.path.startsWith('/api/linked?'))) {
          const holder = reply.json?.lean_job;
          preview.leanJob = undefined;
          if (holder && typeof holder.id === 'string' && LEAN_JOB_ID.test(holder.id)) {
            const owner = jobOwners().find(p => p.backend.ownsProcess(holder.owner_pid));
            // Impact runs a dedicated backend, even in the preview that started it.
            holder.impact_recheck = Boolean(impactRun && batchOwner && owner === batchOwner);
            if (holder.can_stop === true && owner) preview.leanJob = {id: holder.id, owner: owner.backend};
          }
          if (holder) {
            delete holder.owner_pid;
            holder.can_stop = Boolean(preview.leanJob);
          }
        }
        // Only the active local notebook receives workspace goals. Keep this
        // metadata separate from the notebook that can be shared or exported.
        const research = reply.status === 200 && message.path === '/api/notebook' &&
          Array.isArray(reply.json?.project_claims) ? goalGraph(reply.json, trackedGoals()) : undefined;
        void panel.webview.postMessage({type: 'response', id: message.id, ...reply, research});
      } catch (error) {
        void panel.webview.postMessage({type: 'response', id: message.id, status: 409, json: {error: String(error)}});
      }
    });
    try {
      panel.webview.html = previewHtml(panel.webview, media, context.workspaceState?.get<string>(positionKey), [...integrations.entries.values()], /^OddSum(-[0-9]+)?\.lean$/.test(path.basename(uri.fsPath)));
      await backend.ready;
      updateState();
    }
    catch (error) {
      if (previews.get(key) === preview) {
        panel.dispose();
        throw new Error(`${error} Configure glitnir.pythonPath; see Output → Glitnir.`);
      }
    }
  }
  const dependencyChanges = vscode.workspace.createFileSystemWatcher('**/{*.lean,*.olean,*.ir,*.ir.sig,*.so,*.dylib,lean-toolchain,lakefile.toml,lake-manifest.json}');
  const invalidateObservations = () => {
    for (const preview of previews.values()) void preview.panel.webview.postMessage({type: 'environmentChanged'});
  };
  context.subscriptions.push(dependencyChanges, dependencyChanges.onDidChange(invalidateObservations),
    dependencyChanges.onDidCreate(invalidateObservations), dependencyChanges.onDidDelete(invalidateObservations));
  for (const [command, action] of Object.entries({reviewNext: 'next', reviewPrevious: 'previous', reviewHelp: 'help'})) {
    context.subscriptions.push(vscode.commands.registerCommand(`glitnir.${command}`, () => {
      const preview = [...previews.values()].find(p => p.panel.active);
      if (preview) void preview.panel.webview.postMessage({type: 'reviewCommand', action});
      else void vscode.window.showInformationMessage('Focus a Glitnir notebook to use its review commands.');
    }));
  }
  function disconnectOdin(expired = false) {
    restore.abort();
    gimle.current = undefined;
    for (const picker of pickers) picker.cancel();
    for (const panel of inboxes) panel.dispose();
    for (const preview of previews.values()) {
      preview.discussion = undefined;
      preview.odin.disconnect();
      void preview.panel.webview.postMessage({type:'odinDisconnected',expired});
    }
  }
  context.subscriptions.push(vscode.commands.registerCommand('glitnir.disconnectOdin', () => disconnectOdin()));
  context.subscriptions.push(vscode.commands.registerCommand('glitnir.forgetGimleKey', async () => {
    disconnectOdin();
    try {
      await forgetOdinKey(context.secrets);
      void vscode.window.showInformationMessage('Gimle API key forgotten. Odin runs disconnected in this window.');
    } catch {
      void vscode.window.showErrorMessage('Odin disconnected, but VS Code could not remove the saved Gimle API key. Try again.');
    }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('glitnir.openSettings',
    () => vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`)));
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(event => {
      if (executionSettings.some(key => event.affectsConfiguration('glitnir.' + key))) environmentEpoch++;
      let closed = false;
      for (const preview of previews.values()) {
        if (executionSettings.some(key => event.affectsConfiguration('glitnir.' + key, preview.uri))) {
          preview.panel.dispose(); closed = true;
        }
      }
      if (closed) void vscode.window.showInformationMessage('Glitnir environment settings changed. Open the preview again to use them.');
    }),
    vscode.commands.registerCommand('glitnir.giveFeedback', async () => {
      try {
        const opened = await vscode.env.openExternal(vscode.Uri.parse('https://github.com/gimlelabs/glitnir/issues/new/choose'));
        if (opened) return;
      } catch { /* The browser may be unavailable. */ }
      void vscode.window.showErrorMessage('Could not open GitHub. Visit github.com/gimlelabs/glitnir/issues to give feedback.');
    }),
    vscode.commands.registerCommand('glitnir.setupAgent', async () => {
      try { await setupAgent(context); } catch (error) { void vscode.window.showErrorMessage(String(error)); }
    }),
    ...['findProjectClaim', 'showClaimImpact'].map(command => vscode.commands.registerCommand(`glitnir.${command}`, async () => {
      const active = [...previews.values()].find(preview => preview.panel.active)?.uri ?? vscode.window.activeTextEditor?.document.uri;
      try { await searchProject(active, command === 'showClaimImpact'); }
      catch (error) { void vscode.window.showErrorMessage(String(error)); }
    })),
    ...['glitnir.openSharedClaim','glitnir.projectDiscussions','glitnir.projectWorkspace','glitnir.shareProject'].map(command=>vscode.commands.registerCommand(command,async()=>{
      try {
        if (!vscode.workspace.isTrusted) throw new Error();
        if (!gimle.current) await restoreAccount();
        if (!vscode.workspace.isTrusted) return;
        if (!gimle.current) {
          const preview = [...previews.values()].find(item=>item.panel.active);
          if (!preview) {
            void vscode.window.showInformationMessage('Open a trusted Glitnir notebook to sign in first.');
            return;
          }
          const file = preview.uri.fsPath;
          await preview.odin.handle('signIn',path.dirname(file),file,dirty);
          announceLogin();
        }
        if (command === 'glitnir.projectWorkspace' || command === 'glitnir.shareProject') {
          const active = [...previews.values()].find(item=>item.panel.active)?.uri ?? vscode.window.activeTextEditor?.document.uri;
          try { await openWorkspace(context,gimle,inboxes,media,active,command==='glitnir.shareProject'); }
          catch (error) { void vscode.window.showErrorMessage(error instanceof Error ? error.message : 'Project unavailable.'); }
          return;
        }
        if (command === 'glitnir.projectDiscussions') {
          await projectInbox(gimle,inboxes,pickers);
          return;
        }
        const session = gimle.current;
        if (!session) return;
        const link = await vscode.window.showInputBox({title:'Open shared claim · '+session.account.login, prompt:'Paste a Gimle claim link to read its saved revision.'});
        if (!link || gimle.current !== session) return;
        const saved = await downloadClaim(session,link.trim());
        if (gimle.current !== session || !vscode.workspace.isTrusted) return;
        const panel = vscode.window.createWebviewPanel('glitnir.sharedClaim','Shared · '+saved.name,vscode.ViewColumn.Active,
          {enableScripts:true,localResourceRoots:[media]});
        inboxes.add(panel);
        panel.onDidDispose(()=>inboxes.delete(panel));
        panel.webview.html = previewHtml(panel.webview,media,'',[],false,saved);
      } catch {
        void vscode.window.showErrorMessage(command === 'glitnir.openSharedClaim'
          ? 'Could not open this shared claim. Check the link, signed-in server and revision access.'
          : 'Could not open project discussions. Check workspace trust, sign-in and server availability.');
      }
    })),
    vscode.commands.registerCommand('glitnir.shareNotebook', async () => {
      const active = [...previews.values()].find(preview => preview.panel.active);
      try { await shareNotebook(active, gimle, dirty, announceLogin, target => { if (active) bindDiscussion(active,target); }); }
      catch (error) { void vscode.window.showErrorMessage(error instanceof Error ? error.message : 'Sharing failed.'); }
    }),
    vscode.commands.registerCommand('glitnir.openPreview', async uri => {
      try { await openPreview(uri); } catch (error) { void vscode.window.showErrorMessage(String(error)); }
    }),
    vscode.commands.registerCommand('glitnir.revealCell', async () => {
      try {
        const editor = vscode.window.activeTextEditor;
        if (!editor || editor.document.uri.scheme !== 'file' || !editor.document.uri.path.endsWith('.lean')) throw new Error('Open a Lean source editor first.');
        if (editor.document.isDirty) throw new Error('Save or revert the Lean file before revealing its notebook cell.');
        const uri = editor.document.uri;
        const line = editor.selection.active.line + 1;
        const version = editor.document.version;
        await openPreview(uri);
        const preview = previews.get(await realpath(uri.fsPath));
        if (!preview) return;
        const snapshot = (await preview.backend.request('/api/notebook')).json;
        if (editor.document.isDirty || editor.document.version !== version) throw new Error('The Lean file changed. Save and try again.');
        const index = cellAtLine(snapshot, editor.document.getText(), line);
        if (index !== undefined) {
          const reveal = {type: 'revealCell', index, sha256: snapshot.sha256, line, character: editor.selection.active.character};
          if (preview.ready) await preview.panel.webview.postMessage(reveal);
          else preview.pendingReveal = reveal;
        }
      } catch (error) { void vscode.window.showErrorMessage(String(error)); }
    }),
    vscode.commands.registerCommand('glitnir.setup' , async requested => {
      try {
        if (vscode.env.remoteName || process.platform === 'win32') throw new Error('Glitnir setup supports local Linux and macOS windows.');
        const uri = requested ?? vscode.window.activeTextEditor?.document.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri;
        if (!uri || uri.scheme !== 'file') throw new Error('Open a local workspace or Lean file first.');
        await setup!.resolve(uri, true);
      } catch (error) {
        if (shuttingDown) return;
        if (await vscode.window.showErrorMessage(String(error), 'Read Setup Guide') === 'Read Setup Guide') await openSetupGuide(context);
      }
    }),
    vscode.commands.registerCommand('glitnir.setupBackendForThisVersion', async () => {
      try { await upgrade!.run(); } catch (error) { if (!shuttingDown) void vscode.window.showErrorMessage(String(error)); }
    }),
    vscode.commands.registerCommand('glitnir.installExtensionPackage', async requested => {
      try { await packages!.install(requested); } catch (error) { if (!shuttingDown) void vscode.window.showErrorMessage(String(error)); }
    }),
    vscode.commands.registerCommand('glitnir.copyValidationCommand', async () => {
      try {
        const document = vscode.window.activeTextEditor?.document;
        if (vscode.env.remoteName || !document || document.uri.scheme !== 'file' || !document.uri.fsPath.endsWith('.lean') || document.isDirty) throw new Error('Open a saved local Lean file to copy its validation command.');
        const environment = await setup!.resolve(document.uri);
        if (!environment) return;
        await vscode.env.clipboard.writeText(validationCommand(environment, document.uri.fsPath));
        void vscode.window.showInformationMessage('Glitnir validation command copied. Give it to your agent or run it in a terminal; it checks without writing notebook metadata.');
      } catch (error) { if (!shuttingDown) void vscode.window.showErrorMessage(String(error)); }
    }),
    vscode.workspace.onDidChangeTextDocument(updateState),
    vscode.workspace.onDidSaveTextDocument(document => {
      updateState();
      if (document.uri.path.endsWith('.lean')) for (const preview of previews.values()) void preview.panel.webview.postMessage({type: 'environmentChanged'});
      for (const preview of previews.values()) if (document.uri.fsPath === preview.uri.fsPath) void preview.panel.webview.postMessage({type: 'sourceChanged'});
    }),
    vscode.workspace.onDidCloseTextDocument(updateState),
  );
  return {
    apiVersion: 1,
    registerIntegration: integrations.register.bind(integrations),
    resolveEnvironment: (uri: vscode.Uri) => setup!.resolve(uri),
    activeNotebook: () => [...previews.values()].find(p => p.panel.active)?.uri,
    invalidate: () => { environmentEpoch++; for (const preview of [...previews.values()]) preview.panel.dispose(); },
    // Existing recovery journals and scoped secrets retain their original owner.
    handoffStorage: {globalStorageUri: context.globalStorageUri, globalState: context.globalState, secrets: context.secrets},
  };

}

/** Await all owned servers, including those whose tabs were already closed. */
export async function deactivate(): Promise<void> {
  shuttingDown = true;
  setup?.dispose();
  packages?.dispose();
  upgrade?.dispose();
  const active = [...previews.values()];
  for (const preview of active) preview.panel.dispose();
  await Promise.all([...active.map(p => p.backend.close()), ...stopping]);
  previews.clear();
}
