'use client'

import { PLATFORMS, type PlatformKey } from '@/lib/youtube/studioRules'
import footage from '@/components/footage/footage.module.css'

import s from './redesign.module.css'

const LOGO: Record<PlatformKey, { letters: string; cls: string }> = {
  youtube: { letters: 'YT', cls: s.logoYouTube },
  facebook: { letters: 'f', cls: s.logoFacebook },
  instagram: { letters: 'IG', cls: s.logoInstagram },
}

type Props = {
  youtube: { connected: boolean; channelTitle: string }
  meta: { connected: boolean; igConnected: boolean; pageName: string; igUsername: string }
  selected: PlatformKey[]
  onToggle: (key: PlatformKey) => void
  disabled: boolean
}

/**
 * One card per platform. Only connected and ready platforms can be selected.
 * For now only YouTube is shown; Facebook and Instagram are hidden until they are released.
 */
const SHOWN_PLATFORMS: PlatformKey[] = ['youtube']

export function PlatformCards({ youtube, meta, selected, onToggle, disabled }: Props) {
  return (
    <div className={s.cards}>
      {PLATFORMS.filter((p) => SHOWN_PLATFORMS.includes(p.key)).map((p) => {
        const connected = p.key === 'youtube' ? youtube.connected : p.key === 'instagram' ? meta.igConnected : false
        const canSelect = connected && p.ready
        const on = selected.includes(p.key)
        const account =
          p.key === 'youtube' ? youtube.channelTitle : p.key === 'facebook' ? meta.pageName : meta.igUsername ? `@${meta.igUsername}` : ''
        return (
          <div key={p.key} className={`${s.platformCard} ${on ? s.platformCardOn : ''}`}>
            <div className={s.platformTop}>
              <span className={`${s.logo} ${LOGO[p.key].cls}`} aria-hidden="true">
                {LOGO[p.key].letters}
              </span>
              <div>
                <strong>{p.name}</strong>
                <div>
                  <span className={`${s.pill} ${connected ? s.pillOk : s.pillOff}`}>{connected ? 'Connected' : 'Not connected'}</span>
                </div>
              </div>
            </div>

            {connected && account && <p className={s.account}>{p.key === 'youtube' ? 'Channel' : p.key === 'facebook' ? 'Page' : 'Account'}: {account}</p>}

            <label className={s.check}>
              <input type="checkbox" checked={on} disabled={disabled || !canSelect} onChange={() => onToggle(p.key)} />
              {!p.ready ? 'Not in this release' : canSelect ? `Publish to ${p.name}` : 'Connect first to select'}
            </label>

            {!connected && p.key === 'youtube' && (
              <a className={footage.linkButton} href="/api/youtube/connect/start">
                Connect LokLens YouTube
              </a>
            )}
            {!connected && p.key === 'instagram' && (
              <a className={footage.linkButton} href="/api/meta/connect/start">
                Connect Instagram
              </a>
            )}
          </div>
        )
      })}
    </div>
  )
}
