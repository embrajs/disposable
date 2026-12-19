import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pruneBranchesPlugin } from "@embra/esbuild-plugin-prune-branches";
import { build as buildDts } from "@hyrious/dts";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const outdir = join(root, "dist");
const entryPoints = {
  index: join(root, "src/index.ts"),
  debug: join(root, "src/debug/index.ts"),
};
const { name: packageName } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const cachePath = join(root, "mangle-cache.json");
const mangleCache: Record<string, string | false> = JSON.parse(await readFile(cachePath, "utf8"));
const minify = Boolean(process.env.MINIFY);
const agentRef = `Full usage guide and AI agent reference: \`../llms.txt\` (\`node_modules/${packageName}/llms.txt\`).`;
const jsBanner = `/** ${agentRef} */`;
const dtsBanner = `/**\n * ${agentRef}\n *\n * @packageDocumentation\n */\n`;

await rm(outdir, { recursive: true, force: true });

for (const [extension, isDev] of [
  [".mjs", false],
  [".dev.mjs", true],
] as const) {
  const result = await build({
    absWorkingDir: root,
    entryPoints,
    outdir,
    outExtension: { ".js": extension },
    banner: { js: jsBanner },
    bundle: true,
    format: "esm",
    platform: "neutral",
    packages: "external",
    external: [packageName],
    target: "esnext",
    treeShaking: true,
    define: { __DEV__: String(isDev) },
    minify: !isDev && minify,
    mangleProps: /[^_]_$/,
    mangleQuoted: true,
    mangleCache,
    plugins: [pruneBranchesPlugin({ __DEV__: isDev })],
    logLevel: "info",
  });

  Object.assign(mangleCache, result.mangleCache);
}

await buildDts({
  entryPoints,
  outdir,
  exclude: [packageName],
  outputOptions: {
    entryFileNames: "[name].d.mts",
    banner: dtsBanner,
  },
});

const prodBundle = await readFile(join(outdir, "index.mjs"), "utf8");
const devBundle = await readFile(join(outdir, "index.dev.mjs"), "utf8");
const debugProdBundle = await readFile(join(outdir, "debug.mjs"), "utf8");
const debugDevBundle = await readFile(join(outdir, "debug.dev.mjs"), "utf8");

for (const name of Object.keys(entryPoints)) {
  const dtsBundle = await readFile(join(outdir, `${name}.d.mts`), "utf8");
  assert(dtsBundle.startsWith(dtsBanner), `Missing agent banner in ${name}.d.mts`);
}
assert(prodBundle.startsWith(jsBanner), "Missing agent banner in index.mjs");
assert(devBundle.startsWith(jsBanner), "Missing agent banner in index.dev.mjs");
assert(debugProdBundle.startsWith(jsBanner), "Missing agent banner in debug.mjs");
assert(debugDevBundle.startsWith(jsBanner), "Missing agent banner in debug.dev.mjs");

assert(
  !/process\.env|__DEV__|registerDevScope|captureStack|getDevRegistry/.test(prodBundle),
  "Dev diagnostics leaked into index.mjs",
);
assert(!/process\.env|__DEV__/.test(devBundle), "Unresolved env token leaked into index.dev.mjs");
assert(devBundle.includes("Originally"), "Dev diagnostics missing from index.dev.mjs");
assert(!/process\.env|__DEV__|getDevRegistry/.test(debugProdBundle), "Dev diagnostics leaked into debug.mjs");
assert(!/process\.env|__DEV__/.test(debugDevBundle), "Unresolved env token leaked into debug.dev.mjs");

await writeFile(cachePath, `${JSON.stringify(mangleCache, null, 2)}\n`);
