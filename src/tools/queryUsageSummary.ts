import * as z from "zod/v4";

import { buildSummaryQuery, MATCHED_RECORDS_AGG } from "../query/builders.js";
import { resolveDataset } from "../schema/datasets.js";
import { assertAllowedIndex, assertSupportedDateField, assertSupportedMetricIds, normalizeFilters, validateDateRange } from "../validation/common.js";
import { datasetSchema, filtersSchema, toMetricOutput, ToolContext } from "./shared.js";

export const queryUsageSummaryInputShape = {
  dataset: datasetSchema,
  start: z.string().describe("Inclusive ISO-8601 start date or datetime."),
  end: z.string().describe("Exclusive ISO-8601 end date or datetime."),
  metrics: z
    .array(z.string())
    .max(8)
    .optional()
    .describe(
      "Metric ids. jobs: job_count, core_hours, wall_duration_seconds, cpu_duration_seconds, processor_count_sum, gpu_hours, and more. osdf: bytes_read, bytes_written, bytes_read_vectored, transfer_count, file_size_sum, file_size_max, file_size_min. Defaults to the dataset's main metrics."
    ),
  filters: filtersSchema.describe(
    "Exact-match filters keyed by supported dimension id or field name. Examples: jobs {\"vo_name\":\"ligo\",\"resource_type\":\"Payload\"}; osdf {\"namespace\":\"/ospool\"}"
  ),
  date_field: z
    .enum(["end_time", "timestamp"])
    .optional()
    .describe("Date field to filter on. jobs: end_time (default) or timestamp. osdf: timestamp only."),
  index: z.string().optional().describe("Optional allowlisted index. Defaults to the dataset's index.")
};

export const queryUsageSummaryOutputShape = {
  dataset: z.string(),
  index: z.string(),
  date_field: z.string(),
  start: z.string(),
  end: z.string(),
  matched_documents: z.number(),
  filters: z.array(
    z.object({
      id: z.string(),
      field: z.string(),
      values: z.array(z.string())
    })
  ),
  metrics: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      unit: z.string(),
      value: z.number()
    })
  )
};

export const queryUsageSummarySchema = z.object(queryUsageSummaryInputShape);

export const queryUsageSummary = async (
  args: z.infer<typeof queryUsageSummarySchema>,
  context: ToolContext
) => {
  const dataset = resolveDataset(context.config, args.dataset);
  const index = assertAllowedIndex(context.config, args.index, dataset);
  const dateFieldId = assertSupportedDateField(args.date_field, dataset);
  const range = validateDateRange(args.start, args.end, context.config);
  const filters = normalizeFilters(args.filters ?? {}, context.config, dataset);
  const metricIds = assertSupportedMetricIds(args.metrics ?? dataset.defaultSummaryMetrics, dataset);

  const response = await context.client.search(index, buildSummaryQuery({
    dataset,
    start: range.start,
    end: range.end,
    filters,
    metricIds,
    dateFieldId
  }));

  const matchedDocuments = dataset.preAggregated
    ? response.aggregations?.[MATCHED_RECORDS_AGG]?.doc_count
    : response.hits.total?.value;

  return {
    dataset: dataset.id,
    index,
    date_field: dateFieldId,
    start: range.start,
    end: range.end,
    matched_documents: typeof matchedDocuments === "number" ? matchedDocuments : 0,
    filters,
    metrics: metricIds.map((metricId) =>
      toMetricOutput(metricId, response.aggregations?.[metricId]?.value, dataset)
    )
  };
};
