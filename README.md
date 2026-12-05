<p align="center">
  <img src="assets/logo.png" alt="image-to-totp logo" width="180" height="180" />
</p>

<h1 align="center">image-to-totp</h1>

<p align="center">
  <strong>Turn 2FA QR codes into one-time passwords.</strong><br />
  Decode <code>otpauth://</code> QR images, then generate and verify TOTP/HOTP codes from Node, the browser or your terminal.<br />
  Built for automated browser tests that have to get past two-factor authentication.
</p>

<p align="center">
  <a href="https://github.com/thomaschaplin/image-to-totp/actions/workflows/ci.yml"><img src="https://github.com/thomaschaplin/image-to-totp/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/@thomaschaplin/image-to-totp"><img src="https://img.shields.io/npm/v/@thomaschaplin/image-to-totp" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@thomaschaplin/image-to-totp"><img src="https://img.shields.io/npm/dm/@thomaschaplin/image-to-totp" alt="npm downloads" /></a>
  <img src="https://img.shields.io/node/v/@thomaschaplin/image-to-totp" alt="Node version" />
  <img src="https://img.shields.io/badge/types-included-blue" alt="TypeScript types included" />
  <a href="LICENSE"><img src="https://img.shields.io/github/license/thomaschaplin/image-to-totp" alt="MIT license" /></a>
</p>

```ts
import { imageToTotp } from "@thomaschaplin/image-to-totp";

const code = await imageToTotp(await page.locator("#qr-code").screenshot()); // "492039"
```

---

## Why?

End-to-end tests for apps with two-factor authentication usually stall at the same step:
_"Scan this QR code with your authenticator app."_ A human reaches for a phone. A test
can't.

`image-to-totp` closes that gap. Your test screenshots the QR code, this library decodes
it, and the test types in the same code an authenticator app would show. The test then
keeps the parsed account and generates fresh codes for every later login.

It is also a complete, dependency-light OTP toolkit. Use it to add 2FA to your own server,
to migrate accounts out of Google Authenticator, or as a command-line authenticator.

## Features

- 📷 **Reads QR codes from anything**: file paths, `Buffer`s (such as `page.screenshot()`),
  `data:` URLs (such as `<img src>`), `Blob`s and raw pixels. PNG, JPEG, GIF, BMP and WebP
  are supported, including rotated, inverted and multiple QR codes per image.
- 🔐 **Correct OTPs**: TOTP (RFC 6238), HOTP (RFC 4226) and Steam Guard, with SHA1, SHA256
  and SHA512 and any number of digits or period length. Checked against the official RFC test vectors.
- 🧪 **Made for tests**: `waitForFreshTotp()` removes the two classic flaky-2FA failures
  (a code expiring in flight, and a server rejecting a reused code). Codes can also be
  generated for a fixed timestamp, so tests are deterministic.
- ✅ **Server-side verification** with a clock-drift window and constant-time comparison.
- 📦 **Google Authenticator import and export** (`otpauth-migration://`).
- 🖥️ **A CLI**: `npx @thomaschaplin/image-to-totp qr.png`.
- 🌍 **Runs everywhere**: the `/core` entry point has zero dependencies and works in Node,
  browsers, Deno, Bun and edge workers through Web Crypto.
- 🪶 **Small**: one runtime dependency ([`zxing-wasm`](https://github.com/Sec-ant/zxing-wasm)),
  used only for image decoding. Everything else is written in-house.
- 🧾 **Typed errors**: every failure is an `OtpError` with a stable `code`. Nothing crashes
  your test runner.
- 📘 **TypeScript first**, with ESM and CommonJS builds and full type definitions.

## Install

```sh
npm install --save-dev @thomaschaplin/image-to-totp
```

Requires **Node.js 22 or later**. Use `--save` instead of `--save-dev` if your
application uses it at runtime.

## Quick start

```ts
import { imageToTotp, imageToAccount, generate } from "@thomaschaplin/image-to-totp";

// The one-liner: image in, code out.
const code = await imageToTotp("./qr-code.png");

// Or parse it once, store the account, and generate codes whenever you need them.
const account = await imageToAccount("./qr-code.png");
// → { type: "totp", issuer: "GitHub", account: "octocat", secret: "JBSWY3DPEHPK3PXP",
//     algorithm: "SHA1", digits: 6, period: 30, counter: 0 }
const later = await generate(account);
```

No image at all? Plenty of sites print the secret as text under a "Can't scan it?" link.
Pass that secret or an `otpauth://` URI straight in:

```ts
import { generate } from "@thomaschaplin/image-to-totp";

await generate({ secret: "JBSWY3DPEHPK3PXP" });
await generate("otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME");
```

## Using it in end-to-end tests

### Playwright

```ts
import { test, expect } from "@playwright/test";
import { imageToAccount, waitForFreshTotp } from "@thomaschaplin/image-to-totp";

test("enable 2FA, then log in", async ({ page }) => {
  await page.goto("/settings/security/2fa");

  // 1. Screenshot just the QR code and decode it. No temporary files.
  const account = await imageToAccount(await page.locator("img.qr-code").screenshot());

  // 2. A code with at least 5 s of validity left can't expire mid-submit.
  const enrolCode = await waitForFreshTotp(account);
  await page.getByLabel("Verification code").fill(enrolCode);
  await page.getByRole("button", { name: "Enable" }).click();

  // 3. Log in again later. Exclude the code already used, because servers reject replays.
  await page.goto("/login");
  // ...username/password...
  await page
    .getByLabel("Verification code")
    .fill(await waitForFreshTotp(account, { exclude: enrolCode }));
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("Welcome")).toBeVisible();
});
```

A complete, runnable version (including a small demo app with real 2FA) is in
[`examples/playwright`](examples/playwright). CI runs it on every push.

**More recipes**, including Cypress, Puppeteer, WebdriverIO, Selenium, Jest and Vitest,
in-browser use, and storing accounts between test runs: [**docs/RECIPES.md**](docs/RECIPES.md)

### Why tests flake on 2FA, and how to stop it

| Symptom                                 | Cause                                                                           | Fix                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| "Invalid code", but only sometimes      | The code was generated with 1–2 s left and expired before the server checked it | `waitForFreshTotp(account)` (by default it waits until the code has ≥ 5 s left)       |
| The second login in a test always fails | The server rejects a code that was already used (replay protection)             | `waitForFreshTotp(account, { exclude: previousCode })`                                |
| Wrong codes for some sites only         | The QR code uses SHA256/SHA512, 8 digits or a 60 s period (v2 ignored these)    | Fixed in v3: every parameter in the QR code is used                                   |
| CI runner clock is off                  | Clock drift                                                                     | Sync the runner's clock (NTP). On the server side, `verify` allows ±1 step by default |

## Command line

```console
$ npx @thomaschaplin/image-to-totp qr.png
492039

$ image-to-totp --json qr.png
{ "type": "totp", "issuer": "GitHub", "account": "octocat", ..., "code": "492039", "remaining": 17 }

$ image-to-totp --watch qr.png          # live-updating codes
$ image-to-totp --uri qr.png            # print the decoded otpauth:// URI
$ image-to-totp --fresh 10 qr.png       # wait for a code with at least 10 s left
$ image-to-totp --verify 492039 qr.png  # exit code 0 if valid, 1 if not
$ cat qr.png | image-to-totp -          # read the image from stdin
```

Full reference: [**docs/CLI.md**](docs/CLI.md)

## API at a glance

Everything is exported from `@thomaschaplin/image-to-totp`. The image-free subset is also
available from `@thomaschaplin/image-to-totp/core`, which has zero dependencies and is safe
for browsers.

| Function                                                          | What it does                                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **From images**                                                   |                                                                               |
| `imageToTotp(image, opts?)`                                       | Image → current code. The original v2 API, now with every parameter respected |
| `imageToAccount(image)`                                           | Image → the first `OtpAccount`                                                |
| `imageToAccounts(image)`                                          | Image → every account (multiple QR codes, Google Authenticator exports)       |
| `imageToUri(image)`                                               | Image → the raw `otpauth://` text                                             |
| `readQrCodes(image)`                                              | Image → the text of every QR code (any content)                               |
| **Codes**                                                         |                                                                               |
| `generate(account, { timestamp?, counter? })`                     | The current code for any account type (TOTP, HOTP or Steam)                   |
| `verify(account, token, { window?, timestamp? })`                 | Check a code. Returns the matched offset, or `null`                           |
| `waitForFreshTotp(account, { minRemaining?, exclude?, signal? })` | A code that is safe to submit (see above)                                     |
| `generateTotp` / `generateHotp` / `verifyTotp` / `verifyHotp`     | Low-level, option-based RFC implementations                                   |
| `timeRemaining({ period? })` / `totpCounter()`                    | Seconds until the code changes, and the current time step                     |
| **URIs and secrets**                                              |                                                                               |
| `parseUri(uri)` / `buildUri(account)`                             | Parse or build `otpauth://` URIs                                              |
| `parseMigrationUri(uri)` / `buildMigrationUri(accounts)`          | Google Authenticator export and import                                        |
| `parseAccounts(text)` / `toAccount(input)`                        | Normalise any input into `OtpAccount`s                                        |
| `generateSecret(bytes = 20)`                                      | A cryptographically random Base32 secret                                      |
| `base32Encode` / `base32Decode` / `isBase32`                      | RFC 4648 Base32                                                               |

Every function has TSDoc comments, so your editor shows usage while you type. The
complete reference, with examples for every function and option, is in
[**docs/API.md**](docs/API.md).

### Accepted image inputs

| Input                   | Example                                                   |
| ----------------------- | --------------------------------------------------------- |
| File path               | `imageToTotp("./qr.png")`                                 |
| `Buffer` / `Uint8Array` | `imageToTotp(await page.screenshot())`                    |
| `data:` URL             | `imageToTotp(await img.getAttribute("src"))`              |
| `file:` URL             | `imageToTotp(new URL("./qr.png", import.meta.url))`       |
| `Blob` / `File`         | `imageToTotp(fileInput.files[0])`                         |
| `ArrayBuffer`           | `imageToTotp(await response.arrayBuffer())`               |
| Raw pixels              | `imageToTotp(ctx.getImageData(0, 0, w, h))`               |
| An `otpauth://` URI     | `imageToTotp("otpauth://totp/...")` (no decoding is done) |

SVG QR codes are not decoded directly. Screenshot the element instead, which works for
`<svg>`, `<canvas>` and `<img>` alike.

### Errors

Every failure is an `OtpError` with a stable, machine-readable `code`:

```ts
import { imageToTotp, isOtpError } from "@thomaschaplin/image-to-totp";

try {
  await imageToTotp(screenshot);
} catch (error) {
  if (isOtpError(error, "NO_QR_CODE")) {
    // The QR code wasn't on screen yet: wait and retry.
  }
  throw error;
}
```

| Code                        | Meaning                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------- |
| `FILE_NOT_FOUND`            | The image path does not exist                                                         |
| `INVALID_INPUT`             | Not a supported input type, or malformed pixels or `data:` URL                        |
| `IMAGE_DECODE_FAILED`       | The input isn't a decodable image (the message says why, e.g. "SVG is not supported") |
| `NO_QR_CODE`                | The image decoded, but contains no QR code                                            |
| `NO_OTP_URI`                | A QR code was found, but it isn't an OTP code (the message shows what it contains)    |
| `INVALID_URI`               | Malformed `otpauth://` or `otpauth-migration://` URI                                  |
| `UNSUPPORTED_TYPE`          | The OTP type isn't `totp`, `hotp` or `steam`                                          |
| `INVALID_SECRET`            | The secret is missing or isn't valid Base32                                           |
| `INVALID_PARAMETER`         | `digits`, `period`, `counter`, `algorithm` or `window` is out of range                |
| `INVALID_MIGRATION_PAYLOAD` | A corrupt Google Authenticator export                                                 |
| `ABORTED`                   | `waitForFreshTotp` was cancelled through its `AbortSignal`                            |

Error messages never include the secret.

## Supported formats

|                 |                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| URI schemes     | `otpauth://totp`, `otpauth://hotp`, `otpauth://steam` (also `encoder=steam`), `otpauth-migration://offline`                                                 |
| Algorithms      | SHA1 (default), SHA256, SHA512                                                                                                                              |
| Digits          | 1–10 (default 6). Steam always uses 5 alphanumeric characters                                                                                               |
| Period          | Any positive integer of seconds (default 30)                                                                                                                |
| Image formats   | PNG, JPEG, GIF, BMP, WebP, PSD, PNM, or raw RGBA                                                                                                            |
| Lenient parsing | Case-insensitive scheme, type and algorithm. Secrets may be lowercase, padded or contain spaces. `SHA-256` is accepted as SHA256. Labels may contain colons |

## How it works

```
image ──► decode image & find QR codes ──► parse otpauth:// URI ──► HMAC + truncate ──► "492039"
          (zxing-wasm, offline)             (validated OtpAccount)   (Web Crypto, RFC 4226/6238)
```

1. **Decoding.** The image bytes go to [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp),
   compiled to WebAssembly. It decodes the image format and finds every QR code. In Node
   the `.wasm` file loads from `node_modules`, with no network access.
2. **Parsing.** The QR code's text is parsed as a
   [Key URI](https://github.com/google/google-authenticator/wiki/Key-Uri-Format), or as
   a Google Authenticator migration payload (a small protobuf decoder handles it), into
   a validated `OtpAccount`.
3. **Generation.** `HMAC(secret, counter)` is computed with Web Crypto, then dynamically
   truncated (RFC 4226 §5.3) and formatted as digits or Steam characters.

The design notes, and a full analysis of the v2 codebase and the bugs v3 fixes, are in
[docs/ANALYSIS.md](docs/ANALYSIS.md).

## Security

- **Use dedicated test accounts.** A QR code _is_ the account's secret. Treat
  screenshots, fixtures and logs that contain one like passwords.
- **Never commit real secrets.** Store test secrets in your CI's secret store and pass
  them in as environment variables, for example
  `generate({ secret: process.env.TEST_TOTP_SECRET! })`.
- The CLI's `--json` output hides the secret unless you pass `--show-secret`, and error
  messages always redact it.
- `verify` uses a constant-time comparison. For a real server, also store the last
  accepted time step for each secret and reject codes at or before it. See
  [`examples/05-server-enrolment.ts`](examples/05-server-enrolment.ts).

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Migrating from v2

v3 is a ground-up rewrite, but `imageToTotp(path)` still works. Most users only need to
upgrade Node to 22 or later. The details are in [docs/MIGRATING.md](docs/MIGRATING.md).

## Development

```sh
git clone https://github.com/thomaschaplin/image-to-totp.git
cd image-to-totp
npm ci

npm test               # unit tests (Vitest)
npm run test:coverage  # tests with coverage thresholds (100% of lines and functions)
npm run lint           # Biome: lint and formatting
npm run typecheck      # tsc --noEmit
npm run build          # tsdown → dist/ (ESM, CJS, .d.ts)
npm run smoke          # install the packed tarball into a temp project and use it
npm run examples       # run every example in examples/
npm run check:package  # publint and are-the-types-wrong
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and guidelines.

### CI/CD

| Workflow                                       | When                                                | What                                                                                                                                                                                                             |
| ---------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ci.yml`](.github/workflows/ci.yml)           | Every push and PR                                   | Lint, typecheck, 100% coverage gate. Tests on Node 22/24/26 (Linux) and Node 24 (Windows, macOS). Tarball smoke test on every OS. Package checks. All examples, including the Playwright suite in a real browser |
| [`release.yml`](.github/workflows/release.yml) | A GitHub Release is published (or a manual dry run) | Runs every check again, verifies the tag matches `package.json`, then publishes to npm with [provenance](https://docs.npmjs.com/generating-provenance-statements)                                                |
| [`codeql.yml`](.github/workflows/codeql.yml)   | Every push and PR, plus weekly                      | GitHub CodeQL security analysis                                                                                                                                                                                  |
| [`dependabot.yml`](.github/dependabot.yml)     | Weekly                                              | Dependency and Action updates                                                                                                                                                                                    |

**To release:** bump the version (`npm version minor`), push the tag, and publish a GitHub
Release for it. The workflow does the rest, authenticating with npm Trusted Publishing, so
no token is stored. The one-time setup and the full release checklist are in
[docs/RELEASING.md](docs/RELEASING.md).

## Roadmap

The long-term aim is a fully open replacement for apps like Authy: scriptable, auditable
and portable.

- [x] Decode QR images, generate and verify TOTP/HOTP/Steam codes, CLI (v3.0)
- [x] Google Authenticator export and import
- [ ] Encrypted local vault for the CLI (`image-to-totp add qr.png`, `image-to-totp list`)
- [ ] Import from Aegis, 2FAS, andOTP and Bitwarden exports
- [ ] Render QR codes (export accounts to another device)
- [ ] Clipboard and screen-capture input for the CLI

Ideas and pull requests are welcome. Please open an issue first for anything large.

## License

[MIT](LICENSE) © Thomas Chaplin

<sub>Logo image by <a href="https://pixabay.com/users/mohamed_hassan-5229782/">mohamed Hassan</a> from <a href="https://pixabay.com/">Pixabay</a>.</sub>
