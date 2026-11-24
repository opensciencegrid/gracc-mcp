import { ServerConfig, FilterSpec } from "../types.js";
import { Dataset, datasetIndices, JOBS } from "../schema/datasets.js";
import { estimateBucketCount, parseDateRange } from "../utils/time.js";

const CONTAINS_TEXT = /^[A-Za-z0-9 ._\-/]{1,64}$/;

export const assertContainsText = (value: string): string => {
  if (typeof value !== "string" || !CONTAINS_TEXT.test(value)) {
    throw new Error("contains must be 1-64 characters: letters, digits, space, and . _ - /");
  }

  return value;
};

/** Resolve a dimension for find_values; only the dataset's allowlisted dimensions qualify. */
export const assertFindValuesDimension = (dimensionId: string, dataset: Dataset): string => {
  const allowed = dataset.definition.findValuesDimensions;
  const dimension = dataset.resolveDimension(dimensionId);
  if (!dimension || !allowed.includes(dimension.id)) {
    throw new Error(
      `Dimension "${dimensionId}" is not available for find_values in the ${dataset.id} dataset. Allowed: ${allowed.join(", ")}.`
    );
  }

  return dimension.id;
};

const FIXED_OFFSET = /^[+-](?:0\d|1[0-4]):[0-5]\d$/;
const TIME_ZONE_CHARS = /^[A-Za-z0-9_+\-/]{1,64}$/;

/** Accept IANA zone names (validated by Intl), "UTC", or fixed offsets like +05:30. */
export const assertTimeZone = (value: string): string => {
  if (FIXED_OFFSET.test(value)) {
    return value;
  }

  if (TIME_ZONE_CHARS.test(value)) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value });
      return value;
    } catch {
      // fall through to the error below
    }
  }

  throw new Error(
    `Unsupported time_zone "${value}". Use an IANA zone such as America/Chicago, UTC, or an offset such as +05:30.`
  );
};

export const assertAllowedIndex = (
  config: ServerConfig,
  index?: string,
  dataset: Dataset = JOBS
): string => {
  const { defaultIndex, allowedIndices } = datasetIndices(config, dataset);
  const selected = index ?? defaultIndex;
  if (!allowedIndices.includes(selected)) {
    throw new Error(
      `Unsupported index "${selected}" for the ${dataset.id} dataset. Allowed indices: ${allowedIndices.join(", ")}.`
    );
  }

  return selected;
};

export const assertSupportedDateField = (value?: string, dataset: Dataset = JOBS): string => {
  if (!value) {
    return dataset.defaultDateField;
  }

  if (!dataset.dateField(value)) {
    throw new Error(
      `Unsupported date_field "${value}" for the ${dataset.id} dataset. Allowed values: ${dataset
        .dateFieldIds()
        .join(", ")}.`
    );
  }

  return value;
};

export const assertSupportedMetricIds = (metricIds: string[], dataset: Dataset = JOBS): string[] => {
  if (metricIds.length === 0) {
    throw new Error("At least one metric must be requested.");
  }

  return metricIds.map((metricId) => {
    const metric = dataset.resolveMetric(metricId);
    if (!metric) {
      throw new Error(`Unsupported metric "${metricId}" for the ${dataset.id} dataset.`);
    }

    return metric.id;
  });
};

export const assertSupportedDimensionId = (dimensionId: string, dataset: Dataset = JOBS): string => {
  const dimension = dataset.resolveDimension(dimensionId);
  if (!dimension) {
    throw new Error(`Unsupported dimension "${dimensionId}" for the ${dataset.id} dataset.`);
  }

  if (!dimension.groupable) {
    throw new Error(`Dimension "${dimensionId}" is not groupable.`);
  }

  return dimension.id;
};

export const normalizeFilters = (
  filters: Record<string, string | string[]>,
  config: ServerConfig,
  dataset: Dataset = JOBS
): FilterSpec[] => {
  const entries = Object.entries(filters);

  return entries.map(([key, rawValue]) => {
    const dimension = dataset.resolveDimension(key);
    if (!dimension) {
      throw new Error(`Unsupported filter field "${key}" for the ${dataset.id} dataset.`);
    }

    if (!dimension.filterable) {
      throw new Error(`Field "${key}" is not available as a filter.`);
    }

    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    if (values.length === 0) {
      throw new Error(`Filter "${key}" must contain at least one value.`);
    }

    if (values.length > config.safety.maxFilterValues) {
      throw new Error(
        `Filter "${key}" exceeds the maximum of ${config.safety.maxFilterValues} values.`
      );
    }

    return {
      id: dimension.id,
      field: dimension.field,
      values
    };
  });
};

export const validateDateRange = (
  start: string,
  end: string,
  config: ServerConfig
) => {
  const range = parseDateRange(start, end);
  const rangeDays = (range.endDate.getTime() - range.startDate.getTime()) / (1000 * 60 * 60 * 24);

  if (rangeDays > config.safety.maxRangeDays) {
    throw new Error(
      `Date range exceeds the maximum of ${config.safety.maxRangeDays} days. Requested: ${rangeDays.toFixed(
        1
      )} days.`
    );
  }

  return range;
};

export const validateTopN = (limit: number | undefined, config: ServerConfig): number => {
  const selected = limit ?? 10;
  if (selected < 1 || selected > config.safety.maxTopN) {
    throw new Error(`limit must be between 1 and ${config.safety.maxTopN}.`);
  }

  return selected;
};

export const validateTimeSeriesInterval = (
  start: string,
  end: string,
  interval: "day" | "week" | "month",
  config: ServerConfig
) => {
  const buckets = estimateBucketCount({ start, end }, interval);
  if (buckets > config.safety.maxBuckets) {
    throw new Error(
      `The selected interval would create ${buckets} buckets, exceeding the maximum of ${config.safety.maxBuckets}.`
    );
  }

  return buckets;
};
