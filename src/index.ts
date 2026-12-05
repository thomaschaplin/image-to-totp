/**
 * image-to-totp: turn 2FA QR codes into one-time passwords.
 *
 * This entry point includes everything in `./core`, plus QR code image decoding
 * (backed by `zxing-wasm`).
 *
 * @module
 */
export * from "./core.ts";
export {
  type ImageDataLike,
  type ImageInput,
  imageToAccount,
  imageToAccounts,
  imageToTotp,
  imageToUri,
  readQrCodes,
} from "./image.ts";
export { configureQrReader, type QrReaderConfig } from "./qr-reader.ts";
