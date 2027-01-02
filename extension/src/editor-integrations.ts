import * as vscode from 'vscode';

/** An optional execution backend for a trusted workspace. */
export interface EditorIntegration {
  name: string;
  environmentVariables?: string[];
  environment?(uri: vscode.Uri): Promise<NodeJS.ProcessEnv>;
}

/** Local proof review must stay local even when a former provider left shell credentials. */
export function localEnvironment(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(parent).filter(([key]) =>
    !(key.startsWith('GLITNIR_') && key.endsWith('_TOKEN'))));
  return {...env, GLITNIR_EXECUTION_BACKEND: 'local'};
}

/** Register only one owner per name; removal invalidates all existing previews. */
export class EditorIntegrations {
  private readonly entries = new Map<string, EditorIntegration>();
  constructor(private readonly invalidate: () => void) {}

  register(integration: EditorIntegration): vscode.Disposable {
    if (!/^[a-z][a-z0-9_-]*$/.test(integration.name) || this.entries.has(integration.name)) {
      throw new Error('Invalid or duplicate editor integration.');
    }
    if ((integration.environmentVariables ?? []).some(key => !/^GLITNIR_[A-Z0-9_]+$/.test(key))) throw new Error('Invalid integration environment variable.');
    this.entries.set(integration.name, integration);
    this.invalidate();
    return new vscode.Disposable(() => {
      if (this.entries.get(integration.name) === integration) {
        this.entries.delete(integration.name);
        this.invalidate();
      }
    });
  }

  async environment(uri: vscode.Uri, mode: string): Promise<NodeJS.ProcessEnv> {
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before starting Glitnir.');
    if (mode !== 'local' && !this.entries.has(mode)) throw new Error(`Install the ${mode} editor integration or set glitnir.executionBackend to local.`);
    const result: NodeJS.ProcessEnv = {GLITNIR_EXECUTION_BACKEND: mode};
    for (const integration of this.entries.values()) {
      for (const key of integration.environmentVariables ?? []) result[key] = '';
    }
    if (mode !== 'local') Object.assign(result, await this.entries.get(mode)!.environment?.(uri));
    result.GLITNIR_EXECUTION_BACKEND = mode;
    return result;
  }
}
