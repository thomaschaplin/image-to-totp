# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [3.0.0] - 2026-12-05

A ground-up rewrite in modern TypeScript. See [docs/MIGRATING.md](docs/MIGRATING.md)
for how to upgrade, and [docs/ANALYSIS.md](docs/ANALYSIS.md) for the design notes.

### Fixed

- **Wrong codes for non-default parameters.** v2 always used SHA1, 6 digits and 30 s,
  whatever the QR code said.
- An image without a QR code crashed the process with an uncaught `TypeError` (it is
  now a rejected promise with `OtpError` code `NO_QR_CODE`).
- Invalid OTP types (such as `otpauth://topt/`) and invalid secrets were silently accepted.
- A label containing extra colons lost its issuer.
- A missing file threw synchronously instead of rejecting.
- Decode errors fell through to a `TypeError` on an undefined image.

### Added

- Image input from `Buffer`/`Uint8Array`, `ArrayBuffer`, `Blob`, `data:` and `file:`
  URLs, raw RGBA pixels, and `otpauth://` strings, as well as file paths.
- Multiple QR codes per image, plus rotated, inverted, JPEG, GIF, BMP and WebP images.
- `imageToAccount`, `imageToAccounts`, `imageToUri` and `readQrCodes`.
- `generate` and `verify` for TOTP, HOTP and Steam Guard, plus the low-level
  `generateTotp`, `generateHotp`, `verifyTotp` and `verifyHotp`.
- `waitForFreshTotp`, which avoids codes about to expire and codes already used.
- `parseUri` and `buildUri` for the Key URI format.
- Google Authenticator export and import: `parseMigrationUri` and `buildMigrationUri`.
- `generateSecret`, `timeRemaining`, `totpCounter`, and the Base32 helpers.
- Typed errors (`OtpError` with a stable `code`) and `isOtpError`.
- A CLI: `image-to-totp`, with `--json`, `--watch`, `--uri`, `--fresh`, `--verify`, `--time` and stdin input.
- A dependency-free, browser-safe `@thomaschaplin/image-to-totp/core` entry point.
- ESM and CommonJS builds with type definitions.

### Changed

- Requires Node.js 22 or later.
- Replaced `jimp`, `jsqr` and `otpauth` with a single dependency, `zxing-wasm`. OTP,
  Base32 and URI handling are now implemented in-house on top of Web Crypto.
- Tooling: TypeScript 7, Vitest, Biome and tsdown. CI tests Linux, Windows and macOS.
  Releases are automated with npm provenance.

## [2.1.3] - 2021

The last release of the original implementation.
