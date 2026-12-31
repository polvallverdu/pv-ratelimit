import { Pool } from "pg";
import { Duration } from "pv-duration";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	createTableSql,
	deleteExpired,
	PostgresFixedWindowRateLimiter,
	PostgresLeakyBucketRateLimiter,
	PostgresSlidingLogRateLimiter,
	PostgresSlidingWindowRateLimiter,
	PostgresThrottlingRateLimiter,
	PostgresTokenBucketRateLimiter,
} from "../../src/postgres";
import { usePostgresContainer } from "../__utils__/containers";
import { runFixedWindowRateLimiterTests } from "../__utils__/fixedWindow.sharedTests";
import { runLeakyBucketRateLimiterTests } from "../__utils__/leakyBucket.sharedTests";
import { runSlidingLogRateLimiterTests } from "../__utils__/slidingLog.sharedTests";
import { runSlidingWindowRateLimiterTests } from "../__utils__/slidingWindow.sharedTests";
import { runThrottlingRateLimiterTests } from "../__utils__/throttling.sharedTests";
import { runTokenBucketRateLimiterTests } from "../__utils__/tokenBucket.sharedTests";

const minute = Duration.ofSeconds(60);
const start = new Date("2023-01-01T00:00:00.000Z");
const useFakeDate = () => vi.useFakeTimers({ toFake: ["Date"], now: start });
const advance = (seconds: number) =>
	vi.setSystemTime(Date.now() + seconds * 1000);

describe("Postgres rate limiters", () => {
	const getContainer = usePostgresContainer();
	let pool: Pool;
	const closed: Promise<void>[] = [];

	beforeAll(async () => {
		pool = new Pool({
			connectionString: getContainer()?.getConnectionUri(),
			max: 20,
		});
		pool.on("connect", (client) => {
			closed.push(new Promise((resolve) => client.once("end", resolve)));
		});
		await pool.query(createTableSql());
	});

	beforeEach(async () => {
		await pool.query("TRUNCATE pv_ratelimit");
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	// `pool.end` resolves before its connections close, and Postgres stopping
	// under an open one is an uncaught error.
	afterAll(async () => {
		await pool.end();
		await Promise.all(closed);
	});

	// The shared tests fake every timer; `pg` waits on none of them.
	describe("fixed window", () => {
		runFixedWindowRateLimiterTests(
			() => new PostgresFixedWindowRateLimiter(pool, "fw", 10, minute),
		);
	});

	describe("sliding window", () => {
		runSlidingWindowRateLimiterTests(
			() => new PostgresSlidingWindowRateLimiter(pool, "sw", 10, minute),
		);

		it("should forget everything after two idle windows", async () => {
			useFakeDate();
			const limiter = new PostgresSlidingWindowRateLimiter(
				pool,
				"sw",
				10,
				minute,
			);
			for (let i = 0; i < 10; i++) await limiter.consume("idle");
			advance(120);
			expect(await limiter.getRemaining("idle")).toBe(10);
			expect(await limiter.consume("idle")).toEqual({
				success: true,
				remaining: 9,
			});
		});
	});

	describe("sliding log", () => {
		runSlidingLogRateLimiterTests(
			() =>
				new PostgresSlidingLogRateLimiter(
					pool,
					"sl",
					5,
					Duration.ofSeconds(10),
				),
		);
	});

	describe("leaky bucket", () => {
		runLeakyBucketRateLimiterTests(
			() => new PostgresLeakyBucketRateLimiter(pool, "lb", 5, minute),
		);
	});

	describe("throttling", () => {
		runThrottlingRateLimiterTests(
			() =>
				new PostgresThrottlingRateLimiter(pool, "th", Duration.ofSeconds(1)),
		);
	});

	describe("token bucket", () => {
		const create = () =>
			new PostgresTokenBucketRateLimiter(pool, "tb", 10, 5, minute);
		runTokenBucketRateLimiterTests(create);

		it("should refill per whole interval, up to its capacity", async () => {
			useFakeDate();
			const limiter = create();
			await limiter.consume("refill", 10);
			advance(59);
			expect((await limiter.getRemainingTokens("refill")).remainingTokens).toBe(
				0,
			);
			advance(1);
			expect(await limiter.consume("refill", 6)).toEqual({
				success: false,
				remainingTokens: 5,
				nextRefillAt: Date.now() / 1000 + 60,
			});
			advance(600);
			expect((await limiter.getRemainingTokens("refill")).remainingTokens).toBe(
				10,
			);
		});

		it("should add and remove tokens within its bounds", async () => {
			const limiter = create();
			await limiter.removeTokens("change", 4);
			expect((await limiter.getRemainingTokens("change")).remainingTokens).toBe(
				6,
			);
			await limiter.addTokens("change", 100);
			expect((await limiter.getRemainingTokens("change")).remainingTokens).toBe(
				10,
			);
			await limiter.removeTokens("change", 100);
			expect((await limiter.getRemainingTokens("change")).remainingTokens).toBe(
				0,
			);
		});

		it("should refuse more tokens than fit", async () => {
			expect((await create().consume("huge", 11)).success).toBe(false);
		});
	});

	describe("concurrent requests", () => {
		const five = Duration.ofSeconds(3600);
		it.each([
			[
				"fixed window",
				() => new PostgresFixedWindowRateLimiter(pool, "c", 5, five),
			],
			[
				"sliding window",
				() => new PostgresSlidingWindowRateLimiter(pool, "c", 5, five),
			],
			[
				"sliding log",
				() => new PostgresSlidingLogRateLimiter(pool, "c", 5, five),
			],
			[
				"leaky bucket",
				() => new PostgresLeakyBucketRateLimiter(pool, "c", 5, five),
			],
			[
				"token bucket",
				() => new PostgresTokenBucketRateLimiter(pool, "c", 5, 1, five),
			],
		])(
			"should never let more than the limit through (%s)",
			async (_, create) => {
				const limiter = create();
				const results = await Promise.all(
					Array.from({ length: 50 }, () => limiter.consume("same")),
				);
				expect(results.filter(({ success }) => success)).toHaveLength(5);
			},
		);
	});

	describe("table", () => {
		it("should keep limiters with different names apart", async () => {
			const one = new PostgresFixedWindowRateLimiter(pool, "one", 1, minute);
			const two = new PostgresFixedWindowRateLimiter(pool, "two", 1, minute);
			expect((await one.consume("user")).success).toBe(true);
			expect((await two.consume("user")).success).toBe(true);
			expect((await one.consume("user")).success).toBe(false);
		});

		it("should delete only the rows that expired", async () => {
			useFakeDate();
			const limiter = new PostgresFixedWindowRateLimiter(pool, "d", 5, minute);
			await limiter.consume("old");
			advance(30);
			await limiter.consume("recent");
			advance(30);
			await deleteExpired(pool);
			const { rows } = await pool.query("SELECT key FROM pv_ratelimit");
			expect(rows).toEqual([{ key: "pvrl-fixed-window:d:recent" }]);
		});

		it("should clear expired rows as it is used", async () => {
			useFakeDate();
			const limiter = new PostgresFixedWindowRateLimiter(pool, "a", 5, minute);
			await limiter.consume("old");
			advance(60);
			const random = vi.spyOn(Math, "random").mockReturnValue(0);
			await limiter.consume("new");
			random.mockRestore();
			const { rows } = await pool.query("SELECT key FROM pv_ratelimit");
			expect(rows).toEqual([{ key: "pvrl-fixed-window:a:new" }]);
		});

		it("should work in another table and schema", async () => {
			const options = { table: "limits.counters" };
			await pool.query("CREATE SCHEMA limits");
			await pool.query(createTableSql(options));
			await pool.query(createTableSql(options));
			const limiter = new PostgresFixedWindowRateLimiter(
				pool,
				"s",
				5,
				minute,
				options,
			);
			expect((await limiter.consume("user")).remaining).toBe(4);
			const { rows } = await pool.query("SELECT key FROM limits.counters");
			expect(rows).toHaveLength(1);
		});

		it("should refuse a table name that is not an identifier", () => {
			expect(() => createTableSql({ table: 'x"; DROP TABLE y' })).toThrow(
				"Invalid table name",
			);
		});
	});
});
