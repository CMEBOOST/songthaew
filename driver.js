const API_URL = "http://127.0.0.1:8001";
let accessToken = null;
let assignedVehicleId = null;
let watchId = null;
let routes = [];

const $ = id => document.getElementById(id);
const elements = {
  loginPanel: $("login-panel"), controlPanel: $("control-panel"), connection: $("connection-status"),
  loginForm: $("login-form"), registerForm: $("register-form"), loginError: $("login-error"),
  tripForm: $("trip-form"), tripError: $("trip-error"), gpsStatus: $("gps-status"),
  startButton: $("start-button"), stopButton: $("stop-button")
};

function setConnection(message, online = false) {
  elements.connection.textContent = message;
  elements.connection.classList.toggle("online", online);
}

async function request(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.detail || `Backend ตอบกลับ HTTP ${response.status}`);
  }
  return response.json();
}

async function loadVehicles() {
  const [routeData, vehicleData] = await Promise.all([request("/api/routes"), request("/api/vehicles")]);
  routes = routeData;
  $("register-route").innerHTML = routes.map(route => `<option value="${route.id}">${route.name}</option>`).join("");
}

function showLoginTab(showRegister) {
  elements.loginForm.classList.toggle("hidden", showRegister);
  elements.registerForm.classList.toggle("hidden", !showRegister);
  $("login-tab").classList.toggle("active", !showRegister);
  $("register-tab").classList.toggle("active", showRegister);
  elements.loginError.textContent = "";
}

async function sendStatus(status) {
  return request(`/api/vehicles/${assignedVehicleId}/status`, {
    method: "POST",
    body: JSON.stringify({ status })
  });
}

async function sendLocation(position) {
  const vehicle = await request(`/api/vehicles/${assignedVehicleId}/location`, {
    method: "POST",
    body: JSON.stringify({
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy
    })
  });
  const direction = vehicle.direction === "outbound" ? "ขาไป" : "ขากลับ";
  elements.gpsStatus.textContent = `${direction} • กำลังแชร์ตำแหน่ง (±${Math.round(position.coords.accuracy)} ม.) • ${new Date(vehicle.last_updated).toLocaleTimeString("th-TH")}`;
}

function handleGpsError(error) {
  const messages = { 1: "ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง", 2: "ไม่สามารถระบุตำแหน่งได้", 3: "ค้นหาตำแหน่งใช้เวลานานเกินไป" };
  elements.gpsStatus.textContent = messages[error.code] || "เกิดข้อผิดพลาดจาก GPS";
  elements.tripError.textContent = elements.gpsStatus.textContent;
  stopTrip(false);
}

async function startTrip(event) {
  event.preventDefault();
  elements.tripError.textContent = "";
  if (!("geolocation" in navigator)) {
    elements.tripError.textContent = "เบราว์เซอร์ไม่รองรับ GPS";
    return;
  }
  try {
    await sendStatus("running");
    watchId = navigator.geolocation.watchPosition(position => {
      sendLocation(position).catch(error => { elements.tripError.textContent = error.message; });
    }, handleGpsError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 });
    elements.startButton.classList.add("hidden");
    elements.stopButton.classList.remove("hidden");
    elements.gpsStatus.textContent = "กำลังรอตำแหน่ง GPS ระบบจะตรวจทิศทางให้เอง...";
    setConnection("กำลังส่ง GPS", true);
  } catch (error) {
    elements.tripError.textContent = error.message;
  }
}

async function stopTrip(markOffline = true) {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  if (assignedVehicleId && markOffline) {
    try { await sendStatus("offline"); } catch (error) { elements.tripError.textContent = error.message; }
  }
  elements.startButton.classList.remove("hidden");
  elements.stopButton.classList.add("hidden");
  elements.gpsStatus.textContent = "หยุดแชร์ตำแหน่งแล้ว";
  setConnection("เข้าสู่ระบบแล้ว", true);
}

async function showControlPanel(result) {
  accessToken = result.access_token;
  assignedVehicleId = result.vehicle_id;
  await loadVehicles();
  const vehicleData = await request("/api/vehicles");
  const vehicle = vehicleData.find(item => item.id === assignedVehicleId);
  const route = routes.find(item => item.id === vehicle?.route_id);
  $("assigned-vehicle").textContent = assignedVehicleId;
  $("assigned-route").textContent = route ? `${route.name} • ${route.label}` : "ไม่พบข้อมูลสายรถ";
  $("driver-name").textContent = `ผู้ขับขี่: ${result.driver_id}`;
  elements.loginPanel.classList.add("hidden");
  elements.controlPanel.classList.remove("hidden");
  setConnection("เข้าสู่ระบบแล้ว", true);
}

elements.loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  elements.loginError.textContent = "";
  try {
    const result = await request("/api/auth/driver", {
      method: "POST",
      body: JSON.stringify({ username: $("username").value.trim(), pin: $("pin").value })
    });
    await showControlPanel(result);
  } catch (error) {
    elements.loginError.textContent = error.message;
    setConnection("เข้าสู่ระบบไม่สำเร็จ");
  }
});

elements.registerForm.addEventListener("submit", async event => {
  event.preventDefault();
  elements.loginError.textContent = "";
  elements.loginError.style.color = "";
  const pin = $("register-pin").value;
  if (pin !== $("register-pin-confirm").value) {
    elements.loginError.textContent = "PIN ไม่ตรงกัน กรุณากรอกใหม่อีกครั้ง";
    return;
  }
  try {
    await request("/api/auth/driver/register", {
      method: "POST",
      body: JSON.stringify({
        username: $("register-username").value.trim(),
        pin,
        vehicle_id: $("register-vehicle").value.trim(),
        route_id: $("register-route").value
      })
    });
    $("username").value = $("register-username").value.trim();
    $("pin").value = pin;
    showLoginTab(false);
    elements.loginError.textContent = "ลงทะเบียนสำเร็จ กรุณากดเข้าสู่ระบบ";
    elements.loginError.style.color = "#16815e";
  } catch (error) {
    elements.loginError.style.color = "";
    elements.loginError.textContent = error.message;
  }
});

$("login-tab").addEventListener("click", () => showLoginTab(false));
$("register-tab").addEventListener("click", async () => {
  try { await loadVehicles(); showLoginTab(true); } catch (error) { elements.loginError.textContent = error.message; }
});
elements.tripForm.addEventListener("submit", startTrip);
elements.stopButton.addEventListener("click", () => stopTrip());
$("logout-button").addEventListener("click", async () => {
  await stopTrip(false);
  accessToken = null;
  assignedVehicleId = null;
  elements.controlPanel.classList.add("hidden");
  elements.loginPanel.classList.remove("hidden");
  showLoginTab(false);
  setConnection("ออกจากระบบแล้ว");
});
