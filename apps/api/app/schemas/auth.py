import re
from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator

UserRoleLiteral = Literal["student", "faculty", "admin"]

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_email(value: str) -> str:
    value = (value or "").strip().lower()
    if not _EMAIL_RE.match(value):
        raise ValueError("A valid email address is required.")
    return value


class StudentRegisterRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., max_length=200)
    password: str = Field(..., min_length=8, max_length=128)
    student_number: Optional[str] = Field(default=None, max_length=60)

    _norm_email = field_validator("email")(_validate_email)


class LoginRequest(BaseModel):
    email: str = Field(..., max_length=200)
    password: str = Field(..., min_length=1, max_length=128)

    _norm_email = field_validator("email")(_validate_email)


class UserResponse(BaseModel):
    id: str
    name: str
    email: str
    role: UserRoleLiteral
    status: str
    university_id: Optional[str] = None
    university_name: Optional[str] = None
    student_number: Optional[str] = None
    department: Optional[str] = None
    created_at: datetime
    activated_at: Optional[datetime] = None
    last_login_at: Optional[datetime] = None


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


class UniversityResponse(BaseModel):
    id: str
    name: str
    domain: Optional[str] = None


class ActivateAccountRequest(BaseModel):
    activation_token: str = Field(..., min_length=6, max_length=200)
    name: str = Field(..., min_length=2, max_length=120)
    password: str = Field(..., min_length=8, max_length=128)
    email: Optional[str] = Field(default=None, max_length=200)
    department: Optional[str] = Field(default=None, max_length=120)

    @field_validator("email")
    @classmethod
    def _check_optional_email(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value == "":
            return None
        return _validate_email(value)


class InvitationCreateRequest(BaseModel):
    university_id: Optional[str] = None
    role: Literal["faculty", "admin"] = "faculty"
    email: Optional[str] = Field(default=None, max_length=200)
    name: Optional[str] = Field(default=None, max_length=120)
    department: Optional[str] = Field(default=None, max_length=120)

    @field_validator("email")
    @classmethod
    def _check_optional_email(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value == "":
            return None
        return _validate_email(value)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class ProfileUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    student_number: Optional[str] = Field(default=None, max_length=60)
    department: Optional[str] = Field(default=None, max_length=120)


class MessageResponse(BaseModel):
    message: str
