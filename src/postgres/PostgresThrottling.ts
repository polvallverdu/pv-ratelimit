import type { Duration } from "pv-duration";
import type {
	ThrottlingRateLimiter,
	ThrottlingResult,
} from "../algorithms/throttling";
import type { PostgresClient, PostgresRateLimiterOptions } from "./client";
import { PostgresStore } from "./store";

const PREFIX = "pvrl-throttling";

/**
 * A Postgres-backed throttler: a minimum delay between a key's requests.
 *
 * @example
 * ```typescript
 * const throttler = new PostgresThrottlingRateLimiter(pool, "search", Duration.ofSeconds(1));
 * const { success, waitTime } = await throttler.throttle("user-123");
 * ```
 */
export class PostgresThrottlingRateLimiter implements ThrottlingRateLimiter {
	private readonly store: PostgresStore;
	private readonly minInterval: number;

	constructor(
		client: PostgresClient,
		name: string,
		minInterval: Duration,
		options?: PostgresRateLimiterOptions,
	) {
		if (minInterval.milliseconds <= 0) {
			throw new Error("Minimum interval must be a positive value.");
		}
		this.store = new PostgresStore(client, PREFIX, name, options);
		this.minInterval = minInterval.milliseconds;
	}

	async throttle(key: string): Promise<ThrottlingResult> {
		const now = Date.now();
		const row = await this.store.write<"last">(
			`INSERT INTO ${this.store.table} AS t ("key", "state", "expires_at")
			VALUES ($1, ARRAY[$2::float8], to_timestamp(($2::float8 + $3::float8) / 1000))
			ON CONFLICT ("key") DO UPDATE SET
				"state" = excluded."state",
				"expires_at" = excluded."expires_at"
			WHERE $2::float8 - t."state"[1] >= $3::float8
			RETURNING t."state"[1] AS last`,
			key,
			[now, this.minInterval],
		);
		if (row) return { success: true, waitTime: 0, nextAllowedAt: now };
		return { ...(await this.status(key, now)), success: false };
	}

	async getStatus(key: string): Promise<ThrottlingResult> {
		return this.status(key, Date.now());
	}

	private async status(key: string, now: number): Promise<ThrottlingResult> {
		const row = await this.store.read<"last">(
			`SELECT "state"[1] AS last FROM ${this.store.table} WHERE "key" = $1`,
			key,
			[],
		);
		const nextAllowedAt = row
			? Math.max(now, row.last + this.minInterval)
			: now;
		const waitTime = nextAllowedAt - now;
		return { success: waitTime === 0, waitTime, nextAllowedAt };
	}

	/** In milliseconds. */
	getMinInterval(): number {
		return this.minInterval;
	}

	getMinIntervalSeconds(): number {
		return this.minInterval / 1000;
	}
}
