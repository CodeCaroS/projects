import type { Decision, Limiter } from './limiter.ts';

/** Token bucket as one atomic script, timed by Redis so gateway clocks do not matter. */
export const SCRIPT = `
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local bucket = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = tonumber(bucket[1]) or capacity
local elapsed = math.max(0, now - (tonumber(bucket[2]) or now))
tokens = math.min(capacity, tokens + elapsed / 1000 * rate)
local allowed = 0
local retry = 0
if tokens >= 1 then
  allowed = 1
  tokens = tokens - 1
else
  retry = math.ceil((1 - tokens) / rate * 1000)
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'at', string.format('%.0f', now))
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / rate * 1000))
return { allowed, math.floor(tokens), retry }
`;

type Options = {
  capacity: number;
  refillPerSecond: number;
  /** Runs SCRIPT for a bucket and rejects when Redis is unreachable or slow. */
  evaluate: (bucketKey: string, args: string[]) => Promise<unknown>;
  /** Decides alone while Redis is unavailable. */
  fallback: Limiter;
};

export function createRedisLimiter({ capacity, refillPerSecond, evaluate, fallback }: Options) {
  const args = [String(capacity), String(refillPerSecond)];
  return {
    capacity,
    async take(key: string): Promise<Decision> {
      try {
        const reply = (await evaluate(`rate:${key}`, args)) as number[];
        return { allowed: reply[0] === 1, remaining: reply[1], retryAfterMs: reply[2] };
      } catch {
        return fallback.take(key);
      }
    },
  };
}
