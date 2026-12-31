import {createHash, randomUUID} from 'node:crypto';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import {readSaved} from './project-claims';
import {checkSaved} from './project-recheck';
import {compareProof, expectedSaved, identity, observe, proofEdit, Observation, ProofEdit} from './proof-review';
import type {ProtectedTheorem} from './review';
import type {Backend, Reply} from './backend';

/** A checked decision block, as the backend serves it for the saved text `sha256`. */
export interface Candidate {sha256: string; insert_after_line: number; block: string}

/** Insert `text` at a zero-based editor position. */
export interface Insertion {line: number; character: number; text: string}

/** The parts of the VS Code API that accepting uses, so tests can pass a double. */
export type EditorApi = Pick<typeof vscode, 'Position' | 'WorkspaceEdit'> & {workspace: Pick<typeof vscode.workspace, 'applyEdit' | 'isTrusted'>};

const SHA256 = /^[0-9a-f]{64}$/;
const MAX_BLOCK_BYTES = 200_000;
export const DIRTY = 'Save the notebook before accepting a decision.';
export const CHANGED = 'The notebook changed since this decision ran; run it again.';
const INVALID = 'Glitnir returned an invalid decision; nothing was inserted.';
const BOM = 'Notebooks starting with a byte-order mark cannot accept decisions yet; remove the BOM.';
const RACED = 'The notebook changed while accepting; review and save it yourself.';

/** The only thing the preview names: a decision key. Nothing else it sends is read. */
export function decisionKey(value: unknown): string {
  if (typeof value !== 'string' || !SHA256.test(value)) throw new Error('Invalid decision key; nothing was inserted.');
  return value;
}

/** Read the backend's answer: exactly a candidate, or its reason for refusing. */
export function servedCandidate(reply: Reply): Candidate {
  if (reply.status !== 200) {
    const reason = reply.json?.error;
    throw new Error(typeof reason === 'string' && reason ? reason : 'This decision cannot be accepted.');
  }
  const value = reply.json;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'block,insert_after_line,sha256'
    || typeof value.sha256 !== 'string' || !SHA256.test(value.sha256)
    || !Number.isSafeInteger(value.insert_after_line) || value.insert_after_line < 1
    || typeof value.block !== 'string' || !value.block || /[\r\0]/.test(value.block)
    || Buffer.byteLength(value.block) > MAX_BLOCK_BYTES) throw new Error(INVALID);
  return {sha256: value.sha256, insert_after_line: value.insert_after_line, block: value.block};
}

/**
 * Place the block on the lines right after the directive's last line, one-based
 * `insert_after_line`, in exactly the saved text it was checked against. The
 * backend compares text with CRLF normalized, as Lean reads it.
 */
export function insertion(text: string, dirty: boolean, candidate: Candidate): Insertion {
  if (dirty) throw new Error(DIRTY);
  const normalized = text.replace(/\r\n/g, '\n');
  const digest = (value: string) => createHash('sha256').update(value).digest('hex');
  if (digest(normalized) !== candidate.sha256) {
    // getText() drops a leading byte-order mark that the saved digest keeps.
    throw new Error(digest('\ufeff' + normalized) === candidate.sha256 ? BOM : CHANGED);
  }
  const lines = normalized.split('\n');
  const after = candidate.insert_after_line;
  const count = lines.length - (normalized.endsWith('\n') ? 1 : 0);
  if (after > count) throw new Error(INVALID);
  if (after < lines.length) return {line: after, character: 0, text: candidate.block + '\n'};
  // The directive ends the file without a newline: start the block on its own line.
  return {line: after - 1, character: lines[after - 1].length, text: '\n' + candidate.block};
}

/** Display the exact saved proposal as inert text, including blocks too long for a dialog. */
export async function reviewDecision(vscode: typeof import('vscode'), document: vscode.TextDocument,
  candidate: Readonly<Candidate>, confirm = (message: string, accept: string) => vscode.window.showWarningMessage(message, accept, 'Cancel')): Promise<boolean> {
  const scheme = `glitnir-proposal-${randomUUID()}`;
  const uri = vscode.Uri.from({scheme, path: `/${path.basename(document.fileName)} — proposal at line ${candidate.insert_after_line}.txt`});
  const provider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
    provideTextDocumentContent: () => candidate.block,
  });
  try {
    const proposal = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(proposal, {viewColumn: vscode.ViewColumn.Beside, preview: true});
    if (proposal.getText() !== candidate.block) throw new Error('The proposal could not be displayed exactly.');
    const accept = 'Insert and Save';
    const action = await confirm(
      `Insert this saved proposal after line ${candidate.insert_after_line} of ${path.basename(document.fileName)}? Review the code first. Run Check after saving.`,
      accept);
    return action === accept && !proposal.isClosed && !document.isClosed &&
      vscode.window.visibleTextEditors.some(editor => editor.document === proposal);
  } finally { provider.dispose(); }
}

/**
 * Review and insert a decision's proposed block into the notebook and save it. The block comes from the backend,
 * never from the preview, and goes only into the saved text it was checked against.
 */
export async function acceptDecision(api: EditorApi, document: vscode.TextDocument,
  request: (path: string) => Promise<Reply>, key: unknown,
  review: (candidate: Readonly<Candidate>) => Promise<boolean>): Promise<boolean> {
  const name = decisionKey(key);
  if (document.isDirty) throw new Error(DIRTY);
  const url = `/api/decide/candidate?key=${name}`;
  const candidate = servedCandidate(await request(url));
  insertion(document.getText(), document.isDirty, candidate);
  if (!await review(candidate)) return false;
  const latest = servedCandidate(await request(url));
  if (latest.sha256 !== candidate.sha256 || latest.insert_after_line !== candidate.insert_after_line ||
      latest.block !== candidate.block || document.isClosed || !api.workspace.isTrusted) {
    throw new Error('The decision or workspace changed during review. Reopen the preview and review the proposal again.');
  }
  // Read the text and edit it without yielding in between.
  const version = document.version;
  const at = insertion(document.getText(), document.isDirty, candidate);
  const edit = new api.WorkspaceEdit();
  edit.insert(document.uri, new api.Position(at.line, at.character), at.text);
  if (!await api.workspace.applyEdit(edit)) throw new Error('VS Code did not insert the decision; the notebook is unchanged.');
  // Exactly our edit happened since reading: anything else is not ours to save.
  if (document.version !== version + 1) throw new Error(RACED);
  if (!await document.save()) throw new Error('The decision was inserted but the notebook was not saved. Save it to accept the decision.');
  return true;
}

export interface ProofContext {
  api:typeof vscode; uri:vscode.Uri; backend:Pick<Backend,'request'>;
  progress(phase:string,cancelToken?:string):void;
  guard():void; guardPreview():void; pins():ProtectedTheorem[];
}

interface Reviewed {
  token:string; edit:ProofEdit; pins:string; document:vscode.TextDocument; version:number;
  before:Observation; after:Observation; applied:boolean; failed?:boolean; completed?:boolean;
}

/** One host-owned proposal per Odin connection. The renderer only echoes a nonce. */
export class ProofAcceptance {
  private current?:Reviewed;
  private baseline?:Pick<Reviewed,'document'|'version'|'before'>;

  clear() { this.current = undefined; this.baseline = undefined; }

  async handle(input:{kind:unknown;checkId:unknown;sha:unknown;token:unknown},
    run:Parameters<typeof proofEdit>[0],context:ProofContext & {projectMatches():Promise<void>},python:string,env:NodeJS.ProcessEnv,signal:AbortSignal) {
    const {api,uri,guard,backend,progress} = context;
    const file = uri.fsPath;
    const stale = new Error('Notebook, protection or workspace changed. Review again.');
    const check = (item:Pick<Reviewed,'document'|'version'|'pins'>,text:string) => {
      guard();
      const doc = item.document;
      if (signal.aborted || item.pins !== JSON.stringify(context.pins()) || doc.isClosed || doc.isDirty ||
          doc.version !== item.version || doc.getText().replaceAll('\r\n','\n') !== text) throw stale;
    };
    const disk = async (text:string) => {
      const bytes = await readSaved(file);
      if (!bytes.equals(Buffer.from(bytes.toString())) || bytes.toString().replaceAll('\r\n','\n') !== text) throw stale;
    };
    const stage = (edit:ProofEdit)=>observe(python,file,env,signal,edit.before,edit.line,edit.replacement);
    guard();
    if (input.kind === 'review') {
      const cached = this.baseline;
      this.clear();
      const document = await api.workspace.openTextDocument(uri);
      const pins = context.pins();
      const binding = {document,version:document.version,pins:JSON.stringify(pins)};
      const edit = proofEdit(run,input.checkId,await readSaved(file),input.sha);
      check(binding,edit.before);
      const consent = await api.window.showWarningMessage('Review ' + edit.theorem + ' locally?',{
        modal:true,detail:'Run the saved notebook and the proposed proof in the local Lean sandbox. No edits or uploads.',
      },'Review proof');
      if (consent !== 'Review proof') return null;
      check(binding,edit.before);
      progress('1 of 2 · Checking saved notebook');
      let before:Observation | undefined;
      if (cached?.document === document && cached.version === document.version) {
        const fresh = await identity(python,file,env,signal,edit.before);
        check(binding,edit.before);
        const old = cached.before;
        if (fresh.sha === old.sha && fresh.snapshot === old.snapshot && fresh.environment === old.environment) {
          before = old;
          progress('Saved notebook and project unchanged · reusing baseline');
        }
      }
      before ??= await observe(python,file,env,signal,edit.before);
      check(binding,edit.before);
      progress('2 of 2 · Checking proposed proof across ' + before.claims.length + ' claims');
      const after = await stage(edit);
      if (run.project) await context.projectMatches();
      await disk(edit.before);
      check(binding,edit.before);
      this.baseline = {...binding,before};
      const result = compareProof(edit,before,after,pins);
      const token = result.issues.length ? undefined : randomUUID();
      if (token) this.current = {...binding,token,edit,before,after,applied:false};
      const {line,declaration,replacement,binder,original} = edit;
      return {...result,line,declaration,replacement,binder,original,token};
    }
    const item = this.current;
    if (!item || input.token !== item.token) throw stale;
    const {document,edit} = item;
    const undo = input.kind === 'undo';
    const retry = input.kind === 'retry';
    if ((retry && !item.failed) || (!undo && !retry && item.completed)) throw stale;
    if (!retry && (undo !== item.applied || (!undo && input.kind !== 'apply'))) throw stale;
    const from = item.applied ? edit.after : edit.before;
    check(item,from);
    if (!retry) {
      const action = undo ? 'Undo and save' : 'Apply and save';
      const insert = undo ? '  sorry' : edit.replacement;
      const remove = undo ? edit.replacement : '  sorry';
      const answer = await api.window.showWarningMessage(action + ' in ' + path.basename(file) + '?',{
        modal:true,detail:edit.declaration + '\n' + insert + '\n\nReplace line ' + edit.line +
          (undo ? ' and restore the admission.' : ' and remove sorry.') + ' Glitnir will recheck the saved notebook.',
      },action);
      if (answer !== action) return null;
      check(item,from);
      if (!undo) {
        progress('Checking project inputs before editing');
        const fresh = await identity(python,file,env,signal,edit.before,edit.line,edit.replacement);
        if (fresh.sha !== item.after.sha || fresh.snapshot !== item.after.snapshot ||
            fresh.environment !== item.after.environment) throw stale;
        if (run.project) await context.projectMatches();
      }
      await disk(from);
      check(item,from);
      const start = edit.line-1;
      const end = start + remove.split('\n').length-1;
      progress(undo ? 'Restoring the original proof' : 'Saving the reviewed proof');
      const change = new api.WorkspaceEdit();
      change.replace(uri,new api.Range(start,0,end,document.lineAt(end).text.length),insert);
      if (!await api.workspace.applyEdit(change)) throw new Error('VS Code refused the edit. Review again.');
      item.completed = true;
      item.version++;
      item.applied = !undo;
      if (signal.aborted || !api.workspace.isTrusted || document.isClosed || document.version !== item.version ||
          document.getText().replaceAll('\r\n','\n') !== (undo ? edit.before : edit.after)) throw new Error(RACED);
      context.guardPreview();
      if (item.pins !== JSON.stringify(context.pins())) throw new Error(RACED);
      if (!await document.save()) throw new Error('Edited but not saved. Inspect the editor before saving or reverting.');
    }
    const saved = item.applied ? edit.after : edit.before;
    const expected = item.applied ? item.after : item.before;
    item.failed = true;
    try {
      await disk(saved);
      check(item,saved);
      if (item.applied) progress('Checking saved project inputs');
      const bound = item.applied ? expectedSaved(expected,await identity(python,file,env,signal,saved)) : expected;
      progress('Rechecking ' + expected.claims.length + ' claims in the saved notebook');
      const warning = await checkSaved(backend,expected.sha,()=>check(item,saved),bound);
      await disk(saved);
      check(item,saved);
      if (warning) throw new Error(warning);
      item.failed = false;
      return {applied:item.applied,verified:true,sha:expected.sha};
    } catch (error) {
      return {applied:item.applied,verified:false,sha:expected.sha,message:'Saved but unverified. Inspect the editor. ' + String(error)};
    }
  }
}

/** Apply one explicitly reviewed shared proof to the exact buffer, leaving save to VS Code. */
export async function acceptSharedProof(
  api: Pick<typeof vscode, 'Range'>,
  editor: vscode.TextEditor,
  doc: vscode.TextDocument,
  change: {before: string; source: string},
): Promise<boolean> {
  if (editor.document !== doc || doc.isClosed || doc.isDirty || doc.getText().replaceAll('\r\n', '\n') !== change.before) return false;
  return editor.edit(edit => edit.replace(new api.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), change.source));
}
