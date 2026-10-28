import { useEffect, useId, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { ReportError, submitReport } from '../lib/reports'

const MAX_MESSAGE = 2000
const MAX_IMAGES = 3
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

type Picked = { file: File; url: string }

type Props = { open: boolean; onClose: () => void; routeId: string | null }

export function ReportDialog({ open, onClose, routeId }: Props) {
  // The form is mounted only while open, so closing resets everything and revokes object URLs.
  return open ? <ReportForm onClose={onClose} routeId={routeId} /> : null
}

function ReportForm({ onClose, routeId }: { onClose: () => void; routeId: string | null }) {
  const titleId = useId()
  const [message, setMessage] = useState('')
  const [images, setImages] = useState<Picked[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const sendingRef = useRef(false)
  const imagesRef = useRef<Picked[]>([])
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })
  useEffect(() => { imagesRef.current = images }, [images])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    textareaRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sendingRef.current) onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      imagesRef.current.forEach(item => URL.revokeObjectURL(item.url))
      opener?.focus()
    }
  }, [])

  useEffect(() => { if (done) closeRef.current?.focus() }, [done])

  const requestClose = () => { if (!sendingRef.current) onClose() }

  const pickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? [])
    event.target.value = ''
    let problem = ''
    const accepted: File[] = []
    for (const file of chosen) {
      if (!ALLOWED_TYPES.includes(file.type)) problem = 'ไฟล์ที่แนบต้องเป็นรูป JPEG, PNG หรือ WebP'
      else if (file.size > MAX_IMAGE_BYTES) problem = 'รูปแต่ละรูปต้องไม่เกิน 5 MB'
      else if (images.length + accepted.length >= MAX_IMAGES) problem = 'แนบรูปได้ไม่เกิน 3 รูป'
      else accepted.push(file)
    }
    setNotice(problem)
    const picked = accepted.map(file => ({ file, url: URL.createObjectURL(file) }))
    if (picked.length) setImages(current => [...current, ...picked])
  }

  const removeImage = (url: string) => {
    URL.revokeObjectURL(url)
    setImages(current => current.filter(item => item.url !== url))
    setNotice('')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const text = message.trim()
    if (!text || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setError('')
    try {
      await submitReport({ message: text, images: images.map(item => item.file), routeId, page: window.location.pathname })
      setDone(true)
    } catch (caught) {
      setError(caught instanceof ReportError ? caught.message : 'ส่งเรื่องไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  return (
    <div className="report-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) requestClose() }}>
      <div className="report-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        {done ? (
          <div className="report-thanks">
            <h2 id={titleId}>แจ้งปัญหาการใช้งาน</h2>
            <p>ขอบคุณที่ช่วยเราพัฒนา เราจะรีบแก้ปัญหาที่ท่านส่งมาให้เร็วที่สุด</p>
            <button ref={closeRef} type="button" className="primary-action" onClick={onClose}>ปิด</button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <p className="eyebrow">REPORT A PROBLEM</p>
            <h2 id={titleId}>แจ้งปัญหาการใช้งาน</h2>
            <label className="report-field">
              <span>รายละเอียดปัญหา <b aria-hidden="true">*</b></span>
              <textarea
                ref={textareaRef}
                value={message}
                onChange={event => setMessage(event.target.value)}
                maxLength={MAX_MESSAGE}
                rows={5}
                required
                readOnly={sending}
                placeholder="เล่าปัญหาที่พบให้เราฟัง..."
              />
              <small className="report-counter">{message.length}/{MAX_MESSAGE}</small>
            </label>
            <label className="report-field">
              <span>รูปภาพ / ภาพหน้าจอ (ไม่บังคับ)</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={pickFiles} disabled={sending} />
            </label>
            {notice && <p className="error report-notice" role="alert">{notice}</p>}
            {images.length > 0 && (
              <ul className="report-thumbs">
                {images.map(item => (
                  <li key={item.url}>
                    <img src={item.url} alt={item.file.name} />
                    <button type="button" className="report-thumb-remove" aria-label={`ลบรูป ${item.file.name}`} onClick={() => removeImage(item.url)} disabled={sending}>×</button>
                  </li>
                ))}
              </ul>
            )}
            {error && <p className="error report-notice" role="alert">{error}</p>}
            <div className="report-actions">
              <button type="button" className="secondary" onClick={requestClose} disabled={sending}>ยกเลิก</button>
              <button type="submit" disabled={sending || !message.trim()}>{sending ? 'กำลังส่ง...' : 'ส่งเรื่อง'}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
