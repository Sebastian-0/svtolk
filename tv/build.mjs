import { build } from "esbuild";
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";

const out = "dist";
// Replace only what the build makes: the Tizen VS Code extension keeps its project
// settings in this folder, and deleting the whole folder makes it forget the project.
const built = ["app.js", "config.xml", "icon.png", ...readdirSync("static")];
mkdirSync(out, { recursive: true });
for (const name of built) rmSync(`${out}/${name}`, { recursive: true, force: true });
for (const name of readdirSync(out)) if (name.endsWith(".wgt")) rmSync(`${out}/${name}`);

await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  minify: true,
  sourcemap: false,
  format: "iife",
  // Tizen 7 (Samsung 2023 TVs) runs a Chromium 94 based engine.
  target: ["chrome94"],
  outfile: `${out}/app.js`,
  define: { __PI_ADDRESS__: JSON.stringify(process.env.PI_ADDRESS ?? "") },
});

cpSync("static", out, { recursive: true });
cpSync("tizen/config.xml", `${out}/config.xml`);
cpSync("tizen/icon.png", `${out}/icon.png`);
console.log(`built ${out}/${process.env.PI_ADDRESS ? ` for the Pi at ${process.env.PI_ADDRESS}` : ""}`);
