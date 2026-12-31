'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { trackEvent } from '@/lib/analytics'

/**
 * Counts page views, including client-side navigations, and contact taps.
 * Mounted once in the root layout. Admin screens are excluded so staff work
 * does not inflate the visitor baseline.
 */
export default function SiteAnalytics() {
  const pathname = usePathname()

  useEffect(() => {
    if (!pathname || pathname.startsWith('/admin')) return
    trackEvent('page_view', pathname)
  }, [pathname])

  useEffect(() => {
    function onClick(event: MouseEvent) {
      const link = (event.target as HTMLElement | null)?.closest?.('a')
      const href = link?.getAttribute('href') || ''
      if (!href) return

      if (href === '#contact') return trackEvent('contact_click', 'section')
      if (/^tel:/i.test(href)) return trackEvent('contact_click', 'phone')
      if (/wa\.me|whatsapp/i.test(href)) return trackEvent('contact_click', 'whatsapp')
      if (/^mailto:/i.test(href)) return trackEvent('contact_click', 'email')
    }

    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  return null
}
