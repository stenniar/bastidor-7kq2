// =====================================================================
// CRM-DA — Etapa 2: meta-capi-event
// ---------------------------------------------------------------------
// Recebe a mudança de etapa de um lead (via Database Webhook do
// Supabase na tabela `leads`, evento UPDATE) e envia o evento
// correspondente à Conversions API for CRM do tenant certo.
//
// Regras:
//   - Só envia se a etapa MUDOU e o lead tem dados.meta_lead_id
//     (leads do site, manuais ou B2B não têm para onde voltar).
//   - Etapas de entrega (onboarding, raiox, implantacao,
//     acompanhamento, concluido) NÃO enviam nada.
//   - Em qualquer erro, loga e retorna 200 — nunca 5xx — para o
//     Database Webhook não gerar retentativa em loop.
//   - Aceita também chamada direta com { record, old_record: null }
//     (usada se outra função quiser forçar um evento).
//
// Segredos (Edge Function -> Secrets; nunca no código):
//   META_CRM_DATASET_ID_<SUFIXO>, META_CAPI_TOKEN_<SUFIXO>,
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// =====================================================================

import {
  STAGE_EVENT,
  getTenantSlugById,
  sendCapiEvent,
  supabaseConfig,
  tenantSecrets,
  SLUG_TO_ROUTE,
} from "../_shared/meta.ts";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

type LeadRow = {
  id?: string | number;
  tenant_id?: string;
  etapa?: string;
  nome?: string;
  email?: string | null;
  whatsapp?: string | null;
  valor?: number | null;
  motivo_perda?: string | null;
  atualizado_em?: string | null;
  dados?: Record<string, unknown> | null;
};

function unixSeconds(iso: string | null | undefined): number {
  if (iso) {
    const t = Date.parse(iso);
    if (!Number.isNaN(t)) return Math.floor(t / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") {
    return json({ error: "método não suportado" }, 405);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: true, skipped: "json_invalido" });
  }

  // Payload do Database Webhook: { type, table, record, old_record }.
  const payload = body as {
    type?: string;
    table?: string;
    record?: LeadRow | null;
    old_record?: LeadRow | null;
  };
  const record = payload.record ?? null;
  const oldRecord = payload.old_record ?? null;

  if (!record) {
    console.log("meta-capi-event: sem record; nada a fazer");
    return json({ ok: true, skipped: "sem_record" });
  }

  const newEtapa = record.etapa ?? "";
  const oldEtapa = oldRecord?.etapa ?? null;

  // A etapa precisa ter mudado (chamada direta sem old_record conta
  // como mudança — é o caso do evento inicial, que o webhook de
  // leadgen envia direto pela função meta-lead-webhook).
  if (oldRecord && oldEtapa === newEtapa) {
    return json({ ok: true, skipped: "etapa_inalterada", etapa: newEtapa });
  }

  const metaLeadId = (record.dados as Record<string, unknown> | null)?.meta_lead_id;
  if (!metaLeadId || typeof metaLeadId !== "string") {
    // Lead sem origem Meta: não há para onde devolver o evento.
    return json({ ok: true, skipped: "sem_meta_lead_id", etapa: newEtapa });
  }

  const eventName = STAGE_EVENT[newEtapa];
  if (!eventName) {
    // Etapa de entrega (ou desconhecida): pós-venda, sem evento.
    return json({ ok: true, skipped: "etapa_sem_evento", etapa: newEtapa });
  }

  const cfg = supabaseConfig();
  const tenantId = record.tenant_id;
  if (!tenantId) {
    console.error(`Lead ${record.id} sem tenant_id; evento ${eventName} não enviado`);
    return json({ ok: true, skipped: "sem_tenant_id", etapa: newEtapa });
  }
  const slug = await getTenantSlugById(cfg, tenantId);
  const route = slug ? SLUG_TO_ROUTE[slug] : undefined;
  if (!route) {
    console.error(`Tenant ${tenantId} (slug ${slug}) sem rota Meta; evento ${eventName} não enviado`);
    return json({ ok: true, skipped: "tenant_sem_rota", etapa: newEtapa });
  }

  const secrets = tenantSecrets(route);
  if (!secrets.datasetId || !secrets.capiToken) {
    console.error(
      `Segredos CAPI de ${route.slug} ausentes (META_CRM_DATASET_ID_${route.secretSuffix} / META_CAPI_TOKEN_${route.secretSuffix}); evento ${eventName} não enviado`,
    );
    return json({ ok: true, skipped: "segredo_ausente", etapa: newEtapa });
  }

  const sent = await sendCapiEvent({
    datasetId: secrets.datasetId,
    capiToken: secrets.capiToken,
    eventName,
    eventTime: unixSeconds(record.atualizado_em),
    leadId: metaLeadId,
    email: record.email,
    phone: record.whatsapp,
    value: eventName === "Purchase" ? (Number(record.valor) || 0) : null,
    motivoPerda: eventName === "Perdido" ? (record.motivo_perda ?? null) : null,
  });

  if (!sent.ok) {
    // Erro logado; 200 mesmo assim para não gerar retentativa em loop.
    console.error(
      `CAPI ${eventName} (lead ${metaLeadId}, tenant ${route.slug}): HTTP ${sent.status} ${sent.body}`,
    );
    return json({ ok: false, error: "falha_no_envio", status: sent.status, etapa: newEtapa });
  }

  console.log(`CAPI ${eventName} enviado (lead ${metaLeadId}, tenant ${route.slug}): ${sent.body}`);
  return json({ ok: true, event: eventName, etapa: newEtapa, tenant: route.slug, meta: sent.body });
});
