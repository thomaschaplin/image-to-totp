import { describe, expect, it } from "vitest";
import {
  buildMigrationUri,
  type OtpAccount,
  parseMigration,
  parseMigrationUri,
} from "../src/core.ts";
import { ProtoWriter, readFields } from "../src/protobuf.ts";

// A real export payload, used in several open-source Google Authenticator tools: one
// TOTP account, "Example:alice@google.com", with the secret "Hello!\xde\xad\xbe\xef".
const REAL_EXPORT =
  "otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZSABKAEwAhABGAEgACjr4JKK%2Bf%2F%2F%2F%2F8B";

const toUri = (payload: Uint8Array) =>
  `otpauth-migration://offline?data=${encodeURIComponent(btoa(String.fromCharCode(...payload)))}`;

describe("parseMigrationUri", () => {
  it("decodes a real Google Authenticator export", () => {
    expect(parseMigrationUri(REAL_EXPORT)).toEqual([
      {
        type: "totp",
        issuer: "Example",
        account: "alice@google.com",
        secret: "JBSWY3DPEHPK3PXP",
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        counter: 0,
      },
    ]);
  });

  it("returns batch information", () => {
    const { batch } = parseMigration(REAL_EXPORT);
    expect(batch).toMatchObject({ index: 0, size: 1 });
    expect(Number.isInteger(batch.id)).toBe(true);
  });

  it("tolerates '+' decoded as a space, and base64url", () => {
    const decoded = decodeURIComponent(REAL_EXPORT.split("data=")[1] ?? "");
    expect(
      parseMigrationUri(`otpauth-migration://offline?data=${decoded.replace(/\+/g, " ")}`),
    ).toHaveLength(1);
    const base64url = decoded.replace(/\+/g, "-").replace(/\//g, "_");
    expect(parseMigrationUri(`otpauth-migration://offline?data=${base64url}`)).toHaveLength(1);
  });

  it("defaults unspecified enum values and keeps names without an issuer", () => {
    const entry = new ProtoWriter()
      .bytes(1, new Uint8Array([1, 2, 3, 4, 5]))
      .string(2, "solo")
      .finish();
    const [account] = parseMigrationUri(toUri(new ProtoWriter().bytes(1, entry).finish()));
    expect(account).toMatchObject({
      type: "totp",
      issuer: "",
      account: "solo",
      algorithm: "SHA1",
      digits: 6,
    });
  });

  it("skips unknown fields of every wire type", () => {
    const entry = new ProtoWriter().bytes(1, new Uint8Array([1, 2, 3, 4, 5])).finish();
    // field 9, wire type 1 (fixed64) and field 10, wire type 5 (fixed32)
    const payload = Uint8Array.from([
      ...new ProtoWriter().bytes(1, entry).finish(),
      0x49,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      0x55,
      1,
      2,
      3,
      4,
    ]);
    expect(parseMigrationUri(toUri(payload))).toHaveLength(1);
  });

  it.each([
    ["not a migration uri", "otpauth://totp/x?secret=A", "INVALID_URI"],
    ["missing data", "otpauth-migration://offline?foo=bar", "INVALID_URI"],
    ["invalid base64", "otpauth-migration://offline?data=%%%", "INVALID_MIGRATION_PAYLOAD"],
    ["truncated varint", toUri(Uint8Array.from([0x08, 0x80])), "INVALID_MIGRATION_PAYLOAD"],
    ["truncated field", toUri(Uint8Array.from([0x0a, 0x10, 1])), "INVALID_MIGRATION_PAYLOAD"],
    ["field number 0", toUri(Uint8Array.from([0x00])), "INVALID_MIGRATION_PAYLOAD"],
    ["bad wire type", toUri(Uint8Array.from([0x0b])), "INVALID_MIGRATION_PAYLOAD"],
    [
      "varint too long",
      toUri(Uint8Array.from([0x08, ...new Array(11).fill(0xff), 1])),
      "INVALID_MIGRATION_PAYLOAD",
    ],
    [
      "corrupt entry",
      toUri(Uint8Array.from([0x0a, 0x02, 0x08, 0x80])),
      "INVALID_MIGRATION_PAYLOAD",
    ],
    [
      "entry without a secret",
      toUri(new ProtoWriter().bytes(1, new ProtoWriter().string(2, "x").finish()).finish()),
      "INVALID_MIGRATION_PAYLOAD",
    ],
    [
      "MD5 algorithm",
      toUri(
        new ProtoWriter()
          .bytes(1, new ProtoWriter().bytes(1, Uint8Array.of(1)).varint(4, 4).finish())
          .finish(),
      ),
      "INVALID_MIGRATION_PAYLOAD",
    ],
  ])("rejects %s", (_, uri, code) => {
    expect(() => parseMigrationUri(uri)).toThrow(expect.objectContaining({ code }));
  });
});

describe("buildMigrationUri", () => {
  const accounts: OtpAccount[] = [
    {
      type: "totp",
      issuer: "GitHub",
      account: "octocat",
      secret: "JBSWY3DPEHPK3PXP",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      counter: 0,
    },
    {
      type: "totp",
      issuer: "",
      account: "plain",
      secret: "GEZDGNBVGY3TQOJQ",
      algorithm: "SHA256",
      digits: 8,
      period: 30,
      counter: 0,
    },
    {
      type: "hotp",
      issuer: "Bank",
      account: "me",
      secret: "MFRGGZDFMZTWQ2LK",
      algorithm: "SHA512",
      digits: 6,
      period: 30,
      counter: 12,
    },
  ];

  it("round-trips accounts through the export format", () => {
    expect(parseMigrationUri(buildMigrationUri(accounts))).toEqual(accounts);
  });

  it("writes batch information", () => {
    const uri = buildMigrationUri([{ secret: "JBSWY3DPEHPK3PXP" }], { index: 1, size: 3, id: -5 });
    expect(parseMigration(uri).batch).toEqual({ index: 1, size: 3, id: -5 });
  });

  it("accepts raw secret bytes and minimal input", () => {
    const [account] = parseMigrationUri(
      buildMigrationUri([{ secret: Uint8Array.of(1, 2, 3, 4, 5) }]),
    );
    expect(account).toMatchObject({ type: "totp", account: "", secret: "AEBAGBAF" });
  });

  it.each([
    [{ secret: "JBSWY3DP", type: "steam" as const }],
    [{ secret: "JBSWY3DP", digits: 7 }],
    [{ secret: "JBSWY3DP", period: 60 }],
    [{ secret: "JBSWY3DP", algorithm: "MD5" as never }],
  ])("rejects accounts Google Authenticator cannot represent: %o", (input) => {
    expect(() => buildMigrationUri([input])).toThrow(
      expect.objectContaining({ code: "INVALID_PARAMETER" }),
    );
  });
});

describe("protobuf helpers", () => {
  it("round-trips large varints", () => {
    const bytes = new ProtoWriter()
      .varint(1, 2n ** 63n)
      .varint(2, 0)
      .finish();
    expect(readFields(bytes).map((f) => f.varint)).toEqual([2n ** 63n, 0n]);
  });
});
