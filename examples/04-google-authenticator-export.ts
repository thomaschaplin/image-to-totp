/**
 * Move accounts in and out of Google Authenticator.
 *
 * Google Authenticator's "Transfer accounts → Export" screen shows QR codes holding
 * otpauth-migration:// URIs, with many accounts each. imageToAccounts() decodes them
 * directly from a screenshot; buildMigrationUri() creates them for import.
 *
 *   node examples/04-google-authenticator-export.ts
 */
import {
  buildMigrationUri,
  buildUri,
  generate,
  parseMigrationUri,
} from "@thomaschaplin/image-to-totp/core";

// Export: turn accounts into a URI that Google Authenticator can import (render it as a QR code).
const exportUri = buildMigrationUri([
  { issuer: "GitHub", account: "octocat", secret: "JBSWY3DPEHPK3PXP" },
  { issuer: "AWS", account: "root", secret: "GEZDGNBVGY3TQOJQ", digits: 8 },
]);
console.log(`export URI: ${exportUri.slice(0, 60)}...`);

// Import: decode a migration URI, e.g. from imageToAccounts(screenshotOfExportScreen).
for (const account of parseMigrationUri(exportUri)) {
  console.log(
    `${account.issuer.padEnd(8)} ${account.account.padEnd(10)} ${await generate(account)}`,
  );
  // Convert each account to a standard otpauth:// URI for any other authenticator app.
  console.log(`  ${buildUri(account)}`);
}
