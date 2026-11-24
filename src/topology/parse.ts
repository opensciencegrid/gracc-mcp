import { isPlainObject } from "../utils/object.js";
import { InstitutionRecord, ProjectRecord, TopologySnapshot, VoRecord } from "./types.js";

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Free text written by projects and VOs can contain contact emails; remove them. */
const freeText = (value: unknown): string | undefined => text(value)?.replace(EMAIL, "[email removed]");

const child = (value: unknown, key: string): unknown => (isPlainObject(value) ? value[key] : undefined);

/** Topology encodes repeated XML elements as a list, a single value, or nothing. */
const textList = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => (text(entry) ? [entry as string] : []));
  }
  const single = text(value);
  return single ? [single] : [];
};

const requireObject = (raw: unknown, feed: string): Record<string, unknown> => {
  if (!isPlainObject(raw)) {
    throw new Error(`Topology ${feed} feed has an unexpected format.`);
  }
  return raw;
};

export const parseProjects = (raw: unknown): ProjectRecord[] =>
  Object.entries(requireObject(raw, "project")).flatMap(([key, value]) => {
    if (!isPlainObject(value)) {
      return [];
    }

    const sponsor = child(value, "Sponsor");
    return [
      {
        name: text(value.Name) ?? key,
        description: freeText(value.Description),
        fieldOfScience: text(value.FieldOfScience),
        fieldOfScienceId: text(value.FieldOfScienceID),
        organization: freeText(value.Organization),
        department: freeText(value.Department),
        institutionId: text(value.InstitutionID),
        sponsor:
          text(child(child(sponsor, "CampusGrid"), "Name")) ??
          text(child(child(sponsor, "VirtualOrganization"), "Name"))
      }
    ];
  });

export const parseVos = (raw: unknown): VoRecord[] =>
  Object.entries(requireObject(raw, "VO")).flatMap(([name, value]) => {
    if (!isPlainObject(value)) {
      return [];
    }

    const fields = child(value, "FieldsOfScience");
    return [
      {
        name,
        longName: freeText(value.LongName),
        community: freeText(value.Community),
        appDescription: freeText(value.AppDescription),
        primaryFieldsOfScience: textList(child(child(fields, "PrimaryFields"), "Field")),
        secondaryFieldsOfScience: textList(child(child(fields, "SecondaryFields"), "Field")),
        parentVo: text(child(value.ParentVO, "Name")),
        primaryUrl: text(value.PrimaryURL),
        active: value.Active === true
      }
    ];
  });

export const parseInstitutions = (raw: unknown): InstitutionRecord[] => {
  if (!Array.isArray(raw)) {
    throw new Error("Topology institution feed has an unexpected format.");
  }

  return raw.flatMap((value) => {
    const id = text(child(value, "id"));
    const name = text(child(value, "name"));
    if (!isPlainObject(value) || !id || !name) {
      return [];
    }

    return [
      {
        id,
        name,
        rorId: text(value.ror_id) ?? null,
        state: text(value.state) ?? null,
        ipedsMetadata: isPlainObject(value.ipeds_metadata) ? value.ipeds_metadata : null,
        carnegieMetadata: isPlainObject(value.carnegie_metadata) ? value.carnegie_metadata : null
      }
    ];
  });
};

export const buildSnapshot = (
  projects: ProjectRecord[],
  vos: VoRecord[],
  institutions: InstitutionRecord[],
  fetchedAt: string
): TopologySnapshot => {
  const projectsByInstitutionId = new Map<string, ProjectRecord[]>();
  for (const project of projects) {
    if (project.institutionId) {
      const list = projectsByInstitutionId.get(project.institutionId) ?? [];
      list.push(project);
      projectsByInstitutionId.set(project.institutionId, list);
    }
  }

  return {
    fetchedAt,
    projects,
    vos,
    institutions,
    projectsByLowerName: new Map(projects.map((project) => [project.name.toLowerCase(), project])),
    vosByLowerName: new Map(vos.map((vo) => [vo.name.toLowerCase(), vo])),
    institutionsById: new Map(institutions.map((institution) => [institution.id, institution])),
    projectsByInstitutionId
  };
};
