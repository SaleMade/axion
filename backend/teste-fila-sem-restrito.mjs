// A FILA DO APP SEM OS NUMEROS QUE NAO PODEM RECEBER (09/12/2026, ver o filtro do `emFila` no
// GET /api/swweb/numeros do worker.js).
//
// Print do Bruno: os numeros 4 e 5 do Guilherme estavam Restritos e continuavam no meio da fila do
// SellWave Web, entre os que recebem. "Deveriam ficar abaixo do numero que ta em sexta posicao. Em vez
// do numero, uma bolinha amarela". O que este teste prova, na rota de verdade contra um D1 de mentira:
//  1) o Restrito (e o Em analise) sai sem posicao (`fila: null`), com a tag e a cor pra bolinha;
//  2) os que podem receber numeram 1, 2, 3, 4 sem buraco, com quem aquece na frente;
//  3) voltar pra Em Uso devolve o numero pro lugar dele (a ordem do cadastro).
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-fila-sem-restrito.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-fila-sem-restrito.mjs <dir>/worker.js'); process.exit(2) }
const schema = JSON.parse(readFileSync('C:/Users/bruno/Desktop/Sale Made Inc/AXION/backend/teste-pedido-refeito-schema.json', 'utf8'))
const sq = new DatabaseSync(':memory:')
for (const o of schema) { try { sq.exec(o.sql) } catch (_) {} }
const conv = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a.map(conv)),
    first: async (col) => { const r = sq.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null },
    all: async () => ({ results: sq.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    run: async () => { const r = sq.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } } },
  }
}
const DB = { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((s) => s.run())), exec: async (s) => sq.exec(s) }
globalThis.fetch = async (u) => { throw new Error('rede bloqueada no teste: ' + String(u).slice(0, 60)) }

// O RELOGIO DO TESTE: 08/12/2026 as 11h de Brasilia, e anda quando o teste manda.
const _now = Date.now
let AGORA = Date.parse('2026-12-08T11:00:00-03:00')
Date.now = () => AGORA
const diaBR = (ms) => new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 10)
const relogioDoDia = (dia) => diaBR(AGORA - (dia - 1) * 86400000)   // o warm_start que da `dia` hoje
const diaDe = (ws) => Math.floor((AGORA - Date.parse(ws + 'T00:00:00-03:00')) / 86400000) + 1

const exp = Math.floor(_now() / 1000) + 10 * 86400
sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run('dir', 'dir', 'x', 'Diretor', 'DI', 'diretor')
sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run('vend_kevin', 'kevin', 'x', 'Kevin', 'KE', 'atendente')
const TK = 'd'.repeat(64)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK, 'dir', exp)

const AQ = 'st_aq', RE = 'st_re', AN = 'st_an', EM = 'st_em', AT = 'st_at'

const estado = {
  wa_statuses: [
    { id: AQ, label: 'Em Aquecimento', papel: 'aquecimento' }, { id: AT, label: 'Ativo', papel: 'ativo' },
    { id: EM, label: 'Em Uso', papel: 'em_uso' }, { id: RE, label: 'Restrito', papel: 'restrito', color: '#ecf755' },
    { id: AN, label: 'Em análise', papel: 'restabelecido', color: '#60a5fa' },
  ],
  // A ordem do cadastro (lim_ordem) e a do print: 2, 3, 4 (Restrito), 5 (Restrito), 6, e o que aquece na frente.
  chips: [
    { id: 301, idx: 48, num: '(11) 90000-0101', at: 'vend_kevin', st: 'ativo', wa_st: EM, em_uso: true, dist: 'limite', lim_ordem: 1, lim_dia: 46 },
    { id: 302, idx: 62, num: '(11) 90000-0102', at: 'vend_kevin', st: 'ativo', wa_st: EM, em_uso: true, dist: 'limite', lim_ordem: 2, lim_dia: 60 },
    { id: 303, idx: 72, num: '(11) 90000-0103', at: 'vend_kevin', st: 'ativo', wa_st: RE, em_uso: false, dist: 'limite', lim_ordem: 3, lim_dia: 35 },
    { id: 304, idx: 69, num: '(11) 90000-0104', at: 'vend_kevin', st: 'ativo', wa_st: AN, em_uso: false, dist: 'limite', lim_ordem: 4, lim_dia: 45 },
    { id: 305, idx: 65, num: '(11) 90000-0105', at: 'vend_kevin', st: 'ativo', wa_st: EM, em_uso: true, dist: 'limite', lim_ordem: 5, lim_dia: 45 },
    { id: 306, idx: 10, num: '(11) 90000-0106', at: 'vend_kevin', st: 'aquecimento', wa_st: AQ, warm_start: relogioDoDia(3), em_uso: false },
  ],
  nextChip: 307, pressels: [], leads: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,100)').run(JSON.stringify(estado))
sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)')
sq.exec('CREATE TABLE IF NOT EXISTS leads_arquivo (id TEXT PRIMARY KEY, json TEXT NOT NULL, col TEXT, ts INTEGER)')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-fila-sem-restrito.mjs'
writeFileSync(copia, fonte)
const worker = (await import(pathToFileURL(copia).href)).default
const env = { DB }, ctx = { waitUntil: () => {} }
const chama = async (metodo, rota, corpo) => {
  const r = await worker.fetch(new Request('https://x' + rota, { method: metodo, headers: { authorization: 'Bearer ' + TK, 'content-type': 'application/json' }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }), env, ctx)
  return { st: r.status, j: await r.json().catch(() => ({})) }
}
let ok = 0, mau = 0
const t = (c, nome, extra) => { if (c) { ok++; console.log('  ok  ' + nome) } else { mau++; console.log('  XX  ' + nome + (extra ? '  ' + extra : '')) } }
const lista = async () => { const x = await chama('GET', '/api/swweb/numeros'); return (x.j && x.j.numeros) || [] }
const de = (ns, fim) => ns.find((x) => String(x.numero).replace(/\D/g, '').endsWith(fim))
const pos = (ns, fim) => { const x = de(ns, fim); return x && x.fila ? x.fila.pos : null }

let ns = await lista()
t(ns.length === 6, 'a rota devolve os seis numeros do vendedor', String(ns.length))
const re = de(ns, '0103'), an = de(ns, '0104')
t(re && re.fila === null && re.apto === false && re.dist === 'limite', 'o Restrito sai sem posicao na fila', JSON.stringify(re && { fila: re.fila, apto: re.apto, dist: re.dist }))
t(re && re.status === 'Restrito' && re.cor === '#ecf755', 'com o nome e a cor da tag (a bolinha amarela)', JSON.stringify(re && { s: re.status, c: re.cor }))
t(an && an.fila === null && an.apto === false, 'o Em analise tambem sai sem posicao', JSON.stringify(an && { fila: an.fila, apto: an.apto }))
const ordem = ['0106', '0101', '0102', '0105'].map((f) => pos(ns, f))
t(JSON.stringify(ordem) === '[1,2,3,4]', 'os que podem receber numeram 1, 2, 3, 4 sem buraco, quem aquece na frente', JSON.stringify(ordem))

// 3) voltou pra Em Uso: volta pro lugar dele (lim_ordem 3), entre o 0102 e o 0105
const r = await chama('POST', '/api/chip/save', { id: 303, patch: { wa_st: EM, em_uso: true, st: 'ativo' } })
t(r.st === 200, 'voltar pra Em Uso grava', JSON.stringify(r.j).slice(0, 160))
// a leitura do estado tem cache curto por relogio: anda dois minutos, como a tela que relê depois
AGORA += 120000
ns = await lista()
const ordem2 = ['0106', '0101', '0102', '0103', '0105'].map((f) => pos(ns, f))
t(JSON.stringify(ordem2) === '[1,2,3,4,5]', 'de volta Em Uso, ele retoma o lugar dele na fila', JSON.stringify(ordem2))
t(pos(ns, '0104') === null, 'e o Em analise continua fora', JSON.stringify(pos(ns, '0104')))

console.log('')
if (mau) { console.error('FALHOU: ' + mau + ' de ' + (ok + mau)); process.exit(1) }
console.log('  ' + ok + ' conferencias, todas passaram.')
