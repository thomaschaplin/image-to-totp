import { describe, expect, it } from "vitest";
import {
  base32Encode,
  generateHotp,
  generateTotp,
  type HashAlgorithm,
  timeRemaining,
  totpCounter,
  verifyHotp,
  verifyTotp,
} from "../src/core.ts";

const ascii = (s: string) => new TextEncoder().encode(s);

// RFC 4226, Appendix D.
const RFC4226_SECRET = ascii("12345678901234567890");
const RFC4226_CODES = [
  "755224",
  "287082",
  "359152",
  "969429",
  "338314",
  "254676",
  "287922",
  "162583",
  "399871",
  "520489",
];

// RFC 6238, Appendix B. Each algorithm uses its own key length.
const RFC6238_KEYS: Record<HashAlgorithm, Uint8Array> = {
  SHA1: ascii("12345678901234567890"),
  SHA256: ascii("12345678901234567890123456789012"),
  SHA512: ascii("1234567890123456789012345678901234567890123456789012345678901234"),
};
const RFC6238_VECTORS: Array<[number, HashAlgorithm, string]> = [
  [59, "SHA1", "94287082"],
  [59, "SHA256", "46119246"],
  [59, "SHA512", "90693936"],
  [1111111109, "SHA1", "07081804"],
  [1111111109, "SHA256", "68084774"],
  [1111111109, "SHA512", "25091201"],
  [1111111111, "SHA1", "14050471"],
  [1111111111, "SHA256", "67062674"],
  [1111111111, "SHA512", "99943326"],
  [1234567890, "SHA1", "89005924"],
  [1234567890, "SHA256", "91819424"],
  [1234567890, "SHA512", "93441116"],
  [2000000000, "SHA1", "69279037"],
  [2000000000, "SHA256", "90698825"],
  [2000000000, "SHA512", "38618901"],
  [20000000000, "SHA1", "65353130"],
  [20000000000, "SHA256", "77737706"],
  [20000000000, "SHA512", "47863826"],
];

describe("generateHotp (RFC 4226)", () => {
  it.each(RFC4226_CODES.map((code, counter) => [counter, code]))(
    "counter %i → %s",
    async (counter, code) => {
      await expect(generateHotp({ secret: RFC4226_SECRET, counter })).resolves.toBe(code);
    },
  );

  it("accepts the secret as Base32 and the counter as a bigint", async () => {
    const secret = base32Encode(RFC4226_SECRET);
    await expect(generateHotp({ secret, counter: 9n })).resolves.toBe("520489");
  });

  it("supports bigint counters beyond the safe-integer range", async () => {
    await expect(generateHotp({ secret: RFC4226_SECRET, counter: 2n ** 63n })).resolves.toMatch(
      /^\d{6}$/,
    );
  });

  it.each([-1, 1.5, Number.NaN])("rejects counter %s", async (counter) => {
    await expect(generateHotp({ secret: RFC4226_SECRET, counter })).rejects.toMatchObject({
      code: "INVALID_PARAMETER",
    });
  });

  it("rejects bigint counters that do not fit in 64 bits", async () => {
    for (const counter of [-1n, 2n ** 64n]) {
      await expect(generateHotp({ secret: RFC4226_SECRET, counter })).rejects.toMatchObject({
        code: "INVALID_PARAMETER",
      });
    }
  });
});

describe("generateTotp (RFC 6238)", () => {
  it.each(RFC6238_VECTORS)("T=%i %s → %s", async (seconds, algorithm, code) => {
    await expect(
      generateTotp({
        secret: RFC6238_KEYS[algorithm],
        algorithm,
        digits: 8,
        timestamp: seconds * 1000,
      }),
    ).resolves.toBe(code);
  });

  it("defaults to SHA1, 6 digits and 30 seconds", async () => {
    await expect(generateTotp({ secret: RFC6238_KEYS.SHA1, timestamp: 59_000 })).resolves.toBe(
      "287082",
    );
  });

  it("uses Date.now() when no timestamp is given", async () => {
    const code = await generateTotp({ secret: RFC6238_KEYS.SHA1 });
    const expected = await generateTotp({ secret: RFC6238_KEYS.SHA1, timestamp: Date.now() });
    expect(code).toBe(expected);
  });

  it("respects a custom period and epoch", async () => {
    // With period 60, T=59 is still step 0, the same as HOTP counter 0.
    await expect(
      generateTotp({ secret: RFC4226_SECRET, period: 60, timestamp: 59_000 }),
    ).resolves.toBe("755224");
    // With epoch 30, T=59 is step 0 as well.
    await expect(
      generateTotp({ secret: RFC4226_SECRET, epoch: 30, timestamp: 59_000 }),
    ).resolves.toBe("755224");
  });

  it("rejects timestamps before the epoch", async () => {
    await expect(
      generateTotp({ secret: RFC4226_SECRET, epoch: 100, timestamp: 0 }),
    ).rejects.toMatchObject({
      code: "INVALID_PARAMETER",
    });
  });

  it("pads codes with leading zeros", async () => {
    await expect(
      generateTotp({ secret: RFC6238_KEYS.SHA1, digits: 8, timestamp: 1111111109_000 }),
    ).resolves.toBe("07081804");
  });

  it.each([
    [{ digits: 0 }],
    [{ digits: 11 }],
    [{ period: 0 }],
    [{ algorithm: "MD5" as HashAlgorithm }],
    [{ encoder: "hex" as never }],
  ])("rejects invalid options %o", async (options) => {
    await expect(generateTotp({ secret: RFC4226_SECRET, ...options })).rejects.toMatchObject({
      code: "INVALID_PARAMETER",
    });
  });

  it("rejects an invalid Base32 secret", async () => {
    await expect(generateTotp({ secret: "not base32!" })).rejects.toMatchObject({
      code: "INVALID_SECRET",
    });
  });
});

describe("Steam Guard codes", () => {
  // Reference values from the `steam-totp` package for the secret JBSWY3DPEHPK3PXP.
  it.each([
    [0, "VH8YJ"],
    [1700000000, "2KM2P"],
    [2000000000, "HNCVQ"],
  ])("T=%i → %s", async (seconds, code) => {
    await expect(
      generateTotp({ secret: "JBSWY3DPEHPK3PXP", encoder: "steam", timestamp: seconds * 1000 }),
    ).resolves.toBe(code);
  });

  it("verifies Steam codes case-insensitively", async () => {
    const delta = await verifyTotp({
      secret: "JBSWY3DPEHPK3PXP",
      encoder: "steam",
      token: "vh8yj",
      timestamp: 0,
    });
    expect(delta).toBe(0);
  });
});

describe("verifyHotp", () => {
  it("returns the matching look-ahead offset", async () => {
    const base = { secret: RFC4226_SECRET, counter: 0 };
    await expect(verifyHotp({ ...base, token: "755224" })).resolves.toBe(0);
    await expect(verifyHotp({ ...base, token: "969429" })).resolves.toBe(null);
    await expect(verifyHotp({ ...base, token: "969429", window: 3 })).resolves.toBe(3);
  });

  it("ignores whitespace in the token", async () => {
    await expect(
      verifyHotp({ secret: RFC4226_SECRET, counter: 0, token: " 755 224 " }),
    ).resolves.toBe(0);
  });

  it("rejects tokens of the wrong length", async () => {
    await expect(
      verifyHotp({ secret: RFC4226_SECRET, counter: 0, token: "7552240" }),
    ).resolves.toBe(null);
    await expect(verifyHotp({ secret: RFC4226_SECRET, counter: 0, token: "" })).resolves.toBe(null);
  });

  it("validates the window", async () => {
    await expect(
      verifyHotp({ secret: RFC4226_SECRET, counter: 0, token: "755224", window: -1 }),
    ).rejects.toMatchObject({ code: "INVALID_PARAMETER" });
  });
});

describe("verifyTotp", () => {
  const secret = RFC4226_SECRET;
  // Timestamp 95 s is step 3; steps 2, 3 and 4 map to HOTP counters 2, 3 and 4.
  const timestamp = 95_000;

  it("accepts the current step", async () => {
    await expect(verifyTotp({ secret, timestamp, token: "969429" })).resolves.toBe(0);
  });

  it("accepts ±1 step by default and reports the direction", async () => {
    await expect(verifyTotp({ secret, timestamp, token: "359152" })).resolves.toBe(-1);
    await expect(verifyTotp({ secret, timestamp, token: "338314" })).resolves.toBe(1);
  });

  it("rejects codes outside the window", async () => {
    await expect(verifyTotp({ secret, timestamp, token: "287082" })).resolves.toBe(null);
    await expect(verifyTotp({ secret, timestamp, token: "287082", window: 2 })).resolves.toBe(-2);
    await expect(verifyTotp({ secret, timestamp, token: "359152", window: 0 })).resolves.toBe(null);
  });

  it("does not look before step 0", async () => {
    await expect(verifyTotp({ secret, timestamp: 0, token: "755224", window: 5 })).resolves.toBe(0);
  });

  it("validates the window", async () => {
    await expect(verifyTotp({ secret, token: "000000", window: 1.5 })).rejects.toMatchObject({
      code: "INVALID_PARAMETER",
    });
  });
});

describe("time helpers", () => {
  it("totpCounter computes the step", () => {
    expect(totpCounter({ timestamp: 59_000 })).toBe(1);
    expect(totpCounter({ timestamp: 59_000, period: 60 })).toBe(0);
    expect(totpCounter({ timestamp: 59_000, epoch: 30 })).toBe(0);
    expect(typeof totpCounter()).toBe("number");
  });

  it("timeRemaining counts down to the next step", () => {
    expect(timeRemaining({ timestamp: 0 })).toBe(30);
    expect(timeRemaining({ timestamp: 1 })).toBe(30);
    expect(timeRemaining({ timestamp: 29_000 })).toBe(1);
    expect(timeRemaining({ timestamp: 29_999 })).toBe(1);
    expect(timeRemaining({ timestamp: 30_000 })).toBe(30);
    expect(timeRemaining({ timestamp: 10_000, period: 60 })).toBe(50);
    expect(timeRemaining({ timestamp: 10_000, epoch: 5 })).toBe(25);
    const now = timeRemaining();
    expect(now).toBeGreaterThan(0);
    expect(now).toBeLessThanOrEqual(30);
  });

  it("timeRemaining validates the period", () => {
    expect(() => timeRemaining({ period: 0 })).toThrow(/period/);
  });
});
