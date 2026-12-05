import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";

const require = createRequire(import.meta.url);
let ready: Promise<void> | undefined;

/** Load the writer's wasm from node_modules, so tests never touch the network. */
const ensureWriter = (): Promise<void> => {
  ready ??= (async () => {
    const bytes = await readFile(require.resolve("zxing-wasm/writer/zxing_writer.wasm"));
    prepareZXingModule({
      overrides: {
        wasmBinary: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      },
      fireImmediately: true,
    });
  })();
  return ready;
};

/** Render `text` as a QR code PNG. */
export const qrPng = async (text: string, scale = 4): Promise<Uint8Array> => {
  await ensureWriter();
  const result = await writeBarcode(text, { format: "QRCode", scale });
  if (!result.image) throw new Error(result.error);
  return new Uint8Array(await result.image.arrayBuffer());
};

/**
 * Render one or more QR codes side by side as raw RGBA pixels, with a white quiet zone
 * around each one.
 */
export const qrPixels = async (
  texts: readonly string[],
  scale = 4,
): Promise<{ data: Uint8ClampedArray; width: number; height: number }> => {
  await ensureWriter();
  const symbols = await Promise.all(
    texts.map(async (t) => {
      const r = await writeBarcode(t, { format: "QRCode" });
      if (!r.symbol) throw new Error(r.error);
      return r.symbol;
    }),
  );
  const quiet = 4;
  const cells = symbols.map((s) => s.width + quiet * 2);
  const width = cells.reduce((a, b) => a + b, 0) * scale;
  const height = Math.max(...cells) * scale;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  let originX = 0;
  symbols.forEach((s, index) => {
    for (let y = 0; y < s.height; y++) {
      for (let x = 0; x < s.width; x++) {
        // The writer's symbol data is one grayscale byte per module (0 = dark).
        if ((s.data[y * s.width + x] ?? 255) >= 128) continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = originX + (x + quiet) * scale + dx;
            const py = (y + quiet) * scale + dy;
            data.fill(0, (py * width + px) * 4, (py * width + px) * 4 + 3);
          }
        }
      }
    }
    originX += (cells[index] ?? 0) * scale;
  });
  return { data, width, height };
};
