import collections
import json
import threading
import time
from pathlib import Path

import pytest
from fastapi import HTTPException

from backend.storage import Storage


@pytest.fixture
def storage(tmp_path):
    data_file = tmp_path / "runtime.json"
    vehicles = [{"id": f"V{i}", "route_id": "M", "status": "running"} for i in range(30)]
    data_file.write_text(json.dumps({"routes": [], "vehicles": vehicles, "drivers": []}), encoding="utf-8")
    return Storage(data_file)


def test_readers_and_a_writer_in_one_process_never_collide(storage):
    """Many request threads read while a driver heartbeat writes; on Windows the file swap used to break the readers."""
    errors = collections.Counter()
    stop = threading.Event()

    def writer():
        count = 0
        while not stop.is_set():
            try:
                data = storage._read_json()
                data["vehicles"][0]["n"] = count
                count += 1
                storage._write_json(data)
            except Exception as error:
                errors[f"write:{type(error).__name__}"] += 1
            time.sleep(0.002)

    def reader():
        while not stop.is_set():
            try:
                storage._read_json()
            except HTTPException as error:
                errors[f"read:HTTP{error.status_code}"] += 1
            except Exception as error:
                errors[f"read:{type(error).__name__}"] += 1

    threads = [threading.Thread(target=writer)] + [threading.Thread(target=reader) for _ in range(8)]
    for thread in threads:
        thread.start()
    time.sleep(3)
    stop.set()
    for thread in threads:
        thread.join()
    assert dict(errors) == {}
    assert len(json.loads(storage.data_file.read_text(encoding="utf-8"))["vehicles"]) == 30


def test_a_read_retries_when_the_file_is_briefly_locked(storage, monkeypatch):
    real = Path.read_text
    attempts = {"count": 0}

    def flaky(self, *args, **kwargs):
        if self == storage.data_file and attempts["count"] < 2:
            attempts["count"] += 1
            raise PermissionError("file is being replaced")
        return real(self, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", flaky)
    assert len(storage._read_json()["vehicles"]) == 30
    assert attempts["count"] == 2


def test_a_read_that_stays_locked_gives_up_with_a_clear_error(storage, monkeypatch):
    def always_locked(self, *args, **kwargs):
        raise PermissionError("locked by another program")

    monkeypatch.setattr(Path, "read_text", always_locked)
    with pytest.raises(HTTPException) as caught:
        storage._read_json()
    assert caught.value.status_code == 503


def test_an_invalid_file_is_still_a_500(storage):
    storage.data_file.write_text("{not json", encoding="utf-8")
    with pytest.raises(HTTPException) as caught:
        storage._read_json()
    assert caught.value.status_code == 500


# ---------- Supabase client connection ----------

def test_http1_copy_keeps_the_endpoint_headers_and_timeout_but_drops_http2():
    import httpx

    from backend.storage import http1_copy

    original = httpx.Client(base_url="https://example.supabase.co/rest/v1", headers={"apikey": "k"}, timeout=7, http2=True)
    copy = http1_copy(original)
    assert str(copy.base_url).rstrip("/") == "https://example.supabase.co/rest/v1"
    assert copy.headers["apikey"] == "k"
    assert copy.timeout == original.timeout
    assert copy._transport._pool._http2 is False
    assert original._transport._pool._http2 is True
    assert copy is not original


def test_use_http1_replaces_the_sessions_of_the_postgrest_and_storage_clients():
    import httpx

    from backend.storage import use_http1

    def session():
        return httpx.Client(base_url="https://example.supabase.co", headers={"apikey": "k"}, http2=True)

    class Service:
        pass

    class Fake:
        pass

    fake = Fake()
    fake.postgrest = Service()
    fake.postgrest.session = session()
    fake.storage = Service()
    fake.storage.session = session()
    fake.storage._client = session()
    use_http1(fake)
    for client in (fake.postgrest.session, fake.storage.session, fake.storage._client):
        assert client._transport._pool._http2 is False


def test_use_http1_survives_a_client_it_does_not_understand():
    from backend.storage import use_http1

    class Odd:
        postgrest = object()  # no session attribute at all

        @property
        def storage(self):
            raise RuntimeError("storage unavailable")

    use_http1(Odd())  # must not raise; the app keeps working on the default connection
