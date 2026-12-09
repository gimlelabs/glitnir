import * as vscode from 'vscode';

export interface EditorSession {
  uri: vscode.Uri;
  python: string;
  post(message: object): Thenable<boolean>;
}

/** Optional trusted extension code; all operations retain workspace trust checks. */
export interface EditorIntegration {
  name: string;
  resources: vscode.Uri;
  scripts?: string[];
  styles?: string[];
  environmentVariables?: string[];
  environment?(uri: vscode.Uri): Promise<NodeJS.ProcessEnv>;
  ready?(session: EditorSession): Promise<void>;
  message?(message: any, session: EditorSession): Promise<boolean>;
  jobs?(): Promise<object[]>;
}

/** Register only one owner per name; removal invalidates all existing previews. */
export class EditorIntegrations {
  readonly entries = new Map<string, EditorIntegration>();
  constructor(private readonly invalidate: () => void) {}

  register(integration: EditorIntegration): vscode.Disposable {
    if (!/^[a-z][a-z0-9_-]*$/.test(integration.name) || this.entries.has(integration.name)) {
      throw new Error('Invalid or duplicate editor integration.');
    }
    for (const asset of [...(integration.scripts ?? []), ...(integration.styles ?? [])]) {
      if (!/^[a-zA-Z0-9_-]+\.(js|css)$/.test(asset)) throw new Error('Invalid integration asset.');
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
    if (mode !== 'local' && !this.entries.has(mode)) throw new Error(`Install the ${mode} editor integration before selecting its execution provider.`);
    const result: NodeJS.ProcessEnv = {GLITNIR_EXECUTION_BACKEND: mode};
    for (const integration of this.entries.values()) {
      for (const key of integration.environmentVariables ?? []) result[key] = '';
    }
    if (mode !== 'local') Object.assign(result, await this.entries.get(mode)!.environment?.(uri));
    result.GLITNIR_EXECUTION_BACKEND = mode;
    return result;
  }
}
