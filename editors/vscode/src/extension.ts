/**
 * Omnigent VS Code extension entry point (minimal iframe-only build).
 *
 * activate() wires:
 *  - The server-target resolver (settings + local-server discovery)
 *  - A minimal Sessions/home tree view (so the activity-bar icon renders) whose
 *    welcome content offers an "Open Omnigent" button
 *  - EditorPanelController: the single editor-beside iframe surface
 *  - The omnigent.open and omnigent.reload commands
 *  - Re-resolving the server when omnigent.serverUrl changes
 */
import * as vscode from "vscode";
import { discoverLocalServer, probeHealth } from "./discovery";
import { createTargetResolver } from "./config/currentTarget";
import { readSettings, SERVER_URL_SETTING } from "./config/vscodeSettings";
import { EditorPanelController } from "./panel/EditorPanelController";
import { registerPanelCommands } from "./commands/openPanel";

/** Id of the minimal activity-bar view (declared in package.json contributes.views). */
const HOME_VIEW_ID = "omnigent.home";

let output: vscode.OutputChannel | undefined;
let controller: EditorPanelController | undefined;

/**
 * A no-op tree provider. A `viewsContainer` only renders its activity-bar icon
 * when it has at least one registered view; this provides that view. The actual
 * call-to-action is the `viewsWelcome` "Open Omnigent" button in package.json.
 */
class HomeTreeProvider implements vscode.TreeDataProvider<never> {
  getTreeItem(element: never): vscode.TreeItem {
    return element;
  }
  getChildren(): never[] {
    return [];
  }
}

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel("Omnigent");
  context.subscriptions.push(output);
  output.appendLine("[omnigent] activating");

  // ── Single editor-beside iframe surface ───────────────────────────────────
  // The controller runs this resolver whenever the panel needs a server, so a
  // server started or moved after activation is still found.
  const resolveTarget = createTargetResolver({
    readSettings,
    discoverLocalServer: () => discoverLocalServer(),
    probeHealth: (baseUrl) => probeHealth(baseUrl),
  });
  const panelController = new EditorPanelController(context.extensionUri, output, resolveTarget);
  controller = panelController;

  // ── Minimal activity-bar view (makes the container icon render) ────────────
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider(HOME_VIEW_ID, new HomeTreeProvider()),
  );

  // ── omnigent.open and omnigent.reload commands ─────────────────────────────
  registerPanelCommands(context, panelController);

  // ── Apply a changed server URL to an open panel ────────────────────────────
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(SERVER_URL_SETTING)) {
        void panelController.refresh();
      }
    }),
  );

  output.appendLine("[omnigent] ready");
}

export function deactivate(): void {
  controller?.dispose();
  controller = undefined;
  output?.appendLine("[omnigent] deactivating");
  output = undefined;
}
