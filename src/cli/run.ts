import { parseArgs } from "node:util";
import pkg from "../../package.json" with { type: "json" };
import { generate, parseAccounts, verify, waitForFreshTotp } from "../account.ts";
import { isOtpError } from "../errors.ts";
import { imageToAccounts } from "../image.ts";
import { timeRemaining } from "../otp.ts";
import type { OtpAccount } from "../types.ts";
import { buildUri, isOtpUri } from "../uri.ts";

const { version } = pkg;

export interface CliIo {
  stdout: { write(chunk: string): unknown; isTTY?: boolean };
  stderr: { write(chunk: string): unknown };
  stdin: AsyncIterable<Uint8Array | string>;
  /** Stops `--watch`. */
  signal?: AbortSignal;
  now?: () => number;
}

export const HELP: string = `image-to-totp ${version}
Turn 2FA QR codes into one-time passwords.

Usage:
  image-to-totp [options] <input...>

Inputs:
  <path>             A QR code image (PNG, JPEG, GIF, BMP, WebP)
  otpauth://...      An OTP URI (or a Google Authenticator otpauth-migration:// export)
  -                  Read an image from stdin

Options:
  -u, --uri            Print the decoded otpauth:// URI(s) instead of codes
  -j, --json           Print JSON (secrets are hidden unless --show-secret is set)
      --show-secret    Include secrets in --json output
  -w, --watch          Keep printing codes as they change (Ctrl+C to stop)
  -t, --time <time>    Generate the code for a given time (ISO 8601 or Unix ms)
  -f, --fresh <secs>   Wait until the code is valid for at least <secs> seconds
      --verify <code>  Check a code: exit code 0 if valid, 1 if not
      --window <n>     Steps of clock drift to allow with --verify (default 1)
  -h, --help           Show this help
  -V, --version        Show the version

Examples:
  image-to-totp qr.png
  image-to-totp "otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP"
  image-to-totp --json --watch qr.png
  pbpaste | image-to-totp -          # macOS clipboard (PNG data)
  CODE=$(image-to-totp --fresh 10 qr.png)

Exit codes: 0 success, 1 error or invalid code, 2 usage error.
`;

class UsageError extends Error {}

const readStdin = async (stdin: CliIo["stdin"]): Promise<Uint8Array> => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stdin)
    chunks.push(typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk);
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
};

const loadAccounts = async (input: string, io: CliIo): Promise<OtpAccount[]> => {
  if (isOtpUri(input)) return parseAccounts(input);
  if (input === "-") {
    const bytes = await readStdin(io.stdin);
    const text = new TextDecoder().decode(bytes.subarray(0, 4096)).trim();
    // Accept a piped URI as well as piped image bytes.
    return isOtpUri(text) ? parseAccounts(text) : imageToAccounts(bytes);
  }
  return imageToAccounts(input);
};

const parseTime = (raw: string): number => {
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (Number.isNaN(ms))
    throw new UsageError(
      `Invalid --time "${raw}". Use ISO 8601 (2030-01-01T00:00:00Z) or Unix milliseconds.`,
    );
  return ms;
};

const parseNumber = (name: string, raw: string): number => {
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n))
    throw new UsageError(`--${name} expects a non-negative integer, got "${raw}".`);
  return n;
};

const displayName = (a: OtpAccount): string =>
  a.issuer && a.account ? `${a.issuer} (${a.account})` : a.issuer || a.account || "(unnamed)";

const describe = async (
  a: OtpAccount,
  timestamp: number | undefined,
  showSecret: boolean,
  code?: string,
) => {
  const ts = timestamp ?? Date.now();
  const { secret, ...rest } = a;
  return {
    ...rest,
    ...(showSecret ? { secret } : {}),
    code: code ?? (await generate(a, { timestamp: ts })),
    ...(a.type === "hotp" ? {} : { remaining: timeRemaining({ period: a.period, timestamp: ts }) }),
  };
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

const watch = async (
  accounts: OtpAccount[],
  io: CliIo,
  json: boolean,
  showSecret: boolean,
): Promise<void> => {
  const now = io.now ?? Date.now;
  const last = new Map<OtpAccount, string>();
  const tty = !json && io.stdout.isTTY === true;
  while (!io.signal?.aborted) {
    const ts = now();
    const lines: string[] = [];
    let changed = false;
    for (const a of accounts) {
      const code = await generate(a, { timestamp: ts });
      if (last.get(a) !== code) changed = true;
      last.set(a, code);
      const remaining = timeRemaining({ period: a.period, timestamp: ts });
      lines.push(
        json
          ? JSON.stringify(await describe(a, ts, showSecret, code))
          : `${accounts.length > 1 ? `${displayName(a)}: ` : ""}${code}  (${remaining}s)`,
      );
    }
    if (tty) {
      // Redraw in place: move the cursor up over the previous block.
      io.stdout.write(`\x1b[2K${lines.join("\n\x1b[2K")}\n`);
      await sleep(1000 - (ts % 1000), io.signal);
      if (!io.signal?.aborted) io.stdout.write(`\x1b[${lines.length}A`);
    } else {
      if (changed) io.stdout.write(`${lines.join("\n")}\n`);
      await sleep(1000 - (ts % 1000), io.signal);
    }
  }
};

/**
 * Run the CLI. Returns the process exit code. All I/O goes through `io`, so it can be tested.
 */
export const runCli = async (argv: readonly string[], io: CliIo): Promise<number> => {
  let values: ReturnType<typeof parse>["values"];
  let positionals: string[];
  const parse = (args: string[]) =>
    parseArgs({
      args,
      allowPositionals: true,
      options: {
        uri: { type: "boolean", short: "u" },
        json: { type: "boolean", short: "j" },
        "show-secret": { type: "boolean" },
        watch: { type: "boolean", short: "w" },
        time: { type: "string", short: "t" },
        fresh: { type: "string", short: "f" },
        verify: { type: "string" },
        window: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "V" },
      },
    });
  try {
    ({ values, positionals } = parse([...argv]));
  } catch (error) {
    io.stderr.write(`error: ${(error as Error).message}\nRun "image-to-totp --help" for usage.\n`);
    return 2;
  }

  if (values.help) {
    io.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    io.stdout.write(`${version}\n`);
    return 0;
  }

  try {
    if (positionals.length === 0)
      throw new UsageError("Missing input: pass an image path, an otpauth:// URI, or - for stdin.");
    const exclusive = [values.uri, values.watch, values.verify !== undefined].filter(
      Boolean,
    ).length;
    if (exclusive > 1) throw new UsageError("--uri, --watch and --verify cannot be combined.");
    if (values.watch && (values.time || values.fresh))
      throw new UsageError("--watch cannot be combined with --time or --fresh.");
    if (values.time && values.fresh) throw new UsageError("--time and --fresh cannot be combined.");

    const timestamp = values.time === undefined ? undefined : parseTime(values.time);
    const fresh = values.fresh === undefined ? undefined : parseNumber("fresh", values.fresh);
    const window = values.window === undefined ? undefined : parseNumber("window", values.window);
    const showSecret = values["show-secret"] === true;

    const accounts: OtpAccount[] = [];
    for (const input of positionals) accounts.push(...(await loadAccounts(input, io)));

    if (values.uri) {
      io.stdout.write(`${accounts.map((a) => buildUri(a)).join("\n")}\n`);
      return 0;
    }

    if (values.verify !== undefined) {
      if (accounts.length !== 1) throw new UsageError("--verify needs exactly one account.");
      const [account] = accounts as [OtpAccount];
      const delta = await verify(account, values.verify, {
        ...(timestamp === undefined ? {} : { timestamp }),
        ...(window === undefined ? {} : { window }),
      });
      if (values.json) io.stdout.write(`${JSON.stringify({ valid: delta !== null, delta })}\n`);
      else io.stdout.write(delta === null ? "invalid\n" : `valid (offset ${delta})\n`);
      return delta === null ? 1 : 0;
    }

    if (values.watch) {
      await watch(accounts, io, values.json === true, showSecret);
      return 0;
    }

    const results = [];
    for (const a of accounts) {
      const code =
        fresh !== undefined && a.type !== "hotp"
          ? await waitForFreshTotp(a, { minRemaining: fresh, ...(io.now ? { now: io.now } : {}) })
          : await generate(a, timestamp === undefined ? {} : { timestamp });
      const ts = timestamp ?? (io.now ?? Date.now)();
      results.push({
        account: a,
        code,
        json: values.json ? await describe(a, ts, showSecret, code) : undefined,
      });
    }

    if (values.json) {
      const out = results.map((r) => r.json);
      io.stdout.write(`${JSON.stringify(out.length === 1 ? out[0] : out, null, 2)}\n`);
    } else if (results.length === 1) {
      io.stdout.write(`${results[0]?.code}\n`);
    } else {
      io.stdout.write(`${results.map((r) => `${displayName(r.account)}: ${r.code}`).join("\n")}\n`);
    }
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr.write(`error: ${error.message}\n`);
      return 2;
    }
    const prefix = isOtpError(error) ? `error [${error.code}]` : "error";
    io.stderr.write(`${prefix}: ${(error as Error).message}\n`);
    return 1;
  }
};
