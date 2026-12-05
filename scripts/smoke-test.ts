/**
 * Pack the library, install the tarball into a fresh project and use it the way a
 * consumer would: ESM import, CJS require, the /core entry point, the TypeScript types
 * and the CLI binary. Run it after `npm run build`.
 *
 *   node scripts/smoke-test.ts
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const fixture = join(root, "test/fixtures/legacy-2fa.png");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const sh = (cmd: string, args: string[], cwd: string): string =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", shell: process.platform === "win32" }).trim();

// `npm publish` silently "auto-corrects" (in fact removes) package.json fields it considers
// invalid, such as a bin path starting with "./". `npm pack` and publint don't do this, so run
// a publish dry run and fail on any correction, before a real release ships a broken package.
const publishCheck = spawnSync(npm, ["publish", "--dry-run", "--ignore-scripts"], {
  cwd: root,
  encoding: "utf8",
  shell: process.platform === "win32",
});
const publishOutput = `${publishCheck.stdout}${publishCheck.stderr}`;
if (/auto-corrected|invalid and removed/i.test(publishOutput)) {
  throw new Error(`npm publish would modify package.json:\n${publishOutput}`);
}
console.log("publish dry run: package.json needs no corrections");

const dir = mkdtempSync(join(tmpdir(), "image-to-totp-smoke-"));
try {
  // npm 11 prints an array of results; npm 12 prints an object keyed by package name.
  const packResult = JSON.parse(sh(npm, ["pack", "--json", "--pack-destination", dir], root));
  const [packed] = Array.isArray(packResult) ? packResult : Object.values(packResult);
  if (!packed?.filename)
    throw new Error(`Unexpected npm pack output: ${JSON.stringify(packResult)}`);
  console.log(`packed ${packed.filename} (${packed.files.length} files, ${packed.size} bytes)`);

  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "smoke", private: true }));
  sh(npm, ["install", "--no-audit", "--no-fund", join(dir, packed.filename), "typescript@^7"], dir);

  writeFileSync(
    join(dir, "esm.mjs"),
    `import { imageToTotp, generateTotp, parseUri } from "@thomaschaplin/image-to-totp";
import * as core from "@thomaschaplin/image-to-totp/core";
const code = await imageToTotp(${JSON.stringify(fixture)});
if (!/^\\d{6}$/.test(code)) throw new Error("bad code " + code);
const rfc = await generateTotp({ secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", digits: 8, timestamp: 59000 });
if (rfc !== "94287082") throw new Error("RFC vector failed: " + rfc);
if ("imageToTotp" in core) throw new Error("/core must not include image decoding");
if (parseUri("otpauth://totp/a?secret=JBSWY3DPEHPK3PXP").account !== "a") throw new Error("parseUri");
console.log("esm ok", code);`,
  );
  writeFileSync(
    join(dir, "cjs.cjs"),
    `const { imageToTotp, OtpError } = require("@thomaschaplin/image-to-totp");
const { generate } = require("@thomaschaplin/image-to-totp/core");
(async () => {
  const code = await imageToTotp(${JSON.stringify(fixture)});
  await imageToTotp("does-not-exist.png").then(
    () => { throw new Error("expected rejection"); },
    (e) => { if (!(e instanceof OtpError) || e.code !== "FILE_NOT_FOUND") throw e; },
  );
  console.log("cjs ok", code, await generate({ secret: "JBSWY3DPEHPK3PXP" }));
})().catch((e) => { console.error(e); process.exit(1); });`,
  );
  writeFileSync(
    join(dir, "types.ts"),
    `import { imageToTotp, type OtpAccount, type OtpErrorCode } from "@thomaschaplin/image-to-totp";
import { verify } from "@thomaschaplin/image-to-totp/core";
const code: Promise<string> = imageToTotp(new Uint8Array());
const account: OtpAccount = { type: "totp", issuer: "", account: "", secret: "A", algorithm: "SHA1", digits: 6, period: 30, counter: 0 };
const result: Promise<number | null> = verify(account, "123456");
const errorCode: OtpErrorCode = "NO_QR_CODE";
// @ts-expect-error -- unsupported algorithm
const bad: OtpAccount = { ...account, algorithm: "MD5" };
export { code, result, errorCode, bad };`,
  );
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "nodenext",
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: [],
      },
      files: ["types.ts"],
    }),
  );

  console.log(sh("node", ["esm.mjs"], dir));
  console.log(sh("node", ["cjs.cjs"], dir));
  sh(process.platform === "win32" ? "npx.cmd" : "npx", ["tsc", "-p", "."], dir);
  console.log("types ok");

  const bin = join(
    dir,
    "node_modules/.bin",
    process.platform === "win32" ? "image-to-totp.cmd" : "image-to-totp",
  );
  const cli = sh(bin, [fixture], dir);
  if (!/^\d{6}$/.test(cli)) throw new Error(`CLI printed ${cli}`);
  console.log("cli ok", cli);
  console.log("\nsmoke test passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
