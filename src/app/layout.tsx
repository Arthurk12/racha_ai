import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'

const inter = Inter({ subsets: ['latin'] })

// Renderização dinâmica em todas as páginas: necessária para o nonce da CSP (src/middleware.ts)
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Racha AI - Divisão de Despesas',
  description: 'Aplicação para dividir despesas automaticamente',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="pt-BR">
      <body className={inter.className}>{children}</body>
    </html>
  )
}