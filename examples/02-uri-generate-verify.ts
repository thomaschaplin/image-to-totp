/**
 * No image needed: work with otpauth:// URIs and secrets directly, as both the client
 * (generate) and the server (verify).
 *
 *   node examples/02-uri-generate-verify.ts
 */
import assert from "node:assert/strict";
import {
  generate,
  generateTotp,
  parseUri,
  timeRemaining,
  verify,
} from "@thomaschaplin/image-to-totp/core";

const uri = "otpauth://totp/ACME%20Co:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co";

// Parse a URI into a plain, validated object.
const account = parseUri(uri);
console.log(account);

// Generate the current code: pass the URI, the parsed account, or plain options.
const code = await generate(uri);
console.log(`current code: ${code} (${timeRemaining()}s left)`);

// Deterministic codes for a fixed time: useful for snapshot tests.
const at2030 = await generate(account, { timestamp: Date.UTC(2030, 0, 1) });
console.log(`code at 2030-01-01T00:00:00Z: ${at2030}`);

// The low-level API, if you prefer explicit options.
const sha256 = await generateTotp({
  secret: account.secret,
  algorithm: "SHA256",
  digits: 8,
  period: 60,
});
console.log(`SHA256 / 8 digits / 60 s: ${sha256}`);

// Verify a code the way a server would. `null` means rejected; a number is the matched
// time-step offset (-1 = previous step, 0 = current, 1 = next).
assert.equal(await verify(account, code), 0);
assert.equal(await verify(account, "not-a-code"), null);
console.log("verification ok");
