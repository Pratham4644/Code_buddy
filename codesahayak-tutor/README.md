# CodeSahayak 3D AI Tutor (VS Code + Chrome extensions)

A 3D tutor character that **sees** (your code, editor errors, the web page, your screen, your webcam),
**listens** (microphone, Marathi/Hindi/English) and **speaks** (lip-synced Indian neural voices).
Everything is free: OpenRouter free vision models (Gemma 4), faster-whisper, edge-tts, three.js + three-vrm.

```
codesahayak-tutor/
├── backend/            Python FastAPI "brain": AI, mic, webcam, screenshots, voice  (http://127.0.0.1:8765)
├── shared-ui/          3D avatar + chat panel shared by both extensions (three.js, three-vrm, esbuild)
├── vscode-extension/   VS Code / Cursor extension (sidebar panel)
└── chrome-extension/   Chrome side-panel extension
```

## Run it

1. **AI key** (once): create a free key at https://openrouter.ai/keys and paste it into `backend\.env` as `LLM_API_KEY`.
2. **Backend**: `powershell -ExecutionPolicy Bypass -File backend\start.ps1`
   (first run creates `.venv` and installs packages; the Whisper speech model downloads on first start).
   In VS Code / Cursor you can also run the command **CodeSahayak: Start Backend**.
3. **VS Code / Cursor**: install `vscode-extension\codesahayak-tutor.vsix`
   (Extensions → `...` → Install from VSIX), then click the robot icon in the activity bar.
4. **Chrome**: open `chrome://extensions`, enable Developer mode, **Load unpacked** → select `chrome-extension\`.
   Click the extension icon (or Alt+Shift+S) to open the side panel. Right-click selected text → "Ask Sahayak about this".

## Using the tutor

| Chip | What Sahayak gets |
|------|-------------------|
| 👁 Code / page | Open file with line numbers, selection and errors (VS Code), or page text, selection and code editors such as LeetCode (Chrome) |
| 🖥 Screen | A screenshot with every question (desktop in VS Code, current tab in Chrome) |
| 📷 Camera AR | Live webcam behind the 3D character (shown only in the panel, never sent to the AI) |
| 🙂 Mood (limited) | One webcam photo at most every 3 minutes, so it can react if you look confused or tired |
| 🔊 Voice | Replies are spoken aloud with lip-sync |

Press 🎤 and talk: recording stops automatically when you stop speaking. Click the character to stop it talking.
VS Code shortcuts: select code → `Ctrl+Alt+E`, or right-click → **CodeSahayak: Explain Selected Code**.

**Custom 3D avatar:** ⚙ Settings → paste a `.vrm` URL or load a `.vrm` file (for example from VRoid Hub or VRoid Studio).
Leave it empty to use the built-in Sahayak robot.

## Change the AI

Edit `backend\.env`. Any OpenAI-compatible endpoint works (OpenRouter, Gemini, Groq, or local Ollama for offline use).
`LLM_FALLBACK_MODELS` lists backup OpenRouter models used when the main free model is rate-limited.
Free OpenRouter models allow about 50 requests per day (1000 per day after a one-time $10 credit purchase).
`WHISPER_MODEL=base` makes listening faster on a slow PC.

## Develop

```
cd shared-ui
npm install
npm run build        # rebuilds both extensions' tutor.js / tutor.css
npm run watch        # rebuild on change
cd ..\vscode-extension
node ..\shared-ui\node_modules\@vscode\vsce\vsce package --skip-license -o codesahayak-tutor.vsix
```
