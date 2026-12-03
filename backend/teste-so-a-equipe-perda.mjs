// SO A EQUIPE LEVA PRA ROUBOS E FRUSTRADOS (30/11/2026, regra do Bruno: "apenas nos podemos mover
// para roubados e frustrados (...) quem deve decidir isso e eu ou meus cobradores"). Tres metades:
//
//  A) as regras puras, tiradas do bundle de verdade: _seguraDecisaoDaEquipe (rede de seguranca e o
//     pago saindo de Roubos/Frustrados pela PayLog), _destinoReparoPerda (pra onde o reparo devolve) e
//     _cobAutoEntrou (voltar de uma perda nao e "acabou de ser entregue" pras mensagens automaticas);
//  B) o worker inteiro contra um D1 de mentira, com o webhook no formato da Five (o tradutor da PayLog
//     entrega o 'furtado' como SHIPPING_UPDATE / PL_ROUBADO e o 'frustrado' como PL_FRUSTRADO): o card
//     fica onde esta, o col_plat nao vira perda, a nota entra uma vez; o pagamento confirmado depois
//     leva pra Pagos; a Payt tira de Frustrados tambem;
//  C) o reparo unico (_reparoPerdaAutomacao, do bundle) sobre um estado com os casos do banco.
//
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-so-a-equipe-perda.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [bundle] = process.argv.slice(2);
if (!bundle) { console.error('uso: node teste-so-a-equipe-perda.mjs <bundle>/worker.js'); process.exit(2); }

let ok = 0;
const falhas = [];
const _log = console.log;
const vale = (nome, certo, detalhe) => {
  if (certo) { ok += 1; _log('  OK      ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
  else { falhas.push(nome); _log('  FALHOU  ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
};

// ── A) AS REGRAS PURAS ───────────────────────────────────────────────────────────────────────────
const src = readFileSync(bundle, 'utf8').replace(/\r\n/g, '\n');
const pega = (ini, fim) => {
  const i = src.indexOf(ini);
  if (i < 0) throw new Error('nao achei: ' + ini);
  const j = src.indexOf(fim, i);
  if (j < 0) throw new Error('nao achei o fim de: ' + ini);
  return src.slice(i, j + fim.length);
};
const BASE = [
  'var __name = (f) => f;',
  pega('var FIVE_COL_FIM = [', '];'),
  pega('var _COL_DO_SELO = {', '};'),
  pega('var _COL_CANON = {', '};'),
  pega('var _colCanon = ', ';\n'),
  pega('var _ehPago = ', ';\n'),
  pega('var _cobNum = ', '};\n'),
  pega('var _cobPagoReg = ', ';\n'),
  pega('function _seguraDecisaoDaEquipe(', '\n}\n'),
  pega('var _SO_A_EQUIPE_DECIDE = ', ';\n'),
  pega('var _soAEquipeDecide = ', ';\n'),
  pega('function _destinoReparoPerda(', '\n}\n'),
].join('\n');
const R = new Function(BASE + '\nreturn { _seguraDecisaoDaEquipe, _destinoReparoPerda, _soAEquipeDecide };')();
const C = new Function([
  'var __name = (f) => f;',
  pega('var _COB_BRT = ', ';\n'),
  pega('var _COB_MIN = ', ';\n'),
  pega('var _COB_PERDA = [', '];'),
  pega('var _COB_ALIAS = {', '};'),
  pega('var _cobTxt = ', ';\n'),
  pega('var _cobColId = ', ';\n'),
  pega('var _cobAnoBr = ', ';\n'),
  pega('var _cobTs = ', '};\n'),
  pega('var _COB_AUTO_SHIP = {', '};'),
  pega('var _COB_PERDA_IDS = ', ';\n'),
  pega('var _HIST_DA_PLATAFORMA = ', ';\n'),
  pega('var _histDeGente = ', ';\n'),
  pega('function _cobAutoEntrou(', '\n}\n'),
].join('\n') + '\nreturn { _cobAutoEntrou };')();

_log('\nA) A REGRA PURA\n');
const seg = R._seguraDecisaoDaEquipe;
vale('rede de seguranca: plataforma nao leva pra Roubos', /so a equipe leva pra Roubos/.test(seg({ col: 'Cobrança', spg: 'Pendente', vl: 497 }, 'Cobrança', 'Roubos')));
vale('rede de seguranca: nem pra Frustrados', /so a equipe leva pra Frustrados/.test(seg({ col: 'Rota de Entrega', vl: 497 }, 'Rota de Entrega', 'Frustrados')));
vale('Devolvido continua automatico', seg({ col: 'Rota de Entrega', vl: 497 }, 'Rota de Entrega', 'Devolvido') === '');
vale('etapas de entrega continuam andando', seg({ col: 'Enviado', vl: 497 }, 'Enviado', 'Cobrança') === '');
vale('pago que a equipe pos em Roubos vai pra Pago', seg({ col: 'Roubos', spg: 'Pago', vl: 497 }, 'Cobrança', 'Pago') === '');
vale('pago que a equipe pos em Frustrados vai pra Pago', seg({ col: 'Frustrados', spg: 'Pago', vl: 497 }, 'Rota de Entrega', 'Pago') === '');
vale('pago em Devolvido da equipe continua segurado', /encerrado pela equipe/.test(seg({ col: 'Devolvido', spg: 'Pago', vl: 497 }, 'Cobrança', 'Pago')));
vale('Roubos da equipe sem pagamento continua segurado', /encerrado pela equipe/.test(seg({ col: 'Roubos', spg: 'Pendente', vl: 497 }, 'Cobrança', 'Cobrança')));

const dst = R._destinoReparoPerda;
const iso = (d) => new Date(Date.now() - d * 86400000).toISOString();
const deFive = (de, para) => [{ from: 'Rota de Entrega', to: 'Cobrança', who: 'five', time: iso(15) }, { from: de, to: para, who: 'five', time: iso(3) }];
let d = dst({ col: 'Roubos', col_plat: 'Roubos', ship: 'DELIVERED', hist: deFive('Cobrança', 'Roubos') });
vale('furtado da PayLog vindo de Cobranca volta pra Cobranca', d && d.col === 'Cobrança' && d.colPlat === 'Cobrança' && d.perda === 'Roubos', JSON.stringify(d));
d = dst({ col: 'Roubos', col_plat: 'Roubos', ship: 'DELIVERED', hist: [{ from: 'Rota de Entrega', to: 'Cobrança', who: 'five', time: iso(15) }, { from: 'Cobrança', to: 'Requer Atenção', who: 'bry', time: iso(5) }, { from: 'Requer Atenção', to: 'Roubos', who: 'five', time: iso(3), note: 'atualizacao da plataforma passou por cima da mudanca manual' }] });
vale('vindo de Requer Atencao volta pra Requer Atencao (e o col_plat e o selo)', d && d.col === 'Requer Atenção' && d.colPlat === 'Cobrança', JSON.stringify(d));
vale('Roubos posto pela equipe fica', dst({ col: 'Roubos', ship: 'DELIVERED', hist: [{ from: 'Cobrança', to: 'Roubos', who: 'dir', time: iso(2) }] }) === null);
vale('a plataforma levou e a equipe pos de novo depois: fica', dst({ col: 'Roubos', ship: 'DELIVERED', hist: [...deFive('Cobrança', 'Roubos'), { from: 'Roubos', to: 'Cobrança', who: 'bry', time: iso(2) }, { from: 'Cobrança', to: 'Roubos', who: 'bry', time: iso(1) }] }) === null);
d = dst({ col: 'Frustrados', spg: 'Pago', ship: 'RETURNING_TO_ORIGIN', hist: [{ from: 'Rota de Entrega', to: 'Frustrados', who: 'socio', time: iso(20) }] });
vale('pago em Frustrados vai pra Pagos, quem quer que tenha posto', d && d.col === 'Pagos' && !d.perda, JSON.stringify(d));
vale('Frustrados da plataforma vindo de Rota volta pra Rota', (dst({ col: 'Frustrados', ship: 'PL_FRUSTRADO', hist: deFive('Rota de Entrega', 'Frustrados') }) || {}).col === 'Rota de Entrega');
vale('Devolvido nao e mexido', dst({ col: 'Devolvido', hist: deFive('Cobrança', 'Devolvido') }) === null);
vale('sem historico nao adivinha', dst({ col: 'Roubos', ship: 'DELIVERED', hist: [] }) === null);
vale('vindo de outra perda nao volta pra perda', dst({ col: 'Roubos', hist: deFive('Devolvido', 'Roubos') }) === null);

const ent = C._cobAutoEntrou;
const ms = (dd) => Date.now() - dd * 86400000;
const hE = [{ from: 'Rota de Entrega', to: 'Cobrança', who: 'five', time: iso(20) }, { from: 'Cobrança', to: 'Roubos', who: 'five', time: iso(9) }, { from: 'Roubos', to: 'Cobrança', who: 'regra', time: iso(0) }];
const e1 = ent({ hist: hE }, 'Entregues');
vale('voltar de Roubos pra Cobranca NAO e entregue agora (nada de "seu pedido chegou")', Math.abs(e1 - ms(20)) < 120000, new Date(e1).toISOString());
const hR = [{ from: 'Cobrança', to: 'Requer Atenção', who: 'bry', time: iso(12) }, { from: 'Requer Atenção', to: 'Roubos', who: 'five', time: iso(9) }, { from: 'Roubos', to: 'Requer Atenção', who: 'regra', time: iso(0) }];
const e2 = ent({ hist: hR }, 'Requer Atenção');
// o 'bry' (cobrador) que pos em Requer Atencao tambem nao e a transportadora (03/12/2026, _histDeGente)
vale('voltar de Roubos pra Requer Atencao NAO e "o entregador nao achou ninguem"', e2 === 0, String(e2));
const e3 = ent({ hist: [{ from: 'Rota de Entrega', to: 'Cobrança', who: 'five', time: iso(0) }] }, 'Entregues');
vale('entrega de verdade continua contando', Math.abs(e3 - Date.now()) < 120000);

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
sq.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run('five_token', 'chave-five');

const p2 = (n) => String(n).padStart(2, '0');
const idMs = (dias) => String(Date.now() - dias * 86400000);
const L1 = idMs(30), L2 = idMs(31), L3 = idMs(32), L4 = idMs(33), L5 = idMs(34), L6 = idMs(35);
const entregue = () => [{ from: 'Rota de Entrega', to: 'Cobrança', who: 'five', time: iso(12) }];
const base = (n) => ({ spg: 'Pendente', at: 'kev', cob: 'bry', vl: 497, five_id: 'PL-ORD' + n, cpf: '0000000000' + n, wa: '3197777000' + n, ship: 'DELIVERED' });
const estado = {
  leads: [
    { id: L1, nome: 'Cliente Um', ...base(1), col: 'Cobrança', col_plat: 'Cobrança', hist: entregue(), agend: '05/12/2026 09:00' },
    { id: L2, nome: 'Cliente Dois', ...base(2), col: 'Requer Atenção', col_plat: 'Cobrança', hist: [...entregue(), { from: 'Cobrança', to: 'Requer Atenção', who: 'bry', time: iso(4) }] },
    { id: L3, nome: 'Cliente Tres', ...base(3), ship: 'IN_TRANSIT_TO_DELIVERY', col: 'Rota de Entrega', col_plat: 'Rota de Entrega', hist: [] },
    { id: L4, nome: 'Cliente Quatro', ...base(4), col: 'Roubos', col_plat: 'Cobrança', hist: [...entregue(), { from: 'Cobrança', to: 'Roubos', who: 'bry', time: iso(2) }] },
    { id: L5, nome: 'Cliente Cinco', ...base(5), col: 'Devolvido', col_plat: 'Cobrança', hist: [...entregue(), { from: 'Cobrança', to: 'Devolvido', who: 'dir', time: iso(2) }] },
    { id: L6, nome: 'Cliente Seis', ...base(6), col: 'Frustrados', col_plat: 'Rota de Entrega', ship: 'RETURNING_TO_ORIGIN', hist: [{ from: 'Rota de Entrega', to: 'Frustrados', who: 'dir', time: iso(3) }] },
  ],
};
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado));

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};'; }).join(' '));
const copia = bundle.replace(/\.js$/, '') + '-teste-so-equipe.mjs';
writeFileSync(copia, fonte);
const worker = (await import(pathToFileURL(copia).href)).default;
const env = { DB, ARQ_SEGREDO: 'segredo-de-teste' };
const ctx = { waitUntil: (p) => { if (p && p.catch) p.catch(() => {}); } };
const chama = async (path, body) => {
  const r = await worker.fetch(new Request('https://x' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env, ctx);
  let dd = {};
  try { dd = await r.clone().json(); } catch (_) { dd = {}; }
  return { st: r.status, d: dd };
};
const cli = (n) => ({ name: 'Cliente ' + n, document: '0000000000' + n, phoneNumber: '553197777000' + n, address: {} });
const prod = { name: 'GlicoSix', offer: { id: 'of4', title: 'Glico Six - 4 Meses', price: 497 } };
const rastreio = (n, status) => chama('/five?k=chave-five', { event: 'SHIPPING_UPDATE', orderId: 'PL-ORD' + n, customer: cli(n), product: prod, shipping: { shippingStatus: status } });
const pagou = (n) => chama('/five?k=chave-five', { event: 'CHARGE_UPDATED', orderId: 'PL-ORD' + n, customer: cli(n), product: prod, charge: { status: 'PAID', amount: 497, paymentMethod: 'pix', updatedAt: new Date().toISOString() } });
const nowPayt = () => { const dt = new Date(Date.now() - 3 * 3600000); return dt.getUTCFullYear() + '-' + p2(dt.getUTCMonth() + 1) + '-' + p2(dt.getUTCDate()) + ' ' + p2(dt.getUTCHours()) + ':' + p2(dt.getUTCMinutes()) + ':00'; };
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

_log('\nB) O FURTADO DA PAYLOG CHEGA\n');
let r = await rastreio(1, 'PL_ROUBADO');
let l = lead(L1);
vale('o aviso entra', r.st === 200, r.st + ' ' + JSON.stringify(r.d).slice(0, 80));
vale('o card FICA em Cobranca', l.col === 'Cobrança', l.col);
vale('o col_plat nao vira perda (o card continua andando com sinal novo)', l.col_plat === 'Cobrança', l.col_plat);
vale('fica guardado o que a plataforma disse', l.perda_plat === 'Roubos' && Number(l.perda_plat_ts) > 0, l.perda_plat);
vale('o historico conta, uma vez', nota(l, /so a equipe leva pra Roubos/) === 1, JSON.stringify((l.hist || []).slice(-1)));
vale('o retorno marcado continua la', l.agend === '05/12/2026 09:00', l.agend);
r = await rastreio(1, 'PL_ROUBADO');
l = lead(L1);
vale('a PayLog repete o aviso: nada muda e a nota nao repete', l.col === 'Cobrança' && nota(l, /so a equipe leva pra Roubos/) === 1);

r = await rastreio(2, 'PL_ROUBADO');
l = lead(L2);
vale('em Requer Atencao (posto pelo cobrador) tambem fica', l.col === 'Requer Atenção' && l.col_plat === 'Cobrança', l.col + ' / ' + l.col_plat);

_log('\nO FRUSTRADO DA PAYLOG CHEGA\n');
r = await rastreio(3, 'PL_FRUSTRADO');
l = lead(L3);
vale('o card FICA em Rota de Entrega', l.col === 'Rota de Entrega', l.col);
vale('o selo mostra o que ela disse', l.ship === 'PL_FRUSTRADO' && l.perda_plat === 'Frustrados', l.ship + ' / ' + l.perda_plat);
r = await rastreio(3, 'RETURNED');
l = lead(L3);
vale('a devolucao que vem depois continua automatica (col_plat nao travou)', l.col === 'Devolvido', l.col);

_log('\nPAGOU DEPOIS\n');
r = await pagou(1);
l = lead(L1);
vale('o pagamento da PayLog leva pra Pago (o furtado nao travou o card)', l.spg === 'Pago' && l.col === 'Pago', l.spg + ' ' + l.col);
r = await pagou(4);
l = lead(L4);
vale('pago com o card em Roubos posto pela equipe vai pra Pago', l.spg === 'Pago' && l.col === 'Pago', l.spg + ' ' + l.col);
r = await pagou(5);
l = lead(L5);
vale('Devolvido posto pela equipe continua onde ela pos', l.spg === 'Pago' && l.col === 'Devolvido', l.spg + ' ' + l.col);
r = await payt(L6, 6, 49700, 'TX6');
l = lead(L6);
vale('Payt: pago com o card em Frustrados vai pra Pago', l.spg === 'Pago' && l.col === 'Pago', l.spg + ' ' + l.col);
vale('e o historico conta', nota(l, /pagou depois de ir pra Frustrados/) === 1, JSON.stringify((l.hist || []).slice(-1)));

// ── C) O REPARO UNICO ────────────────────────────────────────────────────────────────────────────
_log('\nC) O REPARO DE 30/11\n');
const cfg = new Map();
const rep = new Function('env', '_readConfig', '_writeConfig', 'todayBR', 'nowTimeBR', BASE + '\n' + pega('async function _reparoPerdaAutomacao(', '\n}\n') + '\nreturn _reparoPerdaAutomacao(env);');
const est2 = {
  leads: [
    { id: 'A', col: 'Roubos', col_plat: 'Roubos', ship: 'DELIVERED', agend: '20/11/2026 09:00', hist: deFive('Cobrança', 'Roubos'), comments: [{ who: 'bry', tx: 'liguei', time: '10/11 10:00' }] },
    { id: 'B', col: 'Roubos', col_plat: 'Roubos', ship: 'DELIVERED', hist: [{ from: 'Cobrança', to: 'Requer Atenção', who: 'bry', time: iso(5) }, { from: 'Requer Atenção', to: 'Roubos', who: 'five', time: iso(3) }] },
    { id: 'C', col: 'Roubos', col_plat: 'Cobrança', ship: 'DELIVERED', hist: [{ from: 'Cobrança', to: 'Roubos', who: 'dir', time: iso(2) }] },
    { id: 'D', col: 'Frustrados', spg: 'Pago', col_plat: 'Rota de Entrega', ship: 'RETURNING_TO_ORIGIN', hist: [{ from: 'Rota de Entrega', to: 'Frustrados', who: 'socio', time: iso(20) }] },
    { id: 'E', col: 'Cobrança', col_plat: 'Roubos', ship: 'DELIVERED', spg: 'Parcial', hist: [] },
    { id: 'F', col: 'Pagos', col_plat: 'Roubos', ship: 'DELIVERED', spg: 'Pago', hist: [] },
  ],
};
const sq2 = new DatabaseSync(':memory:');
sq2.exec('CREATE TABLE dashboard_state (id INTEGER PRIMARY KEY, data TEXT, version INTEGER, updated_at INTEGER, updated_by TEXT)');
sq2.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,7)').run(JSON.stringify(est2));
const st2 = (sql, args = []) => ({ bind: (...a) => st2(sql, a.map(conv)), first: async () => { const x = sq2.prepare(sql).get(...args); return x ? { ...x } : null; }, run: async () => { const x = sq2.prepare(sql).run(...args); return { meta: { changes: Number(x.changes) } }; } });
const env2 = { DB: { prepare: (sql) => st2(sql) } };
const rc = async (_e, k) => (cfg.has(k) ? cfg.get(k) : null);
const wc = async (_e, k, v) => { cfg.set(k, v); };
const res = await rep(env2, rc, wc, () => '30/11/2026', () => '20:10:00');
const s2 = JSON.parse(sq2.prepare('SELECT data, version FROM dashboard_state WHERE id=1').get().data);
const g = (id) => s2.leads.find((x) => x.id === id);
vale('devolveu 3 e arrumou 1 col_plat', res && res.n === 3 && res.soPlat === 1, JSON.stringify(res));
vale('A: de Cobranca volta pra Cobranca, col_plat da etapa, retorno intacto', g('A').col === 'Cobrança' && g('A').col_plat === 'Cobrança' && g('A').perda_plat === 'Roubos' && g('A').agend === '20/11/2026 09:00', JSON.stringify({ col: g('A').col, cp: g('A').col_plat }));
vale('A: comentario pro cobrador no topo, o dele continua', g('A').comments.length === 2 && /só a equipe/.test(g('A').comments[0].tx) && g('A').comments[1].tx === 'liguei', g('A').comments[0].tx);
vale('A: historico com quem e por que', nota(g('A'), /so a equipe leva pra Roubos: voltou pra Cobrança/) === 1 && g('A').hist.slice(-1)[0].who === 'regra');
vale('B: volta pra Requer Atencao', g('B').col === 'Requer Atenção' && g('B').col_plat === 'Cobrança', g('B').col);
vale('C: Roubos da equipe fica', g('C').col === 'Roubos' && !g('C').comments, g('C').col);
vale('D: pago em Frustrados vai pra Pagos', g('D').col === 'Pagos' && /Pagos/.test(g('D').comments[0].tx), g('D').col);
vale('E: card aberto com perda no col_plat volta a andar, sem nota', g('E').col === 'Cobrança' && g('E').col_plat === 'Cobrança' && !(g('E').hist || []).length);
vale('F: Pagos encerrado nao e regravado', g('F').col_plat === 'Roubos');
vale('marca no app_config', !!cfg.get('reparo_perda_automacao'));
const v1 = sq2.prepare('SELECT version FROM dashboard_state WHERE id=1').get().version;
const res2 = await rep(env2, rc, wc, () => '30/11/2026', () => '20:15:00');
vale('roda uma vez so', res2 && res2.feito === true && sq2.prepare('SELECT version FROM dashboard_state WHERE id=1').get().version === v1);

_log('\n' + ok + ' ok, ' + falhas.length + ' falharam' + (falhas.length ? ': ' + falhas.join(' | ') : ''));
process.exit(falhas.length ? 1 : 0);
