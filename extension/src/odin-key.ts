import * as vscode from 'vscode';

import {existingLogin, sharedLogin} from './gimle-login';
import {odinAccount, OdinKeyRejected, production} from './odin';

export const odinSecret = 'glitnir.odin.production.clientKey';
const setup = '[Gimle CLI and API keys](https://app.gimlelabs.com/account/setup#keys)';

// A forget command must finish after any save already started by another preview.
let writes = Promise.resolve();
function writeSecret(change: () => Thenable<void>) {
  const result = writes.then(change);
  writes = result.catch(() => {});
  return result;
}

export function forgetOdinKey(storage:vscode.SecretStorage) {
  return writeSecret(() => storage.delete(odinSecret));
}

function validateKey(text:string): string | undefined {
  const key = text.trim();
  if (/^gimle_[A-Za-z0-9_-]{43}$/.test(key)) return;
  if (key.startsWith('gimle_odin_')) return 'This is an Odin runner key. Paste a Gimle client API key instead.';
  if (key.startsWith('gimle_worker_')) return 'This is a Glitnir worker key. Paste a Gimle client API key instead.';
  return 'Paste the full Gimle client API key, including the gimle_ prefix.';
}

/** Restore only previously authorised production access. Failure leaves local Review available. */
export async function restoreGimle(secrets:vscode.SecretStorage, signal:AbortSignal) {
  try {
    await writes;
    if (signal.aborted || !vscode.workspace.isTrusted) return;
    const saved = await secrets.get(odinSecret);
    const key = saved ?? await existingLogin(signal);
    if (!key || validateKey(key) || signal.aborted || !vscode.workspace.isTrusted) return;
    const account = await odinAccount(production,key,signal);
    if (!signal.aborted && vscode.workspace.isTrusted) return {account,key,origin:production};
  } catch {
    // Offline, locked credential store or missing CLI. Explicit sign-in can retry.
    return;
  }
}

/** Authenticate in the host. A test server must never receive a remembered production credential. */
export async function connectOdin(origin:string, secrets:vscode.SecretStorage, signal:AbortSignal, token:vscode.CancellationToken) {
  const active = () => !signal.aborted && vscode.workspace.isTrusted;
  const local = origin !== production;
  let storage = local ? undefined : secrets;
  let rejected = false;
  if (storage) {
    let saved: string | undefined;
    await writes;
    try { saved = await storage.get(odinSecret); }
    catch {
      storage = undefined;
      void vscode.window.showWarningMessage('VS Code secure storage is unavailable. Use a client key for this window only.');
    }
    if (!active()) return;
    if (storage && saved && !validateKey(saved)) {
      try {
        const account = await odinAccount(origin,saved,signal);
        if (active()) return {key:saved,account};
        return;
      } catch (error) {
        if (!(error instanceof OdinKeyRejected)) throw error;
        rejected = true;
        try {
          await writeSecret(async () => {
            if (active() && await secrets.get(odinSecret) === saved) await secrets.delete(odinSecret);
          });
        } catch { void vscode.window.showWarningMessage('Could not remove the rejected Gimle key from VS Code.'); }
      }
    }
  }
  if (!active()) return;
  if (!local) {
    const signIn='Sign in with Gimle';
    const method=await vscode.window.showQuickPick([signIn,'Use an API key'],{
      title:'Connect to Gimle', ignoreFocusOut:true,
      placeHolder:'Use the Gimle CLI on this computer or sign in with a client API key.',
    },token);
    if (!active() || !method) return;
    if (method===signIn) {
      const key=await sharedLogin(signal);
      if (!key || !active()) return;
      const account=await odinAccount(origin,key,signal);
      if (active()) return {key,account};
      return;
    }
  }
  const input = await vscode.window.showInputBox({
    title:'Gimle client API key · ' + origin, password:true, ignoreFocusOut:true,
    placeHolder:'Paste the complete client key starting with gimle_',
    prompt:local ? 'Use a local test key only. It will not be saved.' :
      (rejected ? 'Saved key rejected. ' : '') + 'Choose Create key under ' + setup + '. Runner and worker keys cannot sign in.',
    validateInput:text => {
      const problem = validateKey(text);
      return problem && !local ? problem + ' ' + setup : problem;
    },
  },token);
  if (!input || !active()) return;
  const key = input.trim();
  const invalid = validateKey(key);
  if (invalid) throw new Error(invalid);
  const account = await odinAccount(origin,key,signal);
  if (storage && active()) {
    const remember = 'Remember securely in VS Code';
    const choice = await vscode.window.showQuickPick(['Use in this window until disconnected',remember],{
      title:'Gimle · ' + account.login, ignoreFocusOut:true,
      placeHolder:'Remembering the key also makes it available in future windows.',
    },token);
    if (!choice || !active()) return;
    if (choice === remember) {
      try {
        await writeSecret(async () => {
          if (active()) await secrets.store(odinSecret,key);
        });
      } catch { void vscode.window.showWarningMessage('VS Code could not save the key. Using it for this window only.'); }
    }
  }
  if (active()) return {key,account};
}
