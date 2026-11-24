import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { buildSnapshot, parseInstitutions, parseProjects, parseVos } from "../../src/topology/parse.js";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../fixtures/topology/${name}`, import.meta.url), "utf8"));

const rawInstitutions = fixture("institutions.json") as Array<Record<string, unknown>>;

describe("Topology feed parsing", () => {
  it("drops people from projects", () => {
    const projects = parseProjects(fixture("miscproject.json"));

    expect(projects).toHaveLength(4);
    expect(JSON.stringify(projects)).not.toMatch(/Test Person|Another Tester|PIName/);
  });

  it("reads project fields and sponsor from CampusGrid or VirtualOrganization", () => {
    const projects = parseProjects(fixture("miscproject.json"));
    const byName = new Map(projects.map((project) => [project.name, project]));

    expect(byName.get("UCBerkeley_Garratt")).toMatchObject({
      fieldOfScience: "Physics",
      fieldOfScienceId: "40.08",
      organization: "University of California, Berkeley",
      department: "Physics",
      institutionId: "https://osg-htc.org/iid/test-berkeley",
      sponsor: "OSG Connect"
    });
    expect(byName.get("BiomedInfo")?.sponsor).toBe("OSG");
    expect(byName.get("Intl_HEP")?.sponsor).toBeUndefined();
  });

  it("drops VO contacts, OASIS managers, and credentials", () => {
    const text = JSON.stringify(parseVos(fixture("vosummary.json")));

    expect(text).not.toMatch(/person@example\.org|Contact Person|Oasis Person|issuer\.example\.org/);
    expect(text).not.toMatch(/ContactTypes|OASIS|Credentials|MembershipServicesURL/);
  });

  it("removes email addresses from free text", () => {
    const projects = new Map(parseProjects(fixture("miscproject.json")).map((p) => [p.name, p]));
    const vos = new Map(parseVos(fixture("vosummary.json")).map((vo) => [vo.name, vo]));

    expect(projects.get("Intl_HEP")?.description).toBe("Collider analysis. Questions: [email removed]");
    expect(vos.get("OSG")?.appDescription).toBe("General OSG usage; help at [email removed]");
  });

  it("reads VO fields of science from lists, a single string, or nothing", () => {
    const byName = new Map(parseVos(fixture("vosummary.json")).map((vo) => [vo.name, vo]));

    expect(byName.get("CMS")).toMatchObject({
      primaryFieldsOfScience: ["High Energy Physics"],
      secondaryFieldsOfScience: ["Computer Science"],
      community: "CMS collaboration",
      active: true
    });
    expect(byName.get("OSG")?.primaryFieldsOfScience).toEqual(["Multidisciplinary"]);
    expect(byName.get("ACCRE")?.primaryFieldsOfScience).toEqual([]);
    expect(byName.get("ACCRE")?.parentVo).toBe("OSG");
    expect(byName.get("OldVO")?.active).toBe(false);
  });

  it("passes institution metadata through unchanged", () => {
    const institutions = parseInstitutions(rawInstitutions);

    expect(institutions).toHaveLength(4);
    expect(institutions[0].ipedsMetadata).toEqual(rawInstitutions[0].ipeds_metadata);
    expect(institutions[0].carnegieMetadata).toEqual(rawInstitutions[0].carnegie_metadata);
    expect(institutions[3]).toMatchObject({ rorId: null, state: null, ipedsMetadata: null, carnegieMetadata: null });
  });

  it("rejects unexpected feed shapes", () => {
    expect(() => parseProjects([])).toThrow(/unexpected format/);
    expect(() => parseVos("nope")).toThrow(/unexpected format/);
    expect(() => parseInstitutions({})).toThrow(/unexpected format/);
  });

  it("indexes the snapshot case-insensitively", () => {
    const snapshot = buildSnapshot(
      parseProjects(fixture("miscproject.json")),
      parseVos(fixture("vosummary.json")),
      parseInstitutions(rawInstitutions),
      "2026-11-24T00:00:00.000Z"
    );

    expect(snapshot.projectsByLowerName.get("ucberkeley_garratt")?.name).toBe("UCBerkeley_Garratt");
    expect(snapshot.vosByLowerName.get("cms")?.name).toBe("CMS");
    expect(snapshot.institutionsById.get("https://osg-htc.org/iid/test-baylor")?.name).toBe("Baylor College of Medicine");
    expect(snapshot.projectsByInstitutionId.get("https://osg-htc.org/iid/test-berkeley")?.map((p) => p.name)).toEqual([
      "UCBerkeley_Garratt"
    ]);
  });
});
