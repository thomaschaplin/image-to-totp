import { base32Decode, base32Encode } from "./base32.ts";
import { OtpError } from "./errors.ts";
import { assertAlgorithm } from "./otp.ts";
import { ProtoWriter, readFields } from "./protobuf.ts";
import type { OtpAccount } from "./types.ts";
import type { OtpAccountInput } from "./uri.ts";

// Enum values from Google Authenticator's MigrationPayload protobuf.
const ALGORITHMS = { 1: "SHA1", 2: "SHA256", 3: "SHA512" } as const;
const DIGITS = { 1: 6, 2: 8 } as const;
const TYPES = { 1: "hotp", 2: "totp" } as const;

const fail = (message: string, cause?: unknown): OtpError =>
  new OtpError("INVALID_MIGRATION_PAYLOAD", message, cause === undefined ? undefined : { cause });

const fromBase64 = (value: string): Uint8Array => {
  // The URL may have turned "+" into a space; it may also be base64url.
  const normalized = value.replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized), (c) => c.charCodeAt(0));
};

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

const lookup = <T>(
  table: Record<number, T>,
  raw: bigint | undefined,
  fallback: T,
  what: string,
): T => {
  if (raw === undefined || raw === 0n) return fallback;
  const value = table[Number(raw)];
  if (value === undefined) throw fail(`Unsupported ${what} value ${raw} in the migration payload.`);
  return value;
};

/** Information about one batch of a multi-QR-code Google Authenticator export. */
export interface MigrationBatch {
  /** The zero-based index of this QR code within the export. */
  index: number;
  /** The total number of QR codes in the export. */
  size: number;
  /** An identifier shared by every QR code in one export. */
  id: number;
}

/**
 * Decode a Google Authenticator export URI (`otpauth-migration://offline?data=...`)
 * into accounts. These are the QR codes produced by Google Authenticator's
 * "Transfer accounts → Export accounts" screen.
 *
 * @throws {OtpError} `INVALID_URI` or `INVALID_MIGRATION_PAYLOAD`.
 *
 * @example
 * const accounts = parseMigrationUri("otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU...");
 */
export const parseMigrationUri = (uri: string): OtpAccount[] => parseMigration(uri).accounts;

/**
 * Like {@link parseMigrationUri}, but also returns the batch information. Use it to
 * check that you have scanned every QR code of a multi-part export.
 */
export const parseMigration = (uri: string): { accounts: OtpAccount[]; batch: MigrationBatch } => {
  const match = /^otpauth-migration:\/\/offline\/?\?(.*)$/i.exec(uri.trim());
  const data = match ? new URLSearchParams(match[1]).get("data") : null;
  if (!data) {
    throw new OtpError(
      "INVALID_URI",
      'Expected a Google Authenticator export URI of the form "otpauth-migration://offline?data=...".',
    );
  }

  let fields: ReturnType<typeof readFields>;
  try {
    fields = readFields(fromBase64(data));
  } catch (cause) {
    throw fail("The migration payload is not valid base64-encoded protobuf.", cause);
  }

  const batch: MigrationBatch = { index: 0, size: 1, id: 0 };
  const accounts: OtpAccount[] = [];
  for (const f of fields) {
    if (f.field === 3 && f.varint !== undefined) batch.size = Number(f.varint);
    if (f.field === 4 && f.varint !== undefined) batch.index = Number(f.varint);
    if (f.field === 5 && f.varint !== undefined) batch.id = Number(BigInt.asIntN(32, f.varint));
    if (f.field !== 1 || !f.bytes) continue;

    let entry: ReturnType<typeof readFields>;
    try {
      entry = readFields(f.bytes);
    } catch (cause) {
      throw fail("An account entry in the migration payload is corrupt.", cause);
    }
    const get = (n: number) => entry.find((e) => e.field === n);
    const secretBytes = get(1)?.bytes;
    if (!secretBytes || secretBytes.length === 0)
      throw fail("An account in the payload has no secret.");
    const text = (n: number) => new TextDecoder().decode(get(n)?.bytes ?? new Uint8Array());

    const issuer = text(3).trim();
    let account = text(2);
    if (issuer && account.startsWith(`${issuer}:`)) account = account.slice(issuer.length + 1);

    const type = lookup(TYPES, get(6)?.varint, "totp", "OTP type");
    accounts.push({
      type,
      issuer,
      account: account.trim(),
      secret: base32Encode(secretBytes),
      algorithm: lookup(ALGORITHMS, get(4)?.varint, "SHA1", "algorithm"),
      digits: lookup(DIGITS, get(5)?.varint, 6, "digits"),
      period: 30,
      counter: type === "hotp" ? Number(get(7)?.varint ?? 0n) : 0,
    });
  }
  return { accounts, batch };
};

/**
 * Encode accounts as a Google Authenticator import URI
 * (`otpauth-migration://offline?data=...`). Render the result as a QR code and scan it with
 * Google Authenticator's "Import accounts" screen to move many accounts at once.
 *
 * Google Authenticator accepts only `totp`/`hotp`, 6 or 8 digits, and a 30-second period.
 * Keep the account count small (about 10 or fewer), so the QR code stays scannable.
 *
 * @throws {OtpError} `INVALID_PARAMETER` for an account that Google Authenticator cannot represent.
 */
export const buildMigrationUri = (
  accounts: readonly OtpAccountInput[],
  batch: Partial<MigrationBatch> = {},
): string => {
  const payload = new ProtoWriter();
  for (const a of accounts) {
    const type = a.type ?? "totp";
    const digits = a.digits ?? 6;
    const algorithm = assertAlgorithm(a.algorithm ?? "SHA1");
    if (type === "steam")
      throw new OtpError(
        "INVALID_PARAMETER",
        "Steam accounts cannot be exported to Google Authenticator.",
      );
    if (digits !== 6 && digits !== 8)
      throw new OtpError("INVALID_PARAMETER", "Google Authenticator supports only 6 or 8 digits.");
    if (type === "totp" && (a.period ?? 30) !== 30) {
      throw new OtpError(
        "INVALID_PARAMETER",
        "Google Authenticator exports support only a 30-second period.",
      );
    }
    const secret = typeof a.secret === "string" ? base32Decode(a.secret) : a.secret;
    const entry = new ProtoWriter()
      .bytes(1, secret)
      .string(2, a.issuer ? `${a.issuer}:${a.account ?? ""}` : (a.account ?? ""))
      .string(3, a.issuer ?? "")
      .varint(4, { SHA1: 1, SHA256: 2, SHA512: 3 }[algorithm])
      .varint(5, digits === 8 ? 2 : 1)
      .varint(6, type === "hotp" ? 1 : 2);
    if (type === "hotp") entry.varint(7, a.counter ?? 0);
    payload.bytes(1, entry.finish());
  }
  payload
    .varint(2, 1)
    .varint(3, batch.size ?? 1)
    .varint(4, batch.index ?? 0)
    .varint(5, batch.id ?? 0);
  return `otpauth-migration://offline?data=${encodeURIComponent(toBase64(payload.finish()))}`;
};
