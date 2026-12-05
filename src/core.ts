/**
 * The dependency-free core: TOTP/HOTP/Steam generation and verification, otpauth:// URI
 * parsing and building, Google Authenticator export decoding, and Base32.
 *
 * Runs anywhere Web Crypto is available: Node 22+, browsers, Deno, Bun and workers.
 *
 * @module
 */
export {
  type AccountLike,
  type AccountVerifyOptions,
  type GenerateOptions,
  generate,
  generateSecret,
  parseAccounts,
  toAccount,
  verify,
  type WaitForFreshOptions,
  waitForFreshTotp,
} from "./account.ts";
export { base32Decode, base32Encode, isBase32, normalizeBase32 } from "./base32.ts";
export { isOtpError, OtpError, type OtpErrorCode } from "./errors.ts";
export {
  buildMigrationUri,
  type MigrationBatch,
  parseMigration,
  parseMigrationUri,
} from "./migration.ts";
export {
  type CodeEncoder,
  generateHotp,
  generateTotp,
  type HotpOptions,
  type HotpVerifyOptions,
  type OtpOptions,
  type TotpOptions,
  type TotpVerifyOptions,
  timeRemaining,
  totpCounter,
  type VerifyOptions,
  verifyHotp,
  verifyTotp,
} from "./otp.ts";
export type { HashAlgorithm, OtpAccount, OtpType, SecretInput } from "./types.ts";
export { buildUri, isOtpUri, type OtpAccountInput, parseUri } from "./uri.ts";
