/** Shared project UI. Only native VS Code commands may read and upload local files. */
import * as vscode from 'vscode';

import type { GimleWindow } from './odin-session';
import { projectRoot } from './project-claims';
import {
  captureProject,
  collaborate,
  invitations,
  digest,
  projectRequest,
  researchConsent,
  RevisionInputError,
} from './project-version';
import { projectTransfer } from './project-transfer';
import { projects } from './share-project';

export async function openWorkspace(
  context: vscode.ExtensionContext,
  gimle: GimleWindow,
  panels: Set<vscode.WebviewPanel>,
  media: vscode.Uri,
  active: vscode.Uri | undefined,
  share: boolean,
) {
  const session = gimle.current;
  if (!session) return;
  const connected = () => session === gimle.current && vscode.workspace.isTrusted;
  const available = await projects(session);
  available.push(...(await invitations(session)));
  if (!available.length) throw Error('Create a project in Gimle first.');
  const project = await vscode.window.showQuickPick(available, {
    title: (share ? 'Share Lake project' : 'Open project workspace') + ' · ' + session.account.login,
    placeHolder: 'Choose a private Gimle project',
  });
  if (!project || !connected()) return;
  const load = (id = '') => projectRequest(session, project.id, id);
  const history = await load();
  if (!connected()) return;
  let focus = '';
  if (share) {
    const folder =
      (active && vscode.workspace.getWorkspaceFolder(active)) ??
      (vscode.workspace.workspaceFolders?.length === 1 ? vscode.workspace.workspaceFolders[0] : undefined);
    if (!folder || folder.uri.scheme !== 'file')
      throw Error('Open the Lake project folder and select a Lean file first.');
    const root = await projectRoot(
      folder.uri.fsPath,
      active?.scheme === 'file' && active.fsPath.endsWith('.lean') ? active.fsPath : undefined,
    );
    const key = 'glitnir.projectBase.' + digest(JSON.stringify([root, session.origin, project.id]));
    let base = context.workspaceState.get<string>(key) ?? null;
    const proposing = history.owner === false;
    if (proposing) {
      const choices = history.versions
        .filter((v: { role: string }) => v.role === 'propose')
        .map((v: { id: string; title: string; num: number }) => ({
          label: 'R' + v.num + ' · ' + v.title,
          description: v.id.slice(0, 12),
          id: v.id,
        }));
      if (!choices.length) throw Error('Ask the project owner for permission to propose proofs.');
      const selected = await vscode.window.showQuickPick<vscode.QuickPickItem & { id: string }>(choices, {
        title: 'Which revision did you edit?',
        placeHolder: 'Choose the base of your proof proposal',
      });
      if (!selected || typeof selected === 'string') return;
      base = selected.id;
    } else if (base !== history.head && history.head) {
      const selection = await vscode.window.showQuickPick<vscode.QuickPickItem & { id: string }>(
        history.versions
          .map((r: { id: string; title: string }) => ({
            label:
              r.id.slice(0, 12) +
              (base === r.id ? ' · Previous base' : r.id === history.head ? ' · Current' : ''),
            description: r.title,
            id: r.id,
          }))
          .sort((a: { id: string }, b: { id: string }) => Number(b.id === base) - Number(a.id === base)),
        {
          title: 'Which revision did these files start from?',
          placeHolder: 'Choose the actual base or cancel to keep your work private.',
        },
      );
      if (!selection || typeof selection === 'string') return;
      base = selection.id;
    }
    const clean = () =>
      connected() &&
      !vscode.workspace.textDocuments.some(
        (d) =>
          d.isDirty && /(?:\.lean|lakefile\.toml|lean-toolchain|lake-manifest\.json)$/.test(d.uri.fsPath),
      );
    if (!clean()) throw Error('Save project edits before sharing.');
    const snapshot = await captureProject(root);
    const title = (
      await vscode.window.showInputBox({
        title: 'Describe this revision',
        placeHolder: 'What changed?',
        validateInput: (v) =>
          !v.trim() || v.length > 120 ? 'Enter a title of 1–120 characters.' : undefined,
      })
    )?.trim();
    if (!title || !clean()) return;
    const stale = base !== history.head;
    const action = proposing
      ? 'Submit proof proposal'
      : stale
        ? 'Keep separate revision'
        : 'Share as current';
    const options = proposing || stale ? [action] : [action, 'Save proposal'];
    const choice = await vscode.window.showWarningMessage(
      `Share ${snapshot.files.length} Lean file${snapshot.files.length === 1 ? '' : 's'} with ${project.label}?`,
      {
        modal: true,
        detail:
          session.account.login +
          ' · ' +
          session.origin +
          '\nProject ' +
          project.id +
          '\n' +
          root +
          '\n\nSend saved Lean source, recorded claim checks, dependency names and Lake configuration. Inspect for private data first. No local files will change.' +
          '\nBase ' +
          (base?.slice(0, 12) ?? 'none') +
          ' · Current ' +
          (history.head?.slice(0, 12) ?? 'none') +
          (proposing
            ? '\nOnly one tactic proof may change. The owner will review the entire snapshot.'
            : stale
              ? '\nThe shared project moved. Both revisions will be retained.'
              : '\nIncomplete records and admissions stay separate.') +
          '\n\n' +
          [...Object.keys(snapshot.config), ...snapshot.files.map((f) => f.path)].join('\n'),
      },
      ...options,
    );
    if (!choice || !clean()) return;
    const body = JSON.stringify({ ...snapshot, title, base, proposal: proposing || choice !== action });
    if (JSON.stringify(snapshot) !== JSON.stringify(await captureProject(root)) || !clean())
      throw Error('Saved project changed. Review it again.');
    const receipt = await projectRequest(session, project.id, '', body);
    if (!connected()) return;
    focus = receipt.id;
    if (receipt.head === focus) await context.workspaceState.update(key, focus);
    else if (!proposing)
      void vscode.window.showInformationMessage(
        'Saved separately · ' + receipt.state + '. The shared revision is unchanged.',
      );
  }
  if (!connected()) return;
  const panel = vscode.window.createWebviewPanel(
    'glitnir.projectWorkspace',
    'Glitnir · ' + project.label,
    vscode.ViewColumn.Active,
    { enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: true },
  );
  panels.add(panel);
  panel.onDidDispose(() => panels.delete(panel));
  const web = panel.webview;
  const asset = (name: string) => web.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
  web.onDidReceiveMessage(async (message) => {
    if (!connected() || typeof message?.version !== 'string' || !Number.isSafeInteger(message.seq)) return;
    try {
      let value;
      const { action, version, transfer } = message;
      if (transfer === 'export' || transfer === 'sync') {
        value = await projectTransfer(
          session,
          project.id,
          version,
          transfer,
          () => connected() && panels.has(panel),
        );
      } else if (action) {
        const detail = researchConsent(action);
        if (detail) {
          if (!/^[a-f0-9]{64}$/.test(version)) throw Error('Invalid revision.');
          const confirmation = await vscode.window.showWarningMessage(
            'Confirm shared research · ' + session.account.login,
            {
              modal: true,
              detail: session.origin + '\nProject ' + project.id + '\nRevision ' + version + '\n\n' + detail,
            },
            'Confirm',
          );
          if (!connected() || !panels.has(panel)) return;
          if (!confirmation) return void web.postMessage({ seq: message.seq, value: { cancelled: true } });
        }
        value = await collaborate(session, project.id, version, action);
      } else value = await load(version);
      if (connected() && panels.has(panel)) await web.postMessage({ seq: message.seq, value });
    } catch (error) {
      if (panels.has(panel))
        void web.postMessage({
          seq: message.seq,
          error: true,
          detail: error instanceof RevisionInputError ? error.message : undefined,
        });
    }
  });
  web.html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${web.cspSource}; style-src ${web.cspSource};">
    <div id="project-workspace" data-version="${focus}" data-css="${asset('project-workspace.css')}">Loading project…</div>
    <script src="${asset('project-model.js')}"></script><script src="${asset('project-workspace.js')}"></script>`;
}
