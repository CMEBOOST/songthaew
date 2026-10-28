import { Link } from 'react-router-dom'
import { SessionNav } from './SessionNav'

export function SimplePage({ title, subtitle, children, onLogout }: { title: string; subtitle: string; children: React.ReactNode; onLogout?: () => void }) {
  return (
    <div className="simple-page">
      <header className="topbar">
        <div className="brand">
          <img src="/icon.png" alt="" className="brand-icon" />
          <span>Songthaew Ubon <b className="brand-live">Live</b></span>
        </div>
        <nav>
          <Link to="/">ผู้โดยสาร</Link>
          <SessionNav withLogout onLogout={onLogout} />
        </nav>
      </header>
      <main>
        <p className="eyebrow">SONGTHAEW UBON LIVE</p>
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
        {children}
      </main>
    </div>
  )
}
