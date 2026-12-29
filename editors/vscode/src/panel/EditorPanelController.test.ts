/**
 * Tests for EditorPanelController — the sole owner of the editor WebviewPanel and
 * of the server checks behind it. Uses a FAKE WebviewPanel, a fake resolver and
 * fake timers, so nothing touches the filesystem or network.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Mock } from "vitest";
import * as vscode from "vscode";
import { EditorPanelController, RETRY_INTERVAL_MS } from "./EditorPanelController";
import type { TargetResolution, UnresolvedReason } from "../config";
import type { TargetResolver } from "../config/currentTarget";
import { installFakePanel, makeFakePanel } from "../test/fakePanel";

function resolvedAt(port: number, unreachable = false): TargetResolution {
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    status: "resolved",
    target: { baseUrl, origin: baseUrl, hostType: "local", source: "discovered" },
    unreachable,
  };
}

function unresolved(reason: UnresolvedReason): TargetResolution {
  return { status: "needs-prompt", reason };
}

/** Let a check that is already running deliver its result. */
async function flushCheck(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

async function advanceToRetry(): Promise<void> {
  await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
}

describe("EditorPanelController", () => {
  let fake: ReturnType<typeof makeFakePanel>;
  let createSpy: ReturnType<typeof installFakePanel>;
  let resolveTarget: Mock<TargetResolver>;
  let logLines: string[];
  let controller: EditorPanelController;

  beforeEach(() => {
    vi.useFakeTimers();
    fake = makeFakePanel();
    createSpy = installFakePanel(fake.panel);
    resolveTarget = vi.fn<TargetResolver>(async () => resolvedAt(6767));
    logLines = [];
    controller = new EditorPanelController(
      vscode.Uri.parse("file:///ext"),
      { appendLine: (line: string) => logLines.push(line) } as unknown as vscode.OutputChannel,
      resolveTarget,
    );
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("opening", () => {
    it("creates a single panel, shows the checking page, then frames the server", async () => {
      controller.ensure();
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(controller.isOpen()).toBe(true);
      expect(fake.panel.webview.html).toContain("Looking for your Omnigent server");

      await flushCheck();
      expect(fake.panel.webview.html).toContain('id="omnigent-frame"');
      expect(fake.panel.webview.html).toContain('src="http://127.0.0.1:6767"');
    });

    it("reveals the existing panel and leaves an unchanged server's page alone", async () => {
      controller.ensure();
      await flushCheck();
      const pageCount = fake.pages.length;

      controller.ensure();
      await flushCheck();

      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(fake.panel.reveal).toHaveBeenCalledTimes(1);
      expect(resolveTarget).toHaveBeenCalledTimes(2);
      expect(fake.pages).toHaveLength(pageCount);
    });

    it("re-renders when the server moved to another port", async () => {
      controller.ensure();
      await flushCheck();

      resolveTarget.mockResolvedValue(resolvedAt(7001));
      controller.ensure();
      await flushCheck();

      expect(fake.panel.webview.html).toContain('src="http://127.0.0.1:7001"');
      expect(fake.panel.webview.html).toContain("frame-src http://127.0.0.1:7001");
    });

    it("replaces the page when the framed server is gone", async () => {
      controller.ensure();
      await flushCheck();

      resolveTarget.mockResolvedValue(unresolved("no-manual-no-local"));
      controller.ensure();
      await flushCheck();

      expect(fake.panel.webview.html).toContain("No local Omnigent server found");
    });
  });

  describe("without a server to frame", () => {
    it.each<[UnresolvedReason, string]>([
      ["no-manual-no-local", "No local Omnigent server found"],
      ["local-unhealthy", "did not pass its health check"],
      ["remote-unsupported", "omnigent.serverUrl"],
    ])("names the cause for %s", async (reason, expected) => {
      resolveTarget.mockResolvedValue(unresolved(reason));
      controller.ensure();
      await flushCheck();

      expect(fake.panel.webview.html).toContain(expected);
      expect(fake.panel.webview.html).not.toContain("Looking for");
      expect(fake.panel.webview.html).not.toContain("<iframe");
    });

    it("connects on its own once a server starts, then stops checking", async () => {
      resolveTarget.mockResolvedValue(unresolved("no-manual-no-local"));
      controller.ensure();
      await flushCheck();
      await advanceToRetry();
      expect(resolveTarget).toHaveBeenCalledTimes(2);

      resolveTarget.mockResolvedValue(resolvedAt(6767));
      await advanceToRetry();
      expect(fake.panel.webview.html).toContain('id="omnigent-frame"');
      expect(resolveTarget).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("does not rewrite the page or repeat the log line on each retry", async () => {
      resolveTarget.mockResolvedValue(unresolved("no-manual-no-local"));
      controller.ensure();
      await flushCheck();
      const pageCount = fake.pages.length;
      const lineCount = logLines.length;

      await advanceToRetry();
      await advanceToRetry();

      expect(resolveTarget).toHaveBeenCalledTimes(3);
      expect(fake.pages).toHaveLength(pageCount);
      expect(logLines).toHaveLength(lineCount);
    });

    it("does not poll for an unsupported URL, which only a settings change can fix", async () => {
      resolveTarget.mockResolvedValue(unresolved("remote-unsupported"));
      controller.ensure();
      await flushCheck();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("logs a failed check, says so in the panel, and retries", async () => {
      resolveTarget.mockRejectedValueOnce(new Error("probe exploded"));
      controller.ensure();
      await flushCheck();
      expect(fake.panel.webview.html).toContain("Could not check for an Omnigent server");
      expect(logLines.join("\n")).toContain("probe exploded");

      await advanceToRetry();
      expect(fake.panel.webview.html).toContain('id="omnigent-frame"');
    });
  });

  it("keeps an open session through a passing health failure and follows the server after", async () => {
    controller.ensure();
    await flushCheck();
    const pageCount = fake.pages.length;

    resolveTarget.mockResolvedValue(unresolved("local-unhealthy"));
    controller.ensure();
    await flushCheck();
    expect(fake.pages).toHaveLength(pageCount);

    resolveTarget.mockResolvedValue(resolvedAt(7001));
    await advanceToRetry();
    expect(fake.panel.webview.html).toContain('src="http://127.0.0.1:7001"');
  });

  it("keeps an open session through failed checks without a log line per retry", async () => {
    controller.ensure();
    await flushCheck();
    const pageCount = fake.pages.length;

    resolveTarget.mockRejectedValue(new Error("probe exploded"));
    controller.ensure();
    await flushCheck();
    expect(logLines.join("\n")).toContain("probe exploded");
    const lineCount = logLines.length;

    await advanceToRetry();
    await advanceToRetry();

    expect(resolveTarget).toHaveBeenCalledTimes(4);
    expect(fake.pages).toHaveLength(pageCount);
    expect(logLines).toHaveLength(lineCount);
  });

  it("reloads a frame that loaded before its manual server was up, exactly once", async () => {
    resolveTarget.mockResolvedValue(resolvedAt(9000, true));
    controller.ensure();
    await flushCheck();
    const pageCount = fake.pages.length;
    expect(fake.panel.webview.html).toContain('src="http://127.0.0.1:9000"');

    await advanceToRetry();
    expect(fake.pages).toHaveLength(pageCount);

    resolveTarget.mockResolvedValue(resolvedAt(9000));
    await advanceToRetry();
    expect(fake.pages).toHaveLength(pageCount + 1);
    expect(vi.getTimerCount()).toBe(0);
  });

  describe("overlapping and late checks", () => {
    it("uses the newest check when an older one finishes last", async () => {
      const finish: Array<(resolution: TargetResolution) => void> = [];
      resolveTarget.mockImplementation(() => new Promise((resolve) => finish.push(resolve)));

      controller.ensure();
      controller.ensure();
      finish[1](resolvedAt(7001));
      await flushCheck();
      finish[0](unresolved("no-manual-no-local"));
      await flushCheck();

      expect(fake.panel.webview.html).toContain('src="http://127.0.0.1:7001"');
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ignores a result that arrives after the user closed the panel", async () => {
      let finish: (resolution: TargetResolution) => void = () => {};
      resolveTarget.mockImplementation(() => new Promise((resolve) => (finish = resolve)));

      controller.ensure();
      const pageCount = fake.pages.length;
      fake.panel.dispose();
      finish(unresolved("no-manual-no-local"));
      await flushCheck();

      expect(controller.isOpen()).toBe(false);
      expect(fake.pages).toHaveLength(pageCount);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("reload()", () => {
    it("reloads the page even when the server is unchanged", async () => {
      controller.ensure();
      await flushCheck();
      const pageCount = fake.pages.length;

      controller.reload();
      expect(fake.panel.webview.html).toContain("Looking for your Omnigent server");
      await flushCheck();

      expect(fake.pages).toHaveLength(pageCount + 2);
      expect(fake.panel.webview.html).toContain('src="http://127.0.0.1:6767"');
      expect(createSpy).toHaveBeenCalledTimes(1);
    });

    it("opens the panel when it is closed", async () => {
      controller.reload();
      await flushCheck();
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(fake.panel.webview.html).toContain('id="omnigent-frame"');
    });
  });

  it("frames the server again in a panel reopened after it was closed", async () => {
    controller.ensure();
    await flushCheck();
    fake.panel.dispose();
    const pageCount = fake.pages.length;

    controller.ensure();
    expect(fake.panel.webview.html).toContain("Looking for your Omnigent server");
    await flushCheck();

    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(fake.pages).toHaveLength(pageCount + 2);
    expect(fake.panel.webview.html).toContain('id="omnigent-frame"');
  });

  it("refresh() checks nothing while no panel is open", async () => {
    await controller.refresh();
    expect(resolveTarget).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("never injects a token into any rendered page", async () => {
    resolveTarget.mockResolvedValueOnce(unresolved("no-manual-no-local"));
    controller.ensure();
    await flushCheck();
    await advanceToRetry();

    expect(fake.pages).toHaveLength(3);
    for (const page of fake.pages) {
      expect(page.toLowerCase()).not.toContain("token");
    }
  });

  it.each([
    ["the user closes the panel", () => fake.panel.dispose()],
    ["the controller is disposed", () => controller.dispose()],
  ])("stops checking when %s", async (_how, close) => {
    resolveTarget.mockResolvedValue(unresolved("no-manual-no-local"));
    controller.ensure();
    await flushCheck();
    expect(vi.getTimerCount()).toBe(1);

    close();
    await advanceToRetry();

    expect(fake.panel.dispose).toHaveBeenCalled();
    expect(controller.isOpen()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(resolveTarget).toHaveBeenCalledTimes(1);
  });
});
