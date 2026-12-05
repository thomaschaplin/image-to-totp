import { base32Decode } from "./base32.ts";
import { OtpError } from "./errors.ts";
import type { HashAlgorithm, SecretInput } from "./types.ts";

const HASH_NAMES: Record<HashAlgorithm, string> = {
  SHA1: "SHA-1",
  SHA256: "SHA-256",
  SHA512: "SHA-512",
};

const STEAM_ALPHABET = "23456789BCDFGHJKMNPQRTVWXY";
const STEAM_DIGITS = 5;

/** How a code is rendered: decimal digits (standard) or the Steam Guard alphabet. */
export type CodeEncoder = "numeric" | "steam";

/** Options shared by HOTP and TOTP generation. */
export interface OtpOptions {
  /** The shared secret, as Base32 or raw bytes. */
  secret: SecretInput;
  /** Default `"SHA1"`. */
  algorithm?: HashAlgorithm;
  /** The code length, 1 to 10. Default `6`. Ignored when `encoder` is `"steam"`. */
  digits?: number;
  /** Default `"numeric"`. */
  encoder?: CodeEncoder;
}

export interface HotpOptions extends OtpOptions {
  /** The moving counter: a non-negative safe integer or a bigint. */
  counter: number | bigint;
}

export interface TotpOptions extends OtpOptions {
  /** The time step in seconds. Default `30`. */
  period?: number;
  /** Unix time in **milliseconds** to generate the code for. Default `Date.now()`. */
  timestamp?: number;
  /** The Unix time in seconds at which counting starts (T0 in RFC 6238). Default `0`. */
  epoch?: number;
}

export interface VerifyOptions {
  /** The code to check. Whitespace is ignored. */
  token: string;
}

export interface HotpVerifyOptions extends HotpOptions, VerifyOptions {
  /** How many counters *after* `counter` to also accept (look-ahead). Default `0`. */
  window?: number;
}

export interface TotpVerifyOptions extends TotpOptions, VerifyOptions {
  /**
   * How many time steps before *and* after the current one to also accept, to allow for
   * clock drift. Default `1` (±30 s with the default period).
   */
  window?: number;
}

const toKey = (secret: SecretInput): Uint8Array =>
  typeof secret === "string" ? base32Decode(secret) : secret;

/** Copy into a fresh ArrayBuffer-backed array, as Web Crypto requires. */
const toBufferSource = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

export const assertAlgorithm = (algorithm: string): HashAlgorithm => {
  if (algorithm in HASH_NAMES) return algorithm as HashAlgorithm;
  throw new OtpError(
    "INVALID_PARAMETER",
    `Unsupported algorithm "${algorithm}". Expected one of SHA1, SHA256 or SHA512.`,
  );
};

export const assertInteger = (name: string, value: number, min: number, max: number): number => {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new OtpError(
      "INVALID_PARAMETER",
      `Invalid ${name} "${value}". Expected an integer from ${min} to ${max}.`,
    );
  }
  return value;
};

const toCounter = (counter: number | bigint): bigint => {
  if (typeof counter === "number") {
    return BigInt(assertInteger("counter", counter, 0, Number.MAX_SAFE_INTEGER));
  }
  if (counter < 0n || counter > 0xffffffffffffffffn) {
    throw new OtpError("INVALID_PARAMETER", `Invalid counter "${counter}". Must fit in 64 bits.`);
  }
  return counter;
};

const hmac = async (
  algorithm: HashAlgorithm,
  key: Uint8Array,
  message: Uint8Array,
): Promise<Uint8Array> => {
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    toBufferSource(key),
    { name: "HMAC", hash: HASH_NAMES[algorithm] },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await globalThis.crypto.subtle.sign("HMAC", cryptoKey, toBufferSource(message)),
  );
};

/** RFC 4226 §5.3 dynamic truncation, which yields a 31-bit integer. */
const truncate = (digest: Uint8Array): number => {
  // biome-ignore lint/style/noNonNullAssertion: a digest is always at least 20 bytes.
  const offset = digest[digest.length - 1]! & 0x0f;
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  return view.getUint32(offset) & 0x7fffffff;
};

const encode = (code: number, digits: number, encoder: CodeEncoder): string => {
  if (encoder === "steam") {
    let out = "";
    for (let i = 0; i < STEAM_DIGITS; i++) {
      out += STEAM_ALPHABET[code % STEAM_ALPHABET.length];
      code = Math.floor(code / STEAM_ALPHABET.length);
    }
    return out;
  }
  return (code % 10 ** digits).toString().padStart(digits, "0");
};

const resolve = (options: OtpOptions) => {
  const algorithm = assertAlgorithm(options.algorithm ?? "SHA1");
  const encoder = options.encoder ?? "numeric";
  if (encoder !== "numeric" && encoder !== "steam") {
    throw new OtpError("INVALID_PARAMETER", `Unsupported encoder "${String(encoder)}".`);
  }
  const digits = assertInteger("digits", options.digits ?? 6, 1, 10);
  return { key: toKey(options.secret), algorithm, digits, encoder };
};

const hotpAt = async (
  key: Uint8Array,
  counter: bigint,
  algorithm: HashAlgorithm,
  digits: number,
  encoder: CodeEncoder,
): Promise<string> => {
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, counter);
  return encode(truncate(await hmac(algorithm, key, message)), digits, encoder);
};

/** Constant-time string comparison, so response timing does not leak how many characters matched. */
const safeEqual = (a: string, b: string): boolean => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
};

const normalizeToken = (token: string): string => token.replace(/\s/g, "").toUpperCase();

/**
 * Generate an HOTP code (RFC 4226).
 *
 * @example
 * await generateHotp({ secret: "JBSWY3DPEHPK3PXP", counter: 0 }); // "282760"
 */
export const generateHotp = async (options: HotpOptions): Promise<string> => {
  const { key, algorithm, digits, encoder } = resolve(options);
  return hotpAt(key, toCounter(options.counter), algorithm, digits, encoder);
};

/**
 * The TOTP time-step counter for a timestamp: `floor((timestamp/1000 - epoch) / period)`.
 */
export const totpCounter = (
  options: Pick<TotpOptions, "period" | "timestamp" | "epoch"> = {},
): number => {
  const period = assertInteger("period", options.period ?? 30, 1, Number.MAX_SAFE_INTEGER);
  const seconds = (options.timestamp ?? Date.now()) / 1000 - (options.epoch ?? 0);
  return Math.floor(seconds / period);
};

/**
 * Generate a TOTP code (RFC 6238).
 *
 * @example
 * await generateTotp({ secret: "JBSWY3DPEHPK3PXP" }); // e.g. "492039"
 * await generateTotp({ secret, algorithm: "SHA256", digits: 8, timestamp: Date.UTC(2030, 0, 1) });
 */
export const generateTotp = async (options: TotpOptions): Promise<string> => {
  const { key, algorithm, digits, encoder } = resolve(options);
  const counter = totpCounter(options);
  if (counter < 0) throw new OtpError("INVALID_PARAMETER", "Timestamp is before the TOTP epoch.");
  return hotpAt(key, BigInt(counter), algorithm, digits, encoder);
};

/**
 * Check an HOTP code. Returns the counter offset that matched (`0` means `counter`
 * itself), or `null` if there was no match. A server stores `counter + delta + 1` as the
 * next counter after a match.
 */
export const verifyHotp = async (options: HotpVerifyOptions): Promise<number | null> => {
  const { key, algorithm, digits, encoder } = resolve(options);
  const window = assertInteger("window", options.window ?? 0, 0, 1000);
  const start = toCounter(options.counter);
  const token = normalizeToken(options.token);
  for (let delta = 0; delta <= window; delta++) {
    const candidate = await hotpAt(key, start + BigInt(delta), algorithm, digits, encoder);
    if (safeEqual(candidate, token)) return delta;
  }
  return null;
};

/**
 * Check a TOTP code, allowing `window` time steps of clock drift on each side.
 * Returns the matching step offset (`0` = current, `-1` = previous, `1` = next) or
 * `null` if there was no match.
 *
 * @example
 * const delta = await verifyTotp({ secret, token: "492039" });
 * if (delta === null) throw new Error("Invalid code");
 */
export const verifyTotp = async (options: TotpVerifyOptions): Promise<number | null> => {
  const { key, algorithm, digits, encoder } = resolve(options);
  const window = assertInteger("window", options.window ?? 1, 0, 1000);
  const current = totpCounter(options);
  const token = normalizeToken(options.token);
  // Check the current step first, then fan out: 0, -1, +1, -2, +2, ...
  for (let distance = 0; distance <= window; distance++) {
    for (const delta of distance === 0 ? [0] : [-distance, distance]) {
      const counter = current + delta;
      if (counter < 0) continue;
      const candidate = await hotpAt(key, BigInt(counter), algorithm, digits, encoder);
      if (safeEqual(candidate, token)) return delta;
    }
  }
  return null;
};

/**
 * Seconds (rounded up) until the current TOTP code expires.
 *
 * @example
 * timeRemaining();                // 0 < n <= 30
 * timeRemaining({ period: 60 });
 */
export const timeRemaining = (
  options: Pick<TotpOptions, "period" | "timestamp" | "epoch"> = {},
): number => {
  const periodMs = assertInteger("period", options.period ?? 30, 1, Number.MAX_SAFE_INTEGER) * 1000;
  const elapsed = (options.timestamp ?? Date.now()) - (options.epoch ?? 0) * 1000;
  const intoStep = ((elapsed % periodMs) + periodMs) % periodMs;
  return Math.ceil((periodMs - intoStep) / 1000);
};
