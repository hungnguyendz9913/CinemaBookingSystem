import { z } from "zod";

export const uuidSchema = z.uuid();
export const instantSchema = z.iso.datetime({ offset: true });
export const emailSchema = z.string().trim().toLowerCase().email().max(255);
