import assert from "node:assert/strict";
import test from "node:test";
import { SentenceChunker, errorKind, parseStreamLine, trimHistory, voiceCommand } from "../logic.js";

const chunk = (...parts) => {
  const chunker = new SentenceChunker();
  return [...parts.flatMap((p) => chunker.push(p)), ...chunker.flush()];
};

test("trennt Sätze über Textstücke hinweg", () => {
  assert.deepEqual(chunk("Hal", "lo Welt", ". Wie geht", " es dir? Gut"), ["Hallo Welt.", "Wie geht es dir?", "Gut"]);
});
test("trennt nicht bei Abkürzungen, Daten und Zahlen", () => {
  const text = "Am 3. Mai kostet es ca. 3.50 Euro, z. B. im Laden.";
  assert.deepEqual(chunk(text), [text]);
});
test("entfernt Markdown und leere Zeilen", () => {
  assert.deepEqual(chunk("## Titel\n\n---\n**Fett** gesagt."), ["Titel", "Fett gesagt."]);
});
test("erkennt nur exakte Sprachbefehle", () => {
  assert.equal(voiceCommand("MEILO, stopp!"), "end");
  assert.equal(voiceCommand("Tschüss."), "end");
  assert.equal(voiceCommand("Neues Gespräch bitte"), "new");
  assert.equal(voiceCommand("Wie kann ich ein Gespräch beenden?"), null);
});
test("Verlauf beginnt nach dem Kürzen mit einer Nutzernachricht", () => {
  const m = ["user", "assistant", "user", "assistant"].map((role) => ({ role }));
  assert.deepEqual(trimHistory(m, 3).map((x) => x.role), ["user", "assistant"]);
});
test("liest Stream-Zeilen und Fehler", () => {
  assert.deepEqual(parseStreamLine('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}'), { text: "Hi" });
  assert.deepEqual(parseStreamLine('data: {"type":"error","error":{"type":"overloaded_error"}}'), { error: "overloaded" });
  assert.equal(parseStreamLine("event: ping"), null);
  assert.equal(errorKind(401), "invalidKey");
  assert.equal(errorKind(400), "rejected");
});
