from bson import ObjectId
from fastapi import HTTPException, status


def parse_object_id(value: str, label: str = "id") -> ObjectId:
    if not ObjectId.is_valid(value):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {label} format: '{value}'",
        )
    return ObjectId(value)


def serialize_doc(doc: dict) -> dict:
    if doc is None:
        return {}
    out = dict(doc)
    if "_id" in out:
        out["id"] = str(out.pop("_id"))
    for key, val in list(out.items()):
        if isinstance(val, ObjectId):
            out[key] = str(val)
    return out
