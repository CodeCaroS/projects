export type Decision = { allowed: boolean; remaining: number; retryAfterMs: number };

type Options = {
  capacity: number; // largest burst
  refillPerSecond: number; // sustained rate
  now?: () => number; // milliseconds from a monotonic clock
};

/** Token bucket per key. Callers must only pass known keys, so the map stays bounded. */
export function createLimiter({ capacity, refillPerSecond, now = () => performance.now() }: Options) {
  if (!Number.isFinite(capacity) || capacity < 1) throw new Error('capacity must be at least 1');
  if (!Number.isFinite(refillPerSecond) || refillPerSecond <= 0) {
    throw new Error('refillPerSecond must be greater than 0');
  }
  const buckets = new Map<string, { tokens: number; updatedAt: number }>();

  return {
    capacity,
    take(key: string): Decision {
      const time = now();
      const bucket = buckets.get(key) ?? { tokens: capacity, updatedAt: time };
      const refill = ((time - bucket.updatedAt) / 1000) * refillPerSecond;
      bucket.tokens = Math.min(capacity, bucket.tokens + refill);
      bucket.updatedAt = time;
      buckets.set(key, bucket);

      // Rejected requests cost nothing, so a blocked client recovers on schedule.
      const allowed = bucket.tokens >= 1;
      if (allowed) bucket.tokens -= 1;
      const retryAfterMs = allowed ? 0 : Math.ceil(((1 - bucket.tokens) / refillPerSecond) * 1000);
      return { allowed, remaining: Math.floor(bucket.tokens), retryAfterMs };
    },
  };
}

export type Limiter = ReturnType<typeof createLimiter>;
