-- =====================================================================
-- Central Danny / CRM-DA — Etapa 1: base multi-tenant
-- Arquivo: sql/01-multi-tenant.sql
-- Rodar NO SQL Editor do Supabase (Dashboard -> SQL Editor), 1 vez.
-- NÃO rodar pelo app, NÃO commitar segredos: este arquivo não tem
-- nenhuma senha, token ou chave. As senhas continuam no Supabase Auth.
--
-- O QUE ESTE SCRIPT FAZ
--   1. Cria a tabela `tenants` (danny-araujo = raiz/DA, chamacine).
--   2. Adiciona `tenant_id` em `leads`, `b2b_contatos` e `b2b_empresas`.
--   3. Backfill: todos os registros existentes vão para o tenant
--      `danny-araujo` (são os dados atuais da Danny).
--   4. Cria a tabela `membros` (vínculo usuário <-> tenant + papel).
--   5. Cria os vínculos: Danny = admin nos 2 tenants; usuário da
--      Chama = membro só do tenant `chamacine`.
--   6. Reescreve o RLS de `leads`, `b2b_contatos` e `b2b_empresas`
--      para que um usuário só veja/escreva linhas dos tenants dele.
--   7. Trava `tenant_id` como NOT NULL (só depois do backfill).
--
-- VERIFICAR ANTES DE RODAR (o DDL exato NÃO está no repositório —
-- os .sql antigos foram rodados manualmente no Supabase):
--   [ ] As tabelas `leads`, `b2b_contatos`, `b2b_empresas` e `equipe`
--       existem no schema `public` (nomes exatos, minúsculos).
--   [ ] A tabela `base_contatos` NÃO ganha `tenant_id`: a Base C e D
--       continua restrita ao tenant DA (políticas atuais, via
--       `acesso_base`). Confira que as políticas de `base_contatos`
--       checam `acesso_base` — este script NÃO as altera.
--   [ ] O usuário Auth da Chama já foi criado (Authentication ->
--       Users -> Add user) com EXATAMENTE o e-mail
--       danicomercial.chamacine@gmail.com (COM o ponto — a Danny
--       corrigiu: sem o ponto é outro endereço para o Auth).
--       A senha é definida na criação do usuário, fora deste arquivo.
--   [ ] O e-mail Auth da Danny é danielly.stennia@gmail.com. Se o
--       login dela no Supabase Auth usa outro e-mail, troque-o no
--       bloco "VÍNCULOS" abaixo antes de rodar.
--   [ ] Nenhum outro processo está escrevendo em `leads` /
--       `b2b_contatos` / `b2b_empresas` durante a execução.
--   [ ] Faça um backup (Database -> Backups) ou exporte as 3 tabelas
--       antes de rodar, por segurança.
--
-- DEPOIS DE RODAR
--   1. Confira os NOTICEs no final: vínculos criados e contagem de
--      linhas sem tenant (tem que ser 0 em todas).
--   2. Rode as consultas de verificação no fim do arquivo.
--   3. Só então faça o merge do PR da Etapa 1 (o front passa a
--      filtrar por tenant) e faça o teste de isolamento do plano
--      §3.4 passo 5 (login Chama: zero leads da DA, sem menu Base).
--
-- SUPOSIÇÕES (todas marcadas com ASSUNÇÃO nos comentários)
--   - Postgres 13+ (gen_random_uuid() nativo; Supabase usa PG 15).
--   - As políticas RLS atuais de `leads`, `b2b_contatos` e
--     `b2b_empresas` são desconhecidas; por isso o script APAGA
--     TODAS as políticas existentes dessas 3 tabelas e recria só
--     as de tenant. Se alguma política antiga fazia algo além de
--     controle por e-mail/tenant, ela se perde — revise o NOTICE
--     com a lista de políticas apagadas antes de confirmar.
--   - A tabela `equipe` continua existindo, mas o vínculo por
--     tenant passa a ser a tabela nova `membros` (mais limpo do
--     que alterar o DDL desconhecido de `equipe`). O front da
--     Etapa 1 lê `membros`; nada no front lê `equipe`.
--   - O site dannyaraujo.com.br insere leads com a chave anônima
--     (caminho não verificado). Para não quebrar a captação, o
--     script mantém uma política TEMPORÁRIA de INSERT anônimo
--     restrita ao tenant DA e a origens `site_*` (ver seção 7).
--     Ela deve ser removida quando a Edge Function de recepção
--     (Etapa 1 §3.3 item 6 / Etapa 2) existir.
-- =====================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =====================================================================
-- 1. Tabela `tenants`
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  nome_exibicao text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,  -- nome, cores, textos por tenant (futuro; Etapa 1 usa só nome_exibicao)
  criado_em timestamptz NOT NULL DEFAULT now()
);

-- Seeds: raiz DA + primeiro tenant (Chama Cine).
INSERT INTO public.tenants (slug, nome_exibicao) VALUES
  ('danny-araujo', 'Central Danny Araújo'),
  ('chamacine', 'Chama Cine')
ON CONFLICT (slug) DO NOTHING;

-- =====================================================================
-- 2. Coluna `tenant_id` nas 3 tabelas de negócio
--    (ASSUNÇÃO: as tabelas já existem em public com esses nomes.)
--    `base_contatos` NÃO recebe tenant_id — fica DA-only (ver cabeçalho).
-- =====================================================================
ALTER TABLE public.leads        ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES public.tenants(id);
ALTER TABLE public.b2b_contatos ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES public.tenants(id);
ALTER TABLE public.b2b_empresas ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES public.tenants(id);

CREATE INDEX IF NOT EXISTS leads_tenant_id_idx        ON public.leads (tenant_id);
CREATE INDEX IF NOT EXISTS b2b_contatos_tenant_id_idx ON public.b2b_contatos (tenant_id);
CREATE INDEX IF NOT EXISTS b2b_empresas_tenant_id_idx ON public.b2b_empresas (tenant_id);

-- =====================================================================
-- 3. Backfill: tudo o que existe hoje é da Danny (tenant danny-araujo)
-- =====================================================================
UPDATE public.leads        SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'danny-araujo') WHERE tenant_id IS NULL;
UPDATE public.b2b_contatos SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'danny-araujo') WHERE tenant_id IS NULL;
UPDATE public.b2b_empresas SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'danny-araujo') WHERE tenant_id IS NULL;

-- =====================================================================
-- 4. Tabela `membros`: quem pode entrar em qual tenant, com qual papel
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.membros (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  papel text NOT NULL DEFAULT 'membro' CHECK (papel IN ('admin', 'membro')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tenant_id)
);

-- =====================================================================
-- 5. VÍNCULOS
--    - Danny: admin em TODOS os tenants (raiz CRM-DA). Pode trocar de
--      tenant no seletor do topo e vê a visão DA intacta.
--    - Usuário da Chama: membro SÓ do tenant `chamacine`. Entra direto
--      na área da Chama, sem ver nada da DA.
--    Os blocos abaixo só inserem quando o usuário Auth existe (busca
--    por e-mail em auth.users). Se o usuário ainda não foi criado, o
--    script emite um NOTICE e segue — crie o usuário Auth e rode só
--    este bloco de novo (ou insira o vínculo pelo Dashboard).
--    NENHUMA senha aqui: a senha é definida na criação do usuário Auth.
-- =====================================================================
DO $$
DECLARE
  v_da uuid;
  v_ch uuid;
  v_danny uuid;
  v_chama uuid;
BEGIN
  SELECT id INTO v_da FROM public.tenants WHERE slug = 'danny-araujo';
  SELECT id INTO v_ch FROM public.tenants WHERE slug = 'chamacine';

  -- E-mail Auth da Danny (VERIFICAR: se o login dela no Supabase Auth
  -- usa outro e-mail, troque aqui antes de rodar).
  SELECT id INTO v_danny FROM auth.users WHERE email = 'danielly.stennia@gmail.com';

  -- E-mail do login da Chama: danicomercial.chamacine@gmail.com,
  -- COM o ponto. O usuário Auth DEVE ser criado com exatamente este
  -- endereço (a Danny corrigiu: sem o ponto é outro endereço).
  SELECT id INTO v_chama FROM auth.users WHERE email = 'danicomercial.chamacine@gmail.com';

  IF v_danny IS NULL THEN
    RAISE NOTICE 'VÍNCULO NÃO CRIADO: nenhum usuário Auth com e-mail danielly.stennia@gmail.com. Crie/confirme o usuário Auth da Danny e rode este bloco de novo.';
  ELSE
    INSERT INTO public.membros (user_id, tenant_id, papel) VALUES
      (v_danny, v_da, 'admin'),
      (v_danny, v_ch, 'admin')
    ON CONFLICT (user_id, tenant_id) DO UPDATE SET papel = EXCLUDED.papel;
    RAISE NOTICE 'Vínculo OK: Danny (danielly.stennia@gmail.com) = admin em danny-araujo e chamacine.';
  END IF;

  IF v_chama IS NULL THEN
    RAISE NOTICE 'VÍNCULO NÃO CRIADO: nenhum usuário Auth com e-mail danicomercial.chamacine@gmail.com. Crie o usuário Auth da Chama com EXATAMENTE este e-mail (com o ponto) e rode este bloco de novo.';
  ELSE
    INSERT INTO public.membros (user_id, tenant_id, papel) VALUES
      (v_chama, v_ch, 'membro')
    ON CONFLICT (user_id, tenant_id) DO NOTHING;
    RAISE NOTICE 'Vínculo OK: Chama (danicomercial.chamacine@gmail.com) = membro só em chamacine.';
  END IF;
END $$;

-- =====================================================================
-- 6. RLS: o isolamento real entre tenants mora aqui.
--    Filtro no JavaScript NÃO é isolamento (a chave anônima é pública);
--    sem estas políticas, um tenant leria os dados do outro por
--    consulta direta. Por isso:
--      a) TODAS as políticas antigas de leads/b2b_contatos/
--         b2b_empresas são apagadas (nomes desconhecidos — ver
--         ASSUNÇÃO no cabeçalho) e recriadas com escopo de tenant.
--      b) base_contatos NÃO é tocada: continua com as políticas
--         atuais (via acesso_base, DA-only).
-- =====================================================================
ALTER TABLE public.tenants        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membros        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.b2b_contatos  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.b2b_empresas  ENABLE ROW LEVEL SECURITY;

-- 6a. Apaga TODAS as políticas existentes das 3 tabelas de negócio.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('leads', 'b2b_contatos', 'b2b_empresas')
  LOOP
    RAISE NOTICE 'Apagando política antiga: %.% (%)', r.schemaname, r.tablename, r.policyname;
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
  END LOOP;
END $$;

-- 6b. Políticas novas (idempotentes: DROP IF EXISTS antes do CREATE).

-- tenants: o usuário lê só os tenants dos quais é membro.
DROP POLICY IF EXISTS tenants_select_membros ON public.tenants;
CREATE POLICY tenants_select_membros ON public.tenants
  FOR SELECT TO authenticated
  USING (id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

-- membros: cada usuário lê só as próprias linhas. Nenhum INSERT /
-- UPDATE / DELETE por usuário autenticado: vínculos só pelo Dashboard
-- (ou service_role). Sem isso, um membro poderia se auto-convidar
-- para outro tenant.
DROP POLICY IF EXISTS membros_select_proprios ON public.membros;
CREATE POLICY membros_select_proprios ON public.membros
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- leads / b2b_contatos / b2b_empresas: só linhas dos tenants do usuário.
DROP POLICY IF EXISTS leads_select_membros ON public.leads;
CREATE POLICY leads_select_membros ON public.leads
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS leads_insert_membros ON public.leads;
CREATE POLICY leads_insert_membros ON public.leads
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS leads_update_membros ON public.leads;
CREATE POLICY leads_update_membros ON public.leads
  FOR UPDATE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS leads_delete_membros ON public.leads;
CREATE POLICY leads_delete_membros ON public.leads
  FOR DELETE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_contatos_select_membros ON public.b2b_contatos;
CREATE POLICY b2b_contatos_select_membros ON public.b2b_contatos
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_contatos_insert_membros ON public.b2b_contatos;
CREATE POLICY b2b_contatos_insert_membros ON public.b2b_contatos
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_contatos_update_membros ON public.b2b_contatos;
CREATE POLICY b2b_contatos_update_membros ON public.b2b_contatos
  FOR UPDATE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_contatos_delete_membros ON public.b2b_contatos;
CREATE POLICY b2b_contatos_delete_membros ON public.b2b_contatos
  FOR DELETE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_empresas_select_membros ON public.b2b_empresas;
CREATE POLICY b2b_empresas_select_membros ON public.b2b_empresas
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_empresas_insert_membros ON public.b2b_empresas;
CREATE POLICY b2b_empresas_insert_membros ON public.b2b_empresas
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_empresas_update_membros ON public.b2b_empresas;
CREATE POLICY b2b_empresas_update_membros ON public.b2b_empresas
  FOR UPDATE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

DROP POLICY IF EXISTS b2b_empresas_delete_membros ON public.b2b_empresas;
CREATE POLICY b2b_empresas_delete_membros ON public.b2b_empresas
  FOR DELETE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.membros m WHERE m.user_id = auth.uid()));

-- =====================================================================
-- 7. TEMPORÁRIO — INSERT anônimo do site (ponte até a Edge Function)
--    O site dannyaraujo.com.br insere leads com a chave anônima
--    (caminho não verificado). Sem esta política, a captação do site
--    quebraria ao apagar as políticas antigas. Ela permite INSERT
--    anônimo SOMENTE no tenant DA e SOMENTE com origem `site_*`.
--    É frágil (a chave anônima é pública) e NÃO é isolamento: REMOVER
--    quando a Edge Function de recepção existir (Etapa 1 §3.3 item 6),
--    que vai carimbar o tenant no servidor com service_role.
-- =====================================================================
DROP POLICY IF EXISTS leads_insert_site_anon_temporario ON public.leads;
CREATE POLICY leads_insert_site_anon_temporario ON public.leads
  FOR INSERT TO anon
  WITH CHECK (
    tenant_id = (SELECT id FROM public.tenants WHERE slug = 'danny-araujo')
    AND origem LIKE 'site\_%'
  );

-- =====================================================================
-- 8. Trava `tenant_id` como NOT NULL — só se o backfill zerou os nulos.
--    Se ainda houver nulos, o script avisa e NÃO trava (investigue
--    antes de rodar de novo; linhas sem tenant ficariam invisíveis).
-- =====================================================================
DO $$
DECLARE
  n_leads int;
  n_b2bc int;
  n_b2be int;
BEGIN
  SELECT count(*) INTO n_leads FROM public.leads WHERE tenant_id IS NULL;
  SELECT count(*) INTO n_b2bc FROM public.b2b_contatos WHERE tenant_id IS NULL;
  SELECT count(*) INTO n_b2be FROM public.b2b_empresas WHERE tenant_id IS NULL;
  RAISE NOTICE 'Linhas sem tenant após backfill: leads=%, b2b_contatos=%, b2b_empresas=%', n_leads, n_b2bc, n_b2be;
  IF n_leads = 0 AND n_b2bc = 0 AND n_b2be = 0 THEN
    ALTER TABLE public.leads        ALTER COLUMN tenant_id SET NOT NULL;
    ALTER TABLE public.b2b_contatos ALTER COLUMN tenant_id SET NOT NULL;
    ALTER TABLE public.b2b_empresas ALTER COLUMN tenant_id SET NOT NULL;
    RAISE NOTICE 'tenant_id travado como NOT NULL nas 3 tabelas.';
  ELSE
    RAISE NOTICE 'NÃO travei NOT NULL: ainda há linhas sem tenant. Corrija o backfill antes de travar.';
  END IF;
END $$;

COMMIT;

-- =====================================================================
-- VERIFICAÇÃO (rodar depois, no SQL Editor, uma por vez)
-- =====================================================================
-- 1. Tenants e vínculos:
--    SELECT slug, nome_exibicao FROM public.tenants;
--    SELECT u.email, t.slug, m.papel
--      FROM public.membros m
--      JOIN auth.users u ON u.id = m.user_id
--      JOIN public.tenants t ON t.id = m.tenant_id
--      ORDER BY u.email, t.slug;
--    Esperado: Danny admin em danny-araujo e chamacine;
--              danicomercial.chamacine@gmail.com membro só em chamacine.
-- 2. Nenhuma linha órfã:
--    SELECT count(*) FROM public.leads WHERE tenant_id IS NULL;
--    SELECT count(*) FROM public.b2b_contatos WHERE tenant_id IS NULL;
--    SELECT count(*) FROM public.b2b_empresas WHERE tenant_id IS NULL;
--    Esperado: 0, 0, 0.
-- 3. Distribuição por tenant (antes de qualquer dado da Chama, tudo
--    deve estar em danny-araujo):
--    SELECT t.slug, count(*) FROM public.leads l
--      JOIN public.tenants t ON t.id = l.tenant_id GROUP BY t.slug;
-- 4. Políticas ativas:
--    SELECT tablename, policyname FROM pg_policies
--      WHERE schemaname = 'public'
--      AND tablename IN ('leads','b2b_contatos','b2b_empresas','tenants','membros')
--      ORDER BY tablename, policyname;
-- 5. Teste de isolamento (plano §3.4 passo 5): logar como Chama no
--    app e confirmar zero leads da DA, zero B2B da DA, sem menu Base;
--    e, via SDK com o token do usuário Chama, `select` em `leads`
--    sem filtro de tenant deve devolver SÓ linhas da Chama.
-- =====================================================================
