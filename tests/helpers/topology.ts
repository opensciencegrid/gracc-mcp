import { readFileSync } from "node:fs";
import { vi } from "vitest";

import { loadConfig } from "../../src/config/env.js";
import { TopologyStore } from "../../src/topology/store.js";
import { ServerConfig } from "../../src/types.js";

const fixtureText = (name: string) =>
  readFileSync(new URL(`../fixtures/topology/${name}`, import.meta.url), "utf8");

export const FEED_FILES: Record<string, string> = {
  "/miscproject/json": "miscproject.json",
  "/vosummary/json": "vosummary.json",
  "/api/institution_ids": "institutions.json"
};

/**
 * A fetch that serves the Topology fixtures by URL path. `status` overrides
 * the HTTP status per path, so tests can break one feed at a time.
 */
export const fakeTopologyFetch = (status: Record<string, number> = {}) =>
  vi.fn().mockImplementation(async (input: string | URL) => {
    const path = new URL(String(input)).pathname;
    const file = FEED_FILES[path];
    if (!file) {
      return new Response("not found", { status: 404 });
    }
    return new Response(fixtureText(file), { status: status[path] ?? 200 });
  });

export const topologyConfig = (overrides: Partial<ServerConfig["topology"]> = {}): ServerConfig => {
  const base = loadConfig();
  return { ...base, topology: { ...base.topology, ...overrides } };
};

/** A store already loaded from the fixtures. */
export const loadedTopologyStore = async (config: ServerConfig = topologyConfig()) => {
  const store = new TopologyStore(config, {
    fetchImpl: fakeTopologyFetch(),
    now: () => new Date("2026-11-24T12:00:00.000Z"),
    log: () => undefined
  });
  await store.refresh();
  return store;
};
