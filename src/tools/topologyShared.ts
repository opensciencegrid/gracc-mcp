import * as z from "zod/v4";

import { InstitutionRecord, TopologySnapshot } from "../topology/types.js";
import { ToolContext } from "./shared.js";

export const institutionAttributesSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .optional()
  .describe(
    "Filter on any key of the institution's ipeds_metadata or carnegie_metadata (search_institutions lists the keys). Strings match as case-insensitive substrings; numbers and booleans must be equal. Institutions without that metadata never match."
  );

export const institutionOutputShape = z.object({
  id: z.string(),
  name: z.string(),
  ror_id: z.string().nullable(),
  state: z.string().nullable(),
  ipeds_metadata: z.record(z.string(), z.unknown()).nullable(),
  carnegie_metadata: z.record(z.string(), z.unknown()).nullable()
});

export const toInstitutionOutput = (institution: InstitutionRecord) => ({
  id: institution.id,
  name: institution.name,
  ror_id: institution.rorId,
  state: institution.state,
  ipeds_metadata: institution.ipedsMetadata,
  carnegie_metadata: institution.carnegieMetadata
});

export const topologySnapshot = (context: ToolContext): TopologySnapshot => {
  if (!context.topology) {
    throw new Error("Topology lookups are disabled on this server.");
  }
  return context.topology.current();
};

/**
 * Default result limit: when names are given, return all of them (up to the
 * cap) so a usage result can be annotated in one call; otherwise 50.
 */
export const defaultLimit = (limit: number | undefined, names: string[] | undefined, max: number): number =>
  limit ?? (names ? Math.max(1, Math.min(names.length, max)) : 50);

export const assertNameCount = (
  names: string[] | undefined,
  max: number,
  label: string,
  parameter = "names"
): void => {
  if (names && names.length > max) {
    throw new Error(`${parameter} accepts at most ${max} ${label}.`);
  }
};
