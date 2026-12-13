import { DimensionDefinition, MetricDefinition, ServerConfig, SourceNote } from "../types.js";
import { FIELD_CAVEATS, KNOWN_ASSUMPTIONS, SOURCE_NOTES } from "./notes.js";
import {
  OSDF_CAVEATS,
  OSDF_DIMENSIONS,
  OSDF_METRICS,
  OSDF_NOTES,
  OSDF_OBSERVED_MAPPING,
  OSDF_SOURCES
} from "./osdf.js";
import { DIMENSIONS, METRICS } from "./registry.js";

export const DATASET_IDS = ["jobs", "osdf"] as const;
export type DatasetId = (typeof DATASET_IDS)[number];

export interface DateFieldDefinition {
  id: string;
  field: string;
  label: string;
  description: string;
}

export interface DatasetDefinition {
  id: DatasetId;
  label: string;
  description: string;
  dateFields: DateFieldDefinition[];
  defaultDateField: string;
  dimensions: DimensionDefinition[];
  metrics: MetricDefinition[];
  defaultSummaryMetrics: string[];
  defaultMetric: string;
  /** Dimension ids find_values may search. Never includes people (common_name). */
  findValuesDimensions: string[];
  /** Documents were pre-aggregated by OpenSearch transforms and carry _doc_count. */
  preAggregated: boolean;
  verifiedOn: string;
  notes: string[];
  caveats: string[];
  sources: SourceNote[];
  observedMapping: Record<string, string>;
}

export class Dataset {
  private readonly dimensionLookup = new Map<string, DimensionDefinition>();
  private readonly metricLookup = new Map<string, MetricDefinition>();

  public constructor(public readonly definition: DatasetDefinition) {
    for (const dimension of definition.dimensions) {
      for (const key of [dimension.id, dimension.field, ...dimension.aliases]) {
        this.dimensionLookup.set(key.toLowerCase(), dimension);
      }
    }

    for (const metric of definition.metrics) {
      for (const key of [metric.id, metric.field ?? "", ...metric.aliases]) {
        if (key) {
          this.metricLookup.set(key.toLowerCase(), metric);
        }
      }
    }
  }

  public get id(): DatasetId {
    return this.definition.id;
  }

  public get defaultDateField(): string {
    return this.definition.defaultDateField;
  }

  public get defaultMetric(): string {
    return this.definition.defaultMetric;
  }

  public get defaultSummaryMetrics(): string[] {
    return this.definition.defaultSummaryMetrics;
  }

  public get preAggregated(): boolean {
    return this.definition.preAggregated;
  }

  public resolveDimension(value: string): DimensionDefinition | undefined {
    return this.dimensionLookup.get(value.toLowerCase());
  }

  public resolveMetric(value: string): MetricDefinition | undefined {
    return this.metricLookup.get(value.toLowerCase());
  }

  /** The field name behind a date field id, such as end_time -> EndTime. */
  public dateField(id: string): string | undefined {
    return this.definition.dateFields.find((dateField) => dateField.id === id)?.field;
  }

  public dateFieldIds(): string[] {
    return this.definition.dateFields.map((dateField) => dateField.id);
  }

  public isDateField(field: string): boolean {
    return this.definition.dateFields.some((dateField) => dateField.field === field);
  }

  /** Every field name a client may reference: dimensions and metric fields. */
  public allowlistedFields(): string[] {
    return [
      ...new Set([
        ...this.definition.dimensions.map((dimension) => dimension.field),
        ...this.definition.metrics.flatMap((metric) => (metric.field ? [metric.field] : []))
      ])
    ];
  }
}

export const JOBS = new Dataset({
  id: "jobs",
  label: "GRACC job accounting",
  description: "Summarized OSG job usage: core hours, job counts, CPU and wall time, GPU hours.",
  dateFields: [
    {
      id: "end_time",
      field: "EndTime",
      label: "End Time",
      description: "Default job-end time field used by GRACC documentation examples."
    },
    {
      id: "timestamp",
      field: "@timestamp",
      label: "Document Timestamp",
      description: "Observed ingest timestamp field from the public mappings."
    }
  ],
  defaultDateField: "end_time",
  dimensions: DIMENSIONS,
  metrics: METRICS,
  defaultSummaryMetrics: [
    "job_count",
    "core_hours",
    "wall_duration_seconds",
    "cpu_duration_seconds",
    "processor_count_sum"
  ],
  defaultMetric: "core_hours",
  findValuesDimensions: [
    "site_name",
    "oim_site",
    "resource_group",
    "project_name",
    "vo_name",
    "reportable_vo_name",
    "probe_name",
    "submit_host"
  ],
  preAggregated: false,
  verifiedOn: "2026-04-22",
  notes: KNOWN_ASSUMPTIONS,
  caveats: FIELD_CAVEATS,
  sources: SOURCE_NOTES,
  observedMapping: {
    "@timestamp": "date",
    EndTime: "date",
    VOName: "keyword",
    ReportableVOName: "keyword",
    ProjectName: "keyword",
    ResourceType: "keyword",
    CommonName: "keyword",
    SiteName: "keyword",
    OIM_Site: "keyword",
    OIM_ResourceGroup: "keyword",
    CoreHours: "double",
    CpuDuration: "double",
    CpuDuration_user: "double",
    CpuDuration_system: "double",
    Njobs: "float",
    Processors: "long",
    WallDuration: "long",
    GPUHours: "double",
    GPUs: "long"
  }
});

export const OSDF = new Dataset({
  id: "osdf",
  label: "OSDF data transfers",
  description: "Open Science Data Federation transfers: bytes read and written, transfer counts, and file sizes, by namespace, site, server, and client domain.",
  dateFields: [
    {
      id: "timestamp",
      field: "@timestamp",
      label: "Day",
      description: "UTC day covered by each daily summary record."
    }
  ],
  defaultDateField: "timestamp",
  dimensions: OSDF_DIMENSIONS,
  metrics: OSDF_METRICS,
  defaultSummaryMetrics: ["bytes_read", "bytes_written", "transfer_count"],
  defaultMetric: "bytes_read",
  findValuesDimensions: ["namespace", "site", "server_hostname", "user_domain"],
  preAggregated: true,
  verifiedOn: "2026-11-24",
  notes: OSDF_NOTES,
  caveats: OSDF_CAVEATS,
  sources: OSDF_SOURCES,
  observedMapping: OSDF_OBSERVED_MAPPING
});

const DATASETS = new Map<string, Dataset>([
  [JOBS.id, JOBS],
  [OSDF.id, OSDF]
]);

export const getDataset = (id: DatasetId): Dataset => DATASETS.get(id) as Dataset;

export const availableDatasets = (config: ServerConfig): Dataset[] =>
  config.osdf.enabled ? [JOBS, OSDF] : [JOBS];

/** Pick the dataset for a request; the default is jobs. */
export const resolveDataset = (config: ServerConfig, id?: string): Dataset => {
  if (id === undefined) {
    return JOBS;
  }

  const dataset = DATASETS.get(id);
  if (!dataset) {
    throw new Error(
      `Unsupported dataset "${id}". Allowed: ${availableDatasets(config).map((d) => d.id).join(", ")}.`
    );
  }

  if (dataset === OSDF && !config.osdf.enabled) {
    throw new Error(`The osdf dataset is disabled on this server.`);
  }

  return dataset;
};

export const datasetIndices = (
  config: ServerConfig,
  dataset: Dataset
): { defaultIndex: string; allowedIndices: string[] } =>
  dataset === OSDF
    ? { defaultIndex: config.osdf.index, allowedIndices: [config.osdf.index] }
    : { defaultIndex: config.defaultIndex, allowedIndices: config.allowedIndices };
