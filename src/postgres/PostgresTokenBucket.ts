import type { Duration } from "pv-duration";
import type {
	TokenBucketRateLimiter,
	TokenConsumeResult,
	TokenCountResult,
} from "../algorithms/tokenBucket";
import type { PostgresClient, PostgresRateLimiterOptions } from "./client";
import { PostgresStore } from "./store";

const PREFIX = "pvrl-token-bucket";

/**
 * A Postgres-backed token bucket: allows bursts up to its capacity, and refills
 * at a steady rate.
 *
 * @example
 * ```typescript
 * // 100 tokens, 10 more every minute
 * const limiter = new PostgresTokenBucketRateLimiter(pool, "api", 100, 10, Duration.ofMinutes(1));
 * const { success } = await limiter.consume("user-123", 5);
 * ```
 */
export class PostgresTokenBucketRateLimiter implements TokenBucketRateLimiter {
	private readonly store: PostgresStore;
	private readonly capacity: number;
	private readonly refillAmount: number;
	private readonly refillInterval: number;

	constructor(
		client: PostgresClient,
		name: string,
		capacity: number,
		refillAmount: number,
		refillInterval: Duration,
		options?: PostgresRateLimiterOptions,
	) {
		if (capacity <= 0 || refillAmount <= 0 || refillInterval.seconds <= 0) {
			throw new Error(
				"Capacity, refill amount, and interval must be positive values.",
			);
		}
		this.store = new PostgresStore(client, PREFIX, name, options);
		this.capacity = capacity;
		this.refillAmount = refillAmount;
		this.refillInterval = refillInterval.seconds;
	}

	/** The row's state is [tokens, when they were last refilled]. */
	private readonly refills =
		`greatest(0, floor(($2::float8 - t."state"[2]) / $5::float8))`;
	private readonly tokens =
		`least($3::float8, t."state"[1] + ${this.refills} * $4::float8)`;
	private readonly refilledAt = `t."state"[2] + ${this.refills} * $5::float8`;

	private values() {
		return [
			Date.now() / 1000,
			this.capacity,
			this.refillAmount,
			this.refillInterval,
		];
	}

	/** By then the bucket is full again, the same as having no row. */
	private readonly fullAt =
		`to_timestamp($2::float8 + (ceil($3::float8 / $4::float8) + 1) * $5::float8)`;

	private result(row: { tokens: number; refilled_at: number }) {
		return {
			remainingTokens: Math.floor(row.tokens),
			nextRefillAt: Math.ceil(row.refilled_at + this.refillInterval),
		};
	}

	async consume(key: string, tokens = 1): Promise<TokenConsumeResult> {
		if (tokens < 0) {
			throw new Error("Tokens to consume must be greater than or equal to 0");
		}
		if (tokens <= this.capacity) {
			const row = await this.store.write<"tokens" | "refilled_at">(
				`INSERT INTO ${this.store.table} AS t ("key", "state", "expires_at")
				VALUES ($1, ARRAY[$3::float8 - $6::float8, $2::float8], ${this.fullAt})
				ON CONFLICT ("key") DO UPDATE SET
					"state" = ARRAY[${this.tokens} - $6::float8, ${this.refilledAt}],
					"expires_at" = excluded."expires_at"
				WHERE ${this.tokens} >= $6::float8
				RETURNING t."state"[1] AS tokens, t."state"[2] AS refilled_at`,
				key,
				[...this.values(), tokens],
			);
			if (row) return { success: true, ...this.result(row) };
		}
		return { success: false, ...(await this.getRemainingTokens(key)) };
	}

	async getRemainingTokens(key: string): Promise<TokenCountResult> {
		const values = this.values();
		const row = await this.store.read<"tokens" | "refilled_at">(
			`SELECT ${this.tokens} AS tokens, ${this.refilledAt} AS refilled_at
			FROM ${this.store.table} AS t WHERE t."key" = $1`,
			key,
			values,
		);
		return this.result(
			row ?? { tokens: this.capacity, refilled_at: Date.now() / 1000 },
		);
	}

	async addTokens(key: string, amount: number): Promise<void> {
		if (amount <= 0) return;
		await this.change(key, amount);
	}

	async removeTokens(key: string, amount: number): Promise<void> {
		if (amount <= 0) return;
		await this.change(key, -amount);
	}

	private async change(key: string, amount: number): Promise<void> {
		const within = (tokens: string) =>
			`greatest(0, least($3::float8, ${tokens} + $6::float8))`;
		await this.store.write(
			`INSERT INTO ${this.store.table} AS t ("key", "state", "expires_at")
			VALUES ($1, ARRAY[${within("$3::float8")}, $2::float8], ${this.fullAt})
			ON CONFLICT ("key") DO UPDATE SET
				"state" = ARRAY[${within(this.tokens)}, ${this.refilledAt}],
				"expires_at" = excluded."expires_at"`,
			key,
			[...this.values(), amount],
		);
	}

	getCapacity(): number {
		return this.capacity;
	}

	getRefillAmount(): number {
		return this.refillAmount;
	}

	/** In seconds. */
	getRefillInterval(): number {
		return this.refillInterval;
	}
}
