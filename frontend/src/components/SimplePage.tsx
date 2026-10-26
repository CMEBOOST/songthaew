import { Link } from 'react-router-dom'
import { SessionNav } from './SessionNav'

export function SimplePage({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <div className="simple-page"><header className="topbar"><div className="brand">🚐 <span>Songthaew Ubon <b>Live</b></span></div><nav><Link to="/">ผู้โดยสาร</Link><SessionNav withLogout /></nav></header><main><p className="eyebrow">SONGTHAEW UBON LIVE</p><h1>{title}</h1><p className="muted">{subtitle}</p>{children}</main></div>
}
