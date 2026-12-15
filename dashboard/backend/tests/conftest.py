from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from app.adapter import EngineAdapter
from app.main import create_app
from app.store import MemoryStore


@pytest.fixture(scope='module')
def demo_client(tmp_path_factory):
    root = tmp_path_factory.mktemp('artifacts')
    with TestClient(create_app(MemoryStore(), EngineAdapter(root), seed=True)) as c:
        yield c


@pytest.fixture
def empty_client(tmp_path: Path):
    with TestClient(create_app(MemoryStore(), EngineAdapter(tmp_path), seed=False)) as c:
        yield c
