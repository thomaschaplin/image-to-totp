# Migrating from v2 to v3

v3 is a ground-up rewrite. The v2 API, `imageToTotp(filePath)`, still works, so for
most users the upgrade is:

```sh
npm install --save-dev @thomaschaplin/image-to-totp@3
```

## Breaking changes

| v2                                                                        | v3                                                        | What to do                                                               |
| ------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| Node 10+                                                                  | **Node 22+**                                              | Upgrade Node. Every version older than 22 is end-of-life                 |
| Codes always used SHA1, 6 digits and 30 s                                 | The QR code's `algorithm`, `digits` and `period` are used | Nothing. If you had worked around the wrong codes, remove the workaround |
| Invalid URIs and secrets were accepted silently                           | They are rejected with `OtpError`                         | Handle `error.code` if you depended on lenient parsing of broken URIs    |
| An image without a QR code **crashed the process** (uncaught `TypeError`) | Rejects with `OtpError` code `NO_QR_CODE`                 | `try/catch` now works                                                    |
| A missing file threw synchronously                                        | Rejects with `FILE_NOT_FOUND`                             | Nothing, if you `await`                                                  |
| `jimp`, `jsqr` and `otpauth` were installed as dependencies               | Only `zxing-wasm`                                         | If your code imported those packages through this one, add them yourself |

The internal modules (`parse-qr-code`, `parse-totp-uri`, `parsed-qr-code-to-totp`) were
never exported, and they no longer exist.

## Before and after

```ts
// v2
import { imageToTotp } from "@thomaschaplin/image-to-totp";
const code = await imageToTotp(`${__dirname}/qr.png`);

// v3: the same call works, and so do these
const code = await imageToTotp(await page.locator("#qr").screenshot()); // no temp file
const account = await imageToAccount("qr.png"); // decode once
const next = await waitForFreshTotp(account, { exclude: code }); // no flaky logins
```

See the [CHANGELOG](../CHANGELOG.md) for everything that is new.
