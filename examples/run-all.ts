/**
 * Run every standalone example and fail if any of them fails. CI runs this after the
 * build; locally, run `npm run build && npm run examples`.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const dir = import.meta.dirname;
const files = readdirSync(dir)
  .filter((f) => /^\d\d-.*\.(ts|sh)$/.test(f))
  .sort();
let failed = 0;
for (const file of files) {
  if (file.endsWith(".sh") && process.platform === "win32") continue;
  console.log(`\n━━━ ${file} ━━━`);
  const [cmd, args] = file.endsWith(".sh")
    ? ["bash", [join(dir, file)]]
    : [process.execPath, [join(dir, file)]];
  const { status } = spawnSync(cmd, args, { stdio: "inherit" });
  if (status !== 0) {
    failed++;
    console.error(`✗ ${file} exited with ${status}`);
  }
}
console.log(failed ? `\n${failed} example(s) failed` : `\nall ${files.length} examples passed`);
process.exitCode = failed ? 1 : 0;
