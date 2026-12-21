import { randomBytes } from "node:crypto";
import { notFoundError } from "../errors/auth-errors.js";
import { sha256Hex } from "./payload-crypto.js";

const COOKIE = "guest_checkout";

/** @param {import("express").Request} req */
export function guestCheckoutToken(req) {
  const token = req.cookies?.[COOKIE];
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

/**
 * @param {import("express").Response} res
 * @param {string} token
 * @param {number} maxAge
 * @param {{ secure: boolean }} options
 */
export function setGuestCheckoutCookie(res, token, maxAge, { secure }) {
  res.cookie(COOKIE, token, { path: "/api/v1", httpOnly: true, secure, sameSite: "strict", maxAge });
}

/** @param {import("knex").Knex} db @param {string} hash */
export function liveGuestSession(db, hash) {
  return db("guest_checkout_sessions as session").where("session.token_hash", hash)
    .where((query) => query.where("session.bootstrap_expires_at", ">", db.raw("clock_timestamp()"))
      .orWhereExists(db("guest_checkout_grants as g").select(1)
        .whereRaw("?? = ??", ["g.token_hash", "session.token_hash"])
        .where("g.expires_at", ">", db.raw("clock_timestamp()"))));
}

/** @param {import("knex").Knex} db @param {string} hash @param {string} bookingId */
export async function requireGuestGrant(db, hash, bookingId) {
  const grant = await db("guest_checkout_grants").where({ token_hash: hash, booking_id: bookingId })
    .where("expires_at", ">", db.raw("clock_timestamp()")).first("booking_id");
  if (!grant) throw notFoundError();
  return grant;
}

/**
 * @param {import("knex").Knex} db
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {{ secure: boolean }} cookieOptions
 */
export async function bootstrapGuestCheckout(db, req, res, cookieOptions) {
  const existing = guestCheckoutToken(req);
  if (existing && await liveGuestSession(db, sha256Hex(existing)).first("session.token_hash")) return;
  const token = randomBytes(32).toString("base64url");
  await db("guest_checkout_sessions").insert({ token_hash: sha256Hex(token),
    bootstrap_expires_at: db.raw("clock_timestamp() + interval '10 minutes'") });
  setGuestCheckoutCookie(res, token, 600_000, cookieOptions);
}
