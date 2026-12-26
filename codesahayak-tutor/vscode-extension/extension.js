const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MAX_CODE_CHARS = 15000;
const SEVERITY = ["error", "warning", "info", "hint"];

let lastEditor;

function editorContext() {
  const editor = lastEditor;
  if (!editor || editor.document.isClosed) return null;
  const doc = editor.document;
  const diagnostics = vscode.languages
    .getDiagnostics(doc.uri)
    .slice(0, 20)
    .map((d) => `Line ${d.range.start.line + 1}: [${SEVERITY[d.severity]}] ${d.message}`);
  return {
    file: vscode.workspace.asRelativePath(doc.uri),
    language: doc.languageId,
    code: doc.getText().slice(0, MAX_CODE_CHARS),
    selection: doc.getText(editor.selection),
    cursor_line: editor.selection.active.line + 1,
    diagnostics,
  };
}

class TutorViewProvider {
  constructor(context) {
    this.context = context;
    this.view = null;
    this.ready = false;
    this.queue = [];
  }

  resolveWebviewView(view) {
    this.view = view;
    this.ready = false;
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage((msg) => this.onMessage(msg));
    view.onDidDispose(() => {
      this.view = null;
      this.ready = false;
    });
  }

  async onMessage(msg) {
    const reply = (data) => this.view?.webview.postMessage({ type: "response", id: msg.id, data });
    switch (msg.type) {
      case "ready":
        this.ready = true;
        this.queue.splice(0).forEach((m) => this.view.webview.postMessage(m));
        break;
      case "loadSettings":
        reply(this.context.globalState.get("settings", {}));
        break;
      case "saveSettings":
        await this.context.globalState.update("settings", msg.payload);
        reply(true);
        break;
      case "getContext":
        reply(editorContext());
        break;
    }
  }

  async ask(text) {
    const msg = { type: "command", action: "ask", text };
    await vscode.commands.executeCommand("codesahayak.tutor.focus");
    if (this.view && this.ready) this.view.webview.postMessage(msg);
    else this.queue.push(msg);
  }

  html(webview, media) {
    const nonce = crypto.randomBytes(16).toString("base64");
    const asset = (f) => webview.asWebviewUri(vscode.Uri.joinPath(media, f));
    const local = "http://127.0.0.1:* http://localhost:*";
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} ${local} data: blob: https:`,
      `media-src ${local} data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `connect-src ${local} https: blob: data:`,
      `font-src ${webview.cspSource}`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${asset("tutor.css")}">
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${asset("tutor.js")}"></script>
</body>
</html>`;
  }
}

function backendFolder() {
  const configured = vscode.workspace.getConfiguration("codesahayak").get("backendPath");
  const candidates = [configured, path.join(__dirname, "..", "backend")].filter(Boolean);
  return candidates.find((p) => fs.existsSync(path.join(p, "start.ps1")));
}

function activate(context) {
  lastEditor = vscode.window.activeTextEditor;
  const provider = new TutorViewProvider(context);

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((e) => e && (lastEditor = e)),
    vscode.window.registerWebviewViewProvider("codesahayak.tutor", provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("codesahayak.open", () =>
      vscode.commands.executeCommand("codesahayak.tutor.focus")
    ),
    vscode.commands.registerCommand("codesahayak.explainSelection", () =>
      provider.ask("Explain this selected code to me, step by step.")
    ),
    vscode.commands.registerCommand("codesahayak.explainErrors", () =>
      provider.ask("Why am I getting these errors? Give me a hint to fix them.")
    ),
    vscode.commands.registerCommand("codesahayak.startBackend", async () => {
      const folder = backendFolder();
      if (!folder) {
        const pick = await vscode.window.showOpenDialog({
          canSelectFolders: true,
          openLabel: "Select CodeSahayak backend folder",
        });
        if (!pick) return;
        await vscode.workspace
          .getConfiguration("codesahayak")
          .update("backendPath", pick[0].fsPath, vscode.ConfigurationTarget.Global);
        return vscode.commands.executeCommand("codesahayak.startBackend");
      }
      const terminal = vscode.window.createTerminal({ name: "CodeSahayak Backend", cwd: folder });
      terminal.show();
      terminal.sendText("powershell -ExecutionPolicy Bypass -File .\\start.ps1");
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
