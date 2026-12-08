import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { chooseRoot, isHtmlPath, parseLineFragment, resolveUrlPath, toUrlPath } from './links';
import { PreviewServer } from './server';

export const VIEW_TYPE = 'htmlPreview';

export interface State {
  root: string;
  path: string;
}

/** The folder that `/` maps to for a file (see the htmlQuickPreview.root setting). */
function rootFor(uri: vscode.Uri): string {
  const setting = vscode.workspace.getConfiguration('htmlQuickPreview', uri).get<string>('root');
  return chooseRoot(uri.fsPath, vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath, setting);
}

/**
 * A preview panel. An iframe inside it shows the server's pages.
 * Opening a preview from an editor reuses the last active panel; links with target="_blank" open a new one.
 */
export class HtmlPreview {
  /** The most recently active preview. */
  private static current: HtmlPreview | undefined;
  private static readonly all = new Set<HtmlPreview>();

  static get active(): HtmlPreview | undefined {
    return HtmlPreview.current;
  }

  /** Opens the preview (or, if one exists, navigates the last active one to this file). */
  static async show(uri: vscode.Uri, column: vscode.ViewColumn, preserveFocus: boolean): Promise<void> {
    const existing = HtmlPreview.current;
    if (existing) {
      existing.panel.reveal(column, preserveFocus);
      await existing.open(uri);
      return;
    }
    const preview = HtmlPreview.create(rootFor(uri), column, preserveFocus);
    await preview.open(uri);
  }

  /** Restores a preview after the window reloads. */
  static async revive(panel: vscode.WebviewPanel, state: State | undefined): Promise<void> {
    if (!state?.root) {
      panel.dispose();
      return;
    }
    const preview = new HtmlPreview(panel, state.root);
    await preview.load(state.path || '/');
  }

  private static create(root: string, column: vscode.ViewColumn, preserveFocus: boolean): HtmlPreview {
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      'Preview',
      { viewColumn: column, preserveFocus },
      { enableScripts: true, retainContextWhenHidden: true },
    );
    return new HtmlPreview(panel, root);
  }

  private readonly server: PreviewServer;
  private readonly disposables: vscode.Disposable[] = [];
  private watcher: vscode.FileSystemWatcher | undefined;
  private reloadTimer: NodeJS.Timeout | undefined;
  private currentPath = '/';

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    root: string,
  ) {
    HtmlPreview.current = this;
    HtmlPreview.all.add(this);
    this.server = new PreviewServer(root);
    panel.webview.options = { enableScripts: true };
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    panel.onDidChangeViewState(
      (e) => {
        if (e.webviewPanel.active) HtmlPreview.current = this;
      },
      null,
      this.disposables,
    );
    panel.webview.onDidReceiveMessage((m) => this.onMessage(m), null, this.disposables);
    vscode.workspace.onDidSaveTextDocument((doc) => this.onFileChanged(doc.uri), null, this.disposables);
    vscode.workspace.onDidChangeConfiguration(
      (e) => {
        if (e.affectsConfiguration('htmlQuickPreview.root')) void this.refreshRoot();
      },
      null,
      this.disposables,
    );
    this.watch();
  }

  get root(): string {
    return this.server.root;
  }

  /** The file of the page currently shown in the preview. */
  get currentFile(): string | undefined {
    return this.server.fileForUrlPath(this.currentPath);
  }

  async open(uri: vscode.Uri): Promise<void> {
    const root = rootFor(uri);
    if (root !== this.server.root) {
      this.server.root = root;
      this.watch();
    }
    await this.load(toUrlPath(root, uri.fsPath));
  }

  /** Re-applies the root setting to the page currently shown. */
  private async refreshRoot(): Promise<void> {
    const file = this.currentFile;
    if (file) await this.open(vscode.Uri.file(file));
  }

  reload(): void {
    void this.panel.webview.postMessage({ type: 'reload' });
  }

  /** Opens the current page's source in the editor. */
  async showSource(): Promise<void> {
    const file = this.currentFile;
    if (!file) {
      void vscode.window.showWarningMessage('Cannot find the file for this page.');
      return;
    }
    await vscode.window.showTextDocument(vscode.Uri.file(file), { viewColumn: this.sourceColumn() });
  }

  /** Column to open files in: another column with an editor if there is one, else the preview's column. */
  private sourceColumn(): vscode.ViewColumn {
    const own = this.panel.viewColumn ?? vscode.ViewColumn.Active;
    const other = vscode.window.visibleTextEditors.find((e) => e.viewColumn !== undefined && e.viewColumn !== own);
    return other?.viewColumn ?? own;
  }

  private async load(urlPath: string): Promise<void> {
    const port = await this.server.start();
    const external = await vscode.env.asExternalUri(vscode.Uri.parse(`http://127.0.0.1:${port}/`));
    const origin = external.toString(true).replace(/\/$/, '');
    this.currentPath = urlPath;
    this.updateTitle(urlPath);
    this.panel.webview.html = this.html(origin, origin + urlPath, { root: this.server.root, path: urlPath });
  }

  private updateTitle(urlPath: string, pageTitle?: string): void {
    const file = this.server.fileForUrlPath(urlPath);
    const name = file ? path.basename(file) : decodeURIComponent(urlPath);
    this.panel.title = `Preview ${name}`;
    const rel = file ? path.relative(this.server.root, file) : urlPath;
    this.panel.webview.postMessage({ type: 'location', path: rel || '/', title: pageTitle ?? '' });
  }

  private watch(): void {
    this.watcher?.dispose();
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.server.root, '**/*'));
    const changed = (uri: vscode.Uri) => this.onFileChanged(uri);
    watcher.onDidChange(changed);
    watcher.onDidCreate(changed);
    watcher.onDidDelete(changed);
    this.watcher = watcher;
  }

  /** Reloads (debounced) when a file under the root is saved or changed. */
  private onFileChanged(uri: vscode.Uri): void {
    if (uri.scheme !== 'file') return;
    const rel = path.relative(this.server.root, uri.fsPath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return;
    if (/(^|[\\/])(\.git|node_modules)([\\/]|$)/.test(rel)) return;
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = undefined;
      this.server.reload();
    }, 100);
  }

  private async onMessage(m: any): Promise<void> {
    if (!m || typeof m.type !== 'string') return;
    switch (m.type) {
      case 'location':
        if (typeof m.path === 'string') {
          this.currentPath = m.path;
          this.updateTitle(m.path, typeof m.title === 'string' ? m.title : undefined);
        }
        break;
      case 'external':
        if (typeof m.url === 'string' && /^(https?|mailto|tel):/i.test(m.url)) {
          await vscode.env.openExternal(vscode.Uri.parse(m.url, true));
        }
        break;
      case 'openNewTab':
        if (typeof m.path === 'string' && m.path.startsWith('/')) {
          const preview = HtmlPreview.create(this.server.root, this.panel.viewColumn ?? vscode.ViewColumn.Active, false);
          await preview.load(m.path);
        }
        break;
      case 'openFile':
        if (typeof m.path === 'string') await this.openLinkedFile(m.path, typeof m.hash === 'string' ? m.hash : '');
        break;
      case 'showSource':
        await this.showSource();
        break;
    }
  }

  /** Opens a non-HTML (or extensionless) file linked from the preview. */
  private async openLinkedFile(urlPath: string, hash: string): Promise<void> {
    const file = resolveUrlPath(this.server.root, urlPath);
    let stat: fs.Stats | undefined;
    try {
      stat = file ? fs.statSync(file) : undefined;
    } catch {
      stat = undefined;
    }
    if (!file || !stat) {
      void vscode.window.showWarningMessage(`File not found: ${decodeURIComponent(urlPath)}`);
      return;
    }
    // Directories and HTML pages are opened inside the preview.
    if (stat.isDirectory() || isHtmlPath(file)) {
      const p = stat.isDirectory() && !urlPath.endsWith('/') ? urlPath + '/' : urlPath;
      void this.panel.webview.postMessage({ type: 'navigate', path: p + hash });
      return;
    }
    const uri = vscode.Uri.file(file);
    const range = parseLineFragment(hash);
    const options: vscode.TextDocumentShowOptions = { viewColumn: this.sourceColumn() };
    if (range) {
      const start = new vscode.Position(range.startLine - 1, Math.max(0, (range.startColumn ?? 1) - 1));
      const end =
        range.endLine !== undefined
          ? new vscode.Position(range.endLine - 1, Math.max(0, (range.endColumn ?? 1) - 1))
          : start;
      options.selection = new vscode.Range(start, end);
    }
    await vscode.commands.executeCommand('vscode.open', uri, options);
  }

  private html(origin: string, src: string, state: State): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const csp = [
      `default-src 'none'`,
      `frame-src ${origin}`,
      `style-src 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${attr(csp)}">
<style nonce="${nonce}">
  html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }
  body { display: flex; flex-direction: column; background: var(--vscode-editor-background); }
  .bar { display: flex; align-items: center; gap: 2px; padding: 2px 6px; flex: none;
    border-bottom: 1px solid var(--vscode-panel-border, transparent);
    font: 12px var(--vscode-font-family); color: var(--vscode-foreground); }
  .bar button { background: none; border: none; color: inherit; cursor: pointer; padding: 2px 6px;
    border-radius: 3px; font-size: 14px; line-height: 1; }
  .bar button:hover { background: var(--vscode-toolbar-hoverBackground); }
  .path { margin-left: 6px; opacity: .8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  iframe { flex: 1; width: 100%; border: none; background: #fff; }
</style>
</head>
<body>
<div class="bar">
  <button id="back" title="Back (Alt+Left)">&#8592;</button>
  <button id="forward" title="Forward (Alt+Right)">&#8594;</button>
  <button id="reload" title="Reload">&#8635;</button>
  <span class="path" id="path"></span>
</div>
<iframe id="frame" src="${attr(src)}"></iframe>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const frame = document.getElementById('frame');
  const pathEl = document.getElementById('path');
  const state = ${JSON.stringify(state).replace(/</g, '\\u003c')};
  vscode.setState(state);

  function toFrame(msg) {
    msg.__htmlPreview = true;
    frame.contentWindow && frame.contentWindow.postMessage(msg, '*');
  }
  document.getElementById('back').onclick = () => toFrame({ type: 'back' });
  document.getElementById('forward').onclick = () => toFrame({ type: 'forward' });
  document.getElementById('reload').onclick = () => toFrame({ type: 'reload' });

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d.type !== 'string') return;
    if (e.source === frame.contentWindow) {
      if (!d.__htmlPreview) return;
      if (d.type === 'key') {
        // Re-dispatch shortcuts pressed inside the iframe on the webview document so the editor receives them.
        window.dispatchEvent(new KeyboardEvent('keydown', {
          key: d.key, code: d.code, keyCode: d.keyCode, ctrlKey: d.ctrlKey, metaKey: d.metaKey,
          altKey: d.altKey, shiftKey: d.shiftKey, repeat: d.repeat, bubbles: true, cancelable: true
        }));
        return;
      }
      if (d.type === 'location') {
        state.path = d.path;
        vscode.setState(state);
      }
      vscode.postMessage(d);
      return;
    }
    // From the extension.
    if (d.type === 'location') {
      pathEl.textContent = d.path;
      pathEl.title = d.title ? d.title + ' — ' + d.path : d.path;
    } else if (d.type === 'reload' || d.type === 'navigate' || d.type === 'back' || d.type === 'forward') {
      toFrame({ type: d.type, path: d.path });
    }
  });
})();
</script>
</body>
</html>`;
  }

  private dispose(): void {
    HtmlPreview.all.delete(this);
    if (HtmlPreview.current === this) {
      HtmlPreview.current = [...HtmlPreview.all].find((p) => p.panel.active) ?? [...HtmlPreview.all].pop();
    }
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.watcher?.dispose();
    this.server.stop();
    for (const d of this.disposables) d.dispose();
  }
}
