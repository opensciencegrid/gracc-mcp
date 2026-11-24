// In-memory records built from the OSG Topology and institution feeds.
// Only the fields here are kept: people (PI names, VO contacts, OASIS
// managers, credentials) are never parsed into a record.

export interface ProjectRecord {
  name: string;
  description?: string;
  fieldOfScience?: string;
  fieldOfScienceId?: string;
  organization?: string;
  department?: string;
  institutionId?: string;
  /** Campus grid or VO name from Topology's Sponsor block. */
  sponsor?: string;
}

export interface VoRecord {
  name: string;
  longName?: string;
  /** Free text; often names the VO's institution. */
  community?: string;
  appDescription?: string;
  primaryFieldsOfScience: string[];
  secondaryFieldsOfScience: string[];
  parentVo?: string;
  primaryUrl?: string;
  active: boolean;
}

export interface InstitutionRecord {
  id: string;
  name: string;
  rorId: string | null;
  state: string | null;
  /** Passed through exactly as the institution database provides it. */
  ipedsMetadata: Record<string, unknown> | null;
  /** Passed through exactly as the institution database provides it. */
  carnegieMetadata: Record<string, unknown> | null;
}

export interface TopologySnapshot {
  fetchedAt: string;
  projects: ProjectRecord[];
  vos: VoRecord[];
  institutions: InstitutionRecord[];
  projectsByLowerName: Map<string, ProjectRecord>;
  vosByLowerName: Map<string, VoRecord>;
  institutionsById: Map<string, InstitutionRecord>;
  projectsByInstitutionId: Map<string, ProjectRecord[]>;
}
