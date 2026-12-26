const SPEECH_LANGS = { "mr-en": "mr-IN", "hi-en": "hi-IN", en: "en-IN" };

/** Plays tutor speech and exposes its loudness (0..1) so the avatar can lip-sync. */
export class Speaker {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.buf = null;
    this.audio = null;
    this.fallbackActive = false;
    this._stopCurrent = null;
  }

  unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.connect(this.ctx.destination);
      this.buf = new Uint8Array(this.analyser.fftSize);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
  }

  level() {
    if (this.fallbackActive) {
      const t = performance.now() / 1000;
      return 0.35 + 0.35 * Math.abs(Math.sin(t * 11)) * Math.abs(Math.sin(t * 3.7));
    }
    if (!this.analyser || !this.audio || this.audio.paused) return 0;
    this.analyser.getByteTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) {
      const x = (v - 128) / 128;
      sum += x * x;
    }
    return Math.min(1, Math.sqrt(sum / this.buf.length) * 4);
  }

  playBlob(blob) {
    this.stop();
    this.unlock();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    this.audio = audio;
    this.ctx.createMediaElementSource(audio).connect(this.analyser);
    return new Promise((resolve) => {
      const done = () => {
        URL.revokeObjectURL(url);
        if (this.audio === audio) this.audio = null;
        this._stopCurrent = null;
        resolve();
      };
      this._stopCurrent = () => {
        audio.pause();
        done();
      };
      audio.onended = done;
      audio.onerror = done;
      audio.play().catch(done);
    });
  }

  /** Browser speech synthesis, used when the backend voice is unavailable. */
  speakFallback(text, lang) {
    this.stop();
    if (!("speechSynthesis" in window)) return Promise.resolve();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = SPEECH_LANGS[lang] || "en-IN";
      const done = () => {
        this.fallbackActive = false;
        this._stopCurrent = null;
        resolve();
      };
      u.onend = done;
      u.onerror = done;
      this._stopCurrent = () => {
        speechSynthesis.cancel();
        done();
      };
      this.fallbackActive = true;
      speechSynthesis.speak(u);
    });
  }

  stop() {
    this._stopCurrent?.();
  }
}
