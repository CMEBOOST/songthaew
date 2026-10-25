// จุดอ้างอิงเป็นสถานที่จริงในเขตเมืองอุบลราชธานีและพื้นที่เชื่อมต่อ
// OSRM จะปรับเส้นระหว่างจุดเหล่านี้ให้วิ่งไปตามถนนจริง
const routeCatalog = [{
    id: "M",
    name: "สาย มอ แดง",
    label: "ขนส่งอุบลราชธานี - มหาวิทยาลัยอุบลราชธานี",
    color: "#f20d1b",
    outboundFile: "ไฟล์เส้นทาง/route-mor-daeng-outbound.geojson",
    inboundFile: "ไฟล์เส้นทาง/route-mor-daeng-inbound.geojson",
    // โหนดเรียงตามแนวเส้นสีแดงในแผนผัง: จุดเลี้ยวและจุดเปลี่ยนแนวเส้น
    waypoints: [
      [15.2280,104.8580], // 1 จุดรวมเส้นทางด้านบน
      [15.2225,104.8540], // 2 เลี้ยวตะวันตกเฉียงใต้
      [15.2160,104.8500], // 3 เข้าถนนแนวตั้ง
      [15.2020,104.8500], // 4 แนวตั้งด้านซ้าย
      [15.1980,104.8580], // 5 เลี้ยวเข้าถนนแนวนอน
      [15.1870,104.8580], // 6 เลี้ยวลงช่วงกลางเมือง
      [15.1760,104.8580], // 7 จุดรวมเส้นทางช่วงแม่น้ำมูล
      [15.1640,104.8580], // 8 เข้าถนนแนวตั้งด้านล่าง
      [15.1540,104.8620], // 9 ช่วงกลุ่มอาคารด้านล่าง
      [15.1460,104.8680], // 10 เลี้ยวเข้าถนนภายในชุมชน
      [15.1370,104.8680], // 11 กลับเข้าสู่ถนนสายหลัก
      [15.1150,104.8760], // 12 แนวถนนยาวลงใต้
      [15.0910,104.8840]  // 13 จุดปลายทางด้านล่าง
    ],
    stopNames: [
      "โหนด 1 • จุดรวมเส้นทางด้านบน",
      "โหนด 2 • จุดเลี้ยวตะวันตกเฉียงใต้",
      "โหนด 3 • ทางเข้าแนวถนนด้านซ้าย",
      "โหนด 4 • ถนนแนวตั้งช่วงบน",
      "โหนด 5 • จุดเลี้ยวถนนแนวนอน",
      "โหนด 6 • ช่วงกลางเมือง",
      "โหนด 7 • จุดรวมเส้นทางริมแม่น้ำมูล",
      "โหนด 8 • ถนนแนวตั้งช่วงล่าง",
      "โหนด 9 • กลุ่มอาคารช่วงล่าง",
      "โหนด 10 • ถนนภายในชุมชน",
      "โหนด 11 • จุดกลับเข้าถนนหลัก",
      "โหนด 12 • ถนนสายหลักลงใต้",
      "โหนด 13 • จุดปลายทางด้านล่าง"
    ]
  },
  {
    id: "7",
    name: "สาย 7",
    label: "เส้นทางสาย 7",
    color: "#70269a",
    outboundFile: "ไฟล์เส้นทาง/route-7-outbound.geojson",
    waypoints: [[15.2602396, 104.8933954], [15.1941199, 104.8384577]]
  }
];

const createRoutes = (catalog, vehicles = []) => catalog.map((route, routeIndex) => ({
  ...route,
  stops: route.outboundFile
    ? [
        ["ต้นทาง • ขนส่งอุบลราชธานี", route.waypoints[0][0], route.waypoints[0][1]],
        ["ปลายทาง", route.waypoints.at(-1)[0], route.waypoints.at(-1)[1]]
      ]
    : route.waypoints.map((point, index) => [route.stopNames?.[index] || `${route.name} จุด ${index + 1}`, point[0], point[1]]),
  buses: vehicles.filter(vehicle => vehicle.route_id === route.id).map(vehicle => ({
    ...vehicle,
    progress: vehicle.progress ?? (routeIndex * .071 + (vehicle.id.endsWith("02") ? .59 : .12)) % 1
  })).concat(vehicles.some(vehicle => vehicle.route_id === route.id) ? [] : [
    { id: `${route.id}-01`, progress: (routeIndex * .071 + .12) % 1, direction: "outbound" },
    { id: `${route.id}-02`, progress: (routeIndex * .071 + .59) % 1, direction: "inbound" }
  ])
}));

let routes = createRoutes(routeCatalog);
const API_URL = "http://127.0.0.1:8001";
let backendConnected = false;
let realtimeSocket = null;

const map = L.map("map", { zoomControl: false }).setView([15.220, 104.875], 12.5);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
}).addTo(map);

const routeLayers = new Map();
const returnLayers = new Map();
const busMarkers = new Map();
const stopMarkers = new Map();
let simulationOn = true;
let selectedRouteId = null;
let selectedStop = null;
const roadGeometryCache = new Map();
const returnGeometryCache = new Map();
let userLocationMarker = null;
let userAccuracyCircle = null;
let lastUserPosition = null;

function makeBusIcon(route) {
  return L.divIcon({ className: "bus-marker", html: `<span style="background:${route.color}">🚐</span>`, iconSize: [34, 34], iconAnchor: [17, 17] });
}

function setBackendStatus(message, isError = false) {
  const status = document.getElementById("backend-status");
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function applyVehicleUpdate(vehicle) {
  const route = routes.find(item => item.id === vehicle.route_id);
  const bus = route?.buses.find(item => item.id === vehicle.id);
  if (!route || !bus) return;
  bus.direction = vehicle.direction || bus.direction;
  bus.status = vehicle.status;
  bus.location = vehicle.location;
  bus.last_updated = vehicle.last_updated;
  bus.connection_state = vehicle.connection_state || (vehicle.status === "offline" ? "stopped" : "online");
  const marker = busMarkers.get(bus.id);
  if (marker && vehicle.location && bus.connection_state !== "stopped") {
    marker.setLatLng([vehicle.location.latitude, vehicle.location.longitude]);
  }
  if (marker && bus.connection_state === "stopped") marker.removeFrom(map);
  if (marker && bus.connection_state === "stale") {
    marker.setOpacity(.55);
    marker.setTooltipContent(`<strong>รถ ${bus.id}</strong><br>${route.name}<br>สัญญาณขาดหาย • ตำแหน่งล่าสุด`);
  }
  marker?.setTooltipContent(`<strong>รถ ${bus.id}</strong><br>${route.name} • ${bus.direction === "outbound" ? "ขาไป" : "ขากลับ"}`);
}

async function loadBackendData() {
  const [routesResponse, vehiclesResponse] = await Promise.all([
    fetch(`${API_URL}/api/routes`),
    fetch(`${API_URL}/api/vehicles`)
  ]);
  if (!routesResponse.ok || !vehiclesResponse.ok) throw new Error("โหลดข้อมูลจาก Backend ไม่สำเร็จ");
  const backendRoutes = await routesResponse.json();
  const vehicles = await vehiclesResponse.json();
  if (!Array.isArray(backendRoutes) || !Array.isArray(vehicles)) throw new Error("รูปแบบข้อมูลจาก Backend ไม่ถูกต้อง");
  const backendRouteById = new Map(backendRoutes.map(route => [route.id, route]));
  routeCatalog.forEach(route => {
    const backendRoute = backendRouteById.get(route.id);
    if (backendRoute) Object.assign(route, {
      name: backendRoute.name,
      label: backendRoute.label,
      color: backendRoute.color,
      outboundFile: backendRoute.outbound_file || route.outboundFile,
      inboundFile: backendRoute.inbound_file || route.inboundFile
    });
  });
  routes = createRoutes(routeCatalog, vehicles);
  backendConnected = true;
  setBackendStatus("Backend เชื่อมต่อแล้ว");
}

function connectRealtime() {
  realtimeSocket = new WebSocket(`${API_URL.replace("http", "ws")}/ws`);
  realtimeSocket.addEventListener("open", () => setBackendStatus("Realtime เชื่อมต่อแล้ว"));
  realtimeSocket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.type === "vehicle.location_updated") {
      applyVehicleUpdate(message.vehicle);
      document.getElementById("last-update").textContent = "อัปเดตจากคนขับเมื่อสักครู่";
    }
  });
  realtimeSocket.addEventListener("error", () => setBackendStatus("Realtime เชื่อมต่อไม่ได้", true));
  realtimeSocket.addEventListener("close", () => setBackendStatus("Backend ขาดการเชื่อมต่อ", true));
}

async function refreshVehicleLocations() {
  if (!backendConnected) return;
  try {
    const response = await fetch(`${API_URL}/api/vehicles`);
    if (!response.ok) throw new Error("โหลดตำแหน่งรถจาก Backend ไม่สำเร็จ");
    const vehicles = await response.json();
    vehicles.forEach(applyVehicleUpdate);
  } catch (error) {
    console.warn(error);
  }
}

function updateLocationStatus(message, isError = false) {
  const status = document.getElementById("location-status");
  status.textContent = message;
  status.style.color = isError ? "var(--red)" : "";
}

function showUserLocation(position) {
  const { latitude, longitude, accuracy } = position.coords;
  const location = [latitude, longitude];
  lastUserPosition = location;
  if (!userLocationMarker) {
    userLocationMarker = L.circleMarker(location, {
      radius: 8,
      color: "#fff",
      weight: 3,
      fillColor: "#3366ed",
      fillOpacity: 1
    }).addTo(map);
    userLocationMarker.bindTooltip("ตำแหน่งปัจจุบันของฉัน", { direction: "top", offset: [0, -8] });
  } else {
    userLocationMarker.setLatLng(location);
  }
  if (!userAccuracyCircle) {
    userAccuracyCircle = L.circle(location, {
      radius: accuracy,
      color: "#3366ed",
      weight: 1,
      fillColor: "#3366ed",
      fillOpacity: .12
    }).addTo(map);
  } else {
    userAccuracyCircle.setLatLng(location).setRadius(accuracy);
  }
  map.setView(location, Math.max(map.getZoom(), 15));
  updateLocationStatus(`พบตำแหน่งแล้ว (คลาดเคลื่อน ±${Math.round(accuracy)} ม.)`);
}

function requestUserLocation({ zoomIfAvailable = true } = {}) {
  const button = document.getElementById("request-location");
  if (lastUserPosition && zoomIfAvailable) {
    map.setView(lastUserPosition, Math.max(map.getZoom(), 15), { animate: true });
    updateLocationStatus("กำลังแสดงตำแหน่งปัจจุบันของคุณ");
    return;
  }
  if (!("geolocation" in navigator)) {
    updateLocationStatus("เบราว์เซอร์ไม่รองรับ Location", true);
    button.textContent = "ใช้ตำแหน่ง";
    return;
  }
  button.disabled = true;
  button.textContent = "กำลังค้นหา...";
  updateLocationStatus("กรุณาอนุญาต Location ใน Browser...");
  navigator.geolocation.getCurrentPosition(
    position => {
      showUserLocation(position);
      button.disabled = false;
      button.textContent = "อัปเดตอีกครั้ง";
    },
    error => {
      const messages = {
        1: "ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง",
        2: "ไม่สามารถระบุตำแหน่งได้",
        3: "ค้นหาตำแหน่งใช้เวลานานเกินไป"
      };
      updateLocationStatus(messages[error.code] || "เกิดข้อผิดพลาดในการค้นหา", true);
      button.disabled = false;
      button.textContent = "ลองอีกครั้ง";
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
}

async function getReturnGeometry(route) {
  if (returnGeometryCache.has(route.id)) return returnGeometryCache.get(route.id);
  if (route.inboundFile) {
    try {
      const response = await fetch(`./${route.inboundFile}`);
      if (!response.ok) throw new Error(`Return GeoJSON returned HTTP ${response.status}`);
      const geojson = await response.json();
      const coordinates = geojson.geometry?.coordinates || geojson.features?.[0]?.geometry?.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length < 2) throw new Error("Return GeoJSON has no usable LineString");
      const geometry = coordinates.map(([lon, lat]) => [lat, lon]);
      returnGeometryCache.set(route.id, geometry);
      return geometry;
    } catch (error) {
      console.warn(`โหลด GeoJSON ขากลับของ ${route.name} ไม่สำเร็จ จึงใช้เส้นขาไปย้อนกลับเป็นสำรอง:`, error);
      const geometry = [...(await getRoadGeometry(route))].reverse();
      returnGeometryCache.set(route.id, geometry);
      return geometry;
    }
  }
  if (route.id !== "M") return getRoadGeometry(route).then(points => [...points].reverse());
  try {
    const response = await fetch("./มอแดงกลับ.json");
    if (!response.ok) throw new Error(`Return GeoJSON returned HTTP ${response.status}`);
    const geojson = await response.json();
    const coordinates = geojson.geometry?.coordinates || geojson.features?.[0]?.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) throw new Error("Return GeoJSON has no usable LineString");
    const geometry = coordinates.map(([lon, lat]) => [lat, lon]);
    returnGeometryCache.set(route.id, geometry);
    return geometry;
  } catch (error) {
    console.warn("โหลด GeoJSON ขากลับไม่สำเร็จ จึงใช้เส้นขาไปย้อนกลับเป็นสำรอง:", error);
    const geometry = [...(await getRoadGeometry(route))].reverse();
    returnGeometryCache.set(route.id, geometry);
    return geometry;
  }
}

function makeEndpointIcon(color, label) {
  return L.divIcon({
    className: "endpoint-marker",
    html: `<span style="background:${color}">${label}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15]
  });
}

function interpolate(points, progress) {
  const segment = (progress * (points.length - 1)) % (points.length - 1);
  const index = Math.floor(segment);
  const ratio = segment - index;
  const a = points[index];
  const b = points[index + 1];
  return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
}

function distanceKm(a, b) {
  const latitude = ((a[0] + b[0]) / 2) * Math.PI / 180;
  const dx = (b[1] - a[1]) * Math.cos(latitude) * 111.32;
  const dy = (b[0] - a[0]) * 110.57;
  return Math.sqrt(dx * dx + dy * dy);
}

async function getRoadGeometry(route) {
  if (roadGeometryCache.has(route.id)) return roadGeometryCache.get(route.id);
  if (route.outboundFile) {
    try {
      const response = await fetch(`./${route.outboundFile}`);
      if (!response.ok) throw new Error(`GeoJSON returned HTTP ${response.status}`);
      const geojson = await response.json();
      const coordinates = geojson.geometry?.coordinates || geojson.features?.[0]?.geometry?.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length < 2) throw new Error("GeoJSON has no usable LineString");
      const geometry = coordinates.map(([lon, lat]) => [lat, lon]);
      roadGeometryCache.set(route.id, geometry);
      return geometry;
    } catch (error) {
      console.warn(`โหลด GeoJSON ${route.name} ไม่สำเร็จ จึงใช้จุดอ้างอิงสำรอง:`, error);
    }
  }
  const coordinates = route.waypoints.map(([lat, lon]) => `${lon},${lat}`).join(";");
  const url = `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`OSRM returned HTTP ${response.status}`);
    const result = await response.json();
    if (result.code !== "Ok" || !result.routes?.[0]?.geometry?.coordinates) throw new Error("No road geometry returned");
    const geometry = result.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    roadGeometryCache.set(route.id, geometry);
    return geometry;
  } catch (error) {
    console.warn(`ใช้เส้นทางสำรองสำหรับ ${route.name}:`, error);
    roadGeometryCache.set(route.id, route.waypoints);
    return route.waypoints;
  }
}

function createNodeStops(route, geometry, count) {
  const lastIndex = geometry.length - 1;
  return Array.from({ length: count }, (_, index) => {
    const point = geometry[Math.round((index * lastIndex) / (count - 1))];
    return [route.stopNames?.[index] || `โหนด ${index + 1}`, point[0], point[1]];
  });
}

function createEndpointStops(route, outboundGeometry) {
  const first = outboundGeometry[0];
  const last = outboundGeometry[outboundGeometry.length - 1];
  return [
    [`ต้นทาง • ${route.id === "M" ? "ขนส่งอุบลราชธานี" : route.name}`, first[0], first[1]],
    [`ปลายทาง • ${route.id === "M" ? "มหาวิทยาลัยอุบลราชธานี" : route.name}`, last[0], last[1]]
  ];
}

function makeLineFeature(coordinates, direction) {
  return {
    type: "Feature",
    properties: { routeId: "M", routeName: "สาย มอ แดง", direction },
    geometry: {
      type: "LineString",
      coordinates: coordinates.map(([lat, lon]) => [lon, lat])
    }
  };
}

function makeMorDaengGeoJSON(route, roadPoints, returnPoints) {
  return {
    type: "FeatureCollection",
    features: [
      makeLineFeature(roadPoints, "ขาไป"),
      makeLineFeature(returnPoints, "ขากลับ"),
      ...route.stops.map((stop, index) => ({
        type: "Feature",
        properties: {
          routeId: route.id,
          routeName: route.name,
          node: index + 1,
          name: stop[0]
        },
        geometry: { type: "Point", coordinates: [stop[2], stop[1]] }
      }))
    ]
  };
}

async function renderRoutes() {
  const roadStatus = document.getElementById("road-status");
  roadStatus.textContent = "กำลังจับเส้นทางตามถนนจริง...";
  await Promise.all(routes.map(async route => {
    const points = await getRoadGeometry(route);
    const returnPoints = await getReturnGeometry(route);
    if (route.outboundFile) {
      route.waypoints = points;
      route.stops = createEndpointStops(route, points);
    }
    let outbound;
    let inbound;
    if (route.id === "M") {
      const geojson = makeMorDaengGeoJSON(route, points, returnPoints);
      window.morDaengGeoJSON = geojson;
      outbound = L.geoJSON({ type: "FeatureCollection", features: [geojson.features[0]] }, {
        style: { color: route.color, weight: 5, opacity: .95, lineCap: "round", lineJoin: "round" }
      }).addTo(map);
      inbound = L.geoJSON({ type: "FeatureCollection", features: [geojson.features[1]] }, {
        style: { color: route.color, weight: 3, opacity: .7, dashArray: "2 9", lineCap: "round", lineJoin: "round" }
      }).addTo(map);
    } else {
      outbound = L.polyline(points, { color: route.color, weight: 5, opacity: .95, lineCap: "round", lineJoin: "round" }).addTo(map);
      inbound = L.polyline(returnPoints, { color: route.color, weight: 3, opacity: .7, dashArray: "2 9", lineCap: "round", lineJoin: "round" }).addTo(map);
    }
    routeLayers.set(route.id, outbound);
    returnLayers.set(route.id, inbound);
    route.stops.forEach((stop, index) => {
      const marker = L.marker([stop[1], stop[2]], {
        icon: makeEndpointIcon(route.color, index === 0 ? "ต้นทาง" : "ปลายทาง"),
        title: stop[0]
      }).addTo(map);
      marker.on("click", () => openStop(route, index));
      marker.bindTooltip(`${route.name} • ${stop[0]}`, { direction: "top", offset: [0, -9] });
      stopMarkers.set(`${route.id}-${index}`, marker);
    });
    route.buses.forEach(bus => {
      if (bus.status === "offline" || bus.connection_state === "stopped") return;
      const geometry = bus.direction === "inbound" ? returnPoints : points;
      const initialPosition = bus.location
        ? [bus.location.latitude, bus.location.longitude]
        : interpolate(geometry, bus.progress);
      const marker = L.marker(initialPosition, { icon: makeBusIcon(route), zIndexOffset: 100 }).addTo(map);
          const tooltip = bus.connection_state === "stale"
        ? `<strong>รถ ${bus.id}</strong><br>${route.name}<br>สัญญาณขาดหาย • ตำแหน่งล่าสุด`
            : bus.connection_state === "demo"
              ? `<strong>รถ ${bus.id}</strong><br>${route.name}<br>โหมดจำลองการเดินรถ`
              : `<strong>รถ ${bus.id}</strong><br>${route.name} ${route.label}`;
      marker.setOpacity(bus.connection_state === "stale" ? .55 : 1);
      marker.bindTooltip(tooltip, { direction: "top", offset: [0, -16] });
      busMarkers.set(bus.id, marker);
    });
  }));
  if (!lastUserPosition) {
    map.fitBounds(L.latLngBounds(routes.flatMap(route => route.waypoints)), { padding: [35, 35] });
  }
  roadStatus.textContent = "เส้นทางอ้างอิงถนน OpenStreetMap";
}

function renderRouteList() {
  document.getElementById("route-list").innerHTML = routes.map(route => `
    <button class="route-card${selectedRouteId === route.id ? " selected" : ""}" data-route="${route.id}" type="button" aria-pressed="${selectedRouteId === route.id}">
      <div class="route-title"><div class="route-name"><span class="route-color" style="background:${route.color}"></span><b>${route.name}</b></div><span class="route-status">กำลังวิ่ง</span></div>
      <div class="route-label">${route.label}</div>
      <div class="route-info"><span>รถ <b class="bus-mini">${route.buses.length} คัน</b></span><span>${route.stops.length} จุดจอด</span></div>
    </button>`).join("");
  document.querySelectorAll(".route-card").forEach(card => card.addEventListener("click", () => {
    const routeId = card.dataset.route;
    selectedRouteId = selectedRouteId === routeId ? null : routeId;
    routes.forEach(route => setRouteVisibility(route.id, selectedRouteId === null || route.id === selectedRouteId));
    renderRouteList();
  }));
}

function setRouteVisibility(routeId, visible) {
  if (!routeLayers.has(routeId)) return;
  const style = { opacity: visible ? .95 : 0, weight: visible ? 5 : 0 };
  const returnStyle = { opacity: visible ? .7 : 0, weight: visible ? 3 : 0 };
  routeLayers.get(routeId).setStyle(style);
  returnLayers.get(routeId).setStyle(returnStyle);
  const route = routes.find(item => item.id === routeId);
  route.buses.forEach(bus => {
    const marker = busMarkers.get(bus.id);
    if (!marker) return;
    if (visible && bus.connection_state !== "stopped") marker.addTo(map);
    else marker.removeFrom(map);
  });
  route.stops.forEach((_, index) => visible ? stopMarkers.get(`${routeId}-${index}`).addTo(map) : stopMarkers.get(`${routeId}-${index}`).removeFrom(map));
}

function openStop(route, index) {
  selectedStop = { route, index };
  document.getElementById("selected-stop").classList.remove("hidden");
  document.getElementById("selected-stop-name").textContent = route.stops[index][0];
  document.getElementById("selected-stop-route").textContent = `${route.name} • ${route.label}`;
  updateArrivals();
}

function updateArrivals() {
  if (!selectedStop) return;
  const { route, index } = selectedStop;
  const arrivals = route.buses.map(bus => {
    const currentIndex = Math.min(route.stops.length - 2, Math.floor(bus.progress * (route.stops.length - 1)));
    const stopsAway = Math.max(1, (index - currentIndex + route.stops.length - 1) % (route.stops.length - 1));
    return { id: bus.id, minutes: Math.max(1, Math.round(stopsAway * 2.1)) };
  }).sort((a, b) => a.minutes - b.minutes);
  document.getElementById("arrival-list").innerHTML = arrivals.map(item => `<div class="arrival"><span>🚐 รถ ${item.id}</span><strong>${item.minutes} นาที</strong></div>`).join("");
}

function tick() {
  if (!simulationOn) return;
  routes.forEach(route => route.buses.forEach(bus => {
    if ((bus.location && bus.connection_state === "stale") || bus.connection_state === "stopped") return;
    bus.progress += .0035;
    if (bus.progress >= 1) {
      bus.progress = 0;
      bus.direction = bus.direction === "outbound" ? "inbound" : "outbound";
    }
    const geometry = bus.direction === "inbound"
      ? returnGeometryCache.get(route.id) || [...(roadGeometryCache.get(route.id) || route.waypoints)].reverse()
      : roadGeometryCache.get(route.id) || route.waypoints;
    const marker = busMarkers.get(bus.id);
    marker?.setLatLng(interpolate(geometry, bus.progress));
    marker?.setTooltipContent(`<strong>รถ ${bus.id}</strong><br>${route.name} • ${bus.direction === "outbound" ? "ขาไป" : "ขากลับ"}`);
  }));
  updateArrivals();
  document.getElementById("last-update").textContent = "เมื่อไม่กี่วินาทีที่แล้ว";
}

async function initializeApp() {
  try {
    await loadBackendData();
  } catch (error) {
    setBackendStatus("ใช้ข้อมูล Demo (Backend ไม่พร้อม)", true);
    console.error(error);
  }
  document.getElementById("active-count").textContent = routes.reduce((total, route) => total + route.buses.filter(bus => bus.status !== "offline").length, 0);
  document.getElementById("stop-count").textContent = routes.reduce((total, route) => total + route.stops.length, 0);
  document.getElementById("route-total").textContent = `${routes.length} สาย`;
  await renderRoutes();
  renderRouteList();
  if (backendConnected) {
    connectRealtime();
    setInterval(refreshVehicleLocations, 5000);
  }
}

initializeApp().catch(error => {
  setBackendStatus("เริ่มต้นระบบไม่สำเร็จ", true);
  console.error(error);
});
setInterval(tick, 1500);

document.getElementById("simulation-toggle").addEventListener("click", event => {
  simulationOn = !simulationOn;
  event.currentTarget.classList.toggle("active", simulationOn);
  document.querySelector(".pulse-dot").style.background = simulationOn ? "#f16b6b" : "#aeb7c5";
});
document.getElementById("close-stop").addEventListener("click", () => {
  selectedStop = null;
  document.getElementById("selected-stop").classList.add("hidden");
});
document.getElementById("toggle-all").addEventListener("click", event => {
  selectedRouteId = null;
  routes.forEach(route => setRouteVisibility(route.id, true));
  renderRouteList();
  event.currentTarget.textContent = "แสดงทุกสาย";
});
document.getElementById("zoom-in").addEventListener("click", () => map.zoomIn());
document.getElementById("zoom-out").addEventListener("click", () => map.zoomOut());
document.getElementById("request-location").addEventListener("click", requestUserLocation);
document.getElementById("locate-btn").addEventListener("click", requestUserLocation);

window.addEventListener("load", () => {
  requestUserLocation({ zoomIfAvailable: false });
});
document.getElementById("search-input").addEventListener("input", event => {
  const query = event.target.value.trim().toLowerCase();
  routes.forEach(route => route.stops.forEach((stop, index) => {
    const match = !query || stop[0].toLowerCase().includes(query) || route.name.toLowerCase().includes(query) || route.label.toLowerCase().includes(query);
    const marker = stopMarkers.get(`${route.id}-${index}`);
    const routeVisible = selectedRouteId === null || route.id === selectedRouteId;
    if (match && routeVisible) marker.addTo(map); else marker.removeFrom(map);
  }));
});
