import type { Metadata } from 'next'
import { Inter, JetBrains_Mono } from 'next/font/google'
import './globals.css'
import { NavTabs } from '@/components/NavTabs'
import { HeaderSearch } from '@/components/HeaderSearch'
import { MobileNav } from '@/components/MobileNav'
import { Logo } from '@/components/Logo'
import { ModeProvider } from '@/components/ModeProvider'
import { ModeToggle } from '@/components/ModeToggle'
import Link from 'next/link'
import { SmoothScroll } from '@/components/motion/SmoothScroll'

const inter = Inter({ variable: '--font-sans', subsets: ['latin'] })
const jetbrainsMono = JetBrains_Mono({ variable: '--font-mono', subsets: ['latin'] })

export const metadata: Metadata = {
  title: { default: 'Prizm: NBA picks for Kalshi', template: '%s | Prizm' },
  description: 'The safest NBA contracts on Kalshi each day, with live prices and an honest record.',
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <ModeProvider>
          <header className="sticky top-0 z-50 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 backdrop-blur-xl">
            <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-6">
              {/* Logo + wordmark */}
              <Link href="/" className="flex items-center gap-2.5 shrink-0 group">
                <Logo size={26} />
                <div className="flex items-baseline gap-1.5">
                  <span className="text-lg font-bold tracking-tight text-foreground">Prizm</span>
                  <span className="hidden sm:block text-[10px] text-[var(--text-tertiary)] font-medium tracking-widest uppercase">
                    AI Props
                  </span>
                </div>
              </Link>

              {/* Nav tabs — center (desktop only) */}
              <div className="flex-1 flex justify-center">
                <NavTabs />
              </div>

              {/* Mode toggle + search — right */}
              <div className="shrink-0 flex items-center gap-3">
                <div className="hidden lg:block"><ModeToggle /></div>
                <HeaderSearch />
              </div>
            </div>
          </header>

          <main className="flex-1 pb-20 md:pb-0">
            <div className="lg:hidden flex justify-center pt-3"><ModeToggle /></div>
            {children}
          </main>

          <footer className="pb-24 md:pb-6 pt-8 text-center text-xs text-[var(--text-tertiary)]">
            <Link href="/status" className="hover:text-[var(--text-secondary)]">Data pipeline status</Link>
          </footer>

          <MobileNav />
        </ModeProvider>
        <SmoothScroll />
      </body>
    </html>
  )
}
