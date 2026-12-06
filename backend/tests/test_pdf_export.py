from io import BytesIO
import base64
import re
from types import SimpleNamespace
import zlib

from PIL import Image, ImageDraw
import pytest

from app.services.pdf_export import build_cookbook_pdf


def _extract_pdf_text_corpus(pdf_bytes: bytes) -> str:
    """Decompress FlateDecode/ASCII85 PDF content streams so tests can assert rendered strings."""
    chunks: list[str] = [pdf_bytes.decode("latin1", errors="ignore")]
    for match in re.finditer(rb"<<((?:(?!>>).)*?)>>\s*stream\r?\n(.*?)endstream", pdf_bytes, re.S):
        header, body = match.group(1), match.group(2).strip()
        if b"/Subtype /Image" in header or b"/DCTDecode" in header:
            continue
        raw_stream = body
        if b"/ASCII85Decode" in header:
            try:
                raw_stream = base64.a85decode(raw_stream, adobe=True)
            except Exception:
                continue
        if b"/FlateDecode" in header:
            try:
                raw_stream = zlib.decompress(raw_stream)
            except Exception:
                continue
        chunks.append(raw_stream.decode("latin1", errors="ignore"))
    return "\n".join(chunks)


def _make_image_bytes(
    width: int,
    height: int,
    bg_color: tuple[int, int, int] = (230, 175, 110),
    accent_color: tuple[int, int, int] = (180, 75, 25),
    fmt: str = "WEBP",
) -> bytes:
    img = Image.new("RGB", (width, height), bg_color)
    draw = ImageDraw.Draw(img)
    draw.ellipse(
        (width * 0.15, height * 0.15, width * 0.85, height * 0.85),
        fill=accent_color,
    )
    buf = BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def _make_ingredient(
    name: str,
    amount: float,
    unit: str,
    sort_order: int = 0,
    note: str | None = None,
    group_name: str | None = None,
    category: str = "other",
):
    return SimpleNamespace(
        amount=amount,
        unit=unit,
        note=note,
        group_name=group_name,
        sort_order=sort_order,
        ingredient=SimpleNamespace(name=name, category=category),
    )


def _make_step_ing(key: str, ri, mode: str = "percent", value: float = 100.0):
    return SimpleNamespace(
        placeholder_key=key,
        recipe_ingredient=ri,
        allocation_mode=mode,
        allocation_value=value,
    )


def _make_step(
    step_number: int,
    title: str | None,
    instruction: str,
    duration_minutes: int | None = None,
    duration_type: str = "active",
    step_ingredients=None,
    image_ids=None,
    group_name: str | None = None,
):
    return SimpleNamespace(
        step_number=step_number,
        group_name=group_name,
        title=title,
        instruction=instruction,
        duration_minutes=duration_minutes,
        duration_type=duration_type,
        step_ingredients=step_ingredients or [],
        images=[
            SimpleNamespace(image_id=iid, sort_order=idx)
            for idx, iid in enumerate(image_ids or [])
        ],
    )


def _make_recipe(
    title: str,
    description: str | None = None,
    cover_image_id: str | None = None,
    yield_value: float = 4.0,
    yield_unit: str = "Personen",
    difficulty: str = "medium",
    time_mode: str = "manual",
    prep_time_minutes: int | None = None,
    cook_time_minutes: int | None = None,
    total_time_minutes: int | None = 30,
    labels: list[tuple[str, str]] | None = None,
    equipment: list[str] | None = None,
    ingredients=None,
    steps=None,
    ratings: list[int] | None = None,
):
    return SimpleNamespace(
        title=title,
        description=description,
        cover_image_id=cover_image_id,
        yield_value=yield_value,
        yield_unit=yield_unit,
        difficulty=difficulty,
        time_mode=time_mode,
        prep_time_minutes=prep_time_minutes,
        cook_time_minutes=cook_time_minutes,
        total_time_minutes=total_time_minutes,
        label_links=[
            SimpleNamespace(label=SimpleNamespace(name=name, color=color))
            for name, color in (labels or [])
        ],
        equipment_links=[
            SimpleNamespace(equipment=SimpleNamespace(name=eq))
            for eq in (equipment or [])
        ],
        ingredients=ingredients or [],
        steps=steps or [],
        ratings=[SimpleNamespace(rating=r) for r in (ratings or [])],
    )


def _count_pdf_pages(pdf_bytes: bytes) -> int:
    return pdf_bytes.count(b"/Type /Page\n") + pdf_bytes.count(b"/Type /Page ")


def test_single_recipe_pfannkuchen_portrait_images() -> None:
    imgs = {
        "cover": _make_image_bytes(600, 900, (240, 210, 160), (200, 130, 60)),
        "s1_a": _make_image_bytes(600, 900, (220, 215, 200), (160, 140, 100)),
        "s1_b": _make_image_bytes(600, 900, (215, 210, 195), (150, 135, 95)),
        "s2_a": _make_image_bytes(600, 900, (210, 195, 175), (185, 115, 50)),
        "s2_b": _make_image_bytes(600, 900, (205, 190, 170), (175, 110, 45)),
    }
    ings = [
        _make_ingredient("Mehl", 400, "g", 0),
        _make_ingredient("Eier", 3, "Stück", 1),
        _make_ingredient("Salz", 1, "Prise", 2),
        _make_ingredient("Milch", 750, "ml", 3),
        _make_ingredient("Mineralwasser", 30, "ml", 4),
        _make_ingredient("Zucker", 2, "Esslöffel", 5),
    ]
    steps = [
        _make_step(
            1,
            "Alles verrühren",
            "{{mehl}} mit {{eier}}, {{milch}}, {{wasser}} und {{zucker}} verrühren.\nGebe {{salz}} zum Teig hinzu.",
            duration_minutes=2,
            step_ingredients=[
                _make_step_ing("mehl", ings[0]),
                _make_step_ing("eier", ings[1]),
                _make_step_ing("salz", ings[2]),
                _make_step_ing("milch", ings[3]),
                _make_step_ing("wasser", ings[4]),
                _make_step_ing("zucker", ings[5]),
            ],
            image_ids=["s1_a", "s1_b"],
        ),
        _make_step(
            2,
            "Backen",
            "Backe die Pfannkuchen in einer beschichteten Pfanne mit sehr wenig Fett goldbraun an.",
            duration_minutes=15,
            image_ids=["s2_a", "s2_b"],
        ),
    ]
    recipe = _make_recipe(
        title="Pfannkuchen",
        cover_image_id="cover",
        yield_value=3,
        yield_unit="Personen",
        difficulty="medium",
        total_time_minutes=17,
        labels=[
            ("Frühstück", "#f59e0b"),
            ("Snack", "#10b981"),
            ("Süß", "#ec4899"),
            ("Dessert", "#8b5cf6"),
            ("Kaffee & Kuchen", "#ea580c"),
        ],
        equipment=["Schneebesen", "Topf", "Pfanne"],
        ingredients=ings,
        steps=steps,
        ratings=[4],
    )

    pdf_bytes = build_cookbook_pdf("LenasUndSimonsKochbuch", [recipe], imgs)
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 15000
    assert _count_pdf_pages(pdf_bytes) >= 3
    corpus = _extract_pdf_text_corpus(pdf_bytes)
    assert "LenasUndSimonsKochbuch" in corpus
    assert "1 Rezept" in corpus
    assert "1 Rezepte" not in corpus
    assert "Inhaltsverzeichnis" in corpus
    assert "Pfannkuchen" in corpus
    assert "Küchenbuch" not in corpus


def test_multi_recipe_with_edge_cases() -> None:
    imgs = {
        "c1": _make_image_bytes(900, 600, (190, 210, 175), (70, 120, 60)),
        "c2": _make_image_bytes(600, 800, (235, 200, 165), (170, 75, 45)),
        "c4": _make_image_bytes(800, 800, (210, 220, 235), (60, 95, 160), fmt="JPEG"),
        "step_one": _make_image_bytes(900, 600, (240, 225, 195), (195, 120, 50)),
    }

    r1 = _make_recipe(
        title="Sauerteig-Bauernbrot",
        description="Knusprige Kruste und saftige Krume für jeden Tag.",
        cover_image_id="c1",
        yield_value=1,
        yield_unit="Laib",
        difficulty="hard",
        time_mode="auto",
        total_time_minutes=None,
        labels=[("Backen", "#facc15"), ("Herzhaft", "invalid-hex"), ("Hausgemacht", "#3b82f6")],
        equipment=["Gärkorb", "Gusstopf"],
        ingredients=[
            _make_ingredient("Weizenmehl Type 550", 500, "g", 0, "gesiebt"),
            _make_ingredient("Wasser", 340, "ml", 1, "lauwarm"),
            _make_ingredient("Anstellgut", 100, "g", 2),
            _make_ingredient("Meersalz", 12, "g", 3),
        ],
        steps=[
            _make_step(1, "Teig ansetzen", "Mehl und Wasser mischen.", duration_minutes=15),
            _make_step(2, "Stockgare", "Abgedeckt gehen lassen.", duration_minutes=180, duration_type="passive", image_ids=["step_one"]),
        ],
        ratings=[5, 4, 5],
    )
    r2 = _make_recipe(
        title="Tomaten-Basilikum-Pasta",
        cover_image_id="c2",
        difficulty="easy",
        prep_time_minutes=10,
        cook_time_minutes=15,
        total_time_minutes=None,
        ingredients=[_make_ingredient("Spaghetti", 400, "g", 0)],
        steps=[_make_step(1, None, "Pasta al dente kochen.", duration_minutes=10)],
    )
    r3 = _make_recipe(
        title="Schnelle Kräuterbutter ohne Foto",
        description="Ohne Titelbild, dafür mit zwei Spalten Zutaten.",
        cover_image_id=None,
        difficulty="easy",
        total_time_minutes=10,
        ingredients=[
            _make_ingredient(f"Zutat {i}", i * 10, "g", i) for i in range(1, 9)
        ],
        steps=[_make_step(1, "Verrühren", "Alles glatt rühren.", duration_minutes=5)],
        ratings=[5],
    )
    r4 = _make_recipe(
        title="Beeren-Crumble",
        cover_image_id="c4",
        difficulty="medium",
        total_time_minutes=40,
        labels=[("Dessert", "#db2777")],
        equipment=["Auflaufform"],
        ingredients=[_make_ingredient("Beerenmix", 500, "g", 0)],
        steps=[_make_step(1, "Backen", "Im Ofen goldbraun backen.", duration_minutes=30)],
    )

    pdf_bytes = build_cookbook_pdf("UnserSehrLangesFamilienKochbuchFuerAlleTage", [r1, r2, r3, r4], imgs)
    assert pdf_bytes.startswith(b"%PDF-")
    assert _count_pdf_pages(pdf_bytes) >= 6
    corpus = _extract_pdf_text_corpus(pdf_bytes)
    assert "4 Rezepte" in corpus
    assert "Sauerteig-Bauernbrot" in corpus
    assert "Beeren-Crumble" in corpus
    assert "Schnelle Kr" in corpus
    assert "Inhaltsverzeichnis" in corpus


def test_empty_cookbook() -> None:
    pdf_bytes = build_cookbook_pdf("LeeresKochbuch", [], {})
    assert pdf_bytes.startswith(b"%PDF-")
    assert _count_pdf_pages(pdf_bytes) == 1
    corpus = _extract_pdf_text_corpus(pdf_bytes)
    assert "0 Rezepte" in corpus
    assert "LeeresKochbuch" in corpus


def test_stress_many_ingredients_and_corrupted_images() -> None:
    imgs = {
        "ok1": _make_image_bytes(600, 800),
        "ok2": _make_image_bytes(800, 600),
        "ok3": _make_image_bytes(700, 700),
        "bad": b"not-a-valid-image-at-all",
    }
    ings = [_make_ingredient(f"Zutat Nummer {i}", i * 15, "g", i) for i in range(1, 31)]
    steps = [
        _make_step(
            idx,
            f"Arbeitsschritt {idx}",
            "Ausführliche Beschreibung mit wichtigen Hinweisen zur Zubereitung.",
            duration_minutes=5,
            image_ids=["ok1", "ok2", "ok3", "ok1", "bad"] if idx == 1 else [],
        )
        for idx in range(1, 9)
    ]
    recipe = _make_recipe(
        title="Großes Festtagsmenü",
        cover_image_id="bad",
        ingredients=ings,
        steps=steps,
        equipment=["Großer Topf", "Backofen", "Schneidebrett"],
        ratings=[5, 4],
    )

    pdf_bytes = build_cookbook_pdf("TestKüche", [recipe], imgs)
    assert pdf_bytes.startswith(b"%PDF-")
    assert _count_pdf_pages(pdf_bytes) >= 3


def test_grouped_ingredients_and_steps_pdf() -> None:
    ings = [
        _make_ingredient("Dinkelmehl Type 630", 250, "g", 0, group_name="Für den Teig"),
        _make_ingredient("Butter", 120, "g", 1, group_name="Für den Teig"),
        _make_ingredient("Orangen", 2, "Stück", 2, group_name="Für die Füllung"),
        _make_ingredient("Kuvertüre Zartbitter", 150, "g", 3, group_name="Für die Glasur"),
    ]
    steps = [
        _make_step(1, "Teig kneten", "Alles verkneten.", duration_minutes=10, group_name="Teig"),
        _make_step(2, "Backen", "Im Ofen backen.", duration_minutes=30, group_name="Backen & Glasur"),
    ]
    recipe = _make_recipe(
        title="Gruppierter Orangenkuchen",
        ingredients=ings,
        steps=steps,
        equipment=["Backofen", "Springform"],
    )
    pdf_bytes = build_cookbook_pdf("GruppenKüche", [recipe], {})
    assert pdf_bytes.startswith(b"%PDF-")
    corpus = _extract_pdf_text_corpus(pdf_bytes).upper()
    assert "DEN TEIG" in corpus
    assert "DIE GLASUR" in corpus
    assert "BACKEN & GLASUR" in corpus


def test_interleaved_ingredient_groups_merged_and_sorted_pdf() -> None:
    ings = [
        _make_ingredient("Eier", 2, "Stück", 0, group_name="Für den Teig", category="dairy_eggs"),
        _make_ingredient("Zucker", 130, "g", 1, group_name=None, category="flour_baking"),
        _make_ingredient("Rapsöl", 100, "g", 2, group_name="Für den Teig", category="oils_sauces"),
        _make_ingredient("Zimt", 1.5, "TL", 3, group_name=None, category="spices_herbs"),
        _make_ingredient("Äpfel", 2, "Stück", 4, group_name="Für den Teig", category="produce"),
        _make_ingredient("Weizenmehl Type 405", 250, "g", 5, group_name="Für den Teig", category="flour_baking"),
    ]
    recipe = _make_recipe(
        title="Apfel-Zimt-Muffins",
        ingredients=ings,
        steps=[_make_step(1, "Backen", "Alles backen.")],
    )
    pdf_bytes = build_cookbook_pdf("MergeKüche", [recipe], {})
    assert pdf_bytes.startswith(b"%PDF-")
    corpus = _extract_pdf_text_corpus(pdf_bytes).upper()
    assert corpus.count("DEN TEIG") == 1
    assert corpus.count("WEITERE ZUTATEN") == 1
