import { z } from "zod";
import {
  authSessionResponseSchema,
  instantSchema,
  loginPasswordSchema,
} from "./primitives.js";

const oauthStateSchema = z
  .string()
  .trim()
  .min(1, "OAuth state is required")
  .max(256, "OAuth state is invalid");

const oauthCodeSchema = z
  .string()
  .trim()
  .min(1, "OAuth authorization code is required")
  .max(2048, "OAuth authorization code is invalid");

const oauthErrorSchema = z
  .string()
  .trim()
  .min(1, "OAuth error code is required")
  .max(128, "OAuth error code is invalid");

const oauthIssuerSchema = z
  .string()
  .trim()
  .min(1, "OAuth issuer is required")
  .max(256, "OAuth issuer is invalid");

export const googleOAuthConfigResponseSchema = z.strictObject({
  enabled: z.boolean(),
});

export const googleSignInStartRequestSchema = z.strictObject({});

export const googleLinkStartRequestSchema = z.strictObject({
  currentPassword: loginPasswordSchema,
});

export const googleAuthorizationResponseSchema = z.strictObject({
  authorizationUrl: z.url().max(4096),
});

export const googleCallbackCodeRequestSchema = z.strictObject({
  state: oauthStateSchema,
  code: oauthCodeSchema,
  iss: oauthIssuerSchema.optional(),
});

export const googleCallbackErrorRequestSchema = z.strictObject({
  state: oauthStateSchema,
  error: oauthErrorSchema,
  iss: oauthIssuerSchema.optional(),
});

export const googleCallbackRequestSchema = z.union([
  googleCallbackCodeRequestSchema,
  googleCallbackErrorRequestSchema,
]);

export const googleSignInCompleteResponseSchema = z.strictObject({
  purpose: z.literal("sign_in"),
  session: authSessionResponseSchema,
});

export const googleLinkCompleteResponseSchema = z.strictObject({
  purpose: z.literal("link"),
  linked: z.literal(true),
  provider: z.literal("google"),
  linkedAt: instantSchema,
});

export const googleCallbackResponseSchema = z.discriminatedUnion("purpose", [
  googleSignInCompleteResponseSchema,
  googleLinkCompleteResponseSchema,
]);
