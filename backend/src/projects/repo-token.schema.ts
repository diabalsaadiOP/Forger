import { z } from 'zod';

// Letters, digits, `_` and `-` only: covers GitHub classic and fine-grained tokens, and rules out
// whitespace, control characters and URLs with credentials (`https://user:pass@host`).
// Messages are fixed text: never echo the input.
export const repoTokenSchema = z.object({
  token: z
    .string('Enter a token.')
    .trim()
    .min(1, 'Enter a token.')
    .max(255, 'A token is at most 255 characters.')
    .regex(/^[A-Za-z0-9_-]+$/, 'A token has only letters, digits, "_" and "-".'),
});
