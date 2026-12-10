from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings

# Neon is serverless: it closes pooled connections that have been idle, and
# there is a proxy in front of it that will do the same. Without the two
# options below, the first request after a quiet spell gets handed a dead
# connection and fails with "connection is closed".
#
# pool_recycle retires a connection before the server would, which is what
# keeps a dead one from being handed out. It is set below Neon's idle timeout.
#
# pool_pre_ping would also catch a dead connection, but it is deliberately off:
# measured against this database it cost 1.5-3 seconds on *every* request,
# because the check is a full round trip to another region and asyncpg pays it
# before the real query. Recycling covers the same failure for the price of
# nothing, so the pre-ping is not worth three seconds a click.
engine = create_async_engine(
    settings.database_url,
    echo=settings.db_echo,
    pool_recycle=settings.db_pool_recycle_seconds,
    pool_size=settings.db_pool_size,
    max_overflow=settings.db_max_overflow,
    connect_args={
        "ssl": "require",
        # asyncpg caches prepared statements per connection; a pooler that
        # multiplexes connections can hand back one where the cache no longer
        # matches, so it is disabled.
        "statement_cache_size": 0,
    },
)

AsyncSessionLocal = async_sessionmaker(bind=engine, expire_on_commit=False)


async def get_db():
    """FastAPI dependency: one session per request, always closed.

    Yielding inside `async with` means the session is closed when the request
    finishes, whether it succeeded or raised.
    """
    async with AsyncSessionLocal() as session:
        yield session
