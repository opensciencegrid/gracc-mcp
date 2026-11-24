import { describe, expect, it } from "vitest";

import { buildSummaryQuery, buildTimeSeriesQuery, buildTopNQuery, containsPattern } from "../../src/query/builders.js";
import { OSDF } from "../../src/schema/datasets.js";

describe("query builders", () => {
  it("builds a case-insensitive contains pattern with literal punctuation", () => {
    expect(containsPattern("Nebraska")).toBe(".*[nN][eE][bB][rR][aA][sS][kK][aA].*");
    expect(containsPattern("a-b c.d/e_1")).toBe(".*[aA]\\-[bB]\\ [cC]\\.[dD]\\/[eE]\\_1.*");
  });

  it("adds include to a top n query when given", () => {
    const query = buildTopNQuery({
      start: "2026-10-01T00:00:00.000Z",
      end: "2026-11-01T00:00:00.000Z",
      dateFieldId: "end_time",
      filters: [],
      metricIds: ["core_hours"],
      metricId: "core_hours",
      dimensionId: "oim_site",
      limit: 25,
      include: ".*[nN].*"
    });

    expect(query.aggs?.top_values).toMatchObject({
      terms: { field: "OIM_Site", size: 25, include: ".*[nN].*" }
    });
  });

  it("builds an OSDF summary query on @timestamp that counts source records", () => {
    const query = buildSummaryQuery({
      dataset: OSDF,
      start: "2026-10-01T00:00:00.000Z",
      end: "2026-10-08T00:00:00.000Z",
      dateFieldId: "timestamp",
      filters: [],
      metricIds: ["bytes_read", "transfer_count"]
    });

    expect(query).toEqual({
      size: 0,
      track_total_hits: true,
      query: {
        bool: {
          filter: [
            {
              range: {
                "@timestamp": { gte: "2026-10-01T00:00:00.000Z", lt: "2026-10-08T00:00:00.000Z" }
              }
            }
          ]
        }
      },
      aggs: {
        bytes_read: { sum: { field: "read_sum" } },
        transfer_count: { sum: { field: "doc_count" } },
        // Bucket doc counts honor _doc_count on pre-aggregated documents; hits.total does not.
        matched_records: { filter: { match_all: {} } }
      }
    });
  });

  it("builds a summary query with exact-match filters", () => {
    const query = buildSummaryQuery({
      start: "2026-04-01",
      end: "2026-04-08",
      dateFieldId: "end_time",
      filters: [{ id: "vo_name", field: "VOName", values: ["ligo"] }],
      metricIds: ["job_count", "core_hours"]
    });

    expect(query).toEqual({
      size: 0,
      track_total_hits: true,
      query: {
        bool: {
          filter: [
            { range: { EndTime: { gte: "2026-04-01", lt: "2026-04-08" } } },
            { term: { VOName: "ligo" } }
          ]
        }
      },
      aggs: {
        job_count: { sum: { field: "Njobs" } },
        core_hours: { sum: { field: "CoreHours" } }
      }
    });
  });

  it("builds a top n query ordered by metric value", () => {
    const query = buildTopNQuery({
      start: "2026-04-01",
      end: "2026-04-08",
      dateFieldId: "end_time",
      filters: [],
      metricIds: ["core_hours"],
      metricId: "core_hours",
      dimensionId: "project_name",
      limit: 5
    });

    expect(query.aggs).toEqual({
      top_values: {
        terms: {
          field: "ProjectName",
          size: 5,
          order: {
            metric_value: "desc"
          }
        },
        aggs: {
          metric_value: { sum: { field: "CoreHours" } }
        }
      }
    });
  });

  it("builds a time series query with extended bounds", () => {
    const query = buildTimeSeriesQuery({
      start: "2026-04-01",
      end: "2026-04-08",
      dateFieldId: "end_time",
      filters: [],
      metricIds: ["job_count"],
      metricId: "job_count",
      interval: "day",
      timeZone: "UTC"
    });

    expect(query.aggs).toEqual({
      series: {
        date_histogram: {
          field: "EndTime",
          calendar_interval: "day",
          min_doc_count: 0,
          time_zone: "UTC",
          extended_bounds: {
            min: "2026-04-01",
            max: "2026-04-08"
          }
        },
        aggs: {
          metric_value: { sum: { field: "Njobs" } }
        }
      }
    });
  });
});
