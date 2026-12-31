# pv-ratelimit

## 1.5.1

### Patch Changes

- e4ae015: `MemorySlidingLog` no longer lets a request expire up to a second early.

## 1.5.0

### Minor Changes

- 7ce8bed: Add `pv-ratelimit/drizzle`, with the Postgres limiters' table for Drizzle schemas, and document how to use them with Prisma and Kysely.

## 1.4.0

### Minor Changes

- 7f524e3: Add Postgres implementations of every algorithm, in `pv-ratelimit/postgres`. `ioredis` is now an optional peer dependency.

## 1.3.2

### Patch Changes

- 417a792: fix: no request id on leaky bucket

## 1.3.0

### Minor Changes

- ba99abc: added in-memory limiters

## 1.2.0

### Minor Changes

- 8f1da25: added names to the ratelimiters

## 1.1.0

### Minor Changes

- b92f6f5: Added throttling

### Patch Changes

- d7be50e: Fix exporting results
