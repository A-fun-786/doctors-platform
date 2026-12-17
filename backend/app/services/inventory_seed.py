"""Idempotent loader and seeder for the global inventory medicine & supply catalogue."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Mapping, Optional
import uuid

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.models.inventory import (
    INVENTORY_CATEGORIES,
    INVENTORY_UNITS,
    InventoryCatalogueItem,
)

DEFAULT_CATALOGUE_SEED_PATH = (
    Path(__file__).resolve().parent.parent / "data" / "inventory_catalogue_seed.json"
)


def build_catalogue_search_text(entry: Mapping[str, Any]) -> str:
    """Build normalized lowercase search text combining name, generic, brand, composition, and synonyms."""
    parts: list[str] = []
    for key in (
        "name",
        "generic_name",
        "brand",
        "composition",
        "strength",
        "formulation",
        "category",
        "catalogue_code",
    ):
        val = entry.get(key)
        if isinstance(val, str) and val.strip():
            parts.append(val.strip())

    synonyms = entry.get("synonyms")
    if isinstance(synonyms, (list, tuple)):
        for syn in synonyms:
            if isinstance(syn, str) and syn.strip():
                parts.append(syn.strip())

    return " ".join(" ".join(parts).lower().split())


def load_catalogue_seed_entries(
    seed_path: Optional[Path] = None,
) -> list[dict[str, Any]]:
    """Load and validate global inventory catalogue entries from JSON."""
    path = seed_path or DEFAULT_CATALOGUE_SEED_PATH
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise ValueError(f"Catalogue seed file {path} must contain a JSON array.")

    seen_codes: set[str] = set()
    validated: list[dict[str, Any]] = []
    for idx, item in enumerate(raw):
        if not isinstance(item, dict):
            raise ValueError(f"Catalogue seed entry at index {idx} must be a JSON object.")

        code = str(item.get("catalogue_code") or "").strip()
        name = str(item.get("name") or "").strip()
        category = str(item.get("category") or "").strip()
        default_unit = str(item.get("default_unit") or "").strip()

        if not code:
            raise ValueError(f"Catalogue seed entry at index {idx} is missing catalogue_code.")
        if code in seen_codes:
            raise ValueError(f"Duplicate catalogue_code '{code}' in {path}.")
        if not name:
            raise ValueError(f"Catalogue seed entry '{code}' is missing name.")
        if category not in INVENTORY_CATEGORIES:
            raise ValueError(
                f"Catalogue seed entry '{code}' has invalid category '{category}'. "
                f"Expected one of {INVENTORY_CATEGORIES}."
            )
        if default_unit not in INVENTORY_UNITS:
            raise ValueError(
                f"Catalogue seed entry '{code}' has invalid default_unit '{default_unit}'. "
                f"Expected one of {INVENTORY_UNITS}."
            )

        seen_codes.add(code)
        synonyms_raw = item.get("synonyms")
        synonyms = (
            [str(s).strip() for s in synonyms_raw if isinstance(s, str) and s.strip()]
            if isinstance(synonyms_raw, list)
            else None
        )

        normalized = {
            "catalogue_code": code,
            "name": name,
            "category": category,
            "default_unit": default_unit,
            "brand": (item.get("brand") or "").strip() or None,
            "generic_name": (item.get("generic_name") or "").strip() or None,
            "composition": (item.get("composition") or "").strip() or None,
            "strength": (item.get("strength") or "").strip() or None,
            "formulation": (item.get("formulation") or "").strip() or None,
            "synonyms": synonyms,
            "is_expiry_controlled": bool(item.get("is_expiry_controlled", True)),
            "description": (item.get("description") or "").strip() or None,
        }
        normalized["search_text"] = build_catalogue_search_text(normalized)
        validated.append(normalized)

    return validated


def seed_global_catalogue(
    db: Session,
    *,
    seed_path: Optional[Path] = None,
    commit: bool = True,
) -> dict[str, int]:
    """Idempotently seed `inventory_catalogue_items` keyed by `catalogue_code`."""
    entries = load_catalogue_seed_entries(seed_path=seed_path)
    existing_codes = set(
        db.scalars(select(InventoryCatalogueItem.catalogue_code)).all()
    )

    missing_rows = [
        {"id": uuid.uuid4(), **entry}
        for entry in entries
        if entry["catalogue_code"] not in existing_codes
    ]

    inserted = 0
    if missing_rows:
        dialect_name = db.get_bind().dialect.name if db.get_bind() is not None else ""
        # Chunk inserts (50 rows * ~14 params = 700 < SQLite's 999 bind limit)
        chunk_size = 50
        for start in range(0, len(missing_rows), chunk_size):
            chunk = missing_rows[start : start + chunk_size]
            if dialect_name == "postgresql":
                stmt = (
                    pg_insert(InventoryCatalogueItem)
                    .values(chunk)
                    .on_conflict_do_nothing(index_elements=["catalogue_code"])
                )
                result = db.execute(stmt)
                inserted += max(0, int(result.rowcount or 0))
            elif dialect_name == "sqlite":
                stmt = (
                    sqlite_insert(InventoryCatalogueItem)
                    .values(chunk)
                    .on_conflict_do_nothing(index_elements=["catalogue_code"])
                )
                result = db.execute(stmt)
                inserted += max(0, int(result.rowcount or 0))
            else:
                db.add_all([InventoryCatalogueItem(**row) for row in chunk])
                inserted += len(chunk)

    db.flush()
    if commit:
        db.commit()

    total = int(
        db.scalar(select(func.count()).select_from(InventoryCatalogueItem)) or 0
    )
    return {"inserted": inserted, "total": total}
