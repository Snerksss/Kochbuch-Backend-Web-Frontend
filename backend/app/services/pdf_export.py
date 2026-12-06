import math
import re
from datetime import datetime, timezone
from io import BytesIO
from typing import Any
from xml.sax.saxutils import escape

from PIL import Image as PILImage
from PIL import ImageDraw, ImageFilter, ImageOps
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import (
    BaseDocTemplate,
    Flowable,
    Frame,
    Image as RLImage,
    KeepTogether,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

from app.db.ingredients_seed import CATEGORY_ORDER
from app.models.recipe import Recipe

# ==================== EDITORIAL PALETTE ==================== #

COVER_BG = colors.HexColor("#FAF5EE")
SPINE_COLOR = colors.HexColor("#9A3412")
CARD_BG = colors.HexColor("#FAF6F0")
CARD_ALT = colors.HexColor("#F3ECE2")
ACCENT = colors.HexColor("#C2410C")
ACCENT_DARK = colors.HexColor("#9A3412")
ACCENT_SOFT = colors.HexColor("#FFF3E8")
GOLD = colors.HexColor("#D97706")
BORDER_WARM = colors.HexColor("#E6DDD3")
BORDER_FRAME = colors.HexColor("#D6C7B5")
INK_DARK = colors.HexColor("#1C1917")
INK_BODY = colors.HexColor("#3F3A36")
INK_MUTED = colors.HexColor("#78716C")

DIFFICULTY_LABELS = {
    "easy": "Leicht",
    "medium": "Mittel",
    "hard": "Schwer",
}

DIFFICULTY_LEVELS = {
    "easy": 1,
    "medium": 2,
    "hard": 3,
}


# ==================== FORMATTING & COLOR HELPERS ==================== #


def _fmt_amount(val: float) -> str:
    rounded = round(val, 2)
    if rounded == int(rounded):
        return str(int(rounded))
    return f"{rounded:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def _fmt_duration(minutes: int | None) -> str:
    if not minutes or minutes <= 0:
        return "–"
    if minutes < 60:
        return f"{minutes} Min."
    h, m = divmod(minutes, 60)
    return f"{h} Std. {m} Min." if m else f"{h} Std."


def _fmt_recipe_count(count: int) -> str:
    return "1 Rezept" if count == 1 else f"{count} Rezepte"


def _fmt_rating(avg: float) -> str:
    return f"{avg:.1f}".replace(".", ",")


def _compute_recipe_total_time(recipe: Recipe) -> int | None:
    if recipe.total_time_minutes is not None and recipe.total_time_minutes > 0:
        return recipe.total_time_minutes
    if getattr(recipe, "time_mode", "manual") == "auto":
        step_times = [s.duration_minutes for s in recipe.steps if s.duration_minutes]
        total = sum(step_times)
        return total if total > 0 else recipe.total_time_minutes
    parts = [
        t
        for t in (
            getattr(recipe, "prep_time_minutes", None),
            getattr(recipe, "cook_time_minutes", None),
        )
        if t is not None and t > 0
    ]
    return sum(parts) if parts else recipe.total_time_minutes


def _parse_hex_color(value: str | None, fallback: str = "#C2410C") -> tuple[int, int, int]:
    raw = (value or "").strip().lstrip("#")
    if len(raw) == 3 and all(c in "0123456789abcdefABCDEF" for c in raw):
        raw = "".join(c * 2 for c in raw)
    if len(raw) != 6 or not all(c in "0123456789abcdefABCDEF" for c in raw):
        raw = fallback.lstrip("#")
    return int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16)


def _pill_colors_from_hex(
    hex_color: str | None,
) -> tuple[colors.Color, colors.Color, colors.Color, colors.Color]:
    """Derive soft pill bg, border, high-contrast dark text, and dot color."""
    r, g, b = _parse_hex_color(hex_color)
    dot = colors.Color(r / 255.0, g / 255.0, b / 255.0)
    # Soft warm-white blend (13% tint)
    bg = colors.Color(
        (r * 0.13 + 255 * 0.87) / 255.0,
        (g * 0.13 + 252 * 0.87) / 255.0,
        (b * 0.13 + 247 * 0.87) / 255.0,
    )
    border = colors.Color(
        (r * 0.30 + 245 * 0.70) / 255.0,
        (g * 0.30 + 240 * 0.70) / 255.0,
        (b * 0.30 + 234 * 0.70) / 255.0,
    )
    # Relative luminance check to guarantee crisp dark text even on yellow/lime
    lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
    if lum > 0.52:
        text = colors.Color(
            (r * 0.38 + 28 * 0.62) / 255.0,
            (g * 0.38 + 25 * 0.62) / 255.0,
            (b * 0.38 + 23 * 0.62) / 255.0,
        )
    else:
        text = colors.Color(
            (r * 0.70 + 28 * 0.30) / 255.0,
            (g * 0.70 + 25 * 0.30) / 255.0,
            (b * 0.70 + 23 * 0.30) / 255.0,
        )
    return bg, border, text, dot


def _fit_font_size(
    text: str,
    font_name: str,
    max_size: float,
    min_size: float,
    max_width: float,
) -> float:
    """Shrink font size so the longest unbroken token fits within max_width."""
    tokens = [tok for tok in (text or "").split() if tok]
    if not tokens:
        return max_size
    longest = max(tokens, key=lambda t: pdfmetrics.stringWidth(t, font_name, max_size))
    size = max_size
    while size > min_size and pdfmetrics.stringWidth(longest, font_name, size) > max_width:
        size -= 0.5
    while size > 10.0 and pdfmetrics.stringWidth(longest, font_name, size) > max_width:
        size -= 0.5
    return size


def _truncate_text(text: str, font_name: str, font_size: float, max_width: float) -> str:
    if pdfmetrics.stringWidth(text, font_name, font_size) <= max_width:
        return text
    ellipsis = "…"
    trimmed = text
    while trimmed and pdfmetrics.stringWidth(trimmed + ellipsis, font_name, font_size) > max_width:
        trimmed = trimmed[:-1]
    return (trimmed.rstrip() + ellipsis) if trimmed else ellipsis


def _resolve_step_html(instruction: str, step_ingredients: list[Any]) -> str:
    by_key = {si.placeholder_key: si for si in step_ingredients}

    def repl(match: re.Match[str]) -> str:
        key = match.group(1)
        si = by_key.get(key)
        if not si:
            return escape(match.group(0))
        ri = si.recipe_ingredient
        resolved = (
            ri.amount * (si.allocation_value / 100.0)
            if si.allocation_mode == "percent"
            else si.allocation_value
        )
        label = f"{_fmt_amount(resolved)} {ri.unit} {ri.ingredient.name}"
        return f'<font color="#9a3412"><b>{escape(label)}</b></font>'

    parts = re.split(r"(\{\{[^}]+\}\})", instruction or "")
    out: list[str] = []
    for part in parts:
        m = re.match(r"^\{\{([^}]+)\}\}$", part)
        if m:
            out.append(repl(m))
        else:
            out.append(escape(part).replace("\n", "<br/>"))
    return "".join(out)


# ==================== IMAGE PROCESSING & CACHE ==================== #


def _get_image_aspect(raw: bytes) -> float | None:
    try:
        with PILImage.open(BytesIO(raw)) as pil:
            pil = ImageOps.exif_transpose(pil)
            w, h = pil.size
            if w > 0 and h > 0:
                return w / h
    except Exception:
        return None
    return None


def _render_framed_image_bytes(
    raw: bytes,
    target_w_pt: float,
    target_h_pt: float,
    radius_pt: float = 7.0,
    bg_hex: str = "#FFFFFF",
    border_hex: str = "#E6DDD3",
    border_pt: float = 0.75,
    mat_pt: float = 0.0,
    shadow: bool = False,
    dpi: int = 216,
) -> tuple[bytes, float, float] | None:
    """
    Smart-crop via ImageOps.fit, add optional white mat + soft shadow + rounded border,
    and render onto bg_hex so the resulting JPEG matches exact target_w_pt x target_h_pt.
    """
    try:
        scale = dpi / 72.0
        out_w = max(16, int(round(target_w_pt * scale)))
        out_h = max(16, int(round(target_h_pt * scale)))

        shadow_blur = int(round(4.0 * scale)) if shadow else 0
        shadow_off_x = int(round(1.5 * scale)) if shadow else 0
        shadow_off_y = int(round(2.5 * scale)) if shadow else 0
        pad_left = max(0, shadow_blur - shadow_off_x) if shadow else 0
        pad_top = max(0, shadow_blur - shadow_off_y) if shadow else 0
        pad_right = shadow_blur + shadow_off_x if shadow else 0
        pad_bottom = shadow_blur + shadow_off_y if shadow else 0

        card_w = max(12, out_w - pad_left - pad_right)
        card_h = max(12, out_h - pad_top - pad_bottom)

        mat_px = max(0, int(round(mat_pt * scale)))
        inner_w = max(8, card_w - 2 * mat_px)
        inner_h = max(8, card_h - 2 * mat_px)

        with PILImage.open(BytesIO(raw)) as pil:
            pil = ImageOps.exif_transpose(pil)
            if pil.mode == "RGBA":
                bg_img = PILImage.new("RGB", pil.size, (255, 255, 255))
                bg_img.paste(pil, mask=pil.split()[3])
                pil = bg_img
            elif pil.mode != "RGB":
                pil = pil.convert("RGB")

            cropped = ImageOps.fit(
                pil,
                (inner_w, inner_h),
                method=PILImage.Resampling.LANCZOS,
                centering=(0.5, 0.5),
            )

        bg_rgb = _parse_hex_color(bg_hex, "#FFFFFF")
        border_rgb = _parse_hex_color(border_hex, "#E6DDD3")

        canvas_img = PILImage.new("RGBA", (out_w, out_h), (*bg_rgb, 255))

        outer_radius_px = max(0, int(round(radius_pt * scale)))
        inner_radius_px = max(0, outer_radius_px - mat_px)

        # 2x supersampled rounded mask helper
        def _rounded_mask(w: int, h: int, r: int) -> PILImage.Image:
            ss = 2
            m = PILImage.new("L", (w * ss, h * ss), 0)
            draw = ImageDraw.Draw(m)
            draw.rounded_rectangle(
                (0, 0, w * ss - 1, h * ss - 1),
                radius=max(0, r * ss),
                fill=255,
            )
            return m.resize((w, h), PILImage.Resampling.LANCZOS)

        card_mask = _rounded_mask(card_w, card_h, outer_radius_px)

        if shadow:
            shadow_layer = PILImage.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
            shadow_fill = PILImage.new("RGBA", (card_w, card_h), (28, 25, 23, 42))
            shadow_layer.paste(shadow_fill, (pad_left + shadow_off_x, pad_top + shadow_off_y), card_mask)
            shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=shadow_blur * 0.65))
            canvas_img = PILImage.alpha_composite(canvas_img, shadow_layer)

        card_img = PILImage.new("RGBA", (card_w, card_h), (255, 255, 255, 255))
        if mat_px > 0:
            inner_mask = _rounded_mask(inner_w, inner_h, inner_radius_px)
            card_img.paste(cropped.convert("RGBA"), (mat_px, mat_px), inner_mask)
        else:
            card_img.paste(cropped.convert("RGBA"), (0, 0))

        # Subtle border drawn on card edge before masking
        if border_pt > 0:
            border_px = max(1, int(round(border_pt * scale)))
            b_draw = ImageDraw.Draw(card_img)
            b_draw.rounded_rectangle(
                (0, 0, card_w - 1, card_h - 1),
                radius=outer_radius_px,
                outline=(*border_rgb, 255),
                width=border_px,
            )

        canvas_img.paste(card_img, (pad_left, pad_top), card_mask)

        final_rgb = canvas_img.convert("RGB")
        buf = BytesIO()
        final_rgb.save(buf, format="JPEG", quality=91, optimize=True)
        return buf.getvalue(), target_w_pt, target_h_pt
    except Exception:
        return None


# ==================== CUSTOM VECTOR FLOWABLES ==================== #


class _RecipeAnchorFlowable(Flowable):
    """Zero-height flowable recording recipe page coordinates & outline bookmark."""

    def __init__(self, doc: "CookbookDocTemplate", anchor_name: str, recipe_idx: int, recipe_title: str):
        super().__init__()
        self._doc = doc
        self.anchor_name = anchor_name
        self.recipe_idx = recipe_idx
        self.recipe_title = recipe_title
        self.width = 0
        self.height = 0

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return 0, 0

    def draw(self) -> None:
        self._doc.current_recipe_title = self.recipe_title
        self._doc.current_recipe_idx = self.recipe_idx
        self._doc.is_recipe_first_page = True
        self._doc.recipe_start_pages[self.recipe_idx] = self._doc.page
        self.canv.bookmarkPage(self.anchor_name)
        if self._doc.is_final_pass:
            self.canv.addOutlineEntry(self.recipe_title, self.anchor_name, level=0)


class _CoverOrnamentFlowable(Flowable):
    """Centered horizontal hairline with a delicate terracotta diamond centerpiece."""

    def __init__(self, width: float, height: float = 14, arm_ratio: float = 1.0):
        super().__init__()
        self.width = width
        self.height = height
        self.arm_ratio = arm_ratio

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        c = self.canv
        c.saveState()
        mid_y = self.height / 2.0
        mid_x = self.width / 2.0
        half_span = (self.width * self.arm_ratio) / 2.0
        gap = 10.0

        c.setStrokeColor(BORDER_FRAME)
        c.setLineWidth(0.75)
        c.line(mid_x - half_span, mid_y, mid_x - gap, mid_y)
        c.line(mid_x + gap, mid_y, mid_x + half_span, mid_y)

        # Center diamond
        r = 3.6
        p = c.beginPath()
        p.moveTo(mid_x, mid_y + r)
        p.lineTo(mid_x + r, mid_y)
        p.lineTo(mid_x, mid_y - r)
        p.lineTo(mid_x - r, mid_y)
        p.close()
        c.setFillColor(ACCENT)
        c.drawPath(p, stroke=0, fill=1)

        # Flanking tiny dots
        c.setFillColor(BORDER_FRAME)
        c.circle(mid_x - gap + 3, mid_y, 1.3, stroke=0, fill=1)
        c.circle(mid_x + gap - 3, mid_y, 1.3, stroke=0, fill=1)
        c.restoreState()


class _CoverEmblemFlowable(Flowable):
    """Minimalist geometric culinary emblem shown on cover pages without photos."""

    def __init__(self, width: float, height: float = 5.4 * cm):
        super().__init__()
        self.width = width
        self.height = height

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        c = self.canv
        c.saveState()
        cx = self.width / 2.0
        cy = self.height / 2.0

        # Concentric warm plate rings
        c.setFillColor(CARD_BG)
        c.setStrokeColor(BORDER_FRAME)
        c.setLineWidth(1.2)
        c.circle(cx, cy, 2.2 * cm, stroke=1, fill=1)

        c.setStrokeColor(BORDER_WARM)
        c.setLineWidth(0.8)
        c.circle(cx, cy, 1.75 * cm, stroke=1, fill=0)

        c.setStrokeColor(ACCENT)
        c.setLineWidth(1.1)
        c.circle(cx, cy, 1.55 * cm, stroke=1, fill=0)

        # Stylized crossed botanical/culinary motif in center
        for angle in (-32, 32):
            c.saveState()
            c.translate(cx, cy)
            c.rotate(angle)
            c.setStrokeColor(ACCENT_DARK)
            c.setLineWidth(1.8)
            c.line(0, -0.75 * cm, 0, 0.45 * cm)
            c.setFillColor(ACCENT)
            c.ellipse(-0.20 * cm, 0.35 * cm, 0.20 * cm, 0.85 * cm, stroke=0, fill=1)
            c.restoreState()

        c.restoreState()


class _LabelPillsFlowable(Flowable):
    """Wrapping rounded label pills with colored dot indicators."""

    def __init__(self, labels: list[tuple[str, str]], max_width: float):
        super().__init__()
        self.labels = labels
        self.max_width = max_width
        self.font_name = "Helvetica-Bold"
        self.font_size = 7.5
        self.pill_h = 15.0
        self.pad_x = 7.5
        self.gap_x = 5.0
        self.gap_y = 4.5
        self.dot_r = 2.2
        self._rows: list[list[tuple[str, str, float]]] = []
        self._layout()

    def _layout(self) -> None:
        rows: list[list[tuple[str, str, float]]] = []
        cur_row: list[tuple[str, str, float]] = []
        cur_w = 0.0
        for name, hex_c in self.labels:
            txt_w = pdfmetrics.stringWidth(name, self.font_name, self.font_size)
            pill_w = self.pad_x * 2 + self.dot_r * 2 + 4.5 + txt_w
            pill_w = min(pill_w, self.max_width)
            if cur_row and cur_w + self.gap_x + pill_w > self.max_width:
                rows.append(cur_row)
                cur_row = [(name, hex_c, pill_w)]
                cur_w = pill_w
            else:
                cur_w = (cur_w + self.gap_x + pill_w) if cur_row else pill_w
                cur_row.append((name, hex_c, pill_w))
        if cur_row:
            rows.append(cur_row)
        self._rows = rows
        n_rows = max(1, len(rows))
        self.width = self.max_width
        self.height = n_rows * self.pill_h + max(0, n_rows - 1) * self.gap_y

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        if not self._rows:
            return
        c = self.canv
        c.saveState()
        y_top = self.height
        for row in self._rows:
            x = 0.0
            y = y_top - self.pill_h
            for name, hex_c, pill_w in row:
                bg, border, text_c, dot_c = _pill_colors_from_hex(hex_c)
                c.setFillColor(bg)
                c.setStrokeColor(border)
                c.setLineWidth(0.6)
                c.roundRect(x, y, pill_w, self.pill_h, self.pill_h / 2.0, stroke=1, fill=1)

                dot_cx = x + self.pad_x + self.dot_r
                dot_cy = y + self.pill_h / 2.0
                c.setFillColor(dot_c)
                c.circle(dot_cx, dot_cy, self.dot_r, stroke=0, fill=1)

                c.setFillColor(text_c)
                c.setFont(self.font_name, self.font_size)
                c.drawString(dot_cx + self.dot_r + 4.5, y + 4.8, name)
                x += pill_w + self.gap_x
            y_top -= self.pill_h + self.gap_y
        c.restoreState()


def _draw_star(canvas, cx: float, cy: float, outer_r: float, fill_mode: str) -> None:
    """Draw a 5-point vector star: fill_mode in ('full', 'half', 'empty')."""
    inner_r = outer_r * 0.42
    pts: list[tuple[float, float]] = []
    for i in range(10):
        angle = math.radians(90 + i * 36)
        r = outer_r if i % 2 == 0 else inner_r
        pts.append((cx + r * math.cos(angle), cy + r * math.sin(angle)))

    def _star_path():
        p = canvas.beginPath()
        p.moveTo(*pts[0])
        for x, y in pts[1:]:
            p.lineTo(x, y)
        p.close()
        return p

    canvas.saveState()
    # Base empty star
    canvas.setFillColor(BORDER_WARM)
    canvas.setStrokeColor(BORDER_FRAME)
    canvas.setLineWidth(0.45)
    canvas.drawPath(_star_path(), stroke=1, fill=1)

    if fill_mode == "full":
        canvas.setFillColor(GOLD)
        canvas.setStrokeColor(GOLD)
        canvas.drawPath(_star_path(), stroke=0, fill=1)
    elif fill_mode == "half":
        clip_p = canvas.beginPath()
        clip_p.rect(cx - outer_r - 1, cy - outer_r - 1, outer_r + 1, outer_r * 2 + 2)
        canvas.clipPath(clip_p, stroke=0, fill=0)
        canvas.setFillColor(GOLD)
        canvas.drawPath(_star_path(), stroke=0, fill=1)
    canvas.restoreState()


class _MetaStripFlowable(Flowable):
    """Warm-linen rounded card showing Menge, Zeit, Schwierigkeit, and optional Bewertung."""

    def __init__(
        self,
        yield_text: str,
        time_text: str,
        difficulty: str,
        rating_avg: float | None,
        rating_count: int,
        width: float,
        columns: int = 2,
        bg_color: colors.Color = CARD_BG,
    ):
        super().__init__()
        self.yield_text = yield_text
        self.time_text = time_text
        self.difficulty = difficulty
        self.rating_avg = rating_avg
        self.rating_count = rating_count
        self.width = width
        self.bg_color = bg_color

        self.items: list[tuple[str, str, str]] = [
            ("yield", "MENGE", yield_text),
            ("time", "ZUBEREITUNGSZEIT", time_text),
            ("diff", "SCHWIERIGKEIT", DIFFICULTY_LABELS.get(difficulty, difficulty)),
        ]
        if rating_avg is not None and rating_count > 0:
            self.items.append(("rating", "BEWERTUNG", f"{_fmt_rating(rating_avg)} ({rating_count})"))

        self.columns = max(1, min(columns, len(self.items)))
        self.rows = math.ceil(len(self.items) / self.columns)
        self.row_h = 33.0
        self.pad_y = 8.0
        self.pad_x = 11.0
        self.height = self.rows * self.row_h + self.pad_y * 2

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def _draw_icon(self, c, kind: str, x: float, y_mid: float) -> None:
        c.saveState()
        c.setStrokeColor(ACCENT)
        c.setFillColor(ACCENT)
        c.setLineWidth(1.05)

        if kind == "yield":
            # Minimalist cloche / plate icon
            c.arc(x, y_mid - 4.5, x + 10.5, y_mid + 5.5, 0, 180)
            c.line(x - 0.5, y_mid + 0.5, x + 11.0, y_mid + 0.5)
            c.circle(x + 5.25, y_mid + 6.4, 1.0, stroke=0, fill=1)
        elif kind == "time":
            # Clock icon
            cx, cy = x + 5.25, y_mid + 1.0
            c.circle(cx, cy, 4.8, stroke=1, fill=0)
            c.line(cx, cy, cx, cy + 2.8)
            c.line(cx, cy, cx + 2.2, cy - 0.8)
        elif kind == "diff":
            # 3 rising level bars
            for idx in range(3):
                bh = 3.5 + idx * 2.5
                bx = x + idx * 3.8
                by = y_mid - 3.8
                level = DIFFICULTY_LEVELS.get(self.difficulty, 2)
                if idx < level:
                    c.setFillColor(ACCENT)
                    c.roundRect(bx, by, 2.4, bh, 0.8, stroke=0, fill=1)
                else:
                    c.setFillColor(BORDER_FRAME)
                    c.roundRect(bx, by, 2.4, bh, 0.8, stroke=0, fill=1)
        elif kind == "rating":
            # Single accent star badge
            _draw_star(c, x + 5.25, y_mid + 1.0, 4.8, "full")
        c.restoreState()

    def draw(self) -> None:
        c = self.canv
        c.saveState()
        c.setFillColor(self.bg_color)
        c.setStrokeColor(BORDER_WARM)
        c.setLineWidth(0.75)
        c.roundRect(0, 0, self.width, self.height, 7, stroke=1, fill=1)

        inner_w = self.width - self.pad_x * 2
        col_w = inner_w / self.columns

        # Subtle dividers between rows and columns
        c.setStrokeColor(BORDER_WARM)
        c.setLineWidth(0.5)
        for r_idx in range(1, self.rows):
            div_y = self.height - self.pad_y - r_idx * self.row_h
            c.line(self.pad_x, div_y, self.width - self.pad_x, div_y)
        for c_idx in range(1, self.columns):
            div_x = self.pad_x + c_idx * col_w
            c.line(div_x, self.pad_y + 4, div_x, self.height - self.pad_y - 4)

        for idx, (kind, label, value) in enumerate(self.items):
            r_idx = idx // self.columns
            c_idx = idx % self.columns
            cell_x = self.pad_x + c_idx * col_w + (6 if c_idx > 0 else 0)
            cell_top = self.height - self.pad_y - r_idx * self.row_h

            self._draw_icon(c, kind, cell_x, cell_top - 16.5)

            txt_x = cell_x + 16.0
            c.setFillColor(INK_MUTED)
            c.setFont("Helvetica-Bold", 6.5)
            c.drawString(txt_x, cell_top - 11.5, label)

            if kind == "rating" and self.rating_avg is not None:
                # 5 crisp vector stars + score
                star_y = cell_top - 23.0
                for s_i in range(5):
                    sx = txt_x + 4.0 + s_i * 8.6
                    diff = self.rating_avg - s_i
                    if diff >= 0.75:
                        mode = "full"
                    elif diff >= 0.25:
                        mode = "half"
                    else:
                        mode = "empty"
                    _draw_star(c, sx, star_y, 3.8, mode)

                score_x = txt_x + 5 * 8.6 + 3.0
                c.setFillColor(INK_DARK)
                c.setFont("Helvetica-Bold", 8.5)
                c.drawString(score_x, cell_top - 25.5, value)
            else:
                avail_txt_w = col_w - 22.0
                shown = _truncate_text(value, "Helvetica-Bold", 9.5, max(30.0, avail_txt_w))
                c.setFillColor(INK_DARK)
                c.setFont("Helvetica-Bold", 9.5)
                c.drawString(txt_x, cell_top - 25.0, shown)

        c.restoreState()


class _SectionHeaderFlowable(Flowable):
    """Editorial serif section heading with terracotta accent bar and hairline."""

    def __init__(self, title: str, subtitle: str | None, width: float):
        super().__init__()
        self.title = title
        self.subtitle = subtitle
        self.width = width
        self.height = 26.0
        self.keepWithNext = True

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        c = self.canv
        c.saveState()
        c.setFillColor(INK_DARK)
        c.setFont("Times-Bold", 15)
        c.drawString(0, 9.5, self.title)

        if self.subtitle:
            c.setFillColor(INK_MUTED)
            c.setFont("Helvetica", 8.5)
            c.drawRightString(self.width, 10.5, self.subtitle)

        # Full subtle baseline
        c.setStrokeColor(BORDER_WARM)
        c.setLineWidth(0.75)
        c.line(0, 2.5, self.width, 2.5)

        # Short bold terracotta accent bar on left
        c.setStrokeColor(ACCENT)
        c.setLineWidth(2.0)
        c.line(0, 2.5, 1.55 * cm, 2.5)
        c.restoreState()


class _StepBadgeFlowable(Flowable):
    """Circular terracotta badge displaying the step number."""

    def __init__(self, step_number: int, diameter: float = 0.74 * cm):
        super().__init__()
        self.step_number = step_number
        self.diameter = diameter
        self.width = diameter
        self.height = diameter

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        c = self.canv
        c.saveState()
        r = self.diameter / 2.0
        c.setFillColor(ACCENT)
        c.circle(r, r, r, stroke=0, fill=1)

        c.setFillColor(colors.white)
        label = str(self.step_number)
        font_size = 10.5 if len(label) <= 2 else 8.5
        c.setFont("Helvetica-Bold", font_size)
        c.drawCentredString(r, r - font_size * 0.34, label)
        c.restoreState()


class _TocEntryFlowable(Flowable):
    """Clickable Table-of-Contents row with cover thumbnail, dot leaders, and page number."""

    def __init__(
        self,
        index: int,
        title: str,
        meta: str,
        page_num: int | None,
        anchor_name: str,
        thumb_bytes: bytes | None,
        thumb_size_pt: float,
        width: float,
    ):
        super().__init__()
        self.index = index
        self.title = title
        self.meta = meta
        self.page_num = page_num
        self.anchor_name = anchor_name
        self.thumb_bytes = thumb_bytes
        self.thumb_size_pt = thumb_size_pt
        self.width = width
        self.height = 1.55 * cm

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        c = self.canv
        c.saveState()

        thumb_s = self.thumb_size_pt
        thumb_y = (self.height - thumb_s) / 2.0 + 1.5

        if self.thumb_bytes:
            # Draw crisp rounded thumbnail via temporary RLImage
            img = RLImage(BytesIO(self.thumb_bytes), width=thumb_s, height=thumb_s)
            img.drawOn(c, 0, thumb_y)
        else:
            # Warm linen tile with serif recipe number
            c.setFillColor(CARD_BG)
            c.setStrokeColor(BORDER_WARM)
            c.setLineWidth(0.75)
            c.roundRect(0, thumb_y, thumb_s, thumb_s, 5, stroke=1, fill=1)
            c.setFillColor(ACCENT)
            c.setFont("Times-Bold", 12)
            c.drawCentredString(thumb_s / 2.0, thumb_y + thumb_s * 0.36, f"{self.index:02d}")

        text_x = thumb_s + 0.45 * cm
        page_str = str(self.page_num) if self.page_num is not None else "–"
        page_w = pdfmetrics.stringWidth(page_str, "Helvetica-Bold", 11)
        leader_end_x = self.width - page_w - 8.0

        # Title
        title_font = "Times-Bold"
        title_size = 11.5
        max_title_w = max(40.0, leader_end_x - text_x - 14.0)
        shown_title = _truncate_text(self.title, title_font, title_size, max_title_w)
        title_w = pdfmetrics.stringWidth(shown_title, title_font, title_size)

        title_y = self.height * 0.56
        c.setFillColor(INK_DARK)
        c.setFont(title_font, title_size)
        c.drawString(text_x, title_y, shown_title)

        # Dotted leader line
        leader_start_x = text_x + title_w + 8.0
        if leader_end_x - leader_start_x > 12.0:
            c.setStrokeColor(BORDER_FRAME)
            c.setLineWidth(0.75)
            c.setDash(1, 3)
            c.line(leader_start_x, title_y + 2.0, leader_end_x, title_y + 2.0)
            c.setDash()

        # Right-aligned page number
        c.setFillColor(ACCENT)
        c.setFont("Helvetica-Bold", 11)
        c.drawRightString(self.width, title_y, page_str)

        # Metadata subtitle
        meta_max_w = max(40.0, self.width - text_x - 20.0)
        shown_meta = _truncate_text(self.meta, "Helvetica", 8.2, meta_max_w)
        c.setFillColor(INK_MUTED)
        c.setFont("Helvetica", 8.2)
        c.drawString(text_x, self.height * 0.23, shown_meta)

        # Bottom subtle separator
        c.setStrokeColor(BORDER_WARM)
        c.setLineWidth(0.5)
        c.line(0, 0, self.width, 0)

        if self.page_num is not None:
            c.linkRect("", self.anchor_name, (0, 0, self.width, self.height), relative=1, thickness=0)

        c.restoreState()


class _EndFlourishFlowable(Flowable):
    """Subtle editorial end-of-recipe divider."""

    def __init__(self, width: float):
        super().__init__()
        self.width = width
        self.height = 18.0

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        c = self.canv
        c.saveState()
        mid_x = self.width / 2.0
        mid_y = self.height / 2.0
        arm = 2.4 * cm
        gap = 8.0

        c.setStrokeColor(BORDER_WARM)
        c.setLineWidth(0.75)
        c.line(mid_x - arm, mid_y, mid_x - gap, mid_y)
        c.line(mid_x + gap, mid_y, mid_x + arm, mid_y)

        r = 2.6
        p = c.beginPath()
        p.moveTo(mid_x, mid_y + r)
        p.lineTo(mid_x + r, mid_y)
        p.lineTo(mid_x, mid_y - r)
        p.lineTo(mid_x - r, mid_y)
        p.close()
        c.setFillColor(BORDER_FRAME)
        c.drawPath(p, stroke=0, fill=1)
        c.restoreState()


# ==================== DOCUMENT TEMPLATE & CHROME ==================== #


class CookbookDocTemplate(BaseDocTemplate):
    def __init__(
        self,
        buf: BytesIO,
        household_name: str,
        total_recipes: int,
        total_pages_final: int | None = None,
        is_final_pass: bool = False,
        **kwargs: Any,
    ):
        super().__init__(buf, pagesize=A4, **kwargs)
        self.household_name = household_name
        self.total_recipes = total_recipes
        self.total_pages_final = total_pages_final
        self.is_final_pass = is_final_pass
        self.recipe_start_pages: dict[int, int] = {}
        self.current_recipe_title: str = ""
        self.current_recipe_idx: int = 0
        self.is_recipe_first_page: bool = False


def _draw_cover_bg(canvas, doc: CookbookDocTemplate) -> None:
    canvas.saveState()
    page_w, page_h = A4

    # Full-bleed warm parchment background
    canvas.setFillColor(COVER_BG)
    canvas.rect(0, 0, page_w, page_h, stroke=0, fill=1)

    # Hardcover spine accent band on left edge
    spine_w = 0.42 * cm
    canvas.setFillColor(SPINE_COLOR)
    canvas.rect(0, 0, spine_w, page_h, stroke=0, fill=1)

    # Subtle spine crease highlight
    canvas.setStrokeColor(BORDER_FRAME)
    canvas.setLineWidth(0.6)
    canvas.line(spine_w + 0.14 * cm, 0, spine_w + 0.14 * cm, page_h)

    # Double editorial border frame
    inset_x_left = 1.25 * cm
    inset_x_right = page_w - 1.1 * cm
    inset_y_bot = 1.1 * cm
    inset_y_top = page_h - 1.1 * cm
    frame_w = inset_x_right - inset_x_left
    frame_h = inset_y_top - inset_y_bot

    canvas.setStrokeColor(BORDER_FRAME)
    canvas.setLineWidth(0.9)
    canvas.rect(inset_x_left, inset_y_bot, frame_w, frame_h, stroke=1, fill=0)

    inner_pad = 0.16 * cm
    canvas.setStrokeColor(BORDER_WARM)
    canvas.setLineWidth(0.5)
    canvas.rect(
        inset_x_left + inner_pad,
        inset_y_bot + inner_pad,
        frame_w - 2 * inner_pad,
        frame_h - 2 * inner_pad,
        stroke=1,
        fill=0,
    )

    # Corner terracotta L-accents
    corner_len = 0.45 * cm
    canvas.setStrokeColor(ACCENT)
    canvas.setLineWidth(1.5)
    # Top-left
    canvas.line(inset_x_left, inset_y_top - corner_len, inset_x_left, inset_y_top)
    canvas.line(inset_x_left, inset_y_top, inset_x_left + corner_len, inset_y_top)
    # Top-right
    canvas.line(inset_x_right - corner_len, inset_y_top, inset_x_right, inset_y_top)
    canvas.line(inset_x_right, inset_y_top, inset_x_right, inset_y_top - corner_len)
    # Bottom-left
    canvas.line(inset_x_left, inset_y_bot + corner_len, inset_x_left, inset_y_bot)
    canvas.line(inset_x_left, inset_y_bot, inset_x_left + corner_len, inset_y_bot)
    # Bottom-right
    canvas.line(inset_x_right - corner_len, inset_y_bot, inset_x_right, inset_y_bot)
    canvas.line(inset_x_right, inset_y_bot, inset_x_right, inset_y_bot + corner_len)

    canvas.restoreState()


def _draw_footer_bar(canvas, doc: CookbookDocTemplate, center_label: str | None = None) -> None:
    page_w, _ = A4
    margin_x = 1.8 * cm
    line_y = 1.5 * cm
    text_y = 1.08 * cm

    canvas.setStrokeColor(BORDER_WARM)
    canvas.setLineWidth(0.6)
    canvas.line(margin_x, line_y, page_w - margin_x, line_y)

    canvas.setFillColor(INK_MUTED)
    canvas.setFont("Helvetica", 8)
    footer_left = _truncate_text(doc.household_name or "Kochbuch", "Helvetica", 8, 7.5 * cm)
    canvas.drawString(margin_x, text_y, footer_left)

    if center_label:
        canvas.setFont("Times-Italic", 8.5)
        canvas.drawCentredString(page_w / 2.0, text_y, center_label)

    total_str = str(doc.total_pages_final) if doc.total_pages_final else str(doc.page)
    canvas.setFont("Helvetica", 8)
    canvas.drawRightString(page_w - margin_x, text_y, f"Seite {doc.page} von {total_str}")


def _draw_toc_chrome(canvas, doc: CookbookDocTemplate) -> None:
    canvas.saveState()
    page_w, page_h = A4
    margin_x = 1.8 * cm
    canvas.setStrokeColor(ACCENT)
    canvas.setLineWidth(1.6)
    canvas.line(margin_x, page_h - 1.3 * cm, page_w - margin_x, page_h - 1.3 * cm)
    _draw_footer_bar(canvas, doc, center_label="Inhaltsverzeichnis")
    canvas.restoreState()


def _draw_recipe_chrome(canvas, doc: CookbookDocTemplate) -> None:
    canvas.saveState()
    page_w, page_h = A4
    margin_x = 1.8 * cm
    header_text_y = page_h - 1.25 * cm
    header_line_y = page_h - 1.48 * cm

    # Running header left: household name
    canvas.setFillColor(INK_MUTED)
    canvas.setFont("Helvetica", 7.8)
    left_hdr = _truncate_text(doc.household_name or "Kochbuch", "Helvetica", 7.8, 7.0 * cm)
    canvas.drawString(margin_x, header_text_y, left_hdr)

    # Running header right: recipe counter on opening page, italic title on continuation pages
    if doc.is_recipe_first_page:
        canvas.setFillColor(ACCENT)
        canvas.setFont("Helvetica-Bold", 7.8)
        canvas.drawRightString(
            page_w - margin_x,
            header_text_y,
            f"Rezept {doc.current_recipe_idx + 1} von {doc.total_recipes}",
        )
    else:
        canvas.setFillColor(INK_MUTED)
        canvas.setFont("Times-Italic", 8.8)
        right_hdr = _truncate_text(doc.current_recipe_title, "Times-Italic", 8.8, 8.5 * cm)
        canvas.drawRightString(page_w - margin_x, header_text_y, right_hdr)

    # Subtle header divider + short left accent
    canvas.setStrokeColor(BORDER_WARM)
    canvas.setLineWidth(0.6)
    canvas.line(margin_x, header_line_y, page_w - margin_x, header_line_y)

    canvas.setStrokeColor(ACCENT)
    canvas.setLineWidth(1.5)
    canvas.line(margin_x, header_line_y, margin_x + 1.2 * cm, header_line_y)

    _draw_footer_bar(canvas, doc)
    doc.is_recipe_first_page = False
    canvas.restoreState()


# ==================== IMAGE SPEC HELPERS ==================== #


def _cached_framed_rl_image(
    cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None],
    img_id: str,
    raw: bytes,
    target_w_pt: float,
    target_h_pt: float,
    radius_pt: float = 7.0,
    bg_hex: str = "#FFFFFF",
    border_hex: str = "#E6DDD3",
    border_pt: float = 0.75,
    mat_pt: float = 0.0,
    shadow: bool = False,
    dpi: int = 216,
) -> RLImage | None:
    key = (
        img_id,
        round(target_w_pt, 1),
        round(target_h_pt, 1),
        round(radius_pt, 1),
        bg_hex,
        border_hex,
        round(border_pt, 2),
        round(mat_pt, 1),
        shadow,
        dpi,
    )
    if key not in cache:
        cache[key] = _render_framed_image_bytes(
            raw=raw,
            target_w_pt=target_w_pt,
            target_h_pt=target_h_pt,
            radius_pt=radius_pt,
            bg_hex=bg_hex,
            border_hex=border_hex,
            border_pt=border_pt,
            mat_pt=mat_pt,
            shadow=shadow,
            dpi=dpi,
        )
    rendered = cache[key]
    if not rendered:
        return None
    jpeg_bytes, w_pt, h_pt = rendered
    return RLImage(BytesIO(jpeg_bytes), width=w_pt, height=h_pt)


def _cached_framed_bytes(
    cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None],
    img_id: str,
    raw: bytes,
    target_w_pt: float,
    target_h_pt: float,
    radius_pt: float = 5.0,
    bg_hex: str = "#FFFFFF",
    border_hex: str = "#E6DDD3",
    border_pt: float = 0.6,
    dpi: int = 216,
) -> bytes | None:
    key = (
        "raw",
        img_id,
        round(target_w_pt, 1),
        round(target_h_pt, 1),
        round(radius_pt, 1),
        bg_hex,
        border_hex,
        round(border_pt, 2),
        dpi,
    )
    if key not in cache:
        cache[key] = _render_framed_image_bytes(
            raw=raw,
            target_w_pt=target_w_pt,
            target_h_pt=target_h_pt,
            radius_pt=radius_pt,
            bg_hex=bg_hex,
            border_hex=border_hex,
            border_pt=border_pt,
            mat_pt=0.0,
            shadow=False,
            dpi=dpi,
        )
    rendered = cache[key]
    return rendered[0] if rendered else None


# ==================== COVER & TOC BUILDERS ==================== #


def _collect_cover_showcase_images(
    recipes: list[Recipe],
    image_bytes_by_id: dict[str, bytes],
) -> list[tuple[str, str]]:
    """Return up to 4 unique (image_id, recipe_title) pairs for the cover showcase."""
    chosen: list[tuple[str, str]] = []
    seen: set[str] = set()

    for r in recipes:
        if r.cover_image_id and r.cover_image_id in image_bytes_by_id and r.cover_image_id not in seen:
            chosen.append((r.cover_image_id, r.title))
            seen.add(r.cover_image_id)
            if len(chosen) >= 4:
                return chosen

    for r in recipes:
        for st in sorted(r.steps, key=lambda s: s.step_number):
            for st_img in sorted(st.images, key=lambda x: x.sort_order):
                if st_img.image_id in image_bytes_by_id and st_img.image_id not in seen:
                    chosen.append((st_img.image_id, r.title))
                    seen.add(st_img.image_id)
                    if len(chosen) >= 4:
                        return chosen
    return chosen


def _build_cover_story(
    household_name: str,
    recipes: list[Recipe],
    image_bytes_by_id: dict[str, bytes],
    img_cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None],
    cover_width: float,
    styles: dict[str, ParagraphStyle],
) -> list[Flowable]:
    story: list[Flowable] = []
    title_text = (household_name or "Mein Kochbuch").strip() or "Mein Kochbuch"

    story.append(Spacer(1, 0.85 * cm))
    story.append(Paragraph("PERSÖNLICHES KOCHBUCH", styles["cover_eyebrow"]))
    story.append(Spacer(1, 0.25 * cm))

    title_size = _fit_font_size(title_text, "Times-Bold", 34.0, 17.0, cover_width)
    cover_title_style = ParagraphStyle(
        "CoverTitleFitted",
        parent=styles["cover_title"],
        fontSize=title_size,
        leading=title_size * 1.18,
    )
    story.append(Paragraph(escape(title_text), cover_title_style))
    story.append(Spacer(1, 0.15 * cm))
    story.append(Paragraph("Gesammelte Lieblingsrezepte", styles["cover_sub"]))
    story.append(Spacer(1, 0.35 * cm))
    story.append(_CoverOrnamentFlowable(cover_width))
    story.append(Spacer(1, 0.75 * cm))

    showcase = _collect_cover_showcase_images(recipes, image_bytes_by_id)
    rendered_imgs: list[tuple[RLImage, str]] = []

    if len(showcase) == 1:
        img_id, r_title = showcase[0]
        rl_img = _cached_framed_rl_image(
            img_cache,
            img_id,
            image_bytes_by_id[img_id],
            12.8 * cm,
            10.2 * cm,
            radius_pt=6.0,
            bg_hex="#FAF5EE",
            border_hex="#D6C7B5",
            border_pt=0.8,
            mat_pt=6.0,
            shadow=True,
        )
        if rl_img:
            rendered_imgs.append((rl_img, r_title))
    elif len(showcase) == 2:
        for img_id, r_title in showcase:
            rl_img = _cached_framed_rl_image(
                img_cache,
                img_id,
                image_bytes_by_id[img_id],
                7.2 * cm,
                9.4 * cm,
                radius_pt=6.0,
                bg_hex="#FAF5EE",
                border_hex="#D6C7B5",
                border_pt=0.8,
                mat_pt=4.5,
                shadow=True,
            )
            if rl_img:
                rendered_imgs.append((rl_img, r_title))
    elif len(showcase) == 3:
        specs = [
            (showcase[0], 9.2 * cm, 10.6 * cm),
            (showcase[1], 5.4 * cm, 5.1 * cm),
            (showcase[2], 5.4 * cm, 5.1 * cm),
        ]
        for (img_id, r_title), w_pt, h_pt in specs:
            rl_img = _cached_framed_rl_image(
                img_cache,
                img_id,
                image_bytes_by_id[img_id],
                w_pt,
                h_pt,
                radius_pt=6.0,
                bg_hex="#FAF5EE",
                border_hex="#D6C7B5",
                border_pt=0.75,
                mat_pt=4.0,
                shadow=True,
            )
            if rl_img:
                rendered_imgs.append((rl_img, r_title))
    elif len(showcase) >= 4:
        for img_id, r_title in showcase[:4]:
            rl_img = _cached_framed_rl_image(
                img_cache,
                img_id,
                image_bytes_by_id[img_id],
                7.2 * cm,
                5.2 * cm,
                radius_pt=6.0,
                bg_hex="#FAF5EE",
                border_hex="#D6C7B5",
                border_pt=0.75,
                mat_pt=4.0,
                shadow=True,
            )
            if rl_img:
                rendered_imgs.append((rl_img, r_title))

    if not rendered_imgs:
        story.append(Spacer(1, 2.8 * cm))
        story.append(_CoverEmblemFlowable(cover_width, 5.8 * cm))
        story.append(Spacer(1, 3.4 * cm))
    elif len(rendered_imgs) == 1:
        rl_img, r_title = rendered_imgs[0]
        tbl = Table([[rl_img]], colWidths=[cover_width])
        tbl.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER"), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
        story.append(tbl)
        story.append(Spacer(1, 0.25 * cm))
        story.append(Paragraph(escape(r_title), styles["cover_caption"]))
        story.append(Spacer(1, 2.1 * cm))
    elif len(rendered_imgs) == 2:
        tbl = Table(
            [[rendered_imgs[0][0], "", rendered_imgs[1][0]]],
            colWidths=[7.2 * cm, 0.5 * cm, 7.2 * cm],
        )
        tbl.setStyle(
            TableStyle(
                [
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            )
        )
        tbl.hAlign = "CENTER"
        story.append(tbl)
        story.append(Spacer(1, 3.0 * cm))
    elif len(rendered_imgs) == 3:
        right_stack = Table(
            [[rendered_imgs[1][0]], [Spacer(1, 0.4 * cm)], [rendered_imgs[2][0]]],
            colWidths=[5.4 * cm],
        )
        right_stack.setStyle(
            TableStyle(
                [
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            )
        )
        tbl = Table(
            [[rendered_imgs[0][0], "", right_stack]],
            colWidths=[9.2 * cm, 0.45 * cm, 5.4 * cm],
        )
        tbl.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            )
        )
        tbl.hAlign = "CENTER"
        story.append(tbl)
        story.append(Spacer(1, 2.2 * cm))
    else:
        tbl = Table(
            [
                [rendered_imgs[0][0], "", rendered_imgs[1][0]],
                [Spacer(1, 0.35 * cm), "", Spacer(1, 0.35 * cm)],
                [rendered_imgs[2][0], "", rendered_imgs[3][0]],
            ],
            colWidths=[7.2 * cm, 0.45 * cm, 7.2 * cm],
        )
        tbl.setStyle(
            TableStyle(
                [
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            )
        )
        tbl.hAlign = "CENTER"
        story.append(tbl)
        story.append(Spacer(1, 2.1 * cm))

    export_date = datetime.now(timezone.utc).strftime("%d.%m.%Y")
    story.append(_CoverOrnamentFlowable(cover_width, arm_ratio=0.55))
    story.append(Spacer(1, 0.25 * cm))
    story.append(
        Paragraph(
            f"{escape(_fmt_recipe_count(len(recipes)))}  &middot;  Stand {export_date}",
            styles["cover_colophon"],
        )
    )
    if not recipes:
        story.append(Spacer(1, 0.35 * cm))
        story.append(
            Paragraph(
                "Noch keine Rezepte in diesem Kochbuch vorhanden.",
                styles["cover_caption"],
            )
        )
    return story


def _build_toc_story(
    recipes: list[Recipe],
    image_bytes_by_id: dict[str, bytes],
    img_cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None],
    recipe_start_pages: dict[int, int] | None,
    usable_width: float,
    styles: dict[str, ParagraphStyle],
) -> list[Flowable]:
    story: list[Flowable] = []
    story.append(NextPageTemplate("toc"))
    story.append(PageBreak())

    story.append(Paragraph("ÜBERSICHT", styles["eyebrow"]))
    story.append(Paragraph("Inhaltsverzeichnis", styles["toc_title"]))
    story.append(
        Paragraph(
            f"{escape(_fmt_recipe_count(len(recipes)))} &middot; alphabetisch sortiert",
            styles["toc_sub"],
        )
    )
    story.append(Spacer(1, 0.25 * cm))
    story.append(_SectionHeaderFlowable("Rezepte", f"{len(recipes)} Einträge" if len(recipes) != 1 else "1 Eintrag", usable_width))
    story.append(Spacer(1, 0.25 * cm))

    thumb_pt = 1.15 * cm
    for idx, r in enumerate(recipes):
        meta_bits = [
            f"{_fmt_amount(r.yield_value)} {r.yield_unit}",
            DIFFICULTY_LABELS.get(r.difficulty, r.difficulty),
        ]
        total_time = _compute_recipe_total_time(r)
        if total_time:
            meta_bits.append(_fmt_duration(total_time))
        if r.ratings:
            avg = sum(rt.rating for rt in r.ratings) / len(r.ratings)
            meta_bits.append(f"Bewertung {_fmt_rating(avg)}/5")

        thumb_bytes: bytes | None = None
        if r.cover_image_id and r.cover_image_id in image_bytes_by_id:
            thumb_bytes = _cached_framed_bytes(
                img_cache,
                r.cover_image_id,
                image_bytes_by_id[r.cover_image_id],
                thumb_pt,
                thumb_pt,
                radius_pt=5.0,
                bg_hex="#FFFFFF",
                border_hex="#E6DDD3",
                border_pt=0.6,
            )

        page_num = recipe_start_pages.get(idx) if recipe_start_pages else None
        story.append(
            _TocEntryFlowable(
                index=idx + 1,
                title=r.title,
                meta=" · ".join(meta_bits),
                page_num=page_num,
                anchor_name=f"recipe_{idx}",
                thumb_bytes=thumb_bytes,
                thumb_size_pt=thumb_pt,
                width=usable_width,
            )
        )

    return story


# ==================== RECIPE STORY BUILDER ==================== #


def _group_and_sort_ingredients(ingredients: list[Any]) -> list[tuple[str | None, list[Any]]]:
    """
    Merge non-consecutive ingredients with the same group_name, place ungrouped
    items in a single trailing bucket ('Weitere Zutaten' when mixed with named
    groups), and sort inside every bucket by category order then name A-Z.
    """
    named_buckets: dict[str, tuple[str, list[Any]]] = {}
    ungrouped: list[Any] = []

    for ri in sorted(ingredients, key=lambda x: x.sort_order):
        raw_group = (getattr(ri, "group_name", None) or "").strip()
        if not raw_group:
            ungrouped.append(ri)
            continue
        norm_key = raw_group.lower()
        if norm_key in named_buckets:
            named_buckets[norm_key][1].append(ri)
        else:
            named_buckets[norm_key] = (raw_group, [ri])

    def _sort_key(ri: Any) -> tuple[int, str]:
        cat = getattr(ri.ingredient, "category", "other") or "other"
        return (CATEGORY_ORDER.get(cat, 999), (ri.ingredient.name or "").lower())

    result: list[tuple[str | None, list[Any]]] = []
    for display_name, bucket in named_buckets.values():
        result.append((display_name, sorted(bucket, key=_sort_key)))

    if ungrouped:
        label = "Weitere Zutaten" if named_buckets else None
        result.append((label, sorted(ungrouped, key=_sort_key)))

    return result


def _build_ingredients_card(
    recipe: Recipe,
    usable_width: float,
    styles: dict[str, ParagraphStyle],
) -> list[Flowable]:
    grouped_ings = _group_and_sort_ingredients(recipe.ingredients)
    sorted_ings = [ri for _, bucket in grouped_ings for ri in bucket]
    has_groups = any(gname is not None for gname, _ in grouped_ings)
    equip_names = [link.equipment.name for link in recipe.equipment_links]
    prep_t = getattr(recipe, "prep_time_minutes", None)
    cook_t = getattr(recipe, "cook_time_minutes", None)
    has_time_breakdown = bool((prep_t and prep_t > 0) or (cook_t and cook_t > 0))
    has_side_panel = bool(equip_names) or has_time_breakdown

    if not sorted_ings and not has_side_panel:
        return []

    def _ing_row(ri: Any, amt_col_w: float, name_col_w: float) -> list[Paragraph]:
        amt_str = f"{_fmt_amount(ri.amount)} {ri.unit}".strip()
        note_html = (
            f' <font color="#78716c"><i>({escape(ri.note)})</i></font>' if ri.note else ""
        )
        return [
            Paragraph(escape(amt_str), styles["ing_amount"]),
            Paragraph(f"{escape(ri.ingredient.name)}{note_html}", styles["ing_name"]),
        ]

    def _build_ing_table(
        buckets: list[tuple[str | None, list[Any]]], amt_col_w: float, name_col_w: float
    ) -> Table:
        rows: list[list[Any]] = []
        extra_cmds: list[Any] = []
        for gname, bucket in buckets:
            if gname is not None:
                row_idx = len(rows)
                rows.append([Paragraph(escape(gname.upper()), styles["card_sub_eyebrow"]), ""])
                extra_cmds.append(("SPAN", (0, row_idx), (1, row_idx)))
                extra_cmds.append(("TOPPADDING", (0, row_idx), (1, row_idx), 6 if row_idx > 0 else 2))
                extra_cmds.append(("BOTTOMPADDING", (0, row_idx), (1, row_idx), 2))
            for ri in bucket:
                rows.append(_ing_row(ri, amt_col_w, name_col_w))

        tbl = Table(rows, colWidths=[amt_col_w, name_col_w])
        base_cmds: list[Any] = [
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (0, -1), 8),
            ("RIGHTPADDING", (1, 0), (1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 2.5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3.0),
            ("LINEBELOW", (0, 0), (-1, -2), 0.35, BORDER_WARM),
        ]
        tbl.setStyle(TableStyle(base_cmds + extra_cmds))
        return tbl

    if has_side_panel:
        left_w = 11.4 * cm
        right_w = usable_width - left_w

        # Left inner table: Zutaten
        if sorted_ings:
            amt_w = 2.85 * cm
            left_tbl = _build_ing_table(grouped_ings, amt_w, left_w - 24 - amt_w)
        else:
            left_tbl = Paragraph("Keine Zutaten hinterlegt.", styles["muted_italic"])

        # Right inner column: Küchenhelfer + Zeitdetails
        right_flowables: list[Flowable] = []
        if equip_names:
            for eq in equip_names:
                right_flowables.append(
                    Paragraph(f'<font color="#c2410c">&bull;</font>&nbsp; {escape(eq)}', styles["equip_item"])
                )
        if has_time_breakdown:
            if equip_names:
                right_flowables.append(Spacer(1, 0.25 * cm))
            right_flowables.append(Paragraph("ZEITAUFTEILUNG", styles["card_sub_eyebrow"]))
            if prep_t and prep_t > 0:
                right_flowables.append(
                    Paragraph(f"Vorbereitung: <b>{_fmt_duration(prep_t)}</b>", styles["equip_item"])
                )
            if cook_t and cook_t > 0:
                right_flowables.append(
                    Paragraph(f"Koch-/Backzeit: <b>{_fmt_duration(cook_t)}</b>", styles["equip_item"])
                )

        right_header = "Küchenhelfer" if equip_names else "Zeitplanung"
        card_rows = [
            [
                Paragraph("Zutaten", styles["card_heading"]),
                Paragraph(right_header, styles["card_heading"]),
            ],
            [left_tbl, right_flowables],
        ]
        card = Table(card_rows, colWidths=[left_w, right_w], repeatRows=1)
        card.setStyle(
            TableStyle(
                [
                    ("ROUNDEDCORNERS", [8, 8, 8, 8]),
                    ("BACKGROUND", (0, 0), (-1, -1), CARD_BG),
                    ("BOX", (0, 0), (-1, -1), 0.75, BORDER_WARM),
                    ("LINEABOVE", (0, 0), (-1, 0), 2.2, ACCENT),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.6, BORDER_WARM),
                    ("LINEBEFORE", (1, 0), (1, -1), 0.6, BORDER_WARM),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 12),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                    ("TOPPADDING", (0, 0), (-1, 0), 9),
                    ("BOTTOMPADDING", (0, 0), (-1, 0), 7),
                    ("TOPPADDING", (0, 1), (-1, -1), 9),
                    ("BOTTOMPADDING", (0, 1), (-1, -1), 10),
                ]
            )
        )
        return [card]

    # No side panel: compact 2-column ingredients card when >= 6 items and ungrouped
    if len(sorted_ings) >= 6 and not has_groups:
        mid = math.ceil(len(sorted_ings) / 2)
        left_ings = sorted_ings[:mid]
        right_ings = sorted_ings[mid:]
        col_w = usable_width / 2.0
        amt_w = 2.6 * cm
        name_w = col_w - 24 - amt_w

        left_tbl = _build_ing_table([(None, left_ings)], amt_w, name_w)
        right_tbl = _build_ing_table([(None, right_ings)], amt_w, name_w)
        card = Table(
            [
                [Paragraph("Zutaten", styles["card_heading"]), ""],
                [left_tbl, right_tbl],
            ],
            colWidths=[col_w, col_w],
            repeatRows=1,
        )
        card.setStyle(
            TableStyle(
                [
                    ("ROUNDEDCORNERS", [8, 8, 8, 8]),
                    ("SPAN", (0, 0), (1, 0)),
                    ("BACKGROUND", (0, 0), (-1, -1), CARD_BG),
                    ("BOX", (0, 0), (-1, -1), 0.75, BORDER_WARM),
                    ("LINEABOVE", (0, 0), (-1, 0), 2.2, ACCENT),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.6, BORDER_WARM),
                    ("LINEBEFORE", (1, 1), (1, -1), 0.6, BORDER_WARM),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 12),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                    ("TOPPADDING", (0, 0), (-1, 0), 9),
                    ("BOTTOMPADDING", (0, 0), (-1, 0), 7),
                    ("TOPPADDING", (0, 1), (-1, -1), 9),
                    ("BOTTOMPADDING", (0, 1), (-1, -1), 10),
                ]
            )
        )
        return [card]

    # Single-column ingredient card (< 6 items or grouped)
    amt_w = 3.2 * cm
    ing_rows: list[list[Any]] = [[Paragraph("Zutaten", styles["card_heading"]), ""]]
    single_extra_cmds: list[Any] = []
    for gname, bucket in grouped_ings:
        if gname is not None:
            r_idx = len(ing_rows)
            ing_rows.append([Paragraph(escape(gname.upper()), styles["card_sub_eyebrow"]), ""])
            single_extra_cmds.append(("SPAN", (0, r_idx), (1, r_idx)))
        for ri in bucket:
            ing_rows.append(_ing_row(ri, amt_w, usable_width - 24 - amt_w))

    card = Table(ing_rows, colWidths=[amt_w, usable_width - amt_w], repeatRows=1)
    card.setStyle(
        TableStyle(
            [
                ("ROUNDEDCORNERS", [8, 8, 8, 8]),
                ("SPAN", (0, 0), (1, 0)),
                ("BACKGROUND", (0, 0), (-1, -1), CARD_BG),
                ("BOX", (0, 0), (-1, -1), 0.75, BORDER_WARM),
                ("LINEABOVE", (0, 0), (-1, 0), 2.2, ACCENT),
                ("LINEBELOW", (0, 0), (-1, 0), 0.6, BORDER_WARM),
                ("LINEBELOW", (0, 1), (-1, -2), 0.35, BORDER_WARM),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (0, -1), 12),
                ("RIGHTPADDING", (0, 0), (0, -1), 8),
                ("LEFTPADDING", (1, 0), (1, -1), 4),
                ("RIGHTPADDING", (1, 0), (1, -1), 12),
                ("TOPPADDING", (0, 0), (-1, 0), 9),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 7),
                ("TOPPADDING", (0, 1), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 1), (-1, -1), 4),
            ]
            + single_extra_cmds
        )
    )
    return [card]


def _build_step_photo_rows(
    step_img_ids: list[str],
    image_bytes_by_id: dict[str, bytes],
    img_cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None],
    badge_col_w: float,
    content_col_w: float,
) -> list[Table]:
    """Arrange 2+ step photos in aspect-aware horizontal rows aligned under step text."""
    valid_ids = [iid for iid in step_img_ids if iid in image_bytes_by_id]
    if not valid_ids:
        return []

    aspects = [_get_image_aspect(image_bytes_by_id[iid]) or 1.0 for iid in valid_ids]
    avg_aspect = sum(aspects) / len(aspects)
    is_portrait_dominant = avg_aspect < 0.95

    rows_out: list[Table] = []
    if len(valid_ids) == 2 or len(valid_ids) == 4:
        chunk_size = 2
        gap = 0.45 * cm
        img_w = (content_col_w - gap) / 2.0
        img_h = 6.3 * cm if is_portrait_dominant else 5.0 * cm
    else:
        chunk_size = 3
        gap = 0.35 * cm
        img_w = (content_col_w - 2 * gap) / 3.0
        img_h = 5.2 * cm if is_portrait_dominant else 3.8 * cm

    for start in range(0, len(valid_ids), chunk_size):
        chunk = valid_ids[start : start + chunk_size]
        cells: list[Any] = [""]
        col_widths: list[float] = [badge_col_w]
        for idx_in_chunk, iid in enumerate(chunk):
            if idx_in_chunk > 0:
                cells.append("")
                col_widths.append(gap)
            rl_img = _cached_framed_rl_image(
                img_cache,
                iid,
                image_bytes_by_id[iid],
                img_w,
                img_h,
                radius_pt=6.0,
                bg_hex="#FFFFFF",
                border_hex="#E6DDD3",
                border_pt=0.75,
                shadow=False,
            )
            cells.append(rl_img if rl_img else "")
            col_widths.append(img_w)

        # Pad trailing empty columns if final row has fewer images than chunk_size
        used_w = sum(col_widths) - badge_col_w
        if used_w < content_col_w - 1.0:
            cells.append("")
            col_widths.append(content_col_w - used_w)

        row_tbl = Table([cells], colWidths=col_widths)
        row_tbl.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ]
            )
        )
        rows_out.append(row_tbl)

    return rows_out


def _build_recipe_story(
    doc: CookbookDocTemplate,
    recipe_idx: int,
    recipe: Recipe,
    image_bytes_by_id: dict[str, bytes],
    img_cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None],
    usable_width: float,
    styles: dict[str, ParagraphStyle],
) -> list[Flowable]:
    story: list[Flowable] = []
    story.append(NextPageTemplate("recipe"))
    story.append(PageBreak())
    story.append(_RecipeAnchorFlowable(doc, f"recipe_{recipe_idx}", recipe_idx, recipe.title))

    # ==================== EDITORIAL HERO ==================== #
    has_cover = bool(recipe.cover_image_id and recipe.cover_image_id in image_bytes_by_id)
    label_tuples = [(link.label.name, link.label.color) for link in recipe.label_links]

    rating_avg: float | None = None
    rating_count = len(recipe.ratings) if recipe.ratings else 0
    if rating_count > 0:
        rating_avg = sum(rt.rating for rt in recipe.ratings) / rating_count

    yield_text = f"{_fmt_amount(recipe.yield_value)} {recipe.yield_unit}"
    total_time = _compute_recipe_total_time(recipe)
    time_text = _fmt_duration(total_time)

    if has_cover:
        left_w = 10.1 * cm
        gap_w = 0.5 * cm
        photo_w = usable_width - left_w - gap_w  # 6.8 cm
        photo_h = 6.8 * cm

        left_flowables: list[Flowable] = []
        if label_tuples:
            left_flowables.append(_LabelPillsFlowable(label_tuples, left_w))
            left_flowables.append(Spacer(1, 0.22 * cm))

        title_size = _fit_font_size(recipe.title, "Times-Bold", 23.0, 14.0, left_w)
        r_title_style = ParagraphStyle(
            "RecipeTitleFitted",
            parent=styles["recipe_title"],
            fontSize=title_size,
            leading=title_size * 1.16,
        )
        left_flowables.append(Paragraph(escape(recipe.title), r_title_style))

        if recipe.description:
            left_flowables.append(Spacer(1, 0.14 * cm))
            left_flowables.append(
                Paragraph(escape(recipe.description).replace("\n", "<br/>"), styles["recipe_desc"])
            )

        left_flowables.append(Spacer(1, 0.25 * cm))
        left_flowables.append(
            _MetaStripFlowable(
                yield_text=yield_text,
                time_text=time_text,
                difficulty=recipe.difficulty,
                rating_avg=rating_avg,
                rating_count=rating_count,
                width=left_w,
                columns=2,
            )
        )

        cover_rl = _cached_framed_rl_image(
            img_cache,
            recipe.cover_image_id,  # type: ignore[arg-type]
            image_bytes_by_id[recipe.cover_image_id],  # type: ignore[index]
            photo_w,
            photo_h,
            radius_pt=9.0,
            bg_hex="#FFFFFF",
            border_hex="#E6DDD3",
            border_pt=0.8,
            shadow=True,
        )

        if cover_rl:
            hero_tbl = Table(
                [[left_flowables, "", cover_rl]],
                colWidths=[left_w, gap_w, photo_w],
            )
            hero_tbl.setStyle(
                TableStyle(
                    [
                        ("VALIGN", (0, 0), (-1, -1), "TOP"),
                        ("LEFTPADDING", (0, 0), (-1, -1), 0),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                        ("TOPPADDING", (0, 0), (-1, -1), 0),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                    ]
                )
            )
            story.append(hero_tbl)
        else:
            has_cover = False

    if not has_cover:
        # Full-width editorial hero card when no cover photo is available
        inner_w = usable_width - 24
        hero_parts: list[Flowable] = []
        if label_tuples:
            hero_parts.append(_LabelPillsFlowable(label_tuples, inner_w))
            hero_parts.append(Spacer(1, 0.2 * cm))

        title_size = _fit_font_size(recipe.title, "Times-Bold", 24.0, 15.0, inner_w)
        r_title_style = ParagraphStyle(
            "RecipeTitleWideFitted",
            parent=styles["recipe_title"],
            fontSize=title_size,
            leading=title_size * 1.16,
        )
        hero_parts.append(Paragraph(escape(recipe.title), r_title_style))

        if recipe.description:
            hero_parts.append(Spacer(1, 0.14 * cm))
            hero_parts.append(
                Paragraph(escape(recipe.description).replace("\n", "<br/>"), styles["recipe_desc"])
            )

        hero_parts.append(Spacer(1, 0.25 * cm))
        meta_cols = 4 if (rating_avg is not None and rating_count > 0) else 3
        hero_parts.append(
            _MetaStripFlowable(
                yield_text=yield_text,
                time_text=time_text,
                difficulty=recipe.difficulty,
                rating_avg=rating_avg,
                rating_count=rating_count,
                width=inner_w,
                columns=meta_cols,
                bg_color=colors.white,
            )
        )

        hero_card = Table([[hero_parts]], colWidths=[usable_width])
        hero_card.setStyle(
            TableStyle(
                [
                    ("ROUNDEDCORNERS", [8, 8, 8, 8]),
                    ("BACKGROUND", (0, 0), (-1, -1), CARD_BG),
                    ("BOX", (0, 0), (-1, -1), 0.75, BORDER_WARM),
                    ("LINEABOVE", (0, 0), (-1, 0), 2.4, ACCENT),
                    ("LEFTPADDING", (0, 0), (-1, -1), 12),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                    ("TOPPADDING", (0, 0), (-1, -1), 11),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 11),
                ]
            )
        )
        story.append(hero_card)

    story.append(Spacer(1, 0.45 * cm))

    # ==================== INGREDIENTS & EQUIPMENT ==================== #
    ing_blocks = _build_ingredients_card(recipe, usable_width, styles)
    if ing_blocks:
        story.extend(ing_blocks)
        story.append(Spacer(1, 0.5 * cm))

    # ==================== PREPARATION STEPS ==================== #
    sorted_steps = sorted(recipe.steps, key=lambda x: x.step_number)
    if sorted_steps:
        step_count_label = "1 Schritt" if len(sorted_steps) == 1 else f"{len(sorted_steps)} Schritte"
        story.append(_SectionHeaderFlowable("Zubereitung", step_count_label, usable_width))
        story.append(Spacer(1, 0.3 * cm))

        badge_col_w = 1.0 * cm
        content_col_w = usable_width - badge_col_w  # 16.4 cm
        last_step_group: str | None = "__unset__"

        for s_idx, st in enumerate(sorted_steps):
            st_group = (getattr(st, "group_name", None) or "").strip() or None
            if st_group and st_group != last_step_group:
                story.append(Paragraph(escape(st_group.upper()), styles["step_group_heading"]))
                story.append(Spacer(1, 0.14 * cm))
                last_step_group = st_group
            elif st_group is None and last_step_group not in ("__unset__", None):
                last_step_group = None

            step_title = st.title.strip() if st.title else f"Schritt {st.step_number}"
            dur_html = ""
            if st.duration_minutes and st.duration_minutes > 0:
                dur_label = _fmt_duration(st.duration_minutes)
                if getattr(st, "duration_type", "active") == "passive":
                    dur_label += " · Ruhezeit"
                dur_html = f' &nbsp;<font color="#c2410c" size="8.5"><b>({escape(dur_label)})</b></font>'

            step_text_flowables: list[Flowable] = [
                Paragraph(f"{escape(step_title)}{dur_html}", styles["step_title"]),
                Spacer(1, 0.08 * cm),
                Paragraph(_resolve_step_html(st.instruction, st.step_ingredients), styles["body"]),
            ]

            step_imgs = sorted(st.images, key=lambda x: x.sort_order)
            valid_img_ids = [si.image_id for si in step_imgs if si.image_id in image_bytes_by_id]

            step_group: list[Flowable] = []

            if len(valid_img_ids) == 1:
                # 1 photo -> side-by-side right next to step text
                iid = valid_img_ids[0]
                aspect = _get_image_aspect(image_bytes_by_id[iid]) or 1.0
                if aspect < 0.95:
                    p_w, p_h = 4.6 * cm, 5.4 * cm
                else:
                    p_w, p_h = 5.4 * cm, 4.0 * cm
                gap_w = 0.45 * cm
                txt_w = content_col_w - gap_w - p_w

                rl_img = _cached_framed_rl_image(
                    img_cache,
                    iid,
                    image_bytes_by_id[iid],
                    p_w,
                    p_h,
                    radius_pt=6.0,
                    bg_hex="#FFFFFF",
                    border_hex="#E6DDD3",
                    border_pt=0.75,
                )
                if rl_img:
                    step_tbl = Table(
                        [[_StepBadgeFlowable(st.step_number), step_text_flowables, "", rl_img]],
                        colWidths=[badge_col_w, txt_w, gap_w, p_w],
                    )
                    step_tbl.setStyle(
                        TableStyle(
                            [
                                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                                ("TOPPADDING", (0, 0), (-1, -1), 2),
                                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                            ]
                        )
                    )
                    step_group.append(step_tbl)
                else:
                    valid_img_ids = []

            if len(valid_img_ids) != 1:
                step_tbl = Table(
                    [[_StepBadgeFlowable(st.step_number), step_text_flowables]],
                    colWidths=[badge_col_w, content_col_w],
                )
                step_tbl.setStyle(
                    TableStyle(
                        [
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("LEFTPADDING", (0, 0), (-1, -1), 0),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                            ("TOPPADDING", (0, 0), (-1, -1), 2),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                        ]
                    )
                )
                step_group.append(step_tbl)

                if valid_img_ids:
                    photo_rows = _build_step_photo_rows(
                        valid_img_ids,
                        image_bytes_by_id,
                        img_cache,
                        badge_col_w,
                        content_col_w,
                    )
                    if photo_rows:
                        step_group.append(Spacer(1, 0.14 * cm))
                        # Keep step text together with its first photo row if instruction is compact
                        if len(st.instruction or "") < 900:
                            story.append(KeepTogether([step_group[0], Spacer(1, 0.14 * cm), photo_rows[0]]))
                            for extra_row in photo_rows[1:]:
                                story.append(Spacer(1, 0.12 * cm))
                                story.append(extra_row)
                            step_group = []
                        else:
                            step_group.extend(photo_rows)

            if step_group:
                if len(st.instruction or "") < 900 and len(valid_img_ids) <= 3:
                    story.append(KeepTogether(step_group))
                else:
                    story.extend(step_group)

            if s_idx < len(sorted_steps) - 1:
                story.append(Spacer(1, 0.38 * cm))
            else:
                story.append(Spacer(1, 0.35 * cm))

    story.append(_EndFlourishFlowable(usable_width))
    return story


# ==================== STYLES & ENTRYPOINT ==================== #


def _build_styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "cover_eyebrow": ParagraphStyle(
            "CoverEyebrow",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8.5,
            leading=12,
            textColor=ACCENT,
            alignment=1,
        ),
        "cover_title": ParagraphStyle(
            "CoverTitle",
            parent=base["Title"],
            fontName="Times-Bold",
            fontSize=34,
            leading=40,
            textColor=INK_DARK,
            alignment=1,
        ),
        "cover_sub": ParagraphStyle(
            "CoverSub",
            parent=base["Normal"],
            fontName="Times-Italic",
            fontSize=14,
            leading=19,
            textColor=INK_MUTED,
            alignment=1,
        ),
        "cover_caption": ParagraphStyle(
            "CoverCaption",
            parent=base["Normal"],
            fontName="Times-Italic",
            fontSize=9.5,
            leading=13,
            textColor=INK_MUTED,
            alignment=1,
        ),
        "cover_colophon": ParagraphStyle(
            "CoverColophon",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=9,
            leading=13,
            textColor=INK_BODY,
            alignment=1,
        ),
        "eyebrow": ParagraphStyle(
            "Eyebrow",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8,
            leading=11,
            textColor=ACCENT,
            spaceAfter=2,
        ),
        "toc_title": ParagraphStyle(
            "TocTitle",
            parent=base["Heading1"],
            fontName="Times-Bold",
            fontSize=26,
            leading=31,
            textColor=INK_DARK,
            spaceAfter=4,
        ),
        "toc_sub": ParagraphStyle(
            "TocSub",
            parent=base["Normal"],
            fontName="Times-Italic",
            fontSize=11,
            leading=15,
            textColor=INK_MUTED,
        ),
        "recipe_title": ParagraphStyle(
            "RecipeTitle",
            parent=base["Heading1"],
            fontName="Times-Bold",
            fontSize=23,
            leading=27,
            textColor=INK_DARK,
        ),
        "recipe_desc": ParagraphStyle(
            "RecipeDesc",
            parent=base["Normal"],
            fontName="Times-Italic",
            fontSize=10.5,
            leading=15,
            textColor=INK_BODY,
        ),
        "card_heading": ParagraphStyle(
            "CardHeading",
            parent=base["Heading2"],
            fontName="Times-Bold",
            fontSize=13,
            leading=16,
            textColor=INK_DARK,
        ),
        "card_sub_eyebrow": ParagraphStyle(
            "CardSubEyebrow",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=7,
            leading=10,
            textColor=INK_MUTED,
            spaceAfter=3,
        ),
        "ing_amount": ParagraphStyle(
            "IngAmount",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=9.5,
            leading=13.5,
            textColor=ACCENT_DARK,
            alignment=2,
        ),
        "ing_name": ParagraphStyle(
            "IngName",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9.5,
            leading=13.5,
            textColor=INK_DARK,
        ),
        "equip_item": ParagraphStyle(
            "EquipItem",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9,
            leading=13.5,
            textColor=INK_BODY,
            spaceAfter=2,
        ),
        "muted_italic": ParagraphStyle(
            "MutedItalic",
            parent=base["Normal"],
            fontName="Times-Italic",
            fontSize=9.5,
            leading=13,
            textColor=INK_MUTED,
        ),
        "step_title": ParagraphStyle(
            "StepTitle",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=10.8,
            leading=14.5,
            textColor=INK_DARK,
        ),
        "step_group_heading": ParagraphStyle(
            "StepGroupHeading",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8.5,
            leading=11.5,
            textColor=ACCENT_DARK,
            spaceBefore=4,
            spaceAfter=1,
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9.8,
            leading=14.8,
            textColor=INK_BODY,
        ),
    }


def _create_doc_template(
    buf: BytesIO,
    household_name: str,
    total_recipes: int,
    total_pages_final: int | None,
    is_final_pass: bool,
) -> CookbookDocTemplate:
    page_w, page_h = A4

    cover_frame = Frame(
        1.9 * cm,
        1.7 * cm,
        page_w - 3.8 * cm,
        page_h - 3.4 * cm,
        leftPadding=0,
        rightPadding=0,
        topPadding=0,
        bottomPadding=0,
        id="cover_frame",
    )
    toc_frame = Frame(
        1.8 * cm,
        1.95 * cm,
        page_w - 3.6 * cm,
        page_h - 3.8 * cm,
        leftPadding=0,
        rightPadding=0,
        topPadding=0,
        bottomPadding=0,
        id="toc_frame",
    )
    recipe_frame = Frame(
        1.8 * cm,
        1.95 * cm,
        page_w - 3.6 * cm,
        page_h - 3.95 * cm,
        leftPadding=0,
        rightPadding=0,
        topPadding=0,
        bottomPadding=0,
        id="recipe_frame",
    )

    doc = CookbookDocTemplate(
        buf,
        household_name=household_name,
        total_recipes=total_recipes,
        total_pages_final=total_pages_final,
        is_final_pass=is_final_pass,
        title=f"{household_name} – Kochbuch",
        author=household_name,
    )
    doc.addPageTemplates(
        [
            PageTemplate(id="cover", frames=[cover_frame], onPage=_draw_cover_bg),
            PageTemplate(id="toc", frames=[toc_frame], onPageEnd=_draw_toc_chrome),
            PageTemplate(id="recipe", frames=[recipe_frame], onPageEnd=_draw_recipe_chrome),
        ]
    )
    return doc


def _assemble_story(
    doc: CookbookDocTemplate,
    household_name: str,
    recipes: list[Recipe],
    image_bytes_by_id: dict[str, bytes],
    img_cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None],
    recipe_start_pages: dict[int, int] | None,
    styles: dict[str, ParagraphStyle],
) -> list[Flowable]:
    page_w, _ = A4
    cover_width = page_w - 3.8 * cm
    usable_width = page_w - 3.6 * cm

    story: list[Flowable] = []
    story.extend(
        _build_cover_story(
            household_name=household_name,
            recipes=recipes,
            image_bytes_by_id=image_bytes_by_id,
            img_cache=img_cache,
            cover_width=cover_width,
            styles=styles,
        )
    )

    if recipes:
        story.extend(
            _build_toc_story(
                recipes=recipes,
                image_bytes_by_id=image_bytes_by_id,
                img_cache=img_cache,
                recipe_start_pages=recipe_start_pages,
                usable_width=usable_width,
                styles=styles,
            )
        )
        for idx, recipe in enumerate(recipes):
            story.extend(
                _build_recipe_story(
                    doc=doc,
                    recipe_idx=idx,
                    recipe=recipe,
                    image_bytes_by_id=image_bytes_by_id,
                    img_cache=img_cache,
                    usable_width=usable_width,
                    styles=styles,
                )
            )
    return story


def build_cookbook_pdf(
    household_name: str,
    recipes: list[Recipe],
    image_bytes_by_id: dict[str, bytes],
) -> bytes:
    styles = _build_styles()
    img_cache: dict[tuple[Any, ...], tuple[bytes, float, float] | None] = {}

    # Pass 1: discover exact recipe start pages and total page count
    pass1_buf = BytesIO()
    doc1 = _create_doc_template(
        pass1_buf,
        household_name=household_name,
        total_recipes=len(recipes),
        total_pages_final=None,
        is_final_pass=False,
    )
    story1 = _assemble_story(
        doc=doc1,
        household_name=household_name,
        recipes=recipes,
        image_bytes_by_id=image_bytes_by_id,
        img_cache=img_cache,
        recipe_start_pages=None,
        styles=styles,
    )
    doc1.build(story1)

    total_pages = doc1.page
    start_pages = dict(doc1.recipe_start_pages)

    # Pass 2: render final PDF with exact TOC page numbers, total pages, links, and bookmarks
    pass2_buf = BytesIO()
    doc2 = _create_doc_template(
        pass2_buf,
        household_name=household_name,
        total_recipes=len(recipes),
        total_pages_final=total_pages,
        is_final_pass=True,
    )
    story2 = _assemble_story(
        doc=doc2,
        household_name=household_name,
        recipes=recipes,
        image_bytes_by_id=image_bytes_by_id,
        img_cache=img_cache,
        recipe_start_pages=start_pages,
        styles=styles,
    )
    doc2.build(story2)
    return pass2_buf.getvalue()
