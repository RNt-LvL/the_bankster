import postgres from "postgres";
import { getDatabaseConnectionString } from "./database-url.ts";
import { createPostgresB2BRepository, type PostgresB2BRepository, type SqlExecutor } from "./postgres-b2b-repository.ts";

type Driver = {
  unsafe(query: string, values?: unknown[]): Promise<unknown[]>;
  begin<T>(callback: (transaction: Driver) => Promise<T>): Promise<T>;
};

let repository: PostgresB2BRepository | null = null;

function executor(driver: Driver): SqlExecutor {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []) {
      const rows = await driver.unsafe(text, [...values]) as Row[];
      return { rows };
    },
    transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>) {
      return driver.begin((transaction) => callback(executor(transaction)));
    }
  };
}

/** Lazily creates a server-only PostgreSQL pool. Never import this module into client components. */
export function getB2BRepository(): PostgresB2BRepository {
  const connectionString = getDatabaseConnectionString();
  if (!connectionString) throw new Error("B2B_DATABASE_NOT_CONFIGURED");
  if (!repository) {
    const client = postgres(connectionString, {
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false,
      ssl: "require"
    }) as unknown as Driver;
    repository = createPostgresB2BRepository(executor(client));
  }
  return repository;
}
