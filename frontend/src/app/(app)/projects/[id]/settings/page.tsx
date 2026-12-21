import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Panel } from "@/components/ui/panel";
import { api } from "@/lib/api";
import { parseTab, resolveOverrides, SETTINGS_TABS } from "@/lib/settings";
import { AddSkillForm } from "./add-skill-form";
import { isLocalProject } from "@/lib/repo-label";
import { DangerZone } from "./danger-zone";
import { RepoTokenForm } from "./repo-token-form";
import { AddPersonaForm, PersonasTable } from "./personas";
import { SettingsTable } from "./settings-table";

async function Settings({ params, searchParams }: Pick<PageProps<"/projects/[id]/settings">, "params" | "searchParams">) {
  await connection();
  const [{ id }, { tab: rawTab }] = await Promise.all([params, searchParams]);
  const project = await api.getProject(id);
  if (!project) notFound();
  const tab = parseTab(rawTab);
  const meta = SETTINGS_TABS.find((t) => t.key === tab)!;
  const items = resolveOverrides(await api.listSettings(id, tab));
  const effective = items.filter((i) => !i.overriddenBy).length;

  return (
    <div className="flex flex-col gap-[22px]">
      <div>
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
          <Link href="/projects">Projects</Link> / {project.name} / <span aria-current="page">Settings</span>
        </nav>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="m-0 text-[26px] font-semibold">Project settings</h1>
          <Link href={`/projects/${id}/chat`} className="rounded-[7px] border border-border2 px-3 py-[7px] text-[13px] font-medium text-accenttext focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            Chat
          </Link>
        </div>
        <p className="m-0 mt-1.5 text-muted">Team items apply to every project. Project items add to them or override one with the same name.</p>
      </div>

      {isLocalProject(project) ? (
        <Panel as="section" aria-labelledby="local-repo" className="flex flex-col gap-1.5 px-5 py-[18px]">
          <h2 id="local-repo" className="m-0 text-[15px] font-semibold">
            Local project folder
          </h2>
          <p className="m-0 text-[13.5px] leading-normal text-text3">
            This project has no GitHub repository, so there is no token to set. Its runs create branches in <span className="break-all font-mono text-text2">{project.localPath}</span>.
          </p>
        </Panel>
      ) : (
        <RepoTokenForm projectId={id} tokenSet={project.repoTokenSet === true} />
      )}

      <nav aria-label="Settings sections" className="flex flex-wrap gap-1 border-b border-border">
        {SETTINGS_TABS.map((t) => {
          const current = t.key === tab;
          return (
            <Link
              key={t.key}
              href={`/projects/${id}/settings?tab=${t.key}`}
              aria-current={current ? "page" : undefined}
              className={`border-b-2 px-3.5 py-2.5 focus-visible:outline-2 focus-visible:outline-accent ${current ? "border-b-accent font-semibold text-text" : "border-b-bg text-muted"}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>

      <div className="flex flex-col gap-[22px]">
        {tab === "skills" && (
          <Panel as="section" aria-labelledby="add-skill" className="flex flex-col gap-3 px-5 py-[18px]">
            <h2 id="add-skill" className="m-0 text-[15px] font-semibold">
              Add skills
            </h2>
            <AddSkillForm projectId={id} />
          </Panel>
        )}
        {tab === "personas" && (
          <Panel as="section" aria-labelledby="add-persona" className="flex flex-col gap-3 px-5 py-[18px]">
            <h2 id="add-persona" className="m-0 text-[15px] font-semibold">
              Add persona
            </h2>
            <AddPersonaForm projectId={id} />
          </Panel>
        )}
        <Panel as="section" padded={false} aria-labelledby="list">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border px-5 py-3.5">
            <h2 id="list" className="m-0 text-[15px] font-semibold">
              {meta.noun} in this project · {effective}
            </h2>
            <span className="text-[13px] text-muted">
              {tab === "skills" ? "Agents see names and descriptions; full skills load on demand" : "Team items apply here unless a project item has the same name"}
            </span>
          </div>
          {tab === "personas" ? <PersonasTable projectId={id} items={items} /> : <SettingsTable projectId={id} tab={tab} itemLabel={meta.itemLabel} detailLabel={meta.detailLabel} items={items} />}
        </Panel>
      </div>

      <DangerZone projectId={id} name={project.name} inProgress={project.status !== "idle"} localPath={isLocalProject(project) ? project.localPath : undefined} />
    </div>
  );
}

export default function SettingsPage({ params, searchParams }: PageProps<"/projects/[id]/settings">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <Settings params={params} searchParams={searchParams} />
    </Suspense>
  );
}
