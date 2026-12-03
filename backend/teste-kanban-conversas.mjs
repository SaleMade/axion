// QUEM FALOU COM QUEM, PEDIDO A PEDIDO (03/12/2026, GET /api/kanban/conversas, os filtros de atendimento
// do Kanban). Roda o worker inteiro contra um D1 de mentira e prova: a ultima mensagem do cliente e a ultima
// nossa por pedido; mensagem automatica do numero do cobrador nao conta como atendimento; telefone com e
// sem o nono digito casa; pago fica de fora; casa e afiliado nao se misturam; so horas, nenhum telefone.
//
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-kanban-conversas.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [bundle] = process.argv.slice(2);
if (!bundle) { console.error('uso: node teste-kanban-conversas.mjs <bundle>/worker.js'); process.exit(2); }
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
const usuarios = [
  ['dir', 'Diretor', 'diretor', null], ['kev', 'Kevin Marques', 'atendente', null], ['gui', 'Guilherme', 'atendente', null],
  ['bry', 'Bryan Amorim', 'cobrador', null], ['gt', 'Gestor', 'gestor', null], ['afl1', 'Afiliado', 'afiliado', 'afl_x'],
];
for (const [id, nome, role, afl] of usuarios) sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role,afiliado_id) VALUES (?,?,?,?,?,?,?)').run(id, id, 'x', nome, nome.slice(0, 2).toUpperCase(), role, afl);
const TK = { dir: 'd'.repeat(64), kev: 'b'.repeat(64), gui: 'e'.repeat(64), bry: 'c'.repeat(64), gt: 'f'.repeat(64), afl1: 'a'.repeat(64) };
for (const k of Object.keys(TK)) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[k], k, agoraS + 86400);

const base = { col: 'Cobrança', spg: 'Pendente', data: '15/11', vl: 497, tags: [], comments: [] };
const estado = { leads: [
  { id: 'p1', nome: 'Um', at: 'kev', wa: '(11) 98888-0001', ...base },
  { id: 'p2', nome: 'Dois', at: 'gui', wa: '5511988880002', ...base },
  { id: 'p3', nome: 'So automatica', at: 'gui', wa: '(11) 98888-0003', ...base },
  { id: 'p4', nome: 'Pago', at: 'gui', wa: '(11) 98888-0004', ...base, col: 'Pagos', spg: 'Pago' },
  { id: 'p5', nome: 'De afiliado', at: 'afl1', afl: 'afl_x', wa: '(11) 98888-0005', ...base },
  { id: 'p6', nome: 'Sem conversa', at: 'kev', wa: '(11) 98888-0006', ...base },
] };
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado));
try { sq.exec('ALTER TABLE wa_messages ADD COLUMN mundo TEXT'); } catch (_) {}
sq.exec('CREATE TABLE IF NOT EXISTS swweb_auto (k TEXT PRIMARY KEY, tipo TEXT, nk TEXT, fone TEXT, pedido TEXT, nome TEXT, status TEXT, n INTEGER, tent INTEGER, criado INTEGER, pego_ts INTEGER, feito_ts INTEGER, maquina TEXT, por TEXT, motivo TEXT)');
let nMsg = 0;
const msg = (phone, dir, ts, inst, mundo) => sq.prepare('INSERT INTO wa_messages (msg_id,phone,instance,direction,type,body,ts,mundo) VALUES (?,?,?,?,?,?,?,?)').run('m' + (++nMsg), phone, inst, dir, 'text', 'oi', ts, mundo || null);
const T = agoraS - 86400;
const COB = 'ax_bry_77770001', VEND = 'ax_kev_66660001';
// p1: cliente escreveu por ultimo. A conversa esta gravada SEM o nono digito.
msg('551188880001', 'out', T, VEND); msg('551188880001', 'in', T + 500, VEND);
// p2: uma pessoa respondeu depois; uma automatica saiu mais tarde, do numero do cobrador.
msg('5511988880002', 'in', T, COB); msg('5511988880002', 'out', T + 100, COB);
msg('5511988880002', 'out', T + 5001, COB); msg('5511988880002', 'out', T + 5009, COB);
sq.prepare("INSERT INTO swweb_auto (k,tipo,nk,fone,status,pego_ts,feito_ts) VALUES ('npg:p2','npg','1177770001','551188880002','enviado',?,?)").run(T + 5000, T + 5010);
// p3: so a automatica falou.
msg('5511988880003', 'out', T + 7002, COB);
sq.prepare("INSERT INTO swweb_auto (k,tipo,nk,fone,status,pego_ts,feito_ts) VALUES ('sai:p3','sai','1177770001','5511988880003','enviado',?,?)").run(T + 7000, T + 7004);
// p4 pago, p5 afiliado (conversa do mundo dele E uma da casa com o mesmo telefone).
msg('5511988880004', 'out', T, VEND);
msg('5511988880005', 'out', T + 10, 'ax_afl1_55550001', 'afl_x'); msg('5511988880005', 'in', T + 9999, VEND);

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};'; }).join(' '));
const copia = bundle.replace(/\.js$/, '') + '-teste-kanban-conversas.mjs';
writeFileSync(copia, fonte);
const worker = (await import(pathToFileURL(copia).href)).default;
const env = { DB, ARQ_SEGREDO: 'segredo-de-teste' };
const ctx = { waitUntil: (p) => { if (p && p.catch) p.catch(() => {}); } };
const chama = async (tk, path, body) => {
  const h = {};
  if (tk) h.authorization = 'Bearer ' + tk;
  if (body) h['content-type'] = 'application/json';
  const r = await worker.fetch(new Request('https://x' + path, { method: body ? 'POST' : 'GET', headers: h, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  let d = {};
  try { d = await r.clone().json(); } catch (_) { d = {}; }
  return { st: r.status, d };
};

_log('\nAS CONVERSAS DO KANBAN\n');
let r = await chama(TK.dir, '/api/kanban/conversas');
const c = r.d.c || {};
vale('a direcao entra', r.st === 200 && r.d.ok, String(r.st));
vale('cliente por ultimo, com o telefone gravado sem o nono digito', JSON.stringify(c.p1) === JSON.stringify([T + 500, T]), JSON.stringify(c.p1));
vale('a automatica nao conta: vale a ultima de gente', JSON.stringify(c.p2) === JSON.stringify([T, T + 100]), JSON.stringify(c.p2));
vale('quem so recebeu automatica nao foi atendido', !c.p3, JSON.stringify(c.p3));
vale('pago fica de fora', !c.p4);
vale('pedido de afiliado fica de fora do quadro da casa', !c.p5);
vale('sem conversa nao aparece', !c.p6);
vale('so horas: nenhum telefone na resposta', !/8888000/.test(JSON.stringify(r.d)));
r = await chama(TK.dir, '/api/kanban/conversas?afl=1');
vale('quadro de afiliados: so os deles, com a conversa da operacao deles', JSON.stringify(r.d.c) === JSON.stringify({ p5: [0, T + 10] }), JSON.stringify(r.d.c));
r = await chama(TK.kev, '/api/kanban/conversas');
vale('o vendedor recebe os da casa', r.st === 200 && !!r.d.c.p1 && !!r.d.c.p2 && !r.d.c.p5);
r = await chama(TK.kev, '/api/kanban/conversas?afl=1');
vale('vendedor nao alcanca os de afiliado pelo parametro', r.st === 200 && !r.d.c.p5 && !!r.d.c.p1);
r = await chama(TK.bry, '/api/kanban/conversas');
vale('o cobrador recebe os da casa', r.st === 200 && !!r.d.c.p1);
r = await chama(TK.afl1, '/api/kanban/conversas');
vale('o afiliado recebe so os dele', r.st === 403 || JSON.stringify(Object.keys(r.d.c || {})) === '["p5"]', String(r.st) + ' ' + JSON.stringify(r.d.c));
r = await chama(TK.gt, '/api/kanban/conversas');
vale('gestor de trafego nao entra', r.st === 403, String(r.st));
r = await chama(null, '/api/kanban/conversas');
vale('sem login nao entra', r.st === 401, String(r.st));
_log('\n' + ok + ' ok, ' + falhas.length + ' falhou' + (falhas.length ? ': ' + falhas.join(' | ') : ''));
process.exit(falhas.length ? 1 : 0);
