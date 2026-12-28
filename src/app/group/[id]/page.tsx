import { prisma } from '@/lib/prisma'
import GroupClient from './GroupClient'
import { notFound } from 'next/navigation'
import bcrypt from 'bcryptjs'
import { getCurrentMember } from '@/lib/session'

export const dynamic = 'force-dynamic'

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const group = await prisma.group.findUnique({
    where: { id },
    include: {
      users: true,
      expenses: {
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: { participants: true },
      },
    },
  })

  if (!group) {
    notFound()
  }

  // Identidade vem do cookie de sessão; quem não é membro só vê a lista de nomes para entrar
  const me = await getCurrentMember(group.id)

  const expenses = me
    ? group.expenses.map(exp => ({
        id: exp.id,
        description: exp.description,
        amount: exp.amount,
        paidBy: exp.paidById,
        date: exp.date ? exp.date.toISOString() : new Date().toISOString(),
        participants: exp.participants.map(p => p.userId),
        isSettlement: exp.isSettlement,
      }))
    : []

  const users = await Promise.all(
    group.users.map(async u => {
      // PIN temporário (reset pelo admin) ou PIN legado 0000
      let mustChangePin = u.mustChangePin
      if (!mustChangePin && me && u.id === me.id) {
        mustChangePin = u.pin === '0000' || (await bcrypt.compare('0000', u.pin).catch(() => false))
      }
      return {
        id: u.id,
        name: u.name,
        isAdmin: u.isAdmin,
        hasFinishedAdding: u.hasFinishedAdding,
        isDefaultPin: mustChangePin,
      }
    }),
  )

  return (
    <GroupClient
      groupId={group.id}
      groupName={group.name}
      users={users}
      expenses={expenses}
      lastUpdated={group.updatedAt.getTime()}
      currentUserId={me?.id ?? null}
    />
  )
}
