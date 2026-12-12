import { describe, expect, it, vi } from "vitest";

import { OpenSearchClient } from "../../src/client/opensearch.js";
import { loadConfig } from "../../src/config/env.js";
import { getSchemaNotes } from "../../src/tools/getSchemaNotes.js";
import { listDimensions } from "../../src/tools/listDimensions.js";
import { queryUsageSummary } from "../../src/tools/queryUsageSummary.js";
import { runSafeQuery } from "../../src/tools/runSafeQuery.js";
import { timeSeriesUsage } from "../../src/tools/timeSeriesUsage.js";
import { topNEntities } from "../../src/tools/topNEntities.js";
import { ServerConfig } from "../../src/types.js";

const respond = (aggregations: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      took: 1,
      timed_out: false,
      hits: { total: { value: 10, relation: "eq" }, hits: [] },
      aggregations
    }),
    { status: 200 }
  );

const setup = (aggregations: Record<string, unknown> = {}, config: ServerConfig = loadConfig()) => {
  const fetchImpl = vi.fn().mockImplementation(async () => respond(aggregations));
  const client = new OpenSearchClient(config, { fetchImpl });
  return { fetchImpl, context: { config, client } };
};

const sent = (fetchImpl: ReturnType<typeof vi.fn>) => ({
  url: String(fetchImpl.mock.calls[0][0]),
  body: JSON.parse(fetchImpl.mock.calls[0][1].body as string)
});

const WEEK = { start: "2026-10-01", end: "2026-10-08" };

describe("OSDF dataset tools", () => {
  it("query_usage_summary queries the OSDF summary index on @timestamp", async () => {
    const { fetchImpl, context } = setup({
      bytes_read: { value: 5e15 },
      transfer_count: { value: 1234 },
      matched_records: { doc_count: 1234 }
    });

    const result = await queryUsageSummary(
      { ...WEEK, dataset: "osdf", metrics: ["bytes_read", "transfer_count"] },
      context
    );

    const { url, body } = sent(fetchImpl);
    expect(url).toMatch(/\/osdf-summary-\*\/_search$/);
    expect(body.query.bool.filter[0]).toEqual({
      range: { "@timestamp": { gte: "2026-10-01T00:00:00.000Z", lt: "2026-10-08T00:00:00.000Z" } }
    });
    expect(body.aggs.bytes_read).toEqual({ sum: { field: "read_sum" } });
    expect(result.dataset).toBe("osdf");
    expect(result.date_field).toBe("timestamp");
    expect(result.matched_documents).toBe(1234);
    expect(result.metrics).toEqual([
      { id: "bytes_read", label: "Bytes Read", unit: "bytes", value: 5e15 },
      { id: "transfer_count", label: "Transfer Count", unit: "transfers", value: 1234 }
    ]);
  });

  it("query_usage_summary defaults OSDF metrics to bytes and transfers", async () => {
    const { fetchImpl, context } = setup();

    await queryUsageSummary({ ...WEEK, dataset: "osdf" }, context);

    expect(Object.keys(sent(fetchImpl).body.aggs).sort()).toEqual(
      ["bytes_read", "bytes_written", "matched_records", "transfer_count"].sort()
    );
  });

  it("query_usage_summary filters OSDF by namespace", async () => {
    const { fetchImpl, context } = setup();

    await queryUsageSummary({ ...WEEK, dataset: "osdf", filters: { namespace: "/ospool" } }, context);

    expect(sent(fetchImpl).body.query.bool.filter[1]).toEqual({ term: { dirname1: "/ospool" } });
  });

  it("top_n_entities ranks OSDF namespaces by bytes read by default", async () => {
    const { fetchImpl, context } = setup({
      top_values: { buckets: [{ key: "/ospool", doc_count: 900, metric_value: { value: 7e15 } }] }
    });

    const result = await topNEntities({ ...WEEK, dataset: "osdf", dimension: "namespace" }, context);

    expect(sent(fetchImpl).body.aggs.top_values).toEqual({
      terms: { field: "dirname1", size: 10, order: { metric_value: "desc" } },
      aggs: { metric_value: { sum: { field: "read_sum" } } }
    });
    expect(result.metric.id).toBe("bytes_read");
    expect(result.buckets).toEqual([{ key: "/ospool", matched_documents: 900, metric_value: 7e15 }]);
  });

  it("time_series_usage builds an OSDF histogram on @timestamp", async () => {
    const { fetchImpl, context } = setup({ series: { buckets: [] } });

    const result = await timeSeriesUsage(
      { ...WEEK, dataset: "osdf", interval: "day", metric: "transfer_count" },
      context
    );

    const histogram = sent(fetchImpl).body.aggs.series;
    expect(histogram.date_histogram.field).toBe("@timestamp");
    expect(histogram.aggs.metric_value).toEqual({ sum: { field: "doc_count" } });
    expect(result.dataset).toBe("osdf");
  });

  it("query_usage_summary aggregates OSDF file sizes with sum, max and min", async () => {
    const { fetchImpl, context } = setup({
      file_size_sum: { value: 3e13 },
      file_size_max: { value: 4e11 },
      file_size_min: { value: 0 },
      matched_records: { doc_count: 1234 }
    });

    const result = await queryUsageSummary(
      { ...WEEK, dataset: "osdf", metrics: ["file_size_sum", "file_size_max", "file_size_min"] },
      context
    );

    const { body } = sent(fetchImpl);
    expect(body.aggs.file_size_sum).toEqual({ sum: { field: "filesize_sum" } });
    expect(body.aggs.file_size_max).toEqual({ max: { field: "filesize_max" } });
    expect(body.aggs.file_size_min).toEqual({ min: { field: "filesize_min" } });
    expect(result.metrics.map((metric) => [metric.id, metric.unit, metric.value])).toEqual([
      ["file_size_sum", "bytes", 3e13],
      ["file_size_max", "bytes", 4e11],
      ["file_size_min", "bytes", 0]
    ]);
  });

  it("top_n_entities ranks OSDF namespaces by their largest file", async () => {
    const { fetchImpl, context } = setup({ top_values: { buckets: [] } });

    await topNEntities({ ...WEEK, dataset: "osdf", dimension: "namespace", metric: "file_size_max" }, context);

    expect(sent(fetchImpl).body.aggs.top_values.aggs).toEqual({
      metric_value: { max: { field: "filesize_max" } }
    });
  });

  it("time_series_usage totals a max metric as the largest bucket value", async () => {
    const { context } = setup({
      series: {
        buckets: [
          { key_as_string: "2026-10-01T00:00:00.000Z", doc_count: 10, metric_value: { value: 5e9 } },
          { key_as_string: "2026-10-02T00:00:00.000Z", doc_count: 0, metric_value: { value: null } },
          { key_as_string: "2026-10-03T00:00:00.000Z", doc_count: 10, metric_value: { value: 7e9 } }
        ]
      }
    });

    const result = await timeSeriesUsage(
      { ...WEEK, dataset: "osdf", interval: "day", metric: "file_size_max" },
      context
    );

    expect(result.total_metric_value).toBe(7e9);
  });

  it("time_series_usage totals a min metric over buckets that have transfers", async () => {
    const { context } = setup({
      series: {
        buckets: [
          { key_as_string: "2026-10-01T00:00:00.000Z", doc_count: 10, metric_value: { value: 5e3 } },
          { key_as_string: "2026-10-02T00:00:00.000Z", doc_count: 0, metric_value: { value: null } },
          { key_as_string: "2026-10-03T00:00:00.000Z", doc_count: 10, metric_value: { value: 2e3 } }
        ]
      }
    });

    const result = await timeSeriesUsage(
      { ...WEEK, dataset: "osdf", interval: "day", metric: "file_size_min" },
      context
    );

    expect(result.total_metric_value).toBe(2e3);
  });

  it("time_series_usage still sums a sum metric across buckets", async () => {
    const { context } = setup({
      series: {
        buckets: [
          { key_as_string: "2026-10-01T00:00:00.000Z", doc_count: 10, metric_value: { value: 5 } },
          { key_as_string: "2026-10-02T00:00:00.000Z", doc_count: 10, metric_value: { value: 7 } }
        ]
      }
    });

    const result = await timeSeriesUsage(
      { ...WEEK, dataset: "osdf", interval: "day", metric: "file_size_sum" },
      context
    );

    expect(result.total_metric_value).toBe(12);
  });

  it("run_safe_query accepts max and min aggregations on OSDF metric fields", async () => {
    const { fetchImpl, context } = setup();

    await runSafeQuery(
      {
        dataset: "osdf",
        body: {
          query: { range: { "@timestamp": { gte: "2026-10-01", lt: "2026-10-08" } } },
          aggs: {
            top: {
              terms: { field: "site", size: 5, order: { biggest: "desc" } },
              aggs: {
                biggest: { max: { field: "file_size_max" } },
                smallest: { min: { field: "filesize_min" } }
              }
            }
          }
        }
      },
      context
    );

    expect(sent(fetchImpl).body.aggs.top).toEqual({
      terms: { field: "site", size: 5, order: { biggest: "desc" } },
      aggs: {
        biggest: { max: { field: "filesize_max" } },
        smallest: { min: { field: "filesize_min" } }
      }
    });
  });

  it("rejects job dimensions in the OSDF dataset before querying", async () => {
    const { fetchImpl, context } = setup();

    await expect(
      topNEntities({ ...WEEK, dataset: "osdf", dimension: "vo_name" }, context)
    ).rejects.toThrow(/Unsupported dimension "vo_name"/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects OSDF path fields that can contain usernames", async () => {
    const { fetchImpl, context } = setup();

    await expect(
      topNEntities({ ...WEEK, dataset: "osdf", dimension: "dirname2" }, context)
    ).rejects.toThrow(/Unsupported dimension "dirname2"/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects the job end_time date field in the OSDF dataset", async () => {
    const { context } = setup();

    await expect(
      queryUsageSummary({ ...WEEK, dataset: "osdf", date_field: "end_time" }, context)
    ).rejects.toThrow(/date_field/);
  });

  it("rejects OSDF requests when OSDF is disabled", async () => {
    const base = loadConfig();
    const { fetchImpl, context } = setup({}, { ...base, osdf: { ...base.osdf, enabled: false } });

    await expect(queryUsageSummary({ ...WEEK, dataset: "osdf" }, context)).rejects.toThrow(/disabled/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("run_safe_query validates OSDF bodies against the OSDF fields", async () => {
    const { fetchImpl, context } = setup();

    await runSafeQuery(
      {
        dataset: "osdf",
        body: {
          query: { range: { "@timestamp": { gte: "2026-10-01", lt: "2026-10-08" } } },
          aggs: {
            top: {
              terms: { field: "namespace", size: 5, order: { bytes: "desc" } },
              aggs: { bytes: { sum: { field: "bytes_read" } } }
            }
          }
        }
      },
      context
    );

    const { url, body } = sent(fetchImpl);
    expect(url).toMatch(/\/osdf-summary-\*\/_search$/);
    expect(body.aggs.top.terms.field).toBe("dirname1");
    expect(body.aggs.top.aggs.bytes).toEqual({ sum: { field: "read_sum" } });
  });

  it("run_safe_query rejects job fields in the OSDF dataset", async () => {
    const { context } = setup();

    await expect(
      runSafeQuery(
        {
          dataset: "osdf",
          body: { query: { range: { EndTime: { gte: "2026-10-01", lt: "2026-10-08" } } } }
        },
        context
      )
    ).rejects.toThrow(/not allowlisted/);
  });

  it("list_dimensions describes the OSDF dataset and lists available datasets", async () => {
    const { context } = setup();

    const result = await listDimensions({ dataset: "osdf" }, context);

    expect(result.dataset).toBe("osdf");
    expect(result.default_index).toBe("osdf-summary-*");
    expect(result.default_date_field).toBe("timestamp");
    expect(result.dimensions.map((dimension) => dimension.id)).toEqual(
      expect.arrayContaining(["namespace", "site", "server_hostname", "user_domain"])
    );
    expect(result.metrics.map((metric) => metric.id)).toEqual(
      expect.arrayContaining(["bytes_read", "bytes_written", "transfer_count"])
    );
    expect(result.available_datasets.map((dataset) => dataset.id)).toEqual(["jobs", "osdf"]);
  });

  it("list_dimensions omits OSDF from available datasets when disabled", async () => {
    const base = loadConfig();
    const { context } = setup({}, { ...base, osdf: { ...base.osdf, enabled: false } });

    const result = await listDimensions({}, context);

    expect(result.dataset).toBe("jobs");
    expect(result.available_datasets.map((dataset) => dataset.id)).toEqual(["jobs"]);
  });

  it("get_schema_notes returns OSDF-specific notes", async () => {
    const { context } = setup();

    const osdf = await getSchemaNotes({ dataset: "osdf" }, context);
    const jobs = await getSchemaNotes({}, context);

    expect(osdf.dataset).toBe("osdf");
    expect(osdf.default_index).toBe("osdf-summary-*");
    expect(osdf.observed_mapping_excerpt).toHaveProperty("read_sum");
    expect(osdf.caveats.length).toBeGreaterThan(0);
    expect(jobs.dataset).toBe("jobs");
    expect(jobs.observed_mapping_excerpt).toHaveProperty("CoreHours");
  });
});
