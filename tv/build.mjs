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
  // Samsung 2021+ TVs run a Chromium 85–94 based engine.
  target: ["chrome85"],
  outfile: `${out}/app.js`,
});

cpSync("static", out, { recursive: true });
cpSync("tizen/config.xml", `${out}/config.xml`);
cpSync("tizen/icon.png", `${out}/icon.png`);
console.log(`built ${out}/`);
