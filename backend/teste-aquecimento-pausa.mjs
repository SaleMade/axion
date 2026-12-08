// O AQUECIMENTO PAUSADO PELA RESTRICAO (08/12/2026, ver _aqPausaDe no worker.js).
//
// Pedido do Bruno: "se ele estava no 8o dia de aquecimento, quando ele for restrito e voltar para
// aquecimento de volta, eu quero que ele continue a partir daquele 8o dia e nao reset do zero".
//
// O que este teste prova, na rota de verdade (POST /api/chip/save e GET /api/swweb/numeros) contra um
// D1 de mentira, mandando os MESMOS patches que a Contingencia manda (setStatus do contingencia.jsx):
//  1) aquecendo no dia 8 que vira Restrito guarda aq_pausa 8 e o relogio fica;
//  2) tres dias depois, voltar pra Em Aquecimento continua do dia 8 (nao do 1, nem do 11);
//  3) o app recebe `aquec_pausa` so enquanto ele esta Restrito, e so de quem tem dono;
//  4) Restrito -> Em analise -> Em Aquecimento continua do dia guardado;
//  5) Restrito -> Em uso apaga a pausa (saiu do aquecimento de verdade);
//  6) dia digitado na mao na volta vence a pausa;
//  7) numero que nao aquecia nao ganha pausa nenhuma.
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-aquecimento-pausa.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-aquecimento-pausa.mjs <dir>/worker.js'); process.exit(2) }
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
    { id: AN, label: 'Em análise', papel: 'restabelecido' },
  ],
  chips: [
    { id: 201, idx: 1, num: '(11) 90000-0001', at: 'vend_kevin', st: 'aquecimento', wa_st: AQ, warm_start: relogioDoDia(8), em_uso: false },
    { id: 202, idx: 2, num: '(11) 90000-0002', at: 'vend_kevin', st: 'aquecimento', wa_st: AQ, warm_start: relogioDoDia(5), em_uso: false },
    { id: 203, idx: 3, num: '(11) 90000-0003', at: 'vend_kevin', st: 'ativo', wa_st: EM, em_uso: true },
    { id: 204, idx: 4, num: '(11) 90000-0004', at: 'vend_kevin', st: 'aquecimento', wa_st: AQ, warm_start: relogioDoDia(12), em_uso: false },
    { id: 205, idx: 5, num: '(11) 90000-0005', at: '', st: 'aquecimento', wa_st: AQ, warm_start: relogioDoDia(4), em_uso: false },
  ],
  nextChip: 206, pressels: [], leads: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,100)').run(JSON.stringify(estado))
sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)')
sq.exec('CREATE TABLE IF NOT EXISTS leads_arquivo (id TEXT PRIMARY KEY, json TEXT NOT NULL, col TEXT, ts INTEGER)')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-aquecimento-pausa.mjs'
writeFileSync(copia, fonte)
const worker = (await import(pathToFileURL(copia).href)).default
const env = { DB }, ctx = { waitUntil: () => {} }
const chama = async (metodo, rota, corpo) => {
  const r = await worker.fetch(new Request('https://x' + rota, { method: metodo, headers: { authorization: 'Bearer ' + TK, 'content-type': 'application/json' }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }), env, ctx)
  return { st: r.status, j: await r.json().catch(() => ({})) }
}
const salva = (id, patch) => chama('POST', '/api/chip/save', { id, patch })
const chip = (id) => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data).chips.find((c) => c.id === id)
let ok = 0, mau = 0
const t = (c, nome, extra) => { if (c) { ok++; console.log('  ok  ' + nome) } else { mau++; console.log('  XX  ' + nome + (extra ? '  ' + extra : '')) } }
// OS PATCHES DA CONTINGENCIA (setStatus): tag + em_uso, e o campo st acompanhando a tag.
const vaiPraRestrito = (id) => salva(id, { wa_st: RE, em_uso: false, st: 'ativo' })
const voltaPraAquec = (id) => salva(id, { wa_st: AQ, em_uso: false, st: 'aquecimento' })

// 1) dia 8, cai: pausa no 8, relogio fica
const ws201 = chip(201).warm_start
let r = await vaiPraRestrito(201)
t(r.st === 200, 'Restrito pela Contingencia grava', JSON.stringify(r.j).slice(0, 160))
t(chip(201).aq_pausa === 8, 'o dia 8 fica guardado na pausa', JSON.stringify({ aq_pausa: chip(201).aq_pausa }))
t(chip(201).warm_start === ws201, 'o relogio nao e apagado (a tela so manda relogio novo pra chip sem relogio)', chip(201).warm_start)

// 3) o app ve a pausa
const numeros = async () => { const x = await chama('GET', '/api/swweb/numeros'); return x }
let n = await numeros()
const doApp = (j, fim) => ((j && j.numeros) || []).find((x) => String(x.numero).replace(/\D/g, '').endsWith(fim))
t(n.st === 200 && Array.isArray(n.j.numeros), 'GET /api/swweb/numeros responde', JSON.stringify(n.j).slice(0, 200))
let a = doApp(n.j, '00000001')
t(a && a.aquec_pausa === 8 && a.aquec == null && a.aquecendo === false && a.apto === false, 'o app recebe aquec_pausa 8, sem aquec, sem receber lead', JSON.stringify(a && { p: a.aquec_pausa, aquec: a.aquec, aquecendo: a.aquecendo, apto: a.apto, status: a.status }))
t(a && a.status === 'Restrito' && a.cor === '#ecf755', 'e com o nome e a cor da tag (o WhatsApp amarelo)', JSON.stringify(a && { status: a.status, cor: a.cor }))
const outro = doApp(n.j, '00000003')
t(outro && outro.aquec_pausa === 0, 'numero em uso vem com 0', JSON.stringify(outro && outro.aquec_pausa))

// 2) tres dias depois volta: continua do dia 8
AGORA += 3 * 86400000
t(chip(201).aq_pausa === 8, 'parado tres dias, a pausa continua no 8')
r = await voltaPraAquec(201)
t(r.st === 200 && diaDe(chip(201).warm_start) === 8, 'voltou pra Em Aquecimento tres dias depois: dia 8 (nao 1, nem 11)', JSON.stringify({ ws: chip(201).warm_start, dia: diaDe(chip(201).warm_start) }))
t(chip(201).aq_pausa == null, 'e a pausa foi usada e apagada', JSON.stringify(chip(201).aq_pausa))
n = await numeros()
a = doApp(n.j, '00000001')
t(a && a.aquec && a.aquec.dia === 8 && a.aquec_pausa === 0, 'o app ve ele aquecendo de novo no dia 8', JSON.stringify(a && { aquec: a.aquec, p: a.aquec_pausa }))
AGORA += 86400000
t(diaDe(chip(201).warm_start) === 9, 'e no dia seguinte ele anda pro 9 normalmente')

// 4) Restrito -> Em analise -> Em Aquecimento
r = await vaiPraRestrito(202)
const dia202 = chip(202).aq_pausa
t(dia202 === 9, 'o segundo numero (dia 5 quatro dias atras) pausa no 9', JSON.stringify(dia202))
r = await salva(202, { wa_st: AN, em_uso: false })
t(chip(202).aq_pausa === dia202, 'passar pra Em analise mantem a pausa', JSON.stringify(chip(202).aq_pausa))
n = await numeros()
a = doApp(n.j, '00000002')
t(a && a.aquec_pausa === dia202, 'e o app continua vendo ele na area do aquecimento', JSON.stringify(a && a.aquec_pausa))
AGORA += 2 * 86400000
r = await voltaPraAquec(202)
t(diaDe(chip(202).warm_start) === dia202 && chip(202).aq_pausa == null, 'Em analise -> Em Aquecimento continua do dia guardado', JSON.stringify({ dia: diaDe(chip(202).warm_start), p: chip(202).aq_pausa }))

// 5) Restrito -> Em uso: saiu do aquecimento, a pausa morre
r = await vaiPraRestrito(204)
t(chip(204).aq_pausa >= 12, 'o terceiro pausa', JSON.stringify(chip(204).aq_pausa))
r = await salva(204, { wa_st: EM, em_uso: true })
t(chip(204).aq_pausa == null, 'Restrito -> Em uso apaga a pausa', JSON.stringify(chip(204).aq_pausa))
r = await voltaPraAquec(204)
t(chip(204).warm_start === diaBR(AGORA), 'e se um dia voltar pro aquecimento recomeca do dia 1 (regra antiga)', chip(204).warm_start)

// 6) dia digitado na mao vence a pausa
await vaiPraRestrito(204)
t(chip(204).aq_pausa === 1, 'pausou no dia 1', JSON.stringify(chip(204).aq_pausa))
r = await salva(204, { wa_st: AQ, st: 'aquecimento', warm_start: relogioDoDia(20) })
t(diaDe(chip(204).warm_start) === 20 && chip(204).aq_pausa == null, 'o dia digitado (20) vence a pausa', JSON.stringify({ dia: diaDe(chip(204).warm_start), p: chip(204).aq_pausa }))

// 7) quem nao aquecia nao ganha pausa
await vaiPraRestrito(203)
t(chip(203).aq_pausa == null, 'numero Em uso que vira Restrito nao ganha pausa', JSON.stringify(chip(203).aq_pausa))

// 3b) sem dono: a pausa existe no chip, mas o app nao poe ele na area (nao ha area sem dono)
await vaiPraRestrito(205)
t(chip(205).aq_pausa >= 4, 'o sem dono tambem guarda o dia', JSON.stringify(chip(205).aq_pausa))
n = await numeros()
a = doApp(n.j, '00000005')
t(!a || a.aquec_pausa === 0, 'mas o app nao recebe pausa de numero sem dono', JSON.stringify(a && a.aquec_pausa))

console.log('')
if (mau) { console.error('FALHOU: ' + mau + ' de ' + (ok + mau)); process.exit(1) }
console.log('  ' + ok + ' conferencias, todas passaram.')
