import * as z from "zod/v4";

import { buildTimeSeriesQuery } from "../query/builders.js";
import { resolveDataset } from "../schema/datasets.js";
import { MetricDefinition } from "../types.js";
import {
  assertAllowedIndex,
  assertSupportedDateField,
  assertSupportedMetricIds,
  assertTimeZone,
  normalizeFilters,
  validateDateRange,
  validateTimeSeriesInterval
} from "../validation/common.js";
import { datasetSchema, filtersSchema, ToolContext } from "./shared.js";

export const timeSeriesUsageInputShape = {
  dataset: datasetSchema,
  start: z.string().describe("Inclusive ISO-8601 start date or datetime."),
  end: z.string().describe("Exclusive ISO-8601 end date or datetime."),
  metric: z
    .string()
    .optional()
    .describe("Series metric. Defaults to core_hours for jobs and bytes_read for osdf."),
  interval: z
    .enum(["day", "week", "month"])
    .describe("Date histogram interval."),
  filters: filtersSchema.optional(),
  date_field: z.enum(["end_time", "timestamp"]).optional(),
  time_zone: z
    .string()
    .optional()
    .describe("IANA or OpenSearch-compatible time zone for bucketing. Defaults to UTC."),
  index: z.string().optional()
};

export const timeSeriesUsageOutputShape = {
  dataset: z.string(),
  index: z.string(),
  date_field: z.string(),
  interval: z.string(),
  time_zone: z.string(),
  metric: z.object({
    id: z.string(),
    field: z.string().optional(),
    label: z.string(),
    unit: z.string()
  }),
  start: z.string(),
  end: z.string(),
  filters: z.array(
    z.object({
      id: z.string(),
      field: z.string(),
      values: z.array(z.string())
    })
  ),
  buckets: z.array(
    z.object({
      start: z.string(),
      matched_documents: z.number(),
      metric_value: z.number()
    })
  ),
  total_metric_value: z
    .number()
    .describe("Sum of the bucket values; for max and min metrics, the largest or smallest value of the buckets that have data.")
};

export const timeSeriesUsageSchema = z.object(timeSeriesUsageInputShape);

export const timeSeriesUsage = async (
  args: z.infer<typeof timeSeriesUsageSchema>,
  context: ToolContext
) => {
  const dataset = resolveDataset(context.config, args.dataset);
  const index = assertAllowedIndex(context.config, args.index, dataset);
  const dateFieldId = assertSupportedDateField(args.date_field, dataset);
  const range = validateDateRange(args.start, args.end, context.config);
  const filters = normalizeFilters(args.filters ?? {}, context.config, dataset);
  const metricId = assertSupportedMetricIds([args.metric ?? dataset.defaultMetric], dataset)[0];
  validateTimeSeriesInterval(range.start, range.end, args.interval, context.config);
  const timeZone = assertTimeZone(args.time_zone ?? "UTC");

  const response = await context.client.search(index, buildTimeSeriesQuery({
    dataset,
    start: range.start,
    end: range.end,
    filters,
    metricId,
    metricIds: [metricId],
    interval: args.interval,
    timeZone,
    dateFieldId
  }));

  const metric = dataset.resolveMetric(metricId);
  if (!metric) {
    throw new Error(`Unsupported metric "${metricId}".`);
  }

  const buckets = (response.aggregations?.series?.buckets ?? []) as Array<{
    key_as_string: string;
    doc_count: number;
    metric_value?: { value?: number };
  }>;

  const normalizedBuckets = buckets.map((bucket) => ({
    start: bucket.key_as_string,
    matched_documents: bucket.doc_count,
    metric_value: typeof bucket.metric_value?.value === "number" ? bucket.metric_value.value : 0
  }));

  return {
    dataset: dataset.id,
    index,
    date_field: dateFieldId,
    interval: args.interval,
    time_zone: timeZone,
    metric: {
      id: metric.id,
      field: metric.field,
      label: metric.label,
      unit: metric.unit
    },
    start: range.start,
    end: range.end,
    filters,
    buckets: normalizedBuckets,
    total_metric_value: totalMetricValue(metric.aggregation, normalizedBuckets)
  };
};

/** Combine bucket values the way the metric aggregates: max and min skip empty buckets. */
const totalMetricValue = (
  aggregation: MetricDefinition["aggregation"],
  buckets: Array<{ matched_documents: number; metric_value: number }>
): number => {
  if (aggregation === "max" || aggregation === "min") {
    const values = buckets.filter((bucket) => bucket.matched_documents > 0).map((bucket) => bucket.metric_value);
    if (values.length === 0) {
      return 0;
    }
    return aggregation === "max" ? Math.max(...values) : Math.min(...values);
  }

  return buckets.reduce((sum, bucket) => sum + bucket.metric_value, 0);
};
