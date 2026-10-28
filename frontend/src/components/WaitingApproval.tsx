import { useCallback, useEffect, useRef, useState } from 'react'
import { attemptLogin, canCheckNow, nextAfterPoll, type LoginResult } from '../lib/loginOutcome'

const INTERVAL_MS = 30000
const UNKNOWN = '—'

type Props = {
  username: string
  vehicleLabel: string
  routeLabel: string
  pin: string
  onApproved: (result: LoginResult) => void
  onLeave: (message: string) => void
  onBack: () => void
}

export function WaitingApproval({ username, vehicleLabel, routeLabel, pin, onApproved, onLeave, onBack }: Props) {
  const [checking, setChecking] = useState(false)
  const [hint, setHint] = useState('')
  const [nextAt, setNextAt] = useState(() => Date.now() + INTERVAL_MS)
  const [now, setNow] = useState(() => Date.now())
  const busy = useRef(false)
  const lastCheckAt = useRef<number | null>(null)
  const alive = useRef(true)
  const nextAtRef = useRef(nextAt)
  useEffect(() => { nextAtRef.current = nextAt }, [nextAt])
  const latest = useRef({ username, pin, onApproved, onLeave })
  useEffect(() => { latest.current = { username, pin, onApproved, onLeave } })
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const check = useCallback(async () => {
    if (busy.current || !alive.current || !canCheckNow(lastCheckAt.current, Date.now())) return
    busy.current = true
    lastCheckAt.current = Date.now()
    setChecking(true)
    const outcome = await attemptLogin(latest.current.username, latest.current.pin)
    busy.current = false
    if (!alive.current) return
    setChecking(false)
    setNextAt(Date.now() + INTERVAL_MS)
    const next = nextAfterPoll(outcome)
    if (next === 'enter' && outcome.kind === 'ok') { latest.current.onApproved(outcome.result); return }
    if (next === 'leave') {
      latest.current.onLeave(outcome.kind === 'suspended' ? outcome.message : 'ไม่พบบัญชีนี้ อาจถูกปฏิเสธ ติดต่อผู้ดูแล')
      return
    }
    setHint(outcome.kind === 'limited' ? outcome.message : outcome.kind === 'error' ? 'ลองใหม่ในรอบถัดไป' : '')
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (!document.hidden && current >= nextAtRef.current) void check()
    }, 1000)
    const onVisible = () => { if (!document.hidden) void check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [check])

  const seconds = Math.max(0, Math.min(30, Math.ceil((nextAt - now) / 1000)))
  const hasVehicle = vehicleLabel !== '' && vehicleLabel !== UNKNOWN
  const hasRoute = routeLabel !== '' && routeLabel !== UNKNOWN
  const request = [hasVehicle ? vehicleLabel : '', hasRoute ? routeLabel : ''].filter(Boolean).join(' · ')

  return (
    <section className="wa-card panel">
      <div className="wa-icon" aria-hidden="true">⏳</div>
      <h2 className="wa-title">รอผู้ดูแลอนุมัติ</h2>
      <p className="wa-text">บัญชีของคุณถูกสร้างแล้ว แต่ยังขับรถไม่ได้จนกว่าผู้ดูแลจะอนุมัติ ปิดหน้านี้ได้ แล้วกลับมาเข้าสู่ระบบอีกครั้งภายหลัง</p>
      <ol className="wa-steps">
        <li className="wa-step wa-done"><span className="wa-dot">✓</span>ส่งคำขอสมัครแล้ว</li>
        <li className="wa-step wa-current" aria-current="step"><span className="wa-dot">2</span>ผู้ดูแลตรวจสอบและอนุมัติ</li>
        <li className="wa-step"><span className="wa-dot">3</span>เข้าสู่ระบบและเริ่มเดินรถ</li>
      </ol>
      <div className="wa-info">
        <div><span>ชื่อผู้ใช้</span><strong>{username}</strong></div>
        {request && <div><span>รถที่ขอขับ</span><strong>{request}</strong></div>}
      </div>
      <button className="primary-action wa-btn" disabled={checking} onClick={() => void check()}>
        {checking ? 'กำลังตรวจสอบ…' : 'ตรวจสอบสถานะอีกครั้ง'}
      </button>
      <p className="wa-hint" role="status">{checking ? 'กำลังตรวจสอบ…' : hint}</p>
      <p className="wa-hint">ตรวจอัตโนมัติอีก {seconds} วินาที</p>
      <button className="wa-btn wa-secondary" onClick={onBack}>กลับไปหน้าเข้าสู่ระบบ</button>
    </section>
  )
}
