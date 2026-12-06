import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/** Type of the injected database. Inject with `@InjectDrizzle()`; `db.$client` is the underlying pg `Pool`. */
export type Database = NodePgDatabase;
