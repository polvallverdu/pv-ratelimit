/**
 * What the limiters need from a Postgres driver. A `pg` `Pool` or `Client` and
 * a PGlite database fit as they are.
 */
export interface PostgresClient {
	query(
		text: string,
		values?: unknown[],
	): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface PostgresRateLimiterOptions {
	/**
	 * The table that holds the counters, optionally with its schema.
	 * @default "pv_ratelimit"
	 */
	table?: string;
}
