/**
 * Unit tests for the pure helpers in panel/host.ts (render decision + notice pages).
 */
import { describe, it, expect } from "vitest";
import { shouldUseIframe, renderNoticeHtml, type PanelNotice } from "./host";
import type { ServerTarget } from "../config";

function target(hostType: ServerTarget["hostType"]): ServerTarget {
  return {
    baseUrl: "http://127.0.0.1:6767",
    origin: "http://127.0.0.1:6767",
    hostType,
    source: "discovered",
  };
}

describe("shouldUseIframe", () => {
  it("uses iframe for a local server", () => {
    expect(shouldUseIframe(target("local"))).toBe(true);
  });
  it("does not use iframe for a remote server", () => {
    expect(shouldUseIframe(target("remote"))).toBe(false);
  });
  it("does not use iframe for an unknown host", () => {
    expect(shouldUseIframe(target("unknown"))).toBe(false);
  });
});

describe("renderNoticeHtml", () => {
  const notices: PanelNotice[] = [
    "checking",
    "no-manual-no-local",
    "local-unhealthy",
    "remote-unsupported",
    "check-failed",
  ];

  it.each(notices)("renders %s as a self-contained page with a CSP and no scripts", (notice) => {
    const html = renderNoticeHtml(notice);
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
    expect(html.toLowerCase()).not.toContain("token");
  });

  it("tells the user how to start a server when none is running", () => {
    const html = renderNoticeHtml("no-manual-no-local");
    expect(html).toContain("No local Omnigent server found");
    expect(html).toContain("omnigent server");
    expect(html).toContain("connects on its own");
  });

  it("says a running server is not healthy", () => {
    expect(renderNoticeHtml("local-unhealthy")).toContain("did not pass its health check");
  });

  it("names the setting when its URL is not a localhost URL", () => {
    const html = renderNoticeHtml("remote-unsupported");
    expect(html).toContain("omnigent.serverUrl");
    expect(html).toContain("not a localhost URL");
  });
});
