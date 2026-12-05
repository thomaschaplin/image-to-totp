import { OtpError } from "./errors.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const LOOKUP: ReadonlyMap<string, number> = new Map([...ALPHABET].map((c, i) => [c, i]));

/**
 * Encode bytes as RFC 4648 Base32.
 *
 * @param bytes - The data to encode.
 * @param options.padding - Append `=` padding (default `false`, which is what authenticator apps expect).
 */
export const base32Encode = (bytes: Uint8Array, options: { padding?: boolean } = {}): string => {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  if (options.padding) out += "=".repeat((8 - (out.length % 8)) % 8);
  return out;
};

/**
 * Normalise a human-entered Base32 secret: uppercase it and remove whitespace, hyphens
 * and trailing `=` padding. `"jbsw y3dp-ehpk 3pxp=="` becomes `"JBSWY3DPEHPK3PXP"`.
 */
export const normalizeBase32 = (input: string): string => {
  const compact = input.replace(/[\s-]/g, "");
  // Trim trailing padding with a loop. The regex /=+$/ backtracks quadratically on
  // input like "====…x".
  let end = compact.length;
  while (end > 0 && compact.charCodeAt(end - 1) === 0x3d /* = */) end--;
  return compact.slice(0, end).toUpperCase();
};

/**
 * Decode an RFC 4648 Base32 string. The input is case-insensitive and may contain
 * spaces, hyphens and padding.
 *
 * @throws {OtpError} `INVALID_SECRET` if the input is empty or contains a character outside `A-Z2-7`.
 */
export const base32Decode = (input: string): Uint8Array => {
  const clean = normalizeBase32(input);
  if (clean.length === 0) throw new OtpError("INVALID_SECRET", "Secret is empty.");
  const out = new Uint8Array(Math.floor((clean.length * 5) / 8));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (let i = 0; i < clean.length; i++) {
    const char = clean.charAt(i);
    const value = LOOKUP.get(char);
    if (value === undefined) {
      throw new OtpError(
        "INVALID_SECRET",
        `Secret is not valid Base32: unexpected character "${char}" at position ${i}. ` +
          "Base32 uses only the letters A-Z and the digits 2-7.",
      );
    }
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (buffer >>> bits) & 0xff;
    }
  }
  return out;
};

/** `true` if `input` is a non-empty, decodable Base32 string. */
export const isBase32 = (input: string): boolean => {
  const clean = normalizeBase32(input);
  return clean.length > 0 && [...clean].every((c) => LOOKUP.has(c));
};
