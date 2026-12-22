from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str

    # Signs participant tokens. Override in .env for anything other than local dev.
    secret_key: str = "dev-only-change-me"

    # Minutes a participant token stays valid. Rooms are short-lived sessions,
    # so a day is generous.
    token_ttl_minutes: int = 60 * 24

    # Which code runner executes Run and Submit: "paiza" or "piston".
    #
    # paiza is the default because it is the only one that works on a free
    # deployment: it needs no account and no card. piston is stronger -- our
    # own timeout, our own runtimes, nothing leaving the machine -- but it
    # needs a privileged container, so it is for a box of your own.
    # See app/services/runners/.
    execution_backend: str = "paiza"

    leetcode_api_base: str = "http://127.0.0.1:3001"
    piston_base: str = "http://127.0.0.1:2000"
    redis_url: str = "redis://127.0.0.1:6379/0"

    # Comma-separated list of allowed frontend origins, or "*" for any.
    #
    # The default is open, and that is a considered choice rather than a
    # shortcut. Tandem's API carries no credentials: there are no cookies, no
    # Authorization header, and the one secret in the system -- the participant
    # token -- travels in the websocket query string, which CORS does not
    # govern at all. An origin allowlist would therefore protect nothing; what
    # protects a room is that its six-character code is unguessable and that
    # the token is signed for that room alone. See app/core/security.py.
    #
    # Setting this to a concrete list still works, and is worth doing once
    # there is a single known frontend domain, purely to stop other sites
    # spending your Piston rate limit for you.
    cors_origins: str = "*"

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
        """The configured origins, or ["*"] for any.

        Returning ["*"] is only valid because allow_credentials is off in
        app/main.py. A browser rejects the pair outright -- a wildcard with
        credentials allowed is treated as no CORS header at all -- so the two
        settings have to be read together.
        """
        origins = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        if not origins or "*" in origins:
            return ["*"]
        return origins


settings = Settings()
