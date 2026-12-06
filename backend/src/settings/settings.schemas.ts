import { z } from 'zod';

export const TABS = ['skills', 'mcp', 'personas', 'roles', 'models'] as const;
export const tabSchema = z.enum(TABS);
export type Tab = z.infer<typeof tabSchema>;

export const addSkillSchema = z.object({ gitUrl: z.string().max(2000), scope: z.enum(['team', 'project']) });
export type AddSkill = z.infer<typeof addSkillSchema>;

export const setEnabledSchema = z.object({ enabled: z.boolean() });
