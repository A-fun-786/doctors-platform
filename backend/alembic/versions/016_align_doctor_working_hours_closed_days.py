"""016_align_doctor_working_hours_closed_days

Revision ID: 016_align_doctor_working_hours_closed_days
Revises: 015_staff_case_insensitive_unique_indexes
Create Date: 2026-11-26 15:08:00.000000

Forward migration to align existing doctor working_hours.closed_days:
- Replaces legacy default [0] (from 009) with [] so Sunday appointments are
  permitted by default, while preserving intentional Saturday [6] and other
  custom weekly closed_days under JS getDay() (0=Sun..6=Sat) indexing.
"""
import json
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "016_align_doctor_working_hours_closed_days"
down_revision: Union[str, None] = "015_staff_case_insensitive_unique_indexes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


_BATCH_SIZE = 500


def _rewrite_closed_days(target_from: tuple[list[int], ...], target_to: list[int]) -> None:
    conn = op.get_bind()
    dialect_name = op.get_context().dialect.name

    if dialect_name == "postgresql":
        to_json = json.dumps(list(target_to))
        pg_sql = sa.text(
            """
            UPDATE doctors
            SET working_hours = jsonb_set(
                working_hours::jsonb,
                '{closed_days}',
                CAST(:to_json AS jsonb),
                true
            )::json
            WHERE working_hours IS NOT NULL
              AND working_hours::jsonb -> 'closed_days' = CAST(:from_json AS jsonb)
            """
        )
        for from_days in target_from:
            conn.execute(
                pg_sql,
                {"from_json": json.dumps(from_days), "to_json": to_json},
            )
        return

    update_sql = sa.text("UPDATE doctors SET working_hours = :val WHERE id = :doc_id")
    result = conn.execution_options(stream_results=True).execute(
        sa.text("SELECT id, working_hours FROM doctors WHERE working_hours IS NOT NULL")
    )
    try:
        while True:
            rows = result.fetchmany(_BATCH_SIZE)
            if not rows:
                break
            batch_updates: list[dict[str, object]] = []
            for doc_id, raw_wh in rows:
                wh = json.loads(raw_wh) if isinstance(raw_wh, str) else raw_wh
                if not isinstance(wh, dict):
                    continue
                if wh.get("closed_days") in target_from:
                    updated = dict(wh)
                    updated["closed_days"] = list(target_to)
                    batch_updates.append({"val": json.dumps(updated), "doc_id": doc_id})
            if batch_updates:
                conn.execute(update_sql, batch_updates)
    finally:
        result.close()


def upgrade() -> None:
    _rewrite_closed_days(([0],), [])


def downgrade() -> None:
    # Intentional no-op: cannot safely distinguish migrated legacy [0] rows
    # from doctors who explicitly configured [] (open 7 days).
    pass
