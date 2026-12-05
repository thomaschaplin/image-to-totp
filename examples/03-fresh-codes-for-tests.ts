/**
 * Solve the two classic causes of flaky 2FA tests:
 *
 *   1. The code expires between typing it and submitting the form.
 *   2. The server rejects a code that was already used (replay protection), so a second
 *      login inside the same 30 s window fails.
 *
 *   node examples/03-fresh-codes-for-tests.ts
 */
import { generate, timeRemaining, waitForFreshTotp } from "@thomaschaplin/image-to-totp";

// A 2-second period keeps this demo fast; real accounts use 30 s.
const account = { secret: "JBSWY3DPEHPK3PXP", period: 2 };

// Wait until the code is valid for at least 1 second (default: 5 s).
const first = await waitForFreshTotp(account, { minRemaining: 1 });
console.log(`first login:  ${first} (${timeRemaining({ period: 2 })}s left)`);

// The second login must not reuse the first code, so exclude it. The helper waits for
// the next time step if necessary.
const second = await waitForFreshTotp(account, { minRemaining: 1, exclude: first });
console.log(`second login: ${second}`);
if (first === second) throw new Error("codes should differ");

// Need the *next* code ahead of time? Generate it for a future timestamp.
console.log(`next code:    ${await generate(account, { timestamp: Date.now() + 2_000 })}`);
