import type { PostgresStore } from "./store";

/** Counts the requests of the last `interval` seconds, one timestamp each. */
export class PostgresLog {
	constructor(
		private readonly store: PostgresStore,
		private readonly limit: number,
		private readonly interval: number,
	) {}

	/** Adds a request. Returns how many there are, or nothing if it is full. */
	async add(id: string): Promise<number | undefined> {
		const recent = `ARRAY(SELECT x FROM unnest(t."state") AS x WHERE x > $2::float8 - $3::float8)`;
		const row = await this.store.write<"size">(
			`INSERT INTO ${this.store.table} AS t ("key", "state", "expires_at")
			VALUES ($1, ARRAY[$2::float8], to_timestamp($2::float8 + $3::float8))
			ON CONFLICT ("key") DO UPDATE SET
				"state" = ${recent} || $2::float8,
				"expires_at" = excluded."expires_at"
			WHERE cardinality(${recent}) < $4::float8
			RETURNING cardinality(t."state") AS size`,
			id,
			[Date.now() / 1000, this.interval, this.limit],
		);
		return row?.size;
	}

	async size(id: string): Promise<number> {
		const row = await this.store.read<"size">(
			`SELECT count(*) AS size FROM ${this.store.table} AS t, unnest(t."state") AS x
			WHERE t."key" = $1 AND x > $2::float8 - $3::float8`,
			id,
			[Date.now() / 1000, this.interval],
		);
		return row?.size ?? 0;
	}
}
