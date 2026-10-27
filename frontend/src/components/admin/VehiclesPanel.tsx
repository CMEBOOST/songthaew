import { useCallback, useEffect, useRef, useState } from 'react'
import type { RouteData } from '../../types'
import { AdminError } from '../../lib/adminDrivers'
import {
  countVehicles, disableConfirmText, disableVehicle, disabledNotice, enableVehicle, enabledNotice, fetchAdminVehicles,
  filterVehicles, resolveVehicleSelection, vehicleBadge, vehicleStillValid,
} from '../../lib/adminVehicles'
import type { AdminVehicle, VehicleFilter } from '../../lib/adminVehicles'

type Props = { token: string; routes: RouteData[]; onUnauthorized: () => void; onChanged: () => void }

const NETWORK = 'เชื่อมต่อไม่สำเร็จ ลองใหม่อีกครั้ง'
const FILTERS: { key: VehicleFilter; label: string }[] = [
  { key: 'all', label: 'ทั้งหมด' }, { key: 'active', label: 'ใช้งานอยู่' }, { key: 'disabled', label: 'ปิดใช้' },
]
const TONE_CLASS = { success: 'ad-pill-active', muted: 'ad-pill-inactive', warning: 'ad-pill-pending' } as const

export function VehiclesPanel({ token, routes, onUnauthorized, onChanged }: Props) {
  const [vehicles, setVehicles] = useState<AdminVehicle[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<VehicleFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [formVehicleId, setFormVehicleId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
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
      const list = await fetchAdminVehicles(latest.current.token)
      if (!mounted.current || mine !== seq.current) return
      setVehicles(list)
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

  const visible = filterVehicles(vehicles, filter)
  const activeId = resolveVehicleSelection(visible, selectedId)
  const selected = visible.find(v => v.id === activeId) ?? null
  const counts = countVehicles(vehicles)
  const routeName = (id: string) => routes.find(r => r.id === id)?.name || 'ไม่ทราบสาย'
  const directionLabel = (v: AdminVehicle) => v.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'

  const closeForms = () => { setConfirming(false); setFormVehicleId(null) }

  if (confirming && !vehicleStillValid(formVehicleId, activeId)) closeForms()

  useEffect(() => {
    if (confirming) formRef.current?.querySelector<HTMLElement>('button:not(.danger):not(:disabled)')?.focus()
  }, [confirming])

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

  const openConfirm = (v: AdminVehicle) => { closeForms(); setNotice(''); setFormVehicleId(v.id); setConfirming(true) }
  const confirmDisable = (v: AdminVehicle) => {
    if (!vehicleStillValid(formVehicleId, v.id)) { closeForms(); return }
    void run(async () => { await disableVehicle(token, v.id); return disabledNotice(v.id) })
  }
  const enable = (v: AdminVehicle) => { void run(async () => { await enableVehicle(token, v.id); return enabledNotice(v.id) }) }

  const badge = (v: AdminVehicle) => { const b = vehicleBadge(v); return <span className={`ad-pill ${TONE_CLASS[b.tone]}`}>{b.label}</span> }
  const text = selected && confirming ? disableConfirmText(selected) : null

  return <div className="ad-drivers">
    <header className="ad-page-head"><h2 className="ad-page-title">รถ</h2><p className="ad-page-sub">ปิดใช้รถที่เลิกวิ่ง หรือเปิดใช้อีกครั้ง</p></header>
    <div className="ad-pills" role="group" aria-label="กรองตามสถานะ">
      {FILTERS.map(f => <button key={f.key} type="button" className={`ad-filter${filter === f.key ? ' active' : ''}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} {counts[f.key]}</button>)}
    </div>
    {notice && <p className="ad-notice" role="status">{notice}</p>}
    {loadError && <p className="error ad-error" role="alert">{loadError}</p>}
    {error && <p className="error ad-error" role="alert">{error}</p>}
    <div className="ad-split">
      <section className="ad-card ad-split-list" aria-label="รายการรถ">
        {!loaded ? (loadError ? <p className="ad-empty">โหลดรายการไม่สำเร็จ</p> : <p className="ad-empty">กำลังโหลด...</p>) : visible.length === 0 ? <p className="ad-empty">ไม่มีรถในหมวดนี้</p> : <ul className="ad-list">
          {visible.map(v => <li key={v.id} className="ad-driver-li">
            <button type="button" className={`ad-driver-row${v.id === activeId ? ' selected' : ''}`} aria-pressed={v.id === activeId} onClick={() => select(v.id)}>
              <span className="ad-driver-main"><b className="ad-driver-name">{v.id}</b><small>{routeName(v.route_id)} · {directionLabel(v)}</small></span>
              <span className="ad-driver-side">
                {badge(v)}
                <small>{v.driver ? v.driver.username : 'ไม่มีคนขับ'}</small>
              </span>
            </button>
          </li>)}
        </ul>}
      </section>
      <section className="ad-card ad-detail" ref={cardRef} aria-label="รายละเอียดรถ">
        {!selected ? <p className="ad-empty">เลือกรถจากรายการ</p> : <>
          <div className="ad-detail-head"><h3 className="ad-detail-name">{selected.id}</h3>{badge(selected)}</div>
          <dl className="ad-facts">
            <dt>สาย</dt><dd>{routeName(selected.route_id)}</dd>
            <dt>ทิศ</dt><dd>{directionLabel(selected)}</dd>
            <dt>คนขับ</dt><dd>{selected.driver ? selected.driver.username : 'ไม่มีคนขับ'}</dd>
          </dl>
          {!confirming && <div className="ad-actions">
            {selected.disabled
              ? <button type="button" className="ad-btn primary" disabled={busy} onClick={() => enable(selected)}>เปิดใช้อีกครั้ง</button>
              : <button type="button" className="ad-btn danger" disabled={busy} onClick={() => openConfirm(selected)}>ปิดใช้</button>}
          </div>}
          {text && <div className="ad-confirm" ref={formRef}><p className="ad-confirm-title">{text.title}</p>
            {text.lines.map(line => <p key={line} className="ad-page-sub">{line}</p>)}
            <div className="ad-actions">
              <button type="button" className="ad-btn danger" disabled={busy} onClick={() => confirmDisable(selected)}>ยืนยันปิดใช้</button>
              <button type="button" className="ad-btn" disabled={busy} onClick={closeForms}>ยกเลิก</button>
            </div></div>}
        </>}
      </section>
    </div>
  </div>
}
