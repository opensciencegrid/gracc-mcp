import * as z from "zod/v4";

import { buildTopNQuery } from "../query/builders.js";
import { resolveDataset } from "../schema/datasets.js";
import {
  assertAllowedIndex,
  assertSupportedDateField,
  assertSupportedDimensionId,
  assertSupportedMetricIds,
  normalizeFilters,
  validateDateRange,
  validateTopN
} from "../validation/common.js";
import { datasetSchema, filtersSchema, ToolContext } from "./shared.js";

export const topNEntitiesInputShape = {
  dataset: datasetSchema,
  start: z.string().describe("Inclusive ISO-8601 start date or datetime."),
  end: z.string().describe("Exclusive ISO-8601 end date or datetime."),
  dimension: z
    .string()
    .describe(
      "Grouping dimension id or field name. jobs: vo_name, project_name, site_name, resource_type, common_name, and more. osdf: namespace, site, server_hostname, user_domain."
    ),
  metric: z
    .string()
    .optional()
    .describe("Ranking metric. Defaults to core_hours for jobs and bytes_read for osdf."),
  limit: z.number().int().optional().describe("Maximum bucket count. Defaults to 10."),
  filters: filtersSchema.optional(),
  date_field: z.enum(["end_time", "timestamp"]).optional(),
  index: z.string().optional()
};

export const topNEntitiesOutputShape = {
  dataset: z.string(),
  index: z.string(),
  date_field: z.string(),
  dimension: z.object({
    id: z.string(),
    field: z.string(),
    label: z.string()
  }),
  metric: z.object({
    id: z.string(),
    field: z.string().optional(),
    label: z.string(),
    unit: z.string()
  }),
  start: z.string(),
  end: z.string(),
  limit: z.number(),
  filters: z.array(
    z.object({
      id: z.string(),
      field: z.string(),
      values: z.array(z.string())
    })
  ),
  buckets: z.array(
    z.object({
      key: z.string(),
      matched_documents: z.number(),
      metric_value: z.number()
    })
  )
};

export const topNEntitiesSchema = z.object(topNEntitiesInputShape);

export const topNEntities = async (
  args: z.infer<typeof topNEntitiesSchema>,
  context: ToolContext
) => {
  const dataset = resolveDataset(context.config, args.dataset);
  const index = assertAllowedIndex(context.config, args.index, dataset);
  const dateFieldId = assertSupportedDateField(args.date_field, dataset);
  const range = validateDateRange(args.start, args.end, context.config);
  const filters = normalizeFilters(args.filters ?? {}, context.config, dataset);
  const dimensionId = assertSupportedDimensionId(args.dimension, dataset);
  const metricId = assertSupportedMetricIds([args.metric ?? dataset.defaultMetric], dataset)[0];
  const limit = validateTopN(args.limit, context.config);

  const response = await context.client.search(index, buildTopNQuery({
    dataset,
    start: range.start,
    end: range.end,
    filters,
    dimensionId,
    metricId,
    limit,
    metricIds: [metricId],
    dateFieldId
  }));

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
    dimension: {
      id: dimension.id,
      field: dimension.field,
      label: dimension.label
    },
    metric: {
      id: metric.id,
      field: metric.field,
      label: metric.label,
      unit: metric.unit
    },
    start: range.start,
    end: range.end,
    limit,
    filters,
    buckets: buckets.map((bucket) => ({
      key: String(bucket.key),
      matched_documents: bucket.doc_count,
      metric_value: typeof bucket.metric_value?.value === "number" ? bucket.metric_value.value : 0
    }))
  };
};
