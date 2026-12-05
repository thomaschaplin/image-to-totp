import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { type CliIo, HELP, runCli } from "../src/cli/run.ts";
import { buildMigrationUri, generate } from "../src/core.ts";
import { qrPng } from "./helpers/qr.ts";

const SECRET = "JBSWY3DPEHPK3PXP";
const URI = `otpauth://totp/ACME:alice?secret=${SECRET}&issuer=ACME`;
const T = Date.UTC(2030, 0, 1, 0, 0, 10); // 20 s left in the step
const ISO = new Date(T).toISOString();

const run = async (
  argv: string[],
  options: {
    stdin?: Array<Uint8Array | string>;
    isTTY?: boolean;
    now?: () => number;
    signal?: AbortSignal;
  } = {},
) => {
  let stdout = "";
  let stderr = "";
  const io: CliIo = {
    stdout: { write: (s: string) => (stdout += s), isTTY: options.isTTY ?? false },
    stderr: { write: (s: string) => (stderr += s) },
    stdin: (async function* () {
      yield* options.stdin ?? [];
    })(),
    ...(options.now ? { now: options.now } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const code = await runCli(argv, io);
  return { code, stdout, stderr };
};

let dir: string;
let pngPath: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "image-to-totp-cli-"));
  pngPath = join(dir, "qr.png");
  await writeFile(pngPath, await qrPng(URI));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("cli: basics", () => {
  it("prints help and the version", async () => {
    expect(await run(["--help"])).toMatchObject({ code: 0, stdout: HELP });
    expect(await run(["-V"])).toMatchObject({ code: 0, stdout: `${pkg.version}\n` });
  });

  it("prints just the code for a single account (pipe-friendly)", async () => {
    const expected = await generate(URI, { timestamp: T });
    expect(await run([pngPath, "--time", ISO])).toEqual({
      code: 0,
      stdout: `${expected}\n`,
      stderr: "",
    });
    expect(await run([URI, "-t", String(T)])).toMatchObject({ stdout: `${expected}\n` });
    expect((await run([URI])).stdout).toMatch(/^\d{6}\n$/);
  });

  it("labels codes when there are several accounts", async () => {
    const other = "otpauth://totp/bob?secret=GEZDGNBVGY3TQOJQ";
    const unnamed = "otpauth://totp/?secret=GEZDGNBVGY3TQOJQ";
    const solo = "otpauth://totp/?secret=GEZDGNBVGY3TQOJQ&issuer=Solo";
    const { stdout } = await run([URI, other, unnamed, solo, "-t", ISO]);
    expect(
      stdout
        .trim()
        .split("\n")
        .map((l) => l.replace(/\d{6}$/, "N")),
    ).toEqual(["ACME (alice): N", "bob: N", "(unnamed): N", "Solo: N"]);
  });

  it("expands Google Authenticator exports", async () => {
    const exported = buildMigrationUri([
      { issuer: "A", account: "1", secret: SECRET },
      { account: "2", secret: SECRET },
    ]);
    const { stdout } = await run([exported, "-t", ISO]);
    expect(stdout).toMatch(/^A \(1\): \d{6}\n2: \d{6}\n$/);
  });

  it("generates HOTP codes from the URI counter", async () => {
    const hotp = "otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&counter=1";
    expect(await run([hotp])).toMatchObject({ stdout: "287082\n" });
  });
});

describe("cli: stdin", () => {
  it("reads image bytes from stdin", async () => {
    const png = await qrPng(URI);
    const expected = await generate(URI, { timestamp: T });
    const chunks = [png.subarray(0, 100), png.subarray(100)];
    expect(await run(["-", "-t", ISO], { stdin: chunks })).toMatchObject({
      code: 0,
      stdout: `${expected}\n`,
    });
  });

  it("reads a URI from stdin", async () => {
    const expected = await generate(URI, { timestamp: T });
    expect(await run(["-", "-t", ISO], { stdin: [`${URI}\n`] })).toMatchObject({
      stdout: `${expected}\n`,
    });
  });
});

describe("cli: output modes", () => {
  it("--json hides the secret by default", async () => {
    const { stdout, code } = await run([URI, "--json", "-t", ISO]);
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed).toEqual({
      type: "totp",
      issuer: "ACME",
      account: "alice",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      counter: 0,
      code: await generate(URI, { timestamp: T }),
      remaining: 20,
    });
    expect(stdout).not.toContain(SECRET);
  });

  it("--json --show-secret includes it, and lists several accounts as an array", async () => {
    const { stdout } = await run([URI, URI, "--json", "--show-secret", "-t", ISO]);
    const parsed = JSON.parse(stdout);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].secret).toBe(SECRET);
  });

  it("--json leaves out remaining for HOTP", async () => {
    const { stdout } = await run(["otpauth://hotp/x?secret=GEZDGNBV&counter=0", "-j"]);
    expect(JSON.parse(stdout)).not.toHaveProperty("remaining");
  });

  it("--uri prints the normalised URI", async () => {
    const { stdout } = await run([pngPath, "--uri"]);
    expect(stdout).toBe(`${URI}\n`);
  });
});

describe("cli: --verify", () => {
  it("exits 0 for a valid code and 1 for an invalid one", async () => {
    const code = await generate(URI, { timestamp: T });
    expect(await run([URI, "--verify", code, "-t", ISO])).toMatchObject({
      code: 0,
      stdout: "valid (offset 0)\n",
    });
    expect(await run([URI, "--verify", "000000", "-t", ISO, "--window", "0"])).toMatchObject({
      code: 1,
      stdout: "invalid\n",
    });
    expect(await run([URI, "--verify", code, "-t", ISO, "--json"])).toMatchObject({
      stdout: `${JSON.stringify({ valid: true, delta: 0 })}\n`,
    });
    expect((await run([URI, "--verify", "000000"])).code).toBeLessThanOrEqual(1);
  });

  it("needs exactly one account", async () => {
    expect(await run([URI, URI, "--verify", "123456"])).toMatchObject({ code: 2 });
  });
});

describe("cli: --fresh", () => {
  it("returns a code with enough time left", async () => {
    // 20 s left at T, so a 10 s minimum is satisfied immediately.
    const { stdout } = await run([URI, "--fresh", "10"], { now: () => T });
    expect(stdout).toBe(`${await generate(URI, { timestamp: T })}\n`);
  });

  it("ignores --fresh for HOTP", async () => {
    expect(
      await run(["otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&counter=0", "-f", "5"]),
    ).toMatchObject({
      stdout: "755224\n",
    });
  });
});

describe("cli: --watch", () => {
  it("prints a line per new code when stdout is not a TTY, until aborted", async () => {
    const controller = new AbortController();
    // Timestamps ending in 999 ms keep the watch loop's real per-second sleep to 1 ms.
    let clock = T + 999;
    const now = () => {
      const value = clock;
      clock += 15_000; // each tick jumps 15 s, so the code changes every other tick
      if (clock > T + 70_999) controller.abort();
      return value;
    };
    const { stdout, code } = await run([URI, "--watch"], { now, signal: controller.signal });
    expect(code).toBe(0);
    const lines = stdout.trim().split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[0]).toMatch(/^\d{6} {2}\(20s\)$/);
  });

  it("redraws in place on a TTY and labels several accounts", async () => {
    const controller = new AbortController();
    let ticks = 0;
    const now = () => {
      if (++ticks >= 2) controller.abort();
      return T + 999;
    };
    const { stdout } = await run([URI, "otpauth://totp/bob?secret=GEZDGNBV", "-w"], {
      isTTY: true,
      now,
      signal: controller.signal,
    });
    expect(stdout).toContain("\x1b[2KACME (alice): ");
    expect(stdout).toContain("\x1b[2A");
  });

  it("supports --json lines", async () => {
    const controller = new AbortController();
    const now = () => {
      controller.abort();
      return T + 999;
    };
    const { stdout } = await run([URI, "-w", "-j"], { now, signal: controller.signal });
    expect(JSON.parse(stdout.trim())).toMatchObject({ issuer: "ACME", remaining: 20 });
  });
});

describe("cli: errors", () => {
  it.each([
    [[], /Missing input/],
    [["--nope"], /Unknown option/],
    [[URI, "--uri", "--watch"], /cannot be combined/],
    [[URI, "--watch", "--time", ISO], /--watch cannot be combined/],
    [[URI, "--time", ISO, "--fresh", "5"], /--time and --fresh/],
    [[URI, "--time", "yesterday"], /Invalid --time/],
    [[URI, "--fresh", "-1"], /--fresh/],
    [[URI, "--fresh", "soon"], /--fresh expects/],
    [[URI, "--verify", "1", "--window", "x"], /--window expects/],
  ])("exits 2 for usage errors: %j", async (argv, message) => {
    const result = await run(argv);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(message);
  });

  it("exits 1 with the error code for library errors", async () => {
    const missing = await run([join(dir, "missing.png")]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toMatch(/^error \[FILE_NOT_FOUND\]/);

    const bad = await run(["otpauth://totp/x?secret=!!"]);
    expect(bad.stderr).toMatch(/^error \[INVALID_SECRET\]/);
  });

  it("exits 1 for unexpected errors", async () => {
    // Stdin that throws covers the generic (non-OtpError) error path.
    const io: CliIo = {
      stdout: { write: () => true },
      stderr: { write: (s: string) => (err += s) },
      stdin: (async function* () {
        yield "";
        throw new Error("stdin broke");
      })(),
    };
    let err = "";
    expect(await runCli(["-"], io)).toBe(1);
    expect(err).toBe("error: stdin broke\n");
  });
});
