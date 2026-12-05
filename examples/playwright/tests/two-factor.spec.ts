import { expect, test } from "@playwright/test";
import {
  imageToAccount,
  type OtpAccount,
  parseUri,
  waitForFreshTotp,
} from "@thomaschaplin/image-to-totp";

// The tests share the enrolled account, so they run in order.
test.describe.configure({ mode: "serial" });

let account: OtpAccount;
let enrolmentCode: string;

test("enrol in 2FA by scanning the QR code", async ({ page }) => {
  await page.goto("/enrol");

  // Screenshot just the QR code element and decode it. No temporary files needed.
  account = await imageToAccount(await page.locator("#qr").screenshot());
  expect(account).toMatchObject({ issuer: "Demo App", account: "alice", digits: 6 });

  // The <img> src is a data: URL here, so decoding it directly works too.
  const src = await page.locator("#qr").getAttribute("src");
  expect(await imageToAccount(src ?? "")).toEqual(account);

  // A code with at least 5 s of validity left can't expire while the form submits.
  enrolmentCode = await waitForFreshTotp(account);
  await page.getByLabel("Code").fill(enrolmentCode);
  await page.getByRole("button", { name: "Enable 2FA" }).click();
  await expect(page.getByRole("heading")).toHaveText("2FA enabled");
});

test("without image decoding: use the 'can't scan?' text secret", async ({ page }) => {
  // Many sites also print the secret as text. Build an account from it directly.
  await page.goto("/enrol"); // starts a new enrolment, with a new secret
  await page.getByText("Can't scan it?").click();
  const secret = (await page.locator("#secret").textContent()) ?? "";
  const textAccount = parseUri(`otpauth://totp/Demo%20App:alice?secret=${secret}`);
  const code = await waitForFreshTotp(textAccount);
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Enable 2FA" }).click();
  await expect(page.getByRole("heading")).toHaveText("2FA enabled");
  // The server now uses this secret, and this code has been used.
  account = textAccount;
  enrolmentCode = code;
});

let loginCode: string;

test("log in with a fresh code, not the one already used", async ({ page }) => {
  await page.goto("/login");
  // The server has replay protection, so reusing enrolmentCode inside the same 30 s
  // window would fail. `exclude` waits for the next code if necessary.
  loginCode = await waitForFreshTotp(account, { exclude: enrolmentCode, minRemaining: 10 });
  await page.getByLabel("Code").fill(loginCode);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading")).toHaveText("Welcome, alice");
});

test("a replayed code is rejected", async ({ page }) => {
  // loginCode has at least 10 s of validity left, so a rejection here is replay protection
  // at work, not expiry.
  await page.goto("/login");
  await page.getByLabel("Code").fill(loginCode);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid code");
});
