import { describe, expect, it, vi } from "vitest";

import { fetchJson } from "../../src/utils/http.js";

const options = (fetchImpl: typeof fetch, maxBytes = 1_000_000) => ({
  fetchImpl,
  timeoutMs: 1_000,
  maxBytes
});

describe("fetchJson", () => {
  it("returns parsed JSON", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"a":1}', { status: 200 }));

    await expect(fetchJson("https://example.org/x", options(fetchImpl))).resolves.toEqual({ a: 1 });
  });

  it("rejects non-2xx responses with the status", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("oops", { status: 500 }));

    await expect(fetchJson("https://example.org/x", options(fetchImpl))).rejects.toThrow(/status 500/);
  });

  it("rejects bodies over maxBytes", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("x".repeat(500), { status: 200 }));

    await expect(fetchJson("https://example.org/x", options(fetchImpl, 100))).rejects.toThrow(/exceeded/);
  });

  it("rejects invalid JSON", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("<html>", { status: 200 }));

    await expect(fetchJson("https://example.org/x", options(fetchImpl))).rejects.toThrow(/not valid JSON/);
  });
});
