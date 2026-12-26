const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const TURN_PAUSE = 1200;

export const isSupported = Boolean(Recognition && globalThis.speechSynthesis);

/** Hört zu, bis eine Sprechpause das Ende der Äußerung anzeigt. */
export class Listener {
  #recognition = null;
  #timer = null;

  /** Rückrufe: onStart(), onText(text), onTurn(text), onEnd(fehlercode | null) ohne erkannten Text. */
  start({ onStart, onText, onTurn, onEnd }) {
    this.stop();
    const recognition = new Recognition();
    this.#recognition = recognition;
    recognition.lang = "de-DE";
    recognition.continuous = true;
    recognition.interimResults = true;
    let text = "";
    let errorCode = null;
    const isCurrent = () => this.#recognition === recognition;
    const finishTurn = () => {
      if (!isCurrent()) return;
      this.stop();
      onTurn(text);
    };

    recognition.onstart = () => isCurrent() && onStart();
    recognition.onresult = (event) => {
      if (!isCurrent()) return;
      const heard = Array.from(event.results, (r) => r[0].transcript.trim()).filter(Boolean).join(" ");
      if (!heard || heard === text) return;
      text = heard;
      onText(text);
      clearTimeout(this.#timer);
      this.#timer = setTimeout(finishTurn, TURN_PAUSE);
    };
    recognition.onerror = (event) => { errorCode = event.error; };
    recognition.onend = () => {
      if (!isCurrent()) return;
      if (text) return finishTurn();
      this.stop();
      onEnd(errorCode);
    };
    try {
      recognition.start();
    } catch {
      this.stop();
      onEnd("start-failed");
    }
  }

  stop() {
    clearTimeout(this.#timer);
    const recognition = this.#recognition;
    this.#recognition = null;
    recognition?.abort();
  }
}

/** Liest Sätze nacheinander vor. */
export class Speaker {
  #pending = new Set();
  #inputDone = false;
  #watchdog = null;

  /** `onBlocked`: Safari erlaubt die Tonausgabe erst nach einem Tippen. */
  constructor({ onDone, onBlocked }) {
    this.onDone = onDone;
    this.onBlocked = onBlocked;
  }

  /** Innerhalb eines Tippens aufrufen, damit Safari die Sprachausgabe freigibt. */
  unlock() {
    const silent = new SpeechSynthesisUtterance(" ");
    silent.volume = 0;
    speechSynthesis.speak(silent);
  }

  say(text) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "de-DE";
    const voice = speechSynthesis.getVoices().find((v) => v.lang === "de-DE" && v.default)
      ?? speechSynthesis.getVoices().find((v) => v.lang === "de-DE");
    if (voice) utterance.voice = voice;

    utterance.onstart = () => clearTimeout(this.#watchdog);
    utterance.onend = () => this.#completed(utterance);
    utterance.onerror = (event) => {
      if (!this.#pending.has(utterance)) return;
      if (event.error === "not-allowed") return this.#blocked();
      this.#completed(utterance);
    };
    // Safari meldet eine gesperrte Tonausgabe nicht immer; ohne Start nach zwei Sekunden gilt sie als gesperrt.
    if (this.#pending.size === 0) {
      clearTimeout(this.#watchdog);
      this.#watchdog = setTimeout(() => this.#blocked(), 2000);
    }
    this.#pending.add(utterance);
    speechSynthesis.speak(utterance);
  }

  finishInput() {
    this.#inputDone = true;
    this.#check();
  }

  stop() {
    clearTimeout(this.#watchdog);
    this.#pending.clear();
    this.#inputDone = false;
    speechSynthesis.cancel();
  }

  #blocked() {
    this.stop();
    this.onBlocked();
  }

  #completed(utterance) {
    if (this.#pending.delete(utterance)) this.#check();
  }

  #check() {
    if (!this.#inputDone || this.#pending.size) return;
    clearTimeout(this.#watchdog);
    this.#inputDone = false;
    this.onDone();
  }
}
