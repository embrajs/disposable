import { pruneBranchesPlugin } from "@embra/esbuild-plugin-prune-branches";
import { defineConfig } from "export-size-svg";

import mangleCache from "./mangle-cache.json" with { type: "json" };

export default defineConfig({
  title: "@embra/disposable",
  out: "./docs/assets",
  esbuildOptions: {
    sourcesContent: false,
    define: {
      __DEV__: "false",
    },
    mangleProps: /[^_]_$/,
    mangleQuoted: true,
    mangleCache,
    plugins: [pruneBranchesPlugin({ __DEV__: false })],
  },
  svg: {
    cardWidth: 400,
    theme: {
      titleColor: "#fb4c1bf7",
      progressColor: "#fb4a1b",
      progressTrackColor: "#fb4c1b37",
    },
  },
  exports: [
    {
      title: "{ scope }",
      code: "export { scope } from './src'",
    },
    {
      title: "{ scopeOne, scopeSet, scopeMap }",
      code: "export { scopeOne, scopeSet, scopeMap } from './src'",
      externals: ["./utils.ts"],
    },
    {
      title: "{ dispose, isDisposable, toDisposable, timeout, interval }",
      code: "export { dispose, isDisposable, toDisposable, timeout, interval } from './src'",
    },
  ],
});
