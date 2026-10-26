import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { API } from '../lib/api'
import { homePath, loadSession, saveSession } from '../lib/session'
import { useTransitData } from '../hooks/useTransitData'
import { SimplePage } from '../components/SimplePage'

export default function LoginPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [message, setMessage] = useState('ยังไม่ได้เข้าสู่ระบบ')
  const location = useLocation()
  const navigate = useNavigate()
  const notice = (location.state as { notice?: string } | null)?.notice ?? ''
  const [error, setError] = useState(notice)
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [registerPin, setRegisterPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [vehicleId, setVehicleId] = useState('')
  const [routeId, setRouteId] = useState('M')
  const { routes } = useTransitData()
  const existing = loadSession()
  if (existing) return <Navigate to={homePath(existing.role)} replace />

  const submitLogin = async () => {
    setError('')
    try {
      const response = await fetch(`${API}/api/auth/driver`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, pin }) })
      if (response.status === 429) return setError((await response.json()).detail)
      if (!response.ok) throw new Error()
      const result: { access_token: string; driver_id: string; vehicle_id: string | null; role: string; expires_in: number } = await response.json()
      if (result.role !== 'driver' && result.role !== 'admin') throw new Error()
      saveSession({ token: result.access_token, role: result.role, driverId: result.driver_id, vehicleId: result.vehicle_id ?? null, expiresAt: Date.now() + result.expires_in * 1000 })
      navigate(homePath(result.role), { replace: true })
    } catch {
      setError('Login ไม่สำเร็จ กรุณาตรวจสอบ Username และ PIN')
    }
  }

  const submitRegister = async () => {
    setError('')
    if (registerPin !== confirmPin) return setError('PIN ไม่ตรงกัน')
    try {
      const response = await fetch(`${API}/api/auth/driver/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, pin: registerPin, vehicle_id: vehicleId.trim(), route_id: routeId }) })
      if (response.status === 429) return setError((await response.json()).detail)
      if (!response.ok) throw new Error()
      setMode('login')
      setPin(registerPin)
      setMessage('ลงทะเบียนสำเร็จ กรุณาเข้าสู่ระบบ')
    } catch {
      setError('ลงทะเบียนไม่สำเร็จ กรุณาตรวจสอบข้อมูลหรือรหัสรถซ้ำ')
    }
  }

  return <SimplePage title="เข้าสู่ระบบ" subtitle="สำหรับคนขับและผู้ดูแลระบบ"><section className="driver-panel panel">
    <div className="tabs"><button className={mode === 'login' ? 'tab active' : 'tab'} onClick={() => setMode('login')}>เข้าสู่ระบบ</button><button className={mode === 'register' ? 'tab active' : 'tab'} onClick={() => setMode('register')}>ลงทะเบียนครั้งแรก</button></div>
    <h2>{mode === 'login' ? 'เข้าสู่ระบบ' : 'ลงทะเบียนคนขับ'}</h2>
    <input placeholder="Username" value={username} onChange={event => setUsername(event.target.value)} />
    {mode === 'login' ? <input placeholder="PIN 4-6 หลัก" type="password" value={pin} onChange={event => setPin(event.target.value)} /> : <><input placeholder="ตั้ง PIN 4-6 หลัก" type="password" value={registerPin} onChange={event => setRegisterPin(event.target.value)} /><input placeholder="ยืนยัน PIN อีกครั้ง" type="password" value={confirmPin} onChange={event => setConfirmPin(event.target.value)} /><input placeholder="เลขรถ/ทะเบียนรถที่ขับประจำ" value={vehicleId} onChange={event => setVehicleId(event.target.value)} /><select value={routeId} onChange={event => setRouteId(event.target.value)}>{routes.map(route => <option key={route.id} value={route.id}>{route.name}</option>)}</select></>}
    <button className="primary-action" onClick={mode === 'login' ? submitLogin : submitRegister}>{mode === 'login' ? 'เข้าสู่ระบบ' : 'ลงทะเบียน'}</button><p className={error ? 'error' : 'muted'}>{error || message}</p>
  </section></SimplePage>
}
