/**
 * Resolve the server target as it stands right now: settings, then discovery,
 * then the pure decision in resolveServerTarget. The IO is injected so callers
 * can re-run the whole sequence at any time and tests can fake it.
 */
import { resolveServerTarget, type Settings, type TargetResolution } from "./index";
import type { HealthOutcome, LocalDiscovery } from "../discovery";

/** Re-reads settings and re-discovers the local server on every call. */
export type TargetResolver = () => Promise<TargetResolution>;

export interface TargetResolverIO {
  readSettings(): Settings;
  discoverLocalServer(): Promise<LocalDiscovery>;
  probeHealth(baseUrl: string): Promise<HealthOutcome>;
}

export function createTargetResolver(io: TargetResolverIO): TargetResolver {
  return async () => {
    const settings = io.readSettings();
    // Same emptiness test as resolveServerTarget: settings.json can hold null here.
    if ((settings.serverUrl?.trim() ?? "") === "") {
      return resolveServerTarget(settings, await io.discoverLocalServer());
    }

    // A manual URL never falls back to discovery, so don't pay for the probe.
    const manual = resolveServerTarget(settings, { found: false });
    if (manual.status !== "resolved") {
      return manual;
    }
    const health = await io.probeHealth(manual.target.baseUrl);
    return { ...manual, unreachable: health === "unreachable" };
  };
}
