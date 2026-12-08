import * as vscode from 'vscode';
import { HtmlPreview, State, VIEW_TYPE } from './panel';

/** The command argument (from the explorer context menu), or the file in the active editor. */
function targetUri(arg: unknown): vscode.Uri | undefined {
  if (arg instanceof vscode.Uri) return arg;
  const doc = vscode.window.activeTextEditor?.document;
  if (doc && doc.uri.scheme === 'file') return doc.uri;
  return undefined;
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('htmlPreview.open', async (arg?: unknown) => {
      const uri = targetUri(arg);
      if (!uri) return void vscode.window.showWarningMessage('Open an HTML file first.');
      await HtmlPreview.show(uri, vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active, false);
    }),
    vscode.commands.registerCommand('htmlPreview.openToSide', async (arg?: unknown) => {
      const uri = targetUri(arg);
      if (!uri) return void vscode.window.showWarningMessage('Open an HTML file first.');
      await HtmlPreview.show(uri, vscode.ViewColumn.Beside, true);
    }),
    vscode.commands.registerCommand('htmlPreview.showSource', async () => {
      await HtmlPreview.active?.showSource();
    }),
    vscode.commands.registerCommand('htmlPreview.reload', () => {
      HtmlPreview.active?.reload();
    }),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel, state: unknown) {
        await HtmlPreview.revive(panel, state as State | undefined);
      },
    }),
  );
}

export function deactivate(): void {
  // Disposing the panel also stops the server.
}
