import { headers } from 'next/headers'

// Limite de taxa em memória por IP.
// Na Vercel cada instância tem a própria memória, então é uma barreira de melhor esforço.
// O bloqueio de PIN por usuário (no banco) é a proteção principal contra força bruta.

type Bucket = { count: number; resetAt: number }

const globalForRateLimit = globalThis as unknown as { rateLimitBuckets?: Map<string, Bucket> }
const buckets = globalForRateLimit.rateLimitBuckets ?? new Map<string, Bucket>()
globalForRateLimit.rateLimitBuckets = buckets

async function clientIp() {
  const h = await headers()
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown'
}

/** Retorna true se a ação pode prosseguir. */
export async function rateLimit(action: string, limit: number, windowMs: number): Promise<boolean> {
  const key = `${action}:${await clientIp()}`
  const now = Date.now()

  if (buckets.size > 10_000) {
    buckets.forEach((b, k) => {
      if (b.resetAt < now) buckets.delete(k)
    })
  }

  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }

  bucket.count++
  return bucket.count <= limit
}
