// PAGO E PARTE PAGA NAO FICAM EM ROUBOS (30/11/2026, queixa dos cobradores via Bruno: "diversos
// pedidos que foram pagos e cairam em roubos"). Duas metades:
//
//  A) a regra pura (_seguraDecisaoDaEquipe, tirada do worker de verdade): o 'furtado' que a PayLog
//     manda sozinha nao leva pra perda o pedido com PARTE PAGA; sem pagamento nenhum continua indo;
//  B) o worker inteiro (bundle do wrangler) contra um D1 de mentira, com o aviso da Payt no formato
//     real: pedido em Roubos pago inteiro pelo link vai pra Pagos; em Frustrados tambem (regra do
//     Bruno, 30/11 a noite); parte que fecha a conta de um pedido em Roubos tambem vai; parte que NAO
//     fecha nao mexe na coluna; pedido em Cobranca segue indo pra Pago como sempre.
//
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-pago-sai-de-roubos.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [bundle] = process.argv.slice(2);
if (!bundle) { console.error('uso: node teste-pago-sai-de-roubos.mjs <bundle>/worker.js'); process.exit(2); }

let ok = 0;
const falhas = [];
const _log = console.log;
const vale = (nome, certo, detalhe) => {
  if (certo) { ok += 1; _log('  OK      ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
  else { falhas.push(nome); _log('  FALHOU  ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
};

// ── A) A REGRA PURA ──────────────────────────────────────────────────────────────────────────────
// Sai do PROPRIO bundle (o que vai pro ar), nao de uma copia escrita aqui.
const src = readFileSync(bundle, 'utf8').replace(/\r\n/g, '\n');
const pega = (ini, fim) => {
  const i = src.indexOf(ini);
  if (i < 0) throw new Error('nao achei: ' + ini);
  const j = src.indexOf(fim, i);
  if (j < 0) throw new Error('nao achei o fim de: ' + ini);
  return src.slice(i, j + fim.length);
};
const regra = new Function([
  'var __name = (f) => f;',   // o esbuild embrulha as funcoes com __name
  pega('var FIVE_COL_FIM = [', '];'),
  pega('var _COL_CANON = {', '};'),
  pega('var _colCanon = ', ';\n'),
  pega('var _ehPago = ', ';\n'),
  pega('var _cobNum = ', '};\n'),
  pega('var _cobPagoReg = ', ';\n'),
  pega('function _seguraDecisaoDaEquipe(', '\n}\n'),
  pega('var _SO_A_EQUIPE_DECIDE = ', ';\n'),
  pega('var _soAEquipeDecide = ', ';\n'),
].join('\n') + '\nreturn _seguraDecisaoDaEquipe;')();

_log('\nA) O FURTADO DA PAYLOG\n');
const parte = (col, valores) => ({ col, spg: 'Parcial', vl: 497, pagamentos: valores.map((v) => ({ valor: v })) });
vale('parte paga em Cobranca NAO vai pra Roubos', /parte paga/.test(regra(parte('Cobrança', [250]), 'Cobrança', 'Roubos')), regra(parte('Cobrança', [250]), 'Cobrança', 'Roubos'));
vale('parte paga em Requer Atencao NAO vai pra Roubos', /parte paga/.test(regra(parte('Requer Atenção', [60]), 'Cobrança', 'Roubos')));
vale('parte paga NAO vai pra Frustrados', /parte paga/.test(regra(parte('Cobrança', [80]), 'Cobrança', 'Frustrados')));
// 30/11, noite (regra do Bruno): sem pagamento nenhum a plataforma TAMBEM nao leva; ver teste-so-a-equipe-perda.mjs
vale('sem pagamento nenhum: so a equipe leva pra Roubos', /so a equipe leva pra Roubos/.test(regra({ col: 'Cobrança', spg: 'Pendente', vl: 497 }, 'Cobrança', 'Roubos')));
vale('ficha de parcelas vazia nao conta como parte paga', !/parte paga/.test(regra({ col: 'Cobrança', vl: 497, pagamentos: [] }, 'Cobrança', 'Roubos')));
vale('parte paga continua andando nas etapas de entrega', regra(parte('Enviado', [100]), 'Enviado', 'Retirada') === '');
vale('pago inteiro continua segurado como antes', /pago nao vai pra perda/.test(regra({ col: 'Cobrança', spg: 'Pago', vl: 497 }, 'Cobrança', 'Roubos')));
vale('pago em Pagos continua segurado como antes', /fica em Pagos/.test(regra({ col: 'Pagos', spg: 'Pago', vl: 497 }, 'Cobrança', 'Roubos')));

// ── B) O WORKER INTEIRO ──────────────────────────────────────────────────────────────────────────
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
console.log = () => {};

const agoraS = Math.floor(Date.now() / 1000);
for (const [id, nome, role] of [['dir', 'Diretor', 'diretor'], ['kev', 'Vendedor Um', 'atendente'], ['bry', 'Cobrador Um', 'cobrador']]) {
  sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run(id, id, 'x', nome, nome.slice(0, 2).toUpperCase(), role);
}
try { sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)'); } catch (_) {}
sq.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run('payt_token', 'chave-de-teste');

const p2 = (n) => String(n).padStart(2, '0');
const idMs = (dias) => String(Date.now() - dias * 86400000);
const R1 = idMs(20), F1 = idMs(21), R3 = idMs(22), R4 = idMs(23), C5 = idMs(24);
const furtado = (n) => [
  { from: 'Rota de Entrega', to: 'Cobrança', who: 'five', time: new Date(Date.now() - 14 * 86400000).toISOString() },
  { from: 'Cobrança', to: 'Roubos', who: 'five', time: new Date(Date.now() - 2 * 86400000).toISOString() },
];
const base = (n) => ({ spg: 'Pendente', at: 'kev', cob: 'bry', vl: 497, five_id: 'PL-ORD' + n, cpf: '0000000000' + n, wa: '3197777000' + n });
const estado = {
  leads: [
    { id: R1, nome: 'Cliente Roubo Pagou', ...base(1), col: 'Roubos', col_plat: 'Roubos', hist: furtado(1) },
    { id: F1, nome: 'Cliente Frustrado Pagou', ...base(2), col: 'Frustrados', col_plat: 'Frustrados', hist: [] },
    { id: R3, nome: 'Cliente Roubo Fecha', ...base(3), col: 'Roubos', col_plat: 'Roubos', spg: 'Parcial', hist: furtado(3),
      pagamentos: [{ ts: agoraS - 9 * 86400, data: '21/11/2026', valor: 250, who: 'bry', obs: 'pix' }] },
    { id: R4, nome: 'Cliente Roubo Parte', ...base(4), col: 'Roubos', col_plat: 'Roubos', hist: furtado(4) },
    { id: C5, nome: 'Cliente Cobranca Pagou', ...base(5), col: 'Cobrança', col_plat: 'Cobrança', hist: [] },
  ],
};
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado));

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};'; }).join(' '));
const copia = bundle.replace(/\.js$/, '') + '-teste-pago-roubos.mjs';
writeFileSync(copia, fonte);
const worker = (await import(pathToFileURL(copia).href)).default;
const env = { DB, ARQ_SEGREDO: 'segredo-de-teste' };
const ctx = { waitUntil: (p) => { if (p && p.catch) p.catch(() => {}); } };
const chama = async (path, body) => {
  const r = await worker.fetch(new Request('https://x' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env, ctx);
  let d = {};
  try { d = await r.clone().json(); } catch (_) { d = {}; }
  return { st: r.status, d };
};
const nowPayt = () => { const d = new Date(Date.now() - 3 * 3600000); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':00'; };
const payt = (leadId, n, centavos, tid) => chama('/webhook/payt/chave-de-teste', {
  type: 'order', status: 'paid', transaction_id: tid, seller_id: 's1', test: false,
  customer: { name: 'Cliente ' + n, doc: '0000000000' + n, phone: '553197777000' + n },
  product: { name: '4 Meses - GlicoSix', price: 49700 },
  link: { title: 'GlicoSix', sources: { utm_content: 'ped' + leadId }, query_params: {} },
  transaction: { payment_method: 'boleto', payment_status: 'paid', total_price: centavos, paid_at: nowPayt() },
  commission: [],
});
const ler = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data);
const lead = (id) => (ler().leads || []).find((l) => String(l.id) === String(id));
const nota = (l, re) => (l.hist || []).filter((h) => re.test(String(h.note || ''))).length;

_log('\nB) PAGOU PELO LINK DEPOIS DE CAIR EM ROUBOS\n');
let r = await payt(R1, 1, 49700, 'TX1');
let l = lead(R1);
vale('o aviso entra', r.st === 200, r.st + ' ' + JSON.stringify(r.d).slice(0, 80));
vale('vira Pago', l.spg === 'Pago' && !!l.pago_ts, l.spg);
vale('e o card SAI de Roubos pra Pago', l.col === 'Pago' && l.col_plat === 'Pago', l.col + ' / ' + l.col_plat);
vale('o historico conta por que', nota(l, /pagou depois de ir pra Roubos/) === 1, JSON.stringify((l.hist || []).slice(-1)));

r = await payt(R1, 1, 49700, 'TX1');
l = lead(R1);
vale('o mesmo aviso de novo nao repete a nota', l.col === 'Pago' && nota(l, /pagou depois de ir pra Roubos/) === 1);

_log('\nPAGOU EM FRUSTRADOS\n');
r = await payt(F1, 2, 49700, 'TX2');
l = lead(F1);
vale('vira Pago', l.spg === 'Pago', l.spg);
// 30/11, noite (regra do Bruno: "pedidos que foram pagos e estao em frustrados volte para pago")
vale('e o card SAI de Frustrados pra Pago', l.col === 'Pago', l.col);

_log('\nPARTE QUE FECHA A CONTA DE UM PEDIDO EM ROUBOS\n');
r = await payt(R3, 3, 24700, 'TX3');
l = lead(R3);
vale('vira Pago', l.spg === 'Pago', l.spg + ' ' + JSON.stringify(l.pagamentos));
vale('e o card sai de Roubos pra Pago', l.col === 'Pago', l.col);

_log('\nPARTE QUE NAO FECHA, PEDIDO EM ROUBOS\n');
r = await payt(R4, 4, 10000, 'TX4');
l = lead(R4);
vale('fica Parcial', l.spg === 'Parcial', l.spg);
vale('a coluna nao muda por um pagamento parcial', l.col === 'Roubos', l.col);

_log('\nPEDIDO EM COBRANCA (o caminho de sempre)\n');
r = await payt(C5, 5, 49700, 'TX5');
l = lead(C5);
vale('vira Pago e vai pra Pago', l.spg === 'Pago' && l.col === 'Pago', l.spg + ' ' + l.col);
vale('sem a nota de Roubos', nota(l, /pagou depois de ir pra Roubos/) === 0);

_log('\n' + ok + ' ok, ' + falhas.length + ' falharam' + (falhas.length ? ': ' + falhas.join(' | ') : ''));
process.exit(falhas.length ? 1 : 0);
