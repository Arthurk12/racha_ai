'use client'

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body style={{ background: '#0f172a', color: '#f1f5f9', fontFamily: 'system-ui, sans-serif' }}>
        <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16, textAlign: 'center' }}>
          <div>
            <h1 style={{ color: '#4ade80', fontSize: 28, fontWeight: 700, marginBottom: 8 }}>Deu ruim por aqui</h1>
            <p style={{ color: '#cbd5e1', marginBottom: 24 }}>O Racha AI encontrou um erro inesperado.</p>
            <button
              onClick={reset}
              style={{ background: '#22c55e', color: '#0f172a', fontWeight: 700, padding: '8px 16px', borderRadius: 6, border: 0, cursor: 'pointer' }}
            >
              Tentar de novo
            </button>
          </div>
        </main>
      </body>
    </html>
  )
}
