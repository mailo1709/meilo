import { errorKind, parseStreamLine } from "./logic.js";

const RETRYABLE = new Set(["rateLimited", "overloaded", "server", "network"]);
const RETRY_DELAYS = [500, 1500, 3000];
const SILENCE_LIMIT = 20_000;

export class ClaudeError extends Error {
  constructor(kind, detail = "") {
    super(detail || kind);
    this.kind = kind;
    this.detail = detail;
  }
}

/** Streamt eine Antwort. Wiederholt nur, solange noch kein Text kam, damit nichts doppelt vorgelesen wird. */
export async function* streamReply({ key, model, system, messages, signal }) {
  for (let attempt = 0; ; attempt++) {
    let receivedText = false;
    try {
      for await (const text of request({ key, model, system, messages, signal })) {
        receivedText = true;
        yield text;
      }
      return;
    } catch (error) {
      signal.throwIfAborted();
      const failure = error instanceof ClaudeError ? error : new ClaudeError("network");
      if (receivedText || !RETRYABLE.has(failure.kind) || attempt >= RETRY_DELAYS.length) throw failure;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]));
      signal.throwIfAborted();
    }
  }
}

async function* request({ key, model, system, messages, signal }) {
  const watchdog = new AbortController();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => watchdog.abort(), SILENCE_LIMIT);
  };
  alive();
  try {
    const hasFallbacks = !model.includes("haiku");
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.any([signal, watchdog.signal]),
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2026-10-21",
        // Nötig für Aufrufe direkt aus dem Browser. Vertretbar, weil jeder nur seinen eigenen Schlüssel eingibt.
        "anthropic-dangerous-direct-browser-access": "true",
        ...(hasFallbacks && { "anthropic-beta": "server-side-fallback-2026-07-01" }),
      },
      body: JSON.stringify({
        model,
        max_tokens: 8000,
        stream: true,
        output_config: { effort: "low" },
        system,
        messages,
        ...(hasFallbacks && { fallbacks: "default" }),
      }),
    });
    if (!response.ok) {
      const error = (await response.json().catch(() => ({}))).error;
      throw new ClaudeError(errorKind(response.status, error?.type), `HTTP ${response.status}: ${error?.message ?? ""}`);
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new ClaudeError("network");
      alive();
      const lines = (buffer + value).split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const event = parseStreamLine(line);
        if (event?.text) yield event.text;
        if (event?.error) throw new ClaudeError(event.error);
        if (event?.done) return;
      }
    }
  } finally {
    clearTimeout(timer);
    watchdog.abort();
  }
}
