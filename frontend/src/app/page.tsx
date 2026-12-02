import { HealthStatus } from "./health-status";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Forger</h1>
      <HealthStatus />
      <a className="text-sm underline" href={`${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000"}/api/docs`}>
        API docs (Swagger)
      </a>
    </main>
  );
}
