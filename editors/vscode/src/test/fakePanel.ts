/** A fake WebviewPanel for tests, installed over the vscode stub. */
import { vi } from "vitest";
import * as vscode from "vscode";

/** Records every page written to the webview, so tests can count reloads. */
export function makeFakePanel() {
  const pages: string[] = [];
  let disposeCb: (() => void) | undefined;
  const panel = {
    webview: {
      get html(): string {
        return pages.at(-1) ?? "";
      },
      set html(page: string) {
        pages.push(page);
      },
      cspSource: "vscode-resource:",
    },
    reveal: vi.fn(),
    onDidDispose: (cb: () => void) => {
      disposeCb = cb;
      return { dispose: () => {} };
    },
    dispose: vi.fn(() => disposeCb?.()),
  };
  return { panel, pages };
}

/** Make createWebviewPanel return the given panel; returns the spy. */
export function installFakePanel(panel: ReturnType<typeof makeFakePanel>["panel"]) {
  const createSpy = vi.fn(() => panel);
  (vscode.window as unknown as Record<string, unknown>).createWebviewPanel = createSpy;
  return createSpy;
}
