from collections import defaultdict, deque
import time
from typing import Callable

from fastapi import HTTPException, Request, status

_buckets: dict[tuple[str, str], deque[float]] = defaultdict(deque)


def reset_rate_limits() -> None:
    """Clear all in-memory rate limit buckets (useful in tests)."""
    _buckets.clear()


def _extract_client_ip(request: Request) -> str:
    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        first_ip = forwarded_for.split(",")[0].strip()
        if first_ip:
            return first_ip
    real_ip = request.headers.get("x-real-ip")
    if real_ip and real_ip.strip():
        return real_ip.strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def rate_limit(
    scope: str,
    max_requests: int,
    window_seconds: int = 60,
) -> Callable[[Request], None]:
    """FastAPI dependency enforcing an in-memory sliding-window rate limit per client IP."""

    def _dependency(request: Request) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        client_ip = _extract_client_ip(request)
        key = (scope, client_ip)
        bucket = _buckets[key]

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= max_requests:
            retry_after = max(1, int(window_seconds - (now - bucket[0])) + 1)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.",
                headers={"Retry-After": str(retry_after)},
            )

        bucket.append(now)

    return _dependency
