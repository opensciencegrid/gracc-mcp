import * as z from "zod/v4";

import { buildTopNQuery, containsPattern } from "../query/builders.js";
import { resolveDataset } from "../schema/datasets.js";
import {
  assertAllowedIndex,
  assertContainsText,
  assertFindValuesDimension,
  assertSupportedDateField,
  assertSupportedMetricIds,
  normalizeFilters,
  validateDateRange,
  validateTopN
} from "../validation/common.js";
import { datasetSchema, filtersSchema, ToolContext } from "./shared.js";

export const findValuesInputShape = {
  dataset: datasetSchema,
  dimension: z
    .string()
    .describe(
      "Dimension to search. jobs: site_name, oim_site, resource_group, project_name, vo_name, reportable_vo_name, probe_name, submit_host. osdf: namespace, site, server_hostname, user_domain."
    ),
  contains: z
    .string()
    .describe("Text the values must contain, case-insensitive. 1-64 characters: letters, digits, space, and . _ - /"),
  start: z.string().describe("Inclusive ISO-8601 start date or datetime."),
  end: z.string().describe("Exclusive ISO-8601 end date or datetime."),
  metric: z
    .string()
    .optional()
    .describe("Metric reported for each value. Defaults to core_hours for jobs and bytes_read for osdf."),
  limit: z.number().int().optional().describe("Maximum values to return. Defaults to 10."),
  filters: filtersSchema.optional(),
  date_field: z.enum(["end_time", "timestamp"]).optional(),
  index: z.string().optional()
};

export const findValuesOutputShape = {
  dataset: z.string(),
  index: z.string(),
  date_field: z.string(),
  dimension: z.object({ id: z.string(), field: z.string(), label: z.string() }),
  contains: z.string(),
  metric: z.object({
    id: z.string(),
    field: z.string().optional(),
    label: z.string(),
    unit: z.string()
  }),
  start: z.string(),
  end: z.string(),
  limit: z.number(),
  filters: z.array(z.object({ id: z.string(), field: z.string(), values: z.array(z.string()) })),
  values: z.array(
    z.object({
      value: z.string(),
      matched_documents: z.number(),
      metric_value: z.number()
    })
  )
};

export const findValuesSchema = z.object(findValuesInputShape);

export const findValues = async (args: z.infer<typeof findValuesSchema>, context: ToolContext) => {
  const dataset = resolveDataset(context.config, args.dataset);
  const dimensionId = assertFindValuesDimension(args.dimension, dataset);
  const contains = assertContainsText(args.contains);
  const index = assertAllowedIndex(context.config, args.index, dataset);
  const dateFieldId = assertSupportedDateField(args.date_field, dataset);
  const range = validateDateRange(args.start, args.end, context.config);
  const filters = normalizeFilters(args.filters ?? {}, context.config, dataset);
  const metricId = assertSupportedMetricIds([args.metric ?? dataset.defaultMetric], dataset)[0];
  const limit = validateTopN(args.limit, context.config);

  const response = await context.client.search(
    index,
    buildTopNQuery({
      dataset,
      start: range.start,
      end: range.end,
      filters,
      dimensionId,
      metricId,
      limit,
      metricIds: [metricId],
      dateFieldId,
      include: containsPattern(contains)
    })
  );

  const dimension = dataset.resolveDimension(dimensionId);
  const metric = dataset.resolveMetric(metricId);
  if (!dimension || !metric) {
    throw new Error("Failed to resolve dimension or metric metadata.");
  }

  const buckets = (response.aggregations?.top_values?.buckets ?? []) as Array<{
    key: string;
    doc_count: number;
    metric_value?: { value?: number };
  }>;

  return {
    dataset: dataset.id,
    index,
    date_field: dateFieldId,
    dimension: { id: dimension.id, field: dimension.field, label: dimension.label },
    contains,
    metric: { id: metric.id, field: metric.field, label: metric.label, unit: metric.unit },
    start: range.start,
    end: range.end,
    limit,
    filters,
    values: buckets.map((bucket) => ({
      value: String(bucket.key),
      matched_documents: bucket.doc_count,
      metric_value: typeof bucket.metric_value?.value === "number" ? bucket.metric_value.value : 0
    }))
  };
};
