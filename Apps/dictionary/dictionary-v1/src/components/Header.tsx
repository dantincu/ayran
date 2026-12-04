import type { ReactNode } from 'react'
import { back } from '../router.ts'
import SyncIndicator from './SyncIndicator.tsx'

/** The bar at the top of every screen: back (except on the home screen), a title, how Filen is doing, actions. */
export default function Header({ title, subtitle, showBack = true, children }: {
  title: string
  subtitle?: string
  showBack?: boolean
  children?: ReactNode
}) {
  return (
    <header className="header">
      {showBack && (
        <button className="icon-button" onClick={back} aria-label="Back">
          ←
        </button>
      )}
      <div className="header-title">
        <h1>{title}</h1>
        {subtitle && <div className="header-subtitle">{subtitle}</div>}
      </div>
      <div className="header-actions">
        <SyncIndicator />
        {children}
      </div>
    </header>
  )
}
