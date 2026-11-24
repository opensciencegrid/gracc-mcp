import { describe, expect, it, vi } from "vitest";

import { OpenSearchClient } from "../../src/client/opensearch.js";
import { TopologyStore } from "../../src/topology/store.js";
import { searchInstitutions } from "../../src/tools/searchInstitutions.js";
import { searchProjects } from "../../src/tools/searchProjects.js";
import { searchVos } from "../../src/tools/searchVos.js";
import { fakeTopologyFetch, loadedTopologyStore, topologyConfig } from "../helpers/topology.js";

const contextWith = (topology: TopologyStore | undefined) => {
  const config = topologyConfig();
  return { config, client: new OpenSearchClient(config, { fetchImpl: vi.fn() }), topology };
};

describe("search_projects tool", () => {
  it("returns projects with their institution metadata passed through", async () => {
    const result = await searchProjects({ names: ["UCBERKELEY_GARRATT", "osg"] }, contextWith(await loadedTopologyStore()));

    expect(result.data_as_of).toBe("2026-11-24T12:00:00.000Z");
    expect(result.not_found).toEqual(["osg"]);
    expect(result.total_matches).toBe(1);
    expect(result.returned).toBe(1);
    expect(result.projects[0]).toMatchObject({
      name: "UCBerkeley_Garratt",
      field_of_science: "Physics",
      field_of_science_id: "40.08",
      organization: "University of California, Berkeley",
      department: "Physics",
      sponsor: "OSG Connect",
      institution: {
        id: "https://osg-htc.org/iid/test-berkeley",
        name: "University of California, Berkeley",
        ror_id: "https://ror.org/test-berkeley",
        state: "CA"
      }
    });
    expect(result.projects[0].institution?.ipeds_metadata).toMatchObject({ control: "Public" });
    expect(result.projects[0]).not.toHaveProperty("description");
  });

  it("includes descriptions only when asked", async () => {
    const result = await searchProjects(
      { names: ["BiomedInfo"], include_description: true },
      contextWith(await loadedTopologyStore())
    );

    expect(result.projects[0].description).toBe("Genomics pipelines.");
  });

  it("returns a null institution when the ID does not resolve", async () => {
    const result = await searchProjects({ names: ["Unresolved_Chem"] }, contextWith(await loadedTopologyStore()));

    expect(result.projects[0].institution).toBeNull();
  });

  it("never returns people", async () => {
    const result = await searchProjects({ include_description: true }, contextWith(await loadedTopologyStore()));

    expect(JSON.stringify(result)).not.toMatch(/Test Person|Another Tester|PIName/);
  });

  it("returns every named project when names are given without a limit", async () => {
    const projects = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => {
        const name = `Project_${String(index).padStart(2, "0")}`;
        return [name, { Name: name, FieldOfScience: "Physics", InstitutionID: "https://osg-htc.org/iid/test-berkeley" }];
      })
    );
    const baseFetch = fakeTopologyFetch();
    const fetchImpl = vi.fn().mockImplementation(async (input: string | URL) =>
      new URL(String(input)).pathname === "/miscproject/json"
        ? new Response(JSON.stringify(projects), { status: 200 })
        : baseFetch(input)
    );
    const store = new TopologyStore(topologyConfig(), { fetchImpl });
    await store.refresh();

    const result = await searchProjects({ names: Object.keys(projects) }, contextWith(store));

    expect(result.total_matches).toBe(60);
    expect(result.returned).toBe(60);
  });

  it("rejects a limit above the cap and too many names", async () => {
    const context = contextWith(await loadedTopologyStore());

    await expect(searchProjects({ limit: 501 }, context)).rejects.toThrow(/between 1 and 500/);
    await expect(
      searchProjects({ names: Array.from({ length: 501 }, (_, index) => `p${index}`) }, context)
    ).rejects.toThrow(/at most 500/);
  });

  it("reports when Topology metadata has not loaded", async () => {
    const neverLoaded = new TopologyStore(topologyConfig(), { fetchImpl: fakeTopologyFetch() });

    await expect(searchProjects({}, contextWith(neverLoaded))).rejects.toThrow(/not loaded yet/);
  });
});

describe("search_vos tool", () => {
  it("returns VO metadata for placeholder project names", async () => {
    const result = await searchVos({ names: ["cms", "osg"] }, contextWith(await loadedTopologyStore()));

    expect(result.not_found).toEqual([]);
    expect(result.vos[0]).toEqual({
      name: "CMS",
      long_name: "Compact Muon Solenoid",
      community: "CMS collaboration",
      app_description: "High energy physics analysis",
      fields_of_science: { primary: ["High Energy Physics"], secondary: ["Computer Science"] },
      parent_vo: undefined,
      primary_url: "https://cms.example.org",
      active: true
    });
  });

  it("never returns contacts", async () => {
    const result = await searchVos({ active_only: false }, contextWith(await loadedTopologyStore()));

    expect(JSON.stringify(result)).not.toMatch(/person@example\.org|Contact Person|Oasis Person/);
  });
});

describe("search_institutions tool", () => {
  it("returns institutions with projects and the available attributes", async () => {
    const result = await searchInstitutions({ name_contains: "berkeley" }, contextWith(await loadedTopologyStore()));

    expect(result.total_matches).toBe(1);
    expect(result.institutions[0]).toMatchObject({
      name: "University of California, Berkeley",
      state: "CA",
      project_count: 1,
      project_names: ["UCBerkeley_Garratt"],
      project_names_truncated: false
    });
    expect(result.institutions[0].carnegie_metadata).toMatchObject({ classification2025: expect.any(String) });
    expect(result.available_attributes.map((attribute) => attribute.key)).toContain("control");
  });

  it("returns every requested id, including ones without projects, and reports unknown ids", async () => {
    const result = await searchInstitutions(
      { ids: ["https://osg-htc.org/iid/test-hbcu", "https://osg-htc.org/iid/missing"] },
      contextWith(await loadedTopologyStore())
    );

    expect(result.institutions.map((institution) => institution.name)).toEqual(["Example HBCU University"]);
    expect(result.not_found).toEqual(["https://osg-htc.org/iid/missing"]);
  });

  it("filters on any attribute and treats unknown as no match", async () => {
    const result = await searchInstitutions(
      { institution_attributes: { historically_black_college_or_university: false }, with_projects_only: false },
      contextWith(await loadedTopologyStore())
    );

    expect(result.institutions.map((institution) => institution.name).sort()).toEqual([
      "Baylor College of Medicine",
      "University of California, Berkeley"
    ]);
  });

  it("reports when Topology metadata has not loaded", async () => {
    const neverLoaded = new TopologyStore(topologyConfig(), { fetchImpl: fakeTopologyFetch() });

    await expect(searchInstitutions({}, contextWith(neverLoaded))).rejects.toThrow(/not loaded yet/);
  });
});
