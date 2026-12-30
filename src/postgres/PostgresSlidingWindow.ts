import type { Duration } from "pv-duration";
import type {
	SlidingWindowRateLimiter,
	SlidingWindowResult,
} from "../algorithms/slidingWindow";
import type { PostgresClient, PostgresRateLimiterOptions } from "./client";
import { PostgresStore } from "./store";

const PREFIX = "pvrl-sliding-window";

/**
 * A Postgres-backed sliding window counter: the current window's requests plus
 * the share of the previous window's that still falls within the interval.
 *
 * @example
 * ```typescript
 * const limiter = new PostgresSlidingWindowRateLimiter(pool, "chat", 20, Duration.ofMinutes(1));
 * const { success } = await limiter.consume("user-123");
 * ```
 */
export class PostgresSlidingWindowRateLimiter
	implements SlidingWindowRateLimiter
{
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

	/** The row's state is [window number, its requests, the previous one's]. */
	private readonly current =
		`CASE WHEN t."state"[1] = $2::float8 THEN t."state"[2] ELSE 0 END`;
	private readonly previous = `CASE t."state"[1]
		WHEN $2::float8 THEN t."state"[3]
		WHEN $2::float8 - 1 THEN t."state"[2]
		ELSE 0 END`;
	private readonly used =
		`(${this.current}) + floor((${this.previous}) * $3::float8)`;

	private window() {
		const position = Date.now() / 1000 / this.interval;
		const number = Math.floor(position);
		return { number, previousWeight: 1 - (position - number) };
	}

	async consume(key: string): Promise<SlidingWindowResult> {
		const { number, previousWeight } = this.window();
		const row = await this.store.write<"used">(
			`INSERT INTO ${this.store.table} AS t ("key", "state", "expires_at")
			VALUES ($1, ARRAY[$2::float8, 1, 0], to_timestamp($5::float8))
			ON CONFLICT ("key") DO UPDATE SET
				"state" = ARRAY[$2::float8, (${this.current}) + 1, ${this.previous}],
				"expires_at" = excluded."expires_at"
			WHERE ${this.used} < $4::float8
			RETURNING ${this.used} AS used`,
			key,
			[number, previousWeight, this.limit, (number + 2) * this.interval],
		);
		return row
			? { success: true, remaining: Math.max(0, this.limit - row.used) }
			: { success: false, remaining: 0 };
	}

	async getRemaining(key: string): Promise<number> {
		const { number, previousWeight } = this.window();
		const row = await this.store.read<"used">(
			`SELECT ${this.used} AS used FROM ${this.store.table} AS t WHERE t."key" = $1`,
			key,
			[number, previousWeight],
		);
		return Math.max(0, this.limit - (row?.used ?? 0));
	}

	getLimit(): number {
		return this.limit;
	}

	/** In seconds. */
	getInterval(): number {
		return this.interval;
	}
}
