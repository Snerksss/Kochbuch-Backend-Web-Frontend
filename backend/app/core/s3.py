import asyncio
import logging
from typing import Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.core.config import settings

logger = logging.getLogger(__name__)


class StorageBackend(Protocol):
    async def ensure_bucket(self) -> None: ...
    async def put_object(self, key: str, data: bytes, content_type: str) -> None: ...
    async def get_object(self, key: str) -> tuple[bytes, str]: ...
    async def delete_objects(self, keys: list[str]) -> None: ...


class S3Storage:
    def __init__(self) -> None:
        self._client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            region_name=settings.s3_region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )
        self.bucket = settings.s3_bucket

    def _ensure_bucket_sync(self) -> None:
        try:
            self._client.head_bucket(Bucket=self.bucket)
        except ClientError:
            self._client.create_bucket(Bucket=self.bucket)
            logger.info("Created S3 bucket '%s'", self.bucket)

    async def ensure_bucket(self) -> None:
        for attempt in range(5):
            try:
                await asyncio.to_thread(self._ensure_bucket_sync)
                return
            except Exception as exc:
                if attempt == 4:
                    logger.warning("Could not ensure S3 bucket after retries: %s", exc)
                    return
                await asyncio.sleep(1.5)

    def _put_sync(self, key: str, data: bytes, content_type: str) -> None:
        self._client.put_object(
            Bucket=self.bucket,
            Key=key,
            Body=data,
            ContentType=content_type,
        )

    async def put_object(self, key: str, data: bytes, content_type: str) -> None:
        await asyncio.to_thread(self._put_sync, key, data, content_type)

    def _get_sync(self, key: str) -> tuple[bytes, str]:
        response = self._client.get_object(Bucket=self.bucket, Key=key)
        data = response["Body"].read()
        content_type = response.get("ContentType", "image/webp")
        return data, content_type

    async def get_object(self, key: str) -> tuple[bytes, str]:
        return await asyncio.to_thread(self._get_sync, key)

    def _delete_sync(self, keys: list[str]) -> None:
        if not keys:
            return
        self._client.delete_objects(
            Bucket=self.bucket,
            Delete={"Objects": [{"Key": k} for k in keys]},
        )

    async def delete_objects(self, keys: list[str]) -> None:
        await asyncio.to_thread(self._delete_sync, keys)


storage: StorageBackend = S3Storage()


def get_storage() -> StorageBackend:
    return storage
