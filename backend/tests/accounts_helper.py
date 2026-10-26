"""Accounts and tokens for tests that run the API against the fake Supabase client."""
from backend import main

ADMIN_ID = "00000000-0000-4000-8000-0000000000a1"
DRIVER_ID = "00000000-0000-4000-8000-0000000000d1"


def add_account(client, account_id, role="driver", status="active", vehicle_id=None):
    client.tables.setdefault("accounts", []).append(
        {"id": account_id, "username": f"user-{account_id[-4:]}", "role": role, "status": status, "pin_hash": "x"}
    )
    if vehicle_id:
        vehicles = client.tables.setdefault("vehicles", [])
        row = next((item for item in vehicles if item["id"] == vehicle_id), None)
        if row is None:
            row = {"id": vehicle_id, "route_id": "M", "direction": "outbound", "status": "offline"}
            vehicles.append(row)
        row["account_id"] = account_id


def bearer(account_id, vehicle_id=None, role="driver"):
    return {"Authorization": "Bearer " + main.create_access_token(account_id, vehicle_id, role=role)}
