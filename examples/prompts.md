# Sample Prompts

Use these after registering the server in an MCP-compatible client.

## Discovery

- `Use list_dimensions and tell me which fields I can safely filter and group by in GRACC.`
- `Use get_schema_notes and summarize the main field caveats in plain English.`

## Summaries

- `Using query_usage_summary, show total core hours and job count for vo_name=ligo from 2026-04-01 to 2026-04-08.`
- `Using query_usage_summary, summarize cpu_duration_seconds and wall_duration_seconds for project_name=OSG-Staff for the last full month.`

## Top N

- `Using top_n_entities, rank the top 10 project_name values by core_hours from 2026-04-01 to 2026-04-30.`
- `Using top_n_entities, show the top 5 site_name values by job_count for vo_name=osg during 2026-04-01 through 2026-04-08.`

## Time Series

- `Using time_series_usage, return a daily core_hours series for vo_name=cms from 2026-04-01 to 2026-04-15.`
- `Using time_series_usage, return a weekly job_count series for resource_type=Payload in March 2026.`

## OSDF Data Transfers

These use the `osdf` dataset.

- `Use list_dimensions with dataset osdf and tell me what I can group OSDF transfers by.`
- `Using top_n_entities with dataset osdf, rank the top 10 namespace values by bytes_read for October 2026.`
- `Using query_usage_summary with dataset osdf, show bytes_read, bytes_written and transfer_count for namespace=/igwn in the first week of November 2026.`
- `Using time_series_usage with dataset osdf, return a daily bytes_read series for site=NEBRASKA_NRP_OSDF_CACHE from 2026-11-01 to 2026-11-15.`
- `Using top_n_entities with dataset osdf, show which user_domain values read the most data from the /ospool namespace last month.`

## Projects, VOs And Institutions

These combine the usage tools with the metadata lookups.

- `Use find_values to find OIM sites containing "Nebraska" in October 2026, then use top_n_entities by project_name with those sites and resource_type=Payload (limit 500), then search_projects with those names. Summarize the core hours by field of science and list the institutions.`
- `Use search_institutions to list which metadata attributes are available, then find the institutions with Topology projects in Nebraska.`
- `Using search_projects, list the projects whose field of science contains "bio" and their institutions.`
- `Use search_vos to describe the cms and osg VOs, which appear as project names in usage data.`

## Expert Query

- `Use run_safe_query to execute a constrained aggregation-only query for sum(Njobs) and sum(CoreHours) over EndTime in the first week of April 2026.`
