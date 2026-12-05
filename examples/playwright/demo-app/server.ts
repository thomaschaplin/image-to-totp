/**
 * A tiny web app with real TOTP two-factor authentication, for the Playwright example
 * to test against. It uses only node:http, image-to-totp's /core entry point for the
 * server-side logic, and zxing-wasm's writer to draw the QR code.
 *
 *   node demo-app/server.ts   →   http://127.0.0.1:4173
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { buildUri, generateSecret, totpCounter, verify } from "@thomaschaplin/image-to-totp/core";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";

const require = createRequire(import.meta.url);
const wasm = await readFile(require.resolve("zxing-wasm/writer/zxing_writer.wasm"));
prepareZXingModule({
  overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) },
  fireImmediately: true,
});

/** A single demo user. A real app would keep this in a database. */
const user = {
  name: "alice",
  pendingSecret: "",
  secret: "",
};

/** The last TOTP time step used with each secret, for replay protection. */
const lastStep = new Map<string, number>();

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px system-ui;max-width:32rem;margin:3rem auto}img{image-rendering:pixelated}</style>
</head><body><h1>${title}</h1>${body}</body></html>`;

const codeForm = (action: string, button: string, error = "") => `
  ${error ? `<p role="alert">${error}</p>` : ""}
  <form method="post" action="${action}">
    <label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code" required></label>
    <button>${button}</button>
  </form>`;

/** Verify a code, rejecting any time step that was already used. */
const acceptCode = async (secret: string, token: string): Promise<boolean> => {
  const delta = await verify({ secret }, token);
  if (delta === null) return false;
  const step = totpCounter() + delta;
  if (step <= (lastStep.get(secret) ?? -1)) return false;
  lastStep.set(secret, step);
  return true;
};

const readForm = async (req: AsyncIterable<Buffer>) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  return new URLSearchParams(body);
};

const server = createServer(async (req, res) => {
  const send = (status: number, html: string) =>
    res.writeHead(status, { "content-type": "text/html; charset=utf-8" }).end(html);
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (url.pathname === "/health") return void res.end("ok");

    if (url.pathname === "/enrol" && req.method === "GET") {
      user.pendingSecret = generateSecret();
      const uri = buildUri({ issuer: "Demo App", account: user.name, secret: user.pendingSecret });
      const qr = await writeBarcode(uri, { format: "QRCode", scale: 6 });
      const png = Buffer.from(await (qr.image as Blob).arrayBuffer()).toString("base64");
      return send(
        200,
        page(
          "Set up two-factor authentication",
          `
        <p>Scan this QR code with your authenticator app.</p>
        <img id="qr" alt="2FA QR code" src="data:image/png;base64,${png}">
        <details><summary>Can't scan it?</summary><code id="secret">${user.pendingSecret}</code></details>
        ${codeForm("/enrol", "Enable 2FA")}`,
        ),
      );
    }

    if (url.pathname === "/enrol" && req.method === "POST") {
      const code = (await readForm(req)).get("code") ?? "";
      if (!(await acceptCode(user.pendingSecret, code))) {
        return send(
          400,
          page(
            "Set up two-factor authentication",
            codeForm("/enrol", "Enable 2FA", "Invalid code"),
          ),
        );
      }
      user.secret = user.pendingSecret;
      return send(200, page("2FA enabled", '<p><a href="/login">Log in</a></p>'));
    }

    if (url.pathname === "/login" && req.method === "GET") {
      return send(200, page("Log in", codeForm("/login", "Log in")));
    }

    if (url.pathname === "/login" && req.method === "POST") {
      const code = (await readForm(req)).get("code") ?? "";
      if (!user.secret || !(await acceptCode(user.secret, code))) {
        return send(401, page("Log in", codeForm("/login", "Log in", "Invalid code")));
      }
      return send(200, page(`Welcome, ${user.name}`, "<p>You are logged in.</p>"));
    }

    send(404, page("Not found", '<p><a href="/enrol">Set up 2FA</a></p>'));
  } catch (error) {
    console.error(error);
    send(500, page("Error", "<p>Something went wrong.</p>"));
  }
});

const port = Number(process.env.PORT ?? 4173);
server.listen(port, "127.0.0.1", () => console.log(`demo app on http://127.0.0.1:${port}`));
