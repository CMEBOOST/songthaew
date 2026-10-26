import { BrowserRouter, Route, Routes } from 'react-router-dom'
import 'leaflet/dist/leaflet.css'
import './App.css'
import UserPage from './pages/UserPage'
import LoginPage from './pages/LoginPage'
import DriverPage from './pages/DriverPage'
import AdminPage from './pages/AdminPage'
import { RequireRole } from './components/RequireRole'

export default function App() {
  return <BrowserRouter><Routes><Route path="/" element={<UserPage />} /><Route path="/login" element={<LoginPage />} /><Route path="/driver" element={<RequireRole role="driver"><DriverPage /></RequireRole>} /><Route path="/admin" element={<RequireRole role="admin"><AdminPage /></RequireRole>} /></Routes></BrowserRouter>
}
