// Reine Logik ohne Browser-Schnittstellen, damit sie mit `npm test` prüfbar ist.

const ABBREVIATIONS = new Set("bzw ca dr evtl ggf inkl max min mio mrd nr prof sog st str usw vgl".split(" "));

/** Zerlegt den Textstrom in Sätze, damit das Vorlesen beginnt, bevor die Antwort fertig ist. */
export class SentenceChunker {
  #buffer = "";

  push(text) {
    this.#buffer += text;
    const sentences = [];
    for (let end; (end = this.#sentenceEnd()) > 0; ) {
      sentences.push(...speakable(this.#buffer.slice(0, end)));
      this.#buffer = this.#buffer.slice(end);
    }
    return sentences;
  }

  flush() {
    const rest = speakable(this.#buffer);
    this.#buffer = "";
    return rest;
  }

  #sentenceEnd() {
    for (const { 0: mark, index } of this.#buffer.matchAll(/\n|[.!?](?=\s)/g)) {
      if (mark === ".") {
        const word = this.#buffer.slice(0, index).match(/[\p{L}\p{N}]+$/u)?.[0] ?? "";
        if (word.length === 1 || /^\d+$/.test(word) || ABBREVIATIONS.has(word.toLowerCase())) continue;
      }
      return index + 1;
    }
    return 0;
  }
}

function speakable(text) {
  const clean = text.replace(/[*#`_]/g, "").trim();
  return /[\p{L}\p{N}]/u.test(clean) ? [clean] : [];
}

/** Nur exakte Formulierungen, damit normale Sätze nichts auslösen. */
export function voiceCommand(transcript) {
  const words = (transcript.toLowerCase().match(/\p{L}+/gu) ?? []).filter((w) => w !== "meilo" && w !== "bitte");
  switch (words.join(" ")) {
    case "gespräch beenden": case "beende das gespräch": case "beenden": case "tschüss": case "stopp": case "stop":
      return "end";
    case "neues gespräch": case "starte ein neues gespräch": case "neues gespräch starten":
      return "new";
    default:
      return null;
  }
}

/** Kürzt den Verlauf. Er muss mit einer Nutzernachricht beginnen. */
export function trimHistory(messages, limit = 40) {
  const recent = messages.slice(-limit);
  const start = recent.findIndex((m) => m.role === "user");
  return start < 0 ? [] : recent.slice(start);
}

/** Liest eine Zeile des Messages-API-Streams. Unbekanntes ergibt null. */
export function parseStreamLine(line) {
  if (!line.startsWith("data:")) return null;
  let data;
  try { data = JSON.parse(line.slice(5)); } catch { return null; }
  if (data.type === "content_block_delta" && data.delta?.type === "text_delta") return { text: data.delta.text };
  if (data.type === "message_delta" && data.delta?.stop_reason === "refusal") return { error: "refused" };
  if (data.type === "message_stop") return { done: true };
  if (data.type === "error") return { error: errorKind(500, data.error?.type) };
  return null;
}

export function errorKind(status, type) {
  if (status === 401 || type === "authentication_error") return "invalidKey";
  if (status === 402 || type === "billing_error") return "billing";
  if (status === 429 || type === "rate_limit_error") return "rateLimited";
  if (status === 529 || type === "overloaded_error") return "overloaded";
  return status >= 500 ? "server" : "rejected";
}

export const ERROR_TEXT = {
  invalidKey: "Der API-Schlüssel wird nicht akzeptiert. Bitte prüfe ihn in den Einstellungen.",
  billing: "Das API-Guthaben reicht nicht aus.",
  rateLimited: "Das Anfragelimit ist erreicht. Bitte versuche es gleich noch einmal.",
  overloaded: "Der KI-Dienst ist gerade überlastet. Bitte versuche es gleich noch einmal.",
  server: "Der KI-Dienst hat einen Fehler gemeldet.",
  rejected: "Der KI-Dienst hat die Anfrage abgelehnt.",
  refused: "Dabei kann ich nicht helfen.",
  network: "Die Internetverbindung ist unterbrochen. Bitte frag mich noch einmal.",
};
