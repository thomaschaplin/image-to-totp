import { base32Encode, isBase32, normalizeBase32 } from "./base32.ts";
import { OtpError } from "./errors.ts";
import { parseMigrationUri } from "./migration.ts";
import {
  assertAlgorithm,
  assertInteger,
  generateHotp,
  generateTotp,
  verifyHotp,
  verifyTotp,
} from "./otp.ts";
import type { OtpAccount } from "./types.ts";
import { type OtpAccountInput, parseUri } from "./uri.ts";

/** Anything that identifies an account: an `otpauth://` URI, a parsed account, or partial options. */
export type AccountLike = string | OtpAccountInput;

/**
 * Parse the text from a QR code (or any OTP URI) into one or more accounts. A
 * Google Authenticator export (`otpauth-migration://`) can hold many accounts; an
 * `otpauth://` URI holds exactly one.
 */
export const parseAccounts = (uri: string): OtpAccount[] =>
  /^\s*otpauth-migration:/i.test(uri) ? parseMigrationUri(uri) : [parseUri(uri)];

/**
 * Turn any {@link AccountLike} into a complete, validated {@link OtpAccount}, filling in
 * defaults. Strings are parsed as URIs; for an export URI, the first account is used.
 */
export const toAccount = (input: AccountLike): OtpAccount => {
  if (typeof input === "string") {
    const [first] = parseAccounts(input);
    if (!first) throw new OtpError("INVALID_URI", "The URI does not contain any accounts.");
    return first;
  }
  const type = input.type ?? "totp";
  if (type !== "totp" && type !== "hotp" && type !== "steam") {
    throw new OtpError("UNSUPPORTED_TYPE", `Unsupported OTP type "${String(type)}".`);
  }
  const secret =
    typeof input.secret === "string" ? normalizeBase32(input.secret) : base32Encode(input.secret);
  if (!isBase32(secret)) {
    throw new OtpError("INVALID_SECRET", "Secret is empty or not valid Base32.");
  }
  return {
    type,
    issuer: input.issuer ?? "",
    account: input.account ?? "",
    secret,
    algorithm: assertAlgorithm(input.algorithm ?? "SHA1"),
    digits: type === "steam" ? 5 : assertInteger("digits", input.digits ?? 6, 1, 10),
    period: assertInteger("period", input.period ?? 30, 1, Number.MAX_SAFE_INTEGER),
    counter: assertInteger("counter", input.counter ?? 0, 0, Number.MAX_SAFE_INTEGER),
  };
};

export interface GenerateOptions {
  /** Unix time in ms (TOTP and Steam). Default `Date.now()`. */
  timestamp?: number;
  /** Overrides the account's counter (HOTP). */
  counter?: number;
}

/**
 * Generate the current code for any account type. This is the "do what I mean" entry
 * point: pass a URI, a parsed account or plain options.
 *
 * @example
 * await generate("otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP"); // "492039"
 * await generate({ secret: "JBSWY3DPEHPK3PXP", digits: 8 });
 * await generate(account, { timestamp: Date.now() + 30_000 }); // the next code
 */
export const generate = async (
  input: AccountLike,
  options: GenerateOptions = {},
): Promise<string> => {
  const a = toAccount(input);
  if (a.type === "hotp") {
    return generateHotp({ ...a, counter: options.counter ?? a.counter });
  }
  return generateTotp({
    ...a,
    encoder: a.type === "steam" ? "steam" : "numeric",
    ...(options.timestamp === undefined ? {} : { timestamp: options.timestamp }),
  });
};

export interface AccountVerifyOptions extends GenerateOptions {
  /** TOTP: ±steps (default `1`). HOTP: look-ahead counters (default `0`). */
  window?: number;
}

/**
 * Check a code for any account type. Returns the matching offset, or `null` if there
 * was no match (see {@link verifyTotp} and {@link verifyHotp}).
 *
 * @example
 * if ((await verify(account, userInput)) === null) throw new Error("Wrong code");
 */
export const verify = async (
  input: AccountLike,
  token: string,
  options: AccountVerifyOptions = {},
): Promise<number | null> => {
  const a = toAccount(input);
  const window = options.window === undefined ? {} : { window: options.window };
  if (a.type === "hotp") {
    return verifyHotp({ ...a, ...window, token, counter: options.counter ?? a.counter });
  }
  return verifyTotp({
    ...a,
    ...window,
    token,
    encoder: a.type === "steam" ? "steam" : "numeric",
    ...(options.timestamp === undefined ? {} : { timestamp: options.timestamp }),
  });
};

export interface WaitForFreshOptions {
  /**
   * The minimum number of seconds the returned code must stay valid. Default `5`, which is
   * enough time for a browser test to type the code and submit it.
   */
  minRemaining?: number;
  /**
   * Codes not to return. Pass the codes you have already used, so a second login inside
   * the same 30 s window gets a new code, not one the server's replay protection rejects.
   */
  exclude?: string | readonly string[];
  /** Cancels the wait. The promise rejects with `OtpError` code `ABORTED`. */
  signal?: AbortSignal;
  /** The clock to use, mainly for tests. Default `Date.now`. */
  now?: () => number;
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new OtpError("ABORTED", "Waiting for a fresh code was aborted.", { cause: signal?.reason }),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/**
 * Resolve with a TOTP code that is guaranteed to:
 *
 * 1. stay valid for at least `minRemaining` seconds, and
 * 2. not be any of the `exclude`d codes.
 *
 * If the current code fails either check, it waits for the next time step. This removes
 * the two classic causes of flaky 2FA tests: a code that expires in flight, and a code
 * the server rejects because it was already used.
 *
 * @example
 * const first = await waitForFreshTotp(account);
 * // ... log in, log out ...
 * const second = await waitForFreshTotp(account, { exclude: first });
 */
export const waitForFreshTotp = async (
  input: AccountLike,
  options: WaitForFreshOptions = {},
): Promise<string> => {
  const a = toAccount(input);
  if (a.type === "hotp") {
    throw new OtpError("INVALID_PARAMETER", "waitForFreshTotp only supports time-based accounts.");
  }
  const minRemaining = options.minRemaining ?? 5;
  if (!(minRemaining >= 0 && minRemaining < a.period)) {
    throw new OtpError(
      "INVALID_PARAMETER",
      `minRemaining must be at least 0 and less than the period (${a.period}s); got ${minRemaining}.`,
    );
  }
  const exclude = new Set(
    typeof options.exclude === "string" ? [options.exclude] : (options.exclude ?? []),
  );
  const now = options.now ?? Date.now;
  const periodMs = a.period * 1000;

  // With a working clock, each excluded code costs at most one extra step, plus one step for
  // minRemaining. The cap guards against a clock that never advances.
  for (let attempt = 0; attempt < exclude.size + 3; attempt++) {
    if (options.signal?.aborted) {
      throw new OtpError("ABORTED", "Waiting for a fresh code was aborted.", {
        cause: options.signal.reason,
      });
    }
    const timestamp = now();
    const remainingMs = periodMs - (((timestamp % periodMs) + periodMs) % periodMs);
    if (remainingMs >= minRemaining * 1000) {
      const code = await generate(a, { timestamp });
      if (!exclude.has(code)) return code;
    }
    // Sleep until just past the step boundary.
    await sleep(remainingMs + 25, options.signal);
  }
  throw new OtpError(
    "INVALID_PARAMETER",
    "Could not find a fresh code; check the clock and the excluded codes.",
  );
};

/**
 * Generate a cryptographically random secret, encoded as Base32. The default 20 bytes
 * (160 bits) is the length RFC 4226 recommends.
 *
 * @example
 * const secret = generateSecret(); // "JBSWY3DPEHPK3PXP..." (32 characters)
 */
export const generateSecret = (bytes = 20): string => {
  assertInteger("secret length", bytes, 10, 128);
  return base32Encode(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));
};
