import { base32Encode, isBase32, normalizeBase32 } from "./base32.ts";
import { OtpError } from "./errors.ts";
import { assertAlgorithm, assertInteger } from "./otp.ts";
import type { HashAlgorithm, OtpAccount, OtpType, SecretInput } from "./types.ts";

const SCHEME = "otpauth://";

/**
 * Split `otpauth://TYPE/LABEL?QUERY#FRAGMENT` into its parts with plain index lookups,
 * which run in linear time. A single regex with adjacent optional groups backtracks
 * polynomially on hostile input. Returns `undefined` if the scheme is wrong.
 */
const splitUri = (
  uri: string,
): { rawType: string; rawLabel: string; rawQuery: string } | undefined => {
  if (uri.slice(0, SCHEME.length).toLowerCase() !== SCHEME) return undefined;
  let rest = uri.slice(SCHEME.length);
  const hash = rest.indexOf("#");
  if (hash !== -1) rest = rest.slice(0, hash);
  const question = rest.indexOf("?");
  const rawQuery = question === -1 ? "" : rest.slice(question + 1);
  const path = question === -1 ? rest : rest.slice(0, question);
  const slash = path.indexOf("/");
  return slash === -1
    ? { rawType: path, rawLabel: "", rawQuery }
    : { rawType: path.slice(0, slash), rawLabel: path.slice(slash + 1), rawQuery };
};

/**
 * The input to {@link buildUri}. Only `secret` is required; everything else falls back
 * to the same defaults the parser uses.
 */
export type OtpAccountInput = Partial<Omit<OtpAccount, "secret">> & { secret: SecretInput };

const redact = (uri: string): string => uri.replace(/(secret=)[^&#]*/gi, "$1***");

const invalid = (uri: string, reason: string): OtpError =>
  new OtpError("INVALID_URI", `Cannot parse OTP URI "${redact(uri)}": ${reason}`);

const parseIntParam = (name: string, raw: string, min: number, max: number): number => {
  if (!/^\d+$/.test(raw)) {
    throw new OtpError("INVALID_PARAMETER", `Invalid ${name} "${raw}". Expected an integer.`);
  }
  return assertInteger(name, Number(raw), min, max);
};

const normalizeAlgorithm = (raw: string): HashAlgorithm =>
  assertAlgorithm(raw.toUpperCase().replace(/[-_]/g, ""));

/**
 * `true` if the string looks like an OTP URI (`otpauth://` or `otpauth-migration://`).
 * It checks the prefix only; use {@link parseUri} to validate the URI.
 */
export const isOtpUri = (value: string): boolean =>
  /^otpauth(-migration)?:\/\//i.test(value.trim());

/**
 * Parse an `otpauth://` URI, as defined by the
 * [Key URI format](https://github.com/google/google-authenticator/wiki/Key-Uri-Format),
 * into a validated {@link OtpAccount}.
 *
 * - The scheme, type and algorithm are case-insensitive, and the secret may be lowercase or padded.
 * - The `issuer` query parameter takes precedence over an issuer prefix in the label.
 * - Supports `totp`, `hotp` and `steam` (`otpauth://steam/...` or `encoder=steam`).
 *
 * @throws {OtpError} `INVALID_URI`, `UNSUPPORTED_TYPE`, `INVALID_SECRET` or `INVALID_PARAMETER`.
 *
 * @example
 * parseUri("otpauth://totp/ACME:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME");
 * // { type: "totp", issuer: "ACME", account: "alice@example.com", secret: "JBSWY3DPEHPK3PXP",
 * //   algorithm: "SHA1", digits: 6, period: 30, counter: 0 }
 */
export const parseUri = (uri: string): OtpAccount => {
  const trimmed = uri.trim();
  const parts = splitUri(trimmed);
  if (!parts) {
    throw invalid(trimmed, 'expected the form "otpauth://TYPE/LABEL?secret=SECRET&...".');
  }
  const { rawType, rawLabel, rawQuery } = parts;
  const params = new URLSearchParams(rawQuery);

  let type = rawType.toLowerCase();
  if (type === "totp" && params.get("encoder")?.toLowerCase() === "steam") type = "steam";
  if (type !== "totp" && type !== "hotp" && type !== "steam") {
    throw new OtpError(
      "UNSUPPORTED_TYPE",
      `Unsupported OTP type "${rawType}". Expected "totp", "hotp" or "steam".`,
    );
  }

  let label: string;
  try {
    label = decodeURIComponent(rawLabel);
  } catch (cause) {
    throw new OtpError("INVALID_URI", `Label "${rawLabel}" is not valid percent-encoding.`, {
      cause,
    });
  }

  const issuerParam = params.get("issuer")?.trim();
  let labelIssuer = "";
  let account = label;
  if (issuerParam && label.startsWith(`${issuerParam}:`)) {
    labelIssuer = issuerParam;
    account = label.slice(issuerParam.length + 1);
  } else {
    const colon = label.indexOf(":");
    if (colon !== -1) {
      labelIssuer = label.slice(0, colon);
      account = label.slice(colon + 1);
    }
  }

  const secret = params.get("secret");
  if (secret === null || normalizeBase32(secret) === "") {
    throw new OtpError("INVALID_SECRET", `OTP URI "${redact(trimmed)}" has no "secret" parameter.`);
  }
  if (!isBase32(secret)) {
    throw new OtpError(
      "INVALID_SECRET",
      "The secret parameter is not valid Base32. It may contain only A-Z, 2-7, spaces and '=' padding.",
    );
  }

  const algorithm = normalizeAlgorithm(params.get("algorithm") ?? "SHA1");
  const digitsParam = params.get("digits");
  const digits =
    type === "steam" ? 5 : digitsParam ? parseIntParam("digits", digitsParam, 1, 10) : 6;
  const periodParam = params.get("period");
  const period = periodParam
    ? parseIntParam("period", periodParam, 1, Number.MAX_SAFE_INTEGER)
    : 30;

  let counter = 0;
  if (type === "hotp") {
    const counterParam = params.get("counter");
    if (counterParam === null) {
      throw new OtpError("INVALID_PARAMETER", 'HOTP URIs require a "counter" parameter.');
    }
    counter = parseIntParam("counter", counterParam, 0, Number.MAX_SAFE_INTEGER);
  }

  return {
    type: type as OtpType,
    issuer: issuerParam || labelIssuer.trim(),
    account: account.trim(),
    secret: normalizeBase32(secret),
    algorithm,
    digits,
    period,
    counter,
  };
};

/**
 * Build an `otpauth://` URI from an account. It is the inverse of {@link parseUri}, so
 * you can render the result as a QR code for any authenticator app. Parameters at their
 * default values are left out, for the widest compatibility.
 *
 * @example
 * buildUri({ issuer: "ACME", account: "alice", secret: "JBSWY3DPEHPK3PXP" });
 * // "otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME"
 */
export const buildUri = (input: OtpAccountInput): string => {
  const type = input.type ?? "totp";
  if (type !== "totp" && type !== "hotp" && type !== "steam") {
    throw new OtpError("UNSUPPORTED_TYPE", `Unsupported OTP type "${String(type)}".`);
  }
  const secret =
    typeof input.secret === "string" ? normalizeBase32(input.secret) : base32Encode(input.secret);
  if (!isBase32(secret)) throw new OtpError("INVALID_SECRET", "Secret is not valid Base32.");

  const issuer = input.issuer ?? "";
  const account = input.account ?? "";
  const label = issuer
    ? `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
    : encodeURIComponent(account);

  const params = new URLSearchParams({ secret });
  if (issuer) params.set("issuer", issuer);
  const algorithm = assertAlgorithm(input.algorithm ?? "SHA1");
  if (algorithm !== "SHA1") params.set("algorithm", algorithm);
  if (type !== "steam") {
    const digits = assertInteger("digits", input.digits ?? 6, 1, 10);
    if (digits !== 6) params.set("digits", String(digits));
  }
  if (type === "hotp") {
    params.set(
      "counter",
      String(assertInteger("counter", input.counter ?? 0, 0, Number.MAX_SAFE_INTEGER)),
    );
  } else {
    const period = assertInteger("period", input.period ?? 30, 1, Number.MAX_SAFE_INTEGER);
    if (period !== 30) params.set("period", String(period));
  }
  // URLSearchParams encodes spaces as "+". Authenticator apps expect "%20".
  return `otpauth://${type}/${label}?${params.toString().replace(/\+/g, "%20")}`;
};
