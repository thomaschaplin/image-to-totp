import { defineConfig } from "tsdown";

const shared = {
  platform: "neutral",
  target: "node22",
  sourcemap: true,
  deps: { neverBundle: [/^node:/, "zxing-wasm"] },
} as const;

export default defineConfig([
  {
    ...shared,
    entry: { index: "src/index.ts", core: "src/core.ts" },
    format: ["esm", "cjs"],
    dts: true,
    shims: true,
  },
  {
    ...shared,
    entry: { cli: "src/cli.ts" },
    format: ["esm"],
    platform: "node",
    dts: false,
  },
]);
