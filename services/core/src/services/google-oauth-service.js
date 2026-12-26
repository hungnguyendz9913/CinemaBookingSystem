import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import bcrypt from "bcrypt";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { hasControlCharacters } from "@cinema-booking-system/shared/formatters";
import { AppError } from "../errors/app-error.js";
import { forbiddenError } from "../errors/auth-errors.js";
import { createGoogleOAuthRepository } from "../repositories/google-oauth-repository.js";
import { createSessionRepository } from "../repositories/session-repository.js";
import {
  OAUTH_INVALID_MESSAGE,
  OAUTH_UNAVAILABLE_MESSAGE,
  createGoogleOidcClient,
} from "./google-oidc-client.js";
import { hmacSha256Hex, parseEncryptionKey, sha256Hex } from "./payload-crypto.js";
import { REFRESH_COOKIE_PATH, createSessionService } from "./session-service.js";

export const OAUTH_FLOW_COOKIE_NAME = "google_oauth_flow";
export const OAUTH_FLOW_TTL_SECONDS = 600;
export const OAUTH_FLOW_TTL_MS = OAUTH_FLOW_TTL_SECONDS * 1000;

const GCM_IV_BYTES = 12;
const NONCE_SUBKEY_LABEL = "oauth-nonce-subkey-v1";
const FALLBACK_GOOGLE_FULL_NAME = "Khách hàng Google";

export const OAUTH_CANCELLED_MESSAGE =
  "Bạn đã hủy xác thực bằng Google. Bạn có thể thử lại hoặc đăng nhập bằng email và mật khẩu.";

export const OAUTH_INELIGIBLE_MESSAGE =
  "Không thể tiếp tục với tài khoản Google này. Nếu bạn đã có tài khoản, vui lòng đăng nhập bằng email và mật khẩu hoặc đăng ký tài khoản mới.";

export const OAUTH_LINK_CONFLICT_MESSAGE =
  "Không thể liên kết tài khoản Google này với hồ sơ hiện tại. Hãy dùng tài khoản Google có cùng email đã xác minh và chưa liên kết với tài khoản khác.";

function oauthInvalidError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_OAUTH_INVALID,
    message: OAUTH_INVALID_MESSAGE,
  });
}

function oauthCancelledError() {
  return new AppError({
    statusCode: 400,
    code: ERROR_CODES.AUTH_OAUTH_CANCELLED,
    message: OAUTH_CANCELLED_MESSAGE,
  });
}

function oauthIneligibleError() {
  return new AppError({
    statusCode: 403,
    code: ERROR_CODES.AUTH_OAUTH_INELIGIBLE,
    message: OAUTH_INELIGIBLE_MESSAGE,
  });
}

function oauthLinkConflictError() {
  return new AppError({
    statusCode: 409,
    code: ERROR_CODES.AUTH_OAUTH_LINK_CONFLICT,
    message: OAUTH_LINK_CONFLICT_MESSAGE,
  });
}

function oauthUnavailableError() {
  return new AppError({
    statusCode: 503,
    code: ERROR_CODES.AUTH_OAUTH_UNAVAILABLE,
    message: OAUTH_UNAVAILABLE_MESSAGE,
  });
}

function invalidCurrentPasswordError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    message: "Mật khẩu hiện tại không đúng.",
  });
}

function sessionRevokedError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_SESSION_REVOKED,
    message: "Session has been revoked or account is unavailable",
  });
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isNonEmptyRefreshToken(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

/**
 * Derive a deterministic unguessable OIDC nonce bound to `(flowId, stateHash)`
 * using a dedicated HMAC subkey derived from `OAUTH_FLOW_ENCRYPTION_KEY` (`D2`).
 * Never stored in plaintext; only `sha256Hex(nonce)` is stored in `oauth_flows.nonce_hash`.
 *
 * @param {{ keyId: string, key: Buffer }} keySpec
 * @param {string} flowId
 * @param {string} stateHash
 * @returns {string}
 */
export function deriveOAuthNonce(keySpec, flowId, stateHash) {
  const subkey = createHmac("sha256", keySpec.key)
    .update(NONCE_SUBKEY_LABEL, "utf8")
    .digest();
  return createHmac("sha256", subkey)
    .update(`oauth-nonce:${flowId}:${stateHash}`, "utf8")
    .digest("base64url");
}

/**
 * Encrypt ONLY the PKCE S256 verifier with AES-256-GCM bound to AAD `oauth_flow:<flowId>:<stateHash>`.
 * @param {string} codeVerifier
 * @param {{ keyId: string, key: Buffer }} keySpec
 * @param {string} flowId
 * @param {string} stateHash
 * @returns {Buffer}
 */
export function encryptPkceVerifier(codeVerifier, keySpec, flowId, stateHash) {
  const iv = randomBytes(GCM_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keySpec.key, iv);
  cipher.setAAD(Buffer.from(`oauth_flow:${flowId}:${stateHash}`, "utf8"));
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(codeVerifier, "utf8")),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.from(
    JSON.stringify({
      v: 1,
      alg: "aes-256-gcm",
      keyId: keySpec.keyId,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: encrypted.toString("base64"),
    }),
    "utf8",
  );
}

/**
 * Decrypt a PKCE S256 verifier buffer verifying keyId, GCM auth tag, and AAD `oauth_flow:<flowId>:<stateHash>`.
 * @param {Buffer | Uint8Array | null | undefined} payload
 * @param {{ keyId: string, key: Buffer }} keySpec
 * @param {string} flowId
 * @param {string} stateHash
 * @returns {string}
 */
export function decryptPkceVerifier(payload, keySpec, flowId, stateHash) {
  if (!payload || !(payload instanceof Uint8Array) || payload.byteLength === 0) {
    throw new Error("Missing encrypted PKCE verifier");
  }
  const envelope = JSON.parse(Buffer.from(payload).toString("utf8"));
  if (
    !envelope ||
    typeof envelope !== "object" ||
    envelope.v !== 1 ||
    envelope.alg !== "aes-256-gcm" ||
    envelope.keyId !== keySpec.keyId
  ) {
    throw new Error("Invalid PKCE verifier envelope or keyId mismatch");
  }
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");

  const decipher = createDecipheriv("aes-256-gcm", keySpec.key, iv);
  decipher.setAuthTag(tag);
  decipher.setAAD(Buffer.from(`oauth_flow:${flowId}:${stateHash}`, "utf8"));
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Constant-time comparison of two equal-length hex digest strings.
 * @param {string} leftHex
 * @param {string} rightHex
 * @returns {boolean}
 */
export function timingSafeHexEqual(leftHex, rightHex) {
  if (typeof leftHex !== "string" || typeof rightHex !== "string") {
    return false;
  }
  const left = Buffer.from(leftHex, "utf8");
  const right = Buffer.from(rightHex, "utf8");
  if (left.length !== right.length || left.length === 0) {
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * Determine whether Google is authoritative for a verified email address under BR-104
 * (`doc/system-architecture.md §6.6`): `@gmail.com` or managed Google Workspace with `hd`
 * strictly equal to the email domain.
 *
 * @param {{ email: string, hostedDomain?: string | null }} input
 * @returns {boolean}
 */
export function isAuthoritativeGoogleEmail({ email, hostedDomain }) {
  if (typeof email !== "string") return false;
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === normalized.length - 1) {
    return false;
  }
  const domain = normalized.slice(atIndex + 1);
  if (domain === "gmail.com") {
    return true;
  }
  if (typeof hostedDomain === "string") {
    const normalizedHd = hostedDomain.trim().toLowerCase();
    if (normalizedHd.length > 0 && domain === normalizedHd) {
      return true;
    }
  }
  return false;
}

/**
 * Strip ASCII control characters, collapse whitespace, clamp to 150 chars,
 * and guarantee a valid 2–150 character Customer full name for new Google-only accounts.
 *
 * @param {string | null | undefined} rawName
 * @param {string} normalizedEmail
 * @returns {string}
 */
export function sanitizeGoogleFullName(rawName, normalizedEmail) {
  const clean = (value) => {
    if (typeof value !== "string") return "";
    let cleaned = "";
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      cleaned += code <= 0x1f || code === 0x7f ? " " : value[i];
    }
    return cleaned.replace(/\s+/g, " ").trim().slice(0, 150).trim();
  };

  const fromName = clean(rawName);
  if (fromName.length >= 2 && !hasControlCharacters(fromName)) {
    return fromName;
  }

  const atIndex = normalizedEmail.indexOf("@");
  const localPart = atIndex > 0 ? normalizedEmail.slice(0, atIndex) : "";
  const fromEmail = clean(localPart);
  if (fromEmail.length >= 2 && !hasControlCharacters(fromEmail)) {
    return fromEmail;
  }

  return FALLBACK_GOOGLE_FULL_NAME;
}

/**
 * Build Set-Cookie options for `google_oauth_flow` (`SEC-02`, `doc/api-design.md §4.5`).
 * @param {{ COOKIE_SECURE?: boolean }} config
 * @returns {import("express").CookieOptions}
 */
export function buildOAuthFlowCookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
    secure: Boolean(config.COOKIE_SECURE),
    maxAge: OAUTH_FLOW_TTL_MS,
  };
}

/**
 * Build cookie clearing options for `google_oauth_flow` matching its scope.
 * @param {{ COOKIE_SECURE?: boolean }} config
 * @returns {import("express").CookieOptions}
 */
export function buildClearOAuthFlowCookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
    secure: Boolean(config.COOKIE_SECURE),
    maxAge: 0,
    expires: new Date(0),
  };
}

/**
 * Core service orchestrating Google OIDC Customer sign-in and explicit account linking
 * (`EXT-04`, `BR-104`, `QAS-22`, `QAS-23`, `doc/system-architecture.md §6.6`).
 *
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   oidcClient?: import("./google-oidc-client.js").GoogleOidcClient,
 *   repository?: ReturnType<typeof createGoogleOAuthRepository>,
 *   sessionRepository?: ReturnType<typeof createSessionRepository>,
 *   sessionService?: ReturnType<typeof createSessionService>,
 *   comparePassword?: (plain: string, hash: string) => Promise<boolean>,
 * }} deps
 */
export function createGoogleOAuthService({
  db,
  config,
  oidcClient,
  repository,
  sessionRepository,
  sessionService,
  comparePassword = (plain, hash) => bcrypt.compare(plain, hash),
}) {
  const repo = repository ?? createGoogleOAuthRepository(db);
  const sessionRepo = sessionRepository ?? createSessionRepository(db);
  const sessions = sessionService ?? createSessionService({ db, config });
  const providerClient =
    oidcClient ??
    (config.GOOGLE_OAUTH_ENABLED ? createGoogleOidcClient({ config }) : null);
  const flowKeySpec =
    config.GOOGLE_OAUTH_ENABLED && config.OAUTH_FLOW_ENCRYPTION_KEY
      ? parseEncryptionKey(config.OAUTH_FLOW_ENCRYPTION_KEY)
      : null;

  function ensureEnabled() {
    if (!config.GOOGLE_OAUTH_ENABLED || !providerClient || !flowKeySpec) {
      throw oauthUnavailableError();
    }
    return { providerClient, flowKeySpec };
  }

  /**
   * Generate flow secrets, build Google authorization URL, and persist a single-use flow row.
   * @param {{
   *   purpose: "sign_in" | "link",
   *   targetUserId?: string | null,
   *   refreshFamilyId?: string | null,
   *   sessionVersion?: number | null,
   * }} params
   */
  async function createFlowAndAuthorize({
    purpose,
    targetUserId = null,
    refreshFamilyId = null,
    sessionVersion = null,
  }) {
    const { providerClient: oidc, flowKeySpec: keySpec } = ensureEnabled();
    const flowId = randomUUID();
    const rawState = randomBytes(32).toString("base64url");
    const rawBrowserBinding = randomBytes(32).toString("base64url");
    const stateHash = sha256Hex(rawState);
    const browserBindingHash = sha256Hex(rawBrowserBinding);
    const nonce = deriveOAuthNonce(keySpec, flowId, stateHash);
    const nonceHash = sha256Hex(nonce);

    const { codeVerifier, authorizationUrl } =
      await oidc.buildAuthorizationRequest({
        state: rawState,
        nonce,
      });

    const pkceVerifierCiphertext = encryptPkceVerifier(
      codeVerifier,
      keySpec,
      flowId,
      stateHash,
    );

    await repo.insertOAuthFlow(db, {
      id: flowId,
      stateHash,
      browserBindingHash,
      nonceHash,
      pkceVerifierCiphertext,
      purpose,
      targetUserId,
      refreshFamilyId,
      sessionVersion,
    });

    return {
      authorizationUrl,
      browserBinding: rawBrowserBinding,
    };
  }

  /**
   * Complete a verified `purpose = 'sign_in'` Google callback inside TX2 (`BR-104`).
   * @param {{ subject: string, email: string, fullName: string | null, hostedDomain: string | null }} identity
   */
  async function completeSignInTransaction(identity) {
    try {
      return await db.transaction(async (trx) => {
        const existingIdentity = await repo.findIdentityByProviderSubject(
          trx,
          "google",
          identity.subject,
        );

        if (existingIdentity) {
          const user = await repo.findUserByIdForUpdate(
            trx,
            existingIdentity.user_id,
          );
          if (
            !user ||
            user.role_code !== ROLES.CUSTOMER ||
            !user.email_verified_at ||
            user.is_locked
          ) {
            throw oauthIneligibleError();
          }
          const session = await sessions.issueSessionForUser(trx, user);
          return {
            purpose: /** @type {const} */ ("sign_in"),
            session,
          };
        }

        // Unlinked Google identity: NEVER auto-link or sign in on local email collision.
        const existingLocalUser = await repo.findUserByEmail(trx, identity.email);
        if (existingLocalUser) {
          throw oauthIneligibleError();
        }

        // Only Google-authoritative verified emails may create a new Google-only Customer.
        if (
          !isAuthoritativeGoogleEmail({
            email: identity.email,
            hostedDomain: identity.hostedDomain,
          })
        ) {
          throw oauthIneligibleError();
        }

        const safeFullName = sanitizeGoogleFullName(
          identity.fullName,
          identity.email,
        );
        const createdUser = await repo.insertGoogleOnlyCustomer(trx, {
          email: identity.email,
          fullName: safeFullName,
        });
        await repo.insertIdentity(trx, {
          userId: createdUser.id,
          provider: "google",
          providerSubject: identity.subject,
          verifiedEmail: identity.email,
        });

        const session = await sessions.issueSessionForUser(trx, createdUser);
        return {
          purpose: /** @type {const} */ ("sign_in"),
          session,
        };
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      // Concurrent new-Customer race on uq_users_email / uq_oauth_provider_sub rolls back cleanly
      if (/** @type {any} */ (err)?.code === "23505") {
        throw oauthIneligibleError();
      }
      throw err;
    }
  }

  /**
   * Complete a verified `purpose = 'link'` Google callback inside TX2 (`BR-104`, `doc/system-architecture.md §6.6`).
   * Enforces canonical lock order: `users FOR UPDATE` -> `lockRefreshFamily(trx, flow.refresh_family_id)`.
   * @param {{
   *   flow: { target_user_id: string, refresh_family_id: string, session_version: number },
   *   identity: { subject: string, email: string },
   *   rawRefreshToken: unknown,
   * }} params
   */
  async function completeLinkTransaction({ flow, identity, rawRefreshToken }) {
    if (!isNonEmptyRefreshToken(rawRefreshToken)) {
      throw sessionRevokedError();
    }
    const refreshTokenHash = hmacSha256Hex(
      config.REFRESH_TOKEN_PEPPER,
      rawRefreshToken,
    );

    try {
      return await db.transaction(async (trx) => {
        // Canonical lock order matching session-service.js & account-repository.js
        const user = await repo.findUserByIdForUpdate(trx, flow.target_user_id);
        await sessionRepo.lockRefreshFamily(trx, flow.refresh_family_id);

        if (
          !user ||
          user.role_code !== ROLES.CUSTOMER ||
          !user.email_verified_at ||
          user.is_locked ||
          !user.password_hash ||
          user.session_version !== flow.session_version
        ) {
          throw sessionRevokedError();
        }

        const refreshRow = await sessionRepo.findRefreshTokenByHash(
          trx,
          refreshTokenHash,
        );
        const dbNow = await repo.getDbNow(trx);
        const familyRevoked = await sessionRepo.hasRevokedTokenInFamily(
          trx,
          flow.refresh_family_id,
        );
        if (
          !refreshRow ||
          refreshRow.user_id !== flow.target_user_id ||
          refreshRow.family_id !== flow.refresh_family_id ||
          refreshRow.used_at !== null ||
          refreshRow.revoked_at !== null ||
          familyRevoked ||
          new Date(refreshRow.expires_at).getTime() <= dbNow.getTime()
        ) {
          throw sessionRevokedError();
        }

        // Explicit linking requires verified Google email equal to local users.email (supports BR-98 non-Gmail addresses)
        if (identity.email !== user.email) {
          throw oauthLinkConflictError();
        }

        const existingUserLink = await repo.findIdentityByUserAndProvider(
          trx,
          user.id,
          "google",
        );
        if (existingUserLink) {
          throw oauthLinkConflictError();
        }

        const existingSubject = await repo.findIdentityByProviderSubject(
          trx,
          "google",
          identity.subject,
        );
        if (existingSubject) {
          throw oauthLinkConflictError();
        }

        const inserted = await repo.insertIdentity(trx, {
          userId: user.id,
          provider: "google",
          providerSubject: identity.subject,
          verifiedEmail: identity.email,
        });

        return {
          purpose: /** @type {const} */ ("link"),
          linked: /** @type {const} */ (true),
          provider: /** @type {const} */ ("google"),
          linkedAt: new Date(inserted.created_at).toISOString(),
        };
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (/** @type {any} */ (err)?.code === "23505") {
        throw oauthLinkConflictError();
      }
      throw err;
    }
  }

  return {
    getConfig() {
      return {
        enabled: Boolean(config.GOOGLE_OAUTH_ENABLED),
      };
    },

    async startSignIn() {
      return createFlowAndAuthorize({ purpose: "sign_in" });
    },

    /**
     * Initiate explicit Google account linking (`OAU-02`, `BR-104`).
     * Requires authenticated verified Customer with local password, verified currentPassword,
     * and live unrevoked `refresh_token` cookie bound to `refresh_family_id`.
     * @param {{
     *   userId: string,
     *   role: string,
     *   expectedSessionVersion: number,
     *   currentPassword: string,
     *   rawRefreshToken: unknown,
     * }} input
     */
    async startLink({
      userId,
      role,
      expectedSessionVersion,
      currentPassword,
      rawRefreshToken,
    }) {
      ensureEnabled();

      if (role !== ROLES.CUSTOMER) {
        throw forbiddenError("Google account linking is available only for Customer accounts");
      }

      const previewUser = await repo.findUserById(db, userId);
      if (
        !previewUser ||
        previewUser.is_locked ||
        !previewUser.email_verified_at ||
        previewUser.session_version !== expectedSessionVersion
      ) {
        throw sessionRevokedError();
      }
      if (
        previewUser.role_code !== ROLES.CUSTOMER ||
        !previewUser.password_hash
      ) {
        throw forbiddenError(
          "Google account linking requires a Customer account with a local password",
        );
      }

      if (!isNonEmptyRefreshToken(rawRefreshToken)) {
        throw sessionRevokedError();
      }

      // Run bcrypt verification outside any PostgreSQL lock
      const passwordMatches = await comparePassword(
        currentPassword,
        previewUser.password_hash,
      );
      if (!passwordMatches) {
        throw invalidCurrentPasswordError();
      }

      const refreshTokenHash = hmacSha256Hex(
        config.REFRESH_TOKEN_PEPPER,
        rawRefreshToken,
      );

      const binding = await db.transaction(async (trx) => {
        const lockedUser = await repo.findUserByIdForUpdate(trx, userId);
        if (
          !lockedUser ||
          lockedUser.is_locked ||
          !lockedUser.email_verified_at ||
          lockedUser.session_version !== expectedSessionVersion ||
          lockedUser.password_hash !== previewUser.password_hash
        ) {
          throw sessionRevokedError();
        }
        if (lockedUser.role_code !== ROLES.CUSTOMER) {
          throw forbiddenError(
            "Google account linking is available only for Customer accounts",
          );
        }

        const refreshRow = await sessionRepo.findRefreshTokenByHash(
          trx,
          refreshTokenHash,
        );
        if (!refreshRow || refreshRow.user_id !== userId) {
          throw sessionRevokedError();
        }
        await sessionRepo.lockRefreshFamily(trx, refreshRow.family_id);

        const dbNow = await repo.getDbNow(trx);
        const familyRevoked = await sessionRepo.hasRevokedTokenInFamily(
          trx,
          refreshRow.family_id,
        );
        if (
          refreshRow.used_at !== null ||
          refreshRow.revoked_at !== null ||
          familyRevoked ||
          new Date(refreshRow.expires_at).getTime() <= dbNow.getTime()
        ) {
          throw sessionRevokedError();
        }

        const existingLink = await repo.findIdentityByUserAndProvider(
          trx,
          userId,
          "google",
        );
        if (existingLink) {
          throw oauthLinkConflictError();
        }

        return {
          refreshFamilyId: refreshRow.family_id,
          sessionVersion: lockedUser.session_version,
        };
      });

      return createFlowAndAuthorize({
        purpose: "link",
        targetUserId: userId,
        refreshFamilyId: binding.refreshFamilyId,
        sessionVersion: binding.sessionVersion,
      });
    },

    /**
     * Atomically claim and consume the single-use `oauth_flows` row before any outbound
     * provider I/O, verify the OIDC ID token, and execute `sign_in` or `link` (`OAU-03`).
     * @param {{
     *   state: string,
     *   code?: string,
     *   error?: string,
     *   iss?: string,
     *   rawBrowserBinding: unknown,
     *   rawRefreshToken?: unknown,
     * }} input
     */
    async completeCallback({
      state,
      code,
      error,
      iss,
      rawBrowserBinding,
      rawRefreshToken,
    }) {
      const { providerClient: oidc, flowKeySpec: keySpec } = ensureEnabled();

      if (
        typeof rawBrowserBinding !== "string" ||
        rawBrowserBinding.length === 0 ||
        rawBrowserBinding.length > 256
      ) {
        throw oauthInvalidError();
      }

      const stateHash = sha256Hex(state);
      const browserBindingHash = sha256Hex(rawBrowserBinding);

      // TX1: Atomically lock, validate, consume, and scrub PKCE ciphertext BEFORE calling Google.
      const claimed = await db.transaction(async (trx) => {
        const flow = await repo.findOAuthFlowByStateHashForUpdate(
          trx,
          stateHash,
        );
        if (!flow) {
          return null;
        }
        const dbNow = await repo.getDbNow(trx);
        const expired = new Date(flow.expires_at).getTime() <= dbNow.getTime();
        if (flow.consumed_at !== null || expired) {
          if (expired && flow.pkce_verifier_ciphertext !== null) {
            await repo.scrubOAuthFlowCiphertext(trx, flow.id);
          }
          return null;
        }
        if (!timingSafeHexEqual(flow.browser_binding_hash, browserBindingHash)) {
          return null;
        }

        await repo.markOAuthFlowConsumedAndScrub(trx, flow.id);
        return flow;
      });

      if (!claimed) {
        throw oauthInvalidError();
      }

      if (typeof error === "string") {
        if (error === "access_denied") {
          throw oauthCancelledError();
        }
        if (error === "server_error" || error === "temporarily_unavailable") {
          throw oauthUnavailableError();
        }
        throw oauthInvalidError();
      }

      const expectedNonce = deriveOAuthNonce(
        keySpec,
        claimed.id,
        claimed.state_hash,
      );
      if (!timingSafeHexEqual(sha256Hex(expectedNonce), claimed.nonce_hash)) {
        throw oauthInvalidError();
      }

      let codeVerifier;
      try {
        codeVerifier = decryptPkceVerifier(
          claimed.pkce_verifier_ciphertext,
          keySpec,
          claimed.id,
          claimed.state_hash,
        );
      } catch {
        throw oauthInvalidError();
      }

      // Outbound token exchange & ID-token verification runs with zero PostgreSQL locks held.
      const identity = await oidc.exchangeCodeAndVerify({
        code: /** @type {string} */ (code),
        state,
        iss,
        codeVerifier,
        expectedNonce,
      });

      if (claimed.purpose === "sign_in") {
        return completeSignInTransaction(identity);
      }

      if (claimed.purpose === "link") {
        return completeLinkTransaction({
          flow: claimed,
          identity,
          rawRefreshToken,
        });
      }

      throw oauthInvalidError();
    },
  };
}
