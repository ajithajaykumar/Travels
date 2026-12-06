import asyncio
import time
from collections import defaultdict, deque
from typing import Deque, Dict

from fastapi import HTTPException, Request, status

from app.core.config import get_settings

settings = get_settings()


class SlidingWindowLimiter:
    """Thread/async-safe sliding-window rate limiter with Redis support and in-memory fallback."""

    def __init__(self) -> None:
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = asyncio.Lock()
        self._redis = None
        if settings.REDIS_URL:
            try:
                import redis.asyncio as aioredis
                self._redis = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
            except Exception:
                self._redis = None

    async def check(self, key: str, limit: int, window_seconds: int = 60) -> None:
        if settings.ENVIRONMENT == "test":
            # Allow tests to explicitly enable/override via header or dedicated test limiter
            pass
        now = time.time()
        if self._redis is not None:
            try:
                rkey = f"rl:{key}"
                pipe = self._redis.pipeline()
                pipe.zremrangebyscore(rkey, 0, now - window_seconds)
                pipe.zadd(rkey, {f"{now}:{id(pipe)}": now})
                pipe.zcard(rkey)
                pipe.expire(rkey, window_seconds)
                results = await pipe.execute()
                count = int(results[2])
                if count > limit:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail="Too many requests. Please wait before trying again.",
                        headers={"Retry-After": str(window_seconds)},
                    )
                return
            except HTTPException:
                raise
            except Exception:
                # Fallback gracefully if Redis is unavailable
                pass

        async with self._lock:
            dq = self._buckets[key]
            cutoff = now - window_seconds
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please wait before trying again.",
                    headers={"Retry-After": str(window_seconds)},
                )
            dq.append(now)

    async def reset(self, prefix: str = "") -> None:
        async with self._lock:
            if not prefix:
                self._buckets.clear()
            else:
                for k in list(self._buckets.keys()):
                    if k.startswith(prefix):
                        del self._buckets[k]
        if self._redis is not None:
            try:
                if not prefix:
                    keys = await self._redis.keys("rl:*")
                else:
                    keys = await self._redis.keys(f"rl:{prefix}*")
                if keys:
                    await self._redis.delete(*keys)
            except Exception:
                pass


rate_limiter = SlidingWindowLimiter()


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"
