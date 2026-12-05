import { prepareZXingModule, type ReaderOptions, readBarcodes } from "zxing-wasm/reader";

/** Options for where the QR decoder loads its WebAssembly binary from. */
export interface QrReaderConfig {
  /** The wasm bytes, if you already have them (for example, bundled with your app). */
  wasmBinary?: ArrayBuffer;
  /**
   * The URL to fetch `zxing_reader.wasm` from (browsers). By default, Node loads the
   * file from `node_modules` and browsers fetch it from the jsDelivr CDN.
   */
  wasmUrl?: string;
}

let ready: Promise<void> | undefined;

const isNode = (): boolean => typeof process !== "undefined" && !!process.versions?.node;

const loadLocalWasm = async (): Promise<ArrayBuffer> => {
  const { createRequire } = await import("node:module");
  const { readFile } = await import("node:fs/promises");
  const require = createRequire(import.meta.url);
  const bytes = await readFile(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

const apply = (config: QrReaderConfig): void => {
  const overrides: Record<string, unknown> = {};
  if (config.wasmBinary) overrides.wasmBinary = config.wasmBinary;
  const { wasmUrl } = config;
  if (wasmUrl)
    overrides.locateFile = (path: string, prefix: string) =>
      path.endsWith(".wasm") ? wasmUrl : prefix + path;
  prepareZXingModule({ overrides, fireImmediately: false });
};

/**
 * Tell the QR decoder where to load its WebAssembly binary from. Node never needs this.
 * In a browser, call it once at start-up if you self-host `zxing_reader.wasm` and do not
 * want it fetched from the CDN.
 *
 * @example
 * import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url"; // Vite
 * configureQrReader({ wasmUrl });
 */
export const configureQrReader = (config: QrReaderConfig): void => {
  apply(config);
  ready = Promise.resolve();
};

const ensureReady = (): Promise<void> => {
  ready ??= (async () => {
    if (isNode()) apply({ wasmBinary: await loadLocalWasm() });
  })().catch((error: unknown) => {
    ready = undefined; // Allow a retry after a transient failure.
    throw error;
  });
  return ready;
};

export type DecodableImage =
  | Uint8Array
  | { data: Uint8ClampedArray | Uint8Array; width: number; height: number };

const OPTIONS: ReaderOptions = {
  formats: ["QRCode", "MicroQRCode"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 32,
  textMode: "Plain",
};

/** @internal Decode QR codes; returns the text of every valid symbol found. */
export const decodeQr = async (image: DecodableImage): Promise<string[]> => {
  await ensureReady();
  const results = await readBarcodes(image as Parameters<typeof readBarcodes>[0], OPTIONS);
  return results.filter((r) => r.isValid && r.text.length > 0).map((r) => r.text);
};
