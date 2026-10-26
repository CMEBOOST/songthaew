import os
import shutil
from pathlib import Path

# Must be set before backend.main is imported: empty values stop load_dotenv from overriding
# them and make Storage use the JSON file instead of Supabase.
os.environ["SUPABASE_URL"] = ""
os.environ["SUPABASE_SERVICE_ROLE_KEY"] = ""
os.environ["JWT_SECRET"] = "test-secret-test-secret-test-secret"

import pytest
from fastapi.testclient import TestClient

from backend import auth, main
from backend.storage import Storage

SEED_DATA = Path(main.__file__).resolve().parent / "data" / "seed.json"


@pytest.fixture(autouse=True)
def fresh_account_cache():
    # Account checks are cached per process; a cached answer must never leak from one test into the next.
    auth.clear_account_cache()
    yield
    auth.clear_account_cache()


@pytest.fixture
def client(tmp_path, monkeypatch):
    tmp_file = tmp_path / "data.json"
    shutil.copyfile(SEED_DATA, tmp_file)
    monkeypatch.setattr(main, "storage", Storage(tmp_file))
    for limiter in (main.login_failures_by_user, main.login_failures_by_ip, main.registrations_by_ip, main.reports_by_ip, main.visits_by_ip):
        limiter.hits.clear()
    return TestClient(main.app)


@pytest.fixture
def token():
    def make(vehicle_id="M-01"):
        driver_id = "driver-demo" if vehicle_id == "M-01" else f"driver-{vehicle_id}"
        return {"Authorization": f"Bearer {main.create_access_token(driver_id, vehicle_id)}"}

    return make
