import { createTutor } from "../tutor.js";

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

/** Runs inside the web page: pulls out the title, selection, code editors and visible text. */
function readPage() {
  const pick = (sel) => [...document.querySelectorAll(sel)].map((el) => el.innerText).filter(Boolean);
  const editors = [
    ...pick(".monaco-editor .view-lines"),
    ...pick(".cm-content"),
    ...pick(".CodeMirror-code"),
    ...pick(".ace_text-layer"),
  ];
  const blocks = editors.length ? editors : pick("pre code, pre").slice(0, 3);
  return {
    page_title: document.title,
    page_url: location.href,
    selection: String(window.getSelection() || "").slice(0, 4000),
    code: blocks.join("\n\n").slice(0, 15000),
    page_text: (document.body?.innerText || "").slice(0, 6000),
  };
}

const commandHandlers = [];

async function takePendingAsk() {
  const { pendingAsk } = await chrome.storage.session.get("pendingAsk");
  if (!pendingAsk) return;
  await chrome.storage.session.remove("pendingAsk");
  commandHandlers.forEach((cb) => cb({ action: "ask", text: pendingAsk }));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.pendingAsk?.newValue) takePendingAsk();
});

createTutor(document.getElementById("root"), {
  kind: "chrome",
  loadSettings: async () => (await chrome.storage.local.get("settings")).settings,
  saveSettings: (settings) => chrome.storage.local.set({ settings }),
  getContext: async () => {
    const tab = await activeTab();
    if (!tab?.id) return null;
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
    return result?.result ?? null;
  },
  captureScreen: async () => {
    const tab = await activeTab();
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 70 });
    return dataUrl.split(",")[1];
  },
  onCommand: (cb) => {
    commandHandlers.push(cb);
    takePendingAsk();
  },
});
