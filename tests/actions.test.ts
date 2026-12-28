import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  createGroup, addUser, checkUpdates, resetUserPin, updateUserPin,
  deleteGroup, removeUser, verifyUser, addExpense, removeExpense,
  updateExpense, toggleUserFinishedState, settleDebt, logout,
} from '@/app/actions'
import { prisma } from '@/lib/prisma'
import { createSession, destroySession, getCurrentMember } from '@/lib/session'
import { rateLimit } from '@/lib/rateLimit'
import bcrypt from 'bcryptjs'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    group: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    user: {
      findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(),
      update: vi.fn(), delete: vi.fn(), deleteMany: vi.fn(),
    },
    expense: {
      create: vi.fn(), delete: vi.fn(), findUnique: vi.fn(), update: vi.fn(),
      deleteMany: vi.fn(), count: vi.fn(),
    },
    expenseParticipant: { deleteMany: vi.fn(), count: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  },
}))

vi.mock('@/lib/session', () => ({
  getCurrentMember: vi.fn(),
  createSession: vi.fn(),
  destroySession: vi.fn(),
}))

vi.mock('@/lib/rateLimit', () => ({ rateLimit: vi.fn().mockResolvedValue(true) }))

vi.mock('bcryptjs', () => ({
  default: { hash: vi.fn().mockResolvedValue('$2a$10$hashed'), compare: vi.fn() },
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const GROUP = 'AAAA-BBBB-CCCC'
const OTHER_GROUP = 'ZZZZ-YYYY-XXXX'

const member = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1', name: 'Ana', pin: '$2a$10$hashed', isAdmin: false, hasFinishedAdding: false,
  groupId: GROUP, mustChangePin: false, failedPinAttempts: 0, pinLockedUntil: null, sessionVersion: 0,
  ...overrides,
})
const admin = (overrides: Record<string, unknown> = {}) => member({ id: 'admin', name: 'Admin', isAdmin: true, ...overrides })

const asMember = (user: ReturnType<typeof member> | null) =>
  vi.mocked(getCurrentMember).mockResolvedValue(user as any)

const expenseForm = (data: Partial<{ description: string; amount: string; date: string; paidBy: string; participants: string[] }> = {}) => {
  const fd = new FormData()
  fd.append('description', data.description ?? 'Pizza')
  fd.append('amount', data.amount ?? '90')
  fd.append('date', data.date ?? '2026-12-20')
  if (data.paidBy) fd.append('paidBy', data.paidBy)
  ;(data.participants ?? ['u1', 'u2']).forEach(p => fd.append('participants', p))
  return fd
}

const isError = (r: unknown) => !!r && typeof r === 'object' && 'error' in r

describe('Server Actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockResolvedValue(true)
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: 'u1' }, { id: 'u2' }, { id: 'admin' }] as any)
  })

  describe('checkUpdates', () => {
    it('retorna 0 para quem não é membro', async () => {
      asMember(null)
      expect(await checkUpdates(GROUP)).toBe(0)
      expect(prisma.group.findUnique).not.toHaveBeenCalled()
    })

    it('retorna o timestamp para membros', async () => {
      asMember(member())
      const now = new Date()
      vi.mocked(prisma.group.findUnique).mockResolvedValue({ updatedAt: now } as any)
      expect(await checkUpdates(GROUP)).toBe(now.getTime())
    })
  })

  describe('createGroup', () => {
    it('cria o grupo com id criptográfico e abre sessão do admin', async () => {
      vi.mocked(prisma.group.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.group.create).mockImplementation((async (args: any) => ({
        id: args.data.id, users: [{ id: 'admin', sessionVersion: 0 }],
      })) as any)

      const result = await createGroup('Churras', 'Admin', '1234')

      expect(result).toMatchObject({ success: true })
      const groupId = (result as any).groupId as string
      expect(groupId).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
      expect(createSession).toHaveBeenCalledWith(groupId, 'admin', 0)
    })

    it('rejeita PIN não numérico', async () => {
      expect(isError(await createGroup('Churras', 'Admin', 'abcd'))).toBe(true)
      expect(prisma.group.create).not.toHaveBeenCalled()
    })

    it('rejeita nome de grupo longo demais', async () => {
      expect(isError(await createGroup('x'.repeat(61), 'Admin', '1234'))).toBe(true)
    })

    it('respeita o limite de taxa', async () => {
      vi.mocked(rateLimit).mockResolvedValue(false)
      expect(isError(await createGroup('Churras', 'Admin', '1234'))).toBe(true)
      expect(prisma.group.create).not.toHaveBeenCalled()
    })
  })

  describe('addUser', () => {
    const form = (name: string, pin: string) => {
      const fd = new FormData(); fd.append('name', name); fd.append('pin', pin); return fd
    }

    it('cria o usuário e abre sessão', async () => {
      vi.mocked(prisma.group.findUnique).mockResolvedValue({ id: GROUP } as any)
      vi.mocked(prisma.user.findMany).mockResolvedValue([{ name: 'Ana' }] as any)
      vi.mocked(prisma.user.create).mockResolvedValue(member({ id: 'new' }) as any)

      const result = await addUser(GROUP, form('Bia', '4321'))

      expect(result).toEqual({ success: true, user: { id: 'new' } })
      expect(createSession).toHaveBeenCalledWith(GROUP, 'new', 0)
    })

    it('bloqueia nome duplicado (sem diferenciar maiúsculas)', async () => {
      vi.mocked(prisma.group.findUnique).mockResolvedValue({ id: GROUP } as any)
      vi.mocked(prisma.user.findMany).mockResolvedValue([{ name: 'Ana' }] as any)
      expect(isError(await addUser(GROUP, form('ana', '1234')))).toBe(true)
    })

    it('recusa grupo inexistente', async () => {
      vi.mocked(prisma.group.findUnique).mockResolvedValue(null)
      expect(isError(await addUser(GROUP, form('Bia', '1234')))).toBe(true)
    })
  })

  describe('verifyUser', () => {
    it('abre sessão com PIN correto e zera tentativas', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ failedPinAttempts: 2 }) as any)
      vi.mocked(bcrypt.compare).mockResolvedValue(true as never)

      expect(await verifyUser(GROUP, 'u1', '1234')).toEqual({ success: true })
      expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ failedPinAttempts: 0, pinLockedUntil: null }),
      }))
      expect(createSession).toHaveBeenCalledWith(GROUP, 'u1', 0)
    })

    it('recusa usuário de outro grupo', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ groupId: OTHER_GROUP }) as any)
      expect(isError(await verifyUser(GROUP, 'u1', '1234'))).toBe(true)
      expect(createSession).not.toHaveBeenCalled()
    })

    it('conta tentativa errada', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member() as any)
      vi.mocked(bcrypt.compare).mockResolvedValue(false as never)
      vi.mocked(prisma.user.update).mockResolvedValue(member({ failedPinAttempts: 1 }) as any)

      expect(await verifyUser(GROUP, 'u1', '0000')).toEqual({ error: 'PIN incorreto' })
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { failedPinAttempts: { increment: 1 } } })
    })

    it('bloqueia após 5 tentativas erradas', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ failedPinAttempts: 4 }) as any)
      vi.mocked(bcrypt.compare).mockResolvedValue(false as never)
      vi.mocked(prisma.user.update).mockResolvedValue(member({ failedPinAttempts: 5 }) as any)

      const result = await verifyUser(GROUP, 'u1', '0000')

      expect((result as any).error).toMatch(/Tente de novo em 15 min/)
      expect(prisma.user.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: { pinLockedUntil: expect.any(Date) },
      }))
    })

    it('não testa o PIN enquanto bloqueado', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(
        member({ pinLockedUntil: new Date(Date.now() + 10 * 60_000) }) as any,
      )
      expect(isError(await verifyUser(GROUP, 'u1', '1234'))).toBe(true)
      expect(bcrypt.compare).not.toHaveBeenCalled()
      expect(createSession).not.toHaveBeenCalled()
    })

    it('migra PIN legado em texto puro para hash', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ pin: '1234' }) as any)
      expect(await verifyUser(GROUP, 'u1', '1234')).toEqual({ success: true })
      expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ pin: '$2a$10$hashed' }),
      }))
    })
  })

  describe('logout', () => {
    it('apaga o cookie de sessão', async () => {
      await logout(GROUP)
      expect(destroySession).toHaveBeenCalledWith(GROUP)
    })
  })

  describe('resetUserPin', () => {
    it('exige sessão', async () => {
      asMember(null)
      expect(isError(await resetUserPin(GROUP, 'u2'))).toBe(true)
    })

    it('recusa quem não é admin', async () => {
      asMember(member())
      expect(isError(await resetUserPin(GROUP, 'u2'))).toBe(true)
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    it('recusa alvo de outro grupo (admin de um grupo não mexe em outro)', async () => {
      asMember(admin())
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ id: 'u2', groupId: OTHER_GROUP }) as any)
      expect(isError(await resetUserPin(GROUP, 'u2'))).toBe(true)
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    it('gera PIN temporário aleatório e derruba as sessões do alvo', async () => {
      asMember(admin())
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ id: 'u2' }) as any)

      const result = await resetUserPin(GROUP, 'u2')

      expect((result as any).tempPin).toMatch(/^\d{4}$/)
      expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'u2' },
        data: expect.objectContaining({ mustChangePin: true, sessionVersion: { increment: 1 } }),
      }))
    })
  })

  describe('updateUserPin', () => {
    it('troca o PIN de quem está logado e renova a sessão', async () => {
      asMember(member())
      vi.mocked(prisma.user.update).mockResolvedValue(member({ sessionVersion: 1 }) as any)

      expect(await updateUserPin(GROUP, '9876')).toEqual({ success: true })
      expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'u1' },
        data: expect.objectContaining({ mustChangePin: false }),
      }))
      expect(createSession).toHaveBeenCalledWith(GROUP, 'u1', 1)
    })

    it('rejeita PIN inválido', async () => {
      asMember(member())
      expect(isError(await updateUserPin(GROUP, '12'))).toBe(true)
    })
  })

  describe('deleteGroup', () => {
    it('recusa quem não é admin', async () => {
      asMember(member())
      expect(isError(await deleteGroup(GROUP))).toBe(true)
      expect(prisma.$transaction).not.toHaveBeenCalled()
    })

    it('apaga tudo numa transação quando admin', async () => {
      asMember(admin())
      expect(await deleteGroup(GROUP)).toEqual({ success: true })
      expect(prisma.$transaction).toHaveBeenCalled()
      expect(prisma.expenseParticipant.deleteMany).toHaveBeenCalledWith({ where: { expense: { groupId: GROUP } } })
      expect(destroySession).toHaveBeenCalledWith(GROUP)
    })
  })

  describe('removeUser', () => {
    beforeEach(() => {
      vi.mocked(prisma.expense.count).mockResolvedValue(0)
      vi.mocked(prisma.expenseParticipant.count).mockResolvedValue(0)
    })

    it('membro comum não remove outra pessoa', async () => {
      asMember(member())
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ id: 'u2' }) as any)
      expect(isError(await removeUser(GROUP, 'u2'))).toBe(true)
      expect(prisma.user.delete).not.toHaveBeenCalled()
    })

    it('admin não remove usuário de outro grupo', async () => {
      asMember(admin())
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ id: 'u2', groupId: OTHER_GROUP }) as any)
      expect(isError(await removeUser(GROUP, 'u2'))).toBe(true)
    })

    it('não remove quem tem despesas vinculadas', async () => {
      asMember(admin())
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member({ id: 'u2' }) as any)
      vi.mocked(prisma.expense.count).mockResolvedValue(1)
      expect(isError(await removeUser(GROUP, 'u2'))).toBe(true)
    })

    it('a pessoa pode sair sozinha e a sessão é encerrada', async () => {
      asMember(member())
      vi.mocked(prisma.user.findUnique).mockResolvedValue(member() as any)
      expect(await removeUser(GROUP, 'u1')).toEqual({ success: true })
      expect(destroySession).toHaveBeenCalledWith(GROUP)
    })
  })

  describe('addExpense', () => {
    it('exige sessão', async () => {
      asMember(null)
      expect(isError(await addExpense(GROUP, expenseForm()))).toBe(true)
      expect(prisma.expense.create).not.toHaveBeenCalled()
    })

    it('usa quem está logado como pagador por padrão', async () => {
      asMember(member())
      expect(await addExpense(GROUP, expenseForm())).toEqual({ success: true })
      expect(prisma.expense.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ paidById: 'u1', amount: 90, groupId: GROUP }),
      })
    })

    it('membro comum não lança despesa em nome de outra pessoa', async () => {
      asMember(member())
      expect(isError(await addExpense(GROUP, expenseForm({ paidBy: 'u2' })))).toBe(true)
    })

    it('admin pode lançar em nome de outro membro', async () => {
      asMember(admin())
      expect(await addExpense(GROUP, expenseForm({ paidBy: 'u2' }))).toEqual({ success: true })
    })

    it('recusa participante de fora do grupo', async () => {
      asMember(member())
      expect(isError(await addExpense(GROUP, expenseForm({ participants: ['u1', 'intruso'] })))).toBe(true)
    })

    it.each(['-10', '0', 'Infinity', 'abc', '99999999'])('recusa valor inválido %s', async amount => {
      asMember(member())
      expect(isError(await addExpense(GROUP, expenseForm({ amount })))).toBe(true)
    })

    it('recusa data inválida', async () => {
      asMember(member())
      expect(isError(await addExpense(GROUP, expenseForm({ date: '2026-02-30' })))).toBe(true)
    })

    it('grava a data ao meio-dia UTC', async () => {
      asMember(member())
      await addExpense(GROUP, expenseForm({ date: '2026-12-20' }))
      const call = vi.mocked(prisma.expense.create).mock.calls[0][0] as any
      expect(call.data.date.toISOString()).toBe('2026-12-20T12:00:00.000Z')
    })
  })

  describe('removeExpense', () => {
    it('recusa despesa de outro grupo', async () => {
      asMember(admin())
      vi.mocked(prisma.expense.findUnique).mockResolvedValue({ id: 'e1', groupId: OTHER_GROUP, paidById: 'admin' } as any)
      expect(isError(await removeExpense(GROUP, 'e1'))).toBe(true)
      expect(prisma.expense.delete).not.toHaveBeenCalled()
    })

    it('recusa quem não é dono nem admin', async () => {
      asMember(member())
      vi.mocked(prisma.expense.findUnique).mockResolvedValue({ id: 'e1', groupId: GROUP, paidById: 'u2' } as any)
      expect(isError(await removeExpense(GROUP, 'e1'))).toBe(true)
    })

    it('dono remove a própria despesa', async () => {
      asMember(member())
      vi.mocked(prisma.expense.findUnique).mockResolvedValue({ id: 'e1', groupId: GROUP, paidById: 'u1' } as any)
      expect(await removeExpense(GROUP, 'e1')).toEqual({ success: true })
      expect(prisma.$transaction).toHaveBeenCalled()
    })
  })

  describe('updateExpense', () => {
    it('recusa despesa de outro grupo', async () => {
      asMember(admin())
      vi.mocked(prisma.expense.findUnique).mockResolvedValue({ id: 'e1', groupId: OTHER_GROUP, paidById: 'admin' } as any)
      expect(isError(await updateExpense(GROUP, 'e1', expenseForm()))).toBe(true)
      expect(prisma.expense.update).not.toHaveBeenCalled()
    })

    it('recusa quem não é dono nem admin', async () => {
      asMember(member())
      vi.mocked(prisma.expense.findUnique).mockResolvedValue({ id: 'e1', groupId: GROUP, paidById: 'u2' } as any)
      expect(isError(await updateExpense(GROUP, 'e1', expenseForm()))).toBe(true)
    })

    it('dono atualiza a despesa', async () => {
      asMember(member())
      vi.mocked(prisma.expense.findUnique).mockResolvedValue({ id: 'e1', groupId: GROUP, paidById: 'u1' } as any)
      expect(await updateExpense(GROUP, 'e1', expenseForm({ description: 'Nova' }))).toEqual({ success: true })
      expect(prisma.expense.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'e1' },
        data: expect.objectContaining({ description: 'Nova' }),
      }))
    })
  })

  describe('toggleUserFinishedState', () => {
    it('membro comum não altera o estado de outra pessoa', async () => {
      asMember(member())
      expect(isError(await toggleUserFinishedState(GROUP, 'u2'))).toBe(true)
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    it('alterna o próprio estado', async () => {
      asMember(member({ hasFinishedAdding: false }))
      expect(await toggleUserFinishedState(GROUP, 'u1')).toEqual({ success: true })
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { hasFinishedAdding: true } })
    })
  })

  describe('settleDebt', () => {
    beforeEach(() => {
      // u1 pagou 100 dividido com u2 -> u2 deve 50 para u1
      vi.mocked(prisma.group.findUnique).mockResolvedValue({
        id: GROUP,
        users: [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Bia' }],
        expenses: [{ amount: 100, paidById: 'u1', participants: [{ userId: 'u1' }, { userId: 'u2' }] }],
      } as any)
    })

    it('terceiros não registram pagamento', async () => {
      asMember(admin())
      expect(isError(await settleDebt(GROUP, 'u2', 'u1', 50))).toBe(true)
      expect(prisma.expense.create).not.toHaveBeenCalled()
    })

    it('recusa valor maior que a dívida calculada no servidor', async () => {
      asMember(member({ id: 'u2' }))
      expect(isError(await settleDebt(GROUP, 'u2', 'u1', 500))).toBe(true)
    })

    it('recusa dívida inexistente (direção invertida)', async () => {
      asMember(member({ id: 'u1' }))
      expect(isError(await settleDebt(GROUP, 'u1', 'u2', 50))).toBe(true)
    })

    it('registra o pagamento válido', async () => {
      asMember(member({ id: 'u2' }))
      expect(await settleDebt(GROUP, 'u2', 'u1', 50)).toEqual({ success: true })
      expect(prisma.expense.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ amount: 50, paidById: 'u2', isSettlement: true }),
      })
    })
  })
})
