import * as z from "zod/v4";

import { searchProjects as search } from "../topology/search.js";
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

export const searchProjectsInputShape = {
  names: z
    .array(z.string())
    .optional()
    .describe(
      "Exact project names, case-insensitive, such as the project_name values from a usage result. Names that are not Topology projects (often VO-level placeholders like cms or osg) come back in not_found."
    ),
  name_contains: z.string().optional(),
  field_of_science_contains: z.string().optional(),
  organization_contains: z.string().optional(),
  institution_id: z.string().optional().describe("An OSG institution ID URL."),
  state: z.string().optional().describe("The institution's US state code, such as NE."),
  institution_attributes: institutionAttributesSchema,
  include_description: z.boolean().optional().describe("Include project descriptions. Defaults to false."),
  limit: z
    .number()
    .int()
    .optional()
    .describe("Maximum projects to return. Defaults to the number of names given, otherwise 50.")
};

export const searchProjectsOutputShape = {
  data_as_of: z.string(),
  total_matches: z.number(),
  returned: z.number(),
  not_found: z.array(z.string()),
  projects: z.array(
    z.object({
      name: z.string(),
      field_of_science: z.string().optional(),
      field_of_science_id: z.string().optional(),
      organization: z.string().optional(),
      department: z.string().optional(),
      sponsor: z.string().optional(),
      description: z.string().optional(),
      institution: institutionOutputShape.nullable()
    })
  )
};

export const searchProjectsSchema = z.object(searchProjectsInputShape);

export const searchProjects = async (args: z.infer<typeof searchProjectsSchema>, context: ToolContext) => {
  const snapshot = topologySnapshot(context);
  assertNameCount(args.names, context.config.safety.maxTopN, "project names");
  const limit = validateTopN(defaultLimit(args.limit, args.names, context.config.safety.maxTopN), context.config);

  const result = search(
    snapshot,
    {
      names: args.names,
      nameContains: args.name_contains,
      fieldOfScienceContains: args.field_of_science_contains,
      organizationContains: args.organization_contains,
      institutionId: args.institution_id,
      state: args.state,
      institutionAttributes: args.institution_attributes
    },
    limit
  );

  return {
    data_as_of: snapshot.fetchedAt,
    total_matches: result.total,
    returned: result.projects.length,
    not_found: result.notFound,
    projects: result.projects.map((project) => {
      const institution = project.institutionId ? snapshot.institutionsById.get(project.institutionId) : undefined;
      return {
        name: project.name,
        field_of_science: project.fieldOfScience,
        field_of_science_id: project.fieldOfScienceId,
        organization: project.organization,
        department: project.department,
        sponsor: project.sponsor,
        ...(args.include_description ? { description: project.description } : {}),
        institution: institution ? toInstitutionOutput(institution) : null
      };
    })
  };
};
