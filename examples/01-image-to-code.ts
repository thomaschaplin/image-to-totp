/**
 * The classic use case: turn a QR code image into the current 2FA code.
 *
 *   node examples/01-image-to-code.ts
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { imageToAccount, imageToTotp, timeRemaining } from "@thomaschaplin/image-to-totp";

const images = join(import.meta.dirname, "images");

// 1. From a file path: the one-liner.
const code = await imageToTotp(join(images, "example1.png"));
console.log(`example1.png → ${code}`);

// 2. From bytes, e.g. a Buffer from page.screenshot(), an upload, or a database.
const bytes = await readFile(join(images, "example2.png"));
console.log(`example2.png → ${await imageToTotp(bytes)}`);

// 3. When you also want the account details (issuer, period, ...), parse first.
const account = await imageToAccount(join(images, "example2.png"));
console.log(
  `${account.issuer || "(no issuer)"} / ${account.account}: ` +
    `${account.digits} digits, ${account.algorithm}, ${timeRemaining({ period: account.period })}s left`,
);
