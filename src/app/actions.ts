'use server'

import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { randomInt } from 'crypto'
import bcrypt from 'bcryptjs'
import { createSession, destroySession, getCurrentMember } from '@/lib/session'
import { rateLimit } from '@/lib/rateLimit'
import { calculatePairwiseDebts } from '@/lib/balance'
import {
  amountSchema,
  expenseInputSchema,
  firstError,
  groupNameSchema,
  idSchema,
  noonUtc,
  personNameSchema,
  pinSchema,
} from '@/lib/validation'

// Regra geral: a identidade de quem chama vem SEMPRE da sessão (cookie HttpOnly assinado),
// nunca de um argumento enviado pelo cliente. Todo recurso é conferido contra o groupId.

type ActionResult<T = object> = ({ success: true } & T) | { error: string }

const NOT_AUTHENTICATED = 'Sua sessão expirou. Entre novamente no grupo.'
const MAX_PIN_ATTEMPTS = 5
const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // sem 0/O e 1/I para evitar confusão

function lockMinutes(attempts: number) {
  return Math.min(15 * 2 ** (attempts - MAX_PIN_ATTEMPTS), 24 * 60)
}

function randomSegment(length: number) {
  let out = ''
  for (let i = 0; i < length; i++) out += ID_ALPHABET[randomInt(ID_ALPHABET.length)]
  return out
}

async function touchGroup(groupId: string) {
  await prisma.group.update({ where: { id: groupId }, data: { updatedAt: new Date() } })
  revalidatePath(`/group/${groupId}`)
}

async function groupMemberIds(groupId: string) {
  const users = await prisma.user.findMany({ where: { groupId }, select: { id: true } })
  return new Set(users.map(u => u.id))
}

export async function checkUpdates(groupId: string) {
  const me = await getCurrentMember(groupId)
  if (!me) return 0
  const group = await prisma.group.findUnique({
    where: { id: groupId },
    select: { updatedAt: true },
  })
  return group?.updatedAt.getTime() || 0
}

export async function createGroup(
  groupName: string,
  adminName: string,
  adminPin: string,
): Promise<ActionResult<{ groupId: string }>> {
  if (!(await rateLimit('createGroup', 10, 60 * 60_000))) {
    return { error: 'Muitos grupos criados em pouco tempo. Tente mais tarde.' }
  }

  const name = groupNameSchema.safeParse(groupName)
  if (!name.success) return { error: firstError(name.error) }
  const admin = personNameSchema.safeParse(adminName)
  if (!admin.success) return { error: firstError(admin.error) }
  const pin = pinSchema.safeParse(adminPin)
  if (!pin.success) return { error: firstError(pin.error) }

  try {
    const hashedPin = await bcrypt.hash(pin.data, 10)

    // Id curto legível (XXXX-XXXX-XXXX) com gerador criptográfico: 32^12 ≈ 1,2e18 combinações
    let groupId: string | undefined
    for (let attempt = 0; attempt < 5 && !groupId; attempt++) {
      const candidate = `${randomSegment(4)}-${randomSegment(4)}-${randomSegment(4)}`
      const existing = await prisma.group.findUnique({ where: { id: candidate } })
      if (!existing) groupId = candidate
    }
    if (!groupId) return { error: 'Não foi possível criar o grupo. Tente novamente.' }

    const group = await prisma.group.create({
      data: {
        id: groupId,
        name: name.data,
        users: { create: { name: admin.data, pin: hashedPin, isAdmin: true } },
      },
      include: { users: true },
    })

    const adminUser = group.users[0]
    await createSession(group.id, adminUser.id, adminUser.sessionVersion)
    return { success: true, groupId: group.id }
  } catch (error) {
    console.error('Erro ao criar grupo:', error)
    return { error: 'Erro ao criar grupo. Tente novamente.' }
  }
}

export async function addUser(groupId: string, formData: FormData): Promise<ActionResult<{ user: { id: string } }>> {
  if (!(await rateLimit('addUser', 20, 60 * 60_000))) {
    return { error: 'Muitas tentativas. Aguarde alguns minutos.' }
  }

  const gid = idSchema.safeParse(groupId)
  const name = personNameSchema.safeParse(formData.get('name') ?? '')
  const pin = pinSchema.safeParse(formData.get('pin') ?? '')
  if (!gid.success) return { error: 'Grupo inválido' }
  if (!name.success) return { error: firstError(name.error) }
  if (!pin.success) return { error: firstError(pin.error) }

  const group = await prisma.group.findUnique({ where: { id: gid.data }, select: { id: true } })
  if (!group) return { error: 'Grupo não encontrado' }

  const users = await prisma.user.findMany({ where: { groupId: gid.data }, select: { name: true } })
  if (users.some(u => u.name.toLowerCase() === name.data.toLowerCase())) {
    return { error: 'Já existe alguém com esse nome no grupo.' }
  }

  const user = await prisma.user.create({
    data: { name: name.data, pin: await bcrypt.hash(pin.data, 10), groupId: gid.data },
  })

  await createSession(gid.data, user.id, user.sessionVersion)
  await touchGroup(gid.data)
  return { success: true, user: { id: user.id } }
}

export async function verifyUser(groupId: string, userId: string, pin: string): Promise<ActionResult> {
  if (!(await rateLimit('verifyUser', 30, 15 * 60_000))) {
    return { error: 'Muitas tentativas. Aguarde alguns minutos.' }
  }

  const gid = idSchema.safeParse(groupId)
  const uid = idSchema.safeParse(userId)
  if (!gid.success || !uid.success) return { error: 'PIN incorreto' }
  if (!pinSchema.safeParse(pin).success) return { error: 'Digite o PIN de 4 dígitos' }

  const user = await prisma.user.findUnique({ where: { id: uid.data } })
  if (!user || user.groupId !== gid.data) return { error: 'PIN incorreto' }

  const now = new Date()
  if (user.pinLockedUntil && user.pinLockedUntil > now) {
    const minutes = Math.ceil((user.pinLockedUntil.getTime() - now.getTime()) / 60_000)
    return { error: `Muitas tentativas erradas. Tente de novo em ${minutes} min.` }
  }

  const isBcryptHash = user.pin.startsWith('$2')
  const isValid = isBcryptHash
    ? await bcrypt.compare(pin, user.pin).catch(() => false)
    : user.pin === pin // PIN legado em texto puro: migrado para hash abaixo

  if (!isValid) {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { failedPinAttempts: { increment: 1 } },
    })
    if (updated.failedPinAttempts >= MAX_PIN_ATTEMPTS) {
      const minutes = lockMinutes(updated.failedPinAttempts)
      await prisma.user.update({
        where: { id: user.id },
        data: { pinLockedUntil: new Date(now.getTime() + minutes * 60_000) },
      })
      console.warn(`PIN bloqueado: user=${user.id} group=${user.groupId} tentativas=${updated.failedPinAttempts}`)
      return { error: `Muitas tentativas erradas. Tente de novo em ${minutes} min.` }
    }
    return { error: 'PIN incorreto' }
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedPinAttempts: 0,
      pinLockedUntil: null,
      ...(isBcryptHash ? {} : { pin: await bcrypt.hash(pin, 10) }),
    },
  })

  await createSession(gid.data, user.id, user.sessionVersion)
  return { success: true }
}

export async function logout(groupId: string): Promise<ActionResult> {
  await destroySession(groupId)
  return { success: true }
}

export async function resetUserPin(groupId: string, targetUserId: string): Promise<ActionResult<{ tempPin: string }>> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }
  if (!me.isAdmin) return { error: 'Apenas administradores podem resetar PINs.' }

  const target = await prisma.user.findUnique({ where: { id: targetUserId } })
  if (!target || target.groupId !== groupId) return { error: 'Usuário não encontrado' }
  if (target.isAdmin) return { error: 'Não é possível resetar o PIN de um administrador.' }

  const tempPin = String(randomInt(10_000)).padStart(4, '0')

  await prisma.user.update({
    where: { id: target.id },
    data: {
      pin: await bcrypt.hash(tempPin, 10),
      mustChangePin: true,
      failedPinAttempts: 0,
      pinLockedUntil: null,
      sessionVersion: { increment: 1 }, // desconecta os aparelhos da pessoa
    },
  })

  console.info(`PIN resetado: target=${target.id} by=${me.id} group=${groupId}`)
  await touchGroup(groupId)
  return { success: true, tempPin }
}

export async function updateUserPin(groupId: string, newPin: string): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }

  const pin = pinSchema.safeParse(newPin)
  if (!pin.success) return { error: firstError(pin.error) }

  const updated = await prisma.user.update({
    where: { id: me.id },
    data: {
      pin: await bcrypt.hash(pin.data, 10),
      mustChangePin: false,
      sessionVersion: { increment: 1 }, // derruba sessões antigas em outros aparelhos
    },
  })

  await createSession(groupId, me.id, updated.sessionVersion)
  await touchGroup(groupId)
  return { success: true }
}

export async function deleteGroup(groupId: string): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }
  if (!me.isAdmin) return { error: 'Apenas administradores podem excluir o grupo.' }

  await prisma.$transaction([
    prisma.expenseParticipant.deleteMany({ where: { expense: { groupId } } }),
    prisma.expense.deleteMany({ where: { groupId } }),
    prisma.user.deleteMany({ where: { groupId } }),
    prisma.group.delete({ where: { id: groupId } }),
  ])

  console.info(`Grupo excluído: group=${groupId} by=${me.id}`)
  await destroySession(groupId)
  return { success: true }
}

export async function removeUser(groupId: string, userId: string): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }

  const target = await prisma.user.findUnique({ where: { id: userId } })
  if (!target || target.groupId !== groupId) return { error: 'Usuário não encontrado' }

  const isSelf = target.id === me.id
  if (!isSelf && !me.isAdmin) return { error: 'Você não tem permissão para remover este usuário.' }

  const [paid, participations] = await Promise.all([
    prisma.expense.count({ where: { paidById: target.id } }),
    prisma.expenseParticipant.count({ where: { userId: target.id } }),
  ])
  if (paid > 0 || participations > 0) {
    return { error: 'Existem despesas vinculadas a este usuário. Remova-as antes.' }
  }

  await prisma.user.delete({ where: { id: target.id } })
  if (isSelf) await destroySession(groupId)

  await touchGroup(groupId)
  return { success: true }
}

function parseExpenseForm(formData: FormData) {
  return expenseInputSchema.safeParse({
    description: formData.get('description') ?? '',
    amount: formData.get('amount') ?? '',
    date: formData.get('date') ?? '',
    participants: formData.getAll('participants'),
  })
}

export async function addExpense(groupId: string, formData: FormData): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }

  const parsed = parseExpenseForm(formData)
  if (!parsed.success) return { error: firstError(parsed.error) }

  const paidById = (formData.get('paidBy') as string | null) || me.id
  if (paidById !== me.id && !me.isAdmin) {
    return { error: 'Apenas administradores podem lançar despesas em nome de outra pessoa.' }
  }

  const members = await groupMemberIds(groupId)
  const participants = Array.from(new Set(parsed.data.participants))
  if (!members.has(paidById) || participants.some(id => !members.has(id))) {
    return { error: 'Participantes inválidos' }
  }

  await prisma.expense.create({
    data: {
      description: parsed.data.description,
      amount: parsed.data.amount,
      paidById,
      groupId,
      date: noonUtc(parsed.data.date),
      participants: { create: participants.map(userId => ({ userId })) },
    },
  })

  await touchGroup(groupId)
  return { success: true }
}

export async function removeExpense(groupId: string, expenseId: string): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }

  const expense = await prisma.expense.findUnique({ where: { id: expenseId } })
  if (!expense || expense.groupId !== groupId) return { error: 'Despesa não encontrada' }
  if (expense.paidById !== me.id && !me.isAdmin) return { error: 'Permissão negada' }

  await prisma.$transaction([
    prisma.expenseParticipant.deleteMany({ where: { expenseId } }),
    prisma.expense.delete({ where: { id: expenseId } }),
  ])

  await touchGroup(groupId)
  return { success: true }
}

export async function updateExpense(groupId: string, expenseId: string, formData: FormData): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }

  const parsed = parseExpenseForm(formData)
  if (!parsed.success) return { error: firstError(parsed.error) }

  const expense = await prisma.expense.findUnique({ where: { id: expenseId } })
  if (!expense || expense.groupId !== groupId) return { error: 'Despesa não encontrada' }
  if (expense.paidById !== me.id && !me.isAdmin) return { error: 'Permissão negada' }

  const members = await groupMemberIds(groupId)
  const participants = Array.from(new Set(parsed.data.participants))
  if (participants.some(id => !members.has(id))) return { error: 'Participantes inválidos' }

  await prisma.expense.update({
    where: { id: expenseId },
    data: {
      description: parsed.data.description,
      amount: parsed.data.amount,
      date: noonUtc(parsed.data.date),
      participants: {
        deleteMany: {},
        create: participants.map(userId => ({ userId })),
      },
    },
  })

  await touchGroup(groupId)
  return { success: true }
}

export async function toggleUserFinishedState(groupId: string, userId: string): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }
  if (userId !== me.id && !me.isAdmin) return { error: 'Permissão negada' }

  const target = userId === me.id ? me : await prisma.user.findUnique({ where: { id: userId } })
  if (!target || target.groupId !== groupId) return { error: 'Usuário não encontrado' }

  await prisma.user.update({
    where: { id: target.id },
    data: { hasFinishedAdding: !target.hasFinishedAdding },
  })

  await touchGroup(groupId)
  return { success: true }
}

export async function settleDebt(
  groupId: string,
  debtorId: string,
  creditorId: string,
  amount: number,
): Promise<ActionResult> {
  const me = await getCurrentMember(groupId)
  if (!me) return { error: NOT_AUTHENTICATED }
  if (me.id !== debtorId && me.id !== creditorId) {
    return { error: 'Só quem paga ou quem recebe pode registrar o pagamento.' }
  }

  const value = amountSchema.safeParse(amount)
  if (!value.success) return { error: firstError(value.error) }

  // O valor é conferido contra a dívida calculada no servidor, nunca aceito do cliente
  const group = await prisma.group.findUnique({
    where: { id: groupId },
    include: { users: { select: { id: true, name: true } }, expenses: { include: { participants: true } } },
  })
  if (!group) return { error: 'Grupo não encontrado' }

  const debts = calculatePairwiseDebts(
    group.users,
    group.expenses.map(e => ({
      amount: e.amount,
      paidBy: e.paidById,
      participants: e.participants.map(p => p.userId),
    })),
  )
  const debt = debts.find(d => d.debtorId === debtorId && d.creditorId === creditorId)
  if (!debt || value.data > debt.amount + 0.01) return { error: 'Valor não corresponde à dívida atual.' }

  await prisma.expense.create({
    data: {
      description: 'Reembolso / Pagamento',
      amount: value.data,
      paidById: debtorId,
      groupId,
      date: noonUtc(new Date().toISOString().split('T')[0]),
      isSettlement: true,
      participants: { create: [{ userId: creditorId }] },
    },
  })

  await touchGroup(groupId)
  return { success: true }
}
