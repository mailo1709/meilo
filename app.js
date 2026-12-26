import { ClaudeError, streamReply } from "./claude.js";
import { ERROR_TEXT, SentenceChunker, trimHistory, voiceCommand } from "./logic.js";
import { Listener, Speaker, isSupported } from "./speech.js";

const IDLE_LIMIT = 5 * 60_000;
const $ = (id) => document.getElementById(id);
const store = {
  get key() { return localStorage.getItem("meilo.key"); },
  get model() { return localStorage.getItem("meilo.model") ?? "claude-opus-5-6"; },
  get history() {
    try { return JSON.parse(localStorage.getItem("meilo.history")) ?? []; } catch { return []; }
  },
  set history(messages) { localStorage.setItem("meilo.history", JSON.stringify(messages)); },
};

const VIEW = {
  idle: ["Bereit", "Tippen, um zu sprechen"],
  starting: ["Starte …", "Falls nichts passiert: einmal tippen"],
  listening: ["Ich höre zu", "Sprich einfach los"],
  thinking: ["Ich denke nach", "Tippen, um zu unterbrechen"],
  speaking: ["Ich antworte", "Tippen, um zu unterbrechen"],
  muted: ["Ton freigeben", "Einmal tippen, dann lese ich vor"],
  denied: ["Mikrofon nicht freigegeben", "Tippen und den Zugriff erlauben"],
  failed: ["Spracherkennung nicht verfügbar", "Tippen, um es erneut zu versuchen"],
  unsupported: ["Nicht unterstützt", "Bitte in Safari öffnen, nicht vom Home-Bildschirm"],
};

let state = "idle";
let history = trimHistory(store.history);
let reply = "";
let request = null;
let idleSince = 0;
let quickFailures = 0;
let endAfterSpeaking = false;
let wakeLock = null;

const listener = new Listener();
const speaker = new Speaker({
  onDone: () => (endAfterSpeaking ? stop() : setTimeout(() => state === "speaking" && listen(), 200)),
  onBlocked: () => setState("muted"),
});

function setState(next) {
  state = next;
  document.body.dataset.state = next;
  [$("title").textContent, $("hint").textContent] = VIEW[next];
  $("stop").hidden = !["listening", "thinking", "speaking", "muted"].includes(next);
}

function start() {
  if (!isSupported) return setState("unsupported");
  if (!store.key) return $("settings").showModal();
  $("error").textContent = "";
  idleSince = Date.now();
  quickFailures = 0;
  keepAwake();
  setState("starting");
  listen();
}

function stop() {
  cancelReply();
  listener.stop();
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  setState("idle");
}

function listen() {
  const startedAt = Date.now();
  let heard = false;
  listener.start({
    onStart: () => setState("listening"),
    onText: (text) => {
      if (!heard) $("reply").textContent = "";
      heard = true;
      $("question").textContent = text;
    },
    onTurn: (text) => {
      idleSince = Date.now();
      quickFailures = 0;
      handleTurn(text);
    },
    onEnd: (error) => {
      if (error === "not-allowed" || error === "service-not-allowed") {
        // Beim automatischen Start fehlt Safari oft nur das Tippen.
        return setState(state === "starting" ? "idle" : "denied");
      }
      // Stille beendet die Erkennung normal; mehrfaches sofortiges Ende ist ein echter Fehler.
      quickFailures = Date.now() - startedAt < 1000 ? quickFailures + 1 : 0;
      if (quickFailures >= 5) return setState("failed");
      if (Date.now() - idleSince > IDLE_LIMIT) return stop();
      setTimeout(() => (state === "listening" || state === "starting") && listen(), 200);
    },
  });
}

function handleTurn(text) {
  const command = voiceCommand(text);
  if (command === "end") return stop();
  if (command === "new") {
    clearHistory();
    setState("speaking");
    speaker.say("Neues Gespräch. Was gibt es?");
    return speaker.finishInput();
  }
  answer(text);
}

async function answer(question) {
  const controller = new AbortController();
  request = controller;
  reply = "";
  endAfterSpeaking = false;
  $("question").textContent = question;
  $("reply").textContent = $("error").textContent = "";
  setState("thinking");
  history = trimHistory([...history, { role: "user", content: question }]);

  const chunker = new SentenceChunker();
  const say = (sentence) => {
    // Bei gesperrtem Ton läuft die Antwort als Text weiter.
    if (state === "muted") return;
    setState("speaking");
    speaker.say(sentence);
  };
  try {
    const stream = streamReply({
      key: store.key, model: store.model, system: systemPrompt(), messages: history, signal: controller.signal,
    });
    for await (const text of stream) {
      if (controller.signal.aborted) return;
      reply += text;
      $("reply").textContent = reply;
      chunker.push(text).forEach(say);
    }
    chunker.flush().forEach(say);
  } catch (error) {
    if (controller.signal.aborted) return;
    const kind = error instanceof ClaudeError ? error.kind : "server";
    $("error").textContent = [ERROR_TEXT[kind], error.detail].filter(Boolean).join(" ");
    endAfterSpeaking = kind === "invalidKey" || kind === "billing";
    say(ERROR_TEXT[kind]);
  }
  recordReply();
  request = null;
  if (state === "thinking") listen();
  else if (state === "speaking") speaker.finishInput();
}

/** Nach der Tonfreigabe: liest die bisher nur angezeigte Antwort vor. Spätere Sätze folgen aus `answer`. */
function speakWaitingReply() {
  const chunker = new SentenceChunker();
  const sentences = chunker.push(reply || $("error").textContent);
  // Läuft die Antwort noch, liefert `answer` den angefangenen Satz selbst.
  if (!request) sentences.push(...chunker.flush());
  setState("speaking");
  sentences.forEach((sentence) => speaker.say(sentence));
  if (!request) speaker.finishInput();
}

function cancelReply() {
  request?.abort();
  request = null;
  speaker.stop();
  recordReply();
}

/** Übernimmt auch abgebrochene Antworten. Ohne Text wird die Frage verworfen. */
function recordReply() {
  if (history.at(-1)?.role !== "user") return;
  history = reply.trim() ? [...history, { role: "assistant", content: reply.trim() }] : history.slice(0, -1);
  store.history = history;
}

function clearHistory() {
  cancelReply();
  history = store.history = [];
  $("question").textContent = $("reply").textContent = "";
}

async function keepAwake() {
  // Sperrt sich der Bildschirm, hält iOS die Webseite an.
  try { wakeLock ??= await navigator.wakeLock?.request("screen"); } catch { /* z. B. im Stromsparmodus */ }
}

function systemPrompt() {
  const today = new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return `Du bist MEILO, ein persönlicher Sprachassistent auf dem iPhone. Heute ist ${today}.

Deine Antworten werden vorgelesen. Sprich natürlich und auf Deutsch, außer die Person möchte eine andere Sprache. Antworte in der Regel in ein bis drei Sätzen und nur auf Wunsch ausführlicher. Schreib reinen Fließtext ohne Listen, Überschriften, Emojis oder Links.

Die Eingaben stammen aus einer Spracherkennung und können Hörfehler enthalten. Erschließ das Gemeinte aus dem Zusammenhang und frag nur nach, wenn es wirklich unklar ist.

Du kannst derzeit nur sprechen. Du hast keinen Zugriff auf Internet, Kalender, Nachrichten, E-Mails, Kontakte, Erinnerungen, Standort oder andere Apps. Wenn etwas davon nötig wäre, sag das offen und behaupte nie, eine Aktion ausgeführt zu haben.`;
}

$("orb").addEventListener("click", () => {
  if (isSupported) speaker.unlock();
  if (state === "listening") return;
  if (state === "muted") return speakWaitingReply();
  if (state === "thinking" || state === "speaking") cancelReply();
  start();
});
$("stop").addEventListener("click", stop);
$("open-settings").addEventListener("click", () => {
  $("model").value = store.model;
  $("settings").showModal();
});
$("settings-form").addEventListener("submit", () => {
  const key = $("key").value.trim();
  if (key) localStorage.setItem("meilo.key", key);
  localStorage.setItem("meilo.model", $("model").value);
  $("key").value = "";
  if (isSupported) speaker.unlock();
  if (key) start();
});
$("delete-data").addEventListener("click", () => {
  if (!confirm("Schlüssel und Verlauf auf diesem iPhone löschen?")) return;
  stop();
  clearHistory();
  ["meilo.key", "meilo.model", "meilo.history"].forEach((name) => localStorage.removeItem(name));
  $("settings").close();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (state !== "idle") stop();
  } else if (store.key) {
    start();
  }
});

setState("idle");
if (!document.hidden) start();
