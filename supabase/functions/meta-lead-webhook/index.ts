// =====================================================================
// CRM-DA — Etapa 2: meta-lead-webhook
// ---------------------------------------------------------------------
// Recebe o webhook `leadgen` do Meta Lead Ads, busca os dados do lead
// na Graph API e insere o lead no tenant certo da Central.
//
// Fluxo:
//   GET  -> verificação do webhook (hub.challenge), com META_VERIFY_TOKEN
//   POST -> verifica X-Hub-Signature-256 com META_APP_SECRET, lê
//           leadgen_id + Page ID, resolve o tenant pela Page ID,
//           busca o lead na Graph API com o Page access token do
//           tenant, deduz duplicatas por dados.meta_lead_id, insere
//           em `leads` (service_role) e envia o evento inicial Lead
//           ao CAPI (ver _shared/meta.ts).
//
// Segredos (Edge Function -> Secrets; nunca no código):
//   META_APP_SECRET, META_VERIFY_TOKEN (compartilhados),
//   META_PAGE_TOKEN_<SUFIXO>, META_CRM_DATASET_ID_<SUFIXO>,
//   META_CAPI_TOKEN_<SUFIXO>, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// Respostas: 200 = processado/ignorado sem erro; 502 = falha
// transitória (ex.: Graph API fora) para o Meta retentar a entrega.
// A dedup por meta_lead_id torna a retentativa segura.
// =====================================================================

import {
  GRAPH_API_VERSION,
  PAGE_TO_TENANT,
  findLeadByMetaId,
  getTenantIdBySlug,
  hmacSha256Hex,
  normalizePhone,
  parseFieldData,
  safeEqual,
  sbFetch,
  sendCapiEvent,
  supabaseConfig,
  tenantSecrets,
  todayISODate,
  type SupabaseRest,
} from "../_shared/meta.ts";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

interface LeadgenValue {
  leadgen_id?: string;
  page_id?: string;
  form_id?: string;
  ad_id?: string;
  created_time?: number;
}

interface GraphLead {
  id?: string;
  created_time?: string;
  field_data?: Array<{ name?: string; values?: string[] }>;
  ad_id?: string;
  form_id?: string;
}

/** Busca os dados do lead na Graph API com o Page token do tenant. */
async function fetchLeadFromGraph(
  leadgenId: string,
  pageToken: string,
): Promise<GraphLead | null> {
  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(leadgenId)}` +
    `?fields=field_data,created_time,ad_id,form_id&access_token=${encodeURIComponent(pageToken)}`;
  const res = await fetch(url);
  if (!res.ok) {
    console.error("Graph API: HTTP", res.status, await res.text());
    return null;
  }
  return (await res.json()) as GraphLead;
}

async function handleLeadgen(
  cfg: SupabaseRest,
  value: LeadgenValue,
): Promise<{ status: "ok" | "duplicado" | "ignorado" | "transitorio"; detail?: string }> {
  const leadgenId = value.leadgen_id;
  const pageId = value.page_id;
  if (!leadgenId || !pageId) {
    console.warn("leadgen sem leadgen_id ou page_id; ignorado", JSON.stringify(value));
    return { status: "ignorado", detail: "sem leadgen_id/page_id" };
  }

  const route = PAGE_TO_TENANT[pageId];
  if (!route) {
    // Página de outro negócio: não é lead da Central. 200, sem retentativa.
    console.warn(`Page ID ${pageId} sem tenant mapeado; lead ${leadgenId} ignorado`);
    return { status: "ignorado", detail: `page_id ${pageId} sem tenant` };
  }

  const secrets = tenantSecrets(route);
  if (!secrets.pageToken) {
    console.error(`Segredo META_PAGE_TOKEN_${route.secretSuffix} ausente`);
    return { status: "transitorio", detail: "page token ausente" };
  }

  // Deduplicação: o Meta pode entregar o mesmo evento duas vezes.
  const existente = await findLeadByMetaId(cfg, leadgenId);
  if (existente) {
    const dados = (existente.dados ?? {}) as Record<string, unknown>;
    if (dados.meta_lead_event_sent === true) {
      console.log(`Lead ${leadgenId} já existe (id ${existente.id}) e Lead já enviado; nada a fazer`);
      return { status: "duplicado" };
    }
    // Existe, mas o evento Lead nunca foi confirmado: envia agora.
    console.log(`Lead ${leadgenId} já existe (id ${existente.id}); enviando evento Lead pendente`);
    if (!secrets.datasetId || !secrets.capiToken) {
      console.error(`Segredos CAPI de ${route.slug} ausentes`);
      return { status: "transitorio", detail: "segredos CAPI ausentes" };
    }
    const sent = await sendCapiEvent({
      datasetId: secrets.datasetId,
      capiToken: secrets.capiToken,
      eventName: "Lead",
      eventTime: Math.floor(Date.now() / 1000),
      leadId: leadgenId,
      email: typeof dados.meta_email === "string" ? dados.meta_email : null,
      phone: typeof dados.meta_phone === "string" ? dados.meta_phone : null,
    });
    if (!sent.ok) {
      console.error("CAPI Lead (duplicata): HTTP", sent.status, sent.body);
      return { status: "transitorio", detail: "falha no envio do evento Lead" };
    }
    await sbFetch(cfg, `/leads?id=eq.${encodeURIComponent(String(existente.id))}`, {
      method: "PATCH",
      body: JSON.stringify({ dados: { ...dados, meta_lead_event_sent: true } }),
    });
    return { status: "duplicado" };
  }

  const graphLead = await fetchLeadFromGraph(leadgenId, secrets.pageToken);
  if (!graphLead) {
    return { status: "transitorio", detail: "falha ao buscar lead na Graph API" };
  }

  const fields = parseFieldData(graphLead.field_data);
  const phone = normalizePhone(fields.telefone);
  const tenantId = await getTenantIdBySlug(cfg, route.slug);
  if (!tenantId) {
    console.error(`Tenant ${route.slug} não encontrado na tabela tenants`);
    return { status: "transitorio", detail: `tenant ${route.slug} não encontrado` };
  }

  const formId = graphLead.form_id ?? value.form_id ?? null;
  const adId = graphLead.ad_id ?? value.ad_id ?? null;
  const dados: Record<string, unknown> = {
    meta_lead_id: leadgenId,
    meta_form_id: formId,
    meta_ad_id: adId,
    meta_page_id: pageId,
    meta_created_time: graphLead.created_time ?? value.created_time ?? null,
    ...(fields.telefone && phone !== fields.telefone.replace(/\D/g, "")
      ? { meta_phone_original: fields.telefone }
      : {}),
  };

  const novoLead: Record<string, unknown> = {
    tenant_id: tenantId,
    nome: fields.nome ?? "Lead do Meta (nome não informado)",
    empresa: fields.empresa ?? null,
    whatsapp: phone,
    email: fields.email ?? null,
    origem: "meta_ads",
    etapa: "novo",
    proxima_acao: "Responder em até 15 min",
    proxima_data: todayISODate(),
    whatsapp_enviado: false,
    checklist: {},
    historico: [
      {
        em: new Date().toISOString(),
        tipo: "meta",
        texto: formId
          ? `Lead do Meta Lead Ads (formulário ${formId})`
          : "Lead do Meta Lead Ads",
      },
    ],
    dados,
  };

  const ins = await sbFetch(cfg, "/leads?select=id", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(novoLead),
  });
  if (!ins.ok) {
    console.error("Insert lead: HTTP", ins.status, await ins.text());
    return { status: "transitorio", detail: "falha ao inserir lead" };
  }
  const inserted = (await ins.json()) as Array<{ id: string }>;
  const leadId = inserted[0]?.id;
  console.log(`Lead ${leadgenId} inserido no tenant ${route.slug} (lead id ${leadId})`);

  // Evento inicial Lead (o Meta pede todas as etapas, incluindo a inicial).
  if (!secrets.datasetId || !secrets.capiToken) {
    console.error(`Segredos CAPI de ${route.slug} ausentes; lead inserido sem evento Lead`);
    return { status: "transitorio", detail: "segredos CAPI ausentes" };
  }
  const sent = await sendCapiEvent({
    datasetId: secrets.datasetId,
    capiToken: secrets.capiToken,
    eventName: "Lead",
    eventTime: Math.floor(Date.now() / 1000),
    leadId: leadgenId,
    email: fields.email,
    phone,
  });
  if (!sent.ok) {
    // Lead já está no funil; devolve 502 para o Meta retentar e o
    // caminho de duplicata enviar o evento Lead pendente.
    console.error("CAPI Lead: HTTP", sent.status, sent.body);
    return { status: "transitorio", detail: "falha no envio do evento Lead" };
  }
  await sbFetch(cfg, `/leads?id=eq.${encodeURIComponent(String(leadId))}`, {
    method: "PATCH",
    body: JSON.stringify({ dados: { ...dados, meta_lead_event_sent: true } }),
  });
  console.log(`Evento Lead enviado ao dataset de ${route.slug} (lead ${leadgenId})`);
  return { status: "ok" };
}

Deno.serve(async (req: Request): Promise<Response> => {
  const url = new URL(req.url);

  // Verificação do webhook (GET do Meta ao assinar a Página).
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const verifyToken = Deno.env.get("META_VERIFY_TOKEN") ?? "";
    if (mode === "subscribe" && token && verifyToken && safeEqual(token, verifyToken) && challenge) {
      return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return json({ error: "verify_token inválido" }, 403);
  }

  if (req.method !== "POST") {
    return json({ error: "método não suportado" }, 405);
  }

  // Assinatura do webhook (X-Hub-Signature-256, com o App Secret).
  const appSecret = Deno.env.get("META_APP_SECRET") ?? "";
  const signature = req.headers.get("x-hub-signature-256") ?? "";
  const rawBody = await req.text();
  if (!appSecret || !signature.startsWith("sha256=")) {
    return json({ error: "assinatura ausente" }, 401);
  }
  const expected = "sha256=" + (await hmacSha256Hex(appSecret, rawBody));
  if (!safeEqual(signature, expected)) {
    console.warn("Assinatura do webhook inválida");
    return json({ error: "assinatura inválida" }, 403);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }

  const cfg = supabaseConfig();
  const entries = (body as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) {
    return json({ ok: true, processados: 0 });
  }

  let processados = 0;
  let transitorio = false;
  const ignorados: string[] = [];

  for (const entry of entries) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const c = change as { field?: string; value?: LeadgenValue };
      if (c.field !== "leadgen" || !c.value) continue;
      const r = await handleLeadgen(cfg, c.value);
      if (r.status === "ok" || r.status === "duplicado") processados++;
      if (r.status === "ignorado") ignorados.push(r.detail ?? "");
      if (r.status === "transitorio") transitorio = true;
    }
  }

  // Falha transitória -> 502 para o Meta retentar (a dedup protege).
  if (transitorio) {
    return json({ ok: false, error: "falha transitória; retentar", processados }, 502);
  }
  return json({ ok: true, processados, ignorados });
});
