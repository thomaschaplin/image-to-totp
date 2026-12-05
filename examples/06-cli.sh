#!/usr/bin/env bash
# The CLI. After `npm install -g @thomaschaplin/image-to-totp` (or with `npx`), it is
# available as `image-to-totp`. Inside this repository, run the built file directly.
set -euo pipefail
cd "$(dirname "$0")/.."
cli="node dist/cli.mjs"

echo "# code from an image";                $cli examples/images/example1.png
echo "# code from a URI";                   $cli "otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME"
echo "# code at a fixed time";              $cli --time 2030-01-01T00:00:00Z examples/images/example1.png
echo "# decoded URI";                       $cli --uri examples/images/example2.png
echo "# JSON (secret hidden)";              $cli --json examples/images/example2.png
echo "# image from stdin";                  $cli - < examples/images/example1.png
code=$($cli examples/images/example1.png)
echo "# verify $code";                      $cli --verify "$code" examples/images/example1.png
