# Recipes

Copy-paste solutions for common setups.

- [Playwright](#playwright)
- [Cypress](#cypress)
- [Puppeteer](#puppeteer)
- [WebdriverIO](#webdriverio)
- [Selenium WebDriver (JavaScript)](#selenium-webdriver-javascript)
- [Other languages (Python, Java, C#, …)](#other-languages)
- [Reusing an account across tests and runs](#reusing-an-account-across-tests-and-runs)
- [Unit tests: deterministic codes](#unit-tests-deterministic-codes)
- [Adding 2FA to your own server](#adding-2fa-to-your-own-server)
- [In the browser](#in-the-browser)
- [Troubleshooting](#troubleshooting)

---

## Playwright

```ts
import { expect, test } from "@playwright/test";
import { imageToAccount, waitForFreshTotp } from "@thomaschaplin/image-to-totp";

test("set up 2FA", async ({ page }) => {
  await page.goto("/account/security");
  await page.getByRole("button", { name: "Enable two-factor authentication" }).click();

  // Screenshot only the QR code element: it works for <img>, <canvas> and <svg>.
  const qr = page.getByRole("img", { name: /qr code/i });
  await expect(qr).toBeVisible();
  const account = await imageToAccount(await qr.screenshot());

  await page.getByLabel("Code").fill(await waitForFreshTotp(account));
  await page.getByRole("button", { name: "Verify" }).click();
});
```

If the QR code is an `<img>` with a `data:` URL, you can skip the screenshot:

```ts
const account = await imageToAccount((await qr.getAttribute("src")) ?? "");
```

A complete, runnable project is in [`examples/playwright`](../examples/playwright).

## Cypress

Cypress specs run in the browser, so do the decoding in Node with a task:

```ts
// cypress.config.ts
import { defineConfig } from "cypress";
import { imageToAccount, waitForFreshTotp, type OtpAccount } from "@thomaschaplin/image-to-totp";

export default defineConfig({
  e2e: {
    setupNodeEvents(on) {
      on("task", {
        // Accepts a data: URL (from <img src> or canvas.toDataURL()) or a file path.
        accountFromImage: (image: string) => imageToAccount(image),
        freshTotp: ({ account, exclude }: { account: OtpAccount; exclude?: string }) =>
          waitForFreshTotp(account, exclude ? { exclude } : {}),
      });
    },
  },
});
```

```ts
// cypress/e2e/2fa.cy.ts
it("sets up 2FA", () => {
  cy.visit("/account/security");
  cy.get("img#qr")
    .invoke("attr", "src") // a data: URL
    .then((src) => cy.task("accountFromImage", src))
    .then((account) => cy.task("freshTotp", { account }))
    .then((code) => cy.get("input[name=code]").type(String(code)));
  cy.contains("button", "Verify").click();
});
```

For a `<canvas>`, get the data URL with `cy.get("canvas").then(($c) => $c[0].toDataURL())`.
For a screenshot, use the path from `cy.screenshot()`: its `onAfterScreenshot` callback
receives `{ path }`.

> The task waits up to one period (30 s) when it needs a fresh code. Set `taskTimeout`
> above that (for example 45000) in the Cypress config.

## Puppeteer

```ts
import puppeteer from "puppeteer";
import { imageToTotp } from "@thomaschaplin/image-to-totp";

const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.goto("https://example.test/2fa/setup");

const qr = await page.waitForSelector("#qr-code");
const code = await imageToTotp(await qr!.screenshot());
await page.type("input[name=otp]", code);
```

## WebdriverIO

```ts
import { imageToTotp } from "@thomaschaplin/image-to-totp";

const qr = await $("#qr-code");
const base64 = await browser.takeElementScreenshot(qr.elementId);
const code = await imageToTotp(Buffer.from(base64, "base64"));
await $("input[name=otp]").setValue(code);
```

## Selenium WebDriver (JavaScript)

```ts
import { Builder, By } from "selenium-webdriver";
import { imageToTotp } from "@thomaschaplin/image-to-totp";

const driver = await new Builder().forBrowser("chrome").build();
await driver.get("https://example.test/2fa/setup");

const qr = await driver.findElement(By.css("#qr-code"));
const code = await imageToTotp(Buffer.from(await qr.takeScreenshot(), "base64"));
await driver.findElement(By.name("otp")).sendKeys(code);
```

## Other languages

Use the [CLI](CLI.md). It prints the bare code on stdout and exits non-zero on error.

```python
# Python + Selenium
import subprocess
qr_element.screenshot("qr.png")
code = subprocess.run(["npx", "@thomaschaplin/image-to-totp", "--fresh", "5", "qr.png"],
                      capture_output=True, text=True, check=True).stdout.strip()
```

```java
// Java
Process p = new ProcessBuilder("npx", "@thomaschaplin/image-to-totp", "qr.png").start();
String code = new String(p.getInputStream().readAllBytes()).trim();
```

To skip the temporary file, pipe the PNG bytes to `image-to-totp -`.

## Reusing an account across tests and runs

Decode the QR code once, then keep the account. It is plain JSON.

**Within a run (Playwright):** enrol in a setup project and save the account next to
the auth state:

```ts
// auth.setup.ts
import { writeFile } from "node:fs/promises";
const account = await imageToAccount(await page.locator("#qr").screenshot());
await writeFile("playwright/.auth/totp.json", JSON.stringify(account));

// any.spec.ts
import account from "../playwright/.auth/totp.json" with { type: "json" };
const code = await waitForFreshTotp(account);
```

**Across runs (CI):** enrol your test user once by hand, then save the secret, or the
whole `otpauth://` URI, as a CI secret:

```ts
const code = await waitForFreshTotp(process.env.TEST_USER_TOTP_URI!);
```

Keep `playwright/.auth/` out of git (add it to `.gitignore`): it contains a live secret.

## Unit tests: deterministic codes

Pass a fixed `timestamp` instead of mocking the clock:

```ts
import { generate, verify } from "@thomaschaplin/image-to-totp";

const account = { secret: "JBSWY3DPEHPK3PXP" };
const T = Date.UTC(2030, 0, 1);

expect(await generate(account, { timestamp: T })).toBe("098407");
expect(await verify(account, "098407", { timestamp: T + 30_000 })).toBe(-1); // previous step
```

`waitForFreshTotp` takes a `now` clock option, and also works with fake timers.

## Adding 2FA to your own server

```ts
import { buildUri, generateSecret, totpCounter, verify } from "@thomaschaplin/image-to-totp/core";

// Enrolment
const secret = generateSecret();                       // store it encrypted, per user
const uri = buildUri({ issuer: "My App", account: user.email, secret });
// Render `uri` as a QR code with any QR library, and show `secret` as text as a fallback.

// Login
const offset = await verify({ secret }, submittedCode); // ±1 step for clock drift
if (offset === null) return reject();
const step = totpCounter() + offset;
if (step <= user.lastTotpStep) return reject();         // replay protection
user.lastTotpStep = step;
```

Rate-limit attempts as well. A 6-digit code can be brute-forced without a limit.

## In the browser

The `/core` entry point has no dependencies and works with any bundler:

```ts
import { generate, parseUri } from "@thomaschaplin/image-to-totp/core";
```

The main entry point also works in browsers. Image decoding fetches
`zxing_reader.wasm` from jsDelivr by default. To self-host it:

```ts
import { configureQrReader, imageToTotp } from "@thomaschaplin/image-to-totp";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url"; // Vite syntax

configureQrReader({ wasmUrl });
const code = await imageToTotp(fileInput.files[0]);
```

## Troubleshooting

| Problem                                           | Fix                                                                                                                                                                                                                         |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NO_QR_CODE`                                      | Screenshot only the QR element, after it has rendered (`await expect(qr).toBeVisible()`). Keep the white margin around the QR code: screenshot a wrapper element if necessary. Avoid scaling it below about 2 px per module |
| `NO_OTP_URI`                                      | The QR code holds something else, such as a link to the app store. The error message shows the content                                                                                                                      |
| `IMAGE_DECODE_FAILED` with "SVG is not supported" | Screenshot the element instead of reading the SVG markup                                                                                                                                                                    |
| `INVALID_SECRET`                                  | The site produced a non-Base32 secret, or text was copied with extra characters. Spaces and lowercase are fine                                                                                                              |
| Codes are rejected by the server                  | Use `waitForFreshTotp`, and `exclude` the codes already used. Check the CI machine's clock                                                                                                                                  |
| `ERR_REQUIRE_ESM` / `require()` errors            | Use Node 22 or later. The package also ships a CommonJS build, so `require()` works                                                                                                                                         |
