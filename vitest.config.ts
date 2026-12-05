import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The bin shim is four lines of process wiring; CI runs the built binary instead.
      exclude: ["src/cli.ts"],
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: { lines: 100, functions: 100, branches: 97, statements: 99 },
    },
  },
});
