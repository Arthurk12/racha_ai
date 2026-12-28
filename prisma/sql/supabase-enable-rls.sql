-- Racha AI: trava a Data API (PostgREST) do Supabase.
-- A aplicação acessa o banco só pelo Prisma, conectado como "postgres", que ignora RLS.
-- Ligar RLS sem criar policies nega todo acesso aos roles anon/authenticated,
-- então ninguém consegue ler a tabela "User" (com hashes de PIN) pela URL + anon key.
-- Rode no SQL Editor do Supabase. É idempotente.

alter table public."Group"              enable row level security;
alter table public."User"               enable row level security;
alter table public."Expense"            enable row level security;
alter table public."ExpenseParticipant" enable row level security;

-- Defesa extra: remove privilégios dos roles da Data API nessas tabelas
revoke all on public."Group", public."User", public."Expense", public."ExpenseParticipant"
  from anon, authenticated;

-- Conferência: todas devem aparecer com relrowsecurity = true
select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r';
