from __future__ import annotations

import hashlib
import asyncio
import math
import random
import time
from collections import deque
from dataclasses import dataclass
from threading import Lock
from typing import Any

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware


@dataclass
class Port:
    code: str
    name: str
    lon: float
    lat: float
    geofence: list[tuple[float, float]]


@dataclass
class Vessel:
    mmsi: int
    name: str
    lon: float
    lat: float
    heading: float
    speed: float
    status_code: int
    destination: str
    eta: int
    history: deque[dict[str, float]]


STATUS_TEXT = {
    1: "under_way",
    3: "restricted_maneuverability",
    5: "moored_or_anchored",
}

PORTS: list[Port] = [
    Port(
        code="CNSHA",
        name="Shanghai",
        lon=121.47,
        lat=31.23,
        geofence=[(121.2, 31.05), (121.76, 31.05), (121.76, 31.45), (121.2, 31.45)],
    ),
    Port(
        code="CNNGB",
        name="Ningbo-Zhoushan",
        lon=121.55,
        lat=29.88,
        geofence=[(121.3, 29.72), (121.82, 29.72), (121.82, 30.05), (121.3, 30.05)],
    ),
    Port(
        code="CNSZX",
        name="Shenzhen",
        lon=114.1,
        lat=22.55,
        geofence=[(113.82, 22.35), (114.36, 22.35), (114.36, 22.72), (113.82, 22.72)],
    ),
    Port(
        code="SGSIN",
        name="Singapore",
        lon=103.81,
        lat=1.35,
        geofence=[(103.63, 1.2), (104.0, 1.2), (104.0, 1.48), (103.63, 1.48)],
    ),
    Port(
        code="NLRTM",
        name="Rotterdam",
        lon=4.48,
        lat=51.92,
        geofence=[(4.2, 51.76), (4.8, 51.76), (4.8, 52.1), (4.2, 52.1)],
    ),
    Port(
        code="USLAX",
        name="Los Angeles",
        lon=-118.26,
        lat=33.74,
        geofence=[(-118.4, 33.62), (-118.08, 33.62), (-118.08, 33.84), (-118.4, 33.84)],
    ),
    Port(
        code="AEJEA",
        name="Jebel Ali",
        lon=55.06,
        lat=25.01,
        geofence=[(54.86, 24.86), (55.26, 24.86), (55.26, 25.14), (54.86, 25.14)],
    ),
]

LANES = [
    ((121.47, 31.23), (103.81, 1.35)),
    ((121.55, 29.88), (103.81, 1.35)),
    ((114.1, 22.55), (103.81, 1.35)),
    ((103.81, 1.35), (55.06, 25.01)),
    ((55.06, 25.01), (4.48, 51.92)),
    ((4.48, 51.92), (-118.26, 33.74)),
    ((-118.26, 33.74), (121.47, 31.23)),
]


def point_in_polygon(lon: float, lat: float, polygon: list[tuple[float, float]]) -> bool:
    inside = False
    j = len(polygon) - 1
    for i in range(len(polygon)):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        crossing = (yi > lat) != (yj > lat)
        if crossing:
            slope_x = (xj - xi) * (lat - yi) / ((yj - yi) + 1e-12) + xi
            if lon < slope_x:
                inside = not inside
        j = i
    return inside


class MockWorld:
    def __init__(self, vessel_count: int = 1200) -> None:
        self.lock = Lock()
        self.last_ts = time.time()
        self.delay_alarm = 0
        self.off_route_alarm = 0
        self.vessels: dict[int, Vessel] = {}
        self._init_vessels(vessel_count)

    def _init_vessels(self, vessel_count: int) -> None:
        base_mmsi = 413000000
        for i in range(vessel_count):
            lane = LANES[i % len(LANES)]
            (start_lon, start_lat), (end_lon, end_lat) = lane
            ratio = random.random()
            lon = start_lon + (end_lon - start_lon) * ratio + random.uniform(-0.4, 0.4)
            lat = start_lat + (end_lat - start_lat) * ratio + random.uniform(-0.25, 0.25)
            heading = (math.degrees(math.atan2(end_lon - start_lon, end_lat - start_lat)) + 360) % 360
            speed = max(0.0, random.gauss(12.5, 3.2))
            status = 1 if speed > 1.0 else 5
            destination = PORTS[(i + 1) % len(PORTS)].code
            eta = int(time.time()) + random.randint(10 * 3600, 6 * 24 * 3600)

            history: deque[dict[str, float]] = deque(maxlen=7 * 24 * 60)
            now = int(time.time())
            history.append({"ts": now, "lon": lon, "lat": lat, "heading": heading, "speed": speed})

            mmsi = base_mmsi + i
            self.vessels[mmsi] = Vessel(
                mmsi=mmsi,
                name=f"MV-{mmsi}",
                lon=lon,
                lat=lat,
                heading=heading,
                speed=speed,
                status_code=status,
                destination=destination,
                eta=eta,
                history=history,
            )

    def _step(self, dt_sec: float) -> None:
        now = int(time.time())
        self.delay_alarm = 0
        self.off_route_alarm = 0

        for vessel in self.vessels.values():
            jitter = random.uniform(-6.0, 6.0)
            vessel.heading = (vessel.heading + jitter * dt_sec * 0.25) % 360
            vessel.speed = max(0.0, vessel.speed + random.uniform(-0.35, 0.35) * dt_sec)

            if vessel.speed < 0.8:
                vessel.status_code = 5
            elif vessel.speed < 4.0:
                vessel.status_code = 3
            else:
                vessel.status_code = 1

            distance_nm = vessel.speed * (dt_sec / 3600.0)
            distance_deg = distance_nm / 60.0
            rad = math.radians(vessel.heading)
            vessel.lat += math.cos(rad) * distance_deg
            cos_lat = math.cos(math.radians(vessel.lat))
            lon_factor = max(0.3, abs(cos_lat))
            vessel.lon += math.sin(rad) * distance_deg / lon_factor

            if vessel.lat > 85:
                vessel.lat = 85
                vessel.heading = (180 - vessel.heading) % 360
            elif vessel.lat < -85:
                vessel.lat = -85
                vessel.heading = (180 - vessel.heading) % 360

            if vessel.lon > 180:
                vessel.lon -= 360
            elif vessel.lon < -180:
                vessel.lon += 360

            if random.random() < 0.008 * dt_sec:
                vessel.eta += int(random.uniform(5, 45) * 60)
            if random.random() < 0.003 * dt_sec:
                self.off_route_alarm += 1
            if vessel.eta - now > 48 * 3600:
                self.delay_alarm += 1

            vessel.history.append(
                {
                    "ts": now,
                    "lon": vessel.lon,
                    "lat": vessel.lat,
                    "heading": vessel.heading,
                    "speed": vessel.speed,
                }
            )

    def advance(self) -> None:
        with self.lock:
            now = time.time()
            dt = max(0.0, now - self.last_ts)
            if dt < 0.4:
                return
            self._step(min(dt, 2.0))
            self.last_ts = now

    def snapshot_updates(self) -> dict[str, Any]:
        self.advance()
        ts = int(time.time())
        with self.lock:
            updates = [
                [v.mmsi, round(v.lat, 5), round(v.lon, 5), round(v.heading, 1), round(v.speed, 2), v.status_code]
                for v in self.vessels.values()
            ]
        return {"ts": ts, "updates": updates}

    def get_vessel(self, mmsi: int) -> Vessel | None:
        self.advance()
        return self.vessels.get(mmsi)

    def get_track(self, mmsi: int, hours: int) -> list[dict[str, float]]:
        vessel = self.get_vessel(mmsi)
        if not vessel:
            raise HTTPException(status_code=404, detail="vessel not found")
        cutoff = int(time.time()) - hours * 3600
        return [point for point in vessel.history if point["ts"] >= cutoff]

    def build_port_stats(self) -> list[dict[str, Any]]:
        self.advance()
        result: list[dict[str, Any]] = []
        now = int(time.time())
        for port in PORTS:
            throughput = int(max(7000, random.gauss(30000, 12000)))
            congestion = min(1.0, throughput / 50000.0)
            color = [int(255 * congestion), int(255 * (1 - congestion)), 40]

            anchored = 0
            for vessel in self.vessels.values():
                if point_in_polygon(vessel.lon, vessel.lat, port.geofence):
                    anchored += 1

            result.append(
                {
                    "code": port.code,
                    "name": port.name,
                    "coords": [port.lon, port.lat],
                    "metrics": {
                        "throughput": throughput,
                        "color": color,
                        "anchored_vessels": anchored,
                        "timestamp": now,
                    },
                    "geofence": [[lon, lat] for lon, lat in port.geofence],
                }
            )
        return result

    def kpi(self) -> dict[str, int]:
        self.advance()
        port_stats = self.build_port_stats()
        total_throughput = sum(item["metrics"]["throughput"] for item in port_stats)
        return {
            "vessels_in_transit": len(self.vessels),
            "daily_total_throughput_teu": total_throughput,
            "delay_alarm_count": self.delay_alarm,
            "off_route_alarm_count": self.off_route_alarm,
            "alarm_total": self.delay_alarm + self.off_route_alarm,
        }

    def od_flows(self) -> list[dict[str, Any]]:
        self.advance()
        flows: list[dict[str, Any]] = []
        for i, source in enumerate(PORTS):
            for target in PORTS[i + 1 :]:
                volume = int(max(100, random.gauss(1800, 700)))
                flows.append(
                    {
                        "source": {"code": source.code, "coords": [source.lon, source.lat]},
                        "target": {"code": target.code, "coords": [target.lon, target.lat]},
                        "volume": volume,
                        "route": self._build_shipping_route(source, target),
                    }
                )
        return flows

    def _build_shipping_route(self, source: Port, target: Port) -> list[list[float]]:
        east_asia = {"CNSHA", "CNNGB", "CNSZX", "SGSIN"}
        europe = {"NLRTM"}
        americas = {"USLAX"}
        gulf = {"AEJEA"}

        route: list[list[float]] = [[source.lon, source.lat]]

        # Add short harbor-out and harbor-in offsets so the route looks like channel departure/arrival.
        route.append([source.lon + 0.7, source.lat - 0.5])

        if {source.code, target.code} & east_asia and {source.code, target.code} & europe:
            route.extend(
                [
                    [103.9, 1.25],   # Singapore approach
                    [96.0, 10.0],    # Bay of Bengal
                    [70.0, 12.0],    # Arabian Sea
                    [48.0, 12.3],    # Gulf of Aden
                    [40.0, 18.0],    # Red Sea south
                    [32.5, 29.5],    # Suez
                    [13.0, 35.5],    # Mediterranean
                ]
            )
        elif {source.code, target.code} & east_asia and {source.code, target.code} & americas:
            route.extend(
                [
                    [128.0, 31.0],   # East China Sea
                    [145.0, 37.0],   # Pacific west
                    [175.0, 37.0],   # Mid Pacific
                    [-150.0, 35.0],  # Pacific east
                    [-130.0, 32.0],  # California approach
                ]
            )
        elif {source.code, target.code} & gulf and {source.code, target.code} & europe:
            route.extend(
                [
                    [53.0, 24.0],    # Strait of Hormuz exit
                    [48.0, 12.3],    # Gulf of Aden
                    [40.0, 18.0],    # Red Sea
                    [32.5, 29.5],    # Suez
                    [13.0, 35.5],    # Mediterranean
                ]
            )
        else:
            mid_lon = (source.lon + target.lon) / 2
            mid_lat = (source.lat + target.lat) / 2
            route.append([mid_lon, mid_lat + 4.0])

        route.append([target.lon - 0.7, target.lat + 0.5])
        route.append([target.lon, target.lat])
        return route

    def locate_container(self, container_no: str) -> dict[str, Any]:
        key = hashlib.sha256(container_no.encode("utf-8")).hexdigest()
        idx = int(key[:8], 16)
        mode = idx % 2
        if mode == 0:
            vessel = self.vessels[list(self.vessels.keys())[idx % len(self.vessels)]]
            return {
                "container_no": container_no,
                "mode": "vessel",
                "mmsi": vessel.mmsi,
                "name": vessel.name,
                "coords": [round(vessel.lon, 5), round(vessel.lat, 5)],
                "eta": vessel.eta,
            }
        port = PORTS[idx % len(PORTS)]
        return {
            "container_no": container_no,
            "mode": "port",
            "code": port.code,
            "name": port.name,
            "coords": [port.lon, port.lat],
        }


app = FastAPI(title="Global Shipping Visualization Platform API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

world = MockWorld(vessel_count=1200)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/dashboard/kpi")
def dashboard_kpi() -> dict[str, int]:
    return world.kpi()


@app.get("/api/ports/stats")
def port_stats() -> list[dict[str, Any]]:
    return world.build_port_stats()


@app.get("/api/ports/geofences")
def port_geofences() -> list[dict[str, Any]]:
    return [{"code": p.code, "name": p.name, "polygon": [[lon, lat] for lon, lat in p.geofence]} for p in PORTS]


@app.get("/api/vessels/{mmsi}")
def vessel_detail(mmsi: int) -> dict[str, Any]:
    vessel = world.get_vessel(mmsi)
    if not vessel:
        raise HTTPException(status_code=404, detail="vessel not found")
    return {
        "mmsi": vessel.mmsi,
        "name": vessel.name,
        "coords": [round(vessel.lon, 5), round(vessel.lat, 5)],
        "sog": round(vessel.speed, 2),
        "cog": round(vessel.heading, 1),
        "status_code": vessel.status_code,
        "status": STATUS_TEXT.get(vessel.status_code, "unknown"),
        "eta": vessel.eta,
        "destination": vessel.destination,
    }


@app.get("/api/vessels/{mmsi}/track")
def vessel_track(mmsi: int, hours: int = Query(default=24, ge=1, le=24 * 7)) -> dict[str, Any]:
    points = world.get_track(mmsi, hours=hours)
    return {"mmsi": mmsi, "hours": hours, "points": points}


@app.get("/api/containers/{container_no}/locate")
def locate_container(container_no: str) -> dict[str, Any]:
    return world.locate_container(container_no)


@app.get("/api/od/flows")
def od_flows() -> list[dict[str, Any]]:
    return world.od_flows()


@app.websocket("/ws/vessels/live")
async def ws_vessels_live(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        while True:
            payload = world.snapshot_updates()
            await websocket.send_json(payload)
            await asyncio.sleep(1)
    except WebSocketDisconnect:
        return
    except Exception:
        await websocket.close()


@app.websocket("/topic/vessels/live")
async def topic_vessels_live(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        while True:
            payload = world.snapshot_updates()
            await websocket.send_json(payload)
            await asyncio.sleep(1)
    except WebSocketDisconnect:
        return
    except Exception:
        await websocket.close()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
