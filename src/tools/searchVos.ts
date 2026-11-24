import * as z from "zod/v4";

import { searchVos as search } from "../topology/search.js";
import { validateTopN } from "../validation/common.js";
import { ToolContext } from "./shared.js";
import { assertNameCount, defaultLimit, topologySnapshot } from "./topologyShared.js";

export const searchVosInputShape = {
  names: z
    .array(z.string())
    .optional()
    .describe("Exact VO names, case-insensitive, such as vo_name values or project_name placeholders like cms or osg."),
  name_contains: z.string().optional(),
  field_of_science_contains: z.string().optional().describe("Matches primary or secondary fields of science."),
  community_contains: z.string().optional().describe("Matches the free-text community description."),
  active_only: z.boolean().optional().describe("Only active VOs. Defaults to true."),
  limit: z
    .number()
    .int()
    .optional()
    .describe("Maximum VOs to return. Defaults to the number of names given, otherwise 50.")
};

export const searchVosOutputShape = {
  data_as_of: z.string(),
  total_matches: z.number(),
  returned: z.number(),
  not_found: z.array(z.string()),
  vos: z.array(
    z.object({
      name: z.string(),
      long_name: z.string().optional(),
      community: z.string().optional(),
      app_description: z.string().optional(),
      fields_of_science: z.object({ primary: z.array(z.string()), secondary: z.array(z.string()) }),
      parent_vo: z.string().optional(),
      primary_url: z.string().optional(),
      active: z.boolean()
    })
  )
};

export const searchVosSchema = z.object(searchVosInputShape);

export const searchVos = async (args: z.infer<typeof searchVosSchema>, context: ToolContext) => {
  const snapshot = topologySnapshot(context);
  assertNameCount(args.names, context.config.safety.maxTopN, "VO names");
  const limit = validateTopN(defaultLimit(args.limit, args.names, context.config.safety.maxTopN), context.config);

  const result = search(
    snapshot,
    {
      names: args.names,
      nameContains: args.name_contains,
      fieldOfScienceContains: args.field_of_science_contains,
      communityContains: args.community_contains,
      activeOnly: args.active_only ?? true
    },
    limit
  );

  return {
    data_as_of: snapshot.fetchedAt,
    total_matches: result.total,
    returned: result.vos.length,
    not_found: result.notFound,
    vos: result.vos.map((vo) => ({
      name: vo.name,
      long_name: vo.longName,
      community: vo.community,
      app_description: vo.appDescription,
      fields_of_science: { primary: vo.primaryFieldsOfScience, secondary: vo.secondaryFieldsOfScience },
      parent_vo: vo.parentVo,
      primary_url: vo.primaryUrl,
      active: vo.active
    }))
  };
};
