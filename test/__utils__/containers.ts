import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedRedisContainer } from "@testcontainers/redis";
import { RedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll } from "vitest";

export function useRedisContainer() {
	let redisContainer: StartedRedisContainer | undefined;

	beforeAll(async () => {
		redisContainer = await new RedisContainer("redis:latest").start();
	}, 60_000);

	afterAll(async () => {
		await redisContainer?.stop();
	});

	return () => redisContainer;
}

export function usePostgresContainer() {
	let postgresContainer: StartedPostgreSqlContainer | undefined;

	beforeAll(async () => {
		postgresContainer = await new PostgreSqlContainer("postgres:18").start();
	}, 60_000);

	afterAll(async () => {
		await postgresContainer?.stop();
	});

	return () => postgresContainer;
}
