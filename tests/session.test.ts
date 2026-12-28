import { describe, it, expect, vi, beforeEach } from 'vitest'

const jar = new Map<string, { value: string; options?: Record<string, unknown> }>()

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)!.value } : undefined),
    set: (name: string, value: string, options?: Record<string, unknown>) => jar.set(name, { value, options }),
    delete: (name: string) => jar.delete(name),
  }),
}))

vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: vi.fn() } } }))

import { createSession, destroySession, getCurrentMember } from '@/lib/session'
import { prisma } from '@/lib/prisma'

const GROUP = 'AAAA-BBBB-CCCC'
const COOKIE = `racha_session_${GROUP}`
const user = (o: Record<string, unknown> = {}) => ({ id: 'u1', groupId: GROUP, sessionVersion: 0, ...o })

describe('session', () => {
  beforeEach(() => {
    jar.clear()
    vi.clearAllMocks()
    process.env.SESSION_SECRET = 'x'.repeat(64)
  })

  it('cria cookie HttpOnly, SameSite=Lax', async () => {
    await createSession(GROUP, 'u1', 0)
    const c = jar.get(COOKIE)!
    expect(c.options).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' })
  })

  it('reconhece o membro com cookie válido', async () => {
    await createSession(GROUP, 'u1', 0)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user() as any)
    expect(await getCurrentMember(GROUP)).toMatchObject({ id: 'u1' })
  })

  it('recusa cookie adulterado (troca de userId)', async () => {
    await createSession(GROUP, 'u1', 0)
    const [, ...rest] = jar.get(COOKIE)!.value.split('.')
    jar.set(COOKIE, { value: ['admin', ...rest].join('.') })
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user({ id: 'admin' }) as any)
    expect(await getCurrentMember(GROUP)).toBeNull()
  })

  it('recusa cookie de um grupo usado em outro', async () => {
    await createSession(GROUP, 'u1', 0)
    jar.set('racha_session_OUTRO', jar.get(COOKIE)!)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user({ groupId: 'OUTRO' }) as any)
    expect(await getCurrentMember('OUTRO')).toBeNull()
  })

  it('recusa sessão antiga depois de troca/reset de PIN', async () => {
    await createSession(GROUP, 'u1', 0)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user({ sessionVersion: 1 }) as any)
    expect(await getCurrentMember(GROUP)).toBeNull()
  })

  it('recusa quando o segredo muda', async () => {
    await createSession(GROUP, 'u1', 0)
    process.env.SESSION_SECRET = 'y'.repeat(64)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user() as any)
    expect(await getCurrentMember(GROUP)).toBeNull()
  })

  it('destroySession apaga o cookie', async () => {
    await createSession(GROUP, 'u1', 0)
    await destroySession(GROUP)
    expect(jar.has(COOKIE)).toBe(false)
  })
})
