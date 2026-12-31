import {
	doublePrecision,
	index,
	type PgColumn,
	type PgTable,
	type PgTableFn,
	pgSchema,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";
import type { PostgresRateLimiterOptions } from "../postgres/client";
import { tableName } from "../postgres/table";

/**
 * Its columns are untyped on purpose: Drizzle 0 and 1 describe them
 * differently, and only the limiters read them.
 */
export type RateLimitTable = PgTable &
	Record<"key" | "state" | "expiresAt", PgColumn>;

/**
 * The table every Postgres limiter shares, for Drizzle. Export it from your
 * schema and Drizzle Kit creates it in your migrations.
 *
 * @example
 * ```typescript
 * export const rateLimits = rateLimitTable();
 * ```
 */
export function rateLimitTable(
	options: PostgresRateLimiterOptions = {},
): RateLimitTable {
	const { schema, name } = tableName(options.table);
	const table = (
		schema && schema !== "public" ? pgSchema(schema).table : pgTable
	) as PgTableFn;
	return table(
		name,
		{
			key: text("key").primaryKey(),
			state: doublePrecision("state").array().notNull(),
			expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		},
		(t) => [index(`${name}_expires_at_idx`).on(t.expiresAt)],
	);
}
