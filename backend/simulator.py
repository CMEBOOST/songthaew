from __future__ import annotations

import argparse
import asyncio
from datetime import datetime
import json
import math
from pathlib import Path
import random
import sys
from typing import Any

# Reconfigure stdout/stderr for UTF-8 on Windows
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

import dotenv
ROOT = Path(__file__).resolve().parent.parent
dotenv.load_dotenv(ROOT / "backend" / ".env")

import httpx  # noqa: E402
from backend.geometry import ROUTES_DIR  # noqa: E402


METERS_PER_DEGREE = 111320.0

ROUTE_FILES: dict[str, dict[str, Any]] = {
    "M": {
        "name": "สาย ม.แดง (ม.อุบล - ศาลหลักเมือง)",
        "outbound": "route-mor-daeng-outbound.geojson",
        "inbound": "route-mor-daeng-inbound.geojson",
        "default_vehicle": "M-01",
    },
    "7": {
        "name": "สาย 7 (ศาลหลักเมือง - สวนวนารมย์)",
        "outbound": "route-7-outbound.geojson",
        "inbound": None,  # Route 7 is outbound-only; inbound reverses outbound
        "default_vehicle": "7-01",
    },
    "3": {
        "name": "สาย 3 (ดงอู่ผึ้ง - สนามบิน)",
        "outbound": "route-3-outbound.geojson",
        "inbound": "route-3-inbound.geojson",
        "default_vehicle": "3-01",
    },
}

VEHICLE_TO_ROUTE: dict[str, str] = {
    "M-01": "M",
    "M-02": "M",
    "7-01": "7",
    "7-02": "7",
    "3-01": "3",
    "3-02": "3",
}

# Known demo driver credentials for automated login across JSON & Supabase modes
DEFAULT_CREDENTIALS: list[tuple[str, str]] = [
    ("somchai", "1234"),
    ("driver001", "1234"),
    ("driver002", "1234"),
    ("driver", "1234"),
]


def load_coordinates(geojson_filename: str) -> list[tuple[float, float]]:
    path = ROUTES_DIR / geojson_filename
    if not path.is_file():
        raise FileNotFoundError(f"Route file not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    raw = data.get("geometry", {}).get("coordinates") or data["features"][0]["geometry"]["coordinates"]
    # GeoJSON is [lon, lat], convert to (lat, lon)
    return [(float(c[1]), float(c[0])) for c in raw]


def segment_meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    mx = METERS_PER_DEGREE * math.cos(math.radians(a[0]))
    return math.hypot((b[1] - a[1]) * mx, (b[0] - a[0]) * METERS_PER_DEGREE)


def path_length_meters(points: list[tuple[float, float]]) -> float:
    return sum(segment_meters(points[i - 1], points[i]) for i in range(1, len(points)))


def interpolate_by_meters(points: list[tuple[float, float]], target_meters: float) -> tuple[float, float]:
    if len(points) < 2:
        return points[0]
    remaining = max(0.0, target_meters)
    for i in range(1, len(points)):
        length = segment_meters(points[i - 1], points[i])
        if remaining <= length or i == len(points) - 1:
            ratio = 0.0 if length == 0 else min(1.0, max(0.0, remaining / length))
            lat = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * ratio
            lon = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * ratio
            return lat, lon
        remaining -= length
    return points[-1]


async def obtain_token_for_vehicle(
    client: httpx.AsyncClient,
    api_url: str,
    vehicle_id: str,
    username: str | None = None,
    pin: str | None = None,
) -> str | None:
    """Log in via POST /api/auth/driver to obtain a real valid JWT from the backend."""
    candidates = [(username, pin)] if username and pin else DEFAULT_CREDENTIALS

    for u, p in candidates:
        if not u or not p:
            continue
        try:
            res = await client.post(f"{api_url}/api/auth/driver", json={"username": u, "pin": p})
            if res.status_code == 200:
                data = res.json()
                claimed_vid = data.get("vehicle_id")
                # If vehicle matches or this is our requested candidate
                if claimed_vid and claimed_vid.lower() == vehicle_id.lower():
                    return data["access_token"]
                # In case credentials match but vid is different, record token
                if username and pin:
                    return data.get("access_token")
        except Exception:
            pass

    # Fallback: check if we can log in with vehicle_id as username or similar
    for u, p in candidates:
        if not u or not p:
            continue
        try:
            res = await client.post(f"{api_url}/api/auth/driver", json={"username": u, "pin": p})
            if res.status_code == 200:
                return res.json().get("access_token")
        except Exception:
            pass

    return None


class VehicleSimulator:
    def __init__(
        self,
        vehicle_id: str,
        route_id: str,
        client: httpx.AsyncClient,
        api_url: str,
        token: str,
        speed_kmh: float = 30.0,
        interval: float = 2.0,
        start_progress: float = 0.0,
    ) -> None:
        self.vehicle_id = vehicle_id
        self.route_id = route_id
        self.client = client
        self.api_url = api_url.rstrip("/")
        self.token = token
        self.speed_kmh = speed_kmh
        self.interval = interval
        self.running = False

        # Load geometries
        route_config = ROUTE_FILES[route_id]
        self.outbound_pts = load_coordinates(str(route_config["outbound"]))
        if route_config["inbound"]:
            self.inbound_pts = load_coordinates(str(route_config["inbound"]))
        else:
            self.inbound_pts = list(reversed(self.outbound_pts))

        self.outbound_length = path_length_meters(self.outbound_pts)
        self.inbound_length = path_length_meters(self.inbound_pts)

        # Set initial leg and distance
        self.direction = "outbound"
        self.current_pts = self.outbound_pts
        self.current_length = self.outbound_length
        self.current_meters = self.current_length * max(0.0, min(0.99, start_progress))

    async def step(self) -> dict[str, Any] | None:
        step_distance = (self.speed_kmh * 1000.0 / 3600.0) * self.interval
        self.current_meters += step_distance

        # Switch legs when reaching the end
        if self.current_meters >= self.current_length:
            if self.direction == "outbound":
                self.direction = "inbound"
                self.current_pts = self.inbound_pts
                self.current_length = self.inbound_length
            else:
                self.direction = "outbound"
                self.current_pts = self.outbound_pts
                self.current_length = self.outbound_length
            self.current_meters = 0.0
            print(f"[{datetime.now().strftime('%H:%M:%S')}] [{self.vehicle_id}] 🔄 ถึงปลายทางแล้ว สลับทิศทางเป็น '{self.direction}'")

        lat, lon = interpolate_by_meters(self.current_pts, self.current_meters)
        # Small natural GPS jitter (~1-2m)
        lat += random.uniform(-0.000015, 0.000015)
        lon += random.uniform(-0.000015, 0.000015)
        accuracy = round(random.uniform(5.0, 10.0), 1)

        payload = {
            "latitude": round(lat, 6),
            "longitude": round(lon, 6),
            "accuracy": accuracy,
        }

        url = f"{self.api_url}/api/vehicles/{self.vehicle_id}/location"
        headers = {"Authorization": f"Bearer {self.token}"}

        try:
            response = await self.client.post(url, json=payload, headers=headers)
            time_str = datetime.now().strftime("%H:%M:%S")
            progress_pct = (self.current_meters / self.current_length) * 100.0

            if response.status_code == 200:
                data = response.json()
                detected_dir = data.get("direction", self.direction)
                print(
                    f"[{time_str}] [{self.vehicle_id}] 🚐 {lat:.6f}, {lon:.6f} "
                    f"| {self.speed_kmh:.0f} km/h | {detected_dir} ({progress_pct:.1f}%) | HTTP 200 OK"
                )
                return data
            elif response.status_code == 409:
                print(f"[{time_str}] [{self.vehicle_id}] ⚠️ รถถูกปิดใช้งาน (Disabled by Admin) - HTTP 409")
                return None
            else:
                print(f"[{time_str}] [{self.vehicle_id}] ❌ ส่งพิกัดล้มเหลว HTTP {response.status_code}: {response.text}")
                return None
        except Exception as error:
            time_str = datetime.now().strftime("%H:%M:%S")
            print(f"[{time_str}] [{self.vehicle_id}] ❌ Network error: {error}")
            return None

    async def run(self) -> None:
        self.running = True
        print(f"🚀 เริ่มส่งพิกัดรถ [{self.vehicle_id}] สาย {self.route_id} ความเร็ว {self.speed_kmh} km/h (ส่งทุก {self.interval}s)")
        try:
            while self.running:
                await self.step()
                await asyncio.sleep(self.interval)
        except asyncio.CancelledError:
            pass

    async def stop(self) -> None:
        self.running = False
        try:
            url = f"{self.api_url}/api/vehicles/{self.vehicle_id}/status"
            headers = {"Authorization": f"Bearer {self.token}"}
            await self.client.post(url, json={"status": "offline"}, headers=headers)
            print(f"🛑 รถ [{self.vehicle_id}] หยุดวิ่งและตั้งสถานะเป็น 'offline' เรียบร้อย")
        except Exception:
            pass


async def main() -> None:
    parser = argparse.ArgumentParser(description="Real GPS POST Route Simulator for Songthaew Ubon Live")
    parser.add_argument(
        "--vehicle", "-v",
        type=str,
        default="M-01",
        help="Vehicle ID to simulate (e.g. M-01, 7-01, 3-01). Default: M-01",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="Simulate 3 vehicles simultaneously across all routes (M-01, 7-01, 3-01)",
    )
    parser.add_argument(
        "--speed", "-s",
        type=float,
        default=35.0,
        help="Speed in km/h (default: 35.0)",
    )
    parser.add_argument(
        "--interval", "-i",
        type=float,
        default=2.0,
        help="GPS update interval in seconds (default: 2.0)",
    )
    parser.add_argument(
        "--url",
        type=str,
        default="http://127.0.0.1:8001",
        help="Backend API base URL (default: http://127.0.0.1:8001)",
    )
    parser.add_argument(
        "--username", "-u",
        type=str,
        default=None,
        help="Driver username for login (optional)",
    )
    parser.add_argument(
        "--pin", "-p",
        type=str,
        default=None,
        help="Driver PIN for login (optional)",
    )
    args = parser.parse_args()

    api_url = args.url.rstrip("/")

    # Check backend availability first
    async with httpx.AsyncClient(timeout=5.0) as client:
        try:
            health = await client.get(f"{api_url}/api/health")
            if health.status_code != 200:
                print(f"❌ Backend ที่ {api_url} ตอบกลับ HTTP {health.status_code}")
                return
        except Exception as error:
            print(f"❌ ไม่สามารถเชื่อมต่อกับ Backend ที่ {api_url} ได้: {error}")
            print("กรุณาเปิด Backend ก่อนรัน simulator เช่น:")
            print("  .venv\\Scripts\\python.exe -m uvicorn backend.main:app --port 8001")
            return

    # Choose vehicles to simulate
    if args.all:
        targets = [
            ("M-01", "M", 0.05, "somchai", "1234"),
            ("7-01", "7", 0.30, "driver001", "1234"),
            ("3-01", "3", 0.60, "driver002", "1234"),
        ]
    else:
        v_id = args.vehicle.strip()
        route_id = VEHICLE_TO_ROUTE.get(v_id)
        if not route_id:
            prefix = v_id.split("-")[0].upper()
            route_id = prefix if prefix in ROUTE_FILES else "M"
        targets = [(v_id, route_id, 0.0, args.username, args.pin)]

    print("=" * 68)
    print("🚌 Songthaew Ubon Live — Real GPS Route Simulator")
    print("=" * 68)
    print(f"Target URL: {api_url}")
    print(f"Speed:      {args.speed} km/h")
    print(f"Interval:   {args.interval} seconds")
    print(f"Vehicles:   {', '.join(t[0] for t in targets)}")
    print("กด Ctrl + C เพื่อหยุดการจำลองและตั้งสถานะเป็น offline")
    print("=" * 68)

    async with httpx.AsyncClient(timeout=10.0) as client:
        simulators: list[VehicleSimulator] = []
        for vid, rid, start_p, uname, upin in targets:
            token = await obtain_token_for_vehicle(client, api_url, vid, uname, upin)
            if not token:
                print(f"❌ ไม่สามารถรับ Token สำหรับรถ [{vid}] ได้ กรุณาตรวจสอบว่ามีบัญชีคนขับที่ผูกกับรถคันนี้")
                continue
            sim = VehicleSimulator(
                vehicle_id=vid,
                route_id=rid,
                client=client,
                api_url=api_url,
                token=token,
                speed_kmh=args.speed,
                interval=args.interval,
                start_progress=start_p,
            )
            simulators.append(sim)

        if not simulators:
            print("❌ ไม่มีรถที่พร้อมจำลอง ออกจากโปรแกรม")
            return

        tasks = [asyncio.create_task(s.run()) for s in simulators]

        try:
            await asyncio.gather(*tasks)
        except (KeyboardInterrupt, asyncio.CancelledError):
            print("\n🛑 ตรวจพบการยกเลิก กำลังหยุดรถทั้งหมด...")
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*[s.stop() for s in simulators], return_exceptions=True)
            print("✨ ออกจากโปรแกรมเรียบร้อย")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
