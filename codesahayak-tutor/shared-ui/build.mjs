import { copyFile, mkdir } from "node:fs/promises";
import * as esbuild from "esbuild";

const targets = [
  { entry: "src/hosts/vscode.js", outdir: "../vscode-extension/media" },
  { entry: "src/hosts/chrome.js", outdir: "../chrome-extension/dist" },
  { entry: "src/hosts/preview.js", outdir: "." },
];

const watch = process.argv.includes("--watch");

for (const { entry, outdir } of targets) {
  await mkdir(outdir, { recursive: true });
  await copyFile("src/tutor.css", `${outdir}/tutor.css`);
  const options = {
    entryPoints: [entry],
    outfile: `${outdir}/tutor.js`,
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: !watch,
    sourcemap: watch,
    logLevel: "info",
  };
  if (watch) await (await esbuild.context(options)).watch();
  else await esbuild.build(options);
}
