import * as z from "zod/v4";

import { availableAttributes, searchInstitutions as search } from "../topology/search.js";
import { validateTopN } from "../validation/common.js";
import { ToolContext } from "./shared.js";
import {
  assertNameCount,
  defaultLimit,
  institutionAttributesSchema,
  institutionOutputShape,
  toInstitutionOutput,
  topologySnapshot
} from "./topologyShared.js";

const MAX_PROJECT_NAMES = 50;

export const searchInstitutionsInputShape = {
  ids: z
    .array(z.string())
    .optional()
    .describe("OSG institution ID URLs. Every known id is returned; unknown ids come back in not_found."),
  name_contains: z.string().optional(),
  state: z.string().optional().describe("US state code, such as NE."),
  institution_attributes: institutionAttributesSchema,
  with_projects_only: z
    .boolean()
    .optional()
    .describe("Only institutions with at least one Topology project. Defaults to true, or false when ids are given."),
  limit: z
    .number()
    .int()
    .optional()
    .describe("Maximum institutions to return. Defaults to the number of ids given, otherwise 50.")
};

export const searchInstitutionsOutputShape = {
  data_as_of: z.string(),
  total_matches: z.number(),
  returned: z.number(),
  not_found: z.array(z.string()),
  available_attributes: z.array(
    z.object({
      key: z.string(),
      source: z.string(),
      examples: z.array(z.union([z.string(), z.number(), z.boolean()]))
    })
  ),
  institutions: z.array(
    institutionOutputShape.extend({
      project_count: z.number(),
      project_names: z.array(z.string()),
      project_names_truncated: z.boolean()
    })
  )
};

export const searchInstitutionsSchema = z.object(searchInstitutionsInputShape);

export const searchInstitutions = async (
  args: z.infer<typeof searchInstitutionsSchema>,
  context: ToolContext
) => {
  const snapshot = topologySnapshot(context);
  const max = context.config.safety.maxTopN;
  assertNameCount(args.ids, max, "institution ids", "ids");
  const limit = validateTopN(defaultLimit(args.limit, args.ids, max), context.config);

  const result = search(
    snapshot,
    {
      ids: args.ids,
      nameContains: args.name_contains,
      state: args.state,
      institutionAttributes: args.institution_attributes,
      withProjectsOnly: args.with_projects_only ?? args.ids === undefined
    },
    limit
  );

  return {
    data_as_of: snapshot.fetchedAt,
    total_matches: result.total,
    returned: result.institutions.length,
    not_found: (args.ids ?? []).filter((id) => !snapshot.institutionsById.has(id)),
    available_attributes: availableAttributes(snapshot),
    institutions: result.institutions.map((institution) => {
      const projects = snapshot.projectsByInstitutionId.get(institution.id) ?? [];
      const names = projects.map((project) => project.name).sort();
      return {
        ...toInstitutionOutput(institution),
        project_count: projects.length,
        project_names: names.slice(0, MAX_PROJECT_NAMES),
        project_names_truncated: names.length > MAX_PROJECT_NAMES
      };
    })
  };
};
