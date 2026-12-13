import * as z from "zod/v4";

import { resolveDataset } from "../schema/datasets.js";
import { assertAllowedIndex } from "../validation/common.js";
import { buildSafeQueryBody } from "../validation/safeQuery.js";
import { datasetSchema, ToolContext } from "./shared.js";

export const runSafeQueryInputShape = {
  dataset: datasetSchema,
  index: z.string().optional().describe("Optional allowlisted index. Defaults to the dataset's index."),
  body: z
    .record(z.string(), z.unknown())
    .describe(
      "Constrained OpenSearch _search body. query is required and must include a bounded ISO 8601 range on the dataset's date field (jobs: EndTime or @timestamp; osdf: @timestamp), at the top level or in bool.filter. Supports term/terms/range/bool(filter, must_not) clauses and terms/date_histogram/sum/value_count/min/max aggregations on the dataset's allowlisted fields. size defaults to 0."
    )
};

export const runSafeQueryOutputShape = {
  dataset: z.string(),
  index: z.string(),
  took: z.number(),
  timed_out: z.boolean(),
  hits_total: z.number().optional(),
  hits_relation: z.string().optional(),
  hits: z.array(
    z.object({
      _id: z.string().optional(),
      _index: z.string().optional(),
      _source: z.record(z.string(), z.unknown()).optional()
    })
  ),
  aggregations: z.record(z.string(), z.unknown()).optional()
};

export const runSafeQuerySchema = z.object(runSafeQueryInputShape);

export const runSafeQuery = async (
  args: z.infer<typeof runSafeQuerySchema>,
  context: ToolContext
) => {
  const dataset = resolveDataset(context.config, args.dataset);
  const index = assertAllowedIndex(context.config, args.index, dataset);
  const body = buildSafeQueryBody(args.body, context.config, dataset);

  const response = await context.client.search(index, body);
  const payload = {
    dataset: dataset.id,
    index,
    took: response.took,
    timed_out: response.timed_out,
    hits_total: response.hits.total?.value,
    hits_relation: response.hits.total?.relation,
    hits: response.hits.hits.map((hit) => ({
      _id: hit._id,
      _index: hit._index,
      _source: hit._source as Record<string, unknown> | undefined
    })),
    aggregations: response.aggregations
  };

  const byteLength = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (byteLength > context.config.safety.maxResultBytes) {
    throw new Error(
      `run_safe_query response was ${byteLength} bytes, exceeding the maximum of ${context.config.safety.maxResultBytes}. Reduce size or requested fields.`
    );
  }

  return payload;
};
