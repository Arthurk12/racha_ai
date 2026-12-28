import { z } from 'zod'

export const idSchema = z.string().trim().min(1).max(64)
export const groupNameSchema = z.string().trim().min(1, 'Informe o nome do grupo').max(60, 'Nome do grupo muito longo')
export const personNameSchema = z.string().trim().min(1, 'Digite seu nome').max(40, 'Nome muito longo (máx. 40)')
export const pinSchema = z.string().regex(/^\d{4}$/, 'PIN deve ter 4 dígitos numéricos')

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida')
  .refine(s => {
    const d = new Date(`${s}T12:00:00Z`)
    return !isNaN(d.getTime()) && d.toISOString().startsWith(s)
  }, 'Data inválida')

export const amountSchema = z.coerce
  .number()
  .finite()
  .positive('Valor deve ser maior que zero')
  .max(1_000_000, 'Valor muito alto')
  .transform(v => Math.round(v * 100) / 100)

export const expenseInputSchema = z.object({
  description: z.string().trim().min(1, 'Descrição obrigatória').max(100, 'Descrição muito longa (máx. 100)'),
  amount: amountSchema,
  date: isoDateSchema,
  participants: z.array(idSchema).min(1, 'Selecione ao menos um participante').max(200),
})

export function firstError(error: z.ZodError) {
  return error.issues[0]?.message || 'Dados inválidos'
}

/** Data de calendário salva ao meio-dia UTC para não mudar de dia no fuso do Brasil. */
export function noonUtc(isoDate: string) {
  return new Date(`${isoDate}T12:00:00Z`)
}
