from pathlib import Path

SQL_PATH = Path(__file__).resolve().parents[1] / "migrations" / "001_schema.sql"
TABLES = [
    "accounts", "routes", "route_paths", "vehicles",
    "trips", "vehicle_locations", "reports", "report_images",
]


def _sql() -> str:
    return SQL_PATH.read_text(encoding="utf-8").lower()


def test_creates_all_eight_tables():
    sql = _sql()
    for name in TABLES:
        assert f"create table {name} " in sql or f"create table {name}(" in sql, name


def test_enables_rls_on_every_table():
    sql = _sql()
    for name in TABLES:
        assert f"alter table {name} enable row level security" in sql, name


def test_no_policies():
    assert "create policy" not in _sql()


def test_has_required_indexes():
    sql = _sql()
    for fragment in ("lower(username)", "trips_one_running_per_vehicle",
                     "where status = 'running'", "(vehicle_id, recorded_at desc)"):
        assert fragment in sql, fragment


def test_creates_private_bucket():
    sql = _sql()
    start = sql.index("insert into storage.buckets")
    stmt = sql[start:sql.index(";", start)]
    assert "report-images" in stmt
    assert "false" in stmt


def test_retention_indexes_migration_only_creates_indexes():
    sql = (Path(__file__).resolve().parent.parent / "migrations" / "002_retention_indexes.sql").read_text(encoding="utf-8").lower()
    assert "vehicle_locations (recorded_at)" in sql
    assert "reports (closed_at)" in sql
    assert "if not exists" in sql
    for forbidden in ("drop ", "delete ", "truncate", "alter table"):
        assert forbidden not in sql, forbidden


def test_visitors_migration_text():
    sql = (Path(__file__).resolve().parent.parent / "migrations" / "003_daily_visitors.sql").read_text(encoding="utf-8").lower()
    for fragment in (
        "create table if not exists daily_visitors", "primary key (day, visitor_id)",
        "enable row level security", "create or replace function record_visit",
        "create or replace function visit_summary", "on conflict",
        "revoke execute on function record_visit(date, uuid) from public, anon, authenticated",
        "revoke execute on function visit_summary(date) from public, anon, authenticated",
        "grant execute on function record_visit(date, uuid) to service_role",
        "grant execute on function visit_summary(date) to service_role",
    ):
        assert fragment in sql, fragment
    for forbidden in ("create policy", "drop table", "delete from"):
        assert forbidden not in sql, forbidden


def test_admin_panel_migration_text():
    sql = (Path(__file__).resolve().parent.parent / "migrations" / "004_admin_panel.sql").read_text(encoding="utf-8").lower()
    for fragment in (
        "drop constraint if exists accounts_status_check", "check (status in ('pending', 'active', 'inactive'))",
        "add column if not exists status_note text", "add column if not exists status_changed_at timestamptz",
        "add column if not exists created_vehicle boolean not null default false",
        "create table if not exists admin_log", "create index if not exists admin_log_at_idx on admin_log (at desc)",
        "alter table admin_log enable row level security", "revoke all on admin_log from anon, authenticated",
    ):
        assert fragment in sql, fragment
    assert "create policy" not in sql


def test_vehicle_disable_migration_text():
    sql = (Path(__file__).resolve().parent.parent / "migrations" / "005_vehicle_disable.sql").read_text(encoding="utf-8").lower()
    for fragment in (
        "alter table vehicles", "add column if not exists disabled boolean not null default false",
        "add column if not exists disabled_at timestamptz",
    ):
        assert fragment in sql, fragment
    for forbidden in ("drop ", "truncate", "delete from", "update vehicles", "create policy"):
        assert forbidden not in sql, forbidden
