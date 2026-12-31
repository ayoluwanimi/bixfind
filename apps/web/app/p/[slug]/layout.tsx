import { getProviderTheme, ProviderThemeProvider } from '@bixfind/core'
import { getPublishedSite, themeFields } from './site-data'

export default async function PublicProfileLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const site = await getPublishedSite(slug)
  const website = site ? themeFields(site) : null
  const theme = getProviderTheme(website)

  return (
    <ProviderThemeProvider website={website}>
      <div
        style={{
          '--palette-primary': theme.palette[0],
          '--palette-background': theme.palette[1],
          '--palette-accent': theme.palette[2],
          '--font-body': theme.fontFamily,
          '--font-heading': theme.headingFontFamily,
          fontFamily: theme.fontFamily,
        } as React.CSSProperties}
      >
        {children}
      </div>
    </ProviderThemeProvider>
  )
}
