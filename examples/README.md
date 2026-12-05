# Examples

Every example is runnable. They import the package by name, so build it first:

```sh
npm run build
npm run examples            # run them all (CI does this too)
node examples/01-image-to-code.ts   # or run one (Node 22.18+ runs TypeScript directly)
```

| File                                                                     | Shows                                                                                                      |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| [`01-image-to-code.ts`](01-image-to-code.ts)                             | QR image → code, from a path or from bytes; reading the account details                                    |
| [`02-uri-generate-verify.ts`](02-uri-generate-verify.ts)                 | Parse `otpauth://` URIs; generate codes now or at a fixed time; verify codes                               |
| [`03-fresh-codes-for-tests.ts`](03-fresh-codes-for-tests.ts)             | `waitForFreshTotp`: no expired or reused codes in tests                                                    |
| [`04-google-authenticator-export.ts`](04-google-authenticator-export.ts) | Google Authenticator export and import                                                                     |
| [`05-server-enrolment.ts`](05-server-enrolment.ts)                       | Adding 2FA to your own app, with replay protection                                                         |
| [`06-cli.sh`](06-cli.sh)                                                 | Every CLI mode                                                                                             |
| [`playwright/`](playwright)                                              | A full end-to-end test: a demo app with real 2FA, enrolled by screenshotting the QR code, then logged into |

## The Playwright example

```sh
npm run build                       # in the repository root
cd examples/playwright
npm install
npx playwright install chromium
npx playwright test
```

[`demo-app/server.ts`](playwright/demo-app/server.ts) is a small web app with real TOTP
2FA and replay protection. [`tests/two-factor.spec.ts`](playwright/tests/two-factor.spec.ts)
enrols by decoding the QR code from a screenshot, logs in, and checks that a reused code
is rejected.
