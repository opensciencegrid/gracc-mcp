import * as z from "zod/v4";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { OpenSearchClient } from "../client/opensearch.js";
import type { TopologyStore } from "../topology/store.js";
import { ServerConfig } from "../types.js";
import { toErrorToolResult, toStructuredToolResult } from "../utils/result.js";
import { findValues, findValuesInputShape, findValuesOutputShape, findValuesSchema } from "../tools/findValues.js";
import { getSchemaNotes, getSchemaNotesInputShape, getSchemaNotesOutputShape, getSchemaNotesSchema } from "../tools/getSchemaNotes.js";
import { listDimensions, listDimensionsInputShape, listDimensionsOutputShape, listDimensionsSchema } from "../tools/listDimensions.js";
import { queryUsageSummary, queryUsageSummaryInputShape, queryUsageSummaryOutputShape, queryUsageSummarySchema } from "../tools/queryUsageSummary.js";
import { runSafeQuery, runSafeQueryInputShape, runSafeQueryOutputShape, runSafeQuerySchema } from "../tools/runSafeQuery.js";
import { searchInstitutions, searchInstitutionsInputShape, searchInstitutionsOutputShape, searchInstitutionsSchema } from "../tools/searchInstitutions.js";
import { searchProjects, searchProjectsInputShape, searchProjectsOutputShape, searchProjectsSchema } from "../tools/searchProjects.js";
import { searchVos, searchVosInputShape, searchVosOutputShape, searchVosSchema } from "../tools/searchVos.js";
import { ToolContext } from "../tools/shared.js";
import { timeSeriesUsage, timeSeriesUsageInputShape, timeSeriesUsageOutputShape, timeSeriesUsageSchema } from "../tools/timeSeriesUsage.js";
import { topNEntities, topNEntitiesInputShape, topNEntitiesOutputShape, topNEntitiesSchema } from "../tools/topNEntities.js";

const createToolContext = (
  config: ServerConfig,
  client?: OpenSearchClient,
  topology?: TopologyStore
): ToolContext => ({
  config,
  client: client ?? new OpenSearchClient(config),
  topology
});

const withErrorBoundary = <TArgs extends z.ZodTypeAny, TResult extends Record<string, unknown>>(
  schema: TArgs,
  handler: (args: z.infer<TArgs>, context: ToolContext) => Promise<TResult>,
  context: ToolContext
) => {
  return async (rawArgs: unknown) => {
    try {
      const args = schema.parse(rawArgs);
      const result = await handler(args, context);
      return toStructuredToolResult(result);
    } catch (error) {
      return toErrorToolResult(error instanceof Error ? error.message : "Unknown tool error.");
    }
  };
};

export const createGraccMcpServer = (
  config: ServerConfig,
  client?: OpenSearchClient,
  topology?: TopologyStore
) => {
  const context = createToolContext(config, client, topology);
  const server = new McpServer(
    {
      name: "gracc-mcp-server",
      version: "0.1.0"
    },
    {
      capabilities: {
        logging: {}
      }
    }
  );

  server.registerTool(
    "list_dimensions",
    {
      title: "List Supported Dimensions",
      description:
        "Return the supported filter fields, grouping fields, date fields, and metrics for a dataset, plus the datasets this server offers: jobs (GRACC job accounting, the default) and osdf (OSDF data transfers). Call this first to discover valid ids before using top_n_entities or query_usage_summary.",
      inputSchema: listDimensionsInputShape,
      outputSchema: listDimensionsOutputShape
    },
    withErrorBoundary(listDimensionsSchema, listDimensions, context)
  );

  server.registerTool(
    "query_usage_summary",
    {
      title: "Query Usage Summary",
      description:
        "Return aggregate usage metrics over a required time range with optional exact-match filters. Use dataset \"jobs\" (default) for job accounting, e.g. filters {\"vo_name\":\"ligo\"}, or \"osdf\" for OSDF data transfers, e.g. bytes_read for {\"namespace\":\"/ospool\"}.",
      inputSchema: queryUsageSummaryInputShape,
      outputSchema: queryUsageSummaryOutputShape
    },
    withErrorBoundary(queryUsageSummarySchema, queryUsageSummary, context)
  );

  server.registerTool(
    "top_n_entities",
    {
      title: "Top N Entities",
      description:
        "Return the top N values for a supported grouping dimension ranked by a selected metric. Examples: top project_name values by core_hours for April 2026 (jobs); top namespace values by bytes_read last month (dataset \"osdf\").",
      inputSchema: topNEntitiesInputShape,
      outputSchema: topNEntitiesOutputShape
    },
    withErrorBoundary(topNEntitiesSchema, topNEntities, context)
  );

  server.registerTool(
    "time_series_usage",
    {
      title: "Time Series Usage",
      description:
        "Return a date histogram over a required time range for a selected metric, from the jobs dataset (default) or the osdf dataset. Supported intervals are day, week, and month.",
      inputSchema: timeSeriesUsageInputShape,
      outputSchema: timeSeriesUsageOutputShape
    },
    withErrorBoundary(timeSeriesUsageSchema, timeSeriesUsage, context)
  );

  server.registerTool(
    "find_values",
    {
      title: "Find Values",
      description:
        "Find values of a dimension that contain some text (case-insensitive), with their usage, so partial names like \"Nebraska\" resolve to exact values such as site names. Use the exact values in other tools' filters.",
      inputSchema: findValuesInputShape,
      outputSchema: findValuesOutputShape
    },
    withErrorBoundary(findValuesSchema, findValues, context)
  );

  server.registerTool(
    "get_schema_notes",
    {
      title: "Get Schema Notes",
      description:
        "Return concise field guidance, source references, and known caveats for a dataset (jobs by default, or osdf), derived from public docs and observed public mappings.",
      inputSchema: getSchemaNotesInputShape,
      outputSchema: getSchemaNotesOutputShape
    },
    withErrorBoundary(getSchemaNotesSchema, getSchemaNotes, context)
  );

  if (config.enableSafeQuery) {
    server.registerTool(
      "run_safe_query",
      {
        title: "Run Safe Query",
        description:
          "Expert-only constrained raw _search access. Requires a bounded ISO 8601 date range on EndTime or @timestamp. Only allowlisted fields, term/terms/range/bool clauses, and terms/date_histogram/sum/value_count/min/max aggregations are accepted; the request is rebuilt from those parts, so scripts and any other keys are rejected.",
        inputSchema: runSafeQueryInputShape,
        outputSchema: runSafeQueryOutputShape
      },
      withErrorBoundary(runSafeQuerySchema, runSafeQuery, context)
    );
  }

  if (config.topology.enabled && topology) {
    server.registerTool(
      "search_projects",
      {
        title: "Search Projects",
        description:
          "Look up OSG Topology projects: field of science, organization, department, sponsor, and the institution with its IPEDS and Carnegie metadata as provided by OSG's institution database. Project metadata applies to jobs-dataset records with resource_type Payload; to annotate usage, pass the project_name values from top_n_entities as names (matched case-insensitively). Names that are not projects, such as cms or osg, are VO-level placeholders: use search_vos. null institution metadata means unknown, not no.",
        inputSchema: searchProjectsInputShape,
        outputSchema: searchProjectsOutputShape
      },
      withErrorBoundary(searchProjectsSchema, searchProjects, context)
    );

    server.registerTool(
      "search_institutions",
      {
        title: "Search Institutions",
        description:
          "Look up institutions from OSG's institution database with their IPEDS and Carnegie metadata passed through as provided, and the Topology projects at each. available_attributes lists the metadata keys you can filter on with institution_attributes. null metadata means unknown, and unknown never matches a filter.",
        inputSchema: searchInstitutionsInputShape,
        outputSchema: searchInstitutionsOutputShape
      },
      withErrorBoundary(searchInstitutionsSchema, searchInstitutions, context)
    );

    server.registerTool(
      "search_vos",
      {
        title: "Search VOs",
        description:
          "Look up OSG Topology virtual organizations (VOs): long name, community description, fields of science, parent VO and URL. Use for vo_name values and for project_name placeholders such as cms or osg. VOs have no structured institution; community is free text that often names one.",
        inputSchema: searchVosInputShape,
        outputSchema: searchVosOutputShape
      },
      withErrorBoundary(searchVosSchema, searchVos, context)
    );
  }

  return server;
};
