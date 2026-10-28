import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { API } from '../lib/api'
import { attemptLogin, type LoginResult } from '../lib/loginOutcome'
import { clearNotice, homePath, loadSession, peekNotice, saveSession } from '../lib/session'
import { useTransitData } from '../hooks/useTransitData'
import { SimplePage } from '../components/SimplePage'
import { WaitingApproval } from '../components/WaitingApproval'

export default function LoginPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const message = 'ยังไม่ได้เข้าสู่ระบบ'
  const [waiting, setWaiting] = useState<{ username: string; pin: string; vehicleLabel: string; routeLabel: string } | null>(null)
  const navigate = useNavigate()
  const [error, setError] = useState(peekNotice)
  useEffect(() => { clearNotice() }, [])
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [registerPin, setRegisterPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [vehicleId, setVehicleId] = useState('')
  const [routeId, setRouteId] = useState('M')
  const { routes } = useTransitData()
  const existing = loadSession()
  if (existing) return <Navigate to={homePath(existing.role)} replace />

  const completeLogin = (result: LoginResult) => {
    if (result.role !== 'driver' && result.role !== 'admin') {
      setWaiting(null)
      setError('Login ไม่สำเร็จ กรุณาตรวจสอบ Username และ PIN')
      return
    }
    saveSession({ token: result.access_token, role: result.role, driverId: result.driver_id, vehicleId: result.vehicle_id ?? null, expiresAt: Date.now() + result.expires_in * 1000 })
    navigate(homePath(result.role), { replace: true })
  }

  const leaveWaiting = (text: string) => {
    setWaiting(null)
    setMode('login')
    setPin('')
    setRegisterPin('')
    setConfirmPin('')
    setError(text)
  }

  const submitLogin = async () => {
    setError('')
    const outcome = await attemptLogin(username, pin)
    if (outcome.kind === 'ok') return completeLogin(outcome.result)
    if (outcome.kind === 'pending') return setWaiting({ username, pin, vehicleLabel: '', routeLabel: '' })
    if (outcome.kind === 'suspended' || outcome.kind === 'limited') return setError(outcome.message)
    setError('Login ไม่สำเร็จ กรุณาตรวจสอบ Username และ PIN')
  }

  const submitRegister = async () => {
    setError('')
    if (registerPin !== confirmPin) return setError('PIN ไม่ตรงกัน')
    try {
      const response = await fetch(`${API}/api/auth/driver/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, pin: registerPin, vehicle_id: vehicleId.trim(), route_id: routeId }) })
      if (response.status === 429) return setError((await response.json()).detail)
      if (!response.ok) throw new Error()
      const body: { status?: string } = await response.json()
      if (body.status !== 'pending') throw new Error()
      const routeName = routes.find(route => route.id === routeId)?.name ?? routeId
      setWaiting({ username, pin: registerPin, vehicleLabel: vehicleId.trim(), routeLabel: routeName })
      setRegisterPin('')
      setConfirmPin('')
    } catch {
      setError('ลงทะเบียนไม่สำเร็จ กรุณาตรวจสอบข้อมูลหรือรหัสรถซ้ำ')
    }
  }

  if (waiting) {
    return (
      <SimplePage title="เข้าสู่ระบบ" subtitle="สำหรับคนขับและผู้ดูแลระบบ">
        <WaitingApproval
          username={waiting.username}
          vehicleLabel={waiting.vehicleLabel}
          routeLabel={waiting.routeLabel}
          pin={waiting.pin}
          onApproved={completeLogin}
          onLeave={leaveWaiting}
          onBack={() => leaveWaiting('')}
        />
      </SimplePage>
    )
  }

  return (
    <SimplePage title="เข้าสู่ระบบ" subtitle="สำหรับคนขับและผู้ดูแลระบบ">
      <section className="driver-panel panel">
        <div className="tabs">
          <button className={mode === 'login' ? 'tab active' : 'tab'} onClick={() => setMode('login')}>
            เข้าสู่ระบบ
          </button>
          <button className={mode === 'register' ? 'tab active' : 'tab'} onClick={() => setMode('register')}>
            ลงทะเบียนครั้งแรก
          </button>
        </div>
        <h2>{mode === 'login' ? 'เข้าสู่ระบบ' : 'ลงทะเบียนคนขับ'}</h2>
        <input placeholder="Username" value={username} onChange={event => setUsername(event.target.value)} />
        {mode === 'login' ? (
          <input placeholder="PIN 4-6 หลัก" type="password" value={pin} onChange={event => setPin(event.target.value)} />
        ) : (
          <>
            <input placeholder="ตั้ง PIN 4-6 หลัก" type="password" value={registerPin} onChange={event => setRegisterPin(event.target.value)} />
            <input placeholder="ยืนยัน PIN อีกครั้ง" type="password" value={confirmPin} onChange={event => setConfirmPin(event.target.value)} />
            <input placeholder="เลขรถ/ทะเบียนรถที่ขับประจำ" value={vehicleId} onChange={event => setVehicleId(event.target.value)} />
            <select value={routeId} onChange={event => setRouteId(event.target.value)}>
              {routes.map(route => (
                <option key={route.id} value={route.id}>{route.name}</option>
              ))}
            </select>
          </>
        )}
        <button className="primary-action" onClick={mode === 'login' ? submitLogin : submitRegister}>
          {mode === 'login' ? 'เข้าสู่ระบบ' : 'ลงทะเบียน'}
        </button>
        <p className={error ? 'error' : 'muted'}>{error || message}</p>
      </section>
    </SimplePage>
  )
}
