import { describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/env.js";
import { datasetIndices, getDataset, JOBS, OSDF, resolveDataset } from "../../src/schema/datasets.js";

describe("dataset registry", () => {
  const config = loadConfig();

  it("keeps the jobs dataset as the existing GRACC job schema", () => {
    expect(JOBS.resolveDimension("vo_name")?.field).toBe("VOName");
    expect(JOBS.resolveMetric("core_hours")?.field).toBe("CoreHours");
    expect(JOBS.defaultDateField).toBe("end_time");
    expect(JOBS.dateField("end_time")).toBe("EndTime");
  });

  it("maps OSDF dimensions to the summary fields", () => {
    expect(OSDF.resolveDimension("namespace")?.field).toBe("dirname1");
    expect(OSDF.resolveDimension("site")?.field).toBe("site");
    expect(OSDF.resolveDimension("user_domain")?.field).toBe("user_domain");
  });

  it("does not expose OSDF path fields that can contain usernames", () => {
    expect(OSDF.resolveDimension("dirname2")).toBeUndefined();
    expect(OSDF.resolveDimension("logical_dirname")).toBeUndefined();
  });

  it("maps OSDF metrics to summed summary fields", () => {
    expect(OSDF.resolveMetric("bytes_read")?.field).toBe("read_sum");
    expect(OSDF.resolveMetric("bytes_written")?.field).toBe("write_sum");
    expect(OSDF.resolveMetric("transfer_count")?.field).toBe("doc_count");
  });

  it("maps OSDF file size metrics to the summary filesize fields with matching aggregations", () => {
    expect(OSDF.resolveMetric("file_size_sum")).toMatchObject({ field: "filesize_sum", aggregation: "sum" });
    expect(OSDF.resolveMetric("file_size_max")).toMatchObject({ field: "filesize_max", aggregation: "max" });
    expect(OSDF.resolveMetric("file_size_min")).toMatchObject({ field: "filesize_min", aggregation: "min" });
  });

  it("does not expose the per-record OSDF file size average, which cannot be combined", () => {
    expect(OSDF.resolveMetric("filesize_avg")).toBeUndefined();
  });

  it("gives OSDF a single @timestamp date field", () => {
    expect(OSDF.defaultDateField).toBe("timestamp");
    expect(OSDF.dateField("timestamp")).toBe("@timestamp");
    expect(OSDF.dateField("end_time")).toBeUndefined();
  });

  it("does not resolve job fields in the OSDF dataset", () => {
    expect(OSDF.resolveDimension("vo_name")).toBeUndefined();
    expect(OSDF.resolveMetric("core_hours")).toBeUndefined();
  });

  it("defaults to the jobs dataset", () => {
    expect(resolveDataset(config, undefined)).toBe(JOBS);
    expect(getDataset("osdf")).toBe(OSDF);
  });

  it("rejects unknown datasets", () => {
    expect(() => resolveDataset(config, "bogus")).toThrow(/Unsupported dataset/);
  });

  it("rejects the OSDF dataset when it is disabled", () => {
    expect(() =>
      resolveDataset({ ...config, osdf: { ...config.osdf, enabled: false } }, "osdf")
    ).toThrow(/disabled/);
  });

  it("uses the configured OSDF index pattern", () => {
    expect(datasetIndices(config, OSDF)).toEqual({
      defaultIndex: "osdf-summary-*",
      allowedIndices: ["osdf-summary-*"]
    });
    expect(datasetIndices(config, JOBS)).toEqual({
      defaultIndex: "gracc.osg.summary",
      allowedIndices: ["gracc.osg.summary"]
    });
  });
});
