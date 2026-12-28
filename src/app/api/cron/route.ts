import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// A Vercel Cron envia "Authorization: Bearer <CRON_SECRET>" quando a variável CRON_SECRET existe no projeto
function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const expected = Buffer.from(`Bearer ${secret}`)
  const received = Buffer.from(request.headers.get('authorization') ?? '')
  return expected.length === received.length && timingSafeEqual(expected, received)
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    console.warn('Cron: chamada sem autorização recusada')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // Grupos sem atualização há mais de 30 dias
    const expirationDate = new Date()
    expirationDate.setDate(expirationDate.getDate() - 30)

    const oldGroups = await prisma.group.findMany({
      where: { updatedAt: { lt: expirationDate } },
      select: { id: true },
    })
    const ids = oldGroups.map(g => g.id)

    if (ids.length === 0) {
      return NextResponse.json({ success: true, deletedGroups: 0 })
    }

    // Ordem explícita dentro de uma transação para não depender do cascade do banco
    await prisma.$transaction([
      prisma.expenseParticipant.deleteMany({ where: { expense: { groupId: { in: ids } } } }),
      prisma.expense.deleteMany({ where: { groupId: { in: ids } } }),
      prisma.user.deleteMany({ where: { groupId: { in: ids } } }),
      prisma.group.deleteMany({ where: { id: { in: ids } } }),
    ])

    console.log(`Cron: ${ids.length} grupos inativos removidos`)
    return NextResponse.json({ success: true, deletedGroups: ids.length })
  } catch (error) {
    console.error('Cron: erro na limpeza', error)
    return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 })
  }
}
