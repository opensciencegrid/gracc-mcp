import * as z from "zod/v4";

import { availableDatasets, datasetIndices, resolveDataset } from "../schema/datasets.js";
import { datasetSchema, ToolContext } from "./shared.js";

export const listDimensionsInputShape = {
  dataset: datasetSchema,
  include_examples: z
    .boolean()
    .optional()
    .describe("Include example values when available. Defaults to true.")
};

export const listDimensionsOutputShape = {
  dataset: z.string(),
  available_datasets: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      description: z.string()
    })
  ),
  default_index: z.string(),
  allowed_indices: z.array(z.string()),
  default_date_field: z.string(),
  date_fields: z.array(
    z.object({
      id: z.string(),
      field: z.string(),
      label: z.string(),
      description: z.string()
    })
  ),
  dimensions: z.array(
    z.object({
      id: z.string(),
      field: z.string(),
      label: z.string(),
      description: z.string(),
      category: z.string(),
      value_type: z.string(),
      filterable: z.boolean(),
      groupable: z.boolean(),
      aliases: z.array(z.string()),
      example_values: z.array(z.string()).optional(),
      notes: z.array(z.string()).optional()
    })
  ),
  metrics: z.array(
    z.object({
      id: z.string(),
      field: z.string().optional(),
      label: z.string(),
      description: z.string(),
      aggregation: z.string(),
      unit: z.string(),
      aliases: z.array(z.string()),
      notes: z.array(z.string()).optional()
    })
  )
};

export const listDimensionsSchema = z.object(listDimensionsInputShape);

export const listDimensions = async (
  args: z.infer<typeof listDimensionsSchema>,
  context: ToolContext
) => {
  const includeExamples = args.include_examples ?? true;
  const dataset = resolveDataset(context.config, args.dataset);
  const { defaultIndex, allowedIndices } = datasetIndices(context.config, dataset);
  const { definition } = dataset;

  return {
    dataset: dataset.id,
    available_datasets: availableDatasets(context.config).map((available) => ({
      id: available.id,
      label: available.definition.label,
      description: available.definition.description
    })),
    default_index: defaultIndex,
    allowed_indices: allowedIndices,
    default_date_field: dataset.defaultDateField,
    date_fields: definition.dateFields,
    dimensions: definition.dimensions.map((dimension) => ({
      id: dimension.id,
      field: dimension.field,
      label: dimension.label,
      description: dimension.description,
      category: dimension.category,
      value_type: dimension.valueType,
      filterable: dimension.filterable,
      groupable: dimension.groupable,
      aliases: dimension.aliases,
      example_values: includeExamples ? dimension.exampleValues : undefined,
      notes: dimension.notes
    })),
    metrics: definition.metrics.map((metric) => ({
      id: metric.id,
      field: metric.field,
      label: metric.label,
      description: metric.description,
      aggregation: metric.aggregation,
      unit: metric.unit,
      aliases: metric.aliases,
      notes: metric.notes
    }))
  };
};
