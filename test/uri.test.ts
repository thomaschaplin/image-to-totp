import { describe, expect, it } from "vitest";
import { buildUri, isOtpUri, type OtpAccount, parseUri } from "../src/core.ts";

const DEFAULTS = { algorithm: "SHA1", digits: 6, period: 30, counter: 0 } as const;

describe("parseUri", () => {
  it.each<[string, Partial<OtpAccount>]>([
    [
      "otpauth://totp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXP&issuer=Example",
      { type: "totp", issuer: "Example", account: "alice@google.com", secret: "JBSWY3DPEHPK3PXP" },
    ],
    [
      // The full example from the Key URI format spec.
      "otpauth://totp/ACME%20Co:john.doe@email.com?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&issuer=ACME%20Co&algorithm=SHA1&digits=6&period=30",
      {
        issuer: "ACME Co",
        account: "john.doe@email.com",
        secret: "HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ",
      },
    ],
    [
      "otpauth://totp/Big%20Corporation%3A%20alice%40bigco.com?secret=JBSWY3DPEHPK3PXP",
      { issuer: "Big Corporation", account: "alice@bigco.com" },
    ],
    ["otpauth://totp/alice?secret=JBSWY3DPEHPK3PXP", { issuer: "", account: "alice" }],
    ["otpauth://totp/?secret=JBSWY3DPEHPK3PXP&issuer=Solo", { issuer: "Solo", account: "" }],
    ["otpauth://totp?secret=JBSWY3DPEHPK3PXP", { issuer: "", account: "" }],
    [
      "OTPAUTH://TOTP/x?secret=jbsw%20y3dp%20ehpk%203pxp%3D%3D&ALGORITHM=x",
      { type: "totp", secret: "JBSWY3DPEHPK3PXP" },
    ],
    [
      "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=sha-256&digits=8&period=60",
      { algorithm: "SHA256", digits: 8, period: 60 },
    ],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=SHA512", { algorithm: "SHA512" }],
    ["otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=42", { type: "hotp", counter: 42 }],
    [
      "otpauth://steam/Steam:bob?secret=JBSWY3DPEHPK3PXP",
      { type: "steam", digits: 5, issuer: "Steam" },
    ],
    [
      "otpauth://totp/Steam:bob?secret=JBSWY3DPEHPK3PXP&encoder=steam&digits=6",
      { type: "steam", digits: 5 },
    ],
    [
      // The issuer parameter takes precedence over the label prefix.
      "otpauth://totp/Old:alice?secret=JBSWY3DPEHPK3PXP&issuer=New",
      { issuer: "New", account: "alice" },
    ],
    [
      // Extra colons stay in the account (v2 lost the issuer here).
      "otpauth://totp/ACME:bob:ops?secret=JBSWY3DPEHPK3PXP",
      { issuer: "ACME", account: "bob:ops" },
    ],
    [
      // An issuer that contains a colon is matched against the issuer parameter.
      "otpauth://totp/A%3AB:bob?secret=JBSWY3DPEHPK3PXP&issuer=A%3AB",
      { issuer: "A:B", account: "bob" },
    ],
    [
      "  otpauth://totp/x?secret=JBSWY3DPEHPK3PXP#fragment  ",
      { account: "x", secret: "JBSWY3DPEHPK3PXP" },
    ],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&secret=GEZDGNBV", { secret: "JBSWY3DPEHPK3PXP" }],
    ["otpauth://totp/%E2%9C%93%20%E2%98%83?secret=JBSWY3DPEHPK3PXP", { account: "✓ ☃" }],
  ])("parses %s", (uri, expected) => {
    const parsed = parseUri(uri);
    expect(parsed).toMatchObject(expected);
    expect(Object.keys(parsed).sort()).toEqual([
      "account",
      "algorithm",
      "counter",
      "digits",
      "issuer",
      "period",
      "secret",
      "type",
    ]);
  });

  it("fills in defaults", () => {
    expect(parseUri("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP")).toEqual({
      type: "totp",
      issuer: "",
      account: "x",
      secret: "JBSWY3DPEHPK3PXP",
      ...DEFAULTS,
    });
  });

  it.each([
    ["short", "INVALID_URI"],
    ["https://example.com", "INVALID_URI"],
    ["otpauth:/totp/x?secret=A", "INVALID_URI"],
    ["otpauth://topt/x?secret=JBSWY3DPEHPK3PXP", "UNSUPPORTED_TYPE"],
    ["otpauth://totp/%E0%A4%A?secret=JBSWY3DPEHPK3PXP", "INVALID_URI"],
    ["otpauth://totp/x", "INVALID_SECRET"],
    ["otpauth://totp/x?secret=", "INVALID_SECRET"],
    ["otpauth://totp/x?secret=hello!", "INVALID_SECRET"],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5", "INVALID_PARAMETER"],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=six", "INVALID_PARAMETER"],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=0", "INVALID_PARAMETER"],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=11", "INVALID_PARAMETER"],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=0", "INVALID_PARAMETER"],
    ["otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=-30", "INVALID_PARAMETER"],
    ["otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP", "INVALID_PARAMETER"],
    ["otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1e3", "INVALID_PARAMETER"],
  ])("rejects %s with %s", (uri, code) => {
    expect(() => parseUri(uri)).toThrow(expect.objectContaining({ code, name: "OtpError" }));
  });

  it("never includes the secret in error messages", () => {
    expect(() => parseUri("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=x")).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("JBSWY3DPEHPK3PXP") }),
    );
    expect(() => parseUri("otpauth:/bad?secret=SUPERSECRET")).toThrow(/secret=\*\*\*/);
  });
});

describe("buildUri", () => {
  it("builds a minimal URI, leaving out default parameters", () => {
    expect(
      buildUri({ issuer: "ACME Co", account: "alice@example.com", secret: "jbsw y3dp ehpk 3pxp" }),
    ).toBe("otpauth://totp/ACME%20Co:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co");
    expect(buildUri({ secret: "JBSWY3DPEHPK3PXP" })).toBe(
      "otpauth://totp/?secret=JBSWY3DPEHPK3PXP",
    );
  });

  it("includes non-default parameters", () => {
    expect(
      buildUri({
        account: "a",
        secret: "JBSWY3DPEHPK3PXP",
        algorithm: "SHA512",
        digits: 8,
        period: 60,
      }),
    ).toBe("otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=SHA512&digits=8&period=60");
    expect(buildUri({ type: "hotp", account: "a", secret: "JBSWY3DPEHPK3PXP" })).toBe(
      "otpauth://hotp/a?secret=JBSWY3DPEHPK3PXP&counter=0",
    );
    expect(buildUri({ type: "steam", account: "a", secret: "JBSWY3DPEHPK3PXP", digits: 5 })).toBe(
      "otpauth://steam/a?secret=JBSWY3DPEHPK3PXP",
    );
  });

  it("encodes raw secret bytes", () => {
    const bytes = Uint8Array.of(0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef);
    expect(buildUri({ secret: bytes })).toBe("otpauth://totp/?secret=JBSWY3DPEHPK3PXP");
  });

  it.each<OtpAccount>([
    {
      type: "totp",
      issuer: "ACME Co",
      account: "alice@example.com",
      secret: "JBSWY3DPEHPK3PXP",
      ...DEFAULTS,
    },
    {
      type: "totp",
      issuer: "Weird & Co: Ltd?",
      account: "a+b c/d#e",
      secret: "JBSWY3DPEHPK3PXP",
      ...DEFAULTS,
      digits: 8,
    },
    {
      type: "hotp",
      issuer: "",
      account: "bob",
      secret: "GEZDGNBVGY3TQOJQ",
      ...DEFAULTS,
      counter: 7,
    },
    {
      type: "steam",
      issuer: "Steam",
      account: "gamer",
      secret: "JBSWY3DPEHPK3PXP",
      ...DEFAULTS,
      digits: 5,
    },
    {
      type: "totp",
      issuer: "X",
      account: "y",
      secret: "JBSWY3DPEHPK3PXP",
      ...DEFAULTS,
      algorithm: "SHA256",
      period: 15,
    },
  ])("round-trips %o", (account) => {
    expect(parseUri(buildUri(account))).toEqual(account);
  });

  it.each([
    [{ secret: "" }, "INVALID_SECRET"],
    [{ secret: "!!" }, "INVALID_SECRET"],
    [{ secret: "JBSWY3DP", type: "foo" as never }, "UNSUPPORTED_TYPE"],
    [{ secret: "JBSWY3DP", digits: 12 }, "INVALID_PARAMETER"],
    [{ secret: "JBSWY3DP", period: 0 }, "INVALID_PARAMETER"],
    [{ secret: "JBSWY3DP", type: "hotp" as const, counter: -1 }, "INVALID_PARAMETER"],
  ])("rejects %o", (input, code) => {
    expect(() => buildUri(input)).toThrow(expect.objectContaining({ code }));
  });
});

describe("isOtpUri", () => {
  it("detects both URI schemes", () => {
    expect(isOtpUri("otpauth://totp/x")).toBe(true);
    expect(isOtpUri("  OTPAUTH-MIGRATION://offline?data=x")).toBe(true);
    expect(isOtpUri("https://example.com")).toBe(false);
    expect(isOtpUri("./qr.png")).toBe(false);
  });
});

describe("hostile input (ReDoS regression)", () => {
  // Before the fix, 50k characters took several seconds. Linear parsing takes milliseconds,
  // so the generous limit keeps this stable on slow CI runners.
  const fast = (fn: () => unknown) => {
    const start = performance.now();
    try {
      fn();
    } catch {
      // Only the running time matters here.
    }
    return performance.now() - start;
  };

  it("parses long padding runs in linear time", () => {
    expect(fast(() => parseUri(`otpauth://totp/x?secret=${"=".repeat(50_000)}x`))).toBeLessThan(
      500,
    );
  });

  it("parses long labels with odd characters in linear time", () => {
    expect(fast(() => parseUri(`otpauth://${'"'.repeat(50_000)}#\nx`))).toBeLessThan(500);
    expect(fast(() => parseUri(`otpauth://totp${"/".repeat(50_000)}?secret=A#\n`))).toBeLessThan(
      500,
    );
  });

  it("ignores everything after #, including newlines", () => {
    expect(parseUri("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP#frag\nment").account).toBe("x");
  });
});
