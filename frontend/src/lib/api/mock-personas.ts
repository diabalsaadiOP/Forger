import type { ForgerApi, Persona, SettingItem } from "./types";

type PersonasApi = Pick<ForgerApi, "addPersona" | "updatePersona" | "removePersona">;

// Limits and errors mirror the backend contract (name 1..60, summary 1..1500, 409 on a name clash in the same scope, 404 for a row that is not this team's or project's).
const row = (id: string, name: string, description: string, scope: "team" | "project", detail?: string): SettingItem => ({ id, name, description, scope, detail });

// shortcut: personas live in memory per server process, a restart resets them; the real backend persists them
const team: SettingItem[] = [
  row("enterprise-saas", "Enterprise SaaS", "Formal voice · NestJS conventions · Portal UI kit", "team", "Formal"),
  row("fintech-api", "Fintech API", "Precise voice · Idempotent endpoints · Audit trail on every write", "team", "Precise"),
  row("forger-house", "Forger house style", "Plain voice · Ponytail rules · Dark dev UI", "team", "Plain"),
];
const projectRows = new Map<string, SettingItem[]>();
// The persona each project uses; a project not listed uses the one it was seeded with. "" means none.
const chosen = new Map<string, string>();

const ownRows = (projectId: string) => {
  let rows = projectRows.get(projectId);
  if (!rows) projectRows.set(projectId, (rows = projectId === "client-portal" ? [row("portal-voice", "Portal support", "Friendly voice for client-facing copy", "project", "Friendly")] : []));
  return rows;
};

/** Team rows first, then the project's own. */
export const personaRows = (projectId: string): SettingItem[] => structuredClone([...team, ...ownRows(projectId)]);
export const teamPersonas = (): Persona[] => team.map((r) => ({ id: r.id, name: r.name, summary: r.description }));
export const projectPersonas = (projectId: string): Persona[] => personaRows(projectId).map((r) => ({ id: r.id, name: r.name, summary: r.description }));

export const choosePersona = (projectId: string, personaId: string) => void chosen.set(projectId, personaId);

/** The project's persona as the API reports it: a deleted or never chosen one is { id: "", name: "Not set yet" }. */
export function personaOf(projectId: string, seededId: string): { id: string; name: string } {
  const id = chosen.get(projectId) ?? seededId;
  const found = personaRows(projectId).find((r) => r.id === id);
  return found ? { id, name: found.name } : { id: "", name: "Not set yet" };
}

/** Approving a project's Authenticity document makes its persona and sets it as the default. */
export function personaFromAuthenticity(projectId: string, projectName: string): void {
  const rows = ownRows(projectId);
  const made = row("project-authenticity", `${projectName} (from authenticity)`, "Voice and rules taken from the approved Authenticity document.", "project", "From authenticity");
  const i = rows.findIndex((r) => r.id === made.id);
  if (i >= 0) rows[i] = made;
  else rows.push(made);
  chosen.set(projectId, made.id);
}

export const removeMockPersonas = (projectId: string) => {
  projectRows.delete(projectId);
  chosen.delete(projectId);
};

function check({ name, summary }: { name: string; summary: string }) {
  const n = name.trim();
  const s = summary.trim();
  if (!n || n.length > 60) throw new Error("name must be between 1 and 60 characters");
  if (!s || s.length > 1500) throw new Error("summary must be between 1 and 1500 characters");
  return { name: n, summary: s };
}

const clash = (rows: SettingItem[], name: string, exceptId?: string) => rows.some((r) => r.name === name && r.id !== exceptId);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "persona";

export const mockPersonasApi: PersonasApi = {
  async addPersona(projectId, input) {
    const { name, summary } = check(input);
    const rows = input.scope === "team" ? team : ownRows(projectId);
    if (clash(rows, name)) throw new Error(`A ${input.scope} persona named ${name} already exists.`);
    const made = row(`${input.scope}-${slug(name)}-${Date.now().toString(36)}`, name, summary, input.scope);
    rows.push(made);
    return { ...made };
  },
  async updatePersona(projectId, personaId, input) {
    const { name, summary } = check(input);
    const rows = [team, ownRows(projectId)].find((r) => r.some((x) => x.id === personaId));
    const found = rows?.find((x) => x.id === personaId);
    if (!rows || !found) throw new Error("Persona not found.");
    if (clash(rows, name, personaId)) throw new Error(`A ${found.scope} persona named ${name} already exists.`);
    Object.assign(found, { name, description: summary });
    return { ...found };
  },
  async removePersona(projectId, personaId) {
    const rows = [team, ownRows(projectId)].find((r) => r.some((x) => x.id === personaId));
    if (!rows) throw new Error("Persona not found.");
    rows.splice(rows.findIndex((x) => x.id === personaId), 1);
  },
};
