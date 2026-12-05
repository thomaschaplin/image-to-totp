# CLI reference

```sh
npx @thomaschaplin/image-to-totp <input...>           # run it without installing
npm install -g @thomaschaplin/image-to-totp           # or install it globally: `image-to-totp`
```

## Usage

```
image-to-totp [options] <input...>
```

### Inputs

| Input                         | Example                                                             |
| ----------------------------- | ------------------------------------------------------------------- |
| An image file                 | `image-to-totp qr.png`                                              |
| An OTP URI                    | `image-to-totp "otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP"` |
| A Google Authenticator export | `image-to-totp "otpauth-migration://offline?data=..."`              |
| stdin (`-`)                   | `cat qr.png \| image-to-totp -` (image bytes or a URI)              |

You can pass several inputs. When there is more than one account, each line is labelled.

### Options

| Option                 | Description                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `-u`, `--uri`          | Print the normalised `otpauth://` URI of each account instead of codes                                                      |
| `-j`, `--json`         | Print JSON. One account gives an object, several give an array. Secrets are hidden                                          |
| `--show-secret`        | Include `secret` in `--json` output                                                                                         |
| `-w`, `--watch`        | Keep printing codes as they change. Redraws in place on a terminal, prints one line per change when piped. Stop with Ctrl+C |
| `-t`, `--time <time>`  | Generate for a specific time: ISO 8601 (`2030-01-01T00:00:00Z`) or Unix milliseconds                                        |
| `-f`, `--fresh <secs>` | Wait until the code is valid for at least `<secs>` seconds (see `waitForFreshTotp`)                                         |
| `--verify <code>`      | Check a code against one account. Exit code `0` if valid, `1` if not                                                        |
| `--window <n>`         | Time steps of drift to allow with `--verify` (default `1`)                                                                  |
| `-h`, `--help`         | Show help                                                                                                                   |
| `-V`, `--version`      | Show the version                                                                                                            |

### Exit codes

| Code | Meaning                                                                   |
| ---- | ------------------------------------------------------------------------- |
| `0`  | Success, or `--verify` matched                                            |
| `1`  | An error (`error [CODE]: message` on stderr), or `--verify` did not match |
| `2`  | A usage error (bad or conflicting options)                                |

## Examples

```console
$ image-to-totp qr.png
492039

$ image-to-totp work.png personal.png
GitHub (octocat): 492039
Google (alice@gmail.com): 118230

$ image-to-totp --json qr.png
{
  "type": "totp",
  "issuer": "GitHub",
  "account": "octocat",
  "algorithm": "SHA1",
  "digits": 6,
  "period": 30,
  "counter": 0,
  "code": "492039",
  "remaining": 17
}

$ image-to-totp --uri qr.png
otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub

$ image-to-totp --watch qr.png
492039  (17s)

$ image-to-totp --time 2030-01-01T00:00:00Z qr.png
098407

$ image-to-totp --verify 492039 qr.png && echo ok
valid (offset 0)
ok

$ image-to-totp missing.png
error [FILE_NOT_FOUND]: Image file "missing.png" does not exist.
```

## Scripting

The default output is the bare code, so it composes well with other tools:

```sh
# Shell: log in with curl
CODE=$(image-to-totp --fresh 10 qr.png)
curl -d "otp=$CODE" https://example.test/login

# macOS: copy the current code to the clipboard
image-to-totp qr.png | pbcopy

# macOS: decode a QR code screenshot you just copied
pngpaste - | image-to-totp -

# Read a secret from an environment variable, and never write it to disk
image-to-totp "otpauth://totp/CI?secret=$TOTP_SECRET"
```

From other languages, such as Python with Selenium:

```python
import subprocess
code = subprocess.run(["npx", "image-to-totp", "qr.png"], capture_output=True, text=True, check=True).stdout.strip()
```
