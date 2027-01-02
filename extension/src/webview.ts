import {createHash, randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import * as vscode from 'vscode';
import {EditorIntegration} from './editor-integrations';

/** Reuse the packaged browser renderer with local resources and a narrow CSP. */
export function previewHtml(webview: vscode.Webview, media: vscode.Uri, atlasPosition = '', integrations: EditorIntegration[] = [], starter = false, saved?: {body:unknown;revision:string;index:number;base:string}): string {
  const nonce = randomBytes(24).toString('hex');
  const resource = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
  let html = readFileSync(vscode.Uri.joinPath(media, 'index.html').fsPath, 'utf8');
  html = html.replace('<html lang="en">', '<html lang="en" data-theme="light">');
  html = html.replace(/<link[^>]+href="https:[^>]+>\n/g, '');
  html = html.replace('<meta charset="utf-8">', `<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; font-src ${webview.cspSource};">`);
  // Every stylesheet and script the page lists, and the host's own scripts at the page's marker.
  const script = (name: string) => `<script nonce="${nonce}" src="${resource(name)}"></script>`;
  html = html.replace(/<link rel="stylesheet" href="\/([^"]+)">/g, (_tag, name: string) => `<link rel="stylesheet" href="${resource(name)}">`);
  html = html.replace(/<script src="\/([^"]+)"><\/script>/g, (_tag, name: string) => script(name));
  const pluginAssets = integrations.map(integration => {
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(integration.resources, name)).toString();
    return (integration.styles ?? []).map(name => `<link rel="stylesheet" href="${asset(name)}">`).join('')
      + (integration.scripts ?? []).map(name => `<script nonce="${nonce}" src="${asset(name)}"></script>`).join('');
  }).join('');
  html = html.replace('<!-- extension scripts -->', () => pluginAssets);
  if (saved) {
    // Shared data is inert. Never load the local editor bridge or plugin scripts here.
    const data = JSON.stringify(saved.body).replaceAll('<','\\u003c');
    const meta = `<meta name="glitnir-desktop-link" data-revision="${saved.revision}" data-index="${saved.index}" data-base="${encodeURIComponent(saved.base)}">`;
    return html.replace('</head>',()=>meta+`<link rel="stylesheet" href="${resource('reader.css')}"></head>`)
      .replace('<!-- host scripts -->',()=>`<script type="application/json" id="revision" nonce="${nonce}">${data}</script>`+script('reader.js'));
  }
  html = html.replace('<!-- host scripts -->', script('bridge.js') + script('review.js') + script('research-goals.js') + script('review-tab.js'));
  html = html.replace('</body>', script('activity.js') + script('discussion.js') + '</body>');
  if (starter) {
    const hash = createHash('sha256').update(readFileSync(vscode.Uri.joinPath(media, 'OddSum.lean').fsPath)).digest('hex');
    html = html.replace('</head>', `<meta name="starter-source" content="${hash}"><link rel="stylesheet" href="${resource('starter.css')}"></head>`);
    html = html.replace('</body>', script('starter.js') + '</body>');
  }
  if (atlasPosition) {
    html = html.replace('</head>', () => `<meta name="atlas-position" content="${encodeURIComponent(atlasPosition)}"></head>`);
  }
  html = html.replace('</head>', `<link rel="stylesheet" href="${resource('preview.css')}"><link rel="stylesheet" href="${resource('research-goals.css')}"></head>`);
  html = html.replace('<body>', '<body class="glitnir-preview"><div id="editor-state" role="status" hidden></div>');
  html = html.replace('<details id="notebook-view-options"', `<button id="open-source" class="secondary" type="button" title="Edit the selected section in the VS Code source editor">Edit in VS Code <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M14 3h7v7M21 3l-10 10M10 3H3v18h18v-7"/></svg></button>
      <button id="next-unresolved" class="secondary" type="button" hidden>Next unresolved <span aria-hidden="true">↓</span></button>
      $&`);
  return html;
}
