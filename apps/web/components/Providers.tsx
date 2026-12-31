'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { useState, type ReactNode } from 'react'

// Its own file, so only the homepage downloads it.
const NewYearBus = dynamic(() => import('@/components/new-year/NewYearBus'))

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient())
  const pathname = usePathname()

  return (
    <QueryClientProvider client={queryClient}>
      {pathname === '/' && <NewYearBus />}
      {children}
    </QueryClientProvider>
  )
}
