import { cookies } from 'next/headers'
import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { prisma } from '@/lib/prisma'

// Sessão por grupo em cookie HttpOnly assinado com HMAC.
// Formato do valor: <userId>.<sessionVersion>.<expiraEmSegundos>.<assinatura>

const MAX_AGE_SECONDS = 60 * 60 * 24 * 60 // 60 dias

const globalForSession = globalThis as unknown as { devSessionSecret?: string }

function getSecret(): string {
  const secret = process.env.SESSION_SECRET
  if (secret && secret.length >= 32) return secret
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET ausente ou com menos de 32 caracteres')
  }
  // Em desenvolvimento, gera um segredo por processo (sessões caem ao reiniciar o servidor)
  if (!globalForSession.devSessionSecret) {
    globalForSession.devSessionSecret = randomBytes(32).toString('hex')
  }
  return globalForSession.devSessionSecret
}

function cookieName(groupId: string) {
  return `racha_session_${groupId}`
}

function sign(payload: string) {
  return createHmac('sha256', getSecret()).update(payload).digest('base64url')
}

export async function createSession(groupId: string, userId: string, sessionVersion: number) {
  const expiresAt = Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS
  const signature = sign(`${groupId}.${userId}.${sessionVersion}.${expiresAt}`)
  const store = await cookies()
  store.set(cookieName(groupId), `${userId}.${sessionVersion}.${expiresAt}.${signature}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS,
  })
}

export async function destroySession(groupId: string) {
  const store = await cookies()
  store.delete(cookieName(groupId))
}

async function readSession(groupId: string): Promise<{ userId: string; version: number } | null> {
  const store = await cookies()
  const raw = store.get(cookieName(groupId))?.value
  if (!raw) return null

  const parts = raw.split('.')
  if (parts.length !== 4) return null
  const [userId, versionStr, expiresStr, signature] = parts

  const expected = sign(`${groupId}.${userId}.${versionStr}.${expiresStr}`)
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  if (Number(expiresStr) < Math.floor(Date.now() / 1000)) return null

  const version = Number(versionStr)
  if (!Number.isInteger(version)) return null

  return { userId, version }
}

/** Usuário autenticado neste grupo, ou null. Nunca confie em ids vindos do cliente. */
export async function getCurrentMember(groupId: string) {
  const session = await readSession(groupId)
  if (!session) return null

  const user = await prisma.user.findUnique({ where: { id: session.userId } })
  if (!user || user.groupId !== groupId || user.sessionVersion !== session.version) return null

  return user
}
