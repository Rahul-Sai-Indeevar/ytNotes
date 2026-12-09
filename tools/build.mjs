import { build as esbuild } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const distRoot = join(root, "dist");
const watch = process.argv.includes("--watch");

const targets = {
  chrome: { target: ["chrome109"] },
  firefox: { target: ["firefox121"] },
};

rmSync(distRoot, { recursive: true, force: true });

for (const [browser, config] of Object.entries(targets)) {
  const outDir = join(distRoot, browser);
  mkdirSync(outDir, { recursive: true });

  copyStaticFiles(outDir, browser);
  writeManifest(outDir, browser);

  await bundle({
    entry: join(root, "src/content/index.js"),
    outfile: join(outDir, "content.js"),
    target: config.target,
    label: `${browser} content`,
  });

  await bundle({
    entry: join(root, "src/background/index.js"),
    outfile: join(outDir, "background.js"),
    target: config.target,
    label: `${browser} background`,
  });

  await bundle({
    entry: join(root, "src/options/options.js"),
    outfile: join(outDir, "options/options.js"),
    target: config.target,
    label: `${browser} options`,
  });

  console.log(`[build] ${browser} → ${outDir}`);
}

if (watch) {
  console.log("[build] watch mode is not implemented yet; re-run `npm run build` after source changes.");
}

function copyStaticFiles(outDir, browser) {
  const iconsDir = join(root, "src/assets/icons");
  if (!existsSync(iconsDir)) {
    throw new Error("Missing src/assets/icons. Run tools/make-icons.ps1 first.");
  }
  cpSync(iconsDir, join(outDir, "icons"), { recursive: true });
  cpSync(join(root, "src/options/options.html"), join(outDir, "options/options.html"));
  cpSync(join(root, "src/options/options.css"), join(outDir, "options/options.css"));

  // Keep a copy of the browser-specific manifest for debugging.
  cpSync(
    join(root, `src/manifest/${browser}.json`),
    join(outDir, `manifest.${browser}.json`),
  );
}

function writeManifest(outDir, browser) {
  const base = JSON.parse(readFileSync(join(root, "src/manifest/base.json"), "utf8"));
  const overlay = JSON.parse(readFileSync(join(root, `src/manifest/${browser}.json`), "utf8"));
  const manifest = {
    ...base,
    ...overlay,
    version: pkg.version,
  };
  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

async function bundle({ entry, outfile, target, label }) {
  try {
    await esbuild({
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: "iife",
      platform: "browser",
      target,
      sourcemap: true,
      minify: false,
      legalComments: "none",
      loader: { ".css": "text" },
      logLevel: "silent",
    });
  } catch (error) {
    console.error(`[build] failed: ${label}`);
    throw error;
  }
}
