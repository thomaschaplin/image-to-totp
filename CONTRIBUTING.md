# Contributing

Thanks for helping! Bug reports, docs fixes and features are all welcome. For larger
changes, please open an issue first so we can agree on the approach.

## Setup

```sh
git clone https://github.com/thomaschaplin/image-to-totp.git
cd image-to-totp
nvm use        # Node 24 (any version from 22 up works)
npm ci
npm test
```

## Project layout

```
src/
  index.ts        main entry: core + image decoding
  core.ts         browser-safe entry: everything without image decoding
  account.ts      generate / verify / waitForFreshTotp / toAccount / generateSecret
  otp.ts          RFC 4226 HOTP and RFC 6238 TOTP, plus Steam encoding
  uri.ts          otpauth:// parsing and building
  migration.ts    Google Authenticator otpauth-migration:// import and export
  protobuf.ts     a minimal protobuf reader and writer (internal)
  base32.ts       RFC 4648 Base32
  image.ts        image input handling: paths, URLs, buffers, blobs, pixels
  qr-reader.ts    zxing-wasm loading and configuration
  errors.ts       OtpError and its codes
  cli.ts          bin entry; the logic lives in cli/run.ts
test/             Vitest suites; helpers/qr.ts generates QR fixtures on the fly
examples/         runnable examples (`npm run examples`) and a Playwright project
scripts/          smoke test for the packed tarball
docs/             API, CLI, recipes, migration guide and design notes
```

## Guidelines

- **Tests first.** Every change needs tests. CI requires 100% line and function coverage.
  Add a known-answer test against an independent reference wherever possible (an RFC, or
  another implementation).
- **Dependencies.** Avoid new runtime dependencies. The bar: don't write something we
  shouldn't maintain ourselves (a QR decoder, for example). A few lines of code are better
  than a package.
- **Errors.** Throw `OtpError` with an existing code, or add a new code to
  `OtpErrorCode` and document it. Never put a secret in a message.
- **Public API.** Exported functions need TSDoc with an `@example`, plus an entry in
  `docs/API.md`.
- **Style.** `npm run lint:fix` formats and lints with Biome.

## Before opening a PR

```sh
npm run lint && npm run typecheck && npm run test:coverage && npm run build && npm run smoke && npm run examples
```

Add an entry under the unreleased section of `CHANGELOG.md`.

## Releasing (maintainers)

1. Update `CHANGELOG.md`, then run `npm version <major|minor|patch>` and push the commit and tag.
2. Publish a GitHub Release for the tag. The `Release` workflow tests, builds and
   publishes to npm with provenance.
3. Use _Actions → Release → Run workflow_ for a dry run at any time.

The one-time npm Trusted Publishing setup and troubleshooting are in
[docs/RELEASING.md](docs/RELEASING.md).
