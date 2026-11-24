export class ResponseTooLargeError extends Error {
  public constructor(maxBytes: number) {
    super(`Response exceeded ${maxBytes} bytes. Narrow the query or request fewer fields.`);
    this.name = "ResponseTooLargeError";
  }
}

export const isAbortError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";

/** Read a response body as text, failing once it passes maxBytes. */
export const readBodyWithLimit = async (response: Response, maxBytes: number): Promise<string> => {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new ResponseTooLargeError(maxBytes);
  }

  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLargeError(maxBytes);
    }

    chunks.push(value);
  }

  return Buffer.concat(chunks).toString("utf8");
};

export interface FetchJsonOptions {
  fetchImpl: typeof fetch;
  timeoutMs: number;
  maxBytes: number;
}

/** GET a JSON document with a timeout and a byte cap. */
export const fetchJson = async (url: string, options: FetchJsonOptions): Promise<unknown> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
  const timeoutMessage = `Request to ${url} timed out after ${options.timeoutMs}ms.`;

  try {
    let response: Response;
    try {
      response = await options.fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: controller.signal
      });
    } catch (error) {
      if (isAbortError(error)) {
        throw new Error(timeoutMessage);
      }
      throw new Error(`Request to ${url} failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    let text: string;
    try {
      text = await readBodyWithLimit(response, options.maxBytes);
    } catch (error) {
      if (isAbortError(error)) {
        throw new Error(timeoutMessage);
      }
      throw error;
    }

    if (!response.ok) {
      throw new Error(`Request to ${url} failed with status ${response.status}.`);
    }

    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error(`Response from ${url} is not valid JSON.`);
    }
  } finally {
    clearTimeout(timeout);
  }
};
