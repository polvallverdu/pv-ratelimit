import type { Duration } from "pv-duration";
import type {
	SlidingLogRateLimiter,
	SlidingLogResult,
} from "../algorithms/slidingLog";
import type { PostgresClient, PostgresRateLimiterOptions } from "./client";
import { PostgresLog } from "./log";
import { PostgresStore } from "./store";

const PREFIX = "pvrl-sliding-log";

/**
 * A Postgres-backed sliding log: exact, at the cost of one timestamp per
 * request. Prefer the sliding window for high limits.
 *
 * @example
 * ```typescript
 * const limiter = new PostgresSlidingLogRateLimiter(pool, "exports", 5, Duration.ofHours(1));
 * const { success } = await limiter.consume("user-123");
 * ```
 */
export class PostgresSlidingLogRateLimiter implements SlidingLogRateLimiter {
	private readonly log: PostgresLog;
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
		const store = new PostgresStore(client, PREFIX, name, options);
		this.log = new PostgresLog(store, limit, interval.seconds);
		this.limit = limit;
		this.interval = interval.seconds;
	}

	async consume(key: string): Promise<SlidingLogResult> {
		const size = await this.log.add(key);
		return size === undefined
			? { success: false, remaining: 0 }
			: { success: true, remaining: Math.max(0, this.limit - size) };
	}

	async getRemaining(key: string): Promise<number> {
		return Math.max(0, this.limit - (await this.log.size(key)));
	}

	getLimit(): number {
		return this.limit;
	}

	/** In seconds. */
	getInterval(): number {
		return this.interval;
	}
}
