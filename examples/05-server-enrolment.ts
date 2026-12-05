/**
 * The other side: add 2FA to your own app. Generate a secret, build the otpauth:// URI
 * to render as a QR code, then verify what the user types, with replay protection.
 *
 *   node examples/05-server-enrolment.ts
 */
import {
  buildUri,
  generate,
  generateSecret,
  totpCounter,
  verify,
} from "@thomaschaplin/image-to-totp/core";

// 1. Enrolment: create and store a secret for the user.
const user = { email: "alice@example.com", secret: generateSecret(), lastUsedStep: -1 };
const uri = buildUri({ issuer: "My App", account: user.email, secret: user.secret });
console.log(`render this as a QR code:\n  ${uri}`);

// 2. Login: verify the code and reject replays of an already-used time step.
const login = async (token: string): Promise<boolean> => {
  const delta = await verify({ secret: user.secret }, token);
  if (delta === null) return false;
  const step = totpCounter() + delta;
  if (step <= user.lastUsedStep) return false; // already used
  user.lastUsedStep = step;
  return true;
};

const code = await generate({ secret: user.secret }); // what the user's app would show
console.log(`first attempt with ${code}: ${(await login(code)) ? "accepted" : "rejected"}`);
console.log(`replayed ${code}:          ${(await login(code)) ? "accepted" : "rejected"}`);
console.log(`wrong code 000000:         ${(await login("000000")) ? "accepted" : "rejected"}`);
