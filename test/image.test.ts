import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sniffImageFormat } from "../src/image.ts";
import {
  buildMigrationUri,
  buildUri,
  configureQrReader,
  generate,
  imageToAccount,
  imageToAccounts,
  imageToTotp,
  imageToUri,
  readQrCodes,
} from "../src/index.ts";
import { qrPixels, qrPng } from "./helpers/qr.ts";

const FIXTURES = join(import.meta.dirname, "fixtures");
const LEGACY_URI = "otpauth://totp/label?secret=secret&issuer=issuer";
const URI = buildUri({
  issuer: "ACME Co",
  account: "alice@example.com",
  secret: "JBSWY3DPEHPK3PXP",
});
const STRONG_URI = buildUri({
  issuer: "Bank",
  account: "bob",
  secret: "GEZDGNBVGY3TQOJQ",
  algorithm: "SHA256",
  digits: 8,
  period: 60,
});

let dir: string;
let png: Uint8Array;
let pngPath: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "image-to-totp-"));
  png = await qrPng(URI);
  pngPath = join(dir, "qr code.png");
  await writeFile(pngPath, png);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("readQrCodes accepts every input type", () => {
  it("a file path", async () => {
    await expect(readQrCodes(pngPath)).resolves.toEqual([URI]);
  });

  it("a file: URL", async () => {
    await expect(readQrCodes(pathToFileURL(pngPath))).resolves.toEqual([URI]);
  });

  it("a Buffer", async () => {
    await expect(readQrCodes(Buffer.from(png))).resolves.toEqual([URI]);
  });

  it("a Uint8Array view with a non-zero byteOffset", async () => {
    const padded = new Uint8Array(png.length + 16);
    padded.set(png, 16);
    await expect(readQrCodes(padded.subarray(16))).resolves.toEqual([URI]);
  });

  it("an ArrayBuffer", async () => {
    await expect(readQrCodes(png.slice().buffer)).resolves.toEqual([URI]);
  });

  it("a Blob", async () => {
    await expect(readQrCodes(new Blob([png.slice()], { type: "image/png" }))).resolves.toEqual([
      URI,
    ]);
  });

  it("a base64 data: URL, as a string or a URL", async () => {
    const dataUrl = `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
    await expect(readQrCodes(dataUrl)).resolves.toEqual([URI]);
    await expect(readQrCodes(new URL(dataUrl))).resolves.toEqual([URI]);
  });

  it("raw RGBA pixels", async () => {
    await expect(readQrCodes(await qrPixels([URI]))).resolves.toEqual([URI]);
  });

  it("an otpauth:// string, which skips decoding", async () => {
    await expect(readQrCodes(`  ${URI} `)).resolves.toEqual([URI]);
  });
});

describe("decoding robustness", () => {
  it("reads several QR codes in one image", async () => {
    const texts = await readQrCodes(await qrPixels([URI, STRONG_URI]));
    expect(texts.sort()).toEqual([URI, STRONG_URI].sort());
  });

  it("reads inverted (light-on-dark) QR codes", async () => {
    const image = await qrPixels([URI]);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] = image.data[i + 1] = image.data[i + 2] = 255 - (image.data[i] ?? 0);
    }
    await expect(readQrCodes(image)).resolves.toEqual([URI]);
  });

  it("decodes the legacy v2 fixtures", async () => {
    await expect(readQrCodes(join(FIXTURES, "legacy-2fa.png"))).resolves.toEqual([LEGACY_URI]);
    await expect(readQrCodes(join(FIXTURES, "legacy-example1.png"))).resolves.toEqual([
      "otpauth://totp/thomas?secret=hello",
    ]);
  });

  it("returns an empty list for an image without a QR code", async () => {
    await expect(readQrCodes(join(import.meta.dirname, "../assets/logo.png"))).resolves.toEqual([]);
  });

  it("can be configured explicitly with a wasm binary", async () => {
    const { readFile } = await import("node:fs/promises");
    const { createRequire } = await import("node:module");
    const bytes = await readFile(
      createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm"),
    );
    configureQrReader({
      wasmBinary: bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
    });
    await expect(readQrCodes(png)).resolves.toEqual([URI]);
  });
});

describe("input errors", () => {
  it.each([
    ["a missing file", () => readQrCodes(join(dir, "missing.png")), "FILE_NOT_FOUND"],
    ["a directory", () => readQrCodes(dir), "IMAGE_DECODE_FAILED"],
    ["empty bytes", () => readQrCodes(new Uint8Array()), "IMAGE_DECODE_FAILED"],
    [
      "random bytes",
      () => readQrCodes(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8)),
      "IMAGE_DECODE_FAILED",
    ],
    [
      "an SVG",
      () => readQrCodes(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')),
      "IMAGE_DECODE_FAILED",
    ],
    ["HTML", () => readQrCodes(new TextEncoder().encode("<!doctype html>")), "IMAGE_DECODE_FAILED"],
    ["an http URL", () => readQrCodes(new URL("https://example.com/qr.png")), "INVALID_INPUT"],
    ["a malformed data URL", () => readQrCodes("data:image/png;base64"), "INVALID_INPUT"],
    ["bad base64 in a data URL", () => readQrCodes("data:image/png;base64,%%%"), "INVALID_INPUT"],
    ["a non-image data URL", () => readQrCodes("data:,hello"), "IMAGE_DECODE_FAILED"],
    [
      "mismatched pixel data",
      () => readQrCodes({ data: new Uint8Array(10), width: 2, height: 2 }),
      "INVALID_INPUT",
    ],
    [
      "zero-size pixels",
      () => readQrCodes({ data: new Uint8Array(0), width: 0, height: 0 }),
      "INVALID_INPUT",
    ],
    ["a number", () => readQrCodes(42 as never), "INVALID_INPUT"],
    ["null", () => readQrCodes(null as never), "INVALID_INPUT"],
  ])("rejects %s", async (_, run, code) => {
    await expect(run()).rejects.toMatchObject({ name: "OtpError", code });
  });

  it("explains SVG input", async () => {
    await expect(readQrCodes(new TextEncoder().encode("<svg></svg>"))).rejects.toThrow(
      /SVG is not supported/,
    );
  });

  it("reports a PNG that cannot be decoded", async () => {
    // A valid PNG signature followed by garbage passes the sniff test, but zxing either
    // decodes nothing or throws. Both outcomes must be handled.
    const broken = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const result = await readQrCodes(broken).catch((e: { code: string }) => e.code);
    expect([[], "IMAGE_DECODE_FAILED"]).toContainEqual(result);
  });
});

describe("sniffImageFormat", () => {
  const bytes = (...values: Array<number | string>) =>
    Uint8Array.from(
      values.flatMap((v) => (typeof v === "string" ? [...v].map((c) => c.charCodeAt(0)) : [v])),
    );

  it.each([
    [bytes(0x89, "PNG"), "png"],
    [bytes(0xff, 0xd8, 0xff, 0xe0), "jpeg"],
    [bytes("GIF89a"), "gif"],
    [bytes("BM"), "bmp"],
    [bytes("RIFF", 0, 0, 0, 0, "WEBP"), "webp"],
    [bytes("8BPS"), "psd"],
    [bytes("P6"), "pnm"],
    [bytes("RIFF", 0, 0, 0, 0, "WAVE"), undefined],
    [bytes("P9"), undefined],
    [bytes(), undefined],
  ])("%o → %s", (input, format) => {
    expect(sniffImageFormat(input)).toBe(format);
  });
});

describe("imageToAccounts / imageToAccount / imageToUri", () => {
  it("parses the OTP account", async () => {
    await expect(imageToAccount(png)).resolves.toMatchObject({
      issuer: "ACME Co",
      account: "alice@example.com",
      secret: "JBSWY3DPEHPK3PXP",
    });
    await expect(imageToUri(png)).resolves.toBe(URI);
  });

  it("returns every account, ignoring non-OTP QR codes", async () => {
    const image = await qrPixels([URI, "https://example.com", STRONG_URI]);
    const accounts = await imageToAccounts(image);
    expect(accounts.map((a) => a.issuer).sort()).toEqual(["ACME Co", "Bank"]);
  });

  it("expands Google Authenticator export QR codes", async () => {
    const exported = buildMigrationUri([
      { issuer: "A", account: "1", secret: "JBSWY3DPEHPK3PXP" },
      { issuer: "B", account: "2", secret: "GEZDGNBVGY3TQOJQ" },
    ]);
    const accounts = await imageToAccounts(await qrPng(exported));
    expect(accounts.map((a) => a.issuer)).toEqual(["A", "B"]);
  });

  it("rejects an export QR code that contains no accounts", async () => {
    await expect(imageToAccount(await qrPng(buildMigrationUri([])))).rejects.toMatchObject({
      code: "NO_OTP_URI",
    });
  });

  it("rejects images without a QR code", async () => {
    const logo = join(import.meta.dirname, "../assets/logo.png");
    await expect(imageToAccounts(logo)).rejects.toMatchObject({ code: "NO_QR_CODE" });
    await expect(imageToUri(logo)).rejects.toMatchObject({ code: "NO_QR_CODE" });
  });

  it("rejects QR codes that do not contain an OTP URI, and says what they contain", async () => {
    const image = await qrPng("https://example.com/hello");
    await expect(imageToAccounts(image)).rejects.toMatchObject({
      code: "NO_OTP_URI",
      message: expect.stringContaining("https://example.com/hello"),
    });
    await expect(imageToUri(image)).rejects.toMatchObject({ code: "NO_OTP_URI" });
  });

  it("surfaces URI errors from a QR code with an invalid otpauth:// URI", async () => {
    await expect(
      imageToAccount(await qrPng("otpauth://totp/x?secret=1nv@lid")),
    ).rejects.toMatchObject({
      code: "INVALID_SECRET",
    });
  });
});

describe("imageToTotp", () => {
  it("generates the code from an image (the v2 API, still working)", async () => {
    const timestamp = Date.UTC(2030, 0, 1);
    await expect(imageToTotp(pngPath, { timestamp })).resolves.toBe(
      await generate(URI, { timestamp }),
    );
    await expect(imageToTotp(join(FIXTURES, "legacy-2fa.png"))).resolves.toMatch(/^\d{6}$/);
  });

  it("respects algorithm, digits and period (v2 ignored them)", async () => {
    const timestamp = Date.UTC(2030, 0, 1);
    const code = await imageToTotp(await qrPng(STRONG_URI), { timestamp });
    expect(code).toHaveLength(8);
    expect(code).toBe(await generate(STRONG_URI, { timestamp }));
  });

  it("works with an otpauth:// string directly", async () => {
    await expect(imageToTotp(URI, { timestamp: 0 })).resolves.toBe(
      await generate(URI, { timestamp: 0 }),
    );
  });
});
