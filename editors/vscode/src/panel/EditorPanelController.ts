/**
 * Sole owner of the editor-beside Omnigent `WebviewPanel` AND of the server
 * checks that decide what it shows.
 *
 * The panel hosts the running LOCAL Omnigent server in a single static <iframe>
 * (panel/host.ts), or a notice page while there is no server to frame. There is
 * no in-panel routing or messaging: the framed app owns its own navigation. This
 * is the ONLY `createWebviewPanel` call in the codebase.
 */
import * as vscode from "vscode";
import { renderInto, renderNoticeHtml, type PanelNotice } from "./host";
import type { ServerTarget, TargetResolution } from "../config";
import type { TargetResolver } from "../config/currentTarget";

/** Delay between server checks while an open panel has no working server. */
export const RETRY_INTERVAL_MS = 3000;

/** What the open panel currently shows. */
type PanelView =
  | { kind: "notice"; notice: PanelNotice }
  | { kind: "frame"; baseUrl: string; loadedUnreachable: boolean };

export class EditorPanelController {
  private panel?: vscode.WebviewPanel;
  private view?: PanelView;
  private retryTimer?: ReturnType<typeof setTimeout>;
  /** Identifies the newest check, so the result of an older one is dropped. */
  private latestCheckId = 0;
  private lastLogged?: string;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly output: vscode.OutputChannel,
    private readonly resolveTarget: TargetResolver,
  ) {}

  /** Create-or-reveal the editor-beside panel and check for the server again. */
  ensure(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside);
    } else {
      this.showNotice(this.createPanel(), "checking");
    }
    void this.refresh();
  }

  /** Like ensure(), but always reloads the page, even for an unchanged server. */
  reload(): void {
    if (this.panel) {
      this.showNotice(this.panel, "checking");
    }
    this.ensure();
  }

  /**
   * Check for the server and update the open panel; does nothing without one.
   * Supersedes any check still running, and repeats until a server is framed.
   */
  async refresh(): Promise<void> {
    this.cancelChecks();
    const panel = this.panel;
    if (!panel) {
      return;
    }
    const checkId = this.latestCheckId;

    let resolution: TargetResolution | undefined;
    try {
      resolution = await this.resolveTarget();
    } catch (err) {
      if (checkId === this.latestCheckId) {
        this.log(`server check failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (checkId !== this.latestCheckId) {
      return;
    }

    if (this.show(panel, resolution) === "retry") {
      this.retryTimer = setTimeout(() => void this.refresh(), RETRY_INTERVAL_MS);
    }
  }

  /** Whether the editor panel is currently open. */
  isOpen(): boolean {
    return this.panel !== undefined;
  }

  /** Dispose the panel, stop checking and null the ref (idempotent). */
  dispose(): void {
    const panel = this.panel;
    this.forgetPanel();
    panel?.dispose();
  }

  private createPanel(): vscode.WebviewPanel {
    const panel = vscode.window.createWebviewPanel(
      "omnigent",
      "Omnigent",
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
      },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      // Guard against a fire after the controller already dropped this panel.
      if (this.panel === panel) {
        this.forgetPanel();
      }
    });
    this.log("opened editor-beside panel");
    return panel;
  }

  private forgetPanel(): void {
    this.cancelChecks();
    this.panel = undefined;
    this.view = undefined;
    this.lastLogged = undefined;
  }

  /** Drop the scheduled check and the result of any check still running. */
  private cancelChecks(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.latestCheckId += 1;
  }

  /** Apply a check's outcome (undefined = it threw) and say whether to repeat it. */
  private show(
    panel: vscode.WebviewPanel,
    resolution: TargetResolution | undefined,
  ): "done" | "retry" {
    if (resolution?.status === "resolved") {
      const loadedUnreachable = this.showFrame(
        panel,
        resolution.target,
        resolution.unreachable ?? false,
      );
      return loadedUnreachable ? "retry" : "done";
    }

    const notice = resolution?.reason ?? "check-failed";
    // Neither of these proves the framed server is gone, so keep its session.
    const mayBeTransient = notice === "local-unhealthy" || notice === "check-failed";
    if (mayBeTransient && this.view?.kind === "frame") {
      // A failed check already logged its error. A second line here would
      // alternate with it on every retry and get past the repeat filter in log().
      if (notice !== "check-failed") {
        this.log(`keeping the open page despite: ${notice}`);
      }
    } else {
      this.showNotice(panel, notice);
    }
    // An unsupported URL needs a settings change, which triggers its own check.
    return notice === "remote-unsupported" ? "done" : "retry";
  }

  private showNotice(panel: vscode.WebviewPanel, notice: PanelNotice): void {
    if (this.view?.kind === "notice" && this.view.notice === notice) {
      return;
    }
    this.view = { kind: "notice", notice };
    panel.webview.html = renderNoticeHtml(notice);
    this.log(`showing notice: ${notice}`);
  }

  /**
   * Frame the target. A frame already on it is left alone, so an open session is
   * not reloaded, unless it loaded while nothing was listening and now something is.
   * Returns whether the current frame loaded without a reachable server.
   */
  private showFrame(
    panel: vscode.WebviewPanel,
    target: ServerTarget,
    unreachable: boolean,
  ): boolean {
    const current = this.view;
    if (current?.kind === "frame" && current.baseUrl === target.baseUrl) {
      const serverCameUp = current.loadedUnreachable && !unreachable;
      if (!serverCameUp) {
        return current.loadedUnreachable;
      }
    }
    this.view = { kind: "frame", baseUrl: target.baseUrl, loadedUnreachable: unreachable };
    this.log(
      `target: ${target.baseUrl} (hostType=${target.hostType}, source=${target.source}, unreachable=${unreachable})`,
    );
    renderInto(panel.webview, { target, log: (message) => this.output.appendLine(message) });
    return unreachable;
  }

  /** Log a line, skipping repeats so that retries do not flood the channel. */
  private log(message: string): void {
    if (message !== this.lastLogged) {
      this.lastLogged = message;
      this.output.appendLine(`[omnigent] ${message}`);
    }
  }
}
