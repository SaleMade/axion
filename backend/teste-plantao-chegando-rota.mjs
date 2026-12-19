// PLANTAO: ESTA CHEGANDO GENTE? (19/12/2026). Pedido do Bruno com print do gestor de trafego: na faixa
// de Plantao da pressel "eles nao sabem se ta chegando lead ou nao, se as campanhas de fato estao
// mandando". De plantao ninguem esta com o SellWave Web aberto, entao a mensagem do lead so aparece
// quando o vendedor abrir o app; o que se sabe na hora e quem foi pro WhatsApp de cada numero.
//
// Roda o worker inteiro (bundle do wrangler) contra um D1 de mentira e prova pela rota de verdade
// (/api/pressel/diag) que cada numero de plantao leva `foram1h` (quantos foram pro WhatsApp dele na
// ultima hora, SO desta pressel) e `ultimo` (a hora do ultimo, janela de 12 h), que visita sem clique
// nao conta, e que fora do plantao nada disso vai (a consulta nem roda).
//
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-plantao-chegando-rota.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [bundle] = process.argv.slice(2);
if (!bundle) { console.error('uso: node teste-plantao-chegando-rota.mjs <bundle>/worker.js'); process.exit(2); }
const schema = JSON.parse(readFileSync(new URL('./teste-pedido-refeito-schema.json', import.meta.url), 'utf8'));
const sq = new DatabaseSync(':memory:');
for (const o of schema) { try { sq.exec(o.sql); } catch (_) {} }
sq.exec('CREATE TABLE IF NOT EXISTS swweb_uso (nk TEXT PRIMARY KEY, user_id TEXT, nome TEXT, maquina TEXT, desde INTEGER, ate INTEGER, versao TEXT)');
sq.exec('CREATE TABLE IF NOT EXISTS swweb_conn (nk TEXT PRIMARY KEY, st TEXT, espontaneo INTEGER DEFAULT 0, modo TEXT, info TEXT, queda TEXT, por TEXT, ts INTEGER)');
const conv = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
const sqls = [];
function stmt(sql, args = []) {
  return {
    __sql: sql,
    bind: (...a) => stmt(sql, a.map(conv)),
    first: async (col) => { sqls.push(sql); const r = sq.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null; },
    all: async () => { sqls.push(sql); return { results: sq.prepare(sql).all(...args).map((r) => ({ ...r })) }; },
    run: async () => { sqls.push(sql); const r = sq.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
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

const agora = () => Math.floor(Date.now() / 1000);
const exp = agora() + 86400;
sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run('dir', 'dir', 'x', 'Diretor', 'DI', 'diretor');
sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run('kev', 'kev', 'x', 'Kevin', 'KE', 'vendedor');
sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run('ges', 'ges', 'x', 'Gestor', 'GE', 'gestor');
const TK = { dir: 'd'.repeat(64), kev: 'b'.repeat(64), ges: 'e'.repeat(64) };
for (const k of Object.keys(TK)) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[k], k, exp);

const A = '97973450', B = '95983293';
const estadoDe = (plantao) => ({
  wa_statuses: [{ id: 'st_uso', label: 'Em uso', papel: 'em_uso' }],
  chips: [
    { id: 'cA', num: '(15) 99797-3450', at: 'kev', em_uso: true, wa_st: 'st_uso', idx: 1 },
    { id: 'cB', num: '(11) 99598-3293', at: 'kev', em_uso: true, wa_st: 'st_uso', idx: 2 },
  ],
  // De plantao: os dois desligados pelo app fechado (off + app_off), ninguem com o app aberto.
  pressels: [
    { id: 1, nome: 'P1', status: 'ativa', vendedores: [plantao ? { at: 'kev', off: { [A]: true, [B]: true }, app_off: { [A]: true, [B]: true } } : { at: 'kev' }] },
    { id: 2, nome: 'P2', status: 'ativa', vendedores: [plantao ? { at: 'kev', off: { [A]: true, [B]: true }, app_off: { [A]: true, [B]: true } } : { at: 'kev' }] },
  ],
  leads: [],
});
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estadoDe(true)));

// Visitas: na pressel 1, o A teve 3 cliques na ultima hora (o ultimo ha 5 min), 1 ha 2 h e 2 visitas
// SEM clique; o B so um clique ha 3 h. Na pressel 2, o A teve 4 cliques agora (nao podem somar na 1).
// Um clique de 13 h atras fica fora da janela.
const t = agora();
const ins = sq.prepare('INSERT INTO tt_pending (inst, ttclid, pid, ts, claimed, code, clicked, num_key) VALUES (?,?,?,?,?,?,?,?)');
let i = 0;
const v = (pid, nk, ts, clicked) => ins.run('ax_kev', 'E_C_P_teste' + (i++), String(pid), ts, 0, 'c' + i, clicked, nk);
v(1, A, t - 300, 1); v(1, A, t - 1200, 1); v(1, A, t - 2400, 1); v(1, A, t - 7200, 1);
v(1, A, t - 100, 0); v(1, A, t - 200, 0);
v(1, B, t - 3 * 3600, 1);
v(1, B, t - 13 * 3600, 1);
for (let k = 0; k < 4; k++) v(2, A, t - 60 * (k + 1), 1);

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};'; }).join(' '));
const copia = bundle.replace(/\.js$/, '') + '-teste-plantao-chegando.mjs';
writeFileSync(copia, fonte);
const worker = (await import(pathToFileURL(copia).href)).default;
const env = { DB }, ctx = { waitUntil: () => {} };
const chama = async (tk, path) => {
  const r = await worker.fetch(new Request('https://x' + path, { headers: { authorization: 'Bearer ' + tk } }), env, ctx);
  return r.json().catch(() => ({}));
};
const k8 = (n) => String(n || '').replace(/\D/g, '').slice(-8);

_log('\nPLANTAO: ESTA CHEGANDO GENTE?\n');

const dg = await chama(TK.dir, '/api/pressel/diag');
const p1 = (dg.pressels || []).find((x) => String(x.id) === '1') || {};
const p2 = (dg.pressels || []).find((x) => String(x.id) === '2') || {};
vale('a pressel esta de plantao (ninguem com o app aberto)', p1.plantao === true, String(p1.plantao));
const nA = (p1.numeros || []).find((n) => k8(n.num) === A);
const nB = (p1.numeros || []).find((n) => k8(n.num) === B);
vale('os dois numeros de plantao estao na lista', !!nA && !!nB, JSON.stringify(p1.numeros));
vale('A: 3 foram pro WhatsApp na ultima hora (visita sem clique e clique de 2 h nao contam)', nA && nA.foram1h === 3, JSON.stringify(nA));
vale('A: o ultimo foi ha 5 min', nA && Math.abs(nA.ultimo - (t - 300)) <= 1, nA && String(t - nA.ultimo) + ' s');
vale('B: nenhum na ultima hora, mas o ultimo (ha 3 h) aparece', nB && nB.foram1h === 0 && Math.abs(nB.ultimo - (t - 3 * 3600)) <= 1, JSON.stringify(nB));
const nA2 = (p2.numeros || []).find((n) => k8(n.num) === A);
vale('cada pressel conta o dela: a pressel 2 tem 4 no A, e a 1 nao somou eles', nA2 && nA2.foram1h === 4 && nA && nA.foram1h === 3, JSON.stringify(nA2));
const nB2 = (p2.numeros || []).find((n) => k8(n.num) === B);
vale('clique de 13 h atras fica fora (B na pressel 2: nada)', nB2 && nB2.foram1h === 0 && nB2.ultimo === 0, JSON.stringify(nB2));

// O gestor ve o numero cortado (4 digitos) e mesmo assim recebe a contagem certa de cada um.
const dgG = await chama(TK.ges, '/api/pressel/diag');
const g1 = (dgG.pressels || []).find((x) => String(x.id) === '1') || {};
const gA = (g1.numeros || []).find((n) => String(n.num) === A.slice(-4));
vale('gestor: numero cortado e a contagem do numero certo', gA && gA.foram1h === 3 && String(gA.num).length === 4, JSON.stringify(g1.numeros));

// Fora do plantao (os numeros ligados de verdade, mas sem ninguem com o app aberto o diag nao poe
// como apto... entao o teste so confere a regra: sem plantao, nenhum campo novo e nenhuma consulta).
sq.prepare('UPDATE dashboard_state SET data = ?, version = version + 1 WHERE id = 1').run(JSON.stringify(estadoDe(false)));
sqls.length = 0;
const dg2 = await chama(TK.dir, '/api/pressel/diag');
const q1 = (dg2.pressels || []).find((x) => String(x.id) === '1') || {};
const temCampo = (q1.numeros || []).some((n) => 'foram1h' in n || 'ultimo' in n);
const consultou = sqls.some((s) => /SUM\(CASE WHEN ts >= \? THEN 1 ELSE 0 END\) n1h/.test(s));
vale('fora do plantao: sem campo novo e a consulta nao roda', !q1.plantao && !temCampo && !consultou, 'plantao=' + q1.plantao + ' campo=' + temCampo + ' consultou=' + consultou);

_log('\n' + (falhas.length ? 'FALHOU: ' + falhas.length + ' de ' + (ok + falhas.length) : 'OK: ' + ok + ' de ' + ok));
process.exit(falhas.length ? 1 : 0);
