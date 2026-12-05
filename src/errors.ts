/**
 * Machine-readable error codes. Use `error.code` to tell failures apart rather than
 * matching on `error.message`, which may change between releases.
 */
export type OtpErrorCode =
  /** The string is not a valid `otpauth://` or `otpauth-migration://` URI. */
  | "INVALID_URI"
  /** The secret is missing, empty, or not valid Base32. */
  | "INVALID_SECRET"
  /** A parameter such as `digits`, `period`, `counter` or `algorithm` is out of range. */
  | "INVALID_PARAMETER"
  /** The OTP type is not one of `totp`, `hotp` or `steam`. */
  | "UNSUPPORTED_TYPE"
  /** A Google Authenticator migration payload could not be decoded. */
  | "INVALID_MIGRATION_PAYLOAD"
  /** The image was decoded, but no QR code was found in it. */
  | "NO_QR_CODE"
  /** A QR code was found, but it does not contain an OTP URI. */
  | "NO_OTP_URI"
  /** The input could not be decoded as an image. */
  | "IMAGE_DECODE_FAILED"
  /** The image file path does not exist. */
  | "FILE_NOT_FOUND"
  /** The input value is not a supported image type. */
  | "INVALID_INPUT"
  /** A wait was cancelled through an `AbortSignal`. */
  | "ABORTED";

/** The single error type thrown (or rejected with) by this library. */
export class OtpError extends Error {
  override readonly name = "OtpError";
  readonly code: OtpErrorCode;

  constructor(code: OtpErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** Type guard: `true` if `error` is an {@link OtpError}, optionally with a given code. */
export const isOtpError = (error: unknown, code?: OtpErrorCode): error is OtpError =>
  error instanceof OtpError && (code === undefined || error.code === code);
