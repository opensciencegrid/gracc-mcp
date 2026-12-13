import * as z from "zod/v4";

import { OpenSearchClient } from "../client/opensearch.js";
import { Dataset, DATASET_IDS, JOBS } from "../schema/datasets.js";
import type { TopologyStore } from "../topology/store.js";
import { ServerConfig } from "../types.js";

export interface ToolContext {
  config: ServerConfig;
  client: OpenSearchClient;
  /** Present when Topology lookups are enabled. */
  topology?: TopologyStore;
}

export const filterValueSchema = z.union([z.string(), z.array(z.string()).min(1)]);

export const filtersSchema = z.record(z.string(), filterValueSchema).optional();

export const datasetSchema = z
  .enum(DATASET_IDS)
  .optional()
  .describe(
    'Which data to query: "jobs" (default) for GRACC job accounting, or "osdf" for OSDF data transfers (bytes read and written, transfer counts, file sizes). Call list_dimensions with the same dataset to see its fields.'
  );

export const defaultSummaryMetricIds = JOBS.defaultSummaryMetrics;

export const toMetricOutput = (
  metricId: string,
  rawValue: unknown,
  dataset: Dataset = JOBS
): { id: string; label: string; unit: string; value: number } => {
  const metric = dataset.resolveMetric(metricId);
  if (!metric) {
    throw new Error(`Unsupported metric "${metricId}".`);
  }

  return {
    id: metric.id,
    label: metric.label,
    unit: metric.unit,
    value: typeof rawValue === "number" ? rawValue : 0
  };
};
