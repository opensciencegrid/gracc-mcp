import { InstitutionRecord, ProjectRecord, TopologySnapshot, VoRecord } from "./types.js";

export type AttributeValue = string | number | boolean;
export type InstitutionAttributeFilter = Record<string, AttributeValue>;

const contains = (value: string | undefined, needle: string | undefined): boolean =>
  needle === undefined || (value !== undefined && value.toLowerCase().includes(needle.toLowerCase()));

const sameText = (value: string | null | undefined, expected: string | undefined): boolean =>
  expected === undefined || (typeof value === "string" && value.toLowerCase() === expected.toLowerCase());

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

/** Look a key up in either metadata object, ignoring key case. */
const attributeValue = (institution: InstitutionRecord, key: string): unknown => {
  for (const metadata of [institution.ipedsMetadata, institution.carnegieMetadata]) {
    if (!metadata) {
      continue;
    }
    const match = Object.keys(metadata).find((candidate) => candidate.toLowerCase() === key.toLowerCase());
    if (match !== undefined) {
      return metadata[match];
    }
  }
  return undefined;
};

/**
 * True when every filter entry matches. Strings match as case-insensitive
 * substrings; numbers and booleans by equality. Missing or null data never
 * matches, so unknown is never read as "no".
 */
export const matchesInstitutionAttributes = (
  institution: InstitutionRecord | undefined,
  filter: InstitutionAttributeFilter
): boolean => {
  const entries = Object.entries(filter);
  if (entries.length === 0) {
    return true;
  }
  if (!institution) {
    return false;
  }

  return entries.every(([key, expected]) => {
    const value = attributeValue(institution, key);
    if (value === undefined || value === null) {
      return false;
    }
    if (typeof expected === "string") {
      return typeof value === "string" && value.toLowerCase().includes(expected.toLowerCase());
    }
    return value === expected;
  });
};

export interface ProjectCriteria {
  names?: string[];
  nameContains?: string;
  fieldOfScienceContains?: string;
  organizationContains?: string;
  institutionId?: string;
  state?: string;
  institutionAttributes?: InstitutionAttributeFilter;
}

export const searchProjects = (
  snapshot: TopologySnapshot,
  criteria: ProjectCriteria,
  limit: number
): { total: number; projects: ProjectRecord[]; notFound: string[] } => {
  const notFound: string[] = [];
  let candidates: ProjectRecord[];

  if (criteria.names) {
    const seen = new Set<string>();
    candidates = [];
    for (const name of criteria.names) {
      const project = snapshot.projectsByLowerName.get(name.toLowerCase());
      if (!project) {
        notFound.push(name);
      } else if (!seen.has(project.name)) {
        seen.add(project.name);
        candidates.push(project);
      }
    }
  } else {
    candidates = [...snapshot.projects].sort(byName);
  }

  const matches = candidates.filter((project) => {
    const institution = project.institutionId ? snapshot.institutionsById.get(project.institutionId) : undefined;
    return (
      contains(project.name, criteria.nameContains) &&
      contains(project.fieldOfScience, criteria.fieldOfScienceContains) &&
      contains(project.organization, criteria.organizationContains) &&
      (criteria.institutionId === undefined || project.institutionId === criteria.institutionId) &&
      (criteria.state === undefined || sameText(institution?.state, criteria.state)) &&
      (criteria.institutionAttributes === undefined ||
        matchesInstitutionAttributes(institution, criteria.institutionAttributes))
    );
  });

  return { total: matches.length, projects: matches.slice(0, limit), notFound };
};

export interface InstitutionCriteria {
  ids?: string[];
  nameContains?: string;
  state?: string;
  institutionAttributes?: InstitutionAttributeFilter;
  withProjectsOnly: boolean;
}

export const searchInstitutions = (
  snapshot: TopologySnapshot,
  criteria: InstitutionCriteria,
  limit: number
): { total: number; institutions: InstitutionRecord[] } => {
  const ids = criteria.ids ? new Set(criteria.ids) : undefined;
  const matches = [...snapshot.institutions].sort(byName).filter(
    (institution) =>
      (ids === undefined || ids.has(institution.id)) &&
      contains(institution.name, criteria.nameContains) &&
      sameText(institution.state, criteria.state) &&
      (criteria.institutionAttributes === undefined ||
        matchesInstitutionAttributes(institution, criteria.institutionAttributes)) &&
      (!criteria.withProjectsOnly || snapshot.projectsByInstitutionId.has(institution.id))
  );

  return { total: matches.length, institutions: matches.slice(0, limit) };
};

export interface VoCriteria {
  names?: string[];
  nameContains?: string;
  fieldOfScienceContains?: string;
  communityContains?: string;
  activeOnly: boolean;
}

export const searchVos = (
  snapshot: TopologySnapshot,
  criteria: VoCriteria,
  limit: number
): { total: number; vos: VoRecord[]; notFound: string[] } => {
  const notFound: string[] = [];
  let candidates: VoRecord[];

  if (criteria.names) {
    const seen = new Set<string>();
    candidates = [];
    for (const name of criteria.names) {
      const vo = snapshot.vosByLowerName.get(name.toLowerCase());
      if (!vo) {
        notFound.push(name);
      } else if (!seen.has(vo.name)) {
        seen.add(vo.name);
        candidates.push(vo);
      }
    }
  } else {
    candidates = [...snapshot.vos].sort(byName);
  }

  const field = criteria.fieldOfScienceContains?.toLowerCase();
  const matches = candidates.filter(
    (vo) =>
      (!criteria.activeOnly || vo.active) &&
      contains(vo.name, criteria.nameContains) &&
      contains(vo.community, criteria.communityContains) &&
      (field === undefined ||
        [...vo.primaryFieldsOfScience, ...vo.secondaryFieldsOfScience].some((f) => f.toLowerCase().includes(field)))
  );

  return { total: matches.length, vos: matches.slice(0, limit), notFound };
};

const MAX_EXAMPLES = 5;

/** The metadata keys present in the snapshot, with a few example values each. */
export const availableAttributes = (
  snapshot: TopologySnapshot
): Array<{ key: string; source: "ipeds_metadata" | "carnegie_metadata"; examples: AttributeValue[] }> => {
  const found = new Map<string, { key: string; source: "ipeds_metadata" | "carnegie_metadata"; examples: AttributeValue[] }>();

  for (const institution of snapshot.institutions) {
    const sources = [
      ["ipeds_metadata", institution.ipedsMetadata],
      ["carnegie_metadata", institution.carnegieMetadata]
    ] as const;
    for (const [source, metadata] of sources) {
      for (const [key, value] of Object.entries(metadata ?? {})) {
        const entry = found.get(`${source}:${key}`) ?? { key, source, examples: [] };
        found.set(`${source}:${key}`, entry);
        const primitive = typeof value === "string" || typeof value === "number" || typeof value === "boolean";
        if (primitive && entry.examples.length < MAX_EXAMPLES && !entry.examples.includes(value)) {
          entry.examples.push(value);
        }
      }
    }
  }

  return [...found.values()].sort((a, b) => a.source.localeCompare(b.source) || a.key.localeCompare(b.key));
};
