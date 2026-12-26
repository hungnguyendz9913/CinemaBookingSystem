import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number.parseInt(process.env.PORT ?? "4099", 10);
const ISSUER = (
  process.env.GOOGLE_OIDC_ISSUER ?? `http://google-oidc-stub:${PORT}`
).replace(/\/+$/, "");
const EXPECTED_CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? "e2e-google-client-id";
const EXPECTED_CLIENT_SECRET =
  process.env.GOOGLE_CLIENT_SECRET ?? "e2e-google-client-secret";
const KEY_ID = "stub-rsa-1";

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const publicJwk = {
  ...publicKey.export({ format: "jwk" }),
  kid: KEY_ID,
  use: "sig",
  alg: "RS256",
};

/** @type {Map<string, { clientId: string, redirectUri: string, nonce: string | null, codeChallenge: string | null, codeChallengeMethod: string | null, directive: Record<string, any> }>} */
const authCodes = new Map();

/** @type {Record<string, any> | null} */
let nextDirective = null;

/** @param {Buffer | string} input */
function base64Url(input) {
  return Buffer.from(input).toString("base64url");
}

/** @param {Record<string, unknown>} payload */
function signIdToken(payload) {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: KEY_ID }));
  const body = base64Url(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKey).toString("base64url");
  return `${signingInput}.${signature}`;
}

/**
 * @param {import("node:http").IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * @param {import("node:http").ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 */
function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", ISSUER);
    const { pathname } = url;

    if (req.method === "GET" && pathname === "/health") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && pathname === "/.well-known/openid-configuration") {
      sendJson(res, 200, {
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/o/oauth2/v2/auth`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        scopes_supported: ["openid", "email", "profile"],
        token_endpoint_auth_methods_supported: [
          "client_secret_post",
          "client_secret_basic",
        ],
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
      });
      return;
    }

    if (req.method === "GET" && pathname === "/jwks") {
      sendJson(res, 200, { keys: [publicJwk] });
      return;
    }

    if (req.method === "POST" && pathname === "/__stub/next") {
      const raw = await readBody(req);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object") {
        sendJson(res, 400, { error: "invalid_directive" });
        return;
      }
      nextDirective = parsed;
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && pathname === "/o/oauth2/v2/auth") {
      const clientId = url.searchParams.get("client_id");
      const redirectUri = url.searchParams.get("redirect_uri");
      const state = url.searchParams.get("state");
      const nonce = url.searchParams.get("nonce");
      const codeChallenge = url.searchParams.get("code_challenge");
      const codeChallengeMethod = url.searchParams.get("code_challenge_method");

      if (!redirectUri || clientId !== EXPECTED_CLIENT_ID) {
        sendJson(res, 400, { error: "invalid_request" });
        return;
      }

      const directive = nextDirective ?? { action: "cancel" };
      nextDirective = null;

      const target = new URL(redirectUri);
      if (directive.action === "cancel") {
        target.searchParams.set("error", directive.error ?? "access_denied");
        if (state) target.searchParams.set("state", state);
        target.searchParams.set("iss", ISSUER);
        res.writeHead(302, { Location: target.toString(), "Cache-Control": "no-store" });
        res.end();
        return;
      }

      const code = randomBytes(24).toString("base64url");
      authCodes.set(code, {
        clientId,
        redirectUri,
        nonce,
        codeChallenge,
        codeChallengeMethod,
        directive,
      });

      target.searchParams.set("code", code);
      if (state) target.searchParams.set("state", state);
      target.searchParams.set("iss", ISSUER);
      res.writeHead(302, { Location: target.toString(), "Cache-Control": "no-store" });
      res.end();
      return;
    }

    if (req.method === "POST" && pathname === "/token") {
      const raw = await readBody(req);
      const form = new URLSearchParams(raw);

      let clientId = form.get("client_id");
      let clientSecret = form.get("client_secret");
      const authHeader = req.headers.authorization;
      if ((!clientId || !clientSecret) && authHeader?.startsWith("Basic ")) {
        const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
        const sep = decoded.indexOf(":");
        if (sep > 0) {
          clientId = decodeURIComponent(decoded.slice(0, sep));
          clientSecret = decodeURIComponent(decoded.slice(sep + 1));
        }
      }

      if (
        form.get("grant_type") !== "authorization_code" ||
        clientId !== EXPECTED_CLIENT_ID ||
        clientSecret !== EXPECTED_CLIENT_SECRET
      ) {
        sendJson(res, 401, { error: "invalid_client" });
        return;
      }

      const code = form.get("code");
      const redirectUri = form.get("redirect_uri");
      const codeVerifier = form.get("code_verifier");
      const entry = code ? authCodes.get(code) : undefined;
      if (!code || !entry) {
        sendJson(res, 400, { error: "invalid_grant" });
        return;
      }
      authCodes.delete(code);

      if (entry.redirectUri !== redirectUri) {
        sendJson(res, 400, { error: "invalid_grant" });
        return;
      }

      if (entry.codeChallenge) {
        if (!codeVerifier || entry.codeChallengeMethod !== "S256") {
          sendJson(res, 400, { error: "invalid_grant" });
          return;
        }
        const computedChallenge = createHash("sha256")
          .update(codeVerifier)
          .digest("base64url");
        if (computedChallenge !== entry.codeChallenge) {
          sendJson(res, 400, { error: "invalid_grant" });
          return;
        }
      }

      const now = Math.floor(Date.now() / 1000);
      /** @type {Record<string, unknown>} */
      const idPayload = {
        iss: ISSUER,
        aud: EXPECTED_CLIENT_ID,
        sub: String(entry.directive.sub ?? "stub-sub-default"),
        email: String(entry.directive.email ?? "stub@gmail.com"),
        email_verified:
          "email_verified" in entry.directive
            ? entry.directive.email_verified
            : true,
        name: String(entry.directive.name ?? "Stub User"),
        iat: now,
        exp: now + 300,
      };
      if (entry.directive.hd) {
        idPayload.hd = String(entry.directive.hd);
      }
      if (entry.nonce) {
        idPayload.nonce = entry.nonce;
      }

      sendJson(res, 200, {
        access_token: `stub-google-access-${randomBytes(8).toString("hex")}`,
        token_type: "Bearer",
        expires_in: 300,
        id_token: signIdToken(idPayload),
      });
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  } catch (err) {
    console.error("google-oidc-stub error:", err);
    sendJson(res, 500, { error: "server_error" });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`google-oidc-stub listening on http://0.0.0.0:${PORT} (issuer ${ISSUER})`);
});
