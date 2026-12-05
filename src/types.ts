/** HMAC hash algorithms allowed by RFC 6238 and the Key URI format. */
export type HashAlgorithm = "SHA1" | "SHA256" | "SHA512";

/**
 * The kind of one-time password.
 *
 * - `totp`: time-based (RFC 6238), the common case.
 * - `hotp`: counter-based (RFC 4226).
 * - `steam`: Steam Guard, a TOTP variant that outputs 5 alphanumeric characters.
 */
export type OtpType = "totp" | "hotp" | "steam";

/**
 * A fully resolved OTP account, as parsed from an `otpauth://` URI or a QR code.
 *
 * It is a plain, JSON-serialisable object, so you can store it, log it (careful: it
 * contains the secret) or pass it between processes. Missing parameters are filled with
 * their defaults (`SHA1`, 6 digits, 30 seconds).
 */
export interface OtpAccount {
  type: OtpType;
  /** The service name, e.g. `"GitHub"`. An empty string if the URI has none. */
  issuer: string;
  /** The account name, usually a username or email. An empty string if the URI has none. */
  account: string;
  /** The shared secret, as normalised Base32 (uppercase, no padding or spaces). */
  secret: string;
  algorithm: HashAlgorithm;
  /** The number of digits in a code. Always 5 for `steam`. */
  digits: number;
  /** The time step in seconds (`totp` and `steam`). */
  period: number;
  /** The moving counter (`hotp` only; `0` otherwise). */
  counter: number;
}

/** A secret as a Base32 string (any case, spaces allowed) or as raw key bytes. */
export type SecretInput = string | Uint8Array;
