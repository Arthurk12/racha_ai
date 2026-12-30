# Racha AI - Divisão de Contas Simplificada

![Racha AI Banner](public/banner.svg)

Aplicação web fullstack para divisão de despesas entre amigos, focada em simplicidade e privacidade.

## 💡 Motivação

> A ideia nasceu numa viagem pra praia com a galera. A gente estava lançando todas as despesas no Splitwise, aquele app de dividir contas, até que, depois de um certo número de lançamentos, ele travou: pra continuar, só virando premium. Kkkkkkkkkk.
>
> Fiquei tão puto que resolvi usar IA pra criar o meu. Assim nasceu o Racha AI.

## 📊 Fluxo de Funcionamento

```mermaid
graph TD
    A[Usuário] -->|Cria Grupo + PIN| B(Grupo Seguro)
    B -->|Link de Convite| C[Convidados]
    C -->|Entram apenas com Nome| B
    B -->|Adicionar Despesas| D[(Database Postgres)]
    D --> E[Cálculo Automático]
    E -->|Minimiza Transações| F[Relatório de Quem Paga Quem]
```

## 🚀 Funcionalidades

- **Sem Login/Email:** Acesso via Link e PIN de 4 dígitos, com sessão em cookie HttpOnly assinado e bloqueio após 5 PINs errados.
- **Divisão Justa:** Algoritmo inteligente que minimiza transações.
- **Admin do Grupo:** Quem cria tem poderes de resetar senhas e remover usuários.
- **Moeda BRL:** Formatação automática para Real.
- **Mobile First:** Interface responsiva e com Dark Mode.

## 🛠️ Tecnologias

- **Frontend:** Next.js 15 (App Router), React 19, Tailwind CSS.
- **Backend:** Next.js Server Actions.
- **Database:** SQLite (Local) ou PostgreSQL (Supabase/Prod) com Prisma ORM.

## 📦 Instalação e Execução

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Configuração do Banco de Dados (Escolha um):

   **Opção A: SQLite (recomendado para rodar localmente)**

   O `prisma/schema.prisma` fica sempre em `postgresql` (produção). Para rodar local, use:
   ```bash
   npm run dev:local
   ```
   Ele gera `prisma/dev/schema.prisma` (SQLite, ignorado pelo git) a partir do schema
   principal, aplica em `prisma/dev.db`, gera o cliente e sobe o `next dev`.
   Só o banco: `npm run db:local`. Não edite o `provider` do schema principal.

   **Opção B: PostgreSQL / Supabase**

   Defina `POSTGRES_PRISMA_URL` e `POSTGRES_URL_NON_POOLING` no `.env` e use os passos 3 a 5 abaixo.

   **Variáveis obrigatórias em produção** (veja `.env.example`):
   - `SESSION_SECRET`: assina o cookie de sessão (mínimo 32 caracteres, `openssl rand -hex 32`).
   - `CRON_SECRET`: protege `/api/cron`; a Vercel Cron envia `Authorization: Bearer <CRON_SECRET>`.

   **Supabase:** a aplicação acessa o banco só pelo Prisma. Rode `prisma/sql/supabase-enable-rls.sql`
   no SQL Editor para ligar RLS e fechar as tabelas para a Data API (anon key).

3. Crie o Banco de Dados:
   ```bash
   npx prisma db push
   ```

4. Geração do Cliente Prisma:
   ```bash
   npx prisma generate
   ```

5. Rodar em Desenvolvimento:
   ```bash
   npm run dev
   ```

Acesse [http://localhost:3000](http://localhost:3000).

## 🧪 Testes

Para validar a lógica de cálculo de saldos:

```bash
npm test
```

## 🧹 Manutenção Automatizada

O projeto inclui um script para limpeza de grupos inativos (sem atualizações há mais de 30 dias). Pode ser agendado via Cron.

```bash
node scripts/cleanup.js
```

## ⚡ Disclaimer

Este projeto foi integralmente **vibecoded**. 
Desenvolvido através de fluxo natural de prompts e colaboração IA + Humano, priorizando a velocidade e a experiência do usuário.


## 📝 Licença

MIT

## 📌 Todo List

- [ ] Adicionar testes de regressão visual:
  - [x] Desktop
  - [ ] Mobile
