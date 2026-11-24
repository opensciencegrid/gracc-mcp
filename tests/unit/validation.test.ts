import { describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/env.js";
import { JOBS, OSDF } from "../../src/schema/datasets.js";
import {
  assertAllowedIndex,
  assertContainsText,
  assertFindValuesDimension,
  normalizeFilters,
  validateDateRange,
  validateTimeSeriesInterval,
  validateTopN
} from "../../src/validation/common.js";
import { validateSafeQueryBody } from "../../src/validation/safeQuery.js";

describe("find_values validation", () => {
  it("accepts allowed contains text", () => {
    expect(assertContainsText("Nebraska-CMS")).toBe("Nebraska-CMS");
    expect(assertContainsText("/ospool")).toBe("/ospool");
  });

  it("rejects contains text with other characters, empty, or too long", () => {
    expect(() => assertContainsText("Ne(bra")).toThrow(/contains/);
    expect(() => assertContainsText("Ne*")).toThrow(/contains/);
    expect(() => assertContainsText("")).toThrow(/contains/);
    expect(() => assertContainsText("x".repeat(65))).toThrow(/contains/);
  });

  it("allows site and project dimensions", () => {
    expect(assertFindValuesDimension("oim_site", JOBS)).toBe("oim_site");
    expect(assertFindValuesDimension("SiteName", JOBS)).toBe("site_name");
    expect(assertFindValuesDimension("namespace", OSDF)).toBe("namespace");
  });

  it("keeps common_name out of find_values", () => {
    expect(() => assertFindValuesDimension("common_name", JOBS)).toThrow(
      /not available for find_values/
    );
  });
});

describe("validation common", () => {
  const config = loadConfig();

  it("accepts the documented default index", () => {
    expect(assertAllowedIndex(config, "gracc.osg.summary")).toBe("gracc.osg.summary");
  });

  it("rejects unsupported indices", () => {
    expect(() => assertAllowedIndex(config, "gracc.private.raw")).toThrow(/Unsupported index/);
  });

  it("normalizes exact-match filters", () => {
    const filters = normalizeFilters(
      {
        vo_name: "ligo",
        resource_type: ["Payload", "Batch"]
      },
      config
    );

    expect(filters).toEqual([
      { id: "vo_name", field: "VOName", values: ["ligo"] },
      { id: "resource_type", field: "ResourceType", values: ["Payload", "Batch"] }
    ]);
  });

  it("rejects date ranges above the hard cap", () => {
    expect(() =>
      validateDateRange("2024-01-01", "2026-01-02", config)
    ).toThrow(/maximum of/);
  });

  it("rejects top n values above the hard cap", () => {
    expect(() => validateTopN(999, config)).toThrow(/between 1 and/);
  });

  it("accepts a top n limit of 500", () => {
    expect(validateTopN(500, config)).toBe(500);
  });

  it("accepts 500 filter values and rejects 501", () => {
    const names = (count: number) => Array.from({ length: count }, (_, index) => `project${index}`);

    expect(normalizeFilters({ project_name: names(500) }, config)).toHaveLength(1);
    expect(() => normalizeFilters({ project_name: names(501) }, config)).toThrow(
      /maximum of 500 values/
    );
  });

  it("rejects time series requests that would exceed bucket limits", () => {
    expect(() =>
      validateTimeSeriesInterval("2024-01-01", "2025-12-31", "day", config)
    ).toThrow(/exceeding the maximum/);
  });
});

describe("safe query validation", () => {
  const config = loadConfig();

  it("accepts a constrained safe query", () => {
    expect(() =>
      validateSafeQueryBody(
        {
          size: 0,
          query: {
            bool: {
              filter: [
                { term: { VOName: "ligo" } },
                { range: { EndTime: { gte: "2026-04-01", lt: "2026-04-08" } } }
              ]
            }
          },
          aggs: {
            jobs: {
              sum: { field: "Njobs" }
            }
          }
        },
        config
      )
    ).not.toThrow();
  });

  it("rejects script usage", () => {
    expect(() =>
      validateSafeQueryBody(
        {
          size: 0,
          script: {
            source: "doc['CoreHours'].value"
          }
        },
        config
      )
    ).toThrow(/not supported/);
  });

  it("rejects query_string usage", () => {
    expect(() =>
      validateSafeQueryBody(
        {
          query: {
            query_string: {
              query: "VOName:ligo"
            }
          }
        },
        config
      )
    ).toThrow(/Unsupported query operator/);
  });
});
