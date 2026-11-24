import { describe, expect, it, vi } from "vitest";

import { OpenSearchClient } from "../../src/client/opensearch.js";
import { loadConfig } from "../../src/config/env.js";
import { containsPattern } from "../../src/query/builders.js";
import { findValues } from "../../src/tools/findValues.js";

const respond = (buckets: Array<{ key: string; doc_count: number; metric_value: { value: number } }>) =>
  new Response(
    JSON.stringify({
      took: 1,
      timed_out: false,
      hits: { total: { value: 10, relation: "eq" }, hits: [] },
      aggregations: { top_values: { buckets } }
    }),
    { status: 200 }
  );

const setup = (buckets: Parameters<typeof respond>[0] = []) => {
  const config = loadConfig();
  const fetchImpl = vi.fn().mockImplementation(async () => respond(buckets));
  return { fetchImpl, context: { config, client: new OpenSearchClient(config, { fetchImpl }) } };
};

const sentBody = (fetchImpl: ReturnType<typeof vi.fn>) =>
  JSON.parse(fetchImpl.mock.calls[0][1].body as string);

const OCTOBER = { start: "2026-10-01", end: "2026-11-01" };

describe("find_values", () => {
  it("finds site values containing text, case-insensitively", async () => {
    const { fetchImpl, context } = setup([
      { key: "Nebraska-CMS", doc_count: 40, metric_value: { value: 907634 } },
      { key: "Nebraska-Omaha", doc_count: 7, metric_value: { value: 118171 } }
    ]);

    const result = await findValues({ ...OCTOBER, dimension: "oim_site", contains: "nebraska" }, context);

    const terms = sentBody(fetchImpl).aggs.top_values.terms;
    expect(terms.field).toBe("OIM_Site");
    expect(terms.include).toBe(containsPattern("nebraska"));
    expect(result.dimension).toEqual({ id: "oim_site", field: "OIM_Site", label: "OIM Site" });
    expect(result.values).toEqual([
      { value: "Nebraska-CMS", matched_documents: 40, metric_value: 907634 },
      { value: "Nebraska-Omaha", matched_documents: 7, metric_value: 118171 }
    ]);
  });

  it("works for OSDF namespaces", async () => {
    const { fetchImpl, context } = setup();

    const result = await findValues(
      { ...OCTOBER, dataset: "osdf", dimension: "namespace", contains: "ospool" },
      context
    );

    expect(sentBody(fetchImpl).aggs.top_values.terms.field).toBe("dirname1");
    expect(result.dataset).toBe("osdf");
    expect(result.metric.id).toBe("bytes_read");
  });

  it("rejects bad contains text before querying", async () => {
    const { fetchImpl, context } = setup();

    await expect(
      findValues({ ...OCTOBER, dimension: "oim_site", contains: "Ne*" }, context)
    ).rejects.toThrow(/contains/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects common_name before querying", async () => {
    const { fetchImpl, context } = setup();

    await expect(
      findValues({ ...OCTOBER, dimension: "common_name", contains: "smith" }, context)
    ).rejects.toThrow(/not available for find_values/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
