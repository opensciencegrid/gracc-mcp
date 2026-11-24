import { afterEach, describe, expect, it, vi } from "vitest";

import { TopologyStore } from "../../src/topology/store.js";
import { fakeTopologyFetch, topologyConfig } from "../helpers/topology.js";

describe("TopologyStore", () => {
  it("throws before the first load", () => {
    const store = new TopologyStore(topologyConfig(), { fetchImpl: fakeTopologyFetch() });

    expect(() => store.current()).toThrow(/not loaded yet/);
  });

  it("loads all three feeds", async () => {
    const fetchImpl = fakeTopologyFetch();
    const store = new TopologyStore(topologyConfig(), {
      fetchImpl,
      now: () => new Date("2026-11-24T12:00:00.000Z")
    });

    await expect(store.refresh()).resolves.toBe(true);

    const snapshot = store.current();
    expect(snapshot.projects).toHaveLength(4);
    expect(snapshot.vos).toHaveLength(4);
    expect(snapshot.institutions).toHaveLength(4);
    expect(snapshot.fetchedAt).toBe("2026-11-24T12:00:00.000Z");
    expect(fetchImpl.mock.calls.map((call) => String(call[0])).sort()).toEqual([
      "https://topology-institutions.osg-htc.org/api/institution_ids",
      "https://topology.opensciencegrid.org/miscproject/json",
      "https://topology.opensciencegrid.org/vosummary/json"
    ]);
  });

  it("keeps the last good snapshot when a refresh fails", async () => {
    const status: Record<string, number> = {};
    let now = new Date("2026-11-24T12:00:00.000Z");
    const store = new TopologyStore(topologyConfig(), { fetchImpl: fakeTopologyFetch(status), now: () => now });
    await store.refresh();

    status["/vosummary/json"] = 500;
    now = new Date("2026-11-24T13:00:00.000Z");

    await expect(store.refresh()).resolves.toBe(false);
    expect(store.current().fetchedAt).toBe("2026-11-24T12:00:00.000Z");
    expect(store.lastError()).toMatch(/status 500/);
  });

  it("leaves nothing loaded after a partial failure on the first load", async () => {
    const store = new TopologyStore(topologyConfig(), {
      fetchImpl: fakeTopologyFetch({ "/api/institution_ids": 503 })
    });

    await expect(store.refresh()).resolves.toBe(false);
    expect(() => store.current()).toThrow(/not loaded yet/);
  });

  it("logs failed refreshes and the first successful load", async () => {
    const log = vi.fn();
    const status: Record<string, number> = { "/api/institution_ids": 503 };
    const store = new TopologyStore(topologyConfig(), { fetchImpl: fakeTopologyFetch(status), log });

    await store.refresh();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Topology refresh failed: .*status 503/));

    delete status["/api/institution_ids"];
    await store.refresh();
    expect(log).toHaveBeenCalledWith("Topology metadata loaded: 4 projects, 4 VOs, 4 institutions.");
  });

  it("does not run overlapping refreshes", async () => {
    const fetchImpl = fakeTopologyFetch();
    const store = new TopologyStore(topologyConfig(), { fetchImpl, log: () => undefined });

    await Promise.all([store.refresh(), store.refresh()]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("fails the refresh when a feed is over the byte cap", async () => {
    const store = new TopologyStore(topologyConfig({ maxBytes: 100 }), { fetchImpl: fakeTopologyFetch() });

    await expect(store.refresh()).resolves.toBe(false);
    expect(store.lastError()).toMatch(/exceeded/);
  });
});

describe("TopologyStore scheduling", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const scheduled = (refreshSeconds: number) => {
    vi.useFakeTimers();
    const fetchImpl = fakeTopologyFetch();
    const store = new TopologyStore(topologyConfig({ refreshSeconds }), { fetchImpl, log: () => undefined });
    store.start();
    return { fetchImpl, store };
  };

  it("never refreshes more often than every 60 seconds", async () => {
    const { fetchImpl, store } = scheduled(1);

    await vi.advanceTimersByTimeAsync(59_000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    store.stop();
  });

  it("caps very long intervals at one day instead of overflowing the timer", async () => {
    const { fetchImpl, store } = scheduled(1_000_000_000);

    await vi.advanceTimersByTimeAsync(100);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    store.stop();
  });

  it("loads once and never refreshes when refreshSeconds is 0", async () => {
    const { fetchImpl, store } = scheduled(0);

    await vi.advanceTimersByTimeAsync(100);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10 * 24 * 60 * 60 * 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(store.current().projects).toHaveLength(4);
    store.stop();
  });
});
