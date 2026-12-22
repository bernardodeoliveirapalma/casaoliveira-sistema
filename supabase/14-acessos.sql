-- Acessos da Casa Oliveira: as contas da empresa (redes, Gmail, Canva, ClickUp...).
-- Só a equipe (Ane e Bernardo) lê e edita. Parceiros e visitantes não enxergam nada.
-- As senhas são digitadas por vocês no painel; nunca ficam neste arquivo nem no código.
-- Pode rodar mais de uma vez.
create table if not exists public.acessos_casa (
  id uuid primary key default gen_random_uuid(),
  plataforma text not null,
  link text,
  usuario text,
  senha text,
  observacao text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.acessos_casa enable row level security;
drop policy if exists equipe_acessos_casa on public.acessos_casa;
create policy equipe_acessos_casa on public.acessos_casa for all using (eh_equipe()) with check (eh_equipe());
revoke all on public.acessos_casa from anon;
grant select, insert, update, delete on public.acessos_casa to authenticated;
