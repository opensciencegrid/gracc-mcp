# Topology Metadata Lookups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add lookup tools for OSG Topology project, VO and institution metadata, partial matching on GRACC values (`find_values`), and per-call caps of 500, so an AI client can join metadata to usage itself.

**Architecture:** A `TopologyStore` fetches three JSON feeds at startup and on a timer into an in-memory snapshot, keeping the last good one. Pure search functions over the snapshot back three new tools (`search_projects`, `search_institutions`, `search_vos`). `find_values` reuses the top-N query builder with a server-built, case-insensitive `include` pattern. The existing usage tools keep their schemas; only their caps change.

**Tech Stack:** TypeScript (Node 20, ES modules), `@modelcontextprotocol/sdk` 1.32.2, zod 4 (imported as `zod/v4`), vitest, supertest.

**Spec:** `docs/superpowers/specs/2026-11-24-topology-metadata-lookups-design.md`

## Global Constraints

- Read-only. New upstream hosts: `https://topology.opensciencegrid.org` (`/miscproject/json`, `/vosummary/json`) and `https://topology-institutions.osg-htc.org/api/institution_ids`. Nothing else.
- Never expose people: drop `PIName` from projects and `ContactTypes`, `OASIS`, `Credentials` and `MembershipServicesURL` from VOs at parse time.
- Institution metadata is passed through exactly as provided (`ipeds_metadata`, `carnegie_metadata`), with no per-attribute code, renaming or filtering. Docs and tool descriptions describe institution attributes generically and never name individual attribute keys.
- Unknown is never "no": missing or `null` metadata never matches an attribute filter, whatever its value.
- Caps: `GRACC_MAX_TOP_N` default 500; new `GRACC_MAX_FILTER_VALUES` default 500; `search_projects` `names` up to 500 and `limit` up to 500 (both capped by `GRACC_MAX_TOP_N`).
- `find_values.contains`: 1–64 characters matching `^[A-Za-z0-9 ._\-/]+$`. Dimension allowlist, jobs: `site_name`, `oim_site`, `resource_group`, `project_name`, `vo_name`, `reportable_vo_name`, `probe_name`, `submit_host`. Osdf: `namespace`, `site`, `server_hostname`, `user_domain`. `common_name` is never allowed.
- New config: `GRACC_ENABLE_TOPOLOGY` (default `true`), `GRACC_TOPOLOGY_URL` (default `https://topology.opensciencegrid.org`), `GRACC_INSTITUTIONS_URL` (default `https://topology-institutions.osg-htc.org/api/institution_ids`), `GRACC_TOPOLOGY_REFRESH_SECONDS` (default `3600`), `GRACC_TOPOLOGY_MAX_BYTES` (default `10485760`). Topology fetches use `GRACC_TIMEOUT_MS`.
- Existing tool input and output schemas are unchanged. Every existing test keeps passing, except the two cap tests that Task 1 updates.
- Tests first for every behavior. Run `npm run lint` and `npm run test` at the end of each task. Commit only when the user asks.

## Review Focus

1. **Topology unreachable at startup:** lookup tools return "Topology metadata is not loaded yet", and usage tools and `find_values` work normally. Test in Task 4.
2. **A refresh fails after a good load:** the previous snapshot and its `data_as_of` stay in place. Test in Task 4.
3. **GRACC project names differ in case from Topology, or are VO placeholders** (`cms`): `names` matches case-insensitively, and unmatched names come back in `not_found`. Test in Task 5.
4. **An attribute filter against an institution with `null` metadata** (`{ some_flag: false }`): it doesn't match. Test in Task 5.
5. **Regex metacharacters in `contains`** (`Nebraska-CMS`, `a.b`): they're escaped and matched literally, and disallowed characters (`(`, `*`) are rejected before any query. Test in Task 2.

---

### Task 1: Raise the per-call caps to 500

**Files:**
- Modify: `src/types.ts` (no shape change; `SafetyLimits.maxFilterValues` already exists)
- Modify: `src/config/env.ts:105-106`
- Modify: `k8s/base/configmap.yaml`, `.env.example`
- Test: `tests/unit/config-env.test.ts`, `tests/unit/safe-query.test.ts`, `tests/unit/validation.test.ts`

**Interfaces:**
- Produces: `config.safety.maxTopN` (default 500, from `GRACC_MAX_TOP_N`) and `config.safety.maxFilterValues` (default 500, from `GRACC_MAX_FILTER_VALUES`).

- [ ] **Step 1: Write the failing tests**

  - In `config-env.test.ts`, add `GRACC_MAX_TOP_N` and `GRACC_MAX_FILTER_VALUES` to `TRACKED_KEYS`.
    - In "uses conservative public-deployment defaults", add `expect(config.safety.maxTopN).toBe(500); expect(config.safety.maxFilterValues).toBe(500);`
    - Add a test "parses GRACC_MAX_FILTER_VALUES" that sets it to `"40"` and expects `config.safety.maxFilterValues` to be `40`.
  - In `validation.test.ts`, add:
    - "accepts a top n limit of 500": `expect(validateTopN(500, config)).toBe(500)`
    - "accepts 500 filter values and rejects 501": `normalizeFilters({ project_name: names(500) }, config)` has length 1, and `names(501)` throws `/maximum of 500 values/`
  - In `safe-query.test.ts`, change "rejects terms filters with too many values" to use 501 values and expect `/at most 500/`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/config-env.test.ts tests/unit/validation.test.ts tests/unit/safe-query.test.ts`
  Expected: FAIL on the new assertions (expects 500, gets 25).

- [ ] **Step 3: Implement.** In `src/config/env.ts`, set `maxTopN: asInt(process.env.GRACC_MAX_TOP_N, 500)` and `maxFilterValues: asInt(process.env.GRACC_MAX_FILTER_VALUES, 500)`. In `k8s/base/configmap.yaml`, set `GRACC_MAX_TOP_N: "500"` and add `GRACC_MAX_FILTER_VALUES: "500"`. In `.env.example`, set `GRACC_MAX_TOP_N=500` and add `GRACC_MAX_FILTER_VALUES=500`.

- [ ] **Step 4: Run all tests and lint**

  Run: `npm run lint && npm run test`
  Expected: PASS, no type errors.

---

### Task 2: `find_values` partial matching

**Files:**
- Modify: `src/schema/datasets.ts` (add `findValuesDimensions` to `DatasetDefinition`, plus the JOBS and OSDF lists from Global Constraints)
- Modify: `src/query/builders.ts` (optional `include` on `TopNQueryInput`; new `containsPattern`)
- Modify: `src/validation/common.ts` (new `assertContainsText`, `assertFindValuesDimension`)
- Create: `src/tools/findValues.ts`
- Modify: `src/mcp/server.ts` (register `find_values`)
- Test: `tests/unit/query-builders.test.ts`, `tests/unit/validation.test.ts`, `tests/integration/find-values.test.ts`

**Interfaces:**
- Consumes: `resolveDataset`, `Dataset`, `assertAllowedIndex`, `assertSupportedDateField`, `assertSupportedMetricIds`, `normalizeFilters`, `validateDateRange`, `validateTopN`, `datasetSchema`, `filtersSchema`, `buildTopNQuery`.
- Produces:
  - `containsPattern(text: string): string` in `builders.ts`
  - `TopNQueryInput.include?: string`, rendered as `terms.include`
  - `assertContainsText(value: string): string`
  - `assertFindValuesDimension(dimensionId: string, dataset: Dataset): string`, which returns the dimension id
  - `findValues(args, context)` plus `findValuesInputShape`, `findValuesOutputShape` and `findValuesSchema`

- [ ] **Step 1: Write the failing tests**

  ```ts
  // query-builders.test.ts
  it("builds a case-insensitive contains pattern", () => {
    expect(containsPattern("Nebraska")).toBe(".*[nN][eE][bB][rR][aA][sS][kK][aA].*");
    expect(containsPattern("a-b c.d/e_1")).toBe(".*[aA]\\-[bB]\\ [cC]\\.[dD]\\/[eE]\\_1.*");
  });
  it("adds include to a top n query when given", () => {
    const query = buildTopNQuery({ start: "2026-10-01T00:00:00.000Z", end: "2026-11-01T00:00:00.000Z",
      dateFieldId: "end_time", filters: [], metricIds: ["core_hours"], metricId: "core_hours",
      dimensionId: "oim_site", limit: 25, include: ".*[nN].*" });
    expect(query.aggs?.top_values).toMatchObject({ terms: { field: "OIM_Site", size: 25, include: ".*[nN].*" } });
  });

  // validation.test.ts
  it("accepts allowed contains text", () => expect(assertContainsText("Nebraska-CMS")).toBe("Nebraska-CMS"));
  it("rejects contains text with other characters", () => {
    expect(() => assertContainsText("Ne(bra")).toThrow(/contains/);
    expect(() => assertContainsText("")).toThrow(/contains/);
    expect(() => assertContainsText("x".repeat(65))).toThrow(/contains/);
  });
  it("keeps common_name out of find_values", () =>
    expect(() => assertFindValuesDimension("common_name", JOBS)).toThrow(/not available for find_values/));
  ```

  In `tests/integration/find-values.test.ts`, mock `fetch` the same way as `osdf-tools.test.ts`:
  - **"finds site values containing text":** call `findValues({ dimension: "oim_site", contains: "nebraska", start: "2026-10-01", end: "2026-11-01" }, ctx)` with a response whose `top_values` buckets are `Nebraska-CMS` and `Nebraska-Omaha`. Assert the sent body's `aggs.top_values.terms.include` equals `containsPattern("nebraska")`, and `result.values` equals `[{ value: "Nebraska-CMS", matched_documents: …, metric_value: … }, …]`.
  - **"works for osdf namespaces":** `dataset: "osdf", dimension: "namespace"` sends `terms.field` `"dirname1"`.
  - **"rejects bad input before querying":** `contains: "Ne*"` rejects `/contains/`, and `fetchImpl` is not called.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/query-builders.test.ts tests/unit/validation.test.ts tests/integration/find-values.test.ts`
  Expected: FAIL (`containsPattern`, `assertContainsText` and `findValues` aren't defined).

- [ ] **Step 3: Implement.**
  - `containsPattern`: prefix and suffix `.*`. For each character, letters become `[lowerUPPER]`, digits stay as they are, and anything else becomes `\` plus the character.
  - `assertContainsText`: check against `^[A-Za-z0-9 ._\-/]{1,64}$`, with the error message `contains must be 1-64 characters: letters, digits, space, and . _ - /`.
  - `assertFindValuesDimension`: resolve the id through the dataset, then require it in `dataset.definition.findValuesDimensions`. Otherwise throw `Dimension "<id>" is not available for find_values in the <dataset> dataset. Allowed: <list>.`
  - `findValues` follows `topNEntities`. Its inputs are `dataset`, `dimension`, `contains`, `start`, `end`, `metric`, `limit`, `filters`, `date_field` and `index`. It calls `buildTopNQuery({ ..., include: containsPattern(contains) })` and returns `{ dataset, index, date_field, dimension: { id, field, label }, contains, metric: { id, field, label, unit }, start, end, limit, filters, values: [{ value, matched_documents, metric_value }] }`.
  - Register it in `server.ts` with the description: `Find values of a dimension that contain some text (case-insensitive), with their usage, so partial names like "Nebraska" resolve to exact values such as site names. Use the exact values in other tools' filters.`

- [ ] **Step 4: Run all tests and lint**

  Run: `npm run lint && npm run test`
  Expected: PASS.

---

### Task 3: Bounded JSON fetch and Topology feed parsers

**Files:**
- Create: `src/utils/http.ts` (move `ResponseTooLargeError` and `readBodyWithLimit` here from `src/client/opensearch.ts`, unchanged, and add `fetchJson`)
- Modify: `src/client/opensearch.ts` (import those two from `../utils/http.js`)
- Create: `src/topology/types.ts`, `src/topology/parse.ts`
- Create fixtures: `tests/fixtures/topology/miscproject.json`, `vosummary.json`, `institutions.json`. These are synthetic, shaped like the real feeds (field names and types in the spec's Data sources table), and contain fake personal values such as `"PIName": "Test Person"` and a `ContactTypes` entry with `"Email": "person@example.org"`.
- Test: `tests/unit/topology-parse.test.ts`, `tests/unit/http.test.ts`

**Interfaces:**
- Produces:

  ```ts
  // src/utils/http.ts
  export class ResponseTooLargeError extends Error {}
  export const readBodyWithLimit: (response: Response, maxBytes: number) => Promise<string>;
  export const fetchJson: (url: string, options: { fetchImpl: typeof fetch; timeoutMs: number; maxBytes: number }) => Promise<unknown>;

  // src/topology/types.ts
  export interface ProjectRecord { name: string; description?: string; fieldOfScience?: string; fieldOfScienceId?: string;
    organization?: string; department?: string; institutionId?: string; sponsor?: string }
  export interface VoRecord { name: string; longName?: string; community?: string; appDescription?: string;
    primaryFieldsOfScience: string[]; secondaryFieldsOfScience: string[]; parentVo?: string; primaryUrl?: string; active: boolean }
  export interface InstitutionRecord { id: string; name: string; rorId: string | null; state: string | null;
    ipedsMetadata: Record<string, unknown> | null; carnegieMetadata: Record<string, unknown> | null }
  export interface TopologySnapshot { fetchedAt: string; projects: ProjectRecord[]; vos: VoRecord[]; institutions: InstitutionRecord[];
    projectsByLowerName: Map<string, ProjectRecord>; vosByLowerName: Map<string, VoRecord>;
    institutionsById: Map<string, InstitutionRecord>; projectsByInstitutionId: Map<string, ProjectRecord[]> }

  // src/topology/parse.ts
  export const parseProjects: (raw: unknown) => ProjectRecord[];
  export const parseVos: (raw: unknown) => VoRecord[];
  export const parseInstitutions: (raw: unknown) => InstitutionRecord[];
  export const buildSnapshot: (projects: ProjectRecord[], vos: VoRecord[], institutions: InstitutionRecord[], fetchedAt: string) => TopologySnapshot;
  ```

- [ ] **Step 1: Write the failing tests**
  - **`http.test.ts`:**
    - "fetchJson returns parsed JSON"
    - "fetchJson rejects non-2xx with the status" (`/status 500/`)
    - "fetchJson rejects bodies over maxBytes" (`/exceeded/`)
    - "fetchJson rejects invalid JSON" (`/not valid JSON/`)
  - **`topology-parse.test.ts`:**
    - "drops people from projects": `JSON.stringify(parseProjects(fixture))` doesn't contain `"Test Person"` or `"PIName"`.
    - "reads sponsor from CampusGrid or VirtualOrganization": `sponsor` is `"OSG Connect"` or the VO name, and `undefined` when `Sponsor` is null.
    - "drops VO contacts": stringified `parseVos(fixture)` doesn't contain `person@example.org`, `ContactTypes`, `OASIS` or `Credentials`.
    - "reads VO fields of science from lists, a single string, or nothing": `Field: ["A","B"]` gives `["A","B"]`, `Field: "A"` gives `["A"]`, and a missing value gives `[]`.
    - "passes institution metadata through unchanged": `parseInstitutions(fixture)[i].ipedsMetadata` `toEqual` the fixture's `ipeds_metadata` object, the same for `carnegieMetadata`, and `null` stays `null`.
    - "rejects unexpected feed shapes": `parseProjects([])` throws `/unexpected format/`.
    - "indexes the snapshot case-insensitively": `buildSnapshot(...).projectsByLowerName.get("ucberkeley_garratt")?.name === "UCBerkeley_Garratt"`.
  - Existing `opensearch-client.test.ts` stays green; it covers the moved code.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/http.test.ts tests/unit/topology-parse.test.ts`
  Expected: FAIL (modules don't exist).

- [ ] **Step 3: Implement.** `fetchJson` uses an `AbortController` timeout (message: `Request to <url> timed out after <n>ms.`), `readBodyWithLimit`, and a status check that throws `Request to <url> failed with status <n>.` Parsers build records only from the named fields. Project feed keys are names, and VO feed keys are names.

- [ ] **Step 4: Run all tests and lint**

  Run: `npm run lint && npm run test`
  Expected: PASS, including the existing OpenSearch client tests.

---

### Task 4: `TopologyStore`, config, and plumbing

**Files:**
- Modify: `src/types.ts` (add `TopologyConfig` and `ServerConfig.topology`), `src/config/env.ts`
- Create: `src/topology/store.ts`
- Modify: `src/tools/shared.ts` (`ToolContext.topology?: TopologyStore`), `src/mcp/server.ts`, `src/http/app.ts`, `src/http-server.ts`, `src/index.ts`
- Test: `tests/unit/topology-store.test.ts`, `tests/unit/config-env.test.ts`

**Interfaces:**
- Consumes: `fetchJson`, `parseProjects`, `parseVos`, `parseInstitutions`, `buildSnapshot`.
- Produces:

  ```ts
  export interface TopologyConfig { enabled: boolean; baseUrl: string; institutionsUrl: string; refreshSeconds: number; maxBytes: number }
  export class TopologyStore {
    constructor(config: ServerConfig, options?: { fetchImpl?: typeof fetch; now?: () => Date });
    refresh(): Promise<boolean>;           // true when all three feeds loaded and the snapshot was replaced
    start(): void;                         // void refresh() now, then every refreshSeconds (timer .unref())
    stop(): void;
    current(): TopologySnapshot;           // throws "Topology metadata is not loaded yet. Try again shortly."
    lastError(): string | undefined;
  }
  // createGraccMcpServer(config, client?, topology?: TopologyStore)
  // createHttpApp(config, client?, topology?: TopologyStore)
  ```

  Feed URLs: `${baseUrl}/miscproject/json`, `${baseUrl}/vosummary/json`, and `institutionsUrl`.

- [ ] **Step 1: Write the failing tests** (`topology-store.test.ts`, with a fake `fetchImpl` that routes by URL to the Task 3 fixtures)
  - "current throws before the first load": `/not loaded yet/`
  - "refresh loads all three feeds": it returns `true`, and `current().projects.length` equals the fixture count.
  - "a failed refresh keeps the last good snapshot": after a good load, the VO feed returns 500. `refresh()` resolves to `false`, `current().fetchedAt` is unchanged, and `lastError()` matches `/status 500/`.
  - "a partial failure on first load leaves nothing loaded": the institutions feed fails, and `current()` still throws.
  - "an oversized feed fails the refresh": `topology.maxBytes = 100` gives `false`, with `lastError()` matching `/exceeded/`.
  - In `config-env.test.ts`, assert the `config.topology` defaults equal the Global Constraints values (`refreshSeconds: 3600`, `maxBytes: 10485760`), and that `GRACC_ENABLE_TOPOLOGY=false` parses to `false`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/topology-store.test.ts tests/unit/config-env.test.ts`
  Expected: FAIL (`TopologyStore` and `config.topology` don't exist).

- [ ] **Step 3: Implement.**
  - The store fetches the three feeds in parallel. It only swaps the snapshot when all three parse, and catches errors into `lastError()` without rejecting.
  - `createToolContext` passes `topology` through.
  - In `http-server.ts` and `index.ts`, when `config.topology.enabled`, create a `TopologyStore`, call `start()`, and pass it to `createHttpApp` or `createGraccMcpServer`.
  - `createHttpApp` passes its store to every `createGraccMcpServer` call.
  - No tools are registered yet.

- [ ] **Step 4: Run all tests and lint**

  Run: `npm run lint && npm run test`
  Expected: PASS. Existing HTTP tests are unaffected, since they pass no store.

---

### Task 5: `search_projects` and `search_institutions`

**Files:**
- Create: `src/topology/search.ts`, `src/tools/searchProjects.ts`, `src/tools/searchInstitutions.ts`
- Modify: `src/mcp/server.ts` (register both only when `config.topology.enabled` and a store is present)
- Test: `tests/unit/topology-search.test.ts`, `tests/integration/topology-tools.test.ts`

**Interfaces:**
- Consumes: `TopologySnapshot`, `ToolContext.topology`, `config.safety.maxTopN`.
- Produces:

  ```ts
  export type InstitutionAttributeFilter = Record<string, string | number | boolean>;
  export const matchesInstitutionAttributes: (institution: InstitutionRecord | undefined, filter: InstitutionAttributeFilter) => boolean;
  export interface ProjectCriteria { names?: string[]; nameContains?: string; fieldOfScienceContains?: string; organizationContains?: string;
    institutionId?: string; state?: string; institutionAttributes?: InstitutionAttributeFilter }
  export const searchProjects: (snapshot: TopologySnapshot, criteria: ProjectCriteria, limit: number) =>
    { total: number; projects: ProjectRecord[]; notFound: string[] };
  export interface InstitutionCriteria { ids?: string[]; nameContains?: string; state?: string;
    institutionAttributes?: InstitutionAttributeFilter; withProjectsOnly: boolean }
  export const searchInstitutions: (snapshot: TopologySnapshot, criteria: InstitutionCriteria, limit: number) =>
    { total: number; institutions: InstitutionRecord[] };
  export const availableAttributes: (snapshot: TopologySnapshot) =>
    Array<{ key: string; source: "ipeds_metadata" | "carnegie_metadata"; examples: Array<string | number | boolean> }>;
  ```

- **Tool outputs** (snake_case field names, as in the spec):
  - `search_projects` returns `{ data_as_of, total_matches, returned, not_found, projects: [{ name, field_of_science, field_of_science_id, organization, department, sponsor, description?, institution: { id, name, ror_id, state, ipeds_metadata, carnegie_metadata } | null }] }`.
  - `search_institutions` returns `{ data_as_of, total_matches, returned, available_attributes, institutions: [{ id, name, ror_id, state, ipeds_metadata, carnegie_metadata, project_count, project_names, project_names_truncated }] }`, with `project_names` capped at 50.

- [ ] **Step 1: Write the failing tests**
  - **`topology-search.test.ts`** (on the Task 3 fixture snapshot):
    - "matches names case-insensitively and reports misses": `names: ["ucberkeley_garratt", "cms"]` gives `projects[0].name === "UCBerkeley_Garratt"` and `notFound` `["cms"]`.
    - "substring filters are case-insensitive and ANDed"
    - "string attributes match as case-insensitive substrings, booleans and numbers by equality"
    - "missing metadata never matches": a fixture institution with `ipeds_metadata: null` doesn't match `{ <fixture boolean key>: false }` or `{ <fixture string key>: "x" }`, and an unknown key matches nothing.
    - "withProjectsOnly excludes institutions without projects"
    - "availableAttributes lists keys from both sources with up to 5 examples"
  - **`topology-tools.test.ts`:**
    - Call the tool functions with a context whose `topology` is a store loaded from fixtures. Assert the output shapes above, that `description` is absent unless `include_description: true`, that `limit` above `maxTopN` is rejected, and that `names` longer than 500 is rejected.
    - With a store that has never loaded, both tools reject `/not loaded yet/`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/topology-search.test.ts tests/integration/topology-tools.test.ts`
  Expected: FAIL (modules don't exist).

- [ ] **Step 3: Implement.**
  - The search functions are pure, and `limit` defaults to 50 in the tools.
  - Register both tools with descriptions that state the Client guidance from the spec:
    - Project metadata applies to `ResourceType: Payload` records.
    - Names match case-insensitively.
    - Unmatched names such as `cms` are VO-level placeholders, so use `search_vos`.
    - `null` institution metadata means unknown.
    - `search_institutions` lists the attribute keys available for filtering.

- [ ] **Step 4: Run all tests and lint**

  Run: `npm run lint && npm run test`
  Expected: PASS.

---

### Task 6: `search_vos`

**Files:**
- Modify: `src/topology/search.ts` (add `searchVos`)
- Create: `src/tools/searchVos.ts`
- Modify: `src/mcp/server.ts`
- Test: `tests/unit/topology-search.test.ts`, `tests/integration/topology-tools.test.ts`

**Interfaces:**
- Produces:

  ```ts
  export interface VoCriteria { names?: string[]; nameContains?: string; fieldOfScienceContains?: string;
    communityContains?: string; activeOnly: boolean }
  export const searchVos: (snapshot: TopologySnapshot, criteria: VoCriteria, limit: number) =>
    { total: number; vos: VoRecord[]; notFound: string[] };
  ```

- **Tool output:** `{ data_as_of, total_matches, returned, not_found, vos: [{ name, long_name, community, app_description, fields_of_science: { primary, secondary }, parent_vo, primary_url, active }] }`.

- [ ] **Step 1: Write the failing tests**
  - "matches VO names case-insensitively": `names: ["cms"]` finds the fixture `CMS`.
  - "activeOnly excludes inactive VOs by default"
  - "fieldOfScienceContains matches primary or secondary fields"
  - The tool output never contains `person@example.org`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/topology-search.test.ts tests/integration/topology-tools.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement** and register `search_vos`. Its description says VOs have no structured institution, and that `community` is free text that often names one.

- [ ] **Step 4: Run all tests and lint**

  Run: `npm run lint && npm run test`
  Expected: PASS.

---

### Task 7: Guidance, docs, config examples, live verification

**Files:**
- Modify: `src/schema/notes.ts` (add three entries to `KNOWN_ASSUMPTIONS`: Payload attribution, case-insensitive project names, VO-level placeholders such as `cms` and `osg`)
- Modify: `README.md`
  - new tools section
  - data sources
  - config rows for `GRACC_MAX_FILTER_VALUES` and the five `GRACC_*TOPOLOGY*`/`GRACC_INSTITUTIONS_URL` settings
  - every "at most 25" becomes 500
  - the worked Nebraska example from the spec's Client guidance
- Modify: `AGENTS.md` (allowed endpoints include the two Topology hosts; the people-exclusion rule; the institution pass-through rule)
- Modify: `examples/prompts.md` (lookup prompts, including the Nebraska workflow), `.env.example`, `k8s/base/configmap.yaml` (new topology settings)
- Test: `tests/integration/http-app.test.ts`

**Interfaces:**
- Consumes: all tools above.

- [ ] **Step 1: Write the end-to-end tests.** In `http-app.test.ts`, add:
  - **"lists the lookup tools when a Topology store is provided":** create the app with a fixture-loaded store and assert that `tools/list` includes `search_projects`, `search_institutions`, `search_vos` and `find_values`. Without a store, only `find_values` of the four appears.
  - **"usage tools keep working while Topology is not loaded":** with a store that has never loaded and a mocked GRACC `fetch`, a `tools/call` of `find_values` succeeds and a `tools/call` of `search_projects` returns `isError` with "not loaded yet".

- [ ] **Step 2: Run the tests.** They should pass, given Tasks 2–6. If one fails, fix the wiring it exposes.

  Run: `npx vitest run tests/integration/http-app.test.ts`
  Expected: PASS.

- [ ] **Step 3: Update the docs and config examples** listed above. Docs describe institution attributes only generically, as IPEDS and Carnegie metadata passed through from OSG's institution database.

- [ ] **Step 4: Full check**

  Run: `npm run lint && npm run test && npm run build && npm audit --omit=dev`
  Expected: all pass, 0 vulnerabilities.

- [ ] **Step 5: Live verification.** Run `node dist/http-server.js` locally (rate limit off) against the real feeds and GRACC, and confirm:
  - Within 30 s of start, `search_projects` stops returning "not loaded yet" and reports about 1,650 projects.
  - `find_values` `{ dimension: "oim_site", contains: "Nebraska", start: "2026-10-01", end: "2026-11-01" }` returns `Nebraska-CMS` and `Nebraska-Omaha`.
  - `top_n_entities` by `project_name`, with `filters: { oim_site: ["Nebraska-CMS", "Nebraska-Omaha"], resource_type: "Payload" }` and `limit: 500`, returns every project, not just 25.
  - `search_projects` with those `names` annotates them, and `not_found` includes `cms` and `osg`.
  - `search_vos` with `names: ["cms", "osg"]` returns both.
  - No output from any lookup tool contains a `PIName`, `ContactTypes` or email address.

- [ ] **Step 6: Deployment note for the user.** The Tiger env file at `manifests/base/gracc-mcp/gracc-mcp.env` in tiger-osg-config sets `GRACC_MAX_TOP_N=25`. Raising it to 500, with `GRACC_MAX_FILTER_VALUES=500`, is a separate change in that repo when the new image is deployed.
