import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { qrPng } from "./helpers/qr.ts";

const URI = "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP";

afterEach(() => {
  vi.doUnmock("node:fs/promises");
  vi.resetModules();
});

describe("QR reader wasm loading", () => {
  it("loads the wasm from a configured wasmUrl", async () => {
    vi.resetModules();
    const { configureQrReader, readQrCodes } = await import("../src/index.ts");
    const wasm = await readFile(
      createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm"),
    );
    const requests: string[] = [];
    const server = createServer((req, res) => {
      requests.push(req.url ?? "");
      res.writeHead(200, { "content-type": "application/wasm" }).end(wasm);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      configureQrReader({ wasmUrl: `http://127.0.0.1:${port}/self-hosted/zxing_reader.wasm` });
      await expect(readQrCodes(await qrPng(URI))).resolves.toEqual([URI]);
      expect(requests).toEqual(["/self-hosted/zxing_reader.wasm"]);
    } finally {
      server.close();
    }
  });

  it("retries loading after a transient failure", async () => {
    vi.resetModules();
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let failures = 1;
    vi.doMock("node:fs/promises", () => ({
      ...actual,
      readFile: (async (...args: Parameters<typeof actual.readFile>) => {
        if (String(args[0]).endsWith(".wasm") && failures-- > 0) throw new Error("disk hiccup");
        return actual.readFile(...args);
      }) as typeof actual.readFile,
    }));
    const { readQrCodes } = await import("../src/index.ts");
    const png = await qrPng(URI);
    await expect(readQrCodes(png)).rejects.toMatchObject({
      code: "IMAGE_DECODE_FAILED",
      message: /disk hiccup/,
    });
    await expect(readQrCodes(png)).resolves.toEqual([URI]);
  });
});
