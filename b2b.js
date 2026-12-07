/* Leads B2B: CRM de prospecção de decisores (menu "Leads B2B" da Central, index.html).
   Tabelas b2b_contatos e b2b_empresas (SQL em automacao-leads/leads-b2b.sql).
   Acesso: os mesmos e-mails da tabela equipe. */
var B2B = null, B2B_EMP = null, B2B_ERRO = '', B2B_CARREG = false, B2B_ATUAL = null, B2B_TIMER = null, B2B_PEND = {};
var B2B_ABA = 'hoje';
var B2F = { q: '', grupo: '', etapa: '', setor: '', tipo: '', status: '' };
var B2B_META_DIA = 10; // convites por dia útil: cabe no limite semanal do LinkedIn
var B2B_GEO = { 'Natal/RN': '106065747' }; // código de localidade do LinkedIn, para buscar decisores por empresa

var B2B_ETAPAS = [
  { id: 'a_conectar', nome: 'A conectar', acao: 'Pedir conexão com a nota', rapido: 'Enviei o convite', vai: 'convite' },
  { id: 'convite', nome: 'Convite enviado', acao: 'Ver se aceitou o convite', dias: 7, rapido: 'Aceitou', vai: 'conectado' },
  { id: 'conectado', nome: 'Conectado', acao: 'Mandar a mensagem de abertura', dias: 0, rapido: 'Respondeu', vai: 'conversa' },
  { id: 'conversa', nome: 'Em conversa', acao: 'Pedir o WhatsApp ou mandar a agenda', dias: 3, rapido: 'Virou oportunidade', vai: 'oportunidade' },
  { id: 'oportunidade', nome: 'Virou oportunidade', acao: 'Seguir na Central de leads' },
  { id: 'sem_interesse', nome: 'Sem interesse', acao: '' }
];
var B2B_ETAPA = {}; B2B_ETAPAS.forEach(function (e) { B2B_ETAPA[e.id] = e; });

var B2B_ROTEIROS = {
  a_conectar: [
    { t: 'Nota do convite (até 300 caracteres)', x: 'Oi, {nome}! Sou a Danny, de Natal também. Ajudo empresas daqui a vender mais com a procura que já chega. Vi o trabalho da {empresa} e quis me conectar.' }
  ],
  convite: [
    { t: 'Se não aceitar em 7 dias', x: 'Não insista no mesmo canal. Curta ou comente um post da pessoa ou da {empresa} e marque "Sem interesse" se não aceitar em 14 dias.' }
  ],
  conectado: [
    { t: 'Abertura (logo depois que aceitar)', x: 'Obrigada por aceitar, {nome}! Uma curiosidade: hoje, quando alguém procura a {empresa}, quem responde e em quanto tempo? Pergunto porque é aí que costumo achar mais venda perdida.' },
    { t: 'Retomada (3 dias sem resposta)', x: '{nome}, deixo uma ideia rápida: na maioria das empresas que acompanho, 3 de cada 10 pessoas que pedem orçamento nunca recebem retorno. Se quiser, te conto como medir isso na {empresa} em 10 minutos.' }
  ],
  conversa: [
    { t: 'Convite para a conversa', x: '{nome}, se fizer sentido, te mostro em 45 min onde a {empresa} pode estar deixando venda na mesa. Sem custo. Escolha um horário aqui: {agenda}' },
    { t: 'Pedir o WhatsApp', x: 'Fica mais fácil combinar pelo WhatsApp? Se preferir, me passa o seu número que eu te chamo por lá.' }
  ]
};

/* ---------- utilidades ---------- */
function b2bSemAcento(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
function b2bDiasUteis(n) {
  var d = new Date(); d.setHours(12, 0, 0, 0);
  while (n > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) n--; }
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function b2bAberto(c) { return c.etapa !== 'oportunidade' && c.etapa !== 'sem_interesse'; }
function b2bAtrasado(c) { return b2bAberto(c) && c.proxima_data && c.proxima_data < hoje(); }
function b2bPill(c) {
  var cls = { a_conectar: '', convite: 'azul', conectado: 'azul', conversa: 'ouro', oportunidade: 'verde', sem_interesse: 'verm' }[c.etapa] || '';
  return '<span class="pill ' + cls + '">' + esc((B2B_ETAPA[c.etapa] || { nome: c.etapa }).nome) + '</span>';
}
function b2bBtLinkedin(url, rot) { return url ? '<a class="bt sm" href="' + esc(url) + '" target="_blank" rel="noopener" data-parar>' + (rot || 'LinkedIn') + '</a>' : ''; }
function b2bHist(c, texto) { return (c.historico || []).concat([{ em: new Date().toISOString(), texto: texto }]); }
function b2bNomeBase(nome) { return b2bSemAcento(String(nome || '').replace(/\(.*?\)/g, '').replace(/\b(grupo|ltda|s\.?a\.?|me)\b/gi, '')).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function b2bDecisoresDa(emp) {
  var alvo = b2bNomeBase(emp.nome); if (alvo.length < 3) return [];
  return B2B.filter(function (c) { var e = b2bNomeBase(c.empresa); return e && (e.indexOf(alvo) >= 0 || (e.length >= 4 && alvo.indexOf(e) >= 0)); });
}
function b2bLinkBuscaDecisores(emp) {
  var geo = B2B_GEO[emp.cidade];
  return 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent(String(emp.nome).replace(/\(.*?\)/g, '').trim()) + (geo ? '&geoUrn=' + encodeURIComponent('["' + geo + '"]') : '');
}

/* ---------- dados ---------- */
/* Multi-tenant (Etapa 1): sem efeito no modo legado/demo (sem tenant_id). */
function b2bEqTenant(q) { return (typeof TENANT_ATUAL !== 'undefined' && TENANT_ATUAL && TENANT_ATUAL.id) ? q.eq('tenant_id', TENANT_ATUAL.id) : q; }
function b2bComTenantId(o) { if (MODO === 'supabase' && typeof TENANT_ATUAL !== 'undefined' && TENANT_ATUAL && TENANT_ATUAL.id) o.tenant_id = TENANT_ATUAL.id; return o; }
function b2bDemo() {
  var d = function (n) { return b2bDiasUteis(n); };
  return {
    contatos: [
      { id: 'b1', nome: 'Carla Menezes (exemplo)', cargo: 'CEO', empresa: 'Menezes Engenharia', grupo: 'Dono/Diretoria', cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', etapa: 'a_conectar', proxima_data: d(0), historico: [] },
      { id: 'b2', nome: 'Rui Teixeira (exemplo)', cargo: 'Sócio-fundador', empresa: 'Teixeira Imóveis', grupo: 'Dono/Diretoria', cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', etapa: 'a_conectar', proxima_data: d(1), historico: [] },
      { id: 'b3', nome: 'Lia Fontes (exemplo)', cargo: 'Head de Marketing', empresa: 'Grupo Litoral', grupo: 'Marketing/Comercial', cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', etapa: 'convite', proxima_data: d(0), historico: [] },
      { id: 'b4', nome: 'Paulo Dantas (exemplo)', cargo: 'Diretor Comercial', empresa: 'Dantas Distribuidora', grupo: 'Marketing/Comercial', cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', etapa: 'conectado', proxima_data: d(0), historico: [] },
      { id: 'b5', nome: 'Marta Lins (exemplo)', cargo: 'CEO', empresa: 'Clínica Lins', grupo: 'Dono/Diretoria', cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', etapa: 'conversa', proxima_data: d(2), historico: [] }
    ],
    empresas: [
      { id: 'e1', nome: 'Grupo Litoral (exemplo)', setor: 'Comércio varejista', tipo: 'Privada', seguidores: 5200, cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', status: 'alvo' },
      { id: 'e2', nome: 'Menezes Engenharia (exemplo)', setor: 'Construção', tipo: 'Privada', seguidores: 1800, cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', status: 'nova' },
      { id: 'e3', nome: 'Hotel Atlântico (exemplo)', setor: 'Hotelaria', tipo: 'Privada', seguidores: 950, cidade: 'Natal/RN', linkedin: 'https://www.linkedin.com/', status: 'nova' }
    ]
  };
}
var b2bStore = {
  guardarDemo: function () { LS.set('b2b_demo', JSON.stringify({ contatos: B2B, empresas: B2B_EMP })); },
  carregar: function () {
    if (MODO === 'demo') { var s = LS.get('b2b_demo'), d = s ? JSON.parse(s) : b2bDemo(); B2B = d.contatos; B2B_EMP = d.empresas; return Promise.resolve(); }
    var todos = function (tab) {
      var tudo = [];
      var pag = function (de) {
        return b2bEqTenant(sb.from(tab).select('*')).order('id').range(de, de + 999).then(function (r) {
          if (r.error) throw r.error;
          tudo = tudo.concat(r.data || []);
          return (r.data || []).length === 1000 ? pag(de + 1000) : tudo;
        });
      };
      return pag(0);
    };
    return Promise.all([todos('b2b_contatos'), todos('b2b_empresas')]).then(function (r) { B2B = r[0]; B2B_EMP = r[1]; });
  },
  salvar: function (c, campos) {
    Object.assign(c, campos);
    if (MODO === 'demo') { this.guardarDemo(); return Promise.resolve(); }
    return b2bEqTenant(sb.from('b2b_contatos').update(campos).eq('id', c.id)).then(function (r) { if (r.error) throw r.error; });
  },
  salvarEmp: function (e, campos) {
    Object.assign(e, campos);
    if (MODO === 'demo') { this.guardarDemo(); return Promise.resolve(); }
    return b2bEqTenant(sb.from('b2b_empresas').update(campos).eq('id', e.id)).then(function (r) { if (r.error) throw r.error; });
  },
  criar: function (c) {
    if (MODO === 'demo') { c.id = 'n' + Date.now(); B2B.unshift(c); this.guardarDemo(); return Promise.resolve(c); }
    b2bComTenantId(c);
    return sb.from('b2b_contatos').insert(c).select().single().then(function (r) { if (r.error) throw r.error; B2B.unshift(r.data); return r.data; });
  }
};

/* ---------- ações ---------- */
function b2bMover(c, etapa, nota) {
  var e = B2B_ETAPA[etapa], antes = (B2B_ETAPA[c.etapa] || { nome: c.etapa }).nome;
  var prox = e.dias != null ? b2bDiasUteis(e.dias) : (etapa === 'a_conectar' ? (c.proxima_data || hoje()) : null);
  return b2bStore.salvar(c, { etapa: etapa, proxima_data: prox, historico: b2bHist(c, antes + ' → ' + e.nome + (nota ? ' (' + nota + ')' : '')) })
    .then(function () { toast(e.nome); }).catch(erroSalvar);
}
function b2bOportunidade(c) {
  var w = String(c.whatsapp || '').replace(/\D/g, '');
  if (!w) { w = String(prompt('WhatsApp de ' + c.nome + ' (DDD + número).\nCom ele, o contato vira uma oportunidade na Central de leads.') || '').replace(/\D/g, ''); }
  if (!w) return;
  if (w.length === 10 || w.length === 11) w = '55' + w;
  if (!/^55\d{10,11}$/.test(w)) { toast('WhatsApp inválido. Use DDD + número.'); return; }
  var lead = {
    nome: c.nome, whatsapp: w, empresa: c.empresa || null, email: c.email || null, origem: 'linkedin', etapa: 'contato',
    proxima_acao: 'Marcar a conversa de diagnóstico', proxima_data: hoje(), checklist: {},
    dados: { cargo: c.cargo, grupo: c.grupo, linkedin: c.linkedin },
    historico: [{ em: new Date().toISOString(), tipo: 'linkedin', texto: 'Veio da prospecção B2B (LinkedIn)' + (c.anotacao ? ': ' + c.anotacao : '') }]
  };
  store.criar(lead).then(function (novo) {
    return b2bStore.salvar(c, { whatsapp: w, etapa: 'oportunidade', proxima_data: null, lead_id: MODO === 'demo' ? null : novo.id, historico: b2bHist(c, 'Virou oportunidade na Central de leads') });
  }).then(function () { toast('Enviado para a Central de leads ✓'); $('#camada').innerHTML = ''; B2B_ATUAL = null; vB2B(); }).catch(erroSalvar);
}

/* ---------- telas ---------- */
function vB2B() {
  if (MODO === 'supabase' && !sb) { $('#vista').innerHTML = '<div class="card"><b>Sem conexão com o banco.</b></div>'; return; }
  if (!B2B) {
    $('#vista').innerHTML = '<div class="cab"><div><h1>Leads <em>B2B.</em></h1><p>Carregando a sua base de prospecção...</p></div></div>';
    if (!B2B_CARREG) {
      B2B_CARREG = true; B2B_ERRO = '';
      b2bStore.carregar().catch(function (e) { B2B_ERRO = e.message || String(e); B2B = []; B2B_EMP = []; })
        .then(function () { B2B_CARREG = false; if (VISTA === 'b2b') vB2B(); });
    }
    return;
  }
  if (B2B_ERRO) {
    $('#vista').innerHTML = '<div class="card" style="border-color:var(--amar)"><b>Não consegui abrir os Leads B2B.</b><p class="erro">' + esc(B2B_ERRO) + '</p>' +
      '<p class="vazio">Confira se o arquivo <code>leads-b2b.sql</code> foi rodado no Supabase e se o seu e-mail está na tabela <code>equipe</code>.</p><button class="bt sm" data-b2recarregar>Tentar de novo</button></div>';
    return;
  }
  var abas = [['hoje', 'Hoje'], ['pipeline', 'Pipeline'], ['contatos', 'Decisores (' + B2B.length + ')'], ['empresas', 'Empresas (' + B2B_EMP.length + ')']];
  $('#vista').innerHTML =
    '<div class="cab"><div><h1>Leads <em>B2B.</em></h1><p>Prospecção de decisores pelo LinkedIn. Quem responde e passa o WhatsApp vira oportunidade na Central de leads.</p></div>' +
    '<div class="filtros"><div class="seg">' + abas.map(function (a) { return '<button data-b2aba="' + a[0] + '" class="' + (B2B_ABA === a[0] ? 'on' : '') + '">' + a[1] + '</button>'; }).join('') + '</div>' +
    '<button class="bt pri sm" data-b2novo>+ Decisor</button><button class="bt sm" data-b2recarregar title="Buscar de novo no banco">↻</button></div></div>' +
    '<div id="b2-corpo"></div>';
  ({ hoje: b2bHoje, pipeline: b2bPipeline, contatos: b2bContatos, empresas: b2bEmpresas })[B2B_ABA]();
}

function b2bLinha(c, extra) {
  var e = B2B_ETAPA[c.etapa] || {};
  return '<div class="linha" data-b2abrir="' + c.id + '"><div><div class="nm">' + esc(c.nome) + '</div><div class="sub">' + esc([c.cargo, c.empresa].filter(Boolean).join(' · ')) + (e.acao ? ' · ' + esc(e.acao) : '') + (c.proxima_data ? ' · ' + fmtData(c.proxima_data) : '') + '</div></div>' +
    '<div class="acs">' + (extra || '') + b2bPill(c) + b2bBtLinkedin(c.linkedin) + (e.rapido ? '<button class="bt pri sm" data-b2rapido="' + c.id + '">' + esc(e.rapido) + '</button>' : '') + '</div></div>';
}

function b2bHoje() {
  var h = hoje();
  var conta = function (id) { return B2B.filter(function (c) { return c.etapa === id; }).length; };
  var enviados = B2B.filter(function (c) { return c.etapa !== 'a_conectar'; }).length;
  var aceitos = B2B.filter(function (c) { return ['conectado', 'conversa', 'oportunidade'].indexOf(c.etapa) >= 0; }).length;
  var porData = function (a, b) { return (a.proxima_data || '9') < (b.proxima_data || '9') ? -1 : 1; };
  var conectar = B2B.filter(function (c) { return c.etapa === 'a_conectar' && (!c.proxima_data || c.proxima_data <= h); }).sort(porData);
  var feitosHoje = B2B.filter(function (c) { return (c.historico || []).some(function (x) { return x.em && new Date(x.em).toDateString() === new Date().toDateString() && /→ Convite enviado/.test(x.texto); }); }).length;
  var retomar = B2B.filter(function (c) { return b2bAberto(c) && c.etapa !== 'a_conectar' && c.proxima_data && c.proxima_data <= h; }).sort(porData);
  var falta = Math.max(0, B2B_META_DIA - feitosHoje);
  $('#b2-corpo').innerHTML =
    '<div class="grade g4">' +
      '<div class="card kpi"><small>A conectar</small><b>' + conta('a_conectar') + '</b><span>decisores na fila</span></div>' +
      '<div class="card kpi"><small>Convites aguardando</small><b>' + conta('convite') + '</b><span>' + (enviados ? Math.round(aceitos / enviados * 100) : 0) + '% de aceite até agora</span></div>' +
      '<div class="card kpi"><small>Conectados e em conversa</small><b>' + (conta('conectado') + conta('conversa')) + '</b><span>' + conta('conversa') + ' já responderam</span></div>' +
      '<div class="card kpi"><small>Viraram oportunidade</small><b>' + conta('oportunidade') + '</b><span>seguem na Central de leads</span></div>' +
    '</div>' +
    '<div class="grade g2" style="margin-top:14px">' +
      '<div class="card"><div class="lista-tit">🤝 Conectar hoje <span class="pill ' + (falta ? 'amar' : 'verde') + '">' + feitosHoje + ' de ' + B2B_META_DIA + ' feitos</span></div>' +
        (conectar.length ? conectar.slice(0, falta || 0).map(function (c) { return b2bLinha(c, c.proxima_data && c.proxima_data < h ? '<span class="pill verm">atrasado</span>' : ''); }).join('') +
          (!falta ? '<p class="vazio">Meta do dia batida. 👏 Amanhã tem mais ' + B2B_META_DIA + '.</p>' : '') +
          (conectar.length > falta && falta ? '<p class="vazio">+ ' + (conectar.length - falta) + ' na fila para os próximos dias.</p>' : '')
          : '<p class="vazio">Ninguém na fila para hoje.</p>') +
      '</div>' +
      '<div class="card"><div class="lista-tit">📌 Retomar hoje</div>' +
        (retomar.length ? retomar.map(function (c) { return b2bLinha(c, b2bAtrasado(c) ? '<span class="pill verm">atrasado</span>' : ''); }).join('') : '<p class="vazio">Nenhuma retomada para hoje.</p>') +
      '</div>' +
    '</div>' +
    '<p class="nota-lgpd" style="margin-top:14px">Ritmo seguro: até ' + B2B_META_DIA + ' convites por dia útil, sempre com nota pessoal. O LinkedIn limita convites por semana e pode restringir a conta se passar disso.</p>';
}

function b2bFiltrados() {
  var q = b2bSemAcento(B2F.q.trim());
  return B2B.filter(function (c) {
    if (q && b2bSemAcento([c.nome, c.cargo, c.empresa, c.anotacao].join(' ')).indexOf(q) < 0) return false;
    if (B2F.grupo && c.grupo !== B2F.grupo) return false;
    if (B2F.etapa && c.etapa !== B2F.etapa) return false;
    return true;
  });
}
function b2bFiltrosHtml(comEtapa) {
  var grupos = {}; B2B.forEach(function (c) { if (c.grupo) grupos[c.grupo] = 1; });
  return '<div class="filtros" style="margin-bottom:12px"><input class="busca" data-b2f="q" placeholder="Buscar nome, cargo ou empresa" value="' + esc(B2F.q) + '" style="width:260px">' +
    '<select class="busca" data-b2f="grupo" style="width:190px"><option value="">Todos os perfis</option>' + Object.keys(grupos).sort().map(function (g) { return '<option' + (B2F.grupo === g ? ' selected' : '') + '>' + esc(g) + '</option>'; }).join('') + '</select>' +
    (comEtapa ? '<select class="busca" data-b2f="etapa" style="width:190px"><option value="">Todas as etapas</option>' + B2B_ETAPAS.map(function (e) { return '<option value="' + e.id + '"' + (B2F.etapa === e.id ? ' selected' : '') + '>' + esc(e.nome) + '</option>'; }).join('') + '</select>' : '') +
    '</div>';
}

function b2bPipeline() {
  var lista = b2bFiltrados();
  $('#b2-corpo').innerHTML = b2bFiltrosHtml(false) +
    '<div class="kanban">' + B2B_ETAPAS.map(function (e) {
      var ls = lista.filter(function (c) { return c.etapa === e.id; });
      return '<div class="col" data-b2col="' + e.id + '"><div class="col-cab"><div><b>' + esc(e.nome) + '</b></div><span>' + ls.length + '</span></div>' +
        (e.acao ? '<div class="col-prazo">→ ' + esc(e.acao) + '</div>' : '') +
        ls.slice(0, 60).map(function (c) {
          return '<div class="cartao" draggable="true" data-b2abrir="' + c.id + '" data-b2id="' + c.id + '"><div class="nm">' + esc(c.nome) + '</div><div class="emp">' + esc([c.cargo, c.empresa].filter(Boolean).join(' · ') || '—') + '</div>' +
            '<div class="rod">' + (c.proxima_data ? '<span class="pill ' + (b2bAtrasado(c) ? 'verm' : '') + '">' + fmtData(c.proxima_data) + '</span>' : '') + (c.grupo ? '<span class="pill">' + esc(c.grupo) + '</span>' : '') + '</div></div>';
        }).join('') + (ls.length > 60 ? '<p class="vazio">+ ' + (ls.length - 60) + ' (use a aba Decisores)</p>' : '') + '</div>';
    }).join('') + '</div>';
  var arrastando = null;
  document.querySelectorAll('[data-b2id]').forEach(function (el) {
    el.addEventListener('dragstart', function () { arrastando = el.dataset.b2id; el.classList.add('arrastando'); });
    el.addEventListener('dragend', function () { el.classList.remove('arrastando'); });
  });
  document.querySelectorAll('[data-b2col]').forEach(function (col) {
    col.addEventListener('dragover', function (ev) { ev.preventDefault(); col.classList.add('alvo'); });
    col.addEventListener('dragleave', function () { col.classList.remove('alvo'); });
    col.addEventListener('drop', function (ev) {
      ev.preventDefault(); col.classList.remove('alvo');
      var c = B2B.find(function (x) { return String(x.id) === String(arrastando); });
      if (!c || c.etapa === col.dataset.b2col) return;
      if (col.dataset.b2col === 'oportunidade') { b2bOportunidade(c); return; }
      b2bMover(c, col.dataset.b2col).then(b2bPipeline);
    });
  });
}

function b2bContatos() {
  var l = b2bFiltrados().sort(function (a, b) { return (a.proxima_data || '9') < (b.proxima_data || '9') ? -1 : (a.proxima_data || '9') > (b.proxima_data || '9') ? 1 : String(a.nome).localeCompare(String(b.nome), 'pt-BR'); });
  $('#b2-corpo').innerHTML = b2bFiltrosHtml(true) +
    '<div class="card"><div class="b-rol"><table class="b-tab"><thead><tr><th>Nome</th><th>Cargo</th><th>Empresa</th><th>Perfil</th><th>Etapa</th><th>Próxima ação</th><th></th></tr></thead><tbody>' +
    (l.length ? l.map(function (c) {
      return '<tr data-b2abrir="' + c.id + '" style="cursor:pointer"><td><b>' + esc(c.nome) + '</b></td><td>' + esc(c.cargo || '—') + '</td><td>' + esc(c.empresa || '—') + '</td><td>' + esc(c.grupo || '') + '</td>' +
        '<td>' + b2bPill(c) + '</td><td>' + (c.proxima_data ? '<span class="pill ' + (b2bAtrasado(c) ? 'verm' : '') + '">' + fmtData(c.proxima_data) + '</span>' : '—') + '</td><td>' + b2bBtLinkedin(c.linkedin) + '</td></tr>';
    }).join('') : '<tr><td colspan="7" class="vazio">Nenhum decisor com esses filtros.</td></tr>') +
    '</tbody></table></div><p class="vazio">' + l.length + ' de ' + B2B.length + ' decisores.</p></div>';
}

function b2bEmpresas() {
  var q = b2bSemAcento(B2F.q.trim());
  var setores = {}, tipos = {}; B2B_EMP.forEach(function (e) { if (e.setor) setores[e.setor] = 1; if (e.tipo) tipos[e.tipo] = 1; });
  var l = B2B_EMP.filter(function (e) {
    if (q && b2bSemAcento([e.nome, e.setor, e.anotacao].join(' ')).indexOf(q) < 0) return false;
    if (B2F.setor && e.setor !== B2F.setor) return false;
    if (B2F.tipo && e.tipo !== B2F.tipo) return false;
    if (B2F.status && (e.status || 'nova') !== B2F.status) return false;
    return true;
  }).sort(function (a, b) { return (+b.seguidores || 0) - (+a.seguidores || 0); });
  var sel = function (k, rot, obj) { return '<select class="busca" data-b2f="' + k + '" style="width:200px"><option value="">' + rot + '</option>' + Object.keys(obj).sort().map(function (v) { return '<option' + (B2F[k] === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>'; };
  $('#b2-corpo').innerHTML =
    '<div class="filtros" style="margin-bottom:12px"><input class="busca" data-b2f="q" placeholder="Buscar empresa ou setor" value="' + esc(B2F.q) + '" style="width:240px">' +
      sel('setor', 'Todos os setores', setores) + sel('tipo', 'Todos os tipos', tipos) +
      '<select class="busca" data-b2f="status" style="width:170px"><option value="">Todas</option>' + [['nova', 'Novas'], ['alvo', 'Alvos'], ['descartada', 'Descartadas']].map(function (s) { return '<option value="' + s[0] + '"' + (B2F.status === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></div>' +
    '<div class="card"><div class="b-rol"><table class="b-tab"><thead><tr><th>Empresa</th><th>Setor</th><th>Tipo</th><th>Seguidores</th><th>Decisores na lista</th><th>Status</th><th></th></tr></thead><tbody>' +
    (l.length ? l.map(function (e) {
      var ds = b2bDecisoresDa(e);
      return '<tr><td><b>' + esc(e.nome) + '</b>' + (e.cidade ? '<div class="sub" style="color:var(--suave);font-size:12px">' + esc(e.cidade) + '</div>' : '') + '</td><td>' + esc(e.setor || '—') + '</td><td>' + esc(e.tipo || '—') + '</td>' +
        '<td>' + (e.seguidores ? (+e.seguidores).toLocaleString('pt-BR') : '—') + '</td>' +
        '<td>' + (ds.length ? ds.map(function (c) { return '<button class="bt sm" data-b2abrir="' + c.id + '">' + esc(String(c.nome).split(' ')[0]) + '</button>'; }).join(' ') : '<span class="pill amar">nenhum</span>') + '</td>' +
        '<td><select class="busca" data-b2status="' + e.id + '" style="width:120px">' + [['nova', 'Nova'], ['alvo', 'Alvo'], ['descartada', 'Descartada']].map(function (s) { return '<option value="' + s[0] + '"' + ((e.status || 'nova') === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></td>' +
        '<td style="white-space:nowrap">' + b2bBtLinkedin(e.linkedin, 'Página') + ' <a class="bt sm" href="' + esc(b2bLinkBuscaDecisores(e)) + '" target="_blank" rel="noopener" title="Abre a busca de pessoas desta empresa no LinkedIn">Achar decisores</a></td></tr>';
    }).join('') : '<tr><td colspan="7" class="vazio">Nenhuma empresa com esses filtros.</td></tr>') +
    '</tbody></table></div><p class="vazio">' + l.length + ' de ' + B2B_EMP.length + ' empresas. "Achar decisores" abre a busca no seu LinkedIn; quem você achar, cadastre em "+ Decisor".</p></div>';
}

/* ---------- gaveta do decisor ---------- */
function b2bAbrir(id) {
  var c = B2B.find(function (x) { return String(x.id) === String(id); }); if (!c) return;
  B2B_ATUAL = c;
  var e = B2B_ETAPA[c.etapa] || B2B_ETAPAS[0];
  var rots = B2B_ROTEIROS[c.etapa] || [];
  var campo = function (k, rot, tipo) { return '<div class="campo"><label>' + rot + '</label><input data-b2campo="' + k + '" type="' + (tipo || 'text') + '" value="' + esc(c[k] == null ? '' : c[k]) + '"></div>'; };
  $('#camada').innerHTML = '<div class="fundo" data-fechar></div><aside class="gaveta" role="dialog" aria-label="Decisor">' +
    '<div class="g-topo"><button class="fechar" data-fechar aria-label="Fechar">×</button>' +
      '<h2>' + esc(c.nome) + '</h2><div class="sub">' + esc([c.cargo, c.empresa, c.cidade].filter(Boolean).join(' · ')) + '</div>' +
      '<div class="acs">' + (c.linkedin ? '<a class="bt sm" href="' + esc(c.linkedin) + '" target="_blank" rel="noopener">Abrir LinkedIn</a>' : '') +
        (c.whatsapp ? '<a class="bt wa sm" href="https://wa.me/' + esc(c.whatsapp) + '" target="_blank" rel="noopener">WhatsApp ' + fmtTel(c.whatsapp) + '</a>' : '') +
        (e.vai && e.vai !== 'oportunidade' ? '<button class="bt pri sm" data-b2ir="' + e.vai + '">' + esc(e.rapido) + ' →</button>' : '') +
        (c.etapa !== 'oportunidade' ? '<button class="bt pri sm" data-b2oport>Virar oportunidade na Central</button>' : '') +
        (b2bAberto(c) ? '<button class="bt fantasma sm" data-b2ir="sem_interesse">Sem interesse</button>' : '') +
      '</div></div>' +
    '<div class="g-corpo">' +
      '<div class="card"><div class="lista-tit">' + esc(e.nome) + (c.proxima_data ? ' <span class="pill ' + (b2bAtrasado(c) ? 'verm' : '') + '">' + fmtData(c.proxima_data) + '</span>' : '') + '</div>' +
        (e.acao ? '<p style="margin:0 0 8px">Próximo passo: <b>' + esc(e.acao) + '</b></p>' : '') +
        '<div class="campo"><label>Etapa</label><select data-b2etapa>' + B2B_ETAPAS.map(function (x) { return '<option value="' + x.id + '"' + (x.id === c.etapa ? ' selected' : '') + '>' + esc(x.nome) + '</option>'; }).join('') + '</select></div></div>' +
      (rots.length ? '<div class="card"><div class="lista-tit">Roteiros para ' + esc(String(c.nome).split(' ')[0]) + '</div>' + rots.map(function (s) {
        var t = preencher(s.x, c);
        return '<div class="script"><b>' + esc(s.t) + '</b><pre>' + esc(t) + '</pre><div class="acs"><button class="bt sm" data-copiar="' + esc(t) + '">Copiar</button>' +
          (c.linkedin ? '<a class="bt sm" href="' + esc(c.linkedin) + '" target="_blank" rel="noopener" data-b2reg="' + esc(s.t) + '">Copiar e abrir o LinkedIn</a>' : '') + '</div></div>';
      }).join('') + '</div>' : '') +
      '<div class="card"><div class="lista-tit">Dados <span class="salvo" id="b2-salvo"></span></div><div class="campos">' +
        campo('nome', 'Nome') + campo('cargo', 'Cargo') + campo('empresa', 'Empresa') + campo('grupo', 'Perfil') +
        campo('whatsapp', 'WhatsApp (55+DDD+número)') + campo('email', 'E-mail', 'email') + campo('linkedin', 'Link do LinkedIn') + campo('proxima_data', 'Próxima ação em', 'date') +
      '</div>' + (c.obs ? '<p class="vazio">Obs.: ' + esc(c.obs) + '</p>' : '') + '</div>' +
      '<div class="card"><div class="lista-tit">Anotações</div><div class="campo"><textarea data-b2campo="anotacao" rows="3" placeholder="O que você descobriu sobre a empresa, o que a pessoa respondeu...">' + esc(c.anotacao || '') + '</textarea></div></div>' +
      '<div class="card"><div class="lista-tit">Histórico</div><div class="hist">' + (c.historico || []).slice().reverse().map(function (h) { return '<div>' + esc(h.texto) + '<small>' + new Date(h.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '</small></div>'; }).join('') + '</div></div>' +
    '</div></aside>';
}

function b2bModalNovo() {
  $('#camada').innerHTML = '<div class="modal"><form class="card" id="b2-form"><h2>Novo decisor</h2>' +
    '<div class="campo"><label>Nome *</label><input name="nome" required></div>' +
    '<div class="campo"><label>Cargo</label><input name="cargo" placeholder="CEO, sócio, diretor comercial..."></div>' +
    '<div class="campo"><label>Empresa</label><input name="empresa"></div>' +
    '<div class="campo"><label>Link do LinkedIn</label><input name="linkedin" placeholder="https://www.linkedin.com/in/..."></div>' +
    '<div class="campo"><label>Perfil</label><select name="grupo"><option>Dono/Diretoria</option><option>Marketing/Comercial</option></select></div>' +
    '<div class="campo"><label>Cidade</label><input name="cidade" value="Natal/RN"></div>' +
    '<p class="erro" id="b2-erro"></p><div style="display:flex;gap:8px"><button class="bt nav" type="submit">Salvar</button><button class="bt" type="button" data-fechar>Cancelar</button></div></form></div>';
  $('#b2-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var f = new FormData(ev.target), lk = String(f.get('linkedin')).trim().split('?')[0];
    if (lk && B2B.some(function (x) { return x.linkedin === lk; })) { $('#b2-erro').textContent = 'Este perfil já está na lista.'; return; }
    var c = { nome: String(f.get('nome')).trim(), cargo: String(f.get('cargo')).trim() || null, empresa: String(f.get('empresa')).trim() || null, linkedin: lk || null,
      grupo: f.get('grupo'), cidade: String(f.get('cidade')).trim() || null, etapa: 'a_conectar', proxima_data: hoje(), lote: 'manual',
      historico: [{ em: new Date().toISOString(), texto: 'Cadastrado na Central' }] };
    b2bStore.criar(c).then(function (novo) { $('#camada').innerHTML = ''; B2B_ABA = 'contatos'; vB2B(); b2bAbrir(novo.id); })
      .catch(function (e) { $('#b2-erro').textContent = 'Erro ao salvar: ' + (e.message || e); });
  });
}

/* ---------- eventos ---------- */
document.addEventListener('click', function (ev) {
  if (VISTA !== 'b2b') return;
  var t = ev.target, el, c;
  if (t.closest('[data-parar]')) return;
  if ((el = t.closest('[data-b2aba]'))) { B2B_ABA = el.dataset.b2aba; vB2B(); return; }
  if (t.closest('[data-b2recarregar]')) { B2B = null; vB2B(); return; }
  if (t.closest('[data-b2novo]')) { b2bModalNovo(); return; }
  if ((el = t.closest('[data-b2rapido]'))) {
    c = B2B.find(function (x) { return String(x.id) === el.dataset.b2rapido; }); if (!c) return;
    var e = B2B_ETAPA[c.etapa];
    if (e.vai === 'oportunidade') { b2bOportunidade(c); return; }
    b2bMover(c, e.vai).then(vB2B); return;
  }
  if ((el = t.closest('[data-b2abrir]'))) { b2bAbrir(el.dataset.b2abrir); return; }
  c = B2B_ATUAL; if (!c) return;
  if (t.closest('[data-b2oport]')) { b2bOportunidade(c); return; }
  if ((el = t.closest('[data-b2ir]'))) { b2bMover(c, el.dataset.b2ir).then(function () { b2bAbrir(c.id); }); return; }
  if ((el = t.closest('[data-b2reg]'))) {
    var txt = el.closest('.script').querySelector('pre').textContent;
    navigator.clipboard && navigator.clipboard.writeText(txt);
    var campos = { historico: b2bHist(c, 'Usou o roteiro: ' + el.dataset.b2reg) };
    if (c.etapa === 'conectado' || c.etapa === 'conversa') campos.proxima_data = b2bDiasUteis(3); // retomar em 3 dias úteis
    b2bStore.salvar(c, campos).then(function () { toast('Texto copiado. Cole no LinkedIn.'); }).catch(erroSalvar);
  }
});
document.addEventListener('change', function (ev) {
  if (VISTA !== 'b2b') return;
  var t = ev.target, k = t.dataset && t.dataset.b2f;
  if (k && k !== 'q') { B2F[k] = t.value; ({ pipeline: b2bPipeline, contatos: b2bContatos, empresas: b2bEmpresas, hoje: b2bHoje })[B2B_ABA](); return; }
  if (t.dataset && t.dataset.b2status) {
    var e = B2B_EMP.find(function (x) { return String(x.id) === t.dataset.b2status; });
    if (e) b2bStore.salvarEmp(e, { status: t.value }).then(function () { toast('Empresa: ' + t.options[t.selectedIndex].text); }).catch(erroSalvar);
    return;
  }
  if (t.dataset && t.dataset.b2etapa != null && B2B_ATUAL) {
    var c = B2B_ATUAL;
    if (t.value === 'oportunidade') { t.value = c.etapa; b2bOportunidade(c); return; }
    b2bMover(c, t.value).then(function () { b2bAbrir(c.id); });
  }
});
var b2bBuscaTimer = null;
document.addEventListener('input', function (ev) {
  if (VISTA !== 'b2b') return;
  var t = ev.target;
  if (t.dataset && t.dataset.b2f === 'q') {
    B2F.q = t.value; clearTimeout(b2bBuscaTimer);
    b2bBuscaTimer = setTimeout(function () {
      var pos = t.selectionStart;
      ({ pipeline: b2bPipeline, contatos: b2bContatos, empresas: b2bEmpresas, hoje: b2bHoje })[B2B_ABA]();
      var b = document.querySelector('[data-b2f="q"]'); if (b) { b.focus(); b.setSelectionRange(pos, pos); }
    }, 250);
    return;
  }
  if (t.dataset && t.dataset.b2campo && B2B_ATUAL) {
    var c = B2B_ATUAL, k = t.dataset.b2campo, v = t.value.trim();
    if (k === 'whatsapp') { v = v.replace(/\D/g, ''); if (v.length === 10 || v.length === 11) v = '55' + v; }
    B2B_PEND[k] = v || null; // junta os campos editados em sequência num só salvamento
    clearTimeout(B2B_TIMER);
    B2B_TIMER = setTimeout(function () {
      var campos = B2B_PEND; B2B_PEND = {};
      b2bStore.salvar(c, campos).then(function () { var s = $('#b2-salvo'); if (s) { s.textContent = 'salvo ✓'; setTimeout(function () { if (s) s.textContent = ''; }, 1500); } }).catch(erroSalvar);
    }, 500);
  }
});
