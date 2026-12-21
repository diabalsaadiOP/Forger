import { z } from 'zod';
import { MODEL_STAGES } from './runs.types.js';

const modelId = z.string().trim().min(1, 'A model id is required');

export const startRunSchema = z.object({
  request: z.string().trim().min(1, 'Describe what you want built.').max(4000, 'The request is limited to 4000 characters.'),
  /** Optional: without one the run uses the project's persona, or none (a new project has none until its Authenticity document is approved). */
  personaId: z.string().trim().min(1).optional(),
  models: z.object({ architect: modelId, dev: modelId, qa: modelId, review: modelId }),
});
export type StartRun = z.infer<typeof startRunSchema>;

export const approveSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const rejectSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required to send a plan back.').max(1000) });
export const idSchema = z.string().trim().min(1).max(100);
export const stageSchema = z.enum(MODEL_STAGES);
export const stageModelSchema = z.object({ model: z.string().trim().min(1).max(100) });
export const recentSchema = z.object({ recent: z.stringbool().optional() });

/** Answers to the interview questions: any question can be left out (it is recorded as "I don't know"). */
export const answersSchema = z.object({
  answers: z.array(z.object({ id: z.string().trim().min(1).max(20), text: z.string().max(2000) })).max(12),
  /** Continue to the next step now, without asking more (during the Interview the agent otherwise asks again until it is 90% sure). */
  done: z.boolean().optional(),
});
export type Answers = z.infer<typeof answersSchema>;
