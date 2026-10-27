import { useCallback, useEffect, useRef, useState } from 'react'
import type { Vehicle } from '../../types'
import {
  AdminError, SUSPEND_REASONS, actionsFor, approveDriver, availableVehicles, changeDriverVehicle, combineSuspendReason,
  countByStatus, fetchDrivers, filterDrivers, formStillValid, isValidPin, reactivateDriver, rejectDriver, resetDriverPin, resolveSelection,
  statusLabel, suspendDriver,
} from '../../lib/adminDrivers'
import type { DriverAccount, DriverAction, DriverStatus } from '../../lib/adminDrivers'

type Props = { token: string; vehicles: Vehicle[]; onUnauthorized: () => void; onChanged: () => void }
type Filter = 'all' | DriverStatus
type Mode = 'reject' | 'suspend' | 'vehicle' | 'pin' | null

const NETWORK = 'เชื่อมต่อไม่สำเร็จ ลองใหม่อีกครั้ง'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'ทั้งหมด' }, { key: 'pending', label: 'รออนุมัติ' }, { key: 'active', label: 'ใช้งานอยู่' }, { key: 'inactive', label: 'ระงับ' },
]
const ACTION_LABEL: Record<DriverAction, string> = {
  approve: 'อนุมัติ', reject: 'ปฏิเสธ', vehicle: 'เปลี่ยนรถ', pin: 'ตั้ง PIN ใหม่', suspend: 'ระงับบัญชี', reactivate: 'เปิดใช้อีกครั้ง',
}

function formatTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })
}

function secondary(d: DriverAccount): string {
  if (d.status === 'inactive') return d.status_note ? `ระงับ: ${d.status_note}` : 'ระงับ'
  if (d.last_login_at) return `เข้าใช้ล่าสุด ${formatTime(d.last_login_at)}`
  if (d.created_at) return `สมัครเมื่อ ${formatTime(d.created_at)}`
  return ''
}

export function DriversPanel({ token, vehicles, onUnauthorized, onChanged }: Props) {
  const [drivers, setDrivers] = useState<DriverAccount[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>(null)
  const [formDriverId, setFormDriverId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [reasonChoice, setReasonChoice] = useState(SUSPEND_REASONS[0])
  const [reasonOther, setReasonOther] = useState('')
  const [vehicleChoice, setVehicleChoice] = useState('')
  const [pin, setPin] = useState('')
  const [formError, setFormError] = useState('')
  const mounted = useRef(true)
  const busyRef = useRef(false)
  const seq = useRef(0)
  const cardRef = useRef<HTMLElement | null>(null)
  const formRef = useRef<HTMLDivElement | null>(null)
  const latest = useRef({ token, onUnauthorized, onChanged })
  useEffect(() => { latest.current = { token, onUnauthorized, onChanged } })

  const handleError = useCallback((err: unknown) => {
    if (!mounted.current) return
    if (err instanceof AdminError) {
      if (err.status === 401) { latest.current.onUnauthorized(); return }
      setError(err.status === 0 ? NETWORK : err.message)
    } else setError(NETWORK)
  }, [])

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const list = await fetchDrivers(latest.current.token)
      if (!mounted.current || mine !== seq.current) return
      setDrivers(list)
      setLoaded(true)
      setLoadError('')
    } catch (err) {
      if (mine !== seq.current || !mounted.current) return
      if (err instanceof AdminError && err.status === 401) latest.current.onUnauthorized()
      else setLoadError(err instanceof AdminError && err.status !== 0 ? err.message : NETWORK)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void load()
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, 30000)
    return () => { mounted.current = false; window.clearInterval(timer) }
  }, [load])

  const visible = filterDrivers(drivers, filter)
  const activeId = resolveSelection(visible, selectedId)
  const selected = visible.find(d => d.id === activeId) ?? null
  const counts = countByStatus(drivers)
  const freeVehicles = availableVehicles(vehicles, drivers)

  const closeForms = () => { setMode(null); setFormDriverId(null); setFormError(''); setReasonChoice(SUSPEND_REASONS[0]); setReasonOther(''); setVehicleChoice(''); setPin('') }

  if (mode !== null && !formStillValid(formDriverId, activeId)) closeForms()

  useEffect(() => {
    if (mode !== null) formRef.current?.querySelector<HTMLElement>('select, input, button:not(.danger):not(:disabled)')?.focus()
  }, [mode])

  const select = (id: string) => {
    if (id !== activeId) { closeForms(); setNotice(''); setError('') }
    setSelectedId(id)
    window.requestAnimationFrame(() => {
      if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 700px)').matches) {
        cardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }
    })
  }

  const run = async (task: () => Promise<string>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const message = await task()
      if (!mounted.current) return
      setNotice(message)
      closeForms()
      await load()
      if (mounted.current) latest.current.onChanged()
    } catch (err) {
      if (!mounted.current) return
      setNotice('')
      handleError(err)
      if (err instanceof AdminError && (err.status === 409 || err.status === 404)) {
        closeForms()
        await load()
        if (mounted.current) latest.current.onChanged()
      }
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const act = (d: DriverAccount, action: DriverAction) => {
    if (action === 'approve') void run(async () => { await approveDriver(token, d.id); return `อนุมัติ ${d.username} แล้ว` })
    else if (action === 'reactivate') void run(async () => { await reactivateDriver(token, d.id); return `เปิดใช้งาน ${d.username} อีกครั้ง` })
    else { closeForms(); setNotice(''); setFormDriverId(d.id); setMode(action) }
  }

  const confirmSuspend = (d: DriverAccount) => {
    if (!formStillValid(formDriverId, d.id)) { closeForms(); return }
    const reason = combineSuspendReason(reasonChoice, reasonOther)
    if (!reason) { setFormError('ระบุเหตุผลก่อน'); return }
    void run(async () => { await suspendDriver(token, d.id, reason); return `ระงับ ${d.username} แล้ว มีผลทันที` })
  }
  const confirmReject = (d: DriverAccount) => !formStillValid(formDriverId, d.id) ? closeForms() : void run(async () => { await rejectDriver(token, d.id); return 'ปฏิเสธคำขอแล้ว' })
  const confirmVehicle = (d: DriverAccount) => {
    if (!formStillValid(formDriverId, d.id)) { closeForms(); return }
    if (!vehicleChoice) { setFormError('เลือกรถก่อน'); return }
    void run(async () => { await changeDriverVehicle(token, d.id, vehicleChoice); return `เปลี่ยนรถของ ${d.username} เป็น ${vehicleChoice}` })
  }
  const confirmPin = (d: DriverAccount) => {
    if (!formStillValid(formDriverId, d.id)) { closeForms(); return }
    if (!isValidPin(pin)) { setFormError('PIN ต้องเป็นตัวเลข 4-6 หลัก'); return }
    void run(async () => { await resetDriverPin(token, d.id, pin); return `ตั้ง PIN ใหม่ให้ ${d.username} แล้ว` })
  }

  const cancel = <button type="button" className="ad-btn" disabled={busy} onClick={closeForms}>ยกเลิก</button>

  return <div className="ad-drivers">
    <header className="ad-page-head"><h2 className="ad-page-title">คนขับ</h2><p className="ad-page-sub">อนุมัติ ระงับ และกำหนดรถให้บัญชีคนขับ</p></header>
    <div className="ad-pills" role="group" aria-label="กรองตามสถานะ">
      {FILTERS.map(f => <button key={f.key} type="button" className={`ad-filter${filter === f.key ? ' active' : ''}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} {counts[f.key]}</button>)}
    </div>
    {notice && <p className="ad-notice" role="status">{notice}</p>}
    {loadError && <p className="error ad-error" role="alert">{loadError}</p>}
    {error && <p className="error ad-error" role="alert">{error}</p>}
    <div className="ad-split">
      <section className="ad-card ad-split-list" aria-label="รายการคนขับ">
        {!loaded ? (loadError ? <p className="ad-empty">โหลดรายการไม่สำเร็จ</p> : <p className="ad-empty">กำลังโหลด...</p>) : visible.length === 0 ? <p className="ad-empty">ไม่มีบัญชีในหมวดนี้</p> : <ul className="ad-list">
          {visible.map(d => <li key={d.id} className="ad-driver-li">
            <button type="button" className={`ad-driver-row${d.id === activeId ? ' selected' : ''}`} aria-pressed={d.id === activeId} onClick={() => select(d.id)}>
              <span className="ad-driver-main"><b className="ad-driver-name">{d.username}</b>{secondary(d) && <small>{secondary(d)}</small>}</span>
              <span className="ad-driver-side">
                <span className={`ad-pill ad-pill-${d.status}`}>{statusLabel(d.status)}</span>
                {d.vehicle_id && <small>รถ {d.vehicle_id}</small>}
              </span>
            </button>
          </li>)}
        </ul>}
      </section>
      <section className="ad-card ad-detail" ref={cardRef} aria-label="รายละเอียดบัญชี">
        {!selected ? <p className="ad-empty">เลือกบัญชีจากรายการ</p> : <>
          <div className="ad-detail-head"><h3 className="ad-detail-name">{selected.username}</h3><span className={`ad-pill ad-pill-${selected.status}`}>{statusLabel(selected.status)}</span></div>
          <dl className="ad-facts">
            {selected.vehicle_id && <><dt>รถ</dt><dd>{selected.vehicle_id}</dd></>}
            {selected.status === 'inactive' && selected.status_note && <><dt>เหตุผลที่ระงับ</dt><dd>{selected.status_note}</dd></>}
            {selected.created_at && <><dt>สมัครเมื่อ</dt><dd>{formatTime(selected.created_at)}</dd></>}
            {selected.last_login_at && <><dt>เข้าใช้ล่าสุด</dt><dd>{formatTime(selected.last_login_at)}</dd></>}
          </dl>
          {mode === null && <div className="ad-actions">
            {actionsFor(selected.status).map(a => <button key={a} type="button" className={`ad-btn${a === 'approve' || a === 'reactivate' ? ' primary' : ''}${a === 'reject' || a === 'suspend' ? ' danger' : ''}`} disabled={busy} onClick={() => act(selected, a)}>{ACTION_LABEL[a]}</button>)}
          </div>}
          {mode === 'reject' && <div className="ad-confirm" ref={formRef}><p className="ad-confirm-title">ปฏิเสธคำขอของ {selected.username}?</p>
            <div className="ad-actions"><button type="button" className="ad-btn danger" disabled={busy} onClick={() => confirmReject(selected)}>ยืนยันปฏิเสธ</button>{cancel}</div></div>}
          {mode === 'suspend' && <div className="ad-confirm" ref={formRef}><p className="ad-confirm-title">ระงับ {selected.username}?</p>
            <label className="ad-field">เหตุผล<select value={reasonChoice} disabled={busy} onChange={e => { setReasonChoice(e.target.value); setFormError('') }}>{SUSPEND_REASONS.map(r => <option key={r} value={r}>{r}</option>)}</select></label>
            {reasonChoice === 'อื่นๆ' && <label className="ad-field">ระบุเหตุผล<input type="text" value={reasonOther} maxLength={200} disabled={busy} onChange={e => { setReasonOther(e.target.value); setFormError('') }} /></label>}
            {formError && <p className="error" role="alert">{formError}</p>}
            <div className="ad-actions"><button type="button" className="ad-btn danger" disabled={busy} onClick={() => confirmSuspend(selected)}>ยืนยันระงับ</button>{cancel}</div></div>}
          {mode === 'vehicle' && <div className="ad-confirm" ref={formRef}><p className="ad-confirm-title">เปลี่ยนรถของ {selected.username}</p>
            {freeVehicles.length === 0 ? <p className="ad-empty">ไม่มีรถว่าง</p> : <label className="ad-field">รถที่ว่าง<select value={vehicleChoice} disabled={busy} onChange={e => { setVehicleChoice(e.target.value); setFormError('') }}><option value="">เลือกรถ</option>{freeVehicles.map(v => <option key={v.id} value={v.id}>{v.id}</option>)}</select></label>}
            {formError && <p className="error" role="alert">{formError}</p>}
            <div className="ad-actions"><button type="button" className="ad-btn primary" disabled={busy || freeVehicles.length === 0} onClick={() => confirmVehicle(selected)}>บันทึก</button>{cancel}</div></div>}
          {mode === 'pin' && <div className="ad-confirm" ref={formRef}><p className="ad-confirm-title">ตั้ง PIN ใหม่ให้ {selected.username}</p>
            <label className="ad-field">PIN ใหม่ (ตัวเลข 4-6 หลัก)<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} disabled={busy} onChange={e => { setPin(e.target.value.replace(/\D/g, '')); setFormError('') }} /></label>
            {formError && <p className="error" role="alert">{formError}</p>}
            <div className="ad-actions"><button type="button" className="ad-btn primary" disabled={busy} onClick={() => confirmPin(selected)}>ตั้ง PIN</button>{cancel}</div></div>}
        </>}
      </section>
    </div>
  </div>
}
