/**
 * "Omnigent: Open" and "Omnigent: Reload" commands.
 *
 * The Omnigent UI renders only in the editor-beside `WebviewPanel`, owned by the
 * shared `EditorPanelController`. `omnigent.open` ensures that panel is open,
 * revealed and pointed at the current server; `omnigent.reload` also reloads the
 * page. The controller owns the singleton and finds the server.
 */
import * as vscode from "vscode";
import type { EditorPanelController } from "../panel/EditorPanelController";

export const OPEN_PANEL_COMMAND = "omnigent.open";
export const RELOAD_PANEL_COMMAND = "omnigent.reload";

/** Register the panel commands; they are disposed with the extension context. */
export function registerPanelCommands(
  context: vscode.ExtensionContext,
  controller: EditorPanelController,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(OPEN_PANEL_COMMAND, () => controller.ensure()),
    vscode.commands.registerCommand(RELOAD_PANEL_COMMAND, () => controller.reload()),
  );
}
