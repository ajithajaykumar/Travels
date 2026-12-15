import asyncio
import ipaddress
import secrets
import time
from collections import defaultdict, deque
from typing import Deque, Dict

from fastapi import HTTPException, Request, status

from app.core.config import get_settings
from app.core.logging import log_security_event, track_security_anomaly

settings = get_settings()
MAX_RATE_LIMIT_BUCKETS = 10000
TRUSTED_PROXY_HOSTS = {"127.0.0.1", "::1", "localhost"}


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
                member = f"{now}:{id(self)}:{secrets.token_hex(4)}"
                pipe = self._redis.pipeline()
                pipe.zremrangebyscore(rkey, 0, now - window_seconds)
                pipe.zadd(rkey, {member: now})
                pipe.zcard(rkey)
                pipe.expire(rkey, window_seconds)
                results = await pipe.execute()
                count = int(results[2])
                if count > limit:
                    # Do not count the refused request, or a client that keeps retrying never gets unblocked.
                    await self._redis.zrem(rkey, member)
                    log_security_event("RATE_LIMIT_EXCEEDED", severity="WARNING", details={"bucket": key, "limit": limit})
                    track_security_anomaly("rate_limit", key, threshold=3, window_seconds=300)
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
            if key not in self._buckets and len(self._buckets) >= MAX_RATE_LIMIT_BUCKETS:
                stale = [k for k, v in self._buckets.items() if not v or v[-1] <= now - 900]
                for k in stale[: len(stale) or 1000]:
                    del self._buckets[k]
                if len(self._buckets) >= MAX_RATE_LIMIT_BUCKETS:
                    for k in list(self._buckets.keys())[:1000]:
                        del self._buckets[k]
            dq = self._buckets[key]
            cutoff = now - window_seconds
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                log_security_event("RATE_LIMIT_EXCEEDED", severity="WARNING", details={"bucket": key, "limit": limit})
                track_security_anomaly("rate_limit", key, threshold=3, window_seconds=300)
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


def _parse_valid_ip(raw: str | None) -> str | None:
    if not raw:
        return None
    candidate = raw.strip()
    if not candidate or len(candidate) > 64:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def get_client_ip(request: Request) -> str:
    peer = request.client.host if request.client and request.client.host else ""
    if peer in TRUSTED_PROXY_HOSTS:
        if settings.TRUST_CF_CONNECTING_IP:
            cf_ip = _parse_valid_ip(request.headers.get("CF-Connecting-IP"))
            if cf_ip:
                return cf_ip
        forwarded = request.headers.get("X-Forwarded-For")
        if forwarded:
            for hop in reversed(forwarded.split(",")):
                parsed = _parse_valid_ip(hop)
                if parsed and parsed not in TRUSTED_PROXY_HOSTS:
                    return parsed
            first_valid = _parse_valid_ip(forwarded.split(",")[0])
            if first_valid:
                return first_valid
        real_ip = _parse_valid_ip(request.headers.get("X-Real-IP"))
        if real_ip:
            return real_ip
    return _parse_valid_ip(peer) or "unknown"
