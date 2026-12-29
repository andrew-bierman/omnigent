/**
 * Shared render helper for the Omnigent editor panel.
 *
 * The Omnigent UI renders in the editor-beside `WebviewPanel`
 * (EditorPanelController → ViewColumn.Beside) as a single <iframe> pointed at
 * the running LOCAL server. This module factors the render logic into a single
 * `renderInto(webview, opts)` so the controller stays thin.
 *
 * Render decision: the iframe path is used ONLY for LOCAL servers — a local
 * server needs no auth, so no token ever lands in a navigable URL. Non-local
 * targets are rejected upstream (config.resolveServerTarget) and never reach
 * here; without a local target, the controller shows a renderNoticeHtml page.
 */
import * as vscode from "vscode";
import * as crypto from "node:crypto";
import { buildCsp } from "./csp";
import { buildIframeHtml } from "./iframeHtml";
import type { ServerTarget, UnresolvedReason } from "../config";

/** Returns true when the iframe path should be used for this target. */
export function shouldUseIframe(target: ServerTarget): boolean {
  return target.hostType === "local";
}

export interface RenderIntoOptions {
  /** Resolved (local) server target. */
  target: ServerTarget;
  /** Optional diagnostic logger. */
  log?: (msg: string) => void;
}

/** Render the Omnigent iframe host into a webview. Sets `webview.html`. */
export function renderInto(webview: vscode.Webview, opts: RenderIntoOptions): void {
  const nonce = crypto.randomBytes(16).toString("base64url");
  const csp = buildCsp({
    serverOrigin: opts.target.origin,
    nonce,
    cspSource: webview.cspSource,
  });
  webview.html = buildIframeHtml({ baseUrl: opts.target.baseUrl, csp, nonce });
  opts.log?.(
    `[omnigent] iframe rendered (origin=${opts.target.origin}, nonce=${nonce.slice(0, 8)}...)`,
  );
}

/** Why the panel is showing a message instead of the framed app. */
export type PanelNotice = "checking" | "check-failed" | UnresolvedReason;

const NOTICES: Record<PanelNotice, { heading: string; detailHtml: string }> = {
  checking: {
    heading: "Looking for your Omnigent server…",
    detailHtml: "",
  },
  "no-manual-no-local": {
    heading: "No local Omnigent server found",
    detailHtml:
      "Run <code>omnigent server</code> in a terminal. This panel connects on its own once the server is up. " +
      "If your server uses a custom port, set <code>omnigent.serverUrl</code> to its localhost URL.",
  },
  "local-unhealthy": {
    heading: "Your Omnigent server is not responding",
    detailHtml:
      "A local server is running but did not pass its health check. This panel connects on its own once it does. " +
      "If this continues, restart <code>omnigent server</code>.",
  },
  "remote-unsupported": {
    heading: "This server URL is not supported",
    detailHtml:
      "The <code>omnigent.serverUrl</code> setting is not a localhost URL. " +
      "Set it to one such as <code>http://127.0.0.1:6767</code>, or clear it to find a local server automatically.",
  },
  "check-failed": {
    heading: "Could not check for an Omnigent server",
    detailHtml: "This panel keeps trying. See the Omnigent output channel for the error.",
  },
};

/** Static message page for a notice. Self-contained CSP, no scripts. Pure. */
export function renderNoticeHtml(notice: PanelNotice): string {
  const { heading, detailHtml } = NOTICES[notice];
  const csp = "default-src 'none'; style-src 'unsafe-inline'";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <title>Omnigent</title>
  <style>
    html, body { margin: 0; padding: 0; height: 100%; width: 100%; }
    body {
      display: flex; align-items: center; justify-content: center;
      font-family: var(--vscode-font-family, sans-serif);
      color: var(--vscode-descriptionForeground, #999);
      background: var(--vscode-editor-background, #1e1e1e);
    }
    main { max-width: 32rem; padding: 1rem; text-align: center; line-height: 1.5; }
    h1 { margin: 0; font-size: 1.1rem; font-weight: 600; color: var(--vscode-foreground, #ccc); }
    code { font-family: var(--vscode-editor-font-family, monospace); }
  </style>
</head>
<body>
  <main>
    <h1>${heading}</h1>${detailHtml ? `\n    <p>${detailHtml}</p>` : ""}
  </main>
</body>
</html>`;
}
