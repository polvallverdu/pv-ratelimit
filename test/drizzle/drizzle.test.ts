import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { pgSchema } from "drizzle-orm/pg-core";
import { Client } from "pg";
import { Duration } from "pv-duration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rateLimitTable } from "../../src/drizzle";
import {
	createTableSql,
	PostgresSlidingWindowRateLimiter,
} from "../../src/postgres";
import { usePostgresContainer } from "../__utils__/containers";

const table = "limits.counters";

describe("Drizzle table", () => {
	const getContainer = usePostgresContainer();
	let client: Client;

	beforeAll(async () => {
		client = new Client({
			connectionString: getContainer()?.getConnectionUri(),
		});
		await client.connect();
		const migration = await generateMigration(
			generateDrizzleJson({}),
			generateDrizzleJson({
				limits: pgSchema("limits"),
				rateLimits: rateLimitTable({ table }),
			}),
		);
		for (const statement of migration) await client.query(statement);
	});

	afterAll(() => client.end());

	const describeTable = async (schema: string) => {
		const columns = await client.query(
			`SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull
			FROM pg_attribute a
			WHERE a.attrelid = '${schema}.counters'::regclass AND a.attnum > 0
			ORDER BY a.attnum`,
		);
		const indexes = await client.query(
			`SELECT indexname, replace(indexdef, '${schema}.', '') AS definition
			FROM pg_indexes WHERE schemaname = '${schema}' ORDER BY indexname`,
		);
		return { columns: columns.rows, indexes: indexes.rows };
	};

	it("is the table createTableSql creates", async () => {
		await client.query("CREATE SCHEMA by_hand");
		await client.query(createTableSql({ table: "by_hand.counters" }));
		expect(await describeTable("limits")).toEqual(
			await describeTable("by_hand"),
		);
	});

	it("holds a limiter's counters", async () => {
		const limiter = new PostgresSlidingWindowRateLimiter(
			client,
			"chat",
			1,
			Duration.ofMinutes(1),
			{ table },
		);
		expect((await limiter.consume("ana")).success).toBe(true);
		expect((await limiter.consume("ana")).success).toBe(false);
	});
});
