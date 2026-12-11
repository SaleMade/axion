// NUMERO QUE ENTRA EM "EM USO" COMECA NO LIMITE (11/12/2026, ver "ENTROU EM EM USO" no handleChipSave).
// O que este teste prova, na rota de verdade (POST /api/chip/save) contra um D1 de mentira:
//  1) numero que entra em Em uso sem modo escolhido vira Limite, no fim da fila do dono, teto 70;
//  2) o que ja tinha teto fica com o teto dele; o que vem do aquecimento tambem entra no Limite;
//  3) numero que ja era Limite volta com a posicao e o teto dele;
//  4) quem escolheu Roleta na mao (dist 'roleta') continua Roleta depois de sair e voltar;
//  5) cobrador, afiliado e numero que ja estava em Em uso nao mudam; dist '' continua apagando.
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-limite-padrao.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-limite-padrao.mjs <dir>/worker.js'); process.exit(2) }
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

const exp = Math.floor(Date.now() / 1000) + 10 * 86400
const usuario = (id, role) => sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run(id, id, 'x', id, 'XX', role)
usuario('dir', 'diretor'); usuario('vend_a', 'atendente'); usuario('cob_b', 'cobrador')
const TK = 'd'.repeat(64)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK, 'dir', exp)

const EM = 'st_em', AT = 'st_at', RS = 'st_rs', AQ = 'st_aq'
const estado = {
  wa_statuses: [
    { id: EM, label: 'Em Uso', papel: 'em_uso' }, { id: AT, label: 'Ativo', papel: 'ativo' },
    { id: RS, label: 'Restrito', papel: 'restrito' }, { id: AQ, label: 'Em Aquecimento', papel: 'aquecimento' },
  ],
  chips: [
    // fila do vend_a hoje: 1 e 3 em Limite (o 3 restrito), o resto chega
    { id: 1, idx: 1, num: '(11) 91234-0001', at: 'vend_a', st: 'ativo', wa_st: EM, em_uso: true, dist: 'limite', lim_ordem: 1, lim_dia: 70 },
    { id: 2, idx: 2, num: '(11) 91234-0002', at: 'vend_a', st: 'ativo', wa_st: AT, em_uso: false, lim_ordem: 9 },
    { id: 3, idx: 3, num: '(11) 91234-0003', at: 'vend_a', st: 'ativo', wa_st: RS, em_uso: false, dist: 'limite', lim_ordem: 4, lim_dia: 30 },
    { id: 4, idx: 4, num: '(11) 91234-0004', at: 'vend_a', st: 'ativo', wa_st: AT, em_uso: false, lim_dia: 40 },
    { id: 5, idx: 5, num: '(11) 91234-0005', at: 'vend_a', st: 'aquecimento', wa_st: AQ, em_uso: false, warm_start: '2026-11-20' },
    { id: 6, idx: 6, num: '(11) 91234-0006', at: 'vend_a', st: 'ativo', wa_st: EM, em_uso: true },
    { id: 7, idx: 7, num: '(11) 91234-0007', at: 'cob_b', st: 'ativo', wa_st: AT, em_uso: false },
    { id: 8, idx: 8, num: '(11) 91234-0008', at: 'vend_a', st: 'ativo', wa_st: AT, em_uso: false, afl: 'afl_x' },
    { id: 9, idx: 9, num: '(11) 91234-0009', at: 'vend_a', st: 'ativo', wa_st: EM, em_uso: true, dist: 'limite', lim_ordem: 2, lim_dia: 25 },
  ],
  nextChip: 10, pressels: [], leads: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,100)').run(JSON.stringify(estado))
sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)')
sq.exec('CREATE TABLE IF NOT EXISTS leads_arquivo (id TEXT PRIMARY KEY, json TEXT NOT NULL, col TEXT, ts INTEGER)')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-limite-padrao.mjs'
writeFileSync(copia, fonte)
const worker = (await import(pathToFileURL(copia).href)).default
const env = { DB }, ctx = { waitUntil: () => {} }
const salva = async (id, patch) => {
  const r = await worker.fetch(new Request('https://x/api/chip/save', { method: 'POST', headers: { authorization: 'Bearer ' + TK, 'content-type': 'application/json' }, body: JSON.stringify({ id, patch }) }), env, ctx)
  const j = await r.json().catch(() => ({}))
  if (r.status !== 200) throw new Error('chip/save ' + id + ' respondeu ' + r.status + ' ' + JSON.stringify(j).slice(0, 160))
  return j.chip
}
const chipDoBanco = (id) => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data).chips.find((c) => c.id === id)
const emUso = { wa_st: EM, em_uso: true }
let ok = 0, mau = 0
const t = (c, nome, extra) => { if (c === true) { ok++; console.log('  ok  ' + nome) } else { mau++; console.log('  XX  ' + nome + '  ' + (extra || JSON.stringify(c))) } }
const resumo = (c) => JSON.stringify({ dist: c.dist, lim_ordem: c.lim_ordem, lim_dia: c.lim_dia })

let c = await salva(2, emUso)
t(c.dist === 'limite' && c.lim_ordem === 5 && c.lim_dia === 70, 'entrou em Em uso: Limite, fim da fila (depois do 4 do restrito), teto 70', resumo(c))
t(chipDoBanco(2).dist === 'limite', 'e ficou gravado no estado', resumo(chipDoBanco(2)))
c = await salva(4, emUso)
t(c.dist === 'limite' && c.lim_ordem === 6 && c.lim_dia === 40, 'quem ja tinha teto fica com o teto dele, e entra atras do anterior', resumo(c))
c = await salva(5, { wa_st: EM, em_uso: true, st: 'ativo' })
t(c.dist === 'limite' && c.lim_ordem === 7 && c.lim_dia === 70, 'saiu do aquecimento pra Em uso: Limite tambem', resumo(c))
c = await salva(3, emUso)
t(c.dist === 'limite' && c.lim_ordem === 4 && c.lim_dia === 30, 'o que ja era Limite volta com a posicao e o teto dele', resumo(c))
c = await salva(6, { note: 'so uma anotacao' })
t(!c.dist, 'numero que ja estava em Em uso (Roleta) nao muda por editar outra coisa', resumo(c))
c = await salva(9, { dist: 'roleta' })
t(c.dist === 'roleta', 'escolher Roleta na pressel grava roleta', resumo(c))
await salva(9, { wa_st: RS, em_uso: false })
c = await salva(9, emUso)
t(c.dist === 'roleta', 'saiu e voltou pro Em uso: a escolha de Roleta fica', resumo(c))
c = await salva(9, { dist: 'limite' })
t(c.dist === 'limite', 'e voltar pro Limite na mao funciona', resumo(c))
c = await salva(9, { dist: '' })
t(!('dist' in c), 'dist vazio (tela antiga) continua apagando', resumo(c))
c = await salva(7, emUso)
t(!c.dist && !c.lim_dia, 'numero de cobrador nao vira Limite', resumo(c))
c = await salva(8, emUso)
t(!c.dist && !c.lim_dia, 'numero de afiliado nao vira Limite', resumo(c))
c = await salva(1, { at: 'vend_b' })
t(c.em_uso === false && c.dist === 'limite', 'trocar de dono continua tirando do Em uso (regra antiga intacta)', JSON.stringify(c).slice(0, 200))

console.log('')
if (mau) { console.error('FALHOU: ' + mau + ' de ' + (ok + mau)); process.exit(1) }
console.log('  ' + ok + ' conferencias, todas passaram.')
