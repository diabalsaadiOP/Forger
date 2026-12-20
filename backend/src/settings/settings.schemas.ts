import { z } from 'zod';

export const TABS = ['skills', 'mcp', 'personas', 'roles', 'models'] as const;
export const tabSchema = z.enum(TABS);
export type Tab = z.infer<typeof tabSchema>;

export const addSkillSchema = z.object({ gitUrl: z.string().max(2000), scope: z.enum(['team', 'project']) });
export type AddSkill = z.infer<typeof addSkillSchema>;

export const setEnabledSchema = z.object({ enabled: z.boolean() });

const personaName = z.string().trim().min(1, 'Enter a name.').max(60, 'The name is at most 60 characters.');
const personaSummary = z.string().trim().min(1, 'Describe the persona: its voice and its rules.').max(1500, 'The description is at most 1500 characters.');
export const addPersonaSchema = z.object({ name: personaName, summary: personaSummary, scope: z.enum(['team', 'project']) });
export type AddPersona = z.infer<typeof addPersonaSchema>;
export const updatePersonaSchema = z.object({ name: personaName, summary: personaSummary });
export type UpdatePersona = z.infer<typeof updatePersonaSchema>;
