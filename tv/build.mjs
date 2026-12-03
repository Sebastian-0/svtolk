import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const out = "dist";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  minify: true,
  sourcemap: false,
  format: "iife",
  // Tizen 7 (Samsung 2023 TVs) runs a Chromium 94 based engine.
  target: ["chrome94"],
  outfile: `${out}/app.js`,
});

cpSync("static", out, { recursive: true });
cpSync("tizen/config.xml", `${out}/config.xml`);
cpSync("tizen/icon.png", `${out}/icon.png`);
console.log(`built ${out}/`);
