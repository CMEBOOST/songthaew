import { BrowserRouter, Route, Routes } from 'react-router-dom'
import 'leaflet/dist/leaflet.css'
import './App.css'
import UserPage from './pages/UserPage'
import DriverPage from './pages/DriverPage'
import AdminPage from './pages/AdminPage'

export default function App() {
  return <BrowserRouter><Routes><Route path="/" element={<UserPage />} /><Route path="/driver" element={<DriverPage />} /><Route path="/admin" element={<AdminPage />} /></Routes></BrowserRouter>
}
