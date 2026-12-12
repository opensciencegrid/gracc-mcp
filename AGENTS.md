# AGENTS.md

## Project Purpose

This repository implements a production-minded, read-only MCP server for the public GRACC accounting query endpoint.

Primary goal:

- expose safe GRACC analytics tools to MCP-compatible AI clients

Non-goals:

- no writes
- no admin APIs
- no reindexing
- no replay
- no dashboard scraping

## Allowed Endpoints

- `https://gracc.opensciencegrid.org/q` (usage data)
- `https://topology.opensciencegrid.org` (`/miscproject/json`, `/vosummary/json`: project and VO metadata)
- `https://topology-institutions.osg-htc.org/api/institution_ids` (institution metadata)

Do not add private GRACC infrastructure or undocumented write endpoints without explicit user approval.

## Metadata Rules

- Never expose people: Topology project `PIName`, VO `ContactTypes`, `OASIS` managers and `Credentials` are dropped when the feeds are parsed (`src/topology/parse.ts`) and must never reach a tool result.
- Institution metadata (`ipeds_metadata`, `carnegie_metadata`) is passed through exactly as provided. Don't add code, filters, docs or tool text for individual institution attributes; keep it generic.
- Missing or `null` institution metadata means unknown and must never match an attribute filter.
- `find_values` must never search `common_name` or any other field that can identify a person.

## Read-Only Rule

Every code path must remain read-only.

Allowed:

- `_search`
- aggregation queries
- field discovery already embedded in the schema registry and docs

Not allowed:

- `_bulk`
- `_update`
- `_delete`
- `_reindex`
- `_scripts`
- cluster-admin APIs
- any endpoint that mutates data or configuration

## Supported Indices

Each dataset in `src/schema/datasets.ts` has its own allowlisted index:

- `jobs` (default): `gracc.osg.summary`
- `osdf`: `osdf-summary-*` (`GRACC_OSDF_INDEX`), the daily OSDF transfer summaries

Observed public backing indices were seen during development, but the code should continue using the documented alias unless a deliberate schema update is made.

Never query the raw OSDF records (`xrd-stash*`): they contain usernames, file paths and client addresses.

## Supported Fields

### `jobs`

Primary dimensions:

- `VOName`
- `ReportableVOName`
- `ProjectName`
- `ResourceType`
- `CommonName`
- `SiteName`
- `OIM_Site`
- `OIM_ResourceGroup`
- `SubmitHost`
- `ProbeName`
- `EndTime`
- `@timestamp`

Primary metrics:

- `Njobs`
- `CoreHours`
- `WallDuration`
- `CpuDuration`
- `CpuDuration_user`
- `CpuDuration_system`
- `Processors`
- `GPUHours`
- `GPUs`

### `osdf`

Dimensions: `dirname1` (exposed as `namespace`), `site`, `server_hostname`, `user_domain`, `@timestamp`.

Metrics: `read_sum`, `write_sum`, `readv_sum`, `doc_count`, `filesize_sum` (sum), `filesize_max` (max), `filesize_min` (min).

Do not expose `filesize_avg`: per-record averages cannot be combined across summary records. Use `filesize_sum` / `doc_count` instead (`filesize_count` equals `doc_count`).

Do not expose `dirname2`, `logical_dirname` or any other path below the top-level namespace: they often contain usernames.

## Coding Standards

- Keep the core server vendor-neutral.
- Prefer explicit validation over flexible query pass-through.
- Prefer flat, model-friendly JSON outputs.
- Require time ranges for analytical tools.
- Keep tool schemas simple and stable.
- Keep comments short and only where needed.
- Do not log secrets or large raw query bodies.
- When uncertain about a field, document the uncertainty instead of guessing.

## Test And Lint Commands

```bash
npm run lint
npm run test
GRACC_LIVE_TESTS=1 npm run test:live
```

## How To Safely Extend The Schema Registry

When adding a new dimension or metric:

1. Verify it exists in public docs, public mappings, or both.
2. Add it to `src/schema/registry.ts` (jobs) or `src/schema/osdf.ts` (osdf). A new dataset goes in `src/schema/datasets.ts`.
3. Add any caveat to `src/schema/notes.ts`.
4. Decide whether it is filterable, groupable, or metric-only.
5. Update validation allowlists if needed.
6. Add or update unit tests.
7. Update README and this file if the addition changes the supported public contract.

## Tool Design Rules

- `list_dimensions` should remain discovery-oriented and side-effect free.
- `query_usage_summary`, `top_n_entities`, and `time_series_usage` should never accept arbitrary query DSL.
- `run_safe_query` must remain strictly constrained and should be treated as an expert escape hatch, not the default interface.
- `run_safe_query` must keep building a fresh request body from validated parts (`buildSafeQueryBody`). Never forward the caller's JSON or pass unknown keys through; add new options only to an explicit per-clause allowlist with tests.
- Dates must be parsed with `parseIsoInstant` and sent upstream as normalized UTC ISO strings, never as the raw input.

## Transport Rules

- STDIO support is required.
- HTTP support is optional but should stay standards-oriented and stateless unless there is a strong reason otherwise.
- Client-specific config belongs in `examples/`, not in the core server code.
