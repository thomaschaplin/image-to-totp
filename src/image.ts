import { type GenerateOptions, generate, parseAccounts } from "./account.ts";
import { OtpError } from "./errors.ts";
import { type DecodableImage, decodeQr } from "./qr-reader.ts";
import type { OtpAccount } from "./types.ts";
import { isOtpUri } from "./uri.ts";

/** Raw RGBA pixels, e.g. a browser `ImageData` or the bitmap from an image library. */
export interface ImageDataLike {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/**
 * Anything that can hold a QR code:
 *
 * - `string`: a file path (Node), a `data:image/...;base64,` URL, or an `otpauth://` URI
 *   (used as-is, with no image decoding)
 * - `URL`: a `file:` or `data:` URL
 * - `Uint8Array` / `Buffer` / `ArrayBuffer`: encoded PNG, JPEG, GIF, BMP or WebP bytes,
 *   e.g. the result of `page.screenshot()`
 * - `Blob` / `File`
 * - {@link ImageDataLike}: raw RGBA pixels
 */
export type ImageInput = string | URL | Uint8Array | ArrayBuffer | Blob | ImageDataLike;

const DATA_URL = /^data:([^;,]*)(;base64)?,(.*)$/s;

const decodeDataUrl = (url: string): Uint8Array => {
  const match = DATA_URL.exec(url);
  if (!match) throw new OtpError("INVALID_INPUT", "Malformed data: URL.");
  const [, , base64, payload = ""] = match;
  try {
    if (base64) return Uint8Array.from(atob(decodeURIComponent(payload)), (c) => c.charCodeAt(0));
    return new TextEncoder().encode(decodeURIComponent(payload));
  } catch (cause) {
    throw new OtpError("INVALID_INPUT", "The data: URL payload could not be decoded.", { cause });
  }
};

const readPath = async (path: string | URL): Promise<Uint8Array> => {
  const { readFile } = await import("node:fs/promises");
  try {
    return await readFile(path);
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new OtpError("FILE_NOT_FOUND", `Image file "${String(path)}" does not exist.`, {
        cause,
      });
    }
    throw new OtpError(
      "IMAGE_DECODE_FAILED",
      `Could not read image file "${String(path)}": ${code}`,
      { cause },
    );
  }
};

const isImageData = (v: unknown): v is ImageDataLike =>
  typeof v === "object" && v !== null && "data" in v && "width" in v && "height" in v;

const toDecodable = async (
  input: Exclude<ImageInput, string> | string,
): Promise<DecodableImage> => {
  if (typeof input === "string") {
    return input.startsWith("data:") ? decodeDataUrl(input) : readPath(input);
  }
  if (input instanceof URL) {
    if (input.protocol === "data:") return decodeDataUrl(input.href);
    if (input.protocol === "file:") return readPath(input);
    throw new OtpError(
      "INVALID_INPUT",
      `Unsupported URL protocol "${input.protocol}". Download the image first, then pass the bytes.`,
    );
  }
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof Blob !== "undefined" && input instanceof Blob)
    return new Uint8Array(await input.arrayBuffer());
  if (isImageData(input)) {
    const { data, width, height } = input;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      data.length !== width * height * 4
    ) {
      throw new OtpError(
        "INVALID_INPUT",
        "Pixel data must be RGBA, with data.length === width * height * 4.",
      );
    }
    return input;
  }
  throw new OtpError(
    "INVALID_INPUT",
    "Unsupported image input. Pass a file path, a data: or file: URL, a Buffer/Uint8Array, an ArrayBuffer, a Blob, or { data, width, height } RGBA pixels.",
  );
};

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  signature.every((b, i) => bytes[offset + i] === b);

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

/** Detect the image formats the decoder supports by their magic bytes. */
export const sniffImageFormat = (bytes: Uint8Array): string | undefined => {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, ascii("GIF8"))) return "gif";
  if (startsWith(bytes, ascii("BM"))) return "bmp";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "webp";
  if (startsWith(bytes, ascii("8BPS"))) return "psd";
  if (bytes[0] === 0x50 && bytes[1] !== undefined && bytes[1] >= 0x31 && bytes[1] <= 0x36)
    return "pnm";
  return undefined;
};

const describeBytes = (bytes: Uint8Array): string => {
  if (bytes.length === 0) return "it is empty (0 bytes)";
  const text = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
  if (text.startsWith("<svg") || text.startsWith("<?xml")) {
    return "SVG is not supported: take a screenshot of the element, or rasterise it first";
  }
  if (text.startsWith("<")) return "it looks like HTML or XML, not an image";
  return "it is not a PNG, JPEG, GIF, BMP or WebP file";
};

/**
 * Find every QR code in an image and return the text of each. The text can be anything;
 * no OTP validation is done.
 *
 * @throws {OtpError} `FILE_NOT_FOUND`, `INVALID_INPUT` or `IMAGE_DECODE_FAILED`.
 */
export const readQrCodes = async (input: ImageInput): Promise<string[]> => {
  if (typeof input === "string" && isOtpUri(input)) return [input.trim()];
  const image = await toDecodable(input);
  if (image instanceof Uint8Array && sniffImageFormat(image) === undefined) {
    throw new OtpError(
      "IMAGE_DECODE_FAILED",
      `The input could not be decoded as an image: ${describeBytes(image)}.`,
    );
  }
  try {
    return await decodeQr(image);
  } catch (cause) {
    throw new OtpError(
      "IMAGE_DECODE_FAILED",
      `The image could not be decoded: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
};

/**
 * Decode an image and return every OTP account in it. One image can hold several QR
 * codes, and a Google Authenticator export QR code can hold several accounts. QR codes
 * that do not contain OTP URIs are ignored.
 *
 * @throws {OtpError} `NO_QR_CODE` if no QR code was found, `NO_OTP_URI` if none contains an
 *   OTP URI, plus any error from {@link readQrCodes} or {@link parseUri}.
 */
export const imageToAccounts = async (input: ImageInput): Promise<OtpAccount[]> => {
  const texts = await readQrCodes(input);
  if (texts.length === 0) {
    throw new OtpError(
      "NO_QR_CODE",
      "No QR code was found in the image. Check that the whole QR code, including its white border, is visible and in focus.",
    );
  }
  const otpTexts = texts.filter(isOtpUri);
  if (otpTexts.length === 0) {
    throw new OtpError(
      "NO_OTP_URI",
      `Found ${texts.length} QR code(s), but none contains an otpauth:// URI. The first one contains: "${texts[0]?.slice(0, 80)}"`,
    );
  }
  return otpTexts.flatMap(parseAccounts);
};

/** Like {@link imageToAccounts}, but returns only the first account. */
export const imageToAccount = async (input: ImageInput): Promise<OtpAccount> => {
  const [first] = await imageToAccounts(input);
  // imageToAccounts never resolves with an empty list for otpauth:// URIs, but an empty
  // Google Authenticator export would produce one.
  if (!first) throw new OtpError("NO_OTP_URI", "The QR code does not contain any accounts.");
  return first;
};

/**
 * Decode an image and return the raw text of the first OTP QR code (`otpauth://...`).
 *
 * @throws {OtpError} `NO_QR_CODE` or `NO_OTP_URI`.
 */
export const imageToUri = async (input: ImageInput): Promise<string> => {
  const texts = await readQrCodes(input);
  const uri = texts.find(isOtpUri);
  if (uri) return uri;
  throw new OtpError(
    texts.length === 0 ? "NO_QR_CODE" : "NO_OTP_URI",
    "No OTP QR code was found in the image.",
  );
};

/**
 * The one-liner: take a QR code image and get the current one-time password.
 * Every URI parameter (algorithm, digits, period, type) is respected.
 *
 * @example
 * await imageToTotp("./qr.png");                          // "492039"
 * await imageToTotp(await page.locator("#qr").screenshot());
 * await imageToTotp(buffer, { timestamp: Date.now() + 30_000 }); // the next code
 */
export const imageToTotp = async (
  input: ImageInput,
  options: GenerateOptions = {},
): Promise<string> => generate(await imageToAccount(input), options);
