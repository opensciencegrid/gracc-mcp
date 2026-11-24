import { describe, expect, it } from "vitest";

import {
  availableAttributes,
  matchesInstitutionAttributes,
  searchInstitutions,
  searchProjects,
  searchVos
} from "../../src/topology/search.js";
import { loadedTopologyStore } from "../helpers/topology.js";

const snapshot = async () => (await loadedTopologyStore()).current();

describe("searchProjects", () => {
  it("matches names case-insensitively and reports misses", async () => {
    const result = searchProjects(await snapshot(), { names: ["ucberkeley_garratt", "cms"] }, 50);

    expect(result.projects.map((project) => project.name)).toEqual(["UCBerkeley_Garratt"]);
    expect(result.notFound).toEqual(["cms"]);
    expect(result.total).toBe(1);
  });

  it("applies case-insensitive substring filters together", async () => {
    const data = await snapshot();

    const physics = searchProjects(data, { fieldOfScienceContains: "PHYSICS" }, 50);
    expect(physics.projects.map((project) => project.name).sort()).toEqual(["Intl_HEP", "UCBerkeley_Garratt"]);

    const both = searchProjects(data, { fieldOfScienceContains: "physics", organizationContains: "berkeley" }, 50);
    expect(both.projects.map((project) => project.name)).toEqual(["UCBerkeley_Garratt"]);
  });

  it("filters by institution state and attributes", async () => {
    const data = await snapshot();

    expect(searchProjects(data, { state: "tx" }, 50).projects.map((p) => p.name)).toEqual(["BiomedInfo"]);
    expect(
      searchProjects(data, { institutionAttributes: { control: "private" } }, 50).projects.map((p) => p.name)
    ).toEqual(["BiomedInfo"]);
  });

  it("caps results at the limit but reports the full total", async () => {
    const result = searchProjects(await snapshot(), {}, 2);

    expect(result.projects).toHaveLength(2);
    expect(result.total).toBe(4);
  });
});

describe("matchesInstitutionAttributes", () => {
  it("matches strings as case-insensitive substrings and booleans by equality", async () => {
    const berkeley = (await snapshot()).institutionsById.get("https://osg-htc.org/iid/test-berkeley");

    expect(matchesInstitutionAttributes(berkeley, { control: "PUB" })).toBe(true);
    expect(matchesInstitutionAttributes(berkeley, { classification2025: "research 1" })).toBe(true);
    expect(matchesInstitutionAttributes(berkeley, { historically_black_college_or_university: false })).toBe(true);
    expect(matchesInstitutionAttributes(berkeley, { historically_black_college_or_university: true })).toBe(false);
  });

  it("never matches missing metadata, unknown keys, or an unresolved institution", async () => {
    const international = (await snapshot()).institutionsById.get("https://osg-htc.org/iid/test-intl");
    const berkeley = (await snapshot()).institutionsById.get("https://osg-htc.org/iid/test-berkeley");

    expect(matchesInstitutionAttributes(international, { historically_black_college_or_university: false })).toBe(false);
    expect(matchesInstitutionAttributes(international, { control: "x" })).toBe(false);
    expect(matchesInstitutionAttributes(berkeley, { no_such_key: false })).toBe(false);
    expect(matchesInstitutionAttributes(undefined, { control: "public" })).toBe(false);
  });
});

describe("searchInstitutions", () => {
  it("excludes institutions without projects by default", async () => {
    const data = await snapshot();

    const withProjects = searchInstitutions(data, { withProjectsOnly: true }, 50);
    expect(withProjects.institutions.map((i) => i.name)).not.toContain("Example HBCU University");

    const everything = searchInstitutions(data, { withProjectsOnly: false }, 50);
    expect(everything.institutions.map((i) => i.name)).toContain("Example HBCU University");
  });

  it("filters by name, state, ids, and attributes", async () => {
    const data = await snapshot();

    expect(searchInstitutions(data, { nameContains: "baylor", withProjectsOnly: true }, 50).total).toBe(1);
    expect(searchInstitutions(data, { state: "ca", withProjectsOnly: true }, 50).institutions[0].name).toBe(
      "University of California, Berkeley"
    );
    expect(
      searchInstitutions(
        data,
        { institutionAttributes: { historically_black_college_or_university: true }, withProjectsOnly: false },
        50
      ).institutions.map((i) => i.name)
    ).toEqual(["Example HBCU University"]);
  });
});

describe("searchVos", () => {
  it("matches VO names case-insensitively and reports misses", async () => {
    const result = searchVos(await snapshot(), { names: ["cms", "nope"], activeOnly: true }, 50);

    expect(result.vos.map((vo) => vo.name)).toEqual(["CMS"]);
    expect(result.notFound).toEqual(["nope"]);
  });

  it("excludes inactive VOs unless asked", async () => {
    const data = await snapshot();

    expect(searchVos(data, { activeOnly: true }, 50).vos.map((vo) => vo.name)).not.toContain("OldVO");
    expect(searchVos(data, { activeOnly: false }, 50).vos.map((vo) => vo.name)).toContain("OldVO");
  });

  it("matches fields of science in primary or secondary fields, and community text", async () => {
    const data = await snapshot();

    expect(searchVos(data, { fieldOfScienceContains: "computer", activeOnly: true }, 50).vos.map((vo) => vo.name)).toEqual([
      "CMS"
    ]);
    expect(searchVos(data, { communityContains: "vanderbilt", activeOnly: true }, 50).vos.map((vo) => vo.name)).toEqual([
      "ACCRE"
    ]);
  });
});

describe("availableAttributes", () => {
  it("lists keys from both metadata sources with up to five examples", async () => {
    const attributes = availableAttributes(await snapshot());
    const control = attributes.find((attribute) => attribute.key === "control");
    const carnegie = attributes.find((attribute) => attribute.key === "classification2025");

    expect(control?.source).toBe("ipeds_metadata");
    expect(control?.examples.sort()).toEqual(["Private not-for-profit", "Public"]);
    expect(carnegie?.source).toBe("carnegie_metadata");
    for (const attribute of attributes) {
      expect(attribute.examples.length).toBeLessThanOrEqual(5);
    }
  });
});
