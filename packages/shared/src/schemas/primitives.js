import { z } from "zod";
import { ROLE_LIST } from "../contracts/index.js";
import { validateLoginPasswordBytes } from "../formatters/index.js";

export const uuidSchema = z.uuid();
export const instantSchema = z.iso.datetime({ offset: true });
export const emailSchema = z.string().trim().toLowerCase().email().max(255);
export const roleSchema = z.enum(ROLE_LIST);

export const loginPasswordSchema = z.string().superRefine((value, ctx) => {
  const result = validateLoginPasswordBytes(value);
  if (!result.valid) {
    ctx.addIssue({
      code: "custom",
      message:
        result.reason === "too_long"
          ? "Password must be at most 72 UTF-8 bytes"
          : "Password is required",
    });
  }
});

export const authUserDtoSchema = z.object({
  id: z.uuid(),
  email: emailSchema,
  fullName: z.string().min(1).max(150),
  role: roleSchema,
  cinemaClusterId: z.uuid().nullable(),
  hasLocalPassword: z.boolean(),
});

export const authSessionResponseSchema = z.object({
  accessToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
  user: authUserDtoSchema,
});
