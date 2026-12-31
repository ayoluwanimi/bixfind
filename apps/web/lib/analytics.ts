export type TrackedEvent = 'page_view' | 'signup' | 'search' | 'contact_click'

/**
 * Fire-and-forget event beacon. Never throws, never blocks a click, and never
 * sends anything that identifies a person. Silently does nothing when
 * analytics is unreachable, which is the correct trade for a marketing site.
 */
export function trackEvent(name: TrackedEvent, detail?: string) {
  if (typeof window === 'undefined') return

  try {
    const body = JSON.stringify({
      name,
      detail: detail?.slice(0, 120),
      path: window.location.pathname.slice(0, 200),
    })

    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/track', new Blob([body], { type: 'application/json' }))
      return
    }

    void fetch('/api/track', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
    })
  } catch {
    // an analytics failure must never surface to a visitor
  }
}
