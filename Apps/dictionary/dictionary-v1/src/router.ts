// A tiny hash router: every screen is a history entry, so Android's back button goes back a screen.
import { useEffect, useState } from 'react'

export type Route =
  | { name: 'languages' }
  | { name: 'settings' }
  | { name: 'language'; index: number; query: string }
  | { name: 'entry'; index: number; file: string }
  | { name: 'edit'; index: number; file: string | null; word: string }

export function parseRoute(hash: string): Route {
  const [path, search = ''] = hash.replace(/^#/, '').split('?')
  const params = new URLSearchParams(search)
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'settings') return { name: 'settings' }
  if (parts[0] === 'lang' && parts[1] !== undefined) {
    const index = Number(parts[1])
    if (parts[2] === 'new') return { name: 'edit', index, file: null, word: params.get('word') ?? '' }
    if (parts[2] === 'entry' && parts[3] !== undefined) {
      if (parts[4] === 'edit') return { name: 'edit', index, file: parts[3], word: '' }
      return { name: 'entry', index, file: parts[3] }
    }
    return { name: 'language', index, query: params.get('q') ?? '' }
  }
  return { name: 'languages' }
}

export function href(route: Route): string {
  const enc = encodeURIComponent
  switch (route.name) {
    case 'languages':
      return '#/'
    case 'settings':
      return '#/settings'
    case 'language':
      return `#/lang/${route.index}` + (route.query ? `?q=${enc(route.query)}` : '')
    case 'entry':
      return `#/lang/${route.index}/entry/${enc(route.file)}`
    case 'edit':
      return route.file === null
        ? `#/lang/${route.index}/new` + (route.word ? `?word=${enc(route.word)}` : '')
        : `#/lang/${route.index}/entry/${enc(route.file)}/edit`
  }
}

export function go(route: Route) {
  window.location.hash = href(route)
}

/** Changes the current history entry instead of adding one (typing in the search box, say). */
export function replace(route: Route) {
  window.history.replaceState(null, '', href(route))
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

export function back() {
  window.history.back()
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  useEffect(() => {
    const update = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  return route
}

/** Goes back one screen and then shows `route` in its place (after saving, say, so back doesn't return to the editor). */
export function backThenReplace(route: Route) {
  const onPop = () => {
    window.removeEventListener('popstate', onPop)
    replace(route)
  }
  window.addEventListener('popstate', onPop)
  window.history.back()
}
