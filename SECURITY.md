# Security policy

## Supported versions

| Version | Supported                                     |
| ------- | --------------------------------------------- |
| 3.x     | ✅                                            |
| < 3.0   | ❌ (end-of-life dependencies; please upgrade) |

## Reporting a vulnerability

Please **do not** open a public issue. Report it privately through
[GitHub's private vulnerability reporting](https://github.com/thomaschaplin/image-to-totp/security/advisories/new).
You should get a response within a week.

## Handling secrets

A 2FA QR code contains the account's long-term secret. Anyone with the image can
generate valid codes.

- Use dedicated test accounts with this tool, never personal or production accounts.
- Keep QR screenshots, fixtures and saved accounts out of version control and logs.
- Pass secrets to CI through its secret store, and never through committed files.
