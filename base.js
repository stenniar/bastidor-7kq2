/* Base privada: usado pela aba Base da Central (index.html) e pela página base.html. */
/* =====================================================================
   BASE PRIVADA (tabela base_contatos; só e-mails da tabela acesso_base enxergam)
   Os dados ficam só na memória desta aba: nada é salvo no navegador.
   ===================================================================== */
var BASE = null, BASE_ERRO = '', BASE_CARREG = false, BPAG = 0, BPOR = 60, BSEL = null;
var BF = { q: '', fonte: '', cidade: '', zona: '', bairro: '', sexo: '', faixa: '', pag: '', canal: '', status: '', app: '', email: '', aniv: '', saude: '', meses: '', camp: '', ord: '', nc: '1' };
var FAIXAS = [['ate24', 'Até 24', 0, 24], ['25a34', '25 a 34', 25, 34], ['35a44', '35 a 44', 35, 44], ['45a59', '45 a 59', 45, 59], ['60mais', '60 ou mais', 60, 200]];
var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
var PRESETS = [
  { id: 'aniv', t: '🎂 Aniversariantes do mês', f: function () { return { aniv: String(new Date().getMonth() + 1) }; } },
  { id: 'luz', t: '💡 Paga na conta de luz', f: function () { return { pag: 'Conta de luz' }; } },
  { id: 'oeste', t: '📍 Natal Zona Oeste', f: function () { return { cidade: 'Natal', zona: 'Oeste' }; } },
  { id: 'norte', t: '📍 Natal Zona Norte', f: function () { return { cidade: 'Natal', zona: 'Norte' }; } },
  { id: 'novos', t: '🆕 Entraram há até 2 meses', f: function () { return { meses: 'ate2' }; } },
  { id: 'app', t: '📱 Usam aplicativo', f: function () { return { app: 'sim' }; } },
  { id: 'email', t: '✉️ Têm e-mail', f: function () { return { email: 'sim' }; } },
  { id: 'nunca', t: '✨ Nunca usados em campanha', f: function () { return { camp: '__nunca' }; } }
];

function bScore(c) {
  return (c.whatsapp ? 40 : 0) + (c.email ? 15 : 0) + (c.idade ? 10 : 0) + (c.bairro || c.cidade ? 10 : 0) + (c.possui_app ? 10 : 0) + ((+c.meses_ativo || 0) >= 3 ? 15 : 0);
}
function bFaixa(c) { var i = +c.idade; if (!i) return ''; for (var k = 0; k < FAIXAS.length; k++) if (i >= FAIXAS[k][2] && i <= FAIXAS[k][3]) return FAIXAS[k][0]; return ''; }

function carregarBase() {
  if (BASE_CARREG) return;
  BASE_CARREG = true; BASE_ERRO = ''; var tudo = [], passo = 1000;
  var pagina = function (de) {
    return sb.from('base_contatos').select('*').order('id').range(de, de + passo - 1).then(function (r) {
      if (r.error) throw r.error;
      tudo = tudo.concat(r.data || []);
      var p = $('#b-prog'); if (p) p.textContent = tudo.length.toLocaleString('pt-BR') + ' contatos carregados...';
      if ((r.data || []).length === passo) return pagina(de + passo);
    });
  };
  pagina(0).then(function () {
    tudo.forEach(function (c) { c._s = bScore(c); c._f = bFaixa(c); c._busca = ((c.nome || '') + ' ' + (c.whatsapp || '') + ' ' + (c.outros_telefones || '') + ' ' + (c.email || '') + ' ' + (c.bairro || '')).toLowerCase(); });
    BASE = tudo;
  }).catch(function (e) { BASE_ERRO = e.message || String(e); BASE = []; })
    .then(function () { BASE_CARREG = false; if (VISTA === 'base') vBase(); });
}

function bFiltrar() {
  var q = BF.q.trim().toLowerCase(), qd = q.replace(/\D/g, '');
  return BASE.filter(function (c) {
    if (BF.nc === '1' && c.nao_contatar) return false;
    if (q && c._busca.indexOf(q) < 0 && !(qd.length >= 4 && c._busca.replace(/\D/g, '').indexOf(qd) >= 0)) return false;
    if (BF.fonte && (c.fontes || '').indexOf(BF.fonte) < 0) return false;
    if (BF.cidade && c.cidade !== BF.cidade) return false;
    if (BF.zona && c.zona !== BF.zona) return false;
    if (BF.bairro && c.bairro !== BF.bairro) return false;
    if (BF.sexo && c.sexo !== BF.sexo) return false;
    if (BF.faixa && c._f !== BF.faixa) return false;
    if (BF.pag && c.pagamento !== BF.pag) return false;
    if (BF.canal && c.canal_venda !== BF.canal) return false;
    if (BF.status && c.status !== BF.status) return false;
    if (BF.app === 'sim' && c.possui_app !== true) return false;
    if (BF.app === 'nao' && c.possui_app !== false) return false;
    if (BF.email === 'sim' && !c.email) return false;
    if (BF.email === 'nao' && c.email) return false;
    if (BF.aniv && (!c.nascimento || +c.nascimento.slice(5, 7) !== +BF.aniv)) return false;
    if (BF.saude === 'sem' && c.base_saude) return false;
    if (BF.saude === 'so' && !c.base_saude) return false;
    if (BF.meses === 'ate2' && !((+c.meses_ativo || 0) > 0 && +c.meses_ativo <= 2)) return false;
    if (BF.meses === '3mais' && !((+c.meses_ativo || 0) >= 3)) return false;
    if (BF.camp === '__nunca' && (c.campanhas || []).length) return false;
    if (BF.camp && BF.camp !== '__nunca' && (c.campanhas || []).indexOf(BF.camp) >= 0) return false;
    return true;
  });
}
function bOrdenar(l) {
  var o = BF.ord;
  return l.sort(function (a, b) {
    if (o === 'nome') return (a.nome || '').localeCompare(b.nome || '', 'pt-BR');
    if (o === 'idade') return (+a.idade || 999) - (+b.idade || 999);
    if (o === 'recentes') return (b.filiacao || '') < (a.filiacao || '') ? -1 : 1;
    return b._s - a._s;
  });
}
function bDistintos(campo, lista) {
  var m = {};
  (lista || BASE).forEach(function (c) {
    var v = c[campo]; if (!v) return;
    if (campo === 'fontes') String(v).split(' + ').forEach(function (x) { m[x] = (m[x] || 0) + 1; });
    else if (campo === 'campanhas') v.forEach(function (x) { m[x] = (m[x] || 0) + 1; });
    else m[v] = (m[v] || 0) + 1;
  });
  return Object.keys(m).sort(function (a, b) { return m[b] - m[a]; }).map(function (k) { return [k, m[k]]; });
}
function bSel(k, rot, opcoes, todos) {
  return '<div class="campo"><label>' + rot + '</label><select data-bf="' + k + '"><option value="">' + (todos || 'Todos') + '</option>' +
    opcoes.map(function (o) { var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(v) + '"' + (String(BF[k]) === String(v) ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select></div>';
}
function bComN(lista) { return lista.map(function (x) { return [x[0], x[0] + ' (' + x[1].toLocaleString('pt-BR') + ')']; }); }

function vBase() {
  if (MODO !== 'supabase' || !sb) { $('#vista').innerHTML = '<div class="card"><b>A Base não aparece no modo demonstração.</b><p class="vazio">Entre com o seu e-mail e senha para ver os seus contatos.</p></div>'; return; }
  /* Multi-tenant (Etapa 1): a Base C e D é exclusiva do tenant DA.
     TENANT_ATUAL ausente = modo legado (SQL ainda não rodado): libera. */
  if (typeof TENANT_ATUAL !== 'undefined' && TENANT_ATUAL && TENANT_ATUAL.slug && TENANT_ATUAL.slug !== 'danny-araujo') {
    $('#vista').innerHTML = '<div class="card"><b>A Base é exclusiva do tenant Danny Araújo.</b><p class="vazio">Você está no tenant ' + esc(TENANT_ATUAL.nome_exibicao || TENANT_ATUAL.slug) + '. A Base · Público C e D só aparece para a Danny Araújo.</p></div>';
    return;
  }
  if (!BASE) {
    $('#vista').innerHTML = '<div class="cab"><div><h1>Base · <em>Público C e D.</em></h1><p id="b-prog">Carregando os contatos com segurança...</p></div></div>';
    carregarBase(); return;
  }
  if (BASE_ERRO || !BASE.length) {
    $('#vista').innerHTML = '<div class="card" style="border-color:var(--amar)"><b>Nenhum contato visível para ' + esc(EMAIL_LOGADO) + '.</b>' +
      '<p class="vazio">' + (BASE_ERRO ? 'Erro: ' + esc(BASE_ERRO) + '. ' : '') + 'Confira se o SQL <code>base-privada.sql</code> foi rodado, se a base foi importada e se este e-mail está na tabela <code>acesso_base</code>.</p>' +
      '<button class="bt sm" data-brecarregar>Tentar de novo</button></div>';
    return;
  }
  var naCidade = BF.cidade ? BASE.filter(function (c) { return c.cidade === BF.cidade; }) : BASE;
  var bairros = bDistintos('bairro', naCidade).slice(0, 300).sort(function (a, b) { return a[0].localeCompare(b[0], 'pt-BR'); });
  var nSaude = BASE.filter(function (c) { return c.base_saude; }).length;
  $('#vista').innerHTML =
    '<div class="cab"><div><h1>Base · <em>Público C e D.</em></h1><p>' + BASE.length.toLocaleString('pt-BR') + ' contatos · visível só para você · nada fica salvo neste navegador.</p></div>' +
    '<div class="filtros"><input class="busca" data-bf="q" placeholder="Buscar nome, telefone, e-mail, bairro" value="' + esc(BF.q) + '" style="width:280px">' +
    '<button class="bt sm" data-blimpar>Limpar filtros</button><button class="bt sm" data-brecarregar title="Buscar de novo no banco">↻</button></div></div>' +
    '<div class="card"><div class="b-filtros">' +
      bSel('fonte', 'Origem', bComN(bDistintos('fontes')), 'Todas') +
      bSel('cidade', 'Cidade', bComN(bDistintos('cidade')), 'Todas') +
      bSel('zona', 'Zona (Natal)', bComN(bDistintos('zona')), 'Todas') +
      bSel('bairro', 'Bairro', bComN(bairros)) +
      bSel('faixa', 'Idade', FAIXAS.map(function (f) { return [f[0], f[1]]; }), 'Todas') +
      bSel('sexo', 'Sexo', [['F', 'Feminino'], ['M', 'Masculino']]) +
      bSel('aniv', 'Aniversário', MESES.map(function (m, i) { return [String(i + 1), m]; }), 'Qualquer mês') +
      bSel('pag', 'Pagamento', bComN(bDistintos('pagamento'))) +
      bSel('canal', 'Canal de entrada', bComN(bDistintos('canal_venda'))) +
      bSel('meses', 'Tempo de casa', [['ate2', 'Até 2 meses'], ['3mais', '3 meses ou mais']], 'Qualquer') +
      bSel('app', 'Usa aplicativo', [['sim', 'Sim'], ['nao', 'Não']]) +
      bSel('email', 'Tem e-mail', [['sim', 'Sim'], ['nao', 'Não']]) +
      bSel('status', 'Situação', bComN(bDistintos('status')), 'Todas') +
      bSel('camp', 'Campanhas', [['__nunca', 'Nunca usados']].concat(bDistintos('campanhas').map(function (x) { return [x[0], 'Fora de: ' + x[0]]; })), 'Todas') +
      bSel('saude', 'Dado sensível', [['sem', 'Sem dado sensível'], ['so', 'Só dado sensível']], 'Incluir') +
      bSel('nc', 'Pediram para sair', [['1', 'Esconder']], 'Mostrar') +
      bSel('ord', 'Ordenar por', [['nome', 'Nome'], ['idade', 'Idade'], ['recentes', 'Entrada mais recente']], 'Qualidade do contato') +
    '</div>' +
    '<div class="b-pre">' + PRESETS.map(function (p) { return '<button class="bt sm" data-bpre="' + p.id + '">' + p.t + '</button>'; }).join('') + '</div>' +
    (nSaude ? '<p class="nota-lgpd" style="margin:12px 0 0">⚠️ ' + nSaude.toLocaleString('pt-BR') + ' contatos estão marcados como dado sensível pela LGPD. Use só com o consentimento específico e nunca repasse para parceiros.</p>' : '') +
    '</div><div id="b-res" style="margin-top:14px"></div>';
  bResultados();
}

function bResultados() {
  var l = bOrdenar(bFiltrar()), tot = l.length;
  BSEL = l;
  var maxPag = Math.max(0, Math.ceil(tot / BPOR) - 1); if (BPAG > maxPag) BPAG = maxPag;
  var pag = l.slice(BPAG * BPOR, BPAG * BPOR + BPOR);
  var cWa = l.filter(function (c) { return c.whatsapp; }).length, cEm = l.filter(function (c) { return c.email; }).length;
  var ids = l.filter(function (c) { return +c.idade; }), media = ids.length ? Math.round(ids.reduce(function (s, c) { return s + (+c.idade); }, 0) / ids.length) : 0;
  var cont = function (fn) { var m = {}; l.forEach(function (c) { var k = fn(c); if (k) m[k] = (m[k] || 0) + 1; }); var ks = Object.keys(m).sort(function (a, b) { return m[b] - m[a]; }).slice(0, 7); var o = {}; ks.forEach(function (k) { o[k] = m[k]; }); return o; };
  var barras = function (obj) { var max = Math.max.apply(null, Object.values(obj).concat([1])); var ks = Object.keys(obj); return ks.length ? '<div class="barras">' + ks.map(function (k) { return '<div><span>' + esc(k) + '</span><i style="width:' + Math.round(obj[k] / max * 100) + '%"></i><b>' + obj[k].toLocaleString('pt-BR') + '</b></div>'; }).join('') + '</div>' : '<p class="vazio">Sem dados.</p>'; };
  var nomeFaixa = {}; FAIXAS.forEach(function (f) { nomeFaixa[f[0]] = f[1]; });
  $('#b-res').innerHTML =
    '<div class="grade g4">' +
      '<div class="card kpi"><small>No filtro</small><b>' + tot.toLocaleString('pt-BR') + '</b><span>de ' + BASE.length.toLocaleString('pt-BR') + ' contatos</span></div>' +
      '<div class="card kpi"><small>Com WhatsApp</small><b>' + cWa.toLocaleString('pt-BR') + '</b><span>' + (tot ? Math.round(cWa / tot * 100) : 0) + '% do filtro</span></div>' +
      '<div class="card kpi"><small>Com e-mail</small><b>' + cEm.toLocaleString('pt-BR') + '</b><span>' + (tot ? Math.round(cEm / tot * 100) : 0) + '% do filtro</span></div>' +
      '<div class="card kpi"><small>Idade média</small><b>' + (media || '—') + '</b><span>' + ids.length.toLocaleString('pt-BR') + ' com idade</span></div>' +
    '</div>' +
    '<div class="grade g3" style="margin-top:14px">' +
      '<div class="card"><div class="lista-tit">Onde estão</div>' + barras(cont(function (c) { return c.cidade === 'Natal' && c.zona ? 'Natal · ' + c.zona : c.cidade; })) + '</div>' +
      '<div class="card"><div class="lista-tit">Idade</div>' + barras(cont(function (c) { return nomeFaixa[c._f]; })) + '</div>' +
      '<div class="card"><div class="lista-tit">Como pagam</div>' + barras(cont(function (c) { return c.pagamento; })) + '</div>' +
    '</div>' +
    '<div class="card" style="margin-top:14px"><div class="cab" style="margin-bottom:8px"><div class="lista-tit" style="margin:0">Contatos</div><div class="filtros">' +
      '<button class="bt sm" data-bcopiar>Copiar WhatsApps</button><button class="bt sm" data-bexportar>Baixar planilha (CSV)</button><button class="bt pri sm" data-bcampanha>Marcar como usados numa campanha</button></div></div>' +
    '<div class="b-rol"><table class="b-tab"><thead><tr><th>Nome</th><th>WhatsApp</th><th>Idade</th><th>Bairro · Cidade</th><th>Pagamento</th><th>Origem</th><th title="Quanto mais completo o cadastro, maior">Qualidade</th><th></th></tr></thead><tbody>' +
      (pag.length ? pag.map(function (c) {
        return '<tr data-babrir="' + c.id + '" class="' + (c.nao_contatar ? 'nc' : '') + '"><td><b>' + esc(c.nome) + '</b>' + (c.nao_contatar ? ' <span class="pill verm">não contatar</span>' : '') + ((c.campanhas || []).length ? ' <span class="pill azul" title="' + esc(c.campanhas.join(', ')) + '">' + c.campanhas.length + ' camp.</span>' : '') + '</td>' +
          '<td>' + (c.whatsapp ? fmtTel(c.whatsapp) : '—') + '</td><td>' + (c.idade || '—') + '</td><td>' + esc([c.bairro, c.cidade].filter(Boolean).join(' · ') || '—') + '</td>' +
          '<td>' + esc(c.pagamento || '—') + '</td><td>' + esc(c.fontes || '') + (c.base_saude ? ' <span class="pill amar">sensível</span>' : '') + '</td>' +
          '<td><span class="pill ' + (c._s >= 70 ? 'verde' : c._s >= 50 ? 'azul' : '') + '">' + c._s + '</span></td>' +
          '<td>' + (c.whatsapp && !c.nao_contatar ? '<a class="bt wa sm" href="https://wa.me/' + c.whatsapp + '" target="_blank" rel="noopener" data-parar>WhatsApp</a>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="8" class="vazio">Nenhum contato com esses filtros.</td></tr>') +
    '</tbody></table></div>' +
    '<div class="b-pag"><button class="bt sm" data-bpag="-1"' + (BPAG ? '' : ' disabled') + '>← Anterior</button>Página ' + (BPAG + 1) + ' de ' + (maxPag + 1) + '<button class="bt sm" data-bpag="1"' + (BPAG < maxPag ? '' : ' disabled') + '>Próxima →</button></div></div>';
}

function bAbrir(id) {
  var c = BASE.find(function (x) { return String(x.id) === String(id); }); if (!c) return;
  var linha = function (k, v) { return v || v === 0 ? '<div><span>' + k + '</span><span>' + esc(v) + '</span></div>' : ''; };
  var sn = function (v) { return v === true ? 'Sim' : v === false ? 'Não' : ''; };
  var fd = function (d) { return d ? d.split('-').reverse().join('/') : ''; };
  $('#camada').innerHTML = '<div class="fundo" data-fechar></div><aside class="gaveta" role="dialog" aria-label="Contato">' +
    '<div class="g-topo"><button class="fechar" data-fechar aria-label="Fechar">×</button><h2>' + esc(c.nome) + '</h2>' +
    '<div class="sub">' + esc(c.fontes || '') + ' · qualidade ' + c._s + '/100</div>' +
    '<div class="acs">' + (c.whatsapp && !c.nao_contatar ? '<a class="bt wa sm" href="https://wa.me/' + c.whatsapp + '" target="_blank" rel="noopener">WhatsApp ' + fmtTel(c.whatsapp) + '</a>' : '') +
    '<button class="bt fantasma sm" data-bnc="' + c.id + '">' + (c.nao_contatar ? 'Liberar contato de novo' : 'Pediu para sair: não contatar') + '</button>' +
    '<button class="bt fantasma sm" data-bapagar="' + c.id + '">Apagar (pedido do titular)</button></div></div>' +
    '<div class="g-corpo"><div class="card"><div class="dados">' +
      linha('WhatsApp', c.whatsapp ? fmtTel(c.whatsapp) : '') + linha('Outros telefones', c.outros_telefones) + linha('E-mail', c.email) +
      linha('Sexo', c.sexo === 'F' ? 'Feminino' : c.sexo === 'M' ? 'Masculino' : '') + linha('Idade', c.idade) + linha('Nascimento', fd(c.nascimento)) +
      linha('Bairro', c.bairro) + linha('Zona', c.zona) + linha('Cidade', c.cidade) + linha('CEP', c.cep) +
      linha('Entrou em', fd(c.filiacao)) + linha('Meses de casa', c.meses_ativo) + linha('Situação', c.status) + linha('Voltou depois de sair', sn(c.refiliado)) +
      linha('Canal de entrada', c.canal_venda) + linha('Pagamento', c.pagamento) + linha('Usa aplicativo', sn(c.possui_app)) +
      linha('Campanhas', (c.campanhas || []).join(', ')) +
    '</div></div>' +
    '<div class="card"><div class="lista-tit">Anotação <span class="salvo" id="b-salvo"></span></div><div class="campo"><textarea id="b-nota" rows="3" placeholder="Ex.: respondeu interessado em internet; ligar sábado">' + esc(c.anotacao || '') + '</textarea>' +
    '<button class="bt sm" data-bnota="' + c.id + '" style="justify-self:start">Salvar anotação</button></div></div></div></aside>';
}
function bSalvar(c, campos) {
  return sb.from('base_contatos').update(campos).eq('id', c.id).then(function (r) { if (r.error) throw r.error; Object.assign(c, campos); });
}
function bCsv(l) {
  var cols = [['nome', 'Nome'], ['whatsapp', 'WhatsApp'], ['email', 'E-mail'], ['idade', 'Idade'], ['sexo', 'Sexo'], ['bairro', 'Bairro'], ['zona', 'Zona'], ['cidade', 'Cidade'], ['pagamento', 'Pagamento'], ['fontes', 'Origem']];
  var q = function (v) { v = v == null ? '' : String(v); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return '﻿' + cols.map(function (c) { return c[1]; }).join(';') + '\n' + l.map(function (c) { return cols.map(function (k) { return q(c[k[0]]); }).join(';'); }).join('\n');
}

document.addEventListener('click', function (ev) {
  if (VISTA !== 'base' || !BASE) return;
  var t = ev.target, c;
  if (t.closest('[data-parar]')) return;
  if ((c = t.closest('[data-bpre]'))) {
    var p = PRESETS.find(function (x) { return x.id === c.dataset.bpre; });
    Object.assign(BF, p.f()); BPAG = 0; vBase(); return;
  }
  if (t.closest('[data-blimpar]')) { BF = { q: '', fonte: '', cidade: '', zona: '', bairro: '', sexo: '', faixa: '', pag: '', canal: '', status: '', app: '', email: '', aniv: '', saude: '', meses: '', camp: '', ord: '', nc: '1' }; BPAG = 0; vBase(); return; }
  if (t.closest('[data-brecarregar]')) { BASE = null; vBase(); return; }
  if ((c = t.closest('[data-bpag]'))) { BPAG += +c.dataset.bpag; bResultados(); window.scrollTo(0, $('#b-res').offsetTop - 70); return; }
  if ((c = t.closest('[data-babrir]'))) { bAbrir(c.dataset.babrir); return; }
  if (t.closest('[data-bcopiar]')) {
    var nums = BSEL.filter(function (x) { return x.whatsapp && !x.nao_contatar; }).map(function (x) { return x.whatsapp; });
    navigator.clipboard && navigator.clipboard.writeText(nums.join('\n')); toast(nums.length.toLocaleString('pt-BR') + ' números copiados'); return;
  }
  if (t.closest('[data-bexportar]')) {
    var lst = BSEL.filter(function (x) { return !x.nao_contatar; });
    if (!confirm('Baixar ' + lst.length.toLocaleString('pt-BR') + ' contatos para este aparelho?\n\nO arquivo sai da proteção do sistema. Guarde em local seguro, não envie para terceiros e apague quando terminar.')) return;
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bCsv(lst)], { type: 'text/csv;charset=utf-8' }));
    a.download = 'base-filtrada-' + hoje() + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000); return;
  }
  if (t.closest('[data-bcampanha]')) {
    var alvo = BSEL.filter(function (x) { return !x.nao_contatar; });
    var nome = prompt('Nome da campanha (ex.: Internet Multcon dez/26).\nVai marcar ' + alvo.length.toLocaleString('pt-BR') + ' contatos do filtro atual.');
    if (!nome || !(nome = nome.trim())) return;
    var lotes = []; for (var i = 0; i < alvo.length; i += 500) lotes.push(alvo.slice(i, i + 500));
    toast('Marcando...');
    lotes.reduce(function (pr, lote) {
      return pr.then(function () { return sb.rpc('marcar_campanha', { ids: lote.map(function (x) { return x.id; }), nome: nome }).then(function (r) { if (r.error) throw r.error; lote.forEach(function (x) { if ((x.campanhas || []).indexOf(nome) < 0) x.campanhas = (x.campanhas || []).concat([nome]); }); }); });
    }, Promise.resolve()).then(function () { toast('Campanha registrada em ' + alvo.length.toLocaleString('pt-BR') + ' contatos'); vBase(); }).catch(erroSalvar);
    return;
  }
  var x;
  if ((c = t.closest('[data-bnc]')) && (x = BASE.find(function (y) { return String(y.id) === c.dataset.bnc; }))) {
    bSalvar(x, { nao_contatar: !x.nao_contatar }).then(function () { toast(x.nao_contatar ? 'Marcado: não contatar' : 'Contato liberado'); bAbrir(x.id); }).catch(erroSalvar); return;
  }
  if ((c = t.closest('[data-bnota]')) && (x = BASE.find(function (y) { return String(y.id) === c.dataset.bnota; }))) {
    bSalvar(x, { anotacao: $('#b-nota').value.trim() || null }).then(function () { var s = $('#b-salvo'); if (s) s.textContent = 'salvo ✓'; }).catch(erroSalvar); return;
  }
  if ((c = t.closest('[data-bapagar]')) && (x = BASE.find(function (y) { return String(y.id) === c.dataset.bapagar; }))) {
    if (!confirm('Apagar ' + x.nome + ' da base para sempre?\nUse quando a pessoa pedir a exclusão dos dados. Não dá para desfazer.')) return;
    sb.from('base_contatos').delete().eq('id', x.id).then(function (r) { if (r.error) throw r.error; BASE = BASE.filter(function (y) { return y !== x; }); $('#camada').innerHTML = ''; toast('Contato apagado'); vBase(); }).catch(erroSalvar);
  }
});
document.addEventListener('change', function (ev) {
  var k = ev.target.dataset && ev.target.dataset.bf; if (!k || k === 'q') return;
  BF[k] = ev.target.value; BPAG = 0;
  if (k === 'cidade') { BF.bairro = ''; if (BF.cidade !== 'Natal') BF.zona = ''; vBase(); } else bResultados();
});
var bTimer = null;
document.addEventListener('input', function (ev) {
  if (!ev.target.dataset || ev.target.dataset.bf !== 'q') return;
  BF.q = ev.target.value; BPAG = 0; clearTimeout(bTimer); bTimer = setTimeout(bResultados, 200);
});
