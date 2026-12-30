import type { Duration } from "pv-duration";
import type {
	FixedWindowRateLimiter,
	FixedWindowResult,
} from "../algorithms/fixedWindow";
import type { PostgresClient, PostgresRateLimiterOptions } from "./client";
import { PostgresStore } from "./store";

const PREFIX = "pvrl-fixed-window";

/**
 * A Postgres-backed fixed window rate limiter. A window starts with a key's
 * first request, as in the Redis one.
 *
 * @example
 * ```typescript
 * const limiter = new PostgresFixedWindowRateLimiter(pool, "api", 100, Duration.ofMinutes(1));
 * const { success } = await limiter.consume("user-123");
 * ```
 */
export class PostgresFixedWindowRateLimiter implements FixedWindowRateLimiter {
	private readonly store: PostgresStore;
	private readonly limit: number;
	private readonly interval: number;

	constructor(
		client: PostgresClient,
		name: string,
		limit: number,
		interval: Duration,
		options?: PostgresRateLimiterOptions,
	) {
		if (limit <= 0 || interval.seconds <= 0) {
			throw new Error("Limit and interval must be positive values.");
		}
		this.store = new PostgresStore(client, PREFIX, name, options);
		this.limit = limit;
		this.interval = interval.seconds;
	}

	async consume(key: string): Promise<FixedWindowResult> {
		const over = `t."expires_at" <= to_timestamp($2::float8)`;
		const row = await this.store.write<"count">(
			`INSERT INTO ${this.store.table} AS t ("key", "state", "expires_at")
			VALUES ($1, ARRAY[1::float8], to_timestamp($2::float8 + $3::float8))
			ON CONFLICT ("key") DO UPDATE SET
				"state" = CASE WHEN ${over} THEN excluded."state" ELSE ARRAY[t."state"[1] + 1] END,
				"expires_at" = CASE WHEN ${over} THEN excluded."expires_at" ELSE t."expires_at" END
			WHERE ${over} OR t."state"[1] < $4::float8
			RETURNING t."state"[1] AS count`,
			key,
			[Date.now() / 1000, this.interval, this.limit],
		);
		return row
			? { success: true, remaining: Math.max(0, this.limit - row.count) }
			: { success: false, remaining: 0 };
	}

	async getRemaining(key: string): Promise<number> {
		const row = await this.store.read<"count">(
			`SELECT "state"[1] AS count FROM ${this.store.table}
			WHERE "key" = $1 AND "expires_at" > to_timestamp($2::float8)`,
			key,
			[Date.now() / 1000],
		);
		return Math.max(0, this.limit - (row?.count ?? 0));
	}

	getLimit(): number {
		return this.limit;
	}

	/** In seconds. */
	getInterval(): number {
		return this.interval;
	}
}
