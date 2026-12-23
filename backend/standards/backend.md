# Backend API: NestJS, TypeScript, Zod

- NestJS, TypeScript strict. One module per feature: `<feature>.module.ts`, `.controller.ts` (HTTP only: parse, call, return), `.service.ts` (the logic), `.schemas.ts` (Zod), `.spec.ts` (tests beside the code).
- Controllers never hold logic or data. Services never touch `req`/`res`. Data access sits behind one repository or service; no `let db = {...}` globals, and no mock data inside a controller. Seed data goes in a separate seed script.
- Validate every input with a Zod schema (`StandardSchemaValidationPipe` with `@Body({ schema })`). Never trust `req.body` directly.
- Errors: throw Nest HTTP exceptions (`NotFoundException`, `BadRequestException`) from services; one filter shapes the response. Never return a stack trace.
- Config: read the environment once in a validated config module; never use `process.env` elsewhere. No secrets in code. CORS allows only the known frontend origin.
- Persistence: Postgres with Drizzle, migrations in version control. Every list endpoint is paginated.
- Tests: Vitest unit tests for services; one e2e test per endpoint group (status codes, validation errors, the happy path).
- Scripts: `start:dev`, `build`, `lint`, `typecheck`, `test`.
