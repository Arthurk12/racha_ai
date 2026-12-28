'use client'

import Link from 'next/link'
import { useEffect } from 'react'

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-800 rounded-lg shadow-xl p-8 border border-slate-700 text-center">
        <div className="text-6xl mb-6 select-none" aria-hidden="true">🧾</div>
        <h1 className="text-3xl font-bold text-green-400 mb-2">Deu ruim por aqui</h1>
        <p className="text-slate-300 mb-8 leading-relaxed">
          Algo falhou ao carregar esta página. Tente de novo em instantes.
        </p>
        <div className="flex gap-3">
          <button
            onClick={reset}
            className="flex-1 bg-green-500 text-slate-900 font-bold py-2 px-4 rounded-md hover:bg-green-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
          >
            Tentar de novo
          </button>
          <Link
            href="/"
            className="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-2 px-4 rounded-md transition-colors"
          >
            Início
          </Link>
        </div>
      </div>
    </div>
  )
}
