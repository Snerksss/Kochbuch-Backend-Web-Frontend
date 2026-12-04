import re
from datetime import datetime, timezone
from io import BytesIO
from xml.sax.saxutils import escape

from PIL import Image as PILImage
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import (
    HRFlowable,
    Image as RLImage,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.models.recipe import Recipe

ORANGE = colors.HexColor("#ea580c")
ORANGE_LIGHT = colors.HexColor("#fff7ed")
ORANGE_BORDER = colors.HexColor("#fed7aa")
STONE_900 = colors.HexColor("#1c1917")
STONE_700 = colors.HexColor("#44403c")
STONE_500 = colors.HexColor("#78716c")
STONE_200 = colors.HexColor("#e7e5e4")
STONE_100 = colors.HexColor("#f5f5f4")

DIFFICULTY_LABELS = {
    "easy": "Leicht",
    "medium": "Mittel",
    "hard": "Schwer",
}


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


def _bytes_to_rl_image(raw: bytes, max_w: float, max_h: float) -> RLImage | None:
    try:
        with PILImage.open(BytesIO(raw)) as pil:
            if pil.mode not in ("RGB", "RGBA"):
                pil = pil.convert("RGB")
            elif pil.mode == "RGBA":
                bg = PILImage.new("RGB", pil.size, (255, 255, 255))
                bg.paste(pil, mask=pil.split()[3])
                pil = bg
            w, h = pil.size
            scale = min(max_w / max(w, 1), max_h / max(h, 1), 1.0)
            out = BytesIO()
            pil.save(out, format="JPEG", quality=88)
            out.seek(0)
            return RLImage(out, width=w * scale, height=h * scale)
    except Exception:
        return None


def _resolve_step_html(instruction: str, step_ingredients) -> str:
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
        return f'<font color="#c2410c"><b>{escape(label)}</b></font>'

    # Escape text outside placeholders while replacing placeholders with styled HTML
    parts = re.split(r"(\{\{[^}]+\}\})", instruction or "")
    out: list[str] = []
    for part in parts:
        m = re.match(r"^\{\{([^}]+)\}\}$", part)
        if m:
            out.append(repl(m))
        else:
            out.append(escape(part).replace("\n", "<br/>"))
    return "".join(out)


def _draw_footer(canvas, doc) -> None:
    canvas.saveState()
    if doc.page > 1:
        canvas.setFont("Helvetica", 8.5)
        canvas.setFillColor(STONE_500)
        canvas.drawRightString(A4[0] - 2 * cm, 1.2 * cm, f"Seite {doc.page}")
        canvas.drawString(2 * cm, 1.2 * cm, "Küchenbuch")
    canvas.restoreState()


def build_cookbook_pdf(
    household_name: str,
    recipes: list[Recipe],
    image_bytes_by_id: dict[str, bytes],
) -> bytes:
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=2 * cm,
        rightMargin=2 * cm,
        topMargin=2 * cm,
        bottomMargin=2 * cm,
        title=f"{household_name} – Kochbuch",
    )

    base = getSampleStyleSheet()
    cover_title = ParagraphStyle(
        "CoverTitle",
        parent=base["Title"],
        fontName="Helvetica-Bold",
        fontSize=30,
        leading=36,
        textColor=STONE_900,
        spaceAfter=10,
    )
    cover_sub = ParagraphStyle(
        "CoverSub",
        parent=base["Normal"],
        fontSize=13,
        leading=18,
        textColor=STONE_500,
        spaceAfter=20,
    )
    toc_heading = ParagraphStyle(
        "TocHeading",
        parent=base["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=14,
        textColor=ORANGE,
        spaceBefore=16,
        spaceAfter=8,
    )
    toc_item = ParagraphStyle(
        "TocItem",
        parent=base["Normal"],
        fontSize=11,
        leading=17,
        textColor=STONE_700,
    )
    recipe_title_style = ParagraphStyle(
        "RecipeTitle",
        parent=base["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=22,
        leading=26,
        textColor=STONE_900,
        spaceAfter=6,
    )
    meta_style = ParagraphStyle(
        "Meta",
        parent=base["Normal"],
        fontSize=9.5,
        leading=14,
        textColor=STONE_500,
        spaceAfter=8,
    )
    desc_style = ParagraphStyle(
        "Desc",
        parent=base["Normal"],
        fontSize=10.5,
        leading=15,
        textColor=STONE_700,
        spaceAfter=10,
    )
    section_style = ParagraphStyle(
        "Section",
        parent=base["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=13,
        leading=18,
        textColor=ORANGE,
        spaceBefore=12,
        spaceAfter=6,
    )
    step_title_style = ParagraphStyle(
        "StepTitle",
        parent=base["Normal"],
        fontName="Helvetica-Bold",
        fontSize=10.5,
        leading=14,
        textColor=STONE_900,
        spaceAfter=3,
    )
    body_style = ParagraphStyle(
        "Body",
        parent=base["Normal"],
        fontSize=10,
        leading=15,
        textColor=STONE_700,
    )

    story = []
    usable_width = A4[0] - 4 * cm

    # ==================== COVER PAGE ==================== #
    story.append(Spacer(1, 2.2 * cm))
    story.append(HRFlowable(width="100%", thickness=4, color=ORANGE, spaceAfter=18))
    story.append(Paragraph(escape(household_name), cover_title))
    export_date = datetime.now(timezone.utc).strftime("%d.%m.%Y")
    story.append(
        Paragraph(
            f"Gesammelte Lieblingsrezepte &bull; {len(recipes)} Rezepte &bull; Stand {export_date}",
            cover_sub,
        )
    )
    story.append(HRFlowable(width="100%", thickness=1, color=STONE_200, spaceAfter=18))

    if recipes:
        story.append(Paragraph("Inhaltsverzeichnis", toc_heading))
        for idx, r in enumerate(recipes, start=1):
            meta_bits = [DIFFICULTY_LABELS.get(r.difficulty, r.difficulty)]
            if r.total_time_minutes:
                meta_bits.append(_fmt_duration(r.total_time_minutes))
            story.append(
                Paragraph(
                    f"<b>{idx}.</b> {escape(r.title)} "
                    f'<font color="#78716c">({escape(" · ".join(meta_bits))})</font>',
                    toc_item,
                )
            )
    else:
        story.append(Paragraph("Noch keine Rezepte in diesem Kochbuch vorhanden.", desc_style))

    # ==================== RECIPES (EACH ON A NEW PAGE) ==================== #
    for r in recipes:
        story.append(PageBreak())
        story.append(HRFlowable(width="100%", thickness=3, color=ORANGE, spaceAfter=10))
        story.append(Paragraph(escape(r.title), recipe_title_style))

        # Metadata strip
        meta_parts = [
            f"<b>Menge:</b> {_fmt_amount(r.yield_value)} {escape(r.yield_unit)}",
            f"<b>Schwierigkeit:</b> {DIFFICULTY_LABELS.get(r.difficulty, r.difficulty)}",
            f"<b>Zeit:</b> {_fmt_duration(r.total_time_minutes)}",
        ]
        if r.ratings:
            avg = sum(rt.rating for rt in r.ratings) / len(r.ratings)
            meta_parts.append(f"<b>Bewertung:</b> {avg:.1f}/5 ({len(r.ratings)})")
        story.append(Paragraph(" &nbsp;&bull;&nbsp; ".join(meta_parts), meta_style))

        if r.label_links:
            labels_str = ", ".join(escape(link.label.name) for link in r.label_links)
            story.append(Paragraph(f"<b>Labels:</b> {labels_str}", meta_style))
        if r.equipment_links:
            eq_str = ", ".join(escape(link.equipment.name) for link in r.equipment_links)
            story.append(Paragraph(f"<b>Geräte:</b> {eq_str}", meta_style))

        if r.description:
            story.append(Paragraph(escape(r.description).replace("\n", "<br/>"), desc_style))

        # Cover image
        if r.cover_image_id and r.cover_image_id in image_bytes_by_id:
            img = _bytes_to_rl_image(image_bytes_by_id[r.cover_image_id], usable_width, 7.5 * cm)
            if img:
                story.append(img)
                story.append(Spacer(1, 0.4 * cm))

        # Ingredients table
        sorted_ings = sorted(r.ingredients, key=lambda x: x.sort_order)
        if sorted_ings:
            story.append(Paragraph("Zutaten", section_style))
            rows = []
            for ri in sorted_ings:
                amt = f"{_fmt_amount(ri.amount)} {ri.unit}"
                name = ri.ingredient.name + (f" ({ri.note})" if ri.note else "")
                rows.append([Paragraph(f"<b>{escape(amt)}</b>", body_style), Paragraph(escape(name), body_style)])
            table = Table(rows, colWidths=[3.8 * cm, usable_width - 3.8 * cm])
            table.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), ORANGE_LIGHT),
                        ("ROWBACKGROUNDS", (0, 0), (-1, -1), [ORANGE_LIGHT, colors.white]),
                        ("BOX", (0, 0), (-1, -1), 0.75, ORANGE_BORDER),
                        ("INNERGRID", (0, 0), (-1, -1), 0.25, STONE_200),
                        ("TOPPADDING", (0, 0), (-1, -1), 5),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                    ]
                )
            )
            story.append(table)
            story.append(Spacer(1, 0.3 * cm))

        # Steps
        sorted_steps = sorted(r.steps, key=lambda x: x.step_number)
        if sorted_steps:
            story.append(Paragraph("Zubereitung", section_style))
            for st in sorted_steps:
                step_blocks = []
                heading = f"Schritt {st.step_number}"
                if st.title:
                    heading += f": {st.title}"
                if st.duration_minutes and st.duration_minutes > 0:
                    heading += f" ({_fmt_duration(st.duration_minutes)})"
                step_blocks.append(Paragraph(escape(heading), step_title_style))
                step_blocks.append(
                    Paragraph(_resolve_step_html(st.instruction, st.step_ingredients), body_style)
                )

                for st_img in sorted(st.images, key=lambda x: x.sort_order):
                    raw_img = image_bytes_by_id.get(st_img.image_id)
                    if raw_img:
                        rl_img = _bytes_to_rl_image(raw_img, usable_width * 0.65, 5.5 * cm)
                        if rl_img:
                            step_blocks.append(Spacer(1, 0.2 * cm))
                            step_blocks.append(rl_img)

                step_blocks.append(Spacer(1, 0.35 * cm))
                story.append(KeepTogether(step_blocks))

    doc.build(story, onFirstPage=_draw_footer, onLaterPages=_draw_footer)
    return buf.getvalue()
