import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { API } from '../lib/api'
import { DriverVehicleError, fetchSelfVehicle, isVehicleDisabledResponse, nextDisabledPollDelay, nextDriverAction } from '../lib/driverVehicle'
import type { DriverOutcome, SelfVehicle } from '../lib/driverVehicle'
import { createLatestSender } from '../lib/latestSender'
import { describeLocationFailure, readPermissionState } from '../lib/locationFailure'
import { appendDriverLog, clearDriverLog, formatDriverLog, readDriverLog } from '../lib/driverLog'
import { clearActiveTrip, decideResume, loadActiveTrip, saveActiveTrip } from '../lib/tripMemory'
import { loadSession } from '../lib/session'
import { useLogout } from '../hooks/useLogout'
import { useTransitData } from '../hooks/useTransitData'
import { useWakeLock } from '../hooks/useWakeLock'
import { SimplePage } from '../components/SimplePage'
import type { Vehicle } from '../types'

export default function DriverPage() {
  const session = loadSession()
  const accessToken = session?.token ?? ''
  const assignedVehicle = session?.vehicleId ?? ''
  const logout = useLogout()
  const [message, setMessage] = useState('ยังไม่ได้เริ่มงาน')
  const [error, setError] = useState('')
  const [sendFailed, setSendFailed] = useState(false)
  const [logLines, setLogLines] = useState(() => formatDriverLog(readDriverLog()))
  // The log is always recorded but only shown when the page is opened as /driver?debug=1
  const showLog = new URLSearchParams(window.location.search).has('debug')
  const note = useCallback((text: string) => { appendDriverLog(text); setLogLines(formatDriverLog(readDriverLog())) }, [])
  const [assignedRouteId, setAssignedRouteId] = useState('')
  const [vehicleDisabled, setVehicleDisabled] = useState(false)
  const disabledRef = useRef(false)
  const [watchId, setWatchId] = useState<number | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const latestPosition = useRef<{ latitude: number; longitude: number; accuracy: number } | null>(null)
  const { routes } = useTransitData()
  const assignedRoute = routes.find(route => route.id === assignedRouteId) || null
  const isRunning = watchId !== null
  const screenKeptOn = useWakeLock(isRunning)

  const postVehicle = useCallback((path: 'status' | 'location', body: unknown, signal?: AbortSignal) => fetch(`${API}/api/vehicles/${encodeURIComponent(assignedVehicle)}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
    signal,
  }), [assignedVehicle, accessToken])

  const endSession = useCallback(() => {
    if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current)
    watchIdRef.current = null
    setWatchId(null)
    latestPosition.current = null
    clearActiveTrip()
    note('เซสชันหมดอายุ (401) ออกจากระบบ')
    logout('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่')
  }, [logout, note])
  // The vehicle was switched off by an admin: stop reading GPS, forget the running trip and show the notice.
  const enterDisabled = useCallback(() => {
    if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current)
    watchIdRef.current = null
    setWatchId(null)
    latestPosition.current = null
    clearActiveTrip()
    setError('')
    setSendFailed(false)
    if (!disabledRef.current) note('รถคันนี้ถูกปิดใช้ หยุดอ่าน GPS และหยุดส่งตำแหน่ง')
    disabledRef.current = true
    setVehicleDisabled(true)
  }, [note])
  // Latest handlers for callbacks that must not be recreated (the sender, load check and polling).
  const handlers = useRef({ endSession, disable: enterDisabled })
  type Fix = { latitude: number; longitude: number; accuracy: number }
  const locationSender = useMemo(() => createLatestSender<Fix, { unauthorized: true } | { disabled: true } | { vehicle: Vehicle }>({
    send: async (fix, signal) => {
      const response = await postVehicle('location', fix, signal)
      if (response.status === 401) return { unauthorized: true }
      if (response.status === 409 && isVehicleDisabledResponse(response.status, await response.json().catch(() => null))) return { disabled: true }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return { vehicle: await response.json() as Vehicle }
    },
    onResult: (result, fix) => {
      if ('unauthorized' in result) return endSession()
      if ('disabled' in result) return handlers.current.disable()
      setSendFailed(false)
      setMessage(`${result.vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'} • GPS ±${Math.round(fix.accuracy)} ม.`)
    },
    onError: () => setSendFailed(true),
  }), [postVehicle, endSession])

  useEffect(() => { handlers.current = { endSession, disable: () => { locationSender.cancel(); enterDisabled() } } })

  useEffect(() => () => locationSender.cancel(), [locationSender])

  // Ask the server about this vehicle: its route, and whether an admin has disabled it.
  const selfOutcome = (error: unknown): DriverOutcome => error instanceof DriverVehicleError && error.status === 401 ? 'unauthorized' : 'error'

  useEffect(() => {
    if (!assignedVehicle) return
    let cancelled = false
    fetchSelfVehicle(accessToken, assignedVehicle).then((self: SelfVehicle) => {
      if (cancelled) return
      setAssignedRouteId(self.route_id || '')
      if (nextDriverAction(self.disabled ? 'vehicle_disabled' : 'ok') === 'show_disabled') handlers.current.disable()
    }).catch((failure: unknown) => {
      if (!cancelled && nextDriverAction(selfOutcome(failure)) === 'end_session') handlers.current.endSession()
    })
    return () => { cancelled = true }
  }, [assignedVehicle, accessToken])

  // While disabled, look again every so often (not while the tab is hidden) so the driver can carry on once an admin enables the vehicle.
  useEffect(() => {
    if (!vehicleDisabled || !assignedVehicle) return
    let cancelled = false
    let inFlight = false
    let timer: number | undefined
    const clearTimer = () => { if (timer !== undefined) window.clearTimeout(timer); timer = undefined }
    const schedule = () => {
      clearTimer()
      const delay = nextDisabledPollDelay(true, document.hidden)
      if (!cancelled && delay !== null) timer = window.setTimeout(() => void check(), delay)
    }
    const check = async () => {
      if (inFlight || cancelled) return
      inFlight = true
      clearTimer()
      let outcome: DriverOutcome = 'error'
      let self: SelfVehicle | null = null
      try {
        self = await fetchSelfVehicle(accessToken, assignedVehicle)
        outcome = self.disabled ? 'vehicle_disabled' : 'ok'
      } catch (failure) {
        outcome = selfOutcome(failure)
      }
      inFlight = false
      if (cancelled) return
      const action = nextDriverAction(outcome)
      if (action === 'end_session') return handlers.current.endSession()
      if (action === 'continue' && self) {
        disabledRef.current = false
        setVehicleDisabled(false)
        setAssignedRouteId(self.route_id || '')
        setError('')
        setMessage('ยังไม่ได้เริ่มงาน')
        note('รถเปิดใช้อีกครั้ง กลับสู่สถานะพร้อมเริ่มงาน')
        return
      }
      schedule()
    }
    const onVisibility = () => { if (document.hidden) clearTimer(); else void check() }
    document.addEventListener('visibilitychange', onVisibility)
    schedule()
    return () => {
      cancelled = true
      clearTimer()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [vehicleDisabled, assignedVehicle, accessToken, note])

  const sendStatus = async (status: 'running' | 'offline') => {
    const response = await postVehicle('status', { status })
    if (response.status === 401) return endSession()
    if (response.status === 409 && isVehicleDisabledResponse(response.status, await response.json().catch(() => null))) return 'disabled' as const
    if (!response.ok) throw new Error()
  }

  const stopTrip = async () => {
    note('กดหยุดเดินรถ')
    locationSender.cancel()
    if (watchId !== null) navigator.geolocation.clearWatch(watchId)
    watchIdRef.current = null
    setWatchId(null)
    latestPosition.current = null
    clearActiveTrip()
    try { if (await sendStatus('offline') === 'disabled') { handlers.current.disable(); return } setMessage('หยุดเดินรถแล้ว') } catch { setError('หยุดรถไม่สำเร็จ กรุณาลองใหม่') }
  }

  // Starts reading GPS; also used to start over when the page comes back (a locked phone can leave the old watch dead).
  const beginWatching = (message0 = 'กำลังรอตำแหน่ง GPS ระบบจะเริ่มเดินรถเมื่อได้รับพิกัด') => {
      const id = navigator.geolocation.watchPosition(position => {
        const fix = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }
        latestPosition.current = fix
        locationSender.push(fix)
      }, gpsError => {
        if (gpsError.code !== 1) return setError('ไม่สามารถอ่านตำแหน่ง GPS ได้')
        navigator.geolocation.clearWatch(id)
        locationSender.cancel()
        watchIdRef.current = null
        setWatchId(null)
        const hadFix = latestPosition.current !== null
        latestPosition.current = null
        clearActiveTrip()
        note(`GPS ถูกปฏิเสธ รหัส ${gpsError.code}`)
        void describeLocationFailure(gpsError.code).then(text => setError(`${text} แล้วกดเริ่มใหม่`))
        setMessage('ยังไม่ได้เริ่มงาน')
        if (hadFix) sendStatus('offline').catch(() => undefined)
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 })
      watchIdRef.current = id
      setWatchId(id)
      setMessage(message0)
  }

  const startTrip = async (reason?: string) => {
    if (disabledRef.current) return
    setError('')
    setSendFailed(false)
    if (!navigator.geolocation) return setError('เบราว์เซอร์ไม่รองรับ GPS')
    try {
      beginWatching(reason)
      saveActiveTrip(assignedVehicle)
      note(reason ? `เริ่มวิ่ง: ${reason}` : 'กดเริ่มวิ่ง')
    } catch { setError('เริ่มเดินรถไม่สำเร็จ') }
  }

  // The phone may reload or discard this page while it is locked. If a trip was running and location is already allowed,
  // carry on by itself; otherwise tell the driver to tap start again.
  const resumeTried = useRef(false)
  useEffect(() => {
    if (!assignedVehicle || resumeTried.current) return
    resumeTried.current = true
    const remembered = loadActiveTrip(assignedVehicle)
    note(`ตรวจงานค้าง: ${remembered ? 'มีงานที่จดไว้' : 'ไม่มี'}`)
    if (!remembered) return
    void readPermissionState().then(permission => {
      if (disabledRef.current) { note('รถถูกปิดใช้ ไม่เริ่มวิ่งต่ออัตโนมัติ'); clearActiveTrip(); return }
      const decision = decideResume({ remembered: true, permission })
      note(`สิทธิ์ตำแหน่ง=${permission} → ${decision === 'resume' ? 'เริ่มต่อเอง' : decision === 'ask' ? 'ให้กดเริ่มใหม่' : 'ไม่ทำอะไร'}`)
      // Runs once per vehicle (resumeTried guards a second run), so it must not depend on startTrip.
      if (decision === 'resume') void startTrip('กลับมาส่งตำแหน่งต่ออัตโนมัติ กำลังรอตำแหน่ง GPS')
      else if (decision === 'ask') setMessage('งานก่อนหน้าหยุดลงเพราะหน้าถูกปิดหรือรีเฟรช กดเริ่มวิ่งอีกครั้ง')
      else clearActiveTrip()
    })
  }, [assignedVehicle])

  // Coming back from another app or an unlocked screen: read GPS again and send the last position straight away.
  useEffect(() => {
    if (watchId === null) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      note('แท็บกลับมาแสดง ขณะกำลังวิ่ง เริ่มอ่าน GPS ใหม่')
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current)
      beginWatching('กลับมาที่หน้านี้ กำลังหาตำแหน่งใหม่')
      if (latestPosition.current) locationSender.push(latestPosition.current)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [watchId])

  const opened = useRef(false)
  useEffect(() => {
    if (!opened.current) {
      opened.current = true
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      note(`เปิดหน้าคนขับ (${navigation?.type ?? 'ไม่ทราบ'}, ${document.visibilityState})`)
    }
    const onVisibility = () => note(`หน้า${document.visibilityState === 'visible' ? 'แสดง' : 'ถูกซ่อน/ล็อกจอ'}`)
    const onShow = (event: PageTransitionEvent) => note(`pageshow${event.persisted ? ' (กลับมาจากแคช)' : ''}`)
    const onHide = (event: PageTransitionEvent) => note(`pagehide${event.persisted ? ' (เก็บเข้าแคช)' : ''}`)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onShow)
    window.addEventListener('pagehide', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('pagehide', onHide)
    }
  }, [note])

  useEffect(() => {
    if (watchId === null || !assignedVehicle) return
    const heartbeat = window.setInterval(() => {
      const position = latestPosition.current
      if (position) locationSender.push(position)
    }, 10000)
    return () => window.clearInterval(heartbeat)
  }, [assignedVehicle, locationSender, watchId])

  const noVehicle = session !== null && !assignedVehicle
  useEffect(() => { if (noVehicle) logout('บัญชีนี้ยังไม่มีรถประจำตัว') }, [noVehicle, logout])

  useEffect(() => () => { if (watchId !== null) navigator.geolocation.clearWatch(watchId) }, [watchId])

  if (!session) return <Navigate to="/login" replace />
  if (!assignedVehicle) return null

  return (
    <SimplePage
      title="ศูนย์ควบคุมคนขับ"
      subtitle="ส่งตำแหน่งรถให้ผู้โดยสารแบบเรียลไทม์"
      onLogout={() => { if (!vehicleDisabled) void stopTrip(); logout() }}
    >
      <section className="driver-panel panel">
        <div className="driver-heading">
          <div>
            <p className="eyebrow">รถประจำตัว</p>
            <h2>{assignedVehicle}</h2>
          </div>
          <span className={`status-badge ${isRunning ? 'status-running' : 'status-idle'}`}>
            {isRunning ? 'กำลังเชื่อมต่อ GPS' : vehicleDisabled ? 'ปิดใช้งาน' : 'ยังไม่เริ่มงาน'}
          </span>
        </div>
        <p className="muted">{assignedRoute?.name} • {assignedRoute?.label}</p>
        {vehicleDisabled ? (
          <div className="dv-disabled" role="alert">รถคันนี้ถูกปิดใช้ ติดต่อผู้ดูแล</div>
        ) : (
          <div className={`gps-status ${isRunning ? 'gps-active' : ''}`}>
            <b>{isRunning ? 'กำลังรอ/ส่ง GPS' : 'ยังไม่เริ่มงาน'}</b>
            <span>{message}</span>
          </div>
        )}
        {isRunning && (
          <p className="muted">
            {screenKeptOn ? 'กันหน้าจอดับอยู่ระหว่างเดินรถ' : 'กันหน้าจอดับไม่ได้ กรุณาเปิดหน้านี้ค้างไว้และอย่าล็อกจอ'}
          </p>
        )}
        {vehicleDisabled ? null : isRunning ? (
          <button className="danger primary-action" onClick={stopTrip}>
            หยุดเดินรถ
          </button>
        ) : (
          <button className="primary-action" onClick={() => void startTrip()}>
            เริ่มวิ่งวันนี้และแชร์ GPS
          </button>
        )}
        <button className="secondary full-action" onClick={() => { if (!vehicleDisabled) void stopTrip(); logout() }}>
          ออกจากระบบ
        </button>
        {showLog && (
          <details className="driver-log">
            <summary>บันทึกการทำงาน (ถ่ายภาพหน้านี้ส่งให้ผู้พัฒนาเมื่อมีปัญหา)</summary>
            <ul>
              {logLines.length === 0 ? <li>ยังไม่มีบันทึก</li> : logLines.map((line, index) => <li key={index}>{line}</li>)}
            </ul>
            <button className="secondary" onClick={() => { clearDriverLog(); setLogLines([]) }}>ล้างบันทึก</button>
          </details>
        )}
        <p className="error">{error || (sendFailed ? 'ส่งตำแหน่ง GPS ไม่สำเร็จ ระบบจะลองส่งใหม่อัตโนมัติ' : '')}</p>
      </section>
    </SimplePage>
  )
}
