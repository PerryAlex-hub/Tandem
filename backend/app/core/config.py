from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str

    # Signs participant tokens. Override in .env for anything other than local dev.
    secret_key: str = "dev-only-change-me"

    # Minutes a participant token stays valid. Rooms are short-lived sessions,
    # so a day is generous.
    token_ttl_minutes: int = 60 * 24

    leetcode_api_base: str = "http://127.0.0.1:3001"
    piston_base: str = "http://127.0.0.1:2000"
    redis_url: str = "redis://127.0.0.1:6379/0"

    # Comma-separated list of allowed frontend origins.
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # SQLAlchemy statement logging. Handy while learning, noisy otherwise.
    db_echo: bool = False

    # Connection pooling. Neon drops idle connections, so these keep the pool
    # from handing out dead ones. See app/db/session.py.
    db_pool_recycle_seconds: int = 240
    db_pool_size: int = 5
    db_max_overflow: int = 10

    # How long a submission/run may occupy Piston, in milliseconds.
    execution_timeout_ms: int = 8000

    model_config = SettingsConfigDict(env_file=".env")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
