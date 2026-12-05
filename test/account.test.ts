import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMigrationUri,
  generate,
  generateSecret,
  generateTotp,
  isBase32,
  isOtpError,
  OtpError,
  parseAccounts,
  toAccount,
  verify,
  waitForFreshTotp,
} from "../src/core.ts";

const SECRET = "JBSWY3DPEHPK3PXP";
const URI = `otpauth://totp/ACME:alice?secret=${SECRET}&issuer=ACME`;

describe("parseAccounts", () => {
  it("returns one account for otpauth:// and many for an export", () => {
    expect(parseAccounts(URI)).toHaveLength(1);
    const exported = buildMigrationUri([{ secret: SECRET }, { secret: "GEZDGNBV" }]);
    expect(parseAccounts(` ${exported}`)).toHaveLength(2);
  });
});

describe("toAccount", () => {
  it("parses strings", () => {
    expect(toAccount(URI)).toMatchObject({ issuer: "ACME", account: "alice" });
  });

  it("fills in defaults for partial objects", () => {
    expect(toAccount({ secret: "jbsw y3dp ehpk 3pxp" })).toEqual({
      type: "totp",
      issuer: "",
      account: "",
      secret: SECRET,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      counter: 0,
    });
    expect(toAccount({ secret: Uint8Array.of(1, 2, 3, 4, 5) }).secret).toBe("AEBAGBAF");
    expect(toAccount({ secret: SECRET, type: "steam", digits: 8 }).digits).toBe(5);
  });

  it.each([
    [{ secret: "" }, "INVALID_SECRET"],
    [{ secret: "!" }, "INVALID_SECRET"],
    [{ secret: SECRET, type: "x" as never }, "UNSUPPORTED_TYPE"],
    [{ secret: SECRET, algorithm: "MD5" as never }, "INVALID_PARAMETER"],
    [{ secret: SECRET, digits: 0 }, "INVALID_PARAMETER"],
    [{ secret: SECRET, period: 0 }, "INVALID_PARAMETER"],
    [{ secret: SECRET, counter: -1 }, "INVALID_PARAMETER"],
  ])("rejects %o", (input, code) => {
    expect(() => toAccount(input)).toThrow(expect.objectContaining({ code }));
  });

  it("rejects an export that contains no accounts", () => {
    expect(() => toAccount(buildMigrationUri([]))).toThrow(
      expect.objectContaining({ code: "INVALID_URI" }),
    );
  });
});

describe("generate / verify", () => {
  const timestamp = Date.UTC(2030, 0, 1);

  it("generates TOTP codes that match the low-level API", async () => {
    const expected = await generateTotp({ secret: SECRET, timestamp });
    await expect(generate(URI, { timestamp })).resolves.toBe(expected);
    await expect(generate({ secret: SECRET }, { timestamp })).resolves.toBe(expected);
    await expect(generate(URI)).resolves.toMatch(/^\d{6}$/);
  });

  it("respects every account parameter", async () => {
    const account = { secret: SECRET, algorithm: "SHA256" as const, digits: 8, period: 60 };
    const expected = await generateTotp({ ...account, timestamp });
    await expect(generate(account, { timestamp })).resolves.toBe(expected);
    expect(expected).toHaveLength(8);
  });

  it("generates HOTP codes from the account or an overriding counter", async () => {
    const hotp = { type: "hotp" as const, secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", counter: 1 };
    await expect(generate(hotp)).resolves.toBe("287082");
    await expect(generate(hotp, { counter: 9 })).resolves.toBe("520489");
    await expect(verify(hotp, "287082")).resolves.toBe(0);
    await expect(verify(hotp, "359152")).resolves.toBe(null);
    await expect(verify(hotp, "359152", { window: 1 })).resolves.toBe(1);
    await expect(verify(hotp, "520489", { counter: 9 })).resolves.toBe(0);
  });

  it("generates and verifies Steam codes", async () => {
    const steam = `otpauth://steam/Steam:x?secret=${SECRET}`;
    await expect(generate(steam, { timestamp: 0 })).resolves.toBe("VH8YJ");
    await expect(verify(steam, "VH8YJ", { timestamp: 0 })).resolves.toBe(0);
  });

  it("verifies TOTP codes with a window", async () => {
    const code = await generate(URI, { timestamp });
    await expect(verify(URI, code, { timestamp })).resolves.toBe(0);
    await expect(verify(URI, code, { timestamp: timestamp + 30_000 })).resolves.toBe(-1);
    await expect(verify(URI, code, { timestamp: timestamp + 60_000 })).resolves.toBe(null);
    await expect(verify(URI, code, { timestamp: timestamp + 60_000, window: 2 })).resolves.toBe(-2);
    await expect(verify(URI, code)).resolves.not.toBe(undefined);
  });
});

/**
 * Fake only the clock and timers. Web Crypto settles on the real event loop, so
 * `drive` steps fake time forward and yields to real I/O in between until the promise settles.
 */
const fakeClock = (now: number) =>
  vi.useFakeTimers({ now, toFake: ["setTimeout", "clearTimeout", "Date"] });

const drive = async <T>(promise: Promise<T>): Promise<T> => {
  let settled = false;
  promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  // Time only moves when a timer is pending, so every jump lands exactly on a timer.
  for (let i = 0; i < 100_000 && !settled; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
  }
  return promise;
};

describe("waitForFreshTotp", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns immediately when the current code has enough time left", async () => {
    const now = () => 1_000; // 29 s remaining
    const code = await waitForFreshTotp(URI, { now });
    expect(code).toBe(await generate(URI, { timestamp: 1_000 }));
  });

  it("waits for the next step when too little time is left", async () => {
    fakeClock(28_000); // 2 s remaining, below the 5 s default
    const code = await drive(waitForFreshTotp(URI));
    expect(code).toBe(await generate(URI, { timestamp: 30_000 }));
    expect(Date.now()).toBe(30_025);
  });

  it("skips excluded codes", async () => {
    fakeClock(0);
    const first = await generate(URI, { timestamp: 0 });
    const second = await drive(waitForFreshTotp(URI, { exclude: first, minRemaining: 0 }));
    expect(second).not.toBe(first);
    expect(second).toBe(await generate(URI, { timestamp: 30_000 }));

    const third = await drive(waitForFreshTotp(URI, { exclude: [first, second], minRemaining: 0 }));
    expect(third).toBe(await generate(URI, { timestamp: 60_000 }));
  });

  it("can be aborted while waiting", async () => {
    fakeClock(29_000);
    const controller = new AbortController();
    const promise = waitForFreshTotp(URI, { signal: controller.signal });
    controller.abort(new Error("test over"));
    await expect(promise).rejects.toMatchObject({ code: "ABORTED" });
  });

  it("rejects immediately if the signal is already aborted", async () => {
    await expect(
      waitForFreshTotp(URI, { signal: AbortSignal.abort(), now: () => 29_000 }),
    ).rejects.toMatchObject({ code: "ABORTED" });
  });

  it("gives up rather than spinning forever when the clock is stuck", async () => {
    fakeClock(0);
    const code = await generate(URI, { timestamp: 0 });
    const promise = waitForFreshTotp(URI, { exclude: code, minRemaining: 0, now: () => 0 });
    await expect(drive(promise)).rejects.toMatchObject({ code: "INVALID_PARAMETER" });
  });

  it.each([-1, 30, 31, Number.NaN])("rejects minRemaining %s", async (minRemaining) => {
    await expect(waitForFreshTotp(URI, { minRemaining })).rejects.toMatchObject({
      code: "INVALID_PARAMETER",
    });
  });

  it("rejects HOTP accounts", async () => {
    await expect(waitForFreshTotp({ type: "hotp", secret: SECRET })).rejects.toMatchObject({
      code: "INVALID_PARAMETER",
    });
  });
});

describe("generateSecret", () => {
  it("generates 160-bit Base32 secrets by default", () => {
    const secret = generateSecret();
    expect(secret).toHaveLength(32);
    expect(isBase32(secret)).toBe(true);
    expect(generateSecret()).not.toBe(secret);
  });

  it("supports custom lengths within limits", () => {
    expect(generateSecret(32)).toHaveLength(52);
    expect(() => generateSecret(4)).toThrow(OtpError);
  });
});

describe("errors", () => {
  it("isOtpError narrows by code", () => {
    const error = new OtpError("NO_QR_CODE", "x");
    expect(isOtpError(error)).toBe(true);
    expect(isOtpError(error, "NO_QR_CODE")).toBe(true);
    expect(isOtpError(error, "INVALID_URI")).toBe(false);
    expect(isOtpError(new Error("x"))).toBe(false);
    expect(error.name).toBe("OtpError");
    expect(error).toBeInstanceOf(Error);
  });
});
