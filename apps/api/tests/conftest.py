import sys
from pathlib import Path
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from mongomock_motor import AsyncMongoMockClient

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from app.core import database as db_module
from app.core.config import get_settings
from app.main import app
from app.services.auth_service import ensure_indexes, seed_defaults


@pytest_asyncio.fixture
async def mock_db():
    client = AsyncMongoMockClient()
    db_module.db_manager.client = client
    db_module.db_manager.db = client["veritas_test"]
    await ensure_indexes(db_module.db_manager.db)
    await seed_defaults(db_module.db_manager.db)
    yield db_module.db_manager.db
    client.close()
    db_module.db_manager.client = None
    db_module.db_manager.db = None


@pytest_asyncio.fixture
async def client(mock_db):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


def auth_header(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest_asyncio.fixture
async def admin_token(client) -> str:
    settings = get_settings()
    resp = await client.post(
        "/auth/login",
        json={"email": settings.ADMIN_EMAIL, "password": settings.ADMIN_PASSWORD},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


@pytest_asyncio.fixture
async def admin_headers(admin_token) -> dict:
    return auth_header(admin_token)


@pytest_asyncio.fixture
async def faculty_token(client) -> str:
    settings = get_settings()
    resp = await client.post(
        "/auth/activate",
        json={
            "activation_token": settings.FACULTY_INVITE_TOKEN,
            "name": "Dr. Faculty Member",
            "email": "faculty.member@university.edu",
            "password": "Faculty@12345",
            "department": "Computer Science",
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["access_token"]


@pytest_asyncio.fixture
async def faculty_headers(faculty_token) -> dict:
    return auth_header(faculty_token)


@pytest_asyncio.fixture
async def student_token(client) -> str:
    resp = await client.post(
        "/auth/register",
        json={
            "name": "Sam Student",
            "email": "sam.student@university.edu",
            "password": "Student@12345",
            "student_number": "S-1001",
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["access_token"]


@pytest_asyncio.fixture
async def student_headers(student_token) -> dict:
    return auth_header(student_token)
