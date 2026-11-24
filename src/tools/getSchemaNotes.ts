import * as z from "zod/v4";

import { datasetIndices, resolveDataset } from "../schema/datasets.js";
import { datasetSchema, ToolContext } from "./shared.js";

export const getSchemaNotesInputShape = {
  dataset: datasetSchema,
  include_sources: z
    .boolean()
    .optional()
    .describe("Include source URLs for the documented assumptions. Defaults to true.")
};

export const getSchemaNotesOutputShape = {
  dataset: z.string(),
  verified_on: z.string(),
  default_index: z.string(),
  notes: z.array(z.string()),
  caveats: z.array(z.string()),
  observed_mapping_excerpt: z.record(z.string(), z.string()),
  sources: z.array(
    z.object({
      label: z.string(),
      url: z.string(),
      detail: z.string()
    })
  )
};

export const getSchemaNotesSchema = z.object(getSchemaNotesInputShape);

export const getSchemaNotes = async (
  args: z.infer<typeof getSchemaNotesSchema>,
  context: ToolContext
) => {
  const dataset = resolveDataset(context.config, args.dataset);
  const { definition } = dataset;

  return {
    dataset: dataset.id,
    verified_on: definition.verifiedOn,
    default_index: datasetIndices(context.config, dataset).defaultIndex,
    notes: definition.notes,
    caveats: definition.caveats,
    observed_mapping_excerpt: definition.observedMapping,
    sources: args.include_sources === false ? [] : definition.sources
  };
};
