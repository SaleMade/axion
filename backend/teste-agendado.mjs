// O AVISO DE PEDIDO AGENDADO (06/12/2026, pedido do socio do Bruno: "o bot enviasse essas mensagens
// agendadas (...) e que o bot tambem tivesse o retorno"). Roda o worker inteiro (bundle do wrangler) contra
// um D1 de mentira e prova, pelas rotas de verdade:
//
//  QUAL PEDIDO: venda futura da casa, ainda nao aceita, sem pagamento; sai no dia de despachar (a data
//    menos o prazo do estado em dias uteis), ate 2 dias depois da data; nunca antes; nunca das 20h as 9h.
//  POR QUAL NUMERO: o da ULTIMA conversa do cliente com a gente (vendedor ou cobrador); sem conversa, nao sai.
//  SO NA MAQUINA que tem aquele numero aberto, so com a automacao ligada, so uma vez por pedido.
//  A FOTO da dash vai junto (link assinado); foto que nao e nossa e recusada.
//  ENVIADO, fica um comentario do robo no pedido; a resposta do cliente vira comentario com o resumo
//    (5 min depois de ele parar de escrever) e, sem resposta em 24 h, um comentario dizendo isso.
//
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-agendado.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [bundle] = process.argv.slice(2);
if (!bundle) { console.error('uso: node teste-agendado.mjs <bundle>/worker.js'); process.exit(2); }
const schema = JSON.parse(readFileSync(new URL('./teste-pedido-refeito-schema.json', import.meta.url), 'utf8'));
const sq = new DatabaseSync(':memory:');
for (const o of schema) { try { sq.exec(o.sql); } catch (_) {} }
sq.exec('CREATE TABLE IF NOT EXISTS swweb_uso (nk TEXT PRIMARY KEY, user_id TEXT, nome TEXT, maquina TEXT, desde INTEGER, ate INTEGER, versao TEXT)');
sq.exec('CREATE TABLE IF NOT EXISTS swweb_auto (k TEXT PRIMARY KEY, tipo TEXT, nk TEXT, fone TEXT, pedido TEXT, nome TEXT, status TEXT,'
  + ' n INTEGER DEFAULT 0, tent INTEGER DEFAULT 0, criado INTEGER, pego_ts INTEGER, feito_ts INTEGER, maquina TEXT, por TEXT, motivo TEXT)');
for (const x of ['ALTER TABLE wa_messages ADD COLUMN mundo TEXT', 'ALTER TABLE users ADD COLUMN afiliado_id TEXT', 'ALTER TABLE users ADD COLUMN archived INTEGER DEFAULT 0']) { try { sq.exec(x); } catch (_) {} }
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
// A IA do resumo: o teste responde no lugar do Gemini e confere que o nome do cliente nao vai.
let iaPedidos = [];
globalThis.fetch = async (u, o) => {
  const url = String(u);
  if (url.includes('generativelanguage.googleapis.com')) {
    iaPedidos.push(String((o && o.body) || ''));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Quer adiar pro dia 20, só tem R$ 100 agora.' }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  throw new Error('rede bloqueada no teste: ' + url.slice(0, 60));
};
// O RELOGIO E DO TESTE: terca 10/11/2026 10:00 de Brasilia (13:00 UTC).
let T0 = Date.UTC(2026, 10, 10, 13, 0, 0);
Date.now = () => T0;
const _log = console.log;
console.log = () => {};
let ok = 0;
const falhas = [];
const vale = (nome, certo, detalhe) => {
  if (certo) { ok += 1; _log('  OK      ' + nome + (detalhe ? '  ->  ' + String(detalhe).slice(0, 200) : '')); }
  else { falhas.push(nome); _log('  FALHOU  ' + nome + (detalhe ? '  ->  ' + String(detalhe).slice(0, 500) : '')); }
};
const S = () => Math.floor(T0 / 1000);
for (const [id, nome, role] of [['dir', 'Diretor', 'diretor'], ['bry', 'Bryan Amorim', 'cobrador'], ['kev', 'Kevin Marques', 'atendente']]) {
  sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run(id, id, 'x', nome, nome.slice(0, 2).toUpperCase(), role);
  sq.prepare('UPDATE users SET afiliado_id=NULL, archived=0 WHERE id=?').run(id);
}
const TK = { dir: 'd'.repeat(64), bry: 'b'.repeat(64), kev: 'e'.repeat(64) };
for (const k of Object.keys(TK)) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[k], k, S() + 30 * 86400);

const NK_KEV = '1199990001', NK_BRY = '1127335679';
const I_KEV = 'ax_kev_99990001', I_BRY = 'ax_bry_27335679';
const vf = { vl: 497, mod: 'entrega', at: 'kev', orig: 'Manual', aceito: false, col: 'A Enviar', tags: ['venda-futura'], uf: 'SP', cep: '01310-100', comments: [], hist: [] };
const estado = {
  chips: [
    { id: 'c1', num: '(11) 99999-0001', at: 'kev', st: 'ativo' },
    { id: 'c2', num: '(11) 92733-5679', at: 'bry', st: 'ativo' },
  ],
  leads: [
    // sexta 13/11, SP = 3 dias uteis: despacha terca 10/11 (hoje)
    { ...vf, id: '3001', nome: 'Ana Hoje', wa: '(31) 90000-3001', agend: '2026-11-13T12:00' },
    // sabado 14/11: despacha quarta 11/11 (amanha): ainda nao
    { ...vf, id: '3002', nome: 'Bia Amanha', wa: '(31) 90000-3002', agend: '2026-11-14T12:00' },
    // hoje, mas nunca conversou com a gente
    { ...vf, id: '3003', nome: 'Caio Sem Conversa', wa: '(31) 90000-3003', agend: '2026-11-13T12:00' },
    // ja aceito (foi pra PayLog): nao
    { ...vf, id: '3004', nome: 'Davi Aceito', wa: '(31) 90000-3004', agend: '2026-11-13T12:00', aceito: true },
    // a data passou ha 3 dias: tarde demais
    { ...vf, id: '3005', nome: 'Eva Passou', wa: '(31) 90000-3005', agend: '2026-11-07T12:00' },
    // falou por ultimo com o COBRADOR: sai pelo numero dele
    { ...vf, id: '3006', nome: 'Fabio Cobrador', wa: '(31) 90000-3006', agend: '2026-11-13T12:00' },
    // nao e venda futura
    { ...vf, id: '3007', nome: 'Gil Normal', wa: '(31) 90000-3007', agend: '2026-11-13T12:00', tags: [] },
    // pedido de afiliado: nunca
    { ...vf, id: '3008', nome: 'Hugo Afiliado', wa: '(31) 90000-3008', agend: '2026-11-13T12:00', afl: 'afl_x' },
    // Amazonas (11 dias uteis) com data 25/11: despachar em 09/11, ontem; atrasado, sai hoje
    { ...vf, id: '3009', nome: 'Iara Manaus', wa: '(92) 90000-3009', agend: '2026-11-25T12:00', uf: 'AM', cep: '69000-000' },
  ],
};
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado));
let mid = 0;
const msg = (phone, inst, dir, body, segAtras, tipo = 'text') => sq.prepare('INSERT INTO wa_messages (msg_id, phone, instance, direction, type, body, push_name, ts, mundo) VALUES (?,?,?,?,?,?,?,?,?)')
  .run('m' + (++mid), phone, inst, dir, tipo, body, '', S() - segAtras, '');
for (const n of ['3001', '3002', '3004', '3005', '3007', '3008']) { msg('553190000' + n, I_KEV, 'in', 'quero comprar', 3 * 86400); msg('553190000' + n, I_KEV, 'out', 'fechado', 3 * 86400 - 60); }
msg('5592900003009', I_KEV, 'in', 'oi', 2 * 86400);
msg('5531900003006', I_KEV, 'in', 'quero comprar', 5 * 86400);
msg('5531900003006', I_BRY, 'in', 'Olá! Quero acompanhar o meu pedido.', 86400);

const aluga = (nk, quem, maq) => sq.prepare('INSERT OR REPLACE INTO swweb_uso (nk,user_id,nome,maquina,desde,ate,versao) VALUES (?,?,?,?,?,?,?)').run(nk, quem, quem, maq, S() - 600, S() + 120, '1.26.28');
const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};'; }).join(' '));
const copia = bundle.replace(/\.js$/, '') + '-teste-agendado.mjs';
writeFileSync(copia, fonte);
const worker = (await import(pathToFileURL(copia).href)).default;
const env = { DB, GEMINI_API_KEY: 'chave-de-teste' };
const pend = [];
const ctx = { waitUntil: (p) => pend.push(Promise.resolve(p).catch(() => {})), passThroughOnException: () => {} };
const chama = async (tk, path, body, maquina) => {
  aluga(NK_KEV, 'kev', 'mk'); aluga(NK_BRY, 'bry', 'mb');
  const h = { authorization: 'Bearer ' + tk };
  if (body) h['content-type'] = 'application/json';
  if (maquina) { h['x-sw-maquina'] = maquina; h['x-sw-versao'] = '1.26.28'; }
  const r = await worker.fetch(new Request('https://x' + path, { method: body ? 'POST' : 'GET', headers: h, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  let d = {};
  try { d = await r.json(); } catch (_) { d = {}; }
  return { st: r.status, d };
};
const itensDe = async (quem, nk, maq) => ((await chama(TK[quem], '/api/swweb/auto?nks=' + nk, null, maq)).d.itens || []).filter((x) => x.tipo === 'agendado');
const pedidos = (lista) => lista.map((x) => x.pedido).sort().join(',');
const lead = (id) => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data).leads.find((l) => String(l.id) === id);
async function manutencao() {
  let alvo = Math.floor(T0 / 60000) + 1;
  while (alvo % 5 !== 4) alvo++;   // RODIZIO[4] = 'manutencao'
  sq.prepare("DELETE FROM app_config WHERE key IN ('cron_lock','cron_passo_ult')").run();
  const oe = console.error; console.error = () => {};
  try { await worker.scheduled({ scheduledTime: alvo * 60000, cron: '* * * * *' }, env, ctx); while (pend.length) await pend.shift(); }
  finally { console.error = oe; }
}

_log('\nDESLIGADA, NADA SAI\n');
vale('sem ligar, nenhum aviso', (await itensDe('kev', NK_KEV, 'mk')).length === 0);

let r = await chama(TK.dir, '/api/cob/auto', { agd: true, agd_foto: 'https://evil.example/foto.png' });
vale('foto que nao veio da dash e recusada', r.st === 400, r.st + ' ' + JSON.stringify(r.d).slice(0, 120));
const FOTO = 'https://axion-api.axion-dash.workers.dev/api/arquivo/comprovante%2Fagd%2F1-frascos.jpg';
r = await chama(TK.dir, '/api/cob/auto', { agd: true, agd_foto: FOTO });
vale('a direcao liga e poe a foto', r.st === 200 && r.d.cfg.agd === true && /comprovante%2Fagd/.test(r.d.cfg.agd_foto), JSON.stringify(r.d.cfg || {}).slice(0, 160));
vale('a tela recebe a foto com link assinado', /\?exp=\d+&sig=/.test(String(r.d.cfg && r.d.cfg.agd_foto)));
vale('o catalogo traz o Pedido agendado com foto', (r.d.tipos || []).some((t) => t.id === 'agd' && t.foto === true));

_log('\nQUEM RECEBE\n');
let kev = await itensDe('kev', NK_KEV, 'mk');
vale('pelo numero do vendedor: hoje e o atrasado do Amazonas', pedidos(kev) === '3001,3009', pedidos(kev));
const ana = kev.find((x) => x.pedido === '3001');
vale('sai pelo numero do vendedor', ana && ana.nk === NK_KEV);
vale('o texto leva o primeiro nome e a data', ana && /Ana/.test(ana.textos[0]) && /13\/11/.test(ana.textos[0]) && !/\{/.test(ana.textos[0]), ana && ana.textos[0]);
vale('a foto vai depois do texto, assinada', ana && ana.partes.length === 2 && ana.partes[1].tipo === 'midia' && /\?exp=\d+&sig=/.test(ana.partes[1].url));
let bry = await itensDe('bry', NK_BRY, 'mb');
vale('quem falou por ultimo com o cobrador sai pelo numero dele', pedidos(bry) === '3006' && bry[0].nk === NK_BRY, pedidos(bry));
const naoSai = ['3002', '3003', '3004', '3005', '3007', '3008'];
vale('amanha, sem conversa, aceito, passou da data, normal e de afiliado nao saem', !kev.concat(bry).some((x) => naoSai.includes(x.pedido)));
vale('na maquina errada nao sai', (await itensDe('kev', NK_BRY, 'mk')).length === 0);

_log('\nHORARIO\n');
const T_ANTES = T0;
T0 = Date.UTC(2026, 10, 10, 23, 30, 0);   // 20h30 de Brasilia
vale('depois das 20h nao sai', (await itensDe('kev', NK_KEV, 'mk')).length === 0);
T0 = T_ANTES;

_log('\nO COBRADOR DESLIGA A DELE\n');
r = await chama(TK.bry, '/api/swweb/auto/config', { id: 'agd', ligado: false }, 'mb');
vale('o cobrador desliga pra ele', r.st === 200, r.st + ' ' + JSON.stringify(r.d).slice(0, 120));
vale('pelo numero dele nao sai mais', (await itensDe('bry', NK_BRY, 'mb')).length === 0);
vale('o do vendedor continua', (await itensDe('kev', NK_KEV, 'mk')).length === 2);

_log('\nPEGA, MANDA E ANOTA\n');
r = await chama(TK.kev, '/api/swweb/auto/pega', { k: 'agd:3001', chaves: ['agd:3001'], nk: NK_KEV, tipo: 'agendado', fone: ana.fone, pedido: '3001', nome: 'Ana Hoje' }, 'mk');
vale('pega', r.st === 200 && r.d.ok, JSON.stringify(r.d));
r = await chama(TK.kev, '/api/swweb/auto/feito', { k: 'agd:3001', chaves: ['agd:3001'], nk: NK_KEV, ok: true, n: 2 }, 'mk');
vale('feito', r.st === 200 && r.d.status === 'enviado', JSON.stringify(r.d));
let a = lead('3001');
vale('o pedido ganha o comentario do robo', a.comments.length === 1 && a.comments[0].who === 'SellWave' && /aviso de pedido separado/.test(a.comments[0].tx) && /0001/.test(a.comments[0].tx), JSON.stringify(a.comments));
vale('o pedido continua onde estava (nada mudou de etapa)', a.col === 'A Enviar' && !a.aceito);
vale('nao sai de novo', !(await itensDe('kev', NK_KEV, 'mk')).some((x) => x.pedido === '3001'));

_log('\nA RESPOSTA\n');
T0 += 3600000;   // 1 h depois
msg('5531900003001', I_KEV, 'in', 'Oi! Agora não dá, só tenho 100 reais', 600);
msg('5531900003001', I_KEV, 'in', 'pode mandar dia 20?', 120);
await manutencao();
vale('o cliente ainda esta escrevendo (2 min): espera', lead('3001').comments.length === 1);
T0 += 6 * 60000;
await manutencao();
a = lead('3001');
const resp = a.comments.find((c) => /respondeu/.test(c.tx));
vale('virou comentario com o resumo e o que ele escreveu', !!resp && /Resumo: Quer adiar pro dia 20/.test(resp.tx) && /só tenho 100 reais/.test(resp.tx) && /dia 20\?/.test(resp.tx), resp && resp.tx);
vale('o nome do cliente nao foi pra IA', iaPedidos.length === 1 && !/Ana/.test(iaPedidos[0]), iaPedidos[0] && iaPedidos[0].slice(0, 200));
const n0 = a.comments.length;
await manutencao();
vale('sem mensagem nova, nao repete', lead('3001').comments.length === n0);
msg('5531900003001', I_KEV, 'in', 'manda sim', -60);
T0 += 10 * 60000;
await manutencao();
vale('mensagem nova depois do resumo vira outro comentario', lead('3001').comments.length === n0 + 1);

_log('\nSEM RESPOSTA EM 24 H\n');
r = await chama(TK.kev, '/api/swweb/auto/pega', { k: 'agd:3009', chaves: ['agd:3009'], nk: NK_KEV, tipo: 'agendado', fone: '5592900003009', pedido: '3009', nome: 'Iara Manaus' }, 'mk');
r = await chama(TK.kev, '/api/swweb/auto/feito', { k: 'agd:3009', chaves: ['agd:3009'], nk: NK_KEV, ok: true, n: 2 }, 'mk');
await manutencao();
vale('antes de 24 h nao diz nada', lead('3009').comments.length === 1);
T0 += 25 * 3600000;
await manutencao();
const iara = lead('3009');
vale('com 24 h sem resposta, comenta', iara.comments.length === 2 && /ainda não respondeu/.test(iara.comments[0].tx), JSON.stringify(iara.comments.map((c) => c.tx)));
await manutencao();
vale('e nao repete', lead('3009').comments.length === 2);

_log('\n' + ok + ' ok, ' + falhas.length + ' falhou' + (falhas.length ? ': ' + falhas.join(' | ') : ''));
process.exit(falhas.length ? 1 : 0);
