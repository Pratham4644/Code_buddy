import { Avatar } from "./avatar.js";
import { Speaker } from "./speaker.js";

const DEFAULTS = {
  backendUrl: "http://127.0.0.1:8765",
  lang: "mr-en",
  vrmUrl: "",
  shareContext: true,
  shareScreen: false,
  shareCamera: false,
  shareMood: false,
  voice: true,
};

const MOOD_INTERVAL_MS = 3 * 60 * 1000;

const QUICK_ASKS = [
  ["💡 Explain my code", "Explain what my code does, step by step."],
  ["🐞 Why this error?", "Why am I getting this error? Give me a hint to fix it."],
  ["🧭 Give a hint", "Give me a small hint for my next step, not the full answer."],
  ["🎯 Quiz me", "Ask me one short quiz question about this code to test my understanding."],
];

const STATUS_TEXT = {
  idle: "Ready",
  listening: "🎤 Listening… बोला",
  thinking: "🤔 Thinking…",
  speaking: "🗣 Speaking (click me to stop)",
};

const TEMPLATE = `
<div class="cs-app">
  <header class="cs-header">
    <div class="cs-title"><span class="cs-dot" data-ref="dot"></span>CodeSahayak</div>
    <div class="cs-header-actions">
      <select data-ref="lang" title="Language">
        <option value="mr-en">मराठी + English</option>
        <option value="hi-en">हिंदी + English</option>
        <option value="en">English</option>
      </select>
      <button class="cs-icon" data-ref="settingsBtn" title="Settings">⚙</button>
    </div>
  </header>
  <div class="cs-stage" data-ref="stage" title="Click to stop speaking">
    <img class="cs-cam" data-ref="cam" alt="" hidden>
    <div class="cs-avatar" data-ref="avatar"></div>
    <div class="cs-status" data-ref="status">Ready</div>
    <div class="cs-subtitle" data-ref="subtitle"></div>
  </div>
  <div class="cs-senses">
    <button class="cs-chip" data-sense="shareContext" title="Share your open code / current web page">👁 Code / page</button>
    <button class="cs-chip" data-sense="shareScreen" title="Send a screenshot with each question">🖥 Screen</button>
    <button class="cs-chip" data-sense="shareCamera" title="AR mode: live webcam behind Sahayak (only shown here, not sent to the AI)">📷 Camera AR</button>
    <button class="cs-chip" data-sense="shareMood" title="Limited: sends one webcam photo at most every 3 minutes so Sahayak can read your mood">🙂 Mood (limited)</button>
    <button class="cs-chip" data-sense="voice" title="Speak replies aloud">🔊 Voice</button>
  </div>
  <div class="cs-log" data-ref="log"></div>
  <div class="cs-quick" data-ref="quick"></div>
  <form class="cs-input" data-ref="form">
    <button type="button" class="cs-mic" data-ref="mic" title="Talk to Sahayak">🎤</button>
    <textarea data-ref="input" rows="1" placeholder="Ask Sahayak… (Enter to send)"></textarea>
    <button type="submit" class="cs-send" data-ref="send" title="Send">➤</button>
  </form>
  <div class="cs-settings" data-ref="settings" hidden>
    <h3>Settings</h3>
    <label>Backend URL<input data-ref="backendUrl"></label>
    <label>3D avatar (.vrm URL, leave empty for the Sahayak bot)<input data-ref="vrmUrl" placeholder="https://…/avatar.vrm"></label>
    <label>…or load a .vrm file for this session<input type="file" accept=".vrm" data-ref="vrmFile"></label>
    <div class="cs-row">
      <button type="button" data-ref="saveSettings">Save</button>
      <button type="button" data-ref="closeSettings">Close</button>
    </div>
  </div>
</div>`;

function esc(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function renderMarkdown(text) {
  const parts = text.split(/```(\w*)\n?([\s\S]*?)```/g);
  let html = "";
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) {
      html += esc(parts[i])
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
        .replace(/\n/g, "<br>");
    } else if (i % 3 === 2) {
      html += `<pre><code>${esc(parts[i])}</code></pre>`;
    }
  }
  return html;
}

/**
 * host: {
 *   kind: "vscode" | "chrome",
 *   loadSettings(): Promise<object>, saveSettings(obj): Promise<void>,
 *   getContext(): Promise<object|null>,         // open code or current page
 *   captureScreen?(): Promise<string|null>,     // base64 jpeg; defaults to backend desktop screenshot
 *   onCommand(cb): void,                        // cb({action: "ask", text})
 * }
 */
export async function createTutor(root, host) {
  root.innerHTML = TEMPLATE;
  const $ = {};
  root.querySelectorAll("[data-ref]").forEach((el) => ($[el.dataset.ref] = el));

  const settings = { ...DEFAULTS, ...((await host.loadSettings()) || {}) };
  const history = [];
  let busy = false;
  let online = false;
  let lastMoodAt = 0;

  const avatar = new Avatar($.avatar);
  const speaker = new Speaker();
  avatar.setLevelSource(() => speaker.level());

  const api = (path) => settings.backendUrl.replace(/\/$/, "") + path;

  async function postJSON(path, body) {
    const r = await fetch(api(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail || `HTTP ${r.status}`);
    return r;
  }

  function setState(state, text) {
    avatar.setState(state);
    $.status.textContent = text || STATUS_TEXT[state];
    $.mic.classList.toggle("active", state === "listening");
  }

  function addMessage(role, text) {
    const el = document.createElement("div");
    el.className = `cs-msg cs-${role}`;
    el.innerHTML = renderMarkdown(text);
    $.log.appendChild(el);
    $.log.scrollTop = $.log.scrollHeight;
    return el;
  }

  function renderSenses() {
    root.querySelectorAll("[data-sense]").forEach((chip) => {
      chip.classList.toggle("on", !!settings[chip.dataset.sense]);
    });
    $.cam.hidden = !settings.shareCamera;
    $.stage.classList.toggle("ar", settings.shareCamera);
    const camSrc = settings.shareCamera ? api("/camera/stream") : "";
    if ($.cam.getAttribute("src") !== camSrc) {
      if (camSrc) $.cam.src = camSrc;
      else $.cam.removeAttribute("src");
    }
  }

  async function saveSettings() {
    await host.saveSettings({ ...settings });
  }

  async function applyAvatar() {
    if (!settings.vrmUrl) return avatar.unloadVRM();
    try {
      setState("thinking", "Loading 3D avatar…");
      await avatar.loadVRM(settings.vrmUrl);
    } catch (e) {
      addMessage("system", `Could not load the VRM avatar: ${e.message}. Using the Sahayak bot instead.`);
      avatar.unloadVRM();
    } finally {
      setState("idle");
    }
  }

  async function checkHealth() {
    try {
      const r = await fetch(api("/health"));
      const h = await r.json();
      online = true;
      $.dot.className = `cs-dot ${h.llm ? "ok" : "warn"}`;
      $.dot.title = h.llm ? `Backend online · model ${h.model}` : `Backend online, but the AI model (${h.model}) is not reachable`;
    } catch {
      online = false;
      $.dot.className = "cs-dot bad";
      $.dot.title = "Backend offline. Start it with backend/start.ps1";
    }
  }

  async function grabImages() {
    const images = [];
    const jobs = [];
    if (settings.shareScreen) {
      jobs.push(
        (host.captureScreen ? host.captureScreen() : fetch(api("/see/screen")).then((r) => r.json()).then((j) => j.image))
          .then((data) => data && images.push({ kind: "screen", data }))
          .catch(() => addMessage("system", "Could not take a screenshot."))
      );
    }
    if (settings.shareMood && Date.now() - lastMoodAt > MOOD_INTERVAL_MS) {
      jobs.push(
        fetch(api("/see/camera"))
          .then((r) => (r.ok ? r.json() : Promise.reject()))
          .then((j) => {
            images.push({ kind: "camera", data: j.image });
            lastMoodAt = Date.now();
          })
          .catch(() => addMessage("system", "Could not read the webcam."))
      );
    }
    await Promise.all(jobs);
    return images;
  }

  async function say(text) {
    if (!settings.voice || !text) return;
    setState("speaking");
    $.subtitle.textContent = text;
    $.subtitle.classList.add("show");
    try {
      const r = await postJSON("/speak", { text, lang: settings.lang });
      await speaker.playBlob(await r.blob());
    } catch {
      await speaker.speakFallback(text, settings.lang);
    }
    $.subtitle.classList.remove("show");
  }

  async function send(text) {
    text = (text || "").trim();
    if (!text || busy) return;
    busy = true;
    speaker.unlock();
    speaker.stop();
    $.input.value = "";
    addMessage("user", text);
    setState("thinking");

    try {
      const [context, images] = await Promise.all([
        settings.shareContext ? host.getContext().catch(() => null) : null,
        grabImages(),
      ]);
      const r = await postJSON("/chat", { message: text, history, context, images, lang: settings.lang });
      const { reply, emotion, speech, vision_skipped } = await r.json();
      history.push({ role: "user", content: text }, { role: "assistant", content: reply });
      avatar.setEmotion(emotion);
      addMessage("tutor", reply);
      if (vision_skipped) {
        addMessage("system", "Free vision models were busy, so I answered without the picture.");
        if (images.some((i) => i.kind === "camera")) lastMoodAt = 0;
      }
      await say(speech);
    } catch (e) {
      avatar.setEmotion("concerned");
      addMessage("system", online ? `Error: ${e.message}` : "I can't reach my brain (backend). Start it with backend/start.ps1, then try again.");
    } finally {
      busy = false;
      setState("idle");
    }
  }

  async function listen() {
    if (busy) return;
    speaker.unlock();
    speaker.stop();
    busy = true;
    setState("listening");
    try {
      const r = await postJSON("/listen", { max_seconds: 15 });
      const { text } = await r.json();
      busy = false;
      if (text) await send(text);
      else setState("idle", "I didn't hear anything. Try again 🎤");
    } catch (e) {
      busy = false;
      setState("idle");
      addMessage("system", `Microphone: ${e.message}`);
    }
  }

  QUICK_ASKS.forEach(([label, prompt]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = () => send(prompt);
    $.quick.appendChild(b);
  });

  root.querySelectorAll("[data-sense]").forEach((chip) => {
    chip.onclick = () => {
      settings[chip.dataset.sense] = !settings[chip.dataset.sense];
      renderSenses();
      saveSettings();
    };
  });

  $.form.onsubmit = (e) => {
    e.preventDefault();
    send($.input.value);
  };
  $.input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send($.input.value);
    }
  };
  $.mic.onclick = listen;
  $.stage.onclick = () => speaker.stop();
  $.lang.value = settings.lang;
  $.lang.onchange = () => {
    settings.lang = $.lang.value;
    saveSettings();
  };

  $.settingsBtn.onclick = () => {
    $.backendUrl.value = settings.backendUrl;
    $.vrmUrl.value = settings.vrmUrl;
    $.settings.hidden = false;
  };
  $.closeSettings.onclick = () => ($.settings.hidden = true);
  $.saveSettings.onclick = async () => {
    const vrmChanged = settings.vrmUrl !== $.vrmUrl.value.trim();
    settings.backendUrl = $.backendUrl.value.trim() || DEFAULTS.backendUrl;
    settings.vrmUrl = $.vrmUrl.value.trim();
    $.settings.hidden = true;
    await saveSettings();
    renderSenses();
    checkHealth();
    if (vrmChanged) applyAvatar();
  };
  $.vrmFile.onchange = async () => {
    const file = $.vrmFile.files[0];
    if (!file) return;
    $.settings.hidden = true;
    try {
      await avatar.loadVRM(URL.createObjectURL(file));
    } catch (e) {
      addMessage("system", `Could not load ${file.name}: ${e.message}`);
    }
  };

  host.onCommand?.((cmd) => {
    if (cmd.action === "ask") send(cmd.text);
  });

  renderSenses();
  setState("idle");
  await checkHealth();
  setInterval(checkHealth, 10000);
  if (settings.vrmUrl) applyAvatar();
  addMessage(
    "tutor",
    "नमस्कार! मी **Sahayak**, तुझा coding tutor. मला तुझा code दिसतो, मी ऐकू शकतो आणि बोलू शकतो. 🎤 दाबून बोल किंवा खाली type कर!"
  );
}
