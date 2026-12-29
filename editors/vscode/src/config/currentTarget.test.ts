/**
 * Tests for createTargetResolver: the settings + discovery sequence, run through
 * injected IO (no vscode host, filesystem or network).
 */
import { describe, it, expect, vi } from "vitest";
import { createTargetResolver, type TargetResolverIO } from "./currentTarget";
import type { HealthOutcome, LocalDiscovery } from "../discovery";

function discovered(port: number, health: HealthOutcome = "ok"): LocalDiscovery {
  return { found: true, baseUrl: `http://127.0.0.1:${port}`, pid: 4242, port, health };
}

function makeIO(overrides: Partial<TargetResolverIO> = {}) {
  return {
    readSettings: vi.fn(() => ({ serverUrl: "" })),
    discoverLocalServer: vi.fn(async () => discovered(6767)),
    probeHealth: vi.fn(async (): Promise<HealthOutcome> => "ok"),
    ...overrides,
  };
}

describe("createTargetResolver", () => {
  it("re-reads settings and re-discovers on every call", async () => {
    const discoverLocalServer = vi
      .fn<() => Promise<LocalDiscovery>>()
      .mockResolvedValueOnce({ found: false, reason: "no-pidfile" })
      .mockResolvedValueOnce(discovered(6767))
      .mockResolvedValueOnce(discovered(7001));
    const io = makeIO({ discoverLocalServer });
    const resolveTarget = createTargetResolver(io);

    expect(await resolveTarget()).toEqual({
      status: "needs-prompt",
      reason: "no-manual-no-local",
    });
    expect(await resolveTarget()).toMatchObject({
      status: "resolved",
      target: { baseUrl: "http://127.0.0.1:6767" },
    });
    expect(await resolveTarget()).toMatchObject({
      status: "resolved",
      target: { baseUrl: "http://127.0.0.1:7001" },
    });
    expect(io.readSettings).toHaveBeenCalledTimes(3);
  });

  it.each<[string, string | null]>([
    ["empty", ""],
    ["blank", "   "],
    ["null", null],
  ])("discovers a local server when the manual URL is %s", async (_label, serverUrl) => {
    // settings.json can hold null, which the Settings type does not admit.
    const io = makeIO({ readSettings: () => ({ serverUrl: serverUrl as string }) });
    expect(await createTargetResolver(io)()).toMatchObject({
      status: "resolved",
      target: { baseUrl: "http://127.0.0.1:6767", source: "discovered" },
    });
    expect(io.probeHealth).not.toHaveBeenCalled();
  });

  it("reports a discovered server that fails its health check", async () => {
    const io = makeIO({ discoverLocalServer: async () => discovered(6767, "timeout") });
    expect(await createTargetResolver(io)()).toEqual({
      status: "needs-prompt",
      reason: "local-unhealthy",
    });
  });

  it("rejects a non-localhost manual URL without any probe", async () => {
    const io = makeIO({ readSettings: () => ({ serverUrl: "https://omnigent.example.com" }) });
    expect(await createTargetResolver(io)()).toEqual({
      status: "needs-prompt",
      reason: "remote-unsupported",
    });
    expect(io.discoverLocalServer).not.toHaveBeenCalled();
    expect(io.probeHealth).not.toHaveBeenCalled();
  });

  it.each<[HealthOutcome, boolean]>([
    ["ok", false],
    ["unhealthy", false],
    ["timeout", false],
    ["unreachable", true],
  ])("resolves a manual localhost URL whose probe is %s", async (health, unreachable) => {
    const io = makeIO({
      readSettings: () => ({ serverUrl: "http://127.0.0.1:9000/" }),
      probeHealth: async () => health,
    });
    expect(await createTargetResolver(io)()).toMatchObject({
      status: "resolved",
      target: { baseUrl: "http://127.0.0.1:9000", source: "manual" },
      unreachable,
    });
    expect(io.discoverLocalServer).not.toHaveBeenCalled();
  });
});
