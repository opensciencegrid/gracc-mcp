# Topology metadata lookups for the GRACC MCP server: design

Status: draft for approval, 2026-11-24.

## Intent and why

OSG staff use the GRACC MCP server, through an AI client, to write the broader-impacts sections of reports to funding agencies. Usage numbers alone don't say whom the computing served. Staff need to connect usage to the field of science, the institution, and the kind of institution (HBCU, public or private, size, Carnegie class, state).

A representative question: "What ran at the site Nebraska, what type of science was executed there, and which institutions did it come from?"

The server already answers "what ran where" from GRACC. This change adds the metadata that answers "what science" and "which kind of institution," from OSG Topology and OSG's institution database, as lookup tools. The AI client joins the metadata to usage itself.

## Approaches considered

- **A. Lookup tools only (chosen).** New tools return project, VO and institution metadata, plus a partial-match search over GRACC values such as site names. The AI client joins metadata to usage using the existing usage tools. This is the smallest change and leaves the existing tools alone. The trade-off is that the AI does the joining and summing. To make complete totals possible in a few calls, the per-call caps rise from 25 to 500 (see Raised caps).
- **B. Metadata as dimensions in the existing usage tools.** Fields like `field_of_science` and institution attributes would become filters and groupings in `query_usage_summary`, `top_n_entities` and `time_series_usage`, with the server expanding them to project lists and rolling up results. Not chosen: it puts join logic into three tools that work well today.
- **C. A dedicated report tool plus lookups.** One new tool would total usage by metadata, with counts and an unattributed remainder. Not chosen in favor of A.

## Decisions made in discussion

- Approach A.
- Institution metadata comes only from OSG's institution database. No outside lists for minority-serving categories or EPSCoR jurisdictions. The AI client looks up any other institution status on its own, outside the server.
- The server is agnostic to institution attributes. It passes `ipeds_metadata` and `carnegie_metadata` through exactly as the institution database provides them, whatever keys they contain. It doesn't curate, rename, add or remove individual attributes, and the docs describe them generically rather than naming specific ones.
- Partial matching on site names is required: "Nebraska" must find the real site values.
- Leave out people: no PI names, VO contacts, OASIS managers or credentials.

## Data sources (checked 2026-11-24)

| Source | URL | Size | Contents |
| --- | --- | --- | --- |
| Projects | `https://topology.opensciencegrid.org/miscproject/json` | 1.08 MB | 1,656 projects keyed by name: `Name`, `Description`, `FieldOfScience` (141 distinct), `FieldOfScienceID` (CIP code), `Organization` (423 distinct), `Department`, `InstitutionID` (all 1,656; 368 distinct), `Sponsor` (e.g. campus grid "OSG Connect"), `PIName` (must not be exposed) |
| VOs | `https://topology.opensciencegrid.org/vosummary/json` | 208 KB | 122 VOs keyed by name (112 active): `LongName`, `Community` (free text, often the institution, e.g. ACCRE is "Vanderbilt University"), `AppDescription`, `FieldsOfScience.PrimaryFields.Field[]`, `ParentVO`, `PrimaryURL`, `Active`. Also `ContactTypes`, `OASIS` and `Credentials`, which must not be exposed. No structured institution field. |
| Institutions | `https://topology-institutions.osg-htc.org/api/institution_ids` | 245 KB | 509 institutions: `id` (the `InstitutionID` URL), `name`, `ror_id`, `state` (416), `latitude`, `longitude`. For 329 US institutions, `ipeds_metadata` (US federal IPEDS attributes, e.g. `control`, `institution_size`, `website_address`) and `carnegie_metadata` (e.g. `classification2025`), which the server passes through as provided; the rest have `null`. |

Join facts measured against GRACC on 2026-11-24:

- 367 of the 368 project `InstitutionID`s resolve in the institutions API.
- Among institutions that have projects: 7 HBCUs, 183 public and 103 private not-for-profit, and 161 Carnegie 2025 R1. 350 of the 368 have a US state.
- `ProjectName` in GRACC is meaningful on `ResourceType: Payload` records. In October 2026 Payload records, it matched a Topology project for 40.3% of core hours exactly and 52.4% ignoring case. Most of the rest is `cms` (62.6M core hours) and `osg` (3.0M): VO names used as placeholders, not projects.
- `VOName` in Payload records matched a Topology VO for 100% of core hours, ignoring case.
- "Nebraska" is not a site value. The real values are `OIM_Site` `Nebraska-CMS` and `Nebraska-Omaha`, and `OIM_ResourceGroup` `Nebraska`.
- 382 distinct projects had Payload usage in the 12 months to 2026-11-24, and 169 in October 2026.

## Goals

1. **Project lookups.** Search Topology projects by name (exact list or substring), field of science, organization, institution, and institution attributes. Return each project's metadata with its institution's attributes inline.
2. **Institution lookups.** Search institutions by name, state, and any IPEDS or Carnegie attribute the database provides. Return the attributes and the projects at each institution.
3. **VO lookups.** Search VOs by name (exact list or substring), field of science, and community text. Return VO metadata.
4. **Partial matching on GRACC values,** sites above all. Given a dataset, a dimension, a substring and a date range, return the matching values with their usage, so "Nebraska" resolves to `Nebraska-CMS` and `Nebraska-Omaha`.
5. **Guidance that makes the AI's joins correct** (see Client guidance).

## Non-goals

- Server-side totals of usage by metadata (approaches B and C).
- Institution categories beyond what OSG's institution database provides, and EPSCoR jurisdictions.
- Topology site, facility or resource-group metadata. Partial matching works on GRACC's own values.
- New GRACC indices.

## Anti-goals (failure even if it technically works)

- Exposing personal information: PI names, contact names or emails, OASIS managers, credentials.
- The existing usage tools failing or slowing down when Topology is unreachable.
- Fetching Topology on every request.
- Reporting an institution attribute as "no" when the truth is "unknown." Institutions without IPEDS or Carnegie data (non-US institutions, labs) must come back with those as `null`, and an attribute filter must never treat missing data as a match for `false`.

## Tool design

All three lookup tools work from an in-memory snapshot of the feeds (see Data loading), so they make no upstream calls. Matching is case-insensitive. Substring filters are ANDed. Each result includes `data_as_of`, the time the snapshot was fetched. Each tool takes a `limit`, and returns `total_matches` so the client knows when it got less than everything.

### `search_projects`

- **Inputs:**
  - `names` (exact, case-insensitive list, for annotating a usage result in one call)
  - `name_contains`, `field_of_science_contains`, `organization_contains`
  - `institution_id`, `state`
  - `institution_attributes`: an object mapping any key of the institution's `ipeds_metadata` or `carnegie_metadata` to a value (booleans and numbers must be equal; strings match as a case-insensitive substring). An institution without that key never matches.
  - `include_description` (default false, since descriptions are long)
  - `limit` (up to 500, matching the raised caps below; `names` also accepts up to 500)
- **Output:** for each project, `name` (the Topology spelling), `field_of_science`, `field_of_science_id`, `organization`, `department`, `sponsor` (campus grid name, if any), optional `description`, and `institution`.
  - `institution` holds `id`, `name`, `ror_id`, `state`, `ipeds_metadata` and `carnegie_metadata` exactly as the database provides them, or is `null` if the ID doesn't resolve.
  - Names in `names` that match nothing are listed back as `not_found`, so the client can treat them as VO-level placeholders.

### `search_institutions`

- **Inputs:** `ids`, `name_contains`, `state`, `institution_attributes` (as in `search_projects`), `with_projects_only` (default true), `limit`.
- **Output:** each institution as above, plus `project_count` and `project_names` (capped, with a flag when truncated). The result also lists `available_attributes`: the `ipeds_metadata` and `carnegie_metadata` keys present in the current snapshot, with example values, so the client can discover what it can filter on.

### `search_vos`

- **Inputs:** `names` (exact, case-insensitive), `name_contains`, `field_of_science_contains`, `community_contains`, `active_only` (default true), `limit`.
- **Output:** `name`, `long_name`, `community`, `app_description`, `fields_of_science`, `parent_vo`, `primary_url`, `active`. Never `ContactTypes`, `OASIS` or `Credentials`.

### `find_values`

- **Inputs:**
  - `dataset` (`jobs` or `osdf`, as in the other tools)
  - `dimension`: an explicit allowlist, not every groupable dimension. For `jobs`: `site_name`, `oim_site`, `resource_group`, `project_name`, `vo_name`, `reportable_vo_name`, `probe_name`, `submit_host`. For `osdf`: `namespace`, `site`, `server_hostname`, `user_domain`. `common_name` is excluded because substring search would let anyone look up certificate names containing a person's name and then that person's usage, which conflicts with leaving out people. (Raised in review; approved.)
  - `contains` (1–64 characters, letters, digits, space and `._-/` only)
  - `start`, `end` (strict ISO dates under the normal range cap)
  - optional `filters` (same format and limits as the other tools)
  - optional `metric` (default: the dataset's default metric)
  - `limit` (at most `GRACC_MAX_TOP_N`)
- **Output:** the matching values, each with `metric_value` and `matched_documents`, ordered by metric descending, plus the dimension's field name.
- **Implementation:** the server builds a `terms` aggregation with an `include` pattern from the escaped input, using a character class per letter (`[Nn][Ee]...`) for case-insensitivity. Clients still can't send `include` to `run_safe_query`. Results go through the existing upstream client, so caching, concurrency caps and byte caps apply.

## Data loading

- At startup the server fetches the three feeds in the background, without blocking startup, then refreshes every `GRACC_TOPOLOGY_REFRESH_SECONDS`.
- It parses the project and VO feeds into a snapshot of only the fields listed under Tool design, so personal fields are dropped at load and never held in memory. Institution records contain no personal data and are kept whole.
- A failed fetch keeps the last good snapshot. If no snapshot has ever loaded, the lookup tools return a clear "Topology metadata is not loaded yet" error, and the usage tools and `find_values` are unaffected.
- Each fetch has its own timeout and byte cap (`GRACC_TOPOLOGY_MAX_BYTES`). The projects feed alone is 1.08 MB, above the 1 MB GRACC response cap, so it can't reuse that one.
- Each replica refreshes on its own. At three small fetches per interval, that's negligible load on Topology.
- STDIO mode uses the same loader.
- **New config:**
  - `GRACC_ENABLE_TOPOLOGY` (default `true`; when `false`, the three lookup tools aren't registered)
  - `GRACC_TOPOLOGY_URL` (default `https://topology.opensciencegrid.org`)
  - `GRACC_INSTITUTIONS_URL` (default `https://topology-institutions.osg-htc.org/api/institution_ids`)
  - `GRACC_TOPOLOGY_REFRESH_SECONDS`
  - `GRACC_TOPOLOGY_MAX_BYTES`

## Client guidance

This goes into tool descriptions, `get_schema_notes` for `jobs`, the README and `examples/prompts.md`:

- Project metadata applies to `ResourceType: Payload` records. Filter `resource_type=Payload` when attributing usage to projects.
- GRACC project names can differ in case from Topology's. Match case-insensitively; `search_projects` with `names` does this.
- `cms`, `osg` and similar `ProjectName` values are VO-level placeholders. Use `search_vos` for them.
- `null` institution metadata means unknown (no IPEDS or Carnegie data), not "no." `search_institutions` lists the attribute keys available for filtering.
- VOs have no structured institution; `community` is free text that often names one.
- A worked example of the Nebraska question:
  1. `find_values` with `oim_site` containing "Nebraska"
  2. `top_n_entities` by `project_name` with those sites and `resource_type=Payload`
  3. `search_projects` with those `names`
  4. `search_vos` for the placeholders

## Constraints

- **Read-only.** `AGENTS.md`'s allowed endpoints grow to include the two Topology hosts, as approved in discussion.
- **Public and unauthenticated.** Existing rate limits apply. The lookup tools are in-memory and cheap.
- **Existing tool schemas unchanged.** Calls that worked before return the same results. Only the caps rise (see Raised caps).
- **Tests first,** as in the rest of the project, using trimmed fixtures built from the real feeds with personal fields removed.
- **Deployment.** The Tiger gracc-dev and gracc-prod NetworkPolicy already allows all egress, so no network change is needed.

## Raised caps (approved)

382 projects had Payload usage in the last 12 months (169 in October 2026), but the usage tools return at most 25 values per call and filters take at most 25 values. At 25, complete totals such as "core hours by field of science this year" would take about 16 batched calls, with the AI combining them. So:

- `GRACC_MAX_TOP_N` default rises from 25 to 500. That's the `limit` cap for `top_n_entities` and `find_values`, and the `terms.size` cap in `run_safe_query`. `run_safe_query` keeps its 10,000-bucket estimate cap, so nested aggregations stay bounded.
- The filter-value cap, currently hardcoded at 25 in `src/config/env.ts` and shared by the usage tools and `run_safe_query`'s `terms` clause, becomes configurable as `GRACC_MAX_FILTER_VALUES`, with default 500.
- `search_projects` accepts up to 500 `names` and a `limit` up to 500.
- Load on GRACC stays small: one `terms` aggregation of up to 500 buckets over the summary index, about 50 KB per response, and still subject to the existing response cache, concurrency cap and byte cap.
- The README and prompts may promise complete breakdowns: one `top_n_entities` call by `project_name` (limit 500) plus one `search_projects` call with those names. The AI still groups and adds the rows itself.

## Left to the builder

Module layout, exact output field names beyond those listed, default limits, refresh jitter, how fixtures are trimmed, and parser details for each feed.
