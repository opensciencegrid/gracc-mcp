import { FilterSpec, OpenSearchSearchRequest } from "../types.js";
import { Dataset, JOBS } from "../schema/datasets.js";

export interface SummaryQueryInput {
  /** Defaults to the jobs dataset. */
  dataset?: Dataset;
  start: string;
  end: string;
  filters: FilterSpec[];
  metricIds: string[];
  dateFieldId: string;
}

export interface TopNQueryInput extends SummaryQueryInput {
  dimensionId: string;
  metricId: string;
  limit: number;
  /** Optional terms include pattern, built by containsPattern. */
  include?: string;
}

/**
 * Build a case-insensitive "contains" pattern for a terms include. Letters
 * become [xX] classes and every other non-digit character is escaped, so
 * the input always matches literally.
 */
export const containsPattern = (text: string): string => {
  const body = [...text]
    .map((char) => {
      const lower = char.toLowerCase();
      const upper = char.toUpperCase();
      if (lower !== upper) {
        return `[${lower}${upper}]`;
      }
      return /[0-9]/.test(char) ? char : `\\${char}`;
    })
    .join("");
  return `.*${body}.*`;
};

export interface TimeSeriesQueryInput extends SummaryQueryInput {
  metricId: string;
  interval: "day" | "week" | "month";
  timeZone: string;
}

/** Aggregation that counts matched records, honoring _doc_count on pre-aggregated data. */
export const MATCHED_RECORDS_AGG = "matched_records";

const resolveDateField = (dataset: Dataset, dateFieldId: string): string => {
  const field = dataset.dateField(dateFieldId);
  if (!field) {
    throw new Error(`Unsupported date_field "${dateFieldId}" for the ${dataset.id} dataset.`);
  }

  return field;
};

const buildFilterClause = (filters: FilterSpec[], start: string, end: string, dateField: string) => {
  const clauses: Record<string, unknown>[] = [
    {
      range: {
        [dateField]: {
          gte: start,
          lt: end
        }
      }
    }
  ];

  for (const filter of filters) {
    clauses.push(
      filter.values.length === 1
        ? {
            term: {
              [filter.field]: filter.values[0]
            }
          }
        : {
            terms: {
              [filter.field]: filter.values
            }
          }
    );
  }

  return clauses;
};

const buildMetricAggregation = (metricId: string, dataset: Dataset) => {
  const metric = dataset.resolveMetric(metricId);
  if (!metric) {
    throw new Error(`Unsupported metric "${metricId}".`);
  }

  if (metric.aggregation === "doc_count") {
    throw new Error(`Metric "${metricId}" is not supported as an aggregation query metric.`);
  }

  if (!metric.field) {
    throw new Error(`Metric "${metricId}" is missing a backing field.`);
  }

  if (metric.aggregation === "value_count") {
    return {
      value_count: {
        field: metric.field
      }
    };
  }

  return {
    sum: {
      field: metric.field
    }
  };
};

export const buildSummaryQuery = (input: SummaryQueryInput): OpenSearchSearchRequest => {
  const dataset = input.dataset ?? JOBS;
  const dateField = resolveDateField(dataset, input.dateFieldId);
  const aggs: Record<string, unknown> = {};

  for (const metricId of input.metricIds) {
    aggs[metricId] = buildMetricAggregation(metricId, dataset);
  }

  if (dataset.preAggregated) {
    // hits.total counts summary documents; bucket doc counts honor _doc_count.
    aggs[MATCHED_RECORDS_AGG] = { filter: { match_all: {} } };
  }

  return {
    size: 0,
    track_total_hits: true,
    query: {
      bool: {
        filter: buildFilterClause(input.filters, input.start, input.end, dateField)
      }
    },
    aggs
  };
};

export const buildTopNQuery = (input: TopNQueryInput): OpenSearchSearchRequest => {
  const dataset = input.dataset ?? JOBS;
  const dateField = resolveDateField(dataset, input.dateFieldId);
  const dimension = dataset.resolveDimension(input.dimensionId);
  const metric = dataset.resolveMetric(input.metricId);

  if (!dimension) {
    throw new Error(`Unsupported dimension "${input.dimensionId}".`);
  }

  if (!metric) {
    throw new Error(`Unsupported metric "${input.metricId}".`);
  }

  return {
    size: 0,
    track_total_hits: true,
    query: {
      bool: {
        filter: buildFilterClause(input.filters, input.start, input.end, dateField)
      }
    },
    aggs: {
      top_values: {
        terms: {
          field: dimension.field,
          size: input.limit,
          order: {
            metric_value: "desc"
          },
          ...(input.include ? { include: input.include } : {})
        },
        aggs: {
          metric_value: buildMetricAggregation(metric.id, dataset)
        }
      }
    }
  };
};

export const buildTimeSeriesQuery = (input: TimeSeriesQueryInput): OpenSearchSearchRequest => {
  const dataset = input.dataset ?? JOBS;
  const dateField = resolveDateField(dataset, input.dateFieldId);
  const metric = dataset.resolveMetric(input.metricId);

  if (!metric) {
    throw new Error(`Unsupported metric "${input.metricId}".`);
  }

  return {
    size: 0,
    track_total_hits: true,
    query: {
      bool: {
        filter: buildFilterClause(input.filters, input.start, input.end, dateField)
      }
    },
    aggs: {
      series: {
        date_histogram: {
          field: dateField,
          calendar_interval: input.interval,
          min_doc_count: 0,
          time_zone: input.timeZone,
          extended_bounds: {
            min: input.start,
            max: input.end
          }
        },
        aggs: {
          metric_value: buildMetricAggregation(metric.id, dataset)
        }
      }
    }
  };
};
