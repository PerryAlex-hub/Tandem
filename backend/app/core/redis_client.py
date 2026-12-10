"""The shared Redis connection.

Redis carries presence, the hot CRDT cache and the pub/sub fan-out between
workers, so a dropped connection is not a small thing: a failed presence write
leaves someone connected but invisible to the rest of the room.

The client is therefore configured to survive a blip rather than surface one.
Redis is local, so unlike a cross-region database these checks cost nothing
worth measuring.
"""

from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import ExponentialBackoff
from redis.exceptions import ConnectionError as RedisConnectionError
from redis.exceptions import TimeoutError as RedisTimeoutError

from app.core.config import settings

redis_client = Redis.from_url(
    settings.redis_url,
    # Re-check a pooled connection that has been idle, so a connection broken
    # while nobody was using it is replaced instead of handed out.
    health_check_interval=30,
    socket_keepalive=True,
    # Retry the command itself on a dropped connection. Without this, a Redis
    # restart made the next join raise ConnectionResetError half way through
    # registering presence: the socket stayed open and live, but the person was
    # missing from everyone's roster.
    retry=Retry(ExponentialBackoff(cap=0.5, base=0.05), retries=3),
    retry_on_error=[RedisConnectionError, RedisTimeoutError],
)
