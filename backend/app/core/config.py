from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://rezepte:rezepte_secret_change_me@localhost:5432/rezepte"
    s3_endpoint_url: str = "http://localhost:9000"
    s3_access_key: str = "rustfsadmin"
    s3_secret_key: str = "rustfsadmin_change_me"
    s3_bucket: str = "recipes-images"
    s3_region: str = "us-east-1"

    secret_key: str = "super_secret_jwt_key_change_me_in_production_min_32_chars"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 30
    initial_registration_key: str = "admin"
    registration_token_expire_minutes: int = 15
    cookie_secure: bool = False

    cors_origins: str = "http://localhost:8080,http://localhost:5173"
    max_upload_size_bytes: int = 15 * 1024 * 1024  # 15 MB

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
