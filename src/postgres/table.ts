import type { PostgresClient, PostgresRateLimiterOptions } from "./client";

const DEFAULT_TABLE = "pv_ratelimit";
const IDENTIFIER = /^[a-z_][a-z0-9_$]*$/i;

export function tableName(table: string = DEFAULT_TABLE) {
	const parts = table.split(".");
	if (parts.length > 2 || !parts.every((part) => IDENTIFIER.test(part))) {
		throw new Error(`Invalid table name: ${table}`);
	}
	const name = parts.pop() as string;
	return { schema: parts[0], name };
}

export function quoteTable(table?: string): string {
	const { schema, name } = tableName(table);
	return schema ? `"${schema}"."${name}"` : `"${name}"`;
}

/**
 * The SQL that creates the table every Postgres limiter shares. Run it once, in
 * a migration. It does nothing if the table is already there.
 */
export function createTableSql(options: PostgresRateLimiterOptions = {}) {
	const table = quoteTable(options.table);
	const index = `"${tableName(options.table).name}_expires_at_idx"`;
	return `CREATE TABLE IF NOT EXISTS ${table} (
	"key" text PRIMARY KEY,
	"state" double precision[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
CREATE INDEX IF NOT EXISTS ${index} ON ${table} ("expires_at");`;
}

/**
 * Deletes the counters that no longer affect any limit. The limiters already do
 * this now and then as they are used, so calling it is optional.
 */
export async function deleteExpired(
	client: PostgresClient,
	options: PostgresRateLimiterOptions = {},
): Promise<void> {
	const table = quoteTable(options.table);
	await client.query(
		`DELETE FROM ${table} WHERE "key" IN (
			SELECT "key" FROM ${table}
			WHERE "expires_at" <= to_timestamp($1::float8)
			LIMIT 1000
			FOR UPDATE SKIP LOCKED
		)`,
		[Date.now() / 1000],
	);
}
