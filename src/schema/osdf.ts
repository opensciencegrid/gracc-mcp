import { DimensionDefinition, MetricDefinition, SourceNote } from "../types.js";

// OSDF transfer accounting, from the daily summaries that OpenSearch transforms
// build out of the raw per-file-close monitoring records (xrd-stash).
// dirname2, logical_dirname and server are deliberately not exposed: the
// paths often contain usernames and server is mostly 127.0.0.1.

export const OSDF_DIMENSIONS: DimensionDefinition[] = [
  {
    id: "namespace",
    field: "dirname1",
    label: "Namespace",
    description: "Top-level OSDF namespace of the transferred file, such as /ospool or /igwn.",
    category: "organization",
    valueType: "keyword",
    aliases: ["dirname1", "namespace_prefix", "prefix"],
    filterable: true,
    groupable: true,
    exampleValues: ["/ospool", "/igwn", "/chtc", "/ncar"],
    notes: ['Transfers whose namespace could not be determined are grouped as "unknown directory".']
  },
  {
    id: "site",
    field: "site",
    label: "Site",
    description: "Cache or origin site that reported the transfer.",
    category: "resource",
    valueType: "keyword",
    aliases: ["site_name", "cache", "origin"],
    filterable: true,
    groupable: true,
    exampleValues: ["NEBRASKA_NRP_OSDF_CACHE", "T2_US_MIT"]
  },
  {
    id: "server_hostname",
    field: "server_hostname",
    label: "Server Hostname",
    description: "Hostname of the cache or origin server that reported the transfer.",
    category: "resource",
    valueType: "keyword",
    aliases: ["hostname", "server_host"],
    filterable: true,
    groupable: true,
    notes: ["Containerized caches often report localhost; prefer site for grouping."]
  },
  {
    id: "user_domain",
    field: "user_domain",
    label: "Client Domain",
    description: "DNS domain of the client that requested the transfer, such as wisc.edu.",
    category: "identity",
    valueType: "keyword",
    aliases: ["client_domain", "domain"],
    filterable: true,
    groupable: true,
    exampleValues: ["wisc.edu", "caltech.edu", "surf.nl"]
  },
  {
    id: "timestamp",
    field: "@timestamp",
    label: "Day",
    description: "UTC day covered by the summary record.",
    category: "time",
    valueType: "date",
    aliases: ["@timestamp", "date", "day", "time"],
    filterable: true,
    groupable: true
  }
];

export const OSDF_METRICS: MetricDefinition[] = [
  {
    id: "bytes_read",
    field: "read_sum",
    label: "Bytes Read",
    description: "Bytes read by clients, summed over transfers.",
    unit: "bytes",
    aggregation: "sum",
    aliases: ["read", "read_sum", "bytes", "data_read"]
  },
  {
    id: "bytes_written",
    field: "write_sum",
    label: "Bytes Written",
    description: "Bytes written by clients, summed over transfers.",
    unit: "bytes",
    aggregation: "sum",
    aliases: ["write", "write_sum", "data_written"]
  },
  {
    id: "bytes_read_vectored",
    field: "readv_sum",
    label: "Vector-Read Bytes",
    description: "Bytes read through vector (readv) requests, summed over transfers.",
    unit: "bytes",
    aggregation: "sum",
    aliases: ["readv", "readv_sum"],
    notes: ["Whether bytes_read already includes these bytes has not been verified; report them separately."]
  },
  {
    id: "transfer_count",
    field: "doc_count",
    label: "Transfer Count",
    description: "Number of transfer records, one per file close.",
    unit: "transfers",
    aggregation: "sum",
    aliases: ["transfers", "doc_count", "files", "file_transfers"]
  },
  {
    id: "file_size_sum",
    field: "filesize_sum",
    label: "File Size Sum",
    description:
      "Size of the file each transfer opened, summed over transfers. A file counts once per transfer that opened it, so this is not a data volume; use bytes_read for that. Divide by transfer_count for the average file size per transfer.",
    unit: "bytes",
    aggregation: "sum",
    aliases: ["filesize_sum", "file_size", "filesize", "total_file_size"],
    notes: [
      "Every transfer record carries a file size, so file_size_sum / transfer_count is the average file size per transfer.",
      "With HTTPS each range request is its own transfer, so origins serving partial reads of large files add the full file size for every read: file_size_sum is often hundreds of times bytes_read.",
      "Before 2026 it is distorted by impossible file sizes; see the dataset caveats."
    ]
  },
  {
    id: "file_size_max",
    field: "filesize_max",
    label: "Largest File Size",
    description: "Size of the largest file any matching transfer opened.",
    unit: "bytes",
    aggregation: "max",
    aliases: ["filesize_max", "max_file_size", "largest_file_size"],
    notes: ["Values above about 100 TB are bad reports, not real files; they are common before 2026."]
  },
  {
    id: "file_size_min",
    field: "filesize_min",
    label: "Smallest File Size",
    description: "Size of the smallest file any matching transfer opened. Often 0.",
    unit: "bytes",
    aggregation: "min",
    aliases: ["filesize_min", "min_file_size", "smallest_file_size"],
    notes: ["Negative values are bad reports, not real files; they are common before 2026."]
  }
];

export const OSDF_NOTES = [
  "OSDF data comes from daily summaries (osdf-summary-* indices) of the per-file-close monitoring records that OSDF caches and origins report.",
  "Each summary record covers one UTC day for one combination of site, server, namespace, and client domain.",
  "For the osdf dataset, matched_documents and bucket counts count transfer records, not summary records."
];

export const OSDF_CAVEATS = [
  "A transfer served by a cache that first fetched the file from an origin may also be reported by the origin, so totals across caches and origins can count the same data more than once. This has not been verified.",
  "Whether bytes_read includes vector-read bytes (bytes_read_vectored) has not been verified; report them separately.",
  "server_hostname is often localhost for containerized caches; prefer site.",
  "Paths below the top-level namespace are not exposed because they often contain usernames.",
  'Transfers whose namespace could not be determined are grouped under "unknown directory".',
  "file_size_sum counts a file's size once per transfer that opened it, not once per distinct file, and with HTTPS each range request is a transfer. It is not a data volume: in 2026 it summed to about 600 times bytes_read, and at origins serving partial reads of large files (NCAR_OSDF_ORIGIN, December 2026) to over 10,000 times.",
  "Some servers reported impossible file sizes: negative, or above 100 TB. Before 2026 every year has tens to hundreds of millions of transfers in summary records with such values, which make file_size_sum, file_size_max and file_size_min unreliable for those years. In 2026 they are rare (T2_US_Purdue_EOS in January, ITB-GLOBUS-ORIGIN in February). Check file_size_max and file_size_min before trusting a file size result."
];

export const OSDF_SOURCES: SourceNote[] = [
  {
    label: "Open Science Data Federation",
    url: "https://osg-htc.org/services/osdf/",
    detail: "Describes the OSDF caches and origins whose monitoring records these summaries count."
  },
  {
    label: "GRACC Direct Queries",
    url: "https://osg-htc.org/gracc/user/direct/",
    detail: "Documents the public read-only endpoint that also serves the osdf-summary-* indices."
  }
];

export const OSDF_OBSERVED_MAPPING: Record<string, string> = {
  "@timestamp": "date",
  dirname1: "keyword",
  site: "keyword",
  server_hostname: "keyword",
  user_domain: "keyword",
  read_sum: "double",
  write_sum: "double",
  readv_sum: "double",
  filesize_sum: "double",
  filesize_max: "double",
  filesize_min: "double",
  doc_count: "float"
};
