# Analysis of v2 and the case for v3

This document maps how `@thomaschaplin/image-to-totp` **v2.1.3** worked, lists the
defects found in it (each one reproduced, not guessed), and explains how v3 handles
each of them. It is the "why" behind the rewrite.

## 1. What v2 did

The use case: an automated browser test enrols a test user in 2FA, saves the
QR code the site shows as an image, and later needs the current 6-digit code to log in.

v2 had a single public function:

```ts
imageToTotp(filePath: string): Promise<string>
```

It was a three-stage pipeline:

```
 file path ──► parse-qr-code.ts ──────────► parse-totp-uri.ts ──► parsed-qr-code-to-totp.ts ──► "123456"
               fs.readFileSync               regex-based parse        otpauth.TOTP({ SHA1, 6, 30 })
               jimp.read  (decode PNG/JPEG)  of otpauth:// URI
               jsQR       (find QR, get text)
```

| Module                      | Responsibility                                                                                                        | Third-party dependency                                                    |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `parse-qr-code.ts`          | Check that the file exists, decode the image to RGBA pixels, and find the QR code                                     | `jimp` (≈ 4 MB of pure-JS image codecs), `jsqr` (unmaintained since 2020) |
| `parse-totp-uri.ts`         | Split `otpauth://TYPE/LABEL?PARAMS` with three regular expressions into `{ type, label: { issuer, account }, query }` | none                                                                      |
| `parsed-qr-code-to-totp.ts` | Generate the code                                                                                                     | `otpauth`                                                                 |
| `image-to-totp.ts`          | Glue code                                                                                                             | none                                                                      |

The tooling was TypeScript 4 targeting ES5 with `strict: false`, Jest 27 with `ts-jest`,
`kelonio` timing benchmarks, Stryker mutation testing, ESLint 8, Prettier 2, Husky 4,
and lint-staged. CI ran tests on Node 10, 12, 14 and 16. Releases were published by
hand with `release.sh` from a developer machine.

## 2. Defects found

Every item below was reproduced by building the v2 source and running it.

### Correctness

1. **Wrong codes for non-default parameters (critical).** `imageToTotp` hard-coded
   `algorithm: "SHA1", digits: 6, period: 30` and ignored the `algorithm`, `digits` and
   `period` values in the QR code. For
   `otpauth://totp/X:y?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8&period=60`
   the correct code was `77310988`, but v2 returned `228038`. The login fails and
   nothing says why.
2. **Issuer and label were swapped.** `generateTotpFromParsedQrCode(label.issuer,
   query.issuer, secret)` passed the _query issuer_ as the `label`. The codes were not
   affected, but the data model was wrong.
3. **The URI type was never validated.** `otpauth://topt/` (a typo), `otpauth://TYPE/…`
   and `otpauth://HTOP/…` all parsed "successfully". HOTP URIs were accepted, and then
   a TOTP was generated for them anyway.
4. **The secret was never validated.** An invalid Base32 secret only failed deep inside
   `otpauth`, with `Invalid character found:` and no context. A missing secret produced
   `undefined`.
5. **Labels with extra colons lost the issuer.** `ACME:bob:ops` split into three parts,
   so the issuer was dropped and the whole string became the account.
6. **The length check was wrong.** The check was `uri.length < 7`, but the error message
   said "greater than 7".

### Robustness

7. **The process crashed when an image had no QR code.** `jsQR` returns `null`, and
   `code.data` then threw `TypeError: Cannot read properties of null (reading 'data')`
   _inside a jimp callback_. That error was an **uncaught exception**, not a rejected
   promise. A `try/catch` around `await imageToTotp()` could not catch it, and it took
   down the test runner.
8. **Decode errors fell through.** After `reject(err)` there was no `return`, so the
   code went on to read `img.bitmap` from an undefined image.
9. **A missing file threw synchronously.** `parseQrCode` was not `async`, so a missing
   file threw before any promise existed. This was inconsistent with every other
   failure path.
10. **`Uint8ClampedArray(img.bitmap.data.buffer)` ignored `byteOffset`.** If a Buffer
    shares a pooled `ArrayBuffer`, this reads the wrong bytes. It was a latent bug.
11. **Only file paths were accepted.** There was no way to pass a `Buffer`, which is
    exactly what `page.screenshot()` in Playwright and Puppeteer returns. Every test
    first had to write a temporary file.

### Tests and tooling

12. **The invalid-URI tests could not fail.** They used `try { … } catch { expect(…) }`
    without `expect.assertions()`. `parseTotpUri("otpauth://topt/")` never throws, so
    the test passed vacuously. Its expected message ("does not pass the regex criteria")
    did not exist anywhere in the code.
13. **Timing assertions made CI flaky.** `kelonio` asserted `meanUnder: 1` (ms) on shared
    CI runners.
14. **There were no known-answer tests.** No test checked a code against the RFC 4226 or
    RFC 6238 test vectors. The tests only checked "is a 6-character string".
15. **Every runtime and dependency was out of date.** Node 10–16 had all reached end of
    life. `jimp` and `jest` both had breaking changes, so the dependencies could not be
    upgraded without a rewrite (the reason for this project).
16. **`strict: false` and an ES5 target.** This brought large down-levelled output and
    no null-safety, which is how defects 7 and 8 got in.

### Missing features (for the niche)

- Codes could not be computed for a specific time, which tests need to be deterministic.
- There was no way to wait for a fresh code. A test that logs in twice inside 30 s is
  rejected by replay protection, and a code with 1 s left expires in flight.
- There was no verification helper, so a test could not act as the server.
- HOTP, Steam Guard and Google Authenticator export QR codes (`otpauth-migration://`)
  were not supported.
- The parsed account was not exposed, so callers could not read the issuer or secret.
- There was no CLI and no browser support.

## 3. How v3 addresses each point

| v2 problem                  | v3                                                                                                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hard-coded SHA1/6/30        | Every parameter is parsed, validated and used. Tested against the **RFC 4226 and RFC 6238 vectors** for SHA1, SHA256 and SHA512                                                                                                                  |
| Loose regex parser          | A strict, documented parser for the [Key URI format](https://github.com/google/google-authenticator/wiki/Key-Uri-Format). Errors are typed (`OtpError` with a `code`) and tell you what to fix                                                   |
| Uncaught crashes            | Every failure is a rejected promise with a typed error (`NO_QR_CODE`, `IMAGE_DECODE_FAILED`, `FILE_NOT_FOUND`, …)                                                                                                                                |
| File paths only             | Accepts paths, `file:` URLs, `Buffer`/`Uint8Array`, `ArrayBuffer`, `Blob`, raw RGBA pixel data, or an `otpauth://` string directly                                                                                                               |
| `jimp` + `jsqr` + `otpauth` | **One** runtime dependency: `zxing-wasm`, which decodes PNG/JPEG/GIF/BMP/WebP and QR codes in WebAssembly and runs fully offline. Base32, HOTP, TOTP, Steam, URI parsing and protobuf (for migration codes) are written in-house with Web Crypto |
| Node only                   | The core (`/core` entry point) has no dependencies and runs in browsers, Deno, Bun and workers                                                                                                                                                   |
| Vacuous tests               | Vitest with enforced coverage thresholds, RFC known-answer tests, image round-trips, CLI tests, and a smoke test of the _packed tarball_ in CI                                                                                                   |
| Manual release              | A tag-triggered GitHub Actions release with npm provenance                                                                                                                                                                                       |
