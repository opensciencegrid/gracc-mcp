import { ServerConfig } from "../types.js";
import { fetchJson } from "../utils/http.js";
import { buildSnapshot, parseInstitutions, parseProjects, parseVos } from "./parse.js";
import { TopologySnapshot } from "./types.js";

export interface TopologyStoreOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Where refresh outcomes are reported. Defaults to stderr, which is safe in STDIO mode. */
  log?: (message: string) => void;
}

const MIN_REFRESH_SECONDS = 60;
const MAX_REFRESH_SECONDS = 24 * 60 * 60;

/** Refresh period in ms, or undefined to load once. Keeps setInterval in its valid range. */
const refreshIntervalMs = (refreshSeconds: number): number | undefined => {
  if (!Number.isFinite(refreshSeconds) || refreshSeconds <= 0) {
    return undefined;
  }
  return Math.min(Math.max(refreshSeconds, MIN_REFRESH_SECONDS), MAX_REFRESH_SECONDS) * 1000;
};

/**
 * Holds the latest complete snapshot of the Topology project, VO and
 * institution feeds. A refresh only replaces the snapshot when all three
 * feeds load and parse; otherwise the last good snapshot stays in place.
 */
export class TopologyStore {
  private snapshot?: TopologySnapshot;
  private error?: string;
  private timer?: ReturnType<typeof setInterval>;
  private inFlight?: Promise<boolean>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;

  public constructor(
    private readonly config: ServerConfig,
    options: TopologyStoreOptions = {}
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? ((message) => console.error(message));
  }

  /** Load all three feeds. A refresh already running is shared, never doubled. */
  public refresh(): Promise<boolean> {
    if (!this.inFlight) {
      this.inFlight = this.load().finally(() => {
        this.inFlight = undefined;
      });
    }
    return this.inFlight;
  }

  private async load(): Promise<boolean> {
    const { baseUrl, institutionsUrl, maxBytes } = this.config.topology;
    const base = baseUrl.replace(/\/+$/, "");
    const options = { fetchImpl: this.fetchImpl, timeoutMs: this.config.safety.requestTimeoutMs, maxBytes };

    try {
      const [projects, vos, institutions] = await Promise.all([
        fetchJson(`${base}/miscproject/json`, options),
        fetchJson(`${base}/vosummary/json`, options),
        fetchJson(institutionsUrl, options)
      ]);

      const firstLoad = this.snapshot === undefined;
      this.snapshot = buildSnapshot(
        parseProjects(projects),
        parseVos(vos),
        parseInstitutions(institutions),
        this.now().toISOString()
      );
      this.error = undefined;
      if (firstLoad) {
        this.log(
          `Topology metadata loaded: ${this.snapshot.projects.length} projects, ${this.snapshot.vos.length} VOs, ${this.snapshot.institutions.length} institutions.`
        );
      }
      return true;
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      this.log(`Topology refresh failed: ${this.error}`);
      return false;
    }
  }

  public start(): void {
    if (this.timer) {
      return;
    }

    void this.refresh();
    const intervalMs = refreshIntervalMs(this.config.topology.refreshSeconds);
    if (intervalMs !== undefined) {
      this.timer = setInterval(() => void this.refresh(), intervalMs);
      this.timer.unref();
    }
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  public current(): TopologySnapshot {
    if (!this.snapshot) {
      throw new Error("Topology metadata is not loaded yet. Try again shortly.");
    }

    return this.snapshot;
  }

  public lastError(): string | undefined {
    return this.error;
  }
}
