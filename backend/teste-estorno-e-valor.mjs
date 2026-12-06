// O ESTORNO TIRA O CARD DE PAGOS, O PAGO DA PLATAFORMA NAO SE DESFAZ PELO PAGAMENTO, O DESCONTO QUE
// FECHA A CONTA E O VALOR DE PEDIDO PAGO (06/12/2026, achados da varredura). Roda o worker inteiro (bundle
// do wrangler) contra um D1 de mentira e prova:
//
//  1) estorno do pagamento do link (cancelada_reembolsada): o card sai de Pagos pra etapa de antes, perde a
//     data do pagamento (e a origem "plataforma"), e o pedido da PayLog deixa de estar PAID em five_orders;
//  2) pedido pago confirmado pela plataforma: mandar so `spg: Pendente` (sem coluna) e recusado com 409; levar
//     pra uma coluna de perda continua livre;
//  3) a direcao muda o valor pra 350 num pedido com R$ 350 em parcelas: vira Pago, vai pra Pagos, com a data da
//     ultima parcela; a troca do valor fica no historico;
//  4) o vendedor dono nao muda o valor de pedido ja pago (volta em `negados`), mas muda o de pedido aberto.
//
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-estorno-e-valor.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [bundle] = process.argv.slice(2);
if (!bundle) { console.error('uso: node teste-estorno-e-valor.mjs <bundle>/worker.js'); process.exit(2); }
const schema = JSON.parse(readFileSync(new URL('./teste-pedido-refeito-schema.json', import.meta.url), 'utf8'));
const sq = new DatabaseSync(':memory:');
for (const o of schema) { try { sq.exec(o.sql); } catch (_) {} }
const conv = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
function stmt(sql, args = []) {
  return {
    __sql: sql,
    bind: (...a) => stmt(sql, a.map(conv)),
    first: async (col) => { const r = sq.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null; },
    all: async () => ({ results: sq.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    run: async () => { const r = sq.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  };
}
const DB = {
  prepare: (sql) => stmt(sql),
  batch: async (l) => { const out = []; for (const s of (l || [])) out.push(/^\s*SELECT/i.test(String(s.__sql || '')) ? await s.all() : await s.run()); return out; },
  exec: async (s) => sq.exec(s),
};
globalThis.fetch = async (u) => { throw new Error('rede bloqueada no teste: ' + String(u).slice(0, 60)); };
const _log = console.log;
console.log = () => {};

let ok = 0;
const falhas = [];
const vale = (nome, certo, detalhe) => {
  if (certo) { ok += 1; _log('  OK      ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
  else { falhas.push(nome); _log('  FALHOU  ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
};

const agoraS = Math.floor(Date.now() / 1000);
const usuarios = [['dir', 'Diretor', 'diretor'], ['kev', 'Kevin Marques', 'atendente'], ['bry', 'Bryan Amorim', 'cobrador']];
for (const [id, nome, role] of usuarios) sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run(id, id, 'x', nome, nome.slice(0, 2).toUpperCase(), role);
const TK = { dir: 'd'.repeat(64), bry: 'c'.repeat(64), kev: 'e'.repeat(64) };
for (const k of Object.keys(TK)) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[k], k, agoraS + 86400);
try { sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)'); } catch (_) {}
sq.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run('payt_token', 'chave-de-teste');

const p2 = (n) => String(n).padStart(2, '0');
const dataBr = (diasAtras) => { const d = new Date(Date.now() - diasAtras * 86400000 - 3 * 3600000); return p2(d.getUTCDate()) + '/' + p2(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear(); };
const idMs = (dias) => String(Date.now() - dias * 86400000);
const A = idMs(10), B = idMs(11), C = idMs(12), D = idMs(13), E = idMs(14);
const base = (n) => ({ col: 'Cobrança', spg: 'Pendente', at: 'kev', cob: 'bry', vl: 497, five_id: 'PL-ORD' + n, cpf: '0000000000' + n, wa: '3197777000' + n });
const estado = {
  leads: [
    // pago pelo link, card em Pago, veio de Cobranca
    { id: A, nome: 'Ana Estorno', ...base(1), col: 'Pago', spg: 'Pago', pago_link: agoraS - 5 * 86400, pago_ts: (agoraS - 5 * 86400) * 1000, pago_ts_fonte: 'plataforma',
      hist: [{ from: 'Entregues', to: 'Cobrança', who: 'five', time: dataBr(7) + ' 10:00' }, { from: 'Cobrança', to: 'Pago', who: 'payt', time: dataBr(5) + ' 10:00', note: 'pago pelo link: o card vai pra Pago' }] },
    // pago confirmado pela plataforma: ninguem desfaz so pelo pagamento
    { id: B, nome: 'Bia Plataforma', ...base(2), col: 'Pagos', spg: 'Pago', pago_ts: (agoraS - 3 * 86400) * 1000, pago_ts_fonte: 'plataforma' },
    // parcelas de 350 num pedido de 497: a direcao combina o desconto
    { id: C, nome: 'Caio Desconto', ...base(3), spg: 'Parcial',
      pagamentos: [{ ts: agoraS - 4 * 86400, data: dataBr(4), valor: 200, who: 'bry' }, { ts: agoraS - 2 * 86400, data: dataBr(2), valor: 150, who: 'bry' }] },
    // pago na mao (dash): o vendedor dono nao muda o valor depois
    { id: D, nome: 'Duda Paga', ...base(4), col: 'Pagos', spg: 'Pago', pago_ts: (agoraS - 2 * 86400) * 1000, pago_ts_fonte: 'dash' },
    // ainda nao pago: o vendedor dono pode mudar o valor combinado
    { id: E, nome: 'Edu Negociando', ...base(5) },
  ],
};
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado));

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};'; }).join(' '));
const copia = bundle.replace(/\.js$/, '') + '-teste-estorno-valor.mjs';
writeFileSync(copia, fonte);
const worker = (await import(pathToFileURL(copia).href)).default;
const env = { DB, ARQ_SEGREDO: 'segredo-de-teste' };
const ctx = { waitUntil: (p) => { if (p && p.catch) p.catch(() => {}); } };
const chama = async (tk, path, body) => {
  const h = {};
  if (tk) h.authorization = 'Bearer ' + tk;
  if (body) h['content-type'] = 'application/json';
  h['x-sw-maquina'] = 'm1'; h['x-sw-versao'] = '1.26.25';
  const r = await worker.fetch(new Request('https://x' + path, { method: body ? 'POST' : 'GET', headers: h, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  let d = {};
  try { d = await r.clone().json(); } catch (_) { d = {}; }
  return { st: r.status, d };
};
// O aviso da Payt no formato real (boleto: sem price_without_installments, total em centavos).
const nowPayt = () => { const d = new Date(Date.now() - 3 * 3600000); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':00'; };
const payt = (leadId, n, centavos, tid, status = 'paid') => chama('', '/webhook/payt/chave-de-teste', {
  type: 'order', status, transaction_id: tid, seller_id: 's1', test: false,
  customer: { name: 'Cliente ' + n, doc: '0000000000' + n, phone: '553197777000' + n },
  product: { name: '4 Meses - GlicoSix', price: 49700 },
  link: { title: 'GlicoSix', sources: { utm_content: 'ped' + leadId }, query_params: {} },
  transaction: { payment_method: 'boleto', payment_status: status, total_price: centavos, paid_at: nowPayt() },
  commission: [],
});
const ler = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data);
const lead = (id) => (ler().leads || []).find((l) => String(l.id) === String(id));
const soma = (l) => (l.pagamentos || []).reduce((s, p) => s + (Number(p.valor) || 0), 0);
const notas = (l, re) => (l.hist || []).filter((h) => re.test(String(h.note || ''))).length;


const linhaPL = (n) => sq.prepare("INSERT INTO five_orders (order_id, charge_status, charge_paid_ts, charge_method, charge_amount, created_at, updated_at) VALUES (?, 'PAID', ?, 'credit_card', 497, ?, ?)").run('PL-ORD' + n, agoraS - 5 * 86400, agoraS - 9 * 86400, agoraS - 5 * 86400);
linhaPL(1);
const estornoPayt = (leadId, n, tid) => chama('', '/webhook/payt/chave-de-teste', {
  type: 'order', status: 'refunded', transaction_id: tid, seller_id: 's1', test: false,
  customer: { name: 'Cliente ' + n, doc: '0000000000' + n, phone: '553197777000' + n },
  product: { name: '4 Meses - GlicoSix', price: 49700 },
  link: { title: 'GlicoSix', sources: { utm_content: 'ped' + leadId }, query_params: {} },
  transaction: { payment_method: 'credit_card', payment_status: 'refunded', total_price: 49700, paid_at: nowPayt() },
  commission: [],
});

_log('\n1) ESTORNO DO CARTAO PAGO PELO LINK\n');
let r = await estornoPayt(A, 1, 'TXA9');
let l = lead(A);
vale('o aviso entra', r.st === 200, r.st + ' ' + JSON.stringify(r.d).slice(0, 120));
vale('deixa de ser pago', l.spg !== 'Pago' && !l.pago_link, l.spg + ' link=' + l.pago_link);
vale('o card sai de Pagos e volta pra Cobranca', l.col === 'Cobrança', l.col);
vale('sem data de pagamento e sem a origem plataforma', !l.pago_ts && !l.pago_ts_fonte, l.pago_ts + ' ' + l.pago_ts_fonte);
vale('o historico diz que saiu de Pagos', notas(l, /estornado na Payt.*saiu de Pagos/) === 1, JSON.stringify((l.hist || []).slice(-1)));
const fo1 = sq.prepare("SELECT charge_status, charge_paid_ts FROM five_orders WHERE order_id='PL-ORD1'").get();
vale('o pedido da PayLog deixa de estar PAID', fo1 && fo1.charge_status == null && fo1.charge_paid_ts == null, JSON.stringify(fo1));
r = await chama(TK.bry, '/api/lead/' + A, { patch: { col: 'Pagos', spg: 'Pago', antes: { spg: l.spg, col: l.col } } });
l = lead(A);
vale('a equipe consegue marcar pago de novo depois (o cliente pagou de outro jeito)', r.st === 200 && l.spg === 'Pago' && l.col === 'Pagos', r.st + ' ' + l.spg + ' ' + l.col);

_log('\n2) PAGO DA PLATAFORMA NAO SE DESFAZ SO PELO PAGAMENTO\n');
r = await chama(TK.bry, '/api/lead/' + B, { patch: { spg: 'Pendente', antes: { spg: 'Pago', col: 'Pagos' } } });
l = lead(B);
vale('spg Pendente sem coluna: recusado', r.st === 409 && l.spg === 'Pago', r.st + ' ' + l.spg);
r = await chama(TK.bry, '/api/lead/' + B, { patch: { spg: 'Parcial', pagamento_add: { valor: 100 }, antes: { spg: 'Pago', col: 'Pagos' } } });
l = lead(B);
vale('virar Parcial: recusado', r.st === 409 && l.spg === 'Pago' && !(l.pagamentos || []).length, r.st + ' ' + l.spg);
r = await chama(TK.bry, '/api/lead/' + B, { patch: { col: 'Roubos', spg: 'Pendente', antes: { spg: 'Pago', col: 'Pagos' } } });
l = lead(B);
vale('levar pra uma coluna de perda continua livre', r.st === 200 && l.col === 'Roubos', r.st + ' ' + l.col + ' ' + JSON.stringify(r.d).slice(0, 100));

_log('\n3) O DESCONTO QUE FECHA A CONTA\n');
r = await chama(TK.dir, '/api/lead/' + C, { patch: { valor_neg: 350, antes: { spg: 'Parcial', col: 'Cobrança' } } });
l = lead(C);
vale('grava', r.st === 200 && Number(l.valor_neg) === 350, r.st + ' ' + l.valor_neg);
vale('vira Pago e vai pra Pagos', l.spg === 'Pago' && l.col === 'Pagos', l.spg + ' ' + l.col);
const ultMs = (agoraS - 2 * 86400) * 1000;
vale('o pago vale no dia da ultima parcela', Math.abs((Number(l.pago_ts) || 0) - ultMs) < 1000, l.pago_ts + ' vs ' + ultMs);
vale('nenhuma parcela inventada', (l.pagamentos || []).length === 2 && soma(l) === 350, JSON.stringify(l.pagamentos));
vale('a troca do valor fica no historico', notas(l, /valor do pedido: o valor do kit -> R\$ 350,00/) === 1, JSON.stringify((l.hist || []).slice(-2)));

_log('\n4) O VALOR DE PEDIDO PAGO\n');
r = await chama(TK.kev, '/api/lead/' + D, { patch: { valor_neg: 300 } });
l = lead(D);
vale('o vendedor dono nao muda o valor de pedido pago', !(Number(l.valor_neg) > 0) && Array.isArray(r.d.negados) && r.d.negados.includes('valor_neg'), r.st + ' ' + JSON.stringify(r.d).slice(0, 120));
r = await chama(TK.kev, '/api/lead/' + D, { patch: { valor_neg: '', obs: 'endereco conferido' } });
l = lead(D);
vale('o formulario inteiro com o mesmo valor nao e recusa', r.st === 200 && !(r.d.negados || []).includes('valor_neg') && l.obs === 'endereco conferido', r.st + ' ' + JSON.stringify(r.d).slice(0, 120));
r = await chama(TK.kev, '/api/lead/' + E, { patch: { valor_neg: 400 } });
l = lead(E);
vale('mas muda o de pedido aberto', r.st === 200 && Number(l.valor_neg) === 400 && l.spg !== 'Pago', r.st + ' ' + l.valor_neg + ' ' + l.spg);
r = await chama(TK.dir, '/api/lead/' + D, { patch: { valor_neg: 450 } });
l = lead(D);
vale('a direcao muda o valor de pedido pago', r.st === 200 && Number(l.valor_neg) === 450, r.st + ' ' + l.valor_neg);

console.log = _log;
console.log('\n' + ok + ' ok, ' + falhas.length + ' falharam');
if (falhas.length) { console.log('falhas: ' + falhas.join(' | ')); process.exit(1); }
