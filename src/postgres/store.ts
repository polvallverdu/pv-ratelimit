import { getKey } from "../utils/key";
import type { PostgresClient, PostgresRateLimiterOptions } from "./client";
import { deleteExpired, quoteTable } from "./table";

const CLEANUP_CHANCE = 0.01;

/**
 * Runs a limiter's statements. In them, `$1` is the row's key and the caller's
 * values start at `$2`.
 */
export class PostgresStore {
	readonly table: string;

	constructor(
		private readonly client: PostgresClient,
		private readonly prefix: string,
		private readonly name: string,
		private readonly options: PostgresRateLimiterOptions = {},
	) {
		this.table = quoteTable(options.table);
	}

	/** The first row, with its columns as numbers. */
	async read<Column extends string>(
		sql: string,
		id: string,
		values: number[],
	): Promise<Record<Column, number> | undefined> {
		const { rows } = await this.client.query(sql, [
			getKey(this.prefix, this.name, id),
			...values,
		]);
		const row = rows[0];
		if (!row) return undefined;
		return Object.fromEntries(
			Object.entries(row).map(([column, value]) => [column, Number(value)]),
		) as Record<Column, number>;
	}

	/** Like `read`, for statements that write: clears old rows now and then. */
	async write<Column extends string>(
		sql: string,
		id: string,
		values: number[],
	): Promise<Record<Column, number> | undefined> {
		const row = await this.read<Column>(sql, id, values);
		if (Math.random() < CLEANUP_CHANCE) {
			await deleteExpired(this.client, this.options);
		}
		return row;
	}
}
