import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    group: { findMany: vi.fn(), deleteMany: vi.fn() },
    user: { deleteMany: vi.fn() },
    expense: { deleteMany: vi.fn() },
    expenseParticipant: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  },
}))

import { GET } from '@/app/api/cron/route'
import { prisma } from '@/lib/prisma'

const req = (auth?: string) =>
  new Request('http://localhost/api/cron', { headers: auth ? { authorization: auth } : {} })

describe('GET /api/cron', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = 's3cr3t'
  })

  it('recusa chamada sem Authorization', async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
    expect(prisma.group.findMany).not.toHaveBeenCalled()
  })

  it('recusa segredo errado', async () => {
    expect((await GET(req('Bearer errado'))).status).toBe(401)
  })

  it('recusa tudo se CRON_SECRET não estiver configurado', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req('Bearer '))).status).toBe(401)
  })

  it('limpa e devolve só a contagem', async () => {
    vi.mocked(prisma.group.findMany).mockResolvedValue([{ id: 'g1' }, { id: 'g2' }] as any)
    const res = await GET(req('Bearer s3cr3t'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, deletedGroups: 2 })
  })

  it('não vaza detalhes do erro', async () => {
    vi.mocked(prisma.group.findMany).mockRejectedValue(new Error('connection string postgres://segredo'))
    const res = await GET(req('Bearer s3cr3t'))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('segredo')
  })
})
