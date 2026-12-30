import type { Duration } from "pv-duration";
import type {
	LeakyBucketRateLimiter,
	LeakyBucketResult,
	LeakyBucketState,
} from "../algorithms/leakyBucket";
import type { PostgresClient, PostgresRateLimiterOptions } from "./client";
import { PostgresLog } from "./log";
import { PostgresStore } from "./store";

const PREFIX = "pvrl-leaky-bucket";

/**
 * A Postgres-backed leaky bucket. Each request leaves the bucket `interval`
 * after it came in, as in the in-memory one.
 *
 * @example
 * ```typescript
 * const limiter = new PostgresLeakyBucketRateLimiter(pool, "jobs", 50, Duration.ofSeconds(30));
 * const { success } = await limiter.consume("user-123");
 * ```
 */
export class PostgresLeakyBucketRateLimiter implements LeakyBucketRateLimiter {
	private readonly log: PostgresLog;
	private readonly capacity: number;

	constructor(
		client: PostgresClient,
		name: string,
		capacity: number,
		interval: Duration,
		options?: PostgresRateLimiterOptions,
	) {
		if (capacity <= 0 || interval.seconds <= 0) {
			throw new Error("Capacity and interval must be positive values.");
		}
		const store = new PostgresStore(client, PREFIX, name, options);
		this.log = new PostgresLog(store, capacity, interval.seconds);
		this.capacity = capacity;
	}

	async consume(key: string): Promise<LeakyBucketResult> {
		const size = await this.log.add(key);
		return size === undefined
			? { success: false, remaining: 0 }
			: { success: true, remaining: Math.max(0, this.capacity - size) };
	}

	async getState(key: string): Promise<LeakyBucketState> {
		const size = await this.log.size(key);
		return { size, remaining: Math.max(0, this.capacity - size) };
	}

	getCapacity(): number {
		return this.capacity;
	}
}
