import { criarStore, mensagemErroLogin } from './store.js';
import { calcular, dividir, ordenarParticipantes, ordemDivisao, partesDoItem, valorDoItem, formatarBRL as brl, parseValor } from './calculo.js';
import { lerNota, nomeLoja, lerChave } from './nfce.js';
import { mesAtual, somarMes, contasDoMes, contasAtrasadas, contarAlertas, nomeMes, mesCurto, vencimentoNoMes } from './mensal.js';

const CATEGORIAS = ['Móveis', 'Eletrodomésticos', 'Cozinha', 'Limpeza', 'Decoração', 'Mercado', 'Contas', 'Outros'];

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Preferências do aparelho: grava no localStorage e também num cookie,
// para não se perder se um dos dois for limpo ou bloqueado pelo navegador.
const lerCookie = k => {
  const m = document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
};
const ls = {
  get(k) {
    let v = null;
    try { v = localStorage.getItem(k); } catch { /* bloqueado */ }
    if (v == null) v = lerCookie(k);
    return v;
  },
  set(k, v) {
    try { localStorage.setItem(k, v); } catch { /* bloqueado */ }
    document.cookie = `${k}=${encodeURIComponent(v)}; max-age=315360000; path=/; SameSite=Lax`;
  }
};
// Pede ao navegador para não apagar os dados do app automaticamente
navigator.storage?.persist?.().catch(() => {});

let store;
let dados = { pessoas: null, itens: [], pagamentos: [], contas: [], lista: [] };
let carregado = false;
let aba = 'resumo';
let filtro = 'todos';
let mesMensal = mesAtual();
let simplificar = ls.get('casa-gastos-simplificar') === '1';
let eu = ls.get('casa-gastos-eu');
if (eu) ls.set('casa-gastos-eu', eu); // regrava nos dois lugares
let jaPerguntouEu = false;

const nome = id => dados.pessoas?.find(p => p.id === id)?.nome ?? '?';
const nomeEu = id => id === eu ? `${nome(id)} (você)` : nome(id);
function hoje() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const dataBR = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; };
const porData = (a, b) => (b.data || '').localeCompare(a.data || '') || (b.criadoEm || '').localeCompare(a.criadoEm || '');

function toast(msg, acao = null) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('com-acao', !!acao);
  if (acao) {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: acao.rotulo });
    b.addEventListener('click', () => { t.classList.remove('on'); acao.fn(); });
    t.appendChild(b);
  }
  t.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('on'), acao ? 5000 : 2600);
}
const falhou = e => { console.error(e); toast('Erro ao salvar: ' + (e?.message || e)); };

// ---------------------------------------------------------------------------
// Renderização
// ---------------------------------------------------------------------------
function render() {
  if (!carregado) return;
  if (!dados.pessoas) { abrirSetup(); return; }
  if ((!eu || !dados.pessoas.some(p => p.id === eu)) && !jaPerguntouEu) { abrirQuemSouEu(); }

  document.querySelectorAll('#abas button').forEach(b => b.classList.toggle('ativa', b.dataset.aba === aba));
  $('#fab').hidden = aba === 'ajustes';
  const urgentes = dados.lista.filter(x => !x.comprado && x.prioridade === 'urgente').length;
  const seloR = $('#selo-resumo');
  seloR.textContent = urgentes > 9 ? '9+' : urgentes;
  seloR.hidden = urgentes === 0;
  const alertas = contarAlertas(dados.contas, dados.itens);
  const selo = $('#selo-mensal');
  selo.textContent = alertas > 9 ? '9+' : alertas;
  selo.hidden = alertas === 0;
  const r = calcular(dados.pessoas, dados.itens, dados.pagamentos);
  const telas = { resumo: telaResumo, itens: telaItens, mensal: telaMensal, pagamentos: telaPagamentos, ajustes: telaAjustes };
  // mantém o texto e o foco de um campo da tela (ex.: lista de compras) quando outro morador muda algo
  const ativo = document.activeElement;
  const manter = ativo?.id && $('#tela').contains(ativo) ? { id: ativo.id, valor: ativo.value, ini: ativo.selectionStart, fim: ativo.selectionEnd } : null;
  const valores = [...$('#tela').querySelectorAll('input[id], select[id]')].map(e => [e.id, e.value]);
  $('#tela').innerHTML = telas[aba](r);
  for (const [id, v] of valores) { const e = document.getElementById(id); if (e && e.type !== 'checkbox') e.value = v; }
  if (manter) {
    const e = document.getElementById(manter.id);
    if (e) { e.focus(); try { e.setSelectionRange(manter.ini, manter.fim); } catch { /* select */ } }
  }
}

function telaResumo(r) {
  const lista = simplificar ? r.simplificado : r.pares;
  let html = '';

  if (eu) {
    const s = r.saldo[eu] || 0;
    const txt = s > 0 ? 'Você tem a receber' : s < 0 ? 'Você tem a pagar' : 'Você está quite';
    html += `<div class="card destaque">
      <div class="sub">${esc(nome(eu))}</div>
      <div>${txt}</div>
      <div class="grande ${s > 0 ? 'pos' : s < 0 ? 'neg' : ''}">${brl(Math.abs(s))}</div>
    </div>`;
  }

  html += telaListaCompras();

  html += `<h2>Quem deve para quem</h2><div class="card">`;
  if (lista.length === 0) {
    html += `<div class="vazio" style="padding:14px">Tudo certo! Ninguém deve nada a ninguém.</div>`;
  } else {
    html += lista.map(d => `
      <div class="divida ${d.de === eu || d.para === eu ? 'minha' : ''}">
        <div class="cresce">${esc(nomeEu(d.de))} <span class="seta">→</span> ${esc(nomeEu(d.para))}
          <div class="valor">${brl(d.valor)}</div></div>
        <button class="btn sec peq" data-acao="quitar" data-de="${d.de}" data-para="${d.para}" data-valor="${d.valor}">Quitar</button>
      </div>`).join('');
  }
  html += `</div>
    <label class="switch"><input type="checkbox" data-acao="simplificar" ${simplificar ? 'checked' : ''}>
      Simplificar (menos transferências em vez de acertar par a par)</label>`;

  html += `<h2>Por pessoa</h2><div class="grade3">` + dados.pessoas.map(p => {
    const s = r.saldo[p.id];
    return `<div class="card pessoa">
      <div class="nome">${esc(p.nome)}</div>
      <div class="sub">pagou ${brl(r.pago[p.id])}</div>
      <div class="sub">parte ${brl(r.consumo[p.id])}</div>
      ${r.enviados[p.id] || r.recebidos[p.id] ? `<div class="sub">acertos ${(() => { const a = r.enviados[p.id] - r.recebidos[p.id]; return (a >= 0 ? '+' : '−') + brl(Math.abs(a)); })()}</div>` : ''}
      <div class="valor ${s > 0 ? 'pos' : s < 0 ? 'neg' : ''}">${s > 0 ? '+' : s < 0 ? '−' : ''}${brl(Math.abs(s))}</div>
    </div>`;
  }).join('') + `</div>`;

  html += `<div class="card linha-flex"><div class="cresce">Total gasto na casa<div class="sub">${dados.itens.length} ${dados.itens.length === 1 ? 'item' : 'itens'}</div></div>
    <div class="valor">${brl(r.total)}</div></div>`;
  return html;
}

// ---------------------------------------------------------------------------
// Lista de compras
// ---------------------------------------------------------------------------
const PRIORIDADES = [
  { id: 'urgente', nome: 'Urgente', peso: 4 },
  { id: 'alta', nome: 'Alta', peso: 3 },
  { id: 'media', nome: 'Média', peso: 2 },
  { id: 'baixa', nome: 'Baixa', peso: 1 }
];
const prioridade = id => PRIORIDADES.find(p => p.id === id) || PRIORIDADES[2];
const ICONE_ALERTA = `<svg class="alerta-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-label="Urgente"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>`;

function quandoTxt(iso) {
  if (!iso) return '';
  const dias = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'ontem';
  return dias < 30 ? `há ${dias} dias` : dataBR(iso.slice(0, 10));
}

function listaOrdenada() {
  const pend = dados.lista.filter(x => !x.comprado)
    .sort((a, b) => prioridade(b.prioridade).peso - prioridade(a.prioridade).peso || (a.criadoEm || '').localeCompare(b.criadoEm || ''));
  const comprados = dados.lista.filter(x => x.comprado)
    .sort((a, b) => (b.compradoEm || '').localeCompare(a.compradoEm || ''));
  return { pend, comprados };
}

function linhaLista(x) {
  const p = prioridade(x.prioridade);
  const quem = x.comprado
    ? `comprado${x.compradoPor ? ' por ' + esc(nome(x.compradoPor)) : ''} ${quandoTxt(x.compradoEm)}`
    : `${esc(nome(x.adicionadoPor))} · ${quandoTxt(x.criadoEm)}`;
  return `
    <div class="lc-li prio-${p.id} ${x.comprado ? 'comprado' : ''}">
      <button class="lc-check" role="checkbox" aria-checked="${x.comprado ? 'true' : 'false'}" aria-label="Marcar como comprado"
        data-acao="lista-marcar" data-id="${x.id}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg></button>
      <div class="cresce" data-acao="lista-editar" data-id="${x.id}">
        <div class="lc-nome">${!x.comprado && p.id === 'urgente' ? ICONE_ALERTA : ''}${esc(x.nome)}</div>
        <div class="lc-sub">${x.comprado ? '' : `<span class="lc-prio">${p.nome}</span> · `}${quem}${x.obs ? ' · ' + esc(x.obs) : ''}</div>
      </div>
      <button class="x" aria-label="Remover da lista" data-acao="lista-remover" data-id="${x.id}">×</button>
    </div>`;
}

function telaListaCompras() {
  const { pend, comprados } = listaOrdenada();
  return `
    <h2>Lista de compras${pend.length ? ` <span class="sub">· ${pend.length} ${pend.length === 1 ? 'item' : 'itens'}</span>` : ''}</h2>
    <div class="card lista-compras">
      <form id="form-lista" class="lc-add" autocomplete="off">
        <input id="lista-nome" maxlength="60" placeholder="O que precisa comprar?" enterkeyhint="done">
        <select id="lista-prio" aria-label="Importância">
          ${PRIORIDADES.slice().reverse().map(p => `<option value="${p.id}" ${p.id === 'media' ? 'selected' : ''}>${p.nome}</option>`).join('')}
        </select>
        <button class="btn" type="submit" aria-label="Adicionar à lista">+</button>
      </form>
      ${pend.length || comprados.length ? '' : '<div class="sub" style="padding:10px 2px 2px">A lista está vazia.</div>'}
      ${pend.map(linhaLista).join('')}
      ${comprados.length ? `
        <div class="lc-sep"><span>Comprados (${comprados.length})</span>
          <button class="link" data-acao="lista-limpar">Limpar comprados</button></div>
        ${comprados.map(linhaLista).join('')}` : ''}
    </div>`;
}

function adicionarNaLista(form) {
  const campo = form.querySelector('#lista-nome');
  const nomeItem = campo.value.trim();
  if (!nomeItem) { campo.focus(); return; }
  const repetido = dados.lista.find(x => !x.comprado && x.nome.toLowerCase() === nomeItem.toLowerCase());
  if (repetido) { toast(`"${repetido.nome}" já está na lista`); return; }
  const item = {
    nome: nomeItem, prioridade: form.querySelector('#lista-prio').value || 'media',
    adicionadoPor: eu || 'p1', criadoEm: new Date().toISOString(), comprado: false
  };
  campo.value = '';
  form.querySelector('#lista-prio').value = 'media';
  store.salvarListaItem(item).catch(falhou);
  campo.focus();
}

function marcarComprado(id) {
  const x = dados.lista.find(i => i.id === id); if (!x) return;
  const novo = x.comprado
    ? { ...x, comprado: false, compradoPor: '', compradoEm: '' }
    : { ...x, comprado: true, compradoPor: eu || '', compradoEm: new Date().toISOString() };
  store.salvarListaItem(novo).catch(falhou);
}

function removerDaLista(ids) {
  const removidos = dados.lista.filter(x => ids.includes(x.id));
  if (!removidos.length) return;
  removidos.forEach(x => store.excluirListaItem(x.id).catch(falhou));
  toast(removidos.length === 1 ? `"${removidos[0].nome}" removido` : `${removidos.length} itens removidos`, {
    rotulo: 'Desfazer', fn: () => removidos.forEach(x => store.salvarListaItem(x).catch(falhou))
  });
}

function abrirItemLista(x) {
  abrirModal(`
    <h3>Item da lista</h3>
    <form id="form-lista-edit" novalidate>
      <label class="campo">Item<input name="nome" maxlength="60" value="${esc(x.nome)}" required></label>
      <fieldset><legend>Importância</legend>
        <div class="seg seg4">${PRIORIDADES.slice().reverse().map(p => `<input type="radio" name="prioridade" id="pr-${p.id}" value="${p.id}" ${p.id === prioridade(x.prioridade).id ? 'checked' : ''}><label for="pr-${p.id}" class="prio-${p.id}">${p.nome}</label>`).join('')}</div>
      </fieldset>
      <label class="campo">Observação (opcional)<input name="obs" maxlength="80" placeholder="Ex.: marca, tamanho, onde comprar" value="${esc(x.obs || '')}"></label>
      <div class="sub" style="margin-bottom:10px">Adicionado por ${esc(nome(x.adicionadoPor))} ${quandoTxt(x.criadoEm)}.</div>
      <div class="erro" id="erro"></div>
      <div class="acoes">
        <button type="button" class="btn perigo" data-acao="lista-remover" data-id="${x.id}">Remover</button>
        <button type="button" class="btn sec" data-acao="fechar">Cancelar</button>
        <button type="submit" class="btn cresce">Salvar</button>
      </div>
    </form>`);
  $('#form-lista-edit').addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const n = fd.get('nome').trim();
    if (!n) { $('#erro').textContent = 'Informe o item.'; return; }
    fecharModal();
    store.salvarListaItem({ ...x, nome: n, prioridade: fd.get('prioridade'), obs: fd.get('obs').trim() }).catch(falhou);
  });
}

function descricaoDivisao(item) {
  if (item.subitens?.length) {
    const partes = partesDoItem(dados.pessoas, item);
    return dados.pessoas.filter(p => partes[p.id]).map(p => `${esc(p.nome)} ${brl(partes[p.id])}`).join(' · ');
  }
  const parts = ordenarParticipantes(dados.pessoas, item.participantes || []);
  if (parts.length === 1 && parts[0] === item.pagador) return 'só para quem pagou';
  const cada = brl(Math.floor(item.valor / parts.length));
  const nomes = parts.length === dados.pessoas.length ? 'todos' : parts.map(nome).join(' e ');
  return `dividido entre ${esc(nomes)} (${cada} cada)`;
}

function telaItens() {
  const itens = [...dados.itens].sort(porData).filter(i => filtro === 'todos' || i.pagador === filtro);
  let html = `<div class="filtros">
    <button class="chip ${filtro === 'todos' ? 'ativo' : ''}" data-acao="filtro" data-id="todos">Todos</button>
    ${dados.pessoas.map(p => `<button class="chip ${filtro === p.id ? 'ativo' : ''}" data-acao="filtro" data-id="${p.id}">Pagos por ${esc(p.nome)}</button>`).join('')}
  </div>`;
  if (itens.length === 0) {
    return html + `<div class="card vazio">Nenhum item ainda.<br>Toque em <b>+</b> para adicionar a primeira compra.</div>`;
  }
  html += `<div class="card">` + itens.map(i => `
    <div class="item-li" data-acao="editar-item" data-id="${i.id}">
      <div class="cresce">
        <div class="tit">${esc(i.nome)}${i.categoria ? `<span class="tag">${esc(i.categoria)}</span>` : ''}${i.contaId ? `<span class="tag">Mensal</span>` : ''}${i.subitens?.length ? `<span class="tag">${i.subitens.length} ${i.subitens.length === 1 ? 'item' : 'itens'}</span>` : ''}${i.nfceChave ? `<span class="tag">NF</span>` : ''}${anexosDe(i).length ? `<span class="tag">${textoAnexos(anexosDe(i).length)}</span>` : ''}</div>
        <div class="sub">${dataBR(i.data)} · pago por ${esc(nome(i.pagador))}</div>
        <div class="sub">${descricaoDivisao(i)}</div>
      </div>
      <div class="valor">${brl(i.valor)}</div>
    </div>`).join('') + `</div>`;
  const soma = itens.reduce((s, i) => s + i.valor, 0);
  html += `<div class="sub" style="text-align:right;margin-right:4px">Soma da lista: <b>${brl(soma)}</b></div>`;
  return html;
}

const ROTULO_ESTADO = {
  paga: s => `Paga em ${dataBR(s.pagamento.data).slice(0, 5)} por ${esc(nome(s.pagamento.pagador))}`,
  atrasada: s => `Atrasada há ${-s.dias} ${s.dias === -1 ? 'dia' : 'dias'}`,
  hoje: () => 'Vence hoje',
  breve: s => `Vence em ${s.dias} ${s.dias === 1 ? 'dia' : 'dias'}`,
  pendente: s => `Vence em ${dataBR(s.vencimento).slice(0, 5)}`
};

function cartaoConta(s, mostrarMes = false) {
  const valor = s.pagamento ? s.pagamento.valor : (s.conta.valorPrevisto || 0);
  return `
    <div class="conta ${s.estado}">
      <div class="dia"><b>${s.vencimento.slice(8)}</b><span>${s.vencimento.slice(5, 7)}</span></div>
      <div class="cresce" data-acao="${s.pagamento ? 'editar-item' : 'pagar-conta'}" data-id="${s.pagamento ? s.pagamento.id : s.conta.id}" data-mes="${s.mes}">
        <div class="tit">${esc(s.conta.nome)}${mostrarMes ? ` <span class="sub">· ${mesCurto(s.mes)}</span>` : ''}</div>
        <div class="estado">${ROTULO_ESTADO[s.estado](s)}</div>
      </div>
      <div style="text-align:right">
        <div class="valor ${s.pagamento ? '' : 'sub'}">${valor ? brl(valor) : '—'}</div>
        ${s.pagamento
          ? `<span class="ok">✓</span>`
          : `<button class="btn peq" data-acao="pagar-conta" data-id="${s.conta.id}" data-mes="${s.mes}">Pagar</button>`}
      </div>
      ${(() => {
        const n = s.pagamento ? anexosDe(s.pagamento).length : (s.conta.anexosMes?.[s.mes] || []).length;
        return `<button class="lapis clipe ${n ? 'tem' : ''}" aria-label="Anexos (boleto, comprovante)"
          data-acao="${s.pagamento ? 'editar-item' : 'anexos-conta'}" data-id="${s.pagamento ? s.pagamento.id : s.conta.id}" data-mes="${s.mes}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>
          ${n ? `<span class="n">${n}</span>` : ''}</button>`;
      })()}
      <button class="lapis" aria-label="Editar conta" data-acao="editar-conta" data-id="${s.conta.id}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
      </button>
    </div>`;
}

function telaMensal() {
  const lista = contasDoMes(dados.contas, mesMensal, dados.itens);
  const atrasadasOutros = contasAtrasadas(dados.contas, dados.itens).filter(s => s.mes !== mesMensal);
  let html = `
    <div class="mes-nav">
      <button class="btn sec peq" data-acao="mes" data-delta="-1" aria-label="Mês anterior">‹</button>
      <div class="cresce" style="text-align:center"><b>${nomeMes(mesMensal)}</b>
        ${mesMensal !== mesAtual() ? `<div><button class="link" data-acao="mes" data-delta="0">voltar para o mês atual</button></div>` : ''}</div>
      <button class="btn sec peq" data-acao="mes" data-delta="1" aria-label="Próximo mês">›</button>
    </div>`;

  if (atrasadasOutros.length) {
    html += `<div class="card alerta"><b>Contas atrasadas de outros meses</b>` +
      atrasadasOutros.map(s => cartaoConta(s, true)).join('') + `</div>`;
  }

  if (dados.contas.length === 0) {
    return html + `<div class="card vazio">Nenhuma conta mensal cadastrada.<br>
      Toque em <b>+</b> para cadastrar aluguel, luz, água, internet…<br>
      <span class="sub">Ela vai aparecer todo mês para vocês marcarem como paga.</span></div>`;
  }
  if (lista.length === 0) return html + `<div class="card vazio">Nenhuma conta ativa neste mês.</div>`;

  const pagas = lista.filter(s => s.pagamento);
  const totalPago = pagas.reduce((t, s) => t + s.pagamento.valor, 0);
  const aPagar = lista.filter(s => !s.pagamento).reduce((t, s) => t + (s.conta.valorPrevisto || 0), 0);
  const semValor = lista.filter(s => !s.pagamento && !s.conta.valorPrevisto).length;
  const pct = Math.round(pagas.length / lista.length * 100);
  html += `
    <div class="card">
      <div class="linha-flex"><div class="cresce"><b>${pagas.length} de ${lista.length}</b> ${lista.length === 1 ? 'conta paga' : 'contas pagas'}</div>
        <div class="sub">${pct}%</div></div>
      <div class="barra"><div style="width:${pct}%"></div></div>
      <div class="linha-flex sub" style="margin-top:8px">
        <div class="cresce">Pago: <b>${brl(totalPago)}</b></div>
        <div>Falta (previsto): <b>${brl(aPagar)}</b>${semValor ? ` + ${semValor} sem valor` : ''}</div>
      </div>
    </div>
    <div class="card">${lista.map(s => cartaoConta(s)).join('')}</div>
    <div class="sub" style="margin:0 4px">Ao marcar como paga, o valor entra na divisão entre os moradores, como um item comum.</div>`;
  return html;
}

function telaPagamentos() {
  const pags = [...dados.pagamentos].sort(porData);
  let html = `<div class="sub" style="margin:4px 4px 12px">Registre aqui quando alguém transferir dinheiro para outro morador.
    O valor é descontado automaticamente do que ainda é devido.</div>`;
  if (pags.length === 0) return html + `<div class="card vazio">Nenhum acerto registrado.</div>`;
  html += `<div class="card">` + pags.map(p => `
    <div class="item-li" data-acao="editar-pagamento" data-id="${p.id}">
      <div class="cresce">
        <div class="tit">${esc(nomeEu(p.de))} <span class="seta">→</span> ${esc(nomeEu(p.para))}</div>
        <div class="sub">${dataBR(p.data)}${p.obs ? ' · ' + esc(p.obs) : ''}</div>
      </div>
      <div class="valor">${brl(p.valor)}</div>
    </div>`).join('') + `</div>`;
  return html;
}

function telaAjustes() {
  const modo = store.tipo === 'firebase'
    ? `Sincronizado pelo Firebase · casa <b>${esc(store.casaId)}</b>`
    : `<b>Modo local</b>: os dados ficam só neste aparelho. Configure o Firebase em <code>config.js</code> para sincronizar entre os três (veja o LEIAME).`;
  return `
    <h2>Neste aparelho</h2>
    <div class="card">
      <label class="campo">Quem é você?
        <select data-acao="eu">${dados.pessoas.map(p => `<option value="${p.id}" ${p.id === eu ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>
      </label>
      <div class="sub">Usado para destacar o que você deve/recebe e já marcar você como quem pagou.</div>
    </div>

    <h2>Moradores</h2>
    <form class="card" id="form-nomes">
      ${dados.pessoas.map((p, i) => `<label class="campo">Morador ${i + 1}<input name="${p.id}" value="${esc(p.nome)}" required maxlength="30"></label>`).join('')}
      <button class="btn" type="submit">Salvar nomes</button>
    </form>

    ${store.protegido ? `
    <h2>Segurança</h2>
    <div class="card">
      <div class="sub" style="margin-bottom:10px">O acesso é protegido pela senha da casa. Este aparelho está conectado.</div>
      <div class="acoes" style="flex-wrap:wrap">
        <button class="btn sec" data-acao="trocar-senha">Trocar senha da casa</button>
        <button class="btn perigo" data-acao="sair">Sair deste aparelho</button>
      </div>
    </div>` : ''}

    <h2>Dados</h2>
    <div class="card">
      <div class="sub" style="margin-bottom:8px">${modo}</div>
      ${store.tipo === 'firebase' ? `<div class="sub" style="margin-bottom:12px">As notas anexadas (PDF/foto) ficam no mesmo banco, na área <b>anexos</b>. O backup inclui tudo, inclusive as notas.</div>` : ''}
      <div class="acoes" style="flex-wrap:wrap">
        <button class="btn sec" data-acao="exportar-csv">Exportar planilha (CSV)</button>
        <button class="btn sec" data-acao="exportar-json">Fazer backup</button>
        <button class="btn sec" data-acao="importar-json">Restaurar backup</button>
      </div>
      <input type="file" id="arquivo-json" accept="application/json,.json" hidden>
    </div>

    <div class="rodape">Gastos da Casa · contato: <a href="https://github.com/lipinskii" target="_blank" rel="noopener">github.com/lipinskii</a></div>`;
}

// ---------------------------------------------------------------------------
// Modais
// ---------------------------------------------------------------------------
function abrirModal(html, aoMontar) {
  const folha = $('#folha');
  for (const k of Object.keys(folha.dataset)) delete folha.dataset[k];
  folha.innerHTML = html;
  $('#modal').hidden = false;
  aoMontar?.($('#folha'));
}
function fecharModal() {
  const folha = $('#folha');
  for (const k of Object.keys(folha.dataset)) delete folha.dataset[k];
  $('#modal').hidden = true;
  folha.innerHTML = '';
}
$('#modal').addEventListener('click', e => {
  if (e.target.id === 'modal' && !$('#folha').dataset.travado) fecharModal();
});

const seg = (nomeCampo, selecionado, tipo = 'radio', marcados = []) =>
  `<div class="seg">${dados.pessoas.map(p => {
    const id = `${nomeCampo}-${p.id}`;
    const chk = tipo === 'radio' ? p.id === selecionado : marcados.includes(p.id);
    return `<input type="${tipo}" name="${nomeCampo}" id="${id}" value="${p.id}" ${chk ? 'checked' : ''}><label for="${id}">${esc(p.nome)}</label>`;
  }).join('')}</div>`;

function abrirSetup() {
  if (!$('#modal').hidden && $('#folha').dataset.tela === 'setup') return;
  abrirModal(`
    <h3>Bem-vindo! Quem mora na casa?</h3>
    <form id="form-setup">
      <label class="campo">Seu nome<input name="p1" required maxlength="30" placeholder="Seu nome" autofocus></label>
      <label class="campo">Morador 2<input name="p2" required maxlength="30" value="Maurício"></label>
      <label class="campo">Morador 3<input name="p3" required maxlength="30" value="Eduardo"></label>
      <button class="btn" style="width:100%" type="submit">Começar</button>
    </form>`, f => { f.dataset.tela = 'setup'; f.dataset.travado = '1'; });
  $('#form-setup').addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const pessoas = ['p1', 'p2', 'p3'].map(id => ({ id, nome: fd.get(id).trim() }));
    eu = 'p1'; ls.set('casa-gastos-eu', eu);
    delete $('#folha').dataset.travado;
    fecharModal();
    store.salvarPessoas(pessoas).catch(falhou);
  });
}

function abrirQuemSouEu() {
  if (!$('#modal').hidden) return;
  jaPerguntouEu = true; // pergunta no máximo uma vez por abertura do app
  abrirModal(`
    <h3>Quem é você?</h3>
    <div class="sub" style="margin-bottom:12px">Escolha seu nome neste aparelho (dá para trocar depois em Ajustes).</div>
    <div class="grade3">${dados.pessoas.map(p => `<button class="btn sec" data-acao="sou" data-id="${p.id}">${esc(p.nome)}</button>`).join('')}</div>
    <button class="btn sec" style="width:100%;margin-top:10px" data-acao="fechar">Agora não</button>`);
}

// ---------------------------------------------------------------------------
// Anexo (nota fiscal / comprovante) dentro dos formulários
// ---------------------------------------------------------------------------
const novoIdAnexo = () => 'nf-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const tamanhoTxt = dadosURL => {
  const kb = Math.round(dadosURL.length * 0.75 / 1024);
  return kb >= 1024 ? (kb / 1024).toFixed(1).replace('.', ',') + ' MB' : kb + ' KB';
};

const ROTULOS_ANEXO = { item: ['Nota fiscal', 'Comprovante', 'Outro'], conta: ['Boleto', 'Comprovante', 'Outro'] };

/** Anexos de um item/conta. Itens antigos tinham só "anexoId" (uma nota). */
const anexosDe = obj => obj?.anexos?.length
  ? obj.anexos.map(x => ({ ...x }))
  : (obj?.anexoId ? [{ id: obj.anexoId, rotulo: 'Nota fiscal', nome: '', tipo: '' }] : []);
const textoAnexos = n => n === 1 ? '1 anexo' : `${n} anexos`;

/**
 * Lista de anexos de um formulário: adicionar (com rótulo), ver e remover.
 * lista: anexos já salvos ({id,...}) e novos ({novo: true, dados, ...}).
 * Retorna { estado() } = { lista, removidos } para aplicar ao salvar.
 */
function campoAnexos(caixa, lista, tipo = 'item', removidos = []) {
  lista = lista.map(x => ({ ...x }));
  removidos = [...removidos];
  let rotuloNovo = null;
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/pdf,.pdf,image/*', hidden: true });
  caixa.after(input);
  const desenhar = (aviso = '') => {
    caixa.innerHTML = `
      ${lista.map((x, i) => `
        <div class="anx-li">
          <div class="anexo-info"><b>${esc(x.rotulo || 'Anexo')}</b>
            <span class="sub">${esc(x.nome || (x.tipo === 'imagem' ? 'foto' : x.tipo === 'pdf' ? 'PDF' : 'guardado no app'))}${x.novo ? ` · ${tamanhoTxt(x.dados)} · será salvo junto` : ''}</span></div>
          <div class="anexo-botoes">
            ${x.novo ? '' : `<button type="button" class="link" data-anx="ver" data-i="${i}">Ver</button>`}
            <button type="button" class="link perigo-link" data-anx="remover" data-i="${i}">Remover</button>
          </div>
        </div>`).join('')}
      <div class="anx-add"><span class="sub">${lista.length ? 'Anexar mais:' : 'Anexar (PDF ou foto):'}</span>
        ${ROTULOS_ANEXO[tipo].map(rt => `<button type="button" class="btn sec peq" data-anx="add" data-rotulo="${rt}">+ ${rt}</button>`).join('')}</div>
      ${aviso}
      ${removidos.length ? `<div class="sub">${textoAnexos(removidos.length)} será${removidos.length > 1 ? 'ão' : ''} removido${removidos.length > 1 ? 's' : ''} ao salvar.</div>` : ''}`;
  };
  caixa.addEventListener('click', e => {
    const b = e.target.closest('[data-anx]'); if (!b) return;
    const i = Number(b.dataset.i);
    if (b.dataset.anx === 'ver') verAnexo(lista[i].id);
    else if (b.dataset.anx === 'remover') {
      const [x] = lista.splice(i, 1);
      if (x && !x.novo && x.id) removidos.push(x.id);
      desenhar();
    } else if (b.dataset.anx === 'add') { rotuloNovo = b.dataset.rotulo; input.click(); }
  });
  input.addEventListener('change', async () => {
    const arq = input.files[0]; input.value = '';
    if (!arq) return;
    desenhar('<div class="sub">Preparando o anexo…</div>');
    try {
      const x = await prepararAnexo(arq);
      if (!x) throw new Error('o arquivo é grande demais (máx. ~650 KB para PDF)');
      lista.push({ ...x, rotulo: rotuloNovo || 'Anexo', novo: true });
    } catch (err) { toast('Não foi possível anexar: ' + (err?.message || err)); }
    desenhar();
  });
  desenhar();
  return { estado: () => ({ lista: lista.map(x => ({ ...x })), removidos: [...removidos] }) };
}

/**
 * Grava os anexos novos e coloca a lista (só metadados) no objeto que vai ser salvo.
 * Devolve uma função que apaga os removidos; chame-a depois que o objeto for gravado.
 */
function aplicarAnexos(destino, ctrl) {
  const { lista, removidos } = ctrl.estado();
  const meta = lista.map(x => {
    if (!x.novo) return { id: x.id, rotulo: x.rotulo || 'Anexo', nome: x.nome || '', tipo: x.tipo || '' };
    const id = novoIdAnexo();
    store.salvarAnexo({ id, tipo: x.tipo, nome: x.nome || '', rotulo: x.rotulo || 'Anexo', dados: x.dados, criadoEm: new Date().toISOString() })
      .catch(e => { console.error(e); toast('Os dados foram salvos, mas um anexo não: ' + (e?.message || e)); });
    return { id, rotulo: x.rotulo || 'Anexo', nome: x.nome || '', tipo: x.tipo || '' };
  });
  if (meta.length) { destino.anexos = meta; destino.anexoId = meta[0].id; }
  else { delete destino.anexos; delete destino.anexoId; }
  return () => removidos.forEach(id => store.excluirAnexo(id).catch(() => {}));
}

function abrirItem(item, titulo, aviso = '') {
  const editando = !!item?.id;
  item = item || { nome: '', valor: null, data: hoje(), categoria: '', pagador: eu || 'p1',
    participantes: dados.pessoas.map(p => p.id), obs: '' };
  const daConta = !!item.contaId;
  if (daConta && !aviso) {
    const conta = dados.contas.find(c => c.id === item.contaId);
    aviso = `Conta mensal · competência ${mesCurto(item.competencia)}${conta ? ` · vencimento ${dataBR(vencimentoNoMes(conta, item.competencia))}` : ''}`;
  }
  abrirModal(`
    <h3>${titulo || (editando ? (daConta ? 'Pagamento da conta' : 'Editar item') : 'Novo item')}</h3>
    ${aviso ? `<div class="sub" style="margin:-8px 0 12px">${aviso}</div>` : ''}
    <form id="form-item" novalidate>
      <label class="campo">${daConta ? 'Descrição' : 'O que foi comprado?'}<input name="nome" required maxlength="60" placeholder="Ex.: Televisão" value="${esc(item.nome)}"></label>
      <div class="dupla">
        <label class="campo">Valor (R$)<input name="valor" inputmode="decimal" placeholder="0,00" value="${item.valor != null ? (item.valor / 100).toFixed(2).replace('.', ',') : ''}"></label>
        <label class="campo">Data<input type="date" name="data" value="${esc(item.data || hoje())}"></label>
      </div>
      <label class="campo">Categoria<select name="categoria">
        <option value="">—</option>
        ${CATEGORIAS.map(c => `<option ${c === item.categoria ? 'selected' : ''}>${c}</option>`).join('')}
      </select></label>
      <fieldset><legend>Quem pagou?</legend>${seg('pagador', item.pagador)}</fieldset>
      <fieldset><legend>Dividir com <b id="qtd"></b></legend>${seg('part', null, 'checkbox', item.participantes)}</fieldset>
      <div class="previa" id="previa"></div>
      <label class="campo">Observação (opcional)<input name="obs" maxlength="120" value="${esc(item.obs || '')}"></label>
      <div class="anexo-campo" id="anexo-item"></div>
      ${daConta ? '' : `<button type="button" class="btn sec" style="width:100%;margin-bottom:12px" data-acao="virar-compra">
        Separar em vários itens (ex.: compra de mercado)</button>`}
      <div class="erro" id="erro"></div>
      <div class="acoes">
        ${editando ? `<button type="button" class="btn perigo" data-acao="excluir-item">${daConta ? 'Desfazer pagamento' : 'Excluir'}</button>` : ''}
        <button type="button" class="btn sec" data-acao="fechar">Cancelar</button>
        <button type="submit" class="btn cresce">${daConta && !editando ? 'Marcar como paga' : 'Salvar'}</button>
      </div>
    </form>`);

  const form = $('#form-item');
  const ler = () => {
    const fd = new FormData(form);
    return {
      nome: fd.get('nome').trim(),
      valor: parseValor(fd.get('valor')),
      data: fd.get('data') || hoje(),
      categoria: fd.get('categoria'),
      pagador: fd.get('pagador'),
      participantes: fd.getAll('part'),
      obs: fd.get('obs').trim()
    };
  };
  const atualizarPrevia = () => {
    const v = ler();
    const n = v.participantes.length;
    $('#qtd').textContent = n ? `(${n} ${n === 1 ? 'pessoa' : 'pessoas'})` : '';
    const prev = $('#previa');
    if (!n) { prev.innerHTML = 'Selecione pelo menos uma pessoa.'; return; }
    if (!(v.valor > 0)) { prev.innerHTML = 'Digite o valor para ver a divisão.'; return; }
    const parts = ordemDivisao(dados.pessoas, v.participantes, v.pagador);
    const partes = dividir(v.valor, parts);
    const linhas = parts.filter(p => p !== v.pagador)
      .map(p => `<div>${esc(nome(p))} deve <b>${brl(partes[p])}</b> para ${esc(nome(v.pagador))}</div>`);
    prev.innerHTML = `<div>Cada parte: <b>${brl(Math.floor(v.valor / n))}</b>${v.valor % n ? ' (centavos arredondados)' : ''}</div>`
      + (linhas.length ? linhas.join('') : `<div class="sub">Ninguém deve nada por este item.</div>`);
  };
  form.addEventListener('input', atualizarPrevia);
  form.addEventListener('change', atualizarPrevia);
  atualizarPrevia();
  const anexos = campoAnexos($('#anexo-item'), anexosDe(item), daConta ? 'conta' : 'item');

  $('#folha').querySelector('[data-acao="virar-compra"]')?.addEventListener('click', () => {
    const v = ler();
    const base = { ...item, ...v, nome: v.nome, categoria: v.categoria || 'Mercado',
      participantes: v.participantes.length ? v.participantes : dados.pessoas.map(p => p.id),
      subitens: v.valor > 0 ? [{ nome: v.nome || '', valor: v.valor, participantes: v.participantes }] : [] };
    delete base.anexos; delete base.anexoId;
    abrirCompra(base, { anexosEstado: anexos.estado() });
  });

  form.addEventListener('submit', e => {
    e.preventDefault();
    const v = ler();
    const erro = msg => { $('#erro').textContent = msg; };
    if (!v.nome) return erro('Informe o nome do item.');
    if (!(v.valor > 0)) return erro('Informe um valor válido (ex.: 900 ou 1.234,56).');
    if (!v.pagador) return erro('Escolha quem pagou.');
    if (!v.participantes.length) return erro('Escolha com quem dividir.');
    const salvar = { ...v, participantes: ordenarParticipantes(dados.pessoas, v.participantes) };
    if (editando) { salvar.id = item.id; salvar.criadoEm = item.criadoEm; }
    else salvar.criadoEm = new Date().toISOString();
    if (daConta) { salvar.contaId = item.contaId; salvar.competencia = item.competencia; }
    for (const k of ['nfceChave', 'nfceLoja', 'nfceNumero']) if (item[k]) salvar[k] = item[k];
    salvar.atualizadoEm = new Date().toISOString();
    const depois = aplicarAnexos(salvar, anexos);
    fecharModal();
    store.salvarItem(salvar).then(depois).catch(falhou);
    // ao pagar uma conta, os anexos guardados no mês (ex.: boleto) passam para o pagamento
    if (daConta && !editando) {
      const conta = dados.contas.find(c => c.id === item.contaId);
      if (conta?.anexosMes?.[item.competencia]) {
        const resto = { ...conta.anexosMes };
        delete resto[item.competencia];
        store.salvarConta({ ...conta, anexosMes: resto }).catch(falhou);
      }
    }
    toast(daConta && !editando ? 'Conta marcada como paga' : editando ? 'Item atualizado' : 'Item adicionado');
  });

  $('#folha').querySelector('[data-acao="excluir-item"]')?.addEventListener('click', () => {
    if (!confirm(daConta ? `Desfazer o pagamento de "${item.nome}"? A conta volta a ficar em aberto.` : `Excluir "${item.nome}"?`)) return;
    fecharModal();
    store.excluirItem(item.id).catch(falhou);
    const lista = anexosDe(item);
    const conta = daConta && dados.contas.find(c => c.id === item.contaId);
    if (conta && lista.length) {
      // pagamento desfeito: boleto/comprovante voltam para a conta naquele mês
      const doMes = [...(conta.anexosMes?.[item.competencia] || []), ...lista];
      store.salvarConta({ ...conta, anexosMes: { ...(conta.anexosMes || {}), [item.competencia]: doMes } }).catch(falhou);
    } else {
      lista.forEach(x => store.excluirAnexo(x.id).catch(() => {}));
    }
    toast(daConta ? 'Pagamento desfeito' : 'Item excluído');
  });
}

// Compra com vários itens internos, cada um com sua própria divisão
const INFO_NF = ['codigo', 'qtd', 'un', 'vUnit', 'desconto', 'valorBruto', 'conferir'];
const fmtQtd = q => String(q).replace('.', ',');

function abrirCompra(item, extras = {}) {
  const editando = !!item?.id;
  const todos = dados.pessoas.map(p => p.id);
  item = item || { nome: 'Mercado', data: hoje(), categoria: 'Mercado', pagador: eu || 'p1', participantes: todos, obs: '' };
  let padrao = item.subitens?.length ? todos : (item.participantes?.length ? [...item.participantes] : todos);
  const subs = (item.subitens?.length ? item.subitens : [])
    .map(s => ({ nome: s.nome || '', valor: s.valor, txt: s.valor ? (s.valor / 100).toFixed(2).replace('.', ',') : '',
      participantes: [...(s.participantes?.length ? s.participantes : padrao)],
      info: Object.fromEntries(INFO_NF.filter(k => s[k] != null && s[k] !== '' && s[k] !== false).map(k => [k, s[k]])) }));
  const nova = () => ({ nome: '', valor: NaN, txt: '', participantes: [...padrao], info: {} });
  if (!subs.length) subs.push(nova());
  const primeiroNome = n => esc(String(n).split(' ')[0]);

  abrirModal(`
    <h3>${editando ? 'Editar compra' : extras.titulo || 'Compra com vários itens'}</h3>
    ${extras.aviso ? `<div class="aviso-nf">${extras.aviso}</div>` : ''}
    <form id="form-compra" novalidate>
      <label class="campo">Descrição<input name="nome" required maxlength="60" placeholder="Ex.: Mercado" value="${esc(item.nome)}"></label>
      <div class="dupla">
        <label class="campo">Data<input type="date" name="data" value="${esc(item.data || hoje())}"></label>
        <label class="campo">Categoria<select name="categoria">
          <option value="">—</option>
          ${CATEGORIAS.map(c => `<option ${c === item.categoria ? 'selected' : ''}>${c}</option>`).join('')}
        </select></label>
      </div>
      <fieldset><legend>Quem pagou a compra?</legend>${seg('pagador', item.pagador)}</fieldset>
      <fieldset><legend>Novos itens dividem com</legend>
        <div class="mini" id="padrao">${dados.pessoas.map(p => `<button type="button" class="mini-chip ${padrao.includes(p.id) ? 'on' : ''}" data-p="${p.id}">${primeiroNome(p.nome)}</button>`).join('')}</div>
        <button type="button" class="link" style="margin-top:6px" id="aplicar-todos">Aplicar a todos os itens</button>
      </fieldset>
      <div class="legenda-subs"><span>Itens</span><span class="sub">toque nos nomes para marcar quem divide</span></div>
      <div id="subs"></div>
      <button type="button" class="btn sec" style="width:100%;margin:4px 0 12px" id="add-sub">+ Adicionar item</button>
      <div class="previa" id="previa"></div>
      <label class="campo">Observação (opcional)<input name="obs" maxlength="120" value="${esc(item.obs || '')}"></label>
      <div class="anexo-campo" id="anexo-compra"></div>
      <div class="erro" id="erro"></div>
      <div class="acoes">
        ${editando ? `<button type="button" class="btn perigo" data-acao="excluir-compra">Excluir</button>` : ''}
        <button type="button" class="btn sec" data-acao="fechar">Cancelar</button>
        <button type="submit" class="btn cresce">Salvar</button>
      </div>
    </form>`);

  const form = $('#form-compra');
  const caixa = $('#subs');
  const anexos = extras.anexosEstado
    ? campoAnexos($('#anexo-compra'), extras.anexosEstado.lista, 'item', extras.anexosEstado.removidos)
    : campoAnexos($('#anexo-compra'), [...anexosDe(item), ...(extras.anexo ? [{ ...extras.anexo, rotulo: 'Nota fiscal', novo: true }] : [])]);

  const desenhar = () => {
    caixa.innerHTML = subs.map((s, i) => `
      <div class="sub-li ${s.info?.conferir ? 'conferir' : ''}" data-i="${i}">
        <div class="sub-linha">
          <input class="sub-nome" data-campo="nome" maxlength="60" placeholder="Item ${i + 1}" value="${esc(s.nome)}" enterkeyhint="next">
          <input class="sub-valor" data-campo="valor" inputmode="decimal" placeholder="0,00" value="${esc(s.txt)}" enterkeyhint="next">
          <button type="button" class="x" data-sub="remover" aria-label="Remover item">×</button>
        </div>
        ${detalheNF(s.info)}
        <div class="mini">${dados.pessoas.map(p => `<button type="button" class="mini-chip ${s.participantes.includes(p.id) ? 'on' : ''}" data-sub="pessoa" data-p="${p.id}">${primeiroNome(p.nome)}</button>`).join('')}</div>
      </div>`).join('');
    previa();
  };

  const previa = () => {
    const pagador = new FormData(form).get('pagador');
    const validos = subs.filter(s => s.valor > 0 && s.participantes.length);
    const total = validos.reduce((t, s) => t + s.valor, 0);
    const el = $('#previa');
    if (!validos.length) { el.innerHTML = 'Adicione os itens com valor para ver a divisão.'; return; }
    const partes = partesDoItem(dados.pessoas, { pagador, subitens: validos });
    const linhas = dados.pessoas.filter(p => partes[p.id]).map(p => p.id === pagador
      ? `<div>${esc(p.nome)} (pagou): parte de <b>${brl(partes[p.id])}</b></div>`
      : `<div>${esc(p.nome)} deve <b>${brl(partes[p.id])}</b> para ${esc(nome(pagador))}</div>`);
    el.innerHTML = `<div>Total: <b>${brl(total)}</b> em ${validos.length} ${validos.length === 1 ? 'item' : 'itens'}</div>` + linhas.join('');
  };

  const adicionar = () => {
    subs.push(nova());
    desenhar();
    caixa.querySelector(`.sub-li[data-i="${subs.length - 1}"] .sub-nome`).focus();
  };

  caixa.addEventListener('input', e => {
    const li = e.target.closest('.sub-li'); if (!li) return;
    const s = subs[Number(li.dataset.i)];
    if (e.target.dataset.campo === 'nome') s.nome = e.target.value;
    else { s.txt = e.target.value; s.valor = parseValor(e.target.value); }
    previa();
  });
  caixa.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const li = e.target.closest('.sub-li');
    if (e.target.dataset.campo === 'nome') li.querySelector('.sub-valor').focus();
    else {
      const prox = caixa.querySelector(`.sub-li[data-i="${Number(li.dataset.i) + 1}"] .sub-nome`);
      prox ? prox.focus() : adicionar();
    }
  });
  caixa.addEventListener('click', e => {
    const b = e.target.closest('button[data-sub]'); if (!b) return;
    const i = Number(b.closest('.sub-li').dataset.i);
    if (b.dataset.sub === 'remover') {
      subs.splice(i, 1);
      if (!subs.length) subs.push(nova());
    } else {
      const lista = subs[i].participantes, p = b.dataset.p;
      subs[i].participantes = lista.includes(p) ? lista.filter(x => x !== p) : [...lista, p];
    }
    desenhar();
  });
  $('#padrao').addEventListener('click', e => {
    const b = e.target.closest('button[data-p]'); if (!b) return;
    const p = b.dataset.p;
    padrao = padrao.includes(p) ? padrao.filter(x => x !== p) : [...padrao, p];
    b.classList.toggle('on', padrao.includes(p));
  });
  $('#add-sub').addEventListener('click', adicionar);
  $('#aplicar-todos').addEventListener('click', () => {
    if (!padrao.length) return toast('Marque pelo menos uma pessoa');
    subs.forEach(s => { s.participantes = [...padrao]; });
    desenhar();
    toast('Divisão aplicada a todos os itens');
  });
  form.addEventListener('change', previa);

  form.addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(form);
    const erro = msg => { $('#erro').textContent = msg; };
    const preenchidos = subs.filter(s => s.nome.trim() || s.txt.trim());
    if (!fd.get('nome').trim()) return erro('Informe a descrição da compra.');
    if (!fd.get('pagador')) return erro('Escolha quem pagou.');
    if (!preenchidos.length) return erro('Adicione pelo menos um item.');
    for (const [k, s] of preenchidos.entries()) {
      const rotulo = s.nome.trim() || `o item ${k + 1}`;
      if (!(s.valor > 0)) return erro(`Informe um valor válido para ${rotulo}.`);
      if (!s.participantes.length) return erro(`Marque quem divide ${rotulo}.`);
    }
    const subitens = preenchidos.map((s, k) => ({
      ...s.info,
      nome: s.nome.trim() || `Item ${k + 1}`, valor: s.valor,
      participantes: ordenarParticipantes(dados.pessoas, s.participantes)
    }));
    for (const x of subitens) if (x.conferir) delete x.conferir; // já revisado por quem salvou
    const salvar = {
      nome: fd.get('nome').trim(), data: fd.get('data') || hoje(), categoria: fd.get('categoria'),
      pagador: fd.get('pagador'), obs: fd.get('obs').trim(), subitens,
      valor: valorDoItem({ subitens }),
      participantes: ordenarParticipantes(dados.pessoas, [...new Set(subitens.flatMap(s => s.participantes))]),
      criadoEm: editando ? item.criadoEm : (item.criadoEm || new Date().toISOString()),
      atualizadoEm: new Date().toISOString()
    };
    if (item.id) salvar.id = item.id;
    for (const k of ['nfceChave', 'nfceLoja', 'nfceNumero']) if (item[k]) salvar[k] = item[k];
    const depois = aplicarAnexos(salvar, anexos);
    fecharModal();
    store.salvarItem(salvar).then(depois).catch(falhou);
    toast(editando ? 'Compra atualizada' : 'Compra adicionada');
  });

  $('#folha').querySelector('[data-acao="excluir-compra"]')?.addEventListener('click', () => {
    if (!confirm(`Excluir a compra "${item.nome}" com ${subs.length} ${subs.length === 1 ? 'item' : 'itens'}?`)) return;
    fecharModal();
    store.excluirItem(item.id).catch(falhou);
    anexosDe(item).forEach(x => store.excluirAnexo(x.id).catch(() => {}));
    toast('Compra excluída');
  });

  desenhar();
}

function detalheNF(info = {}) {
  if (info.qtd == null && !info.conferir) return '';
  const partes = [];
  if (info.qtd != null) partes.push(`${fmtQtd(info.qtd)} ${esc(info.un || '')}${info.vUnit ? ` × ${brl(info.vUnit)}` : ''}`);
  if (info.desconto) partes.push(`desconto ${brl(info.desconto)}`);
  if (info.conferir) partes.push('<b>confira o valor</b>');
  return `<div class="detalhe-nf">${partes.join(' · ')}</div>`;
}

function abrirNovo() {
  abrirModal(`
    <h3>Adicionar</h3>
    <div class="opcoes-novo">
      <button class="opcao" data-acao="novo-item"><b>Item simples</b><span>Uma compra com um valor só (ex.: televisão)</span></button>
      <button class="opcao" data-acao="nova-compra"><b>Compra com vários itens</b><span>Digite os itens e marque quem divide cada um</span></button>
      <button class="opcao destaque-op" data-acao="ler-nota"><b>Ler nota fiscal</b><span>PDF da SEFAZ ou foto do cupom: os itens entram sozinhos</span></button>
    </div>
    <button class="btn sec" style="width:100%;margin-top:12px" data-acao="fechar">Cancelar</button>`);
}

function abrirLerNota() {
  abrirModal(`
    <h3>Ler nota fiscal</h3>
    <div id="nf-escolha">
      <label class="opcao destaque-op">
        <b>PDF da SEFAZ (recomendado)</b>
        <span>Leitura exata. Aponte a câmera para o QR code do cupom, abra a página da SEFAZ,
          toque em <i>Imprimir</i> › <i>Salvar como PDF</i> e escolha o arquivo aqui.</span>
        <input type="file" accept="application/pdf,.pdf" hidden data-nf>
      </label>
      <label class="opcao">
        <b>Foto do cupom</b>
        <span>Tire a foto com o cupom esticado e bem iluminado. A leitura pode ter erros nos nomes: confira antes de salvar.</span>
        <input type="file" accept="image/*" capture="environment" hidden data-nf>
      </label>
      <label class="opcao">
        <b>Escolher foto da galeria</b>
        <span>Uma foto do cupom já tirada.</span>
        <input type="file" accept="image/*" hidden data-nf>
      </label>
    </div>
    <div id="nf-progresso" hidden>
      <div id="nf-msg" class="sub">Lendo…</div>
      <div class="barra"><div id="nf-barra" style="width:5%"></div></div>
    </div>
    <div class="erro" id="erro" style="margin-top:10px"></div>
    <button class="btn sec" style="width:100%;margin-top:8px" data-acao="fechar">Cancelar</button>`);

  $('#folha').querySelectorAll('input[data-nf]').forEach(inp => inp.addEventListener('change', async () => {
    const arquivo = inp.files[0];
    if (!arquivo) return;
    $('#nf-escolha').hidden = true;
    $('#nf-progresso').hidden = false;
    $('#erro').textContent = '';
    const progresso = (msg, frac) => {
      if (!$('#nf-msg')) return;
      $('#nf-msg').textContent = msg;
      $('#nf-barra').style.width = Math.round(Math.max(0.05, frac) * 100) + '%';
    };
    try {
      const nota = await lerNota(arquivo, progresso);
      progresso('Preparando o anexo…', 1);
      const anexo = await prepararAnexo(arquivo).catch(() => null);
      if (!$('#nf-progresso')) return; // modal fechado no meio da leitura
      revisarNota(nota, anexo);
    } catch (e) {
      console.error(e);
      if (!$('#nf-escolha')) return;
      $('#nf-escolha').hidden = false;
      $('#nf-progresso').hidden = true;
      $('#erro').textContent = e?.message || String(e);
      inp.value = '';
    }
  }));
}

const LIMITE_ANEXO = 900000; // caracteres (o Firestore aceita até ~1 MB por documento)
function lerComoDataURL(arquivo) {
  return new Promise((ok, erro) => {
    const fr = new FileReader();
    fr.onload = () => ok(fr.result);
    fr.onerror = () => erro(fr.error);
    fr.readAsDataURL(arquivo);
  });
}
async function prepararAnexo(arquivo) {
  const ehPDF = arquivo.type === 'application/pdf' || /\.pdf$/i.test(arquivo.name);
  if (ehPDF) {
    const dados = await lerComoDataURL(arquivo);
    return dados.length <= LIMITE_ANEXO ? { tipo: 'pdf', nome: arquivo.name, dados } : null;
  }
  const { fotoParaAnexo } = await import('./nfce.js');
  for (const [larg, q] of [[1100, 0.6], [900, 0.5], [700, 0.45]]) {
    const dados = await fotoParaAnexo(arquivo, larg, q);
    if (dados.length <= LIMITE_ANEXO) return { tipo: 'imagem', nome: arquivo.name, dados };
  }
  return null;
}

function revisarNota(nota, anexo) {
  const todos = dados.pessoas.map(p => p.id);
  const ch = lerChave(nota.chave);
  if (nota.chave) {
    const repetida = dados.itens.find(i => i.nfceChave === nota.chave);
    if (repetida && !confirm(`Esta nota já foi lançada em ${dataBR(repetida.data)} como "${repetida.nome}". Lançar de novo mesmo assim?`)) {
      fecharModal();
      return;
    }
  }
  const loja = nomeLoja(nota.loja);
  const data = nota.data || hoje();
  const soma = nota.itens.reduce((t, i) => t + i.valor, 0);
  const avisos = [];
  avisos.push(nota.origem === 'pdf'
    ? `Lido do PDF da SEFAZ: <b>${nota.itens.length} ${nota.itens.length === 1 ? 'item' : 'itens'}</b>${nota.numero ? ` · NFC-e ${esc(nota.numero)}` : ''}.`
    : `Lido da foto: <b>${nota.itens.length} ${nota.itens.length === 1 ? 'item' : 'itens'}</b>. Confira nomes e valores antes de salvar.`);
  if (nota.desconto) avisos.push(`Desconto de ${brl(nota.desconto)} distribuído proporcionalmente entre os itens.`);
  if (nota.valorPago != null) {
    const dif = nota.valorPago - soma;
    avisos.push(Math.abs(dif) <= 1
      ? `<span class="pos">✓ A soma (${brl(soma)}) confere com o valor pago na nota.</span>`
      : `<span class="neg">A soma dos itens (${brl(soma)}) não confere com o valor pago na nota (${brl(nota.valorPago)}): diferença de ${brl(Math.abs(dif))}. Corrija os valores marcados.</span>`);
  }
  if (!anexo) avisos.push('O arquivo é grande demais para ser guardado como anexo; só os itens serão salvos.');
  const item = {
    nome: `${loja} ${dataBR(data).slice(0, 5)}`, data, categoria: 'Mercado', pagador: eu || 'p1',
    participantes: todos, obs: '',
    nfceChave: nota.chave || '', nfceLoja: nota.loja || '', nfceNumero: nota.numero || ch?.numero || '',
    subitens: nota.itens.map(i => ({ ...i, participantes: todos }))
  };
  abrirCompra(item, { titulo: 'Revisar nota fiscal', aviso: avisos.map(t => `<div>${t}</div>`).join(''), anexo });
}

async function verAnexo(id) {
  toast('Abrindo o anexo…');
  try {
    const a = await store.lerAnexo(id);
    if (!a) return toast('Anexo não encontrado');
    const blob = await (await fetch(a.dados)).blob();
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) {
      if (a.tipo === 'imagem') {
        abrirModal(`<h3>Nota anexada</h3><img src="${a.dados}" alt="Foto da nota" style="width:100%;border-radius:10px">
          <button class="btn sec" style="width:100%;margin-top:12px" data-acao="fechar">Fechar</button>`);
      } else {
        const link = Object.assign(document.createElement('a'), { href: url, download: a.nome || 'nota.pdf' });
        document.body.appendChild(link); link.click(); link.remove();
      }
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { falhou(e); }
}

function abrirPagarConta(conta, mes) {
  const valor = conta.valorPrevisto || null;
  abrirItem({
    nome: `${conta.nome} (${mesCurto(mes)})`, valor, data: hoje(), categoria: conta.categoria || 'Contas',
    pagador: conta.pagadorPadrao || eu || 'p1', participantes: conta.participantes?.length ? conta.participantes : dados.pessoas.map(p => p.id),
    obs: '', contaId: conta.id, competencia: mes, anexos: conta.anexosMes?.[mes] || []
  }, `Pagar ${esc(conta.nome)}`,
  `Competência ${mesCurto(mes)} · vencimento ${dataBR(vencimentoNoMes(conta, mes))}${valor ? '' : ' · confira o valor da fatura'}`);
}

function abrirAnexosConta(conta, mes) {
  abrirModal(`
    <h3>Anexos de ${esc(conta.nome)}</h3>
    <div class="sub" style="margin:-8px 0 12px">Competência ${mesCurto(mes)} · vencimento ${dataBR(vencimentoNoMes(conta, mes))}.
      Guarde aqui o boleto; ao marcar a conta como paga, os anexos passam para o pagamento.</div>
    <div class="anexo-campo" id="anexo-conta"></div>
    <div class="acoes">
      <button type="button" class="btn sec" data-acao="fechar">Cancelar</button>
      <button type="button" class="btn cresce" id="salvar-anexos-conta">Salvar</button>
    </div>`);
  const ctrl = campoAnexos($('#anexo-conta'), conta.anexosMes?.[mes] || [], 'conta');
  $('#salvar-anexos-conta').addEventListener('click', () => {
    const atual = dados.contas.find(c => c.id === conta.id) || conta;
    const holder = {};
    const depois = aplicarAnexos(holder, ctrl);
    const anexosMes = { ...(atual.anexosMes || {}) };
    if (holder.anexos?.length) anexosMes[mes] = holder.anexos; else delete anexosMes[mes];
    fecharModal();
    store.salvarConta({ ...atual, anexosMes }).then(depois).catch(falhou);
    toast('Anexos salvos');
  });
}

function abrirConta(conta) {
  const editando = !!conta;
  conta = conta || { nome: '', valorPrevisto: null, diaVencimento: 10, categoria: 'Contas', pagadorPadrao: '',
    participantes: dados.pessoas.map(p => p.id), inicio: mesMensal, fim: null, obs: '' };
  const v = conta.valorPrevisto ? (conta.valorPrevisto / 100).toFixed(2).replace('.', ',') : '';
  abrirModal(`
    <h3>${editando ? 'Editar conta mensal' : 'Nova conta mensal'}</h3>
    <form id="form-conta" novalidate>
      <label class="campo">Conta<input name="nome" required maxlength="40" placeholder="Ex.: Luz, Internet, Aluguel" value="${esc(conta.nome)}"></label>
      <div class="dupla">
        <label class="campo">Valor previsto (R$)<input name="valor" inputmode="decimal" placeholder="varia" value="${v}"></label>
        <label class="campo">Dia do vencimento<input name="dia" type="number" inputmode="numeric" min="1" max="31" value="${esc(conta.diaVencimento)}"></label>
      </div>
      <div class="sub" style="margin:-6px 0 12px">Se o valor muda todo mês (luz, água), deixe em branco: você digita o valor real ao pagar.</div>
      <div class="dupla">
        <label class="campo">Categoria<select name="categoria">
          ${CATEGORIAS.map(c => `<option ${c === conta.categoria ? 'selected' : ''}>${c}</option>`).join('')}
        </select></label>
        <label class="campo">Começa em<input name="inicio" type="month" value="${esc(conta.inicio || mesMensal)}"></label>
      </div>
      <fieldset><legend>Quem costuma pagar? <span class="sub">(opcional)</span></legend>
        <div class="seg">${dados.pessoas.map(p => {
          const id = `pp-${p.id}`;
          return `<input type="radio" name="pagadorPadrao" id="${id}" value="${p.id}" ${p.id === conta.pagadorPadrao ? 'checked' : ''}><label for="${id}">${esc(p.nome)}</label>`;
        }).join('')}</div></fieldset>
      <fieldset><legend>Dividir com</legend>${seg('part', null, 'checkbox', conta.participantes || [])}</fieldset>
      <label class="campo">Observação (opcional)<input name="obs" maxlength="120" placeholder="Ex.: débito automático, código do cliente" value="${esc(conta.obs || '')}"></label>
      ${editando ? `<div class="sub" style="margin-bottom:10px">${conta.fim
        ? `Encerrada: aparece até <b>${mesCurto(conta.fim)}</b>. <button type="button" class="link" data-acao="reativar-conta">Reativar</button>`
        : `Repete todo mês desde ${mesCurto(conta.inicio)}. <button type="button" class="link" data-acao="encerrar-conta">Encerrar após ${mesCurto(mesMensal)}</button>`}</div>` : ''}
      <div class="erro" id="erro"></div>
      <div class="acoes">
        ${editando ? `<button type="button" class="btn perigo" data-acao="excluir-conta">Excluir</button>` : ''}
        <button type="button" class="btn sec" data-acao="fechar">Cancelar</button>
        <button type="submit" class="btn cresce">Salvar</button>
      </div>
    </form>`);

  const form = $('#form-conta');
  const ler = () => {
    const fd = new FormData(form);
    const txtValor = fd.get('valor').trim();
    return {
      nome: fd.get('nome').trim(),
      valorPrevisto: txtValor ? parseValor(txtValor) : 0,
      diaVencimento: parseInt(fd.get('dia'), 10),
      categoria: fd.get('categoria'),
      inicio: fd.get('inicio') || mesMensal,
      pagadorPadrao: fd.get('pagadorPadrao') || '',
      participantes: ordenarParticipantes(dados.pessoas, fd.getAll('part')),
      obs: fd.get('obs').trim()
    };
  };
  const gravar = (extra = {}) => {
    const v = { ...ler(), ...extra };
    const erro = msg => { $('#erro').textContent = msg; return false; };
    if (!v.nome) return erro('Informe o nome da conta.');
    if (Number.isNaN(v.valorPrevisto) || v.valorPrevisto < 0) return erro('Valor previsto inválido.');
    if (!(v.diaVencimento >= 1 && v.diaVencimento <= 31)) return erro('O dia do vencimento deve ser de 1 a 31.');
    if (!v.participantes.length) return erro('Escolha com quem dividir.');
    if (!/^\d{4}-\d{2}$/.test(v.inicio)) return erro('Mês de início inválido.');
    const salvar = { ...v, fim: 'fim' in extra ? extra.fim : (conta.fim || null) };
    if (salvar.fim && salvar.fim < salvar.inicio) return erro('A conta não pode terminar antes de começar.');
    if (editando) { salvar.id = conta.id; salvar.criadoEm = conta.criadoEm; }
    else salvar.criadoEm = new Date().toISOString();
    const atual = editando && dados.contas.find(c => c.id === conta.id);
    if (atual?.anexosMes) salvar.anexosMes = atual.anexosMes;
    fecharModal();
    store.salvarConta(salvar).catch(falhou);
    return true;
  };
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (gravar()) toast(editando ? 'Conta atualizada' : 'Conta cadastrada');
  });
  const f = $('#folha');
  f.querySelector('[data-acao="encerrar-conta"]')?.addEventListener('click', () => {
    if (confirm(`Encerrar "${conta.nome}"? Ela deixa de aparecer a partir de ${mesCurto(somarMes(mesMensal, 1))}. O histórico de pagamentos é mantido.`)
      && gravar({ fim: mesMensal })) toast('Conta encerrada');
  });
  f.querySelector('[data-acao="reativar-conta"]')?.addEventListener('click', () => {
    if (gravar({ fim: null })) toast('Conta reativada');
  });
  f.querySelector('[data-acao="excluir-conta"]')?.addEventListener('click', () => {
    const pagos = dados.itens.filter(i => i.contaId === conta.id).length;
    const msg = pagos
      ? `Excluir "${conta.nome}"? Os ${pagos} pagamento(s) já registrados continuam na lista de itens. Se só não quer mais que ela repita, use "Encerrar".`
      : `Excluir "${conta.nome}"?`;
    const pendentes = Object.values(conta.anexosMes || {}).flat();
    if (!confirm(msg + (pendentes.length ? (pendentes.length === 1 ? ' O anexo de um mês ainda não pago também será apagado.' : ` Os ${pendentes.length} anexos de meses ainda não pagos também serão apagados.`) : ''))) return;
    fecharModal();
    store.excluirConta(conta.id).catch(falhou);
    pendentes.forEach(x => store.excluirAnexo(x.id).catch(() => {}));
    toast('Conta excluída');
  });
}

function abrirPagamento(pg) {
  const editando = !!pg?.id;
  pg = { de: eu || 'p1', para: dados.pessoas.find(p => p.id !== (eu || 'p1')).id, valor: null, data: hoje(), obs: '', ...pg };
  abrirModal(`
    <h3>${editando ? 'Editar acerto' : 'Registrar pagamento'}</h3>
    <form id="form-pag" novalidate>
      <fieldset><legend>Quem pagou?</legend>${seg('de', pg.de)}</fieldset>
      <fieldset><legend>Para quem?</legend>${seg('para', pg.para)}</fieldset>
      <div class="dupla">
        <label class="campo">Valor (R$)<input name="valor" inputmode="decimal" placeholder="0,00" value="${pg.valor != null ? (pg.valor / 100).toFixed(2).replace('.', ',') : ''}"></label>
        <label class="campo">Data<input type="date" name="data" value="${esc(pg.data)}"></label>
      </div>
      <label class="campo">Observação (opcional)<input name="obs" maxlength="120" placeholder="Ex.: Pix" value="${esc(pg.obs || '')}"></label>
      <div class="erro" id="erro"></div>
      <div class="acoes">
        ${editando ? `<button type="button" class="btn perigo" data-acao="excluir-pag">Excluir</button>` : ''}
        <button type="button" class="btn sec" data-acao="fechar">Cancelar</button>
        <button type="submit" class="btn cresce">Salvar</button>
      </div>
    </form>`);
  const form = $('#form-pag');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(form);
    const v = { de: fd.get('de'), para: fd.get('para'), valor: parseValor(fd.get('valor')),
      data: fd.get('data') || hoje(), obs: fd.get('obs').trim() };
    if (v.de === v.para) return ($('#erro').textContent = 'Quem pagou e quem recebeu precisam ser pessoas diferentes.');
    if (!(v.valor > 0)) return ($('#erro').textContent = 'Informe um valor válido.');
    if (editando) { v.id = pg.id; v.criadoEm = pg.criadoEm; } else v.criadoEm = new Date().toISOString();
    fecharModal();
    store.salvarPagamento(v).catch(falhou);
    toast('Pagamento registrado');
  });
  $('#folha').querySelector('[data-acao="excluir-pag"]')?.addEventListener('click', () => {
    if (!confirm('Excluir este acerto?')) return;
    fecharModal();
    store.excluirPagamento(pg.id).catch(falhou);
    toast('Acerto excluído');
  });
}

// ---------------------------------------------------------------------------
// Exportação / backup
// ---------------------------------------------------------------------------
function baixar(nomeArq, conteudo, tipo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = Object.assign(document.createElement('a'), { href: url, download: nomeArq });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportarCSV() {
  const c = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const v = n => (n / 100).toFixed(2).replace('.', ',');
  const linhas = [['Tipo', 'Data', 'Descrição', 'Categoria', 'Valor', 'Pago por', 'Dividido entre', 'Para', 'Observação'].map(c).join(';')];
  for (const i of [...dados.itens].sort(porData)) {
    const composta = i.subitens?.length;
    linhas.push([composta ? 'Compra' : 'Item', dataBR(i.data), i.nome, i.categoria, v(i.valor), nome(i.pagador),
      composta ? 'ver itens abaixo' : ordenarParticipantes(dados.pessoas, i.participantes).map(nome).join(', '), '', i.obs].map(c).join(';'));
    for (const s of i.subitens || [])
      linhas.push(['  Item da compra', dataBR(i.data), s.nome, i.categoria, v(s.valor), nome(i.pagador),
        ordenarParticipantes(dados.pessoas, s.participantes).map(nome).join(', '), '', ''].map(c).join(';'));
  }
  for (const p of [...dados.pagamentos].sort(porData))
    linhas.push(['Acerto', dataBR(p.data), '', '', v(p.valor), nome(p.de), '', nome(p.para), p.obs].map(c).join(';'));
  baixar(`gastos-da-casa-${hoje()}.csv`, '﻿' + linhas.join('\r\n'), 'text/csv;charset=utf-8');
}

async function fazerBackup() {
  toast('Preparando o backup com as notas anexadas…');
  let anexos = [];
  try { anexos = await store.listarAnexos(); }
  catch (e) { console.error(e); if (!confirm('Não consegui baixar as notas anexadas (' + (e?.message || e) + '). Fazer backup só dos lançamentos?')) return; }
  const copia = { versao: 4, geradoEm: new Date().toISOString(), pessoas: dados.pessoas, itens: dados.itens,
    pagamentos: dados.pagamentos, contas: dados.contas, lista: dados.lista, anexos };
  baixar(`backup-gastos-da-casa-${hoje()}.json`, JSON.stringify(copia), 'application/json');
  toast(`Backup salvo: ${dados.itens.length} itens, ${dados.contas.length} contas, ${anexos.length} notas`);
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------
$('#abas').addEventListener('click', e => {
  const b = e.target.closest('button[data-aba]');
  if (!b) return;
  aba = b.dataset.aba;
  render();
  window.scrollTo(0, 0);
});

$('#fab').addEventListener('click', () =>
  aba === 'pagamentos' ? abrirPagamento() : aba === 'mensal' ? abrirConta() : abrirNovo());

document.addEventListener('click', e => {
  const el = e.target.closest('[data-acao]');
  if (!el) return;
  const { acao, id } = el.dataset;
  switch (acao) {
    case 'fechar': fecharModal(); break;
    case 'novo-item': abrirItem(); break;
    case 'nova-compra': abrirCompra(); break;
    case 'ler-nota': abrirLerNota(); break;
    case 'ver-anexo': verAnexo(id); break;
    case 'filtro': filtro = id; render(); break;
    case 'mes': {
      const d = Number(el.dataset.delta);
      mesMensal = d === 0 ? mesAtual() : somarMes(mesMensal, d);
      render(); break;
    }
    case 'pagar-conta': {
      const conta = dados.contas.find(c => c.id === id);
      if (conta) abrirPagarConta(conta, el.dataset.mes);
      break;
    }
    case 'editar-conta': abrirConta(dados.contas.find(c => c.id === id)); break;
    case 'lista-marcar': marcarComprado(id); break;
    case 'lista-remover': fecharModal(); removerDaLista([id]); break;
    case 'lista-editar': { const x = dados.lista.find(i => i.id === id); if (x) abrirItemLista(x); break; }
    case 'lista-limpar': removerDaLista(dados.lista.filter(x => x.comprado).map(x => x.id)); break;
    case 'anexos-conta': {
      const conta = dados.contas.find(c => c.id === id);
      if (conta) abrirAnexosConta(conta, el.dataset.mes);
      break;
    }
    case 'editar-item': {
      const it = dados.itens.find(i => i.id === id);
      if (it?.subitens?.length) abrirCompra(it); else if (it) abrirItem(it);
      break;
    }
    case 'editar-pagamento': abrirPagamento(dados.pagamentos.find(p => p.id === id)); break;
    case 'quitar': abrirPagamento({ de: el.dataset.de, para: el.dataset.para, valor: Number(el.dataset.valor) }); break;
    case 'sou':
      eu = id; ls.set('casa-gastos-eu', eu);
      delete $('#folha').dataset.travado; fecharModal(); render(); break;
    case 'exportar-csv': exportarCSV(); break;
    case 'exportar-json': fazerBackup(); break;
    case 'trocar-senha': abrirTrocarSenha(); break;
    case 'sair':
      if (!confirm('Sair deste aparelho? Os dados guardados nele são apagados e será preciso digitar a senha da casa de novo.')) break;
      store.sair().finally(() => location.reload());
      break;
    case 'importar-json': $('#arquivo-json').click(); break;
  }
});

document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset?.acao === 'simplificar') {
    simplificar = el.checked; ls.set('casa-gastos-simplificar', simplificar ? '1' : '0'); render();
  } else if (el.dataset?.acao === 'eu') {
    eu = el.value; ls.set('casa-gastos-eu', eu); toast(`Você é ${nome(eu)} neste aparelho`);
  } else if (el.id === 'arquivo-json' && el.files[0]) {
    try {
      const json = JSON.parse(await el.files[0].text());
      if (!Array.isArray(json.itens)) throw new Error('arquivo não parece um backup deste app');
      if (!json.pessoas && json.casa?.pessoas) json.pessoas = json.casa.pessoas; // cópia direta do banco
      if (!confirm(`Restaurar ${json.itens.length} itens, ${(json.pagamentos || []).length} acertos, ${(json.contas || []).length} contas e ${(json.anexos || []).length} notas? Nada é apagado; registros com o mesmo ID são substituídos pela versão do backup.`)) return;
      await store.importar(json);
      toast('Backup restaurado');
    } catch (err) { toast('Não foi possível restaurar: ' + err.message); }
    el.value = '';
  }
});

document.addEventListener('submit', e => {
  if (e.target.id === 'form-lista') { e.preventDefault(); adicionarNaLista(e.target); return; }
  if (e.target.id !== 'form-nomes') return;
  e.preventDefault();
  const fd = new FormData(e.target);
  const pessoas = dados.pessoas.map(p => ({ id: p.id, nome: (fd.get(p.id) || '').trim() || p.nome }));
  store.salvarPessoas(pessoas).catch(falhou);
  toast('Nomes salvos');
});

function atualizarSync(estado) {
  const el = $('#sync');
  if (store.tipo === 'local') { el.className = 'sync'; el.textContent = 'Modo local'; return; }
  if (estado.pendente || !navigator.onLine) { el.className = 'sync pend'; el.textContent = 'Offline · pendente'; }
  else { el.className = 'sync ok'; el.textContent = 'Sincronizado'; }
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------
// Tela de senha (aparece só na primeira vez em cada aparelho)
function pedirSenha(entrar) {
  $('#tela').innerHTML = '';
  $('#abas').hidden = true;
  $('#fab').hidden = true;
  abrirModal(`
    <div class="login">
      <img src="icons/icon-192.png" alt="" width="64" height="64">
      <h3>Gastos da Casa</h3>
      <div class="sub">Digite a senha da casa para acessar. Este aparelho continua conectado depois.</div>
      <form id="form-login" autocomplete="on">
        <input type="text" name="username" autocomplete="username" value="casa" hidden>
        <label class="campo">Senha<input type="password" name="senha" autocomplete="current-password" required autofocus></label>
        <div class="erro" id="erro"></div>
        <button class="btn" style="width:100%" type="submit">Entrar</button>
      </form>
    </div>`, f => { f.dataset.travado = '1'; });
  $('#form-login').addEventListener('submit', async e => {
    e.preventDefault();
    const botao = e.target.querySelector('button');
    const senha = new FormData(e.target).get('senha');
    if (!senha) return;
    botao.disabled = true; botao.textContent = 'Entrando…';
    $('#erro').textContent = '';
    try {
      await entrar(senha);
      delete $('#folha').dataset.travado;
      fecharModal();
      $('#abas').hidden = false;
      $('#tela').innerHTML = '<div class="vazio">Carregando…</div>';
    } catch (err) {
      console.error(err);
      $('#erro').textContent = mensagemErroLogin(err);
      botao.disabled = false; botao.textContent = 'Entrar';
    }
  });
}

function abrirTrocarSenha() {
  abrirModal(`
    <h3>Trocar a senha da casa</h3>
    <div class="sub" style="margin:-8px 0 12px">Depois da troca, os outros aparelhos vão pedir a senha nova (use isso também se um celular for perdido).</div>
    <form id="form-senha" novalidate>
      <input type="text" name="username" autocomplete="username" value="casa" hidden>
      <label class="campo">Senha atual<input type="password" name="atual" autocomplete="current-password" required></label>
      <label class="campo">Nova senha (mínimo 8 caracteres)<input type="password" name="nova" autocomplete="new-password" minlength="8" required></label>
      <label class="campo">Repita a nova senha<input type="password" name="nova2" autocomplete="new-password" required></label>
      <div class="erro" id="erro"></div>
      <div class="acoes">
        <button type="button" class="btn sec" data-acao="fechar">Cancelar</button>
        <button type="submit" class="btn cresce">Trocar senha</button>
      </div>
    </form>`);
  $('#form-senha').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const erro = m => { $('#erro').textContent = m; };
    if ((fd.get('nova') || '').length < 8) return erro('A nova senha precisa ter pelo menos 8 caracteres.');
    if (fd.get('nova') !== fd.get('nova2')) return erro('As senhas novas não são iguais.');
    try {
      await store.trocarSenha(fd.get('atual'), fd.get('nova'));
      fecharModal();
      toast('Senha trocada. Avise os outros moradores.');
    } catch (err) { erro(/weak-password/.test(err?.code) ? 'Senha fraca demais.' : mensagemErroLogin(err)); }
  });
}

(async () => {
  try {
    store = await criarStore({ pedirSenha });
  } catch (err) {
    console.error(err);
    $('#tela').innerHTML = `<div class="card"><b>Não foi possível conectar ao Firebase.</b>
      <div class="sub" style="margin-top:6px">${esc(err.message || err)}</div>
      <div class="sub" style="margin-top:6px">Confira o <code>config.js</code> e sua conexão com a internet.</div></div>`;
    return;
  }
  store.subscribe(estado => {
    dados = { pessoas: estado.pessoas, itens: estado.itens || [], pagamentos: estado.pagamentos || [], contas: estado.contas || [], lista: estado.lista || [] };
    carregado = true;
    atualizarSync(estado);
    render();
  }, err => {
    console.error(err);
    toast('Erro de sincronização: ' + err.message);
  });
  window.addEventListener('online', () => render());
  window.addEventListener('offline', () => atualizarSync({ pendente: true }));
})();
