import { createTutor } from "../tutor.js";

const KEY = "codesahayak-preview-settings";
const commandHandlers = [];

createTutor(document.getElementById("root"), {
  kind: "preview",
  loadSettings: async () => JSON.parse(localStorage.getItem(KEY) || "null"),
  saveSettings: async (settings) => localStorage.setItem(KEY, JSON.stringify(settings)),
  getContext: async () => ({
    file: "preview.txt",
    language: "plaintext",
    code: "Open the CodeSahayak sidebar in Cursor to share real code. This window is a live preview of the tutor.",
    diagnostics: [],
  }),
  onCommand: (cb) => commandHandlers.push(cb),
});
