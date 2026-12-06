from typing import Generic, Optional, Type, TypeVar
import uuid
from sqlalchemy.orm import Session

ModelType = TypeVar("ModelType")


def escape_ilike(term: str, escape_char: str = "\\") -> str:
    """
    Escape SQL LIKE/ILIKE wildcard characters (%, _, and escape_char)
    so user search input is treated as literal characters.
    """
    return (
        term.replace(escape_char, escape_char + escape_char)
        .replace("%", escape_char + "%")
        .replace("_", escape_char + "_")
    )


class BaseRepository(Generic[ModelType]):
    """Generic repository encapsulating common SQLAlchemy persistence operations."""

    def __init__(self, db: Session, model: Type[ModelType]) -> None:
        self.db = db
        self.model = model

    def get_by_id(self, entity_id: uuid.UUID) -> Optional[ModelType]:
        """Fetch an entity by its primary key UUID."""
        return self.db.get(self.model, entity_id)

    def add(self, entity: ModelType) -> ModelType:
        """Stage a new entity in the current session."""
        self.db.add(entity)
        return entity

    def delete(self, entity: ModelType) -> None:
        """Stage an entity for deletion in the current session."""
        self.db.delete(entity)

    def flush(self) -> None:
        """Flush pending session changes to the database without committing."""
        self.db.flush()
