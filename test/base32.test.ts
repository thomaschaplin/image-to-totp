import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, isBase32, normalizeBase32, OtpError } from "../src/core.ts";

const ascii = (s: string) => new TextEncoder().encode(s);

// RFC 4648 §10 test vectors.
const VECTORS: Array<[string, string]> = [
  ["", ""],
  ["f", "MY======"],
  ["fo", "MZXQ===="],
  ["foo", "MZXW6==="],
  ["foob", "MZXW6YQ="],
  ["fooba", "MZXW6YTB"],
  ["foobar", "MZXW6YTBOI======"],
];

describe("base32", () => {
  it.each(VECTORS)("encodes %j as %s", (input, encoded) => {
    expect(base32Encode(ascii(input), { padding: true })).toBe(encoded);
    expect(base32Encode(ascii(input))).toBe(encoded.replace(/=/g, ""));
  });

  it.each(VECTORS.filter(([input]) => input !== ""))("decodes %j", (input, encoded) => {
    expect(base32Decode(encoded)).toEqual(ascii(input));
    expect(base32Decode(encoded.replace(/=/g, "").toLowerCase())).toEqual(ascii(input));
  });

  it("round-trips random bytes", () => {
    for (let length = 1; length < 70; length++) {
      const bytes = crypto.getRandomValues(new Uint8Array(length));
      expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    }
  });

  it("tolerates the formatting people use when typing secrets", () => {
    expect(normalizeBase32(" jbsw y3dp-ehpk 3pxp== ")).toBe("JBSWY3DPEHPK3PXP");
    expect(base32Decode("jbsw y3dp ehpk 3pxp")).toEqual(base32Decode("JBSWY3DPEHPK3PXP"));
  });

  it("rejects invalid characters with a helpful message", () => {
    expect(() => base32Decode("JBSWY3DP1")).toThrow(/unexpected character "1" at position 8/);
    expect(() => base32Decode("JBSW!")).toThrow(OtpError);
  });

  it("rejects empty input", () => {
    expect(() => base32Decode("  ")).toThrow(expect.objectContaining({ code: "INVALID_SECRET" }));
  });

  it("isBase32", () => {
    expect(isBase32("JBSWY3DPEHPK3PXP")).toBe(true);
    expect(isBase32("jbsw y3dp")).toBe(true);
    expect(isBase32("")).toBe(false);
    expect(isBase32("hello!")).toBe(false);
    expect(isBase32("ABC1")).toBe(false);
  });
});

describe("hostile input (ReDoS regression)", () => {
  it("normalises long padding runs in linear time", () => {
    const start = performance.now();
    expect(normalizeBase32(`${"=".repeat(100_000)}x`)).toHaveLength(100_001);
    expect(normalizeBase32(`AB${"=".repeat(100_000)}`)).toBe("AB");
    expect(performance.now() - start).toBeLessThan(500);
  });
});
