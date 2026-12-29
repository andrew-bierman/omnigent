/**
 * Tests for the wiring in activate(): the commands and the configuration listener
 * reach the panel controller. Discovery is mocked, so no real fs/network is used.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as vscode from "vscode";
import { activate, deactivate } from "./extension";
import { discoverLocalServer } from "./discovery";
import { installFakePanel, makeFakePanel } from "./test/fakePanel";

vi.mock("./discovery", () => ({
  discoverLocalServer: vi.fn(),
  probeHealth: vi.fn(async () => "ok"),
}));

type ConfigurationListener = (event: { affectsConfiguration(section: string): boolean }) => void;

describe("activate", () => {
  let fake: ReturnType<typeof makeFakePanel>;
  let commandHandlers: Map<string, () => void>;
  let changeSetting: (changed: string) => void;
  let serverUrl: string;

  beforeEach(() => {
    vi.useFakeTimers();
    fake = makeFakePanel();
    installFakePanel(fake.panel);
    vi.mocked(discoverLocalServer).mockReset();
    vi.mocked(discoverLocalServer).mockResolvedValue({ found: false, reason: "no-pidfile" });

    commandHandlers = new Map();
    (vscode.commands as unknown as Record<string, unknown>).registerCommand = (
      id: string,
      handler: () => void,
    ) => {
      commandHandlers.set(id, handler);
      return { dispose: () => {} };
    };

    serverUrl = "";
    const workspace = vscode.workspace as unknown as Record<string, unknown>;
    workspace.getConfiguration = () => ({ get: () => serverUrl });
    workspace.onDidChangeConfiguration = (listener: ConfigurationListener) => {
      changeSetting = (changed) =>
        listener({ affectsConfiguration: (section) => section === changed });
      return { dispose: () => {} };
    };

    activate({
      subscriptions: [],
      extensionUri: vscode.Uri.parse("file:///ext"),
    } as unknown as vscode.ExtensionContext);
  });

  afterEach(() => {
    deactivate();
    vi.useRealTimers();
  });

  it("does not look for a server until the panel is opened", async () => {
    await vi.advanceTimersByTimeAsync(60_000);
    expect(discoverLocalServer).not.toHaveBeenCalled();
  });

  it("applies a changed omnigent.serverUrl to the open panel", async () => {
    commandHandlers.get("omnigent.open")?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.panel.webview.html).toContain("No local Omnigent server found");

    serverUrl = "http://127.0.0.1:9000";
    changeSetting("editor.fontSize");
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.panel.webview.html).toContain("No local Omnigent server found");

    changeSetting("omnigent.serverUrl");
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.panel.webview.html).toContain('src="http://127.0.0.1:9000"');
  });

  it("registers omnigent.reload, which reloads an unchanged server", async () => {
    vi.mocked(discoverLocalServer).mockResolvedValue({
      found: true,
      baseUrl: "http://127.0.0.1:6767",
      pid: 4242,
      port: 6767,
      health: "ok",
    });
    commandHandlers.get("omnigent.open")?.();
    await vi.advanceTimersByTimeAsync(0);
    const pageCount = fake.pages.length;

    commandHandlers.get("omnigent.reload")?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.pages.length).toBeGreaterThan(pageCount);
    expect(fake.panel.webview.html).toContain('id="omnigent-frame"');
  });
});
