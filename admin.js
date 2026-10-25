const API_URL = "http://127.0.0.1:8001";

const routeNames = new Map();

function updateStats(vehicles) {
  document.getElementById("vehicle-count").textContent = vehicles.length;
  document.getElementById("running-count").textContent = vehicles.filter(vehicle => vehicle.status === "running").length;
}

function renderVehicles(vehicles) {
  document.getElementById("vehicles").innerHTML = vehicles.map(vehicle => {
    const location = vehicle.location;
    return `<article class="vehicle-card">
      <div class="vehicle-heading"><strong>${vehicle.id}</strong><span class="status">${vehicle.status}</span></div>
      <p>${routeNames.get(vehicle.route_id) || vehicle.route_id} • ${vehicle.direction === "outbound" ? "ขาไป" : "ขากลับ"}</p>
      <small>${location ? `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}` : "ยังไม่มีตำแหน่ง GPS"}</small>
    </article>`;
  }).join("");
}

async function loadDashboard() {
  const [routesResponse, vehiclesResponse] = await Promise.all([
    fetch(`${API_URL}/api/routes`),
    fetch(`${API_URL}/api/vehicles`)
  ]);
  if (!routesResponse.ok || !vehiclesResponse.ok) throw new Error("โหลดข้อมูล Backend ไม่สำเร็จ");
  const routes = await routesResponse.json();
  const vehicles = await vehiclesResponse.json();
  routes.forEach(route => routeNames.set(route.id, route.name));
  document.getElementById("route-count").textContent = routes.length;
  updateStats(vehicles);
  renderVehicles(vehicles);
}

function connectRealtime() {
  const socket = new WebSocket(API_URL.replace("http", "ws") + "/ws");
  socket.onopen = () => { document.getElementById("connection").textContent = "เชื่อมต่อแล้ว"; };
  socket.onclose = () => { document.getElementById("connection").textContent = "ขาดการเชื่อมต่อ"; };
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.type === "vehicle.location_updated") loadDashboard().catch(console.error);
  };
}

loadDashboard().then(connectRealtime).catch(error => {
  document.getElementById("connection").textContent = error.message;
});
