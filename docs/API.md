# API reference

```ts
import { … } from "@thomaschaplin/image-to-totp";       // everything
import { … } from "@thomaschaplin/image-to-totp/core";  // everything except image decoding: zero dependencies, browser-safe
```

Both entry points ship as ESM and CommonJS, with TypeScript declarations. Every function
that does cryptography is `async`, because it uses Web Crypto, which works the same in
Node, browsers, Deno, Bun and workers.

- [Types](#types)
- [Images](#images): `imageToTotp`, `imageToAccount`, `imageToAccounts`, `imageToUri`, `readQrCodes`, `configureQrReader`
- [Accounts](#accounts): `generate`, `verify`, `waitForFreshTotp`, `toAccount`, `parseAccounts`, `generateSecret`
- [Low-level OTP](#low-level-otp): `generateTotp`, `generateHotp`, `verifyTotp`, `verifyHotp`, `timeRemaining`, `totpCounter`
- [URIs](#uris): `parseUri`, `buildUri`, `isOtpUri`
- [Google Authenticator export](#google-authenticator-export): `parseMigrationUri`, `parseMigration`, `buildMigrationUri`
- [Base32](#base32): `base32Encode`, `base32Decode`, `isBase32`, `normalizeBase32`
- [Errors](#errors): `OtpError`, `isOtpError`

---

## Types

### `OtpAccount`

A fully resolved account. It is a plain, JSON-serialisable object, so you can store it in
a fixture file, an environment variable or a database.

```ts
interface OtpAccount {
  type: "totp" | "hotp" | "steam";
  issuer: string; // "GitHub" ("" if none)
  account: string; // "octocat" ("" if none)
  secret: string; // normalised Base32: uppercase, no padding or spaces
  algorithm: "SHA1" | "SHA256" | "SHA512";
  digits: number; // 6 by default; always 5 for steam
  period: number; // seconds, 30 by default (totp/steam)
  counter: number; // hotp only; 0 otherwise
}
```

### `AccountLike`

Most functions take an `AccountLike`, so you can pass whatever you have:

```ts
type AccountLike =
  | string // an otpauth:// URI (or otpauth-migration://; the first account is used)
  | OtpAccountInput; // a full OtpAccount, or a partial one with just { secret }

type OtpAccountInput = Partial<Omit<OtpAccount, "secret">> & { secret: string | Uint8Array };
```

```ts
await generate("otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP");
await generate({ secret: "JBSWY3DPEHPK3PXP" });
await generate({ secret: "jbsw y3dp ehpk 3pxp", digits: 8, algorithm: "SHA256" });
await generate(accountFromImageToAccount);
```

---

## Images

Available from the main entry point only.

### `ImageInput`

| Input                         | Notes                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| `string`: a file path         | Node only. Relative paths resolve from `process.cwd()`                                   |
| `string`: a `data:` URL       | e.g. `data:image/png;base64,iVBOR…`, as found in `<img src>` and `canvas.toDataURL()`    |
| `string`: an `otpauth://` URI | Returned as-is, with no image decoding                                                   |
| `URL`                         | `file:` and `data:` only. Download `http(s):` images yourself, so cookies and auth apply |
| `Uint8Array` / `Buffer`       | Encoded image bytes (PNG, JPEG, GIF, BMP, WebP, PSD, PNM)                                |
| `ArrayBuffer`                 | Same as above                                                                            |
| `Blob` / `File`               | Same as above                                                                            |
| `{ data, width, height }`     | Raw RGBA pixels (`ImageData`, or any compatible object)                                  |

### `imageToTotp(image, options?)`

```ts
imageToTotp(image: ImageInput, options?: { timestamp?: number; counter?: number }): Promise<string>
```

Decode the image and return the current code for the first OTP QR code in it. The
`algorithm`, `digits`, `period` and `type` from the QR code are all used.

```ts
await imageToTotp("./qr.png"); // "492039"
await imageToTotp(await page.locator("#qr").screenshot()); // Playwright / Puppeteer
await imageToTotp(buffer, { timestamp: Date.now() + 30_000 }); // the next code
```

### `imageToAccount(image)` and `imageToAccounts(image)`

```ts
imageToAccount(image: ImageInput): Promise<OtpAccount>
imageToAccounts(image: ImageInput): Promise<OtpAccount[]>
```

Decode the image and return the parsed account(s). `imageToAccounts` returns every
account: one image can hold several QR codes, and a Google Authenticator export QR code
holds many accounts. QR codes that are not OTP codes (website links, for example) are
skipped.

Rejects with `NO_QR_CODE` if no QR code was found, or `NO_OTP_URI` if none of them
contains an OTP URI.

```ts
const account = await imageToAccount("./qr.png");
// Store it, then generate codes later without decoding the image again:
await writeFile("2fa-account.json", JSON.stringify(account));
```

### `imageToUri(image)`

```ts
imageToUri(image: ImageInput): Promise<string>
```

Returns the raw text of the first OTP QR code, such as `otpauth://totp/…`.

### `readQrCodes(image)`

```ts
readQrCodes(image: ImageInput): Promise<string[]>
```

The lowest-level image function. It returns the text of every QR code found, whatever
it contains, or `[]` if there are none. It rejects only for unreadable input
(`FILE_NOT_FOUND`, `INVALID_INPUT`, `IMAGE_DECODE_FAILED`).

### `configureQrReader(config)`

```ts
configureQrReader(config: { wasmUrl?: string; wasmBinary?: ArrayBuffer }): void
```

Node never needs this. Browsers fetch `zxing_reader.wasm` from the jsDelivr CDN by
default. To self-host it, call this once before decoding:

```ts
// Vite
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
configureQrReader({ wasmUrl });
```

---

## Accounts

### `generate(account, options?)`

```ts
generate(account: AccountLike, options?: { timestamp?: number; counter?: number }): Promise<string>
```

Generate a code for any account type.

| Option      | Default           | Description                                    |
| ----------- | ----------------- | ---------------------------------------------- |
| `timestamp` | `Date.now()`      | Unix time in **milliseconds** (TOTP and Steam) |
| `counter`   | `account.counter` | Overrides the counter (HOTP)                   |

```ts
await generate(account); // now
await generate(account, { timestamp: Date.UTC(2030, 0, 1) }); // deterministic, e.g. for snapshot tests
await generate(hotpAccount, { counter: 42 });
```

### `verify(account, token, options?)`

```ts
verify(account: AccountLike, token: string, options?: { window?: number; timestamp?: number; counter?: number }): Promise<number | null>
```

Check a code. It returns the **offset** that matched, or `null` if none did.

- **TOTP/Steam:** checks `window` steps on either side of now (default `1`, so ±30 s).
  `0` means the current step, `-1` the previous one and `1` the next one.
- **HOTP:** checks `counter … counter + window` (default `window = 0`). After a match,
  store `counter + offset + 1` as the next counter.

Whitespace in the token is ignored, and so is letter case for Steam codes. The
comparison takes constant time.

```ts
const offset = await verify(account, "492039");
if (offset === null) throw new Error("Invalid code");
```

> **Replay protection** is the caller's job, because it needs storage: keep the last
> accepted time step (`totpCounter() + offset`) for each secret and reject codes at or
> before it. See [`examples/05-server-enrolment.ts`](../examples/05-server-enrolment.ts).

### `waitForFreshTotp(account, options?)`

```ts
waitForFreshTotp(account: AccountLike, options?: {
  minRemaining?: number;               // seconds, default 5
  exclude?: string | readonly string[];
  signal?: AbortSignal;
  now?: () => number;                  // clock, for tests
}): Promise<string>
```

Resolves with a TOTP code that stays valid for at least `minRemaining` seconds and is
not one of the `exclude`d codes. If the current code does not qualify, it waits for the
next time step (at most one period per excluded code). It removes the two most common
causes of flaky 2FA tests.

```ts
const first = await waitForFreshTotp(account); // ≥ 5 s left
const second = await waitForFreshTotp(account, { exclude: first }); // different from first
const third = await waitForFreshTotp(account, { minRemaining: 15, exclude: [first, second] });

// Cancel it with a timeout.
await waitForFreshTotp(account, { signal: AbortSignal.timeout(45_000) });
```

It rejects with `INVALID_PARAMETER` for HOTP accounts, or if `minRemaining` is not less
than the period. It rejects with `ABORTED` if the signal fires.

### `toAccount(input)`

```ts
toAccount(input: AccountLike): OtpAccount
```

Normalise and validate any `AccountLike` into a complete `OtpAccount`, filling in the
defaults. It throws an `OtpError` for invalid input.

### `parseAccounts(text)`

```ts
parseAccounts(text: string): OtpAccount[]
```

Parse the text of a QR code. An `otpauth://` URI gives one account, and an
`otpauth-migration://` export gives one or more.

### `generateSecret(bytes?)`

```ts
generateSecret(bytes = 20): string
```

A cryptographically random Base32 secret. `bytes` can be from 10 to 128. The default of
20 bytes (160 bits) is what RFC 4226 recommends, and it produces 32 characters.

---

## Low-level OTP

These functions take explicit options instead of an account. Use them when you need
full control or are implementing a server.

```ts
interface OtpOptions {
  secret: string | Uint8Array; // Base32 or raw key bytes
  algorithm?: "SHA1" | "SHA256" | "SHA512"; // default SHA1
  digits?: number; // 1–10, default 6
  encoder?: "numeric" | "steam"; // default numeric
}
```

### `generateTotp(options)` and `verifyTotp(options)`

```ts
generateTotp(options: OtpOptions & { period?: number; timestamp?: number; epoch?: number }): Promise<string>
verifyTotp(options: OtpOptions & { token: string; window?: number; period?; timestamp?; epoch? }): Promise<number | null>
```

`epoch` is T0 from RFC 6238, in seconds (default `0`).

```ts
await generateTotp({ secret: "JBSWY3DPEHPK3PXP" });
await generateTotp({ secret: keyBytes, algorithm: "SHA512", digits: 8, period: 60 });
await generateTotp({ secret: "JBSWY3DPEHPK3PXP", encoder: "steam" }); // "VH8YJ"-style code
```

### `generateHotp(options)` and `verifyHotp(options)`

```ts
generateHotp(options: OtpOptions & { counter: number | bigint }): Promise<string>
verifyHotp(options: OtpOptions & { counter: number | bigint; token: string; window?: number }): Promise<number | null>
```

`counter` can be a `bigint` for the full 64-bit range.

### `timeRemaining(options?)` and `totpCounter(options?)`

```ts
timeRemaining(options?: { period?: number; timestamp?: number; epoch?: number }): number
totpCounter(options?: { period?: number; timestamp?: number; epoch?: number }): number
```

`timeRemaining` gives the whole seconds (rounded up) until the current code expires,
from 1 to `period`. `totpCounter` gives the current time step,
`floor((timestamp / 1000 − epoch) / period)`.

---

## URIs

### `parseUri(uri)`

```ts
parseUri(uri: string): OtpAccount
```

Parses the [Key URI format](https://github.com/google/google-authenticator/wiki/Key-Uri-Format)
strictly, but tolerates what real apps produce:

- The scheme, type and algorithm are case-insensitive. `sha-256` is accepted.
- Secrets may be lowercase, `=`-padded or contain spaces. They are normalised.
- Labels are percent-decoded and split on the **first** colon into issuer and account.
  When the issuer itself contains a colon, the `issuer` parameter disambiguates it.
- The `issuer` parameter takes precedence over the label prefix.
- `otpauth://steam/…` and `otpauth://totp/…?encoder=steam` both give `type: "steam"`.
- HOTP URIs must include `counter`.
- A `#fragment` and unknown parameters are ignored. For duplicate parameters, the first one wins.

It throws `INVALID_URI`, `UNSUPPORTED_TYPE`, `INVALID_SECRET` or `INVALID_PARAMETER`.

### `buildUri(account)`

```ts
buildUri(account: OtpAccountInput): string
```

The inverse of `parseUri`: `parseUri(buildUri(a))` equals `a`. Parameters at their
default values are left out, for maximum compatibility with authenticator apps.

```ts
buildUri({ issuer: "ACME Co", account: "alice@example.com", secret: generateSecret() });
// "otpauth://totp/ACME%20Co:alice%40example.com?secret=…&issuer=ACME%20Co"
```

### `isOtpUri(text)`

`true` if the text starts with `otpauth://` or `otpauth-migration://`. Only the prefix
is checked.

---

## Google Authenticator export

Google Authenticator's _Transfer accounts_ feature encodes accounts as
`otpauth-migration://offline?data=<base64 protobuf>`.

### `parseMigrationUri(uri)` and `parseMigration(uri)`

```ts
parseMigrationUri(uri: string): OtpAccount[]
parseMigration(uri: string): { accounts: OtpAccount[]; batch: { index: number; size: number; id: number } }
```

Large exports span several QR codes. Use `batch` to check that you have them all
(`index` runs from `0` to `size - 1`, and `id` is shared by all of them).

```ts
const accounts = await imageToAccounts("google-authenticator-export.png");
```

### `buildMigrationUri(accounts, batch?)`

```ts
buildMigrationUri(accounts: readonly OtpAccountInput[], batch?: Partial<{ index; size; id }>): string
```

Creates an import QR payload for Google Authenticator. Only accounts Google
Authenticator supports are accepted: TOTP or HOTP, 6 or 8 digits, and a 30 s period.
Anything else throws `INVALID_PARAMETER`.

---

## Base32

RFC 4648 Base32, which is how OTP secrets are written.

```ts
base32Encode(bytes: Uint8Array, options?: { padding?: boolean }): string  // no padding by default
base32Decode(text: string): Uint8Array   // case-insensitive; ignores spaces, hyphens and padding
isBase32(text: string): boolean
normalizeBase32(text: string): string    // " jbsw y3dp== " → "JBSWY3DP"
```

`base32Decode` throws `INVALID_SECRET`, naming the bad character and its position.

---

## Errors

### `OtpError`

```ts
class OtpError extends Error {
  readonly name: "OtpError";
  readonly code: OtpErrorCode;
  readonly cause?: unknown; // the underlying error, where there is one
}
```

| `code`                      | Thrown by                                                                      |
| --------------------------- | ------------------------------------------------------------------------------ |
| `INVALID_URI`               | `parseUri`, `parseMigrationUri`, `toAccount`                                   |
| `INVALID_SECRET`            | anything that takes a secret                                                   |
| `INVALID_PARAMETER`         | invalid `digits`, `period`, `counter`, `algorithm`, `window` or `minRemaining` |
| `UNSUPPORTED_TYPE`          | `parseUri`, `buildUri`, `toAccount`                                            |
| `INVALID_MIGRATION_PAYLOAD` | `parseMigrationUri`                                                            |
| `NO_QR_CODE`                | `imageToAccount(s)`, `imageToUri`, `imageToTotp`                               |
| `NO_OTP_URI`                | the same functions as `NO_QR_CODE`                                             |
| `IMAGE_DECODE_FAILED`       | every image function                                                           |
| `FILE_NOT_FOUND`            | every image function, for a path input                                         |
| `INVALID_INPUT`             | every image function                                                           |
| `ABORTED`                   | `waitForFreshTotp`                                                             |

### `isOtpError(error, code?)`

A type guard: `isOtpError(e)` narrows `e` to `OtpError`, and
`isOtpError(e, "NO_QR_CODE")` also checks the code.
