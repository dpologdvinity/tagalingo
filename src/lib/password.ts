/**
 * The password rule shared by sign-up and password reset, so the two can never drift apart.
 * Spaces are kept (a passphrase is a good password); the 200-character cap bounds bcrypt's work.
 */
import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 8;

export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(200, "Use at most 200 characters.");
