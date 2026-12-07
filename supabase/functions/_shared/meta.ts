// =====================================================================
// CRM-DA — Etapa 2: Meta por tenant (código compartilhado)
// ---------------------------------------------------------------------
// Módulo compartilhado pelas Edge Functions `meta-lead-webhook` e
// `meta-capi-event`. Não contém nenhum segredo: todos são lidos em
// tempo de execução com Deno.env.get() (segredos da Edge Function).
//
// Versão da Graph API: v27.0 — versão vigente no changelog do Meta
// em 07/12/2026 (lançada em 04/11/2026). Manter em UMA constante e
// subir de versão quando o changelog do Meta indicar.
// =====================================================================

/** Versão vigente da Graph API do Meta (changelog, 04/11/2026). */
export const GRAPH_API_VERSION = "v27.0";

/** Nome do CRM no campo `lead_event_source` dos eventos CAPI for CRM. */
export const LEAD_EVENT_SOURCE = "CRM-DA";

/** Fuso dos prazos da Central (mesmo usado pelo front: hoje local). */
export const CRM_TIMEZONE = "America/Sao_Paulo";

// ---------------------------------------------------------------------
// Mapeamento Page ID (Facebook) -> tenant
// ---------------------------------------------------------------------
// A Page ID é a chave do tenant na direção (a) — Lead Ads entrando.
// Página da Chama Cine: 1394549590416825 (confirmada no Business
// Manager em 07/12/2026; bio do @chamacine e site chamacine.com.br).
// Página pareada com @stenniar: 1433499159850642 (confirmada em
// 07/12/2026; IG @stenniar user_id 17841410187431655).
// Evolução futura: coluna tenants.meta_page_id (ver sql/02) em vez
// deste mapa no código.
// ---------------------------------------------------------------------
export interface TenantRoute {
  slug: string;
  /** Sufixo dos segredos deste tenant, ex.: CHAMACINE. */
  secretSuffix: string;
}

export const PAGE_TO_TENANT: Record<string, TenantRoute> = {
  "1394549590416825": { slug: "chamacine", secretSuffix: "CHAMACINE" },
  "1433499159850642": { slug: "danny-araujo", secretSuffix: "DANNY_ARAUJO" },
};

/** Rota por slug (usado pela direção (b), que resolve pelo tenant_id). */
export const SLUG_TO_ROUTE: Record<string, TenantRoute> = {
  "chamacine": { slug: "chamacine", secretSuffix: "CHAMACINE" },
  "danny-araujo": { slug: "danny-araujo", secretSuffix: "DANNY_ARAUJO" },
};

// ---------------------------------------------------------------------
// Mapeamento etapa da Central -> evento do Meta (CAPI for CRM)
// ---------------------------------------------------------------------
// Nomes de evento são texto livre no CAPI for CRM; usar nomes estáveis.
// Etapas de entrega NÃO enviam nada (não são eventos de qualificação).
// ---------------------------------------------------------------------
export const STAGE_EVENT: Record<string, string> = {
  novo: "Lead",
  contato: "Contacted",
  agendado: "DiagnosticoAgendado",
  diagnostico: "DiagnosticoFeito",
  proposta: "PropostaEnviada",
  negociacao: "Negociacao",
  ganho: "Purchase",
  perdido: "Perdido",
};

/** Etapas de entrega: pós-venda, sem evento para o Meta. */
export const DELIVERY_STAGES = new Set([
  "onboarding",
  "raiox",
  "implantacao",
  "acompanhamento",
  "concluido",
]);

// ---------------------------------------------------------------------
// Segredos (lidos do ambiente; nunca no código)
// ---------------------------------------------------------------------
export interface TenantSecrets {
  pageToken: string | undefined;
  datasetId: string | undefined;
  capiToken: string | undefined;
}

export function tenantSecrets(route: TenantRoute): TenantSecrets {
  const s = route.secretSuffix;
  return {
    pageToken: Deno.env.get(`META_PAGE_TOKEN_${s}`),
    datasetId: Deno.env.get(`META_CRM_DATASET_ID_${s}`),
    capiToken: Deno.env.get(`META_CAPI_TOKEN_${s}`),
  };
}

export function supabaseConfig(): { url: string; serviceKey: string } {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceKey) {
    throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes");
  }
  return { url, serviceKey };
}

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------

/** SHA-256 em hexadecimal (Web Crypto). Usado para e-mail/telefone. */
export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Data de hoje (AAAA-MM-DD) no fuso da Central. */
export function todayISODate(timeZone = CRM_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return parts; // en-CA devolve AAAA-MM-DD
}

/** Compara duas strings em tempo (quase) constante. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** HMAC-SHA256 em hexadecimal (verificação X-Hub-Signature-256). */
export async function hmacSha256Hex(
  secret: string,
  data: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(data),
  );
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ---------------------------------------------------------------------
// Telefone: normalizar para 55 + DDD + número (padrão da Central)
// ---------------------------------------------------------------------
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    return digits; // já está em 55 + DDD + número
  }
  if (digits.length === 10 || digits.length === 11) {
    return "55" + digits; // DDD + número, sem código do país
  }
  // 8 ou 9 dígitos (sem DDD) ou formato inesperado: devolve como está
  // para revisão humana; o número original fica em dados.meta_phone_original.
  return digits;
}

// ---------------------------------------------------------------------
// Campos do formulário instantâneo (field_data do Meta)
// ---------------------------------------------------------------------
// O nome exato dos campos depende do formulário real — a conferir
// contra o Gerenciador de Anúncios na implantação. Aceitamos variações
// comuns (com/sem acento, espaços e sublinhados ignorados).
// ---------------------------------------------------------------------
const FIELD_ALIASES: Record<string, string[]> = {
  nome: ["fullname", "nome", "nomecompleto", "name", "nomedocontato", "firstname", "primeironome"],
  telefone: ["phonenumber", "telefone", "whatsapp", "celular", "phone", "telefonecelular", "numerodetelefone", "numerodewhatsapp", "tel"],
  email: ["email", "e-mail", "enderecodeemail", "mail"],
  empresa: ["company", "empresa", "companyname", "nomedaempresa", "empresanegocio", "businessname"],
};

function normalizeFieldName(name: string): string {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // tira acentos
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export interface LeadFormFields {
  nome: string | null;
  telefone: string | null;
  email: string | null;
  empresa: string | null;
}

export function parseFieldData(
  fieldData: unknown,
): LeadFormFields {
  const out: LeadFormFields = { nome: null, telefone: null, email: null, empresa: null };
  if (!Array.isArray(fieldData)) return out;
  for (const item of fieldData) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { name?: unknown; values?: unknown };
    const rawName = typeof rec.name === "string" ? rec.name : "";
    const norm = normalizeFieldName(rawName);
    const values = Array.isArray(rec.values) ? rec.values : [];
    const value = values.length > 0 ? String(values[0] ?? "").trim() : "";
    if (!value) continue;
    for (const [key, aliases] of Object.entries(FIELD_ALIASES)) {
      if (aliases.includes(norm) && !out[key as keyof LeadFormFields]) {
        out[key as keyof LeadFormFields] = value;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------
// Supabase REST (PostgREST) com service_role — sem dependência externa
// ---------------------------------------------------------------------
export interface SupabaseRest {
  url: string;
  serviceKey: string;
}

export async function sbFetch(
  cfg: SupabaseRest,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const res = await fetch(`${cfg.url}/rest/v1${path}`, {
    ...init,
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  return res;
}

/** UUID do tenant pelo slug (tabela public.tenants). */
export async function getTenantIdBySlug(
  cfg: SupabaseRest,
  slug: string,
): Promise<string | null> {
  const res = await sbFetch(
    cfg,
    `/tenants?select=id&slug=eq.${encodeURIComponent(slug)}&limit=1`,
  );
  if (!res.ok) {
    console.error("getTenantIdBySlug: HTTP", res.status, await res.text());
    return null;
  }
  const rows = (await res.json()) as Array<{ id: string }>;
  return rows.length > 0 ? rows[0].id : null;
}

/** Slug do tenant pelo UUID (usado pela direção (b)). */
export async function getTenantSlugById(
  cfg: SupabaseRest,
  tenantId: string,
): Promise<string | null> {
  const res = await sbFetch(
    cfg,
    `/tenants?select=slug&id=eq.${encodeURIComponent(tenantId)}&limit=1`,
  );
  if (!res.ok) {
    console.error("getTenantSlugById: HTTP", res.status, await res.text());
    return null;
  }
  const rows = (await res.json()) as Array<{ slug: string }>;
  return rows.length > 0 ? rows[0].slug : null;
}

/** Lead já existente com este meta_lead_id (deduplicação). */
export async function findLeadByMetaId(
  cfg: SupabaseRest,
  metaLeadId: string,
): Promise<Record<string, unknown> | null> {
  const res = await sbFetch(
    cfg,
    `/leads?select=id,nome,dados&dados->>meta_lead_id=eq.${encodeURIComponent(metaLeadId)}&limit=1`,
  );
  if (!res.ok) {
    console.error("findLeadByMetaId: HTTP", res.status, await res.text());
    return null;
  }
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return rows.length > 0 ? rows[0] : null;
}

// ---------------------------------------------------------------------
// Conversions API for CRM — envio de um evento
// ---------------------------------------------------------------------
// POST https://graph.facebook.com/<versão>/<DATASET_ID>/events
// Campos (especificação de payload do Meta para Conversion Leads):
//   event_name (nome livre da etapa), event_time (Unix, segundos),
//   action_source "system_generated", event_source "crm",
//   lead_event_source (nome da ferramenta de origem),
//   user_data { lead_id (SEM hash — é a chave principal), email e
//   phone com hash SHA-256 quando houver },
//   custom_data { value + currency "BRL" no fechamento }.
// ---------------------------------------------------------------------
export interface CapiEventInput {
  datasetId: string;
  capiToken: string;
  eventName: string;
  eventTime: number; // Unix, segundos
  leadId: string;
  email?: string | null;
  phone?: string | null; // já normalizado (55 + DDD + número)
  value?: number | null;
  motivoPerda?: string | null;
}

export interface CapiResult {
  ok: boolean;
  status: number;
  body: string;
}

export async function sendCapiEvent(input: CapiEventInput): Promise<CapiResult> {
  const userData: Record<string, string> = { lead_id: input.leadId };
  if (input.email) {
    userData.email = await sha256Hex(input.email.trim().toLowerCase());
  }
  if (input.phone) {
    userData.phone = await sha256Hex(String(input.phone).replace(/\D/g, ""));
  }

  const customData: Record<string, unknown> = {};
  if (input.eventName === "Purchase" && input.value != null) {
    customData.value = input.value;
    customData.currency = "BRL";
  }
  if (input.eventName === "Perdido" && input.motivoPerda) {
    customData.motivo_perda = input.motivoPerda;
  }

  const payload: Record<string, unknown> = {
    data: [
      {
        event_name: input.eventName,
        event_time: input.eventTime,
        action_source: "system_generated",
        event_source: "crm",
        lead_event_source: LEAD_EVENT_SOURCE,
        user_data: userData,
        ...(Object.keys(customData).length > 0 ? { custom_data: customData } : {}),
      },
    ],
  };

  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(input.datasetId)}/events` +
    `?access_token=${encodeURIComponent(input.capiToken)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.text();
  return { ok: res.ok, status: res.status, body };
}
