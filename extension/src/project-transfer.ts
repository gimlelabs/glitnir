/** Explicit local transfers from the shared, read-only project view. */
import { randomUUID } from 'node:crypto';
import { realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { acceptSharedProof } from './accept-decision';
import { projectRoot } from './project-claims';
import { RevisionInputError, captureProject, collaborate, digest, projectRequest } from './project-version';
import { syncEdit } from './revision-transfer';

type Session = { origin: string; key: string };

function contains(folder: string, file: string) {
  const path = relative(folder, file);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

/** VS Code can keep separate buffers for the same file through different links. */
async function checkLocalEdits(folder: string, root: string, target: string) {
  const dirty = () => vscode.workspace.textDocuments.filter((d) => d.isDirty && d.uri.scheme === 'file');
  const documents = new Set(dirty());
  if (!documents.size) return;
  const unsaved = new RevisionInputError('Save local edits first.');
  const proof = await stat(target, { bigint: true });
  for (const { uri } of documents) {
    // Include new or deleted files in the chosen workspace even if realpath fails.
    if (contains(folder, uri.fsPath) || contains(root, uri.fsPath)) throw unsaved;
    try {
      const file = await realpath(uri.fsPath);
      if (contains(root, file)) throw unsaved;
      const other = await stat(file, { bigint: true });
      if (proof.dev === other.dev && proof.ino === other.ino) throw unsaved;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw unsaved;
    }
  }
  // A new dirty buffer may have appeared while resolving the earlier ones.
  if (dirty().some((d) => !documents.has(d))) throw unsaved;
}

export async function projectTransfer(
  session: Session,
  project: string,
  version: string,
  mode: 'sync' | 'export',
  connected: () => boolean,
) {
  if (!connected() || !/^[a-f0-9]{64}$/.test(version)) throw new RevisionInputError('Choose a revision.');
  const load = (id = '') => projectRequest(session, project, id);
  if (mode === 'export') {
    const file = await vscode.window.showSaveDialog({
      title: 'Save private Lean sources and verification evidence to a new file',
      defaultUri: vscode.Uri.joinPath(
        vscode.Uri.file(homedir()),
        'glitnir-' + version.slice(0, 12) + '.json',
      ),
      filters: { 'Replay bundle': ['json'] },
    });
    if (!connected() || !file || file.scheme !== 'file' || !file.fsPath.endsWith('.json')) return false;
    const response = await fetch(session.origin + '/v1/odin/projects/' + project + '/versions/' + version, {
      headers: { Authorization: 'Bearer ' + session.key },
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    const source = await response.text();
    if (!response.ok || digest(source) !== version) throw new RevisionInputError('Revision digest mismatch.');
    const evidence = await collaborate(session, project, version, { op: 'evidence' });
    if (!connected()) return false;
    await writeFile(file.fsPath, JSON.stringify({ format: 'glitnir.replay/v1', version, source, evidence }), {
      flag: 'wx',
      mode: 0o600,
    });
    return true;
  }
  const history = await load();
  const entry = history.versions.find((r: { id: string }) => r.id === version);
  if (!history.owner || history.head !== version || !entry?.base || entry.submission?.decision !== 'accept')
    throw new RevisionInputError('Select the current accepted proof.');
  const path = entry.submission.path;
  const [base, next] = await Promise.all([load(entry.base), load(version)]);
  if (next.base !== entry.base) throw new RevisionInputError('Revision parent mismatch.');
  const folder = await vscode.window.showWorkspaceFolderPick({
    placeHolder: 'Choose the matching local Lake project',
  });
  if (!connected() || folder?.uri.scheme !== 'file') return false;
  const root = await projectRoot(folder.uri.fsPath);
  const validate = async () => {
    const local = await captureProject(root);
    let change;
    try {
      change = syncEdit(base, next, local, path);
    } catch {
      throw new RevisionInputError(
        'Your checkout differs from the original project. Compare the revisions and save or move local edits first.',
      );
    }
    await checkLocalEdits(folder.uri.fsPath, root, join(root, path));
    if (!connected()) throw new RevisionInputError('Save local edits first.');
    return change;
  };
  const change = await validate();
  const target = vscode.Uri.file(join(root, path));
  const doc = await vscode.workspace.openTextDocument(target);
  const scheme = 'glitnir-revision-' + randomUUID();
  const proposed = vscode.Uri.from({ scheme, path: '/' + path });
  const provider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
    provideTextDocumentContent: (uri) =>
      uri.toString() === proposed.toString() && connected() ? change.source : '',
  });
  try {
    await vscode.commands.executeCommand('vscode.diff', target, proposed, 'Review accepted proof · ' + path, {
      preview: true,
    });
    if (!connected()) return false;
    // Keep the diff scrollable while the owner decides. A notification can
    // outlive the preview, so require this exact comparison to still be visible.
    const choice = await vscode.window.showWarningMessage(
      `Apply revision ${version.slice(0, 12)} to ${path}? Auto Save may save immediately. Run Check after saving.`,
      'Apply to editor',
      'Cancel',
    );
    if (choice !== 'Apply to editor' || !connected()) return false;
    if (!vscode.window.visibleTextEditors.some((e) => e.document.uri.scheme === scheme)) return false;
  } finally {
    provider.dispose();
  }
  const editor = await vscode.window.showTextDocument(doc);
  if (!connected()) return false;
  if ((await load()).head !== version) throw new RevisionInputError('The project moved.');
  await validate();
  if (!(await acceptSharedProof(vscode, editor, doc, change)))
    throw new RevisionInputError('The editor changed. Compare the files again.');
  return true;
}
