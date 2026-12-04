from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageOps

IMAGE_SIZES: dict[str, tuple[int, int]] = {
    "thumb": (320, 80),    # (max_width, webp_quality)
    "medium": (960, 85),
    "large": (1920, 88),
}


@dataclass
class ProcessedImage:
    thumb: bytes
    medium: bytes
    large: bytes
    width: int
    height: int
    mime_type: str = "image/webp"


def process_image_variants(raw_bytes: bytes) -> ProcessedImage:
    """Validate, orient, strip EXIF, and render 3 WebP size variants."""
    with Image.open(BytesIO(raw_bytes)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")

        orig_width, orig_height = img.size
        rendered: dict[str, bytes] = {}

        for name, (max_dim, quality) in IMAGE_SIZES.items():
            variant = img.copy()
            variant.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
            buf = BytesIO()
            variant.save(buf, format="WEBP", quality=quality, method=4)
            rendered[name] = buf.getvalue()

        return ProcessedImage(
            thumb=rendered["thumb"],
            medium=rendered["medium"],
            large=rendered["large"],
            width=orig_width,
            height=orig_height,
        )
