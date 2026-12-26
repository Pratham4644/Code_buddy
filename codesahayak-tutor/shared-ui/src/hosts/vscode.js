import { createTutor } from "../tutor.js";

const vscode = acquireVsCodeApi();
const pending = new Map();
const commandHandlers = [];
let seq = 0;

window.addEventListener("message", (event) => {
  const msg = event.data;
  if (msg.type === "response") {
    pending.get(msg.id)?.(msg.data);
    pending.delete(msg.id);
  } else if (msg.type === "command") {
    commandHandlers.forEach((cb) => cb(msg));
  }
});

function request(type, payload) {
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    vscode.postMessage({ type, id, payload });
    setTimeout(() => {
      if (pending.delete(id)) resolve(null);
    }, 5000);
  });
}

createTutor(document.getElementById("root"), {
  kind: "vscode",
  loadSettings: () => request("loadSettings"),
  saveSettings: (settings) => request("saveSettings", settings),
  getContext: () => request("getContext"),
  onCommand: (cb) => {
    commandHandlers.push(cb);
    vscode.postMessage({ type: "ready" });
  },
});
