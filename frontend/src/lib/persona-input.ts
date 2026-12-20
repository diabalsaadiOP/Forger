// Same limits as the backend (name 1..60, summary 1..1500); the backend stays the trust boundary.
export const MAX_PERSONA_NAME = 60;
export const MAX_PERSONA_SUMMARY = 1500;

export type PersonaErrors = { name?: string; summary?: string };

export function parsePersona(raw: { name: string; summary: string }): { ok: true; value: { name: string; summary: string } } | { ok: false; errors: PersonaErrors } {
  const name = raw.name.trim();
  const summary = raw.summary.trim();
  const errors: PersonaErrors = {};
  if (!name) errors.name = "Enter a name.";
  else if (name.length > MAX_PERSONA_NAME) errors.name = `A name is at most ${MAX_PERSONA_NAME} characters.`;
  if (!summary) errors.summary = "Describe the voice and rules.";
  else if (summary.length > MAX_PERSONA_SUMMARY) errors.summary = `Keep this under ${MAX_PERSONA_SUMMARY} characters.`;
  return errors.name || errors.summary ? { ok: false, errors } : { ok: true, value: { name, summary } };
}

/** The persona choice "Interview-based": Forger interviews the founder and writes the persona from the answers. */
export const INTERVIEW_PERSONA = "interview";

/** What a project shows for its persona: a project without one has id "" (the API calls it "Not set yet"). */
export const personaLabel = (persona: { id?: string; name?: string }) => (!persona.id && persona.id !== undefined) || !persona.name || persona.name === "Not set yet" ? "No persona yet" : persona.name;
