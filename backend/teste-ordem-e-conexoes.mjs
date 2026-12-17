// A LISTA DO SELLWAVE WEB EM ORDEM FIXA E A PRATELEIRA PARTIDA EM "CONECTADO" / "A CONECTAR" (16/12/2026).
//
// Pedido do Bruno: "primeiro os cobradores, depois os vendedores, por ordem alfabetica, para que nunca
// um fique sobre o outro (...) aqui fica tudo misturado: cobrador no meio de vendedor". E, na coluna
// Disponiveis da Contingencia e no app: "na metade para baixo, area de numeros ali a conectar (...)
// Conectei, e eles ja sobem para cima e ficam disponiveis".
//
// O QUE ESTE TESTE GUARDA:
//  - /api/swweb/numeros sai com os cobradores A-Z, depois o resto A-Z (vendedor e direcao juntos), e os
//    sem dono por ultimo, nao importa a ordem dos chips no cadastro (era ela que embaralhava o app);
//  - o mesmo dono continua com os numeros na ordem de antes (o app ordena dentro do bloco);
//  - `conectado` = pronto, sincronizando ou fechado; caiu, qr e nunca aberto = falta conectar;
//  - GET /api/swweb/conexoes: a direcao e o gerente veem os numeros da casa, o vendedor nao ve nada, o
//    afiliado so o mundo dele (o swweb_conn guarda os dois mundos juntos).
//
// Roda a ROTA DE VERDADE (bundle do wrangler) contra um D1 de mentira. Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-ordem-e-conexoes.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
const schema = JSON.parse(readFileSync('C:/Users/bruno/Desktop/Sale Made Inc/AXION/backend/teste-pedido-refeito-schema.json', 'utf8'))
const sq = new DatabaseSync(':memory:')
for (const o of schema) { try { sq.exec(o.sql) } catch (_) {} }
sq.exec('CREATE TABLE IF NOT EXISTS swweb_conn (nk TEXT PRIMARY KEY, st TEXT, espontaneo INTEGER DEFAULT 0, modo TEXT, info TEXT, queda TEXT, por TEXT, ts INTEGER)')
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

const exp = Math.floor(Date.now() / 1000) + 86400
const user = (id, login, nome, role, afl) => sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role,afiliado_id) VALUES (?,?,?,?,?,?,?)')
  .run(id, login, 'x', nome, nome.slice(0, 2).toUpperCase(), role, afl || null)
user('dir', 'dir', 'Heynan', 'diretor')
user('ger', 'ger', 'Gerente Teste', 'gerente')
user('v_borba', 'borba', 'Borba', 'atendente')
user('v_barbara', 'barbara', 'Barbara Marin', 'atendente')
user('v_kevin', 'kevin', 'Kevin', 'atendente')
user('c_vinicius', 'vinicius', 'Vinicius', 'cobrador')
user('c_bryan', 'bryan', 'Bryan Amorim', 'cobrador')
user('gio', 'gio', 'Giovane', 'afiliado', 'afl_3d767329')
const TK = { dir: 'd'.repeat(64), ger: 'e'.repeat(64), kevin: 'a'.repeat(64), gio: 'b'.repeat(64) }
for (const [k, id] of [['dir', 'dir'], ['ger', 'ger'], ['kevin', 'v_kevin'], ['gio', 'gio']]) {
  sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[k], id, exp)
}

const ST = [
  { id: 'st_em', label: 'Em Uso', papel: 'em_uso' },
  { id: 'st_disp', label: 'Disponível' },
  { id: 'st_ban', label: 'Banido', papel: 'banido' },
  { id: 'st_aq', label: 'Em Aquecimento', papel: 'aquecimento' },
]
// NA ORDEM EMBARALHADA DO PRINT: vendedor, cobrador, vendedor, sem dono, cobrador, direcao, vendedor.
const estado = {
  wa_statuses: ST,
  chips: [
    { id: 1, num: '(49) 98891-0026', at: 'v_borba', st: 'ativo', wa_st: 'st_em', em_uso: true, idx: 68 },
    { id: 2, num: '(11) 92733-5679', at: 'c_bryan', st: 'ativo', wa_st: 'st_em', em_uso: true, idx: 60 },
    { id: 3, num: '(15) 97400-8709', at: 'v_barbara', st: 'ativo', wa_st: 'st_disp', idx: 82 },
    { id: 4, num: '(49) 98890-8842', at: '', st: 'ativo', wa_st: 'st_disp', idx: 67 },
    { id: 5, num: '(31) 97362-3697', at: 'v_borba', st: 'ativo', wa_st: 'st_em', em_uso: true, idx: 54 },
    { id: 6, num: '(11) 90000-0006', at: 'c_vinicius', st: 'ativo', wa_st: 'st_em', em_uso: true, idx: 6 },
    { id: 7, num: '(49) 98893-1194', at: '', st: 'ativo', wa_st: 'st_disp', idx: 65 },
    { id: 8, num: '(11) 90000-0008', at: 'dir', st: 'ativo', wa_st: 'st_disp', idx: 8 },
    { id: 9, num: '(17) 99701-1859', at: 'v_kevin', st: 'ativo', wa_st: 'st_em', em_uso: true, idx: 9 },
    { id: 10, num: '(49) 98899-0010', at: '', st: 'ativo', wa_st: 'st_disp', idx: 10 },
    { id: 11, num: '(49) 98899-0011', at: '', st: 'ativo', wa_st: 'st_disp', idx: 11 },
    // do afiliado, sem dono
    { id: 12, num: '(15) 90000-0012', at: '', st: 'ativo', wa_st: 'st_disp', afl: 'afl_3d767329' },
  ],
  pressels: [{ id: 'p1', vendedores: [] }],
  leads: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado))
// Conexao de cada um (nk = DDD + 8 finais)
const conn = (nk, st) => sq.prepare('INSERT INTO swweb_conn (nk, st, ts) VALUES (?,?,1)').run(nk, st)
conn('4988908842', 'pronto')        // 8842 conectado
conn('4988931194', 'qr')            // 1194 pedindo QR
conn('4988990010', 'fechado')       // 0010 fechado com a sessao de pe = conectado
conn('4988990011', 'caiu')          // 0011 caiu
conn('1574008709', 'sincronizando') // da Barbara
conn('1500000012', 'pronto')        // do afiliado

const _fonteB = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nn) => nn.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const _copiaB = bundle.replace(/\.js$/, '') + '-ordem-conexoes.mjs'
writeFileSync(_copiaB, _fonteB)
const worker = (await import(pathToFileURL(_copiaB).href)).default
const env = { DB }, ctx = { waitUntil: () => {} }
const pede = async (caminho, tk) => {
  const r = await worker.fetch(new Request('https://x' + caminho, {
    headers: { authorization: 'Bearer ' + tk, 'x-sw-maquina': 'mteste0000000001', 'x-sw-versao': '1.26.35' },
  }), env, ctx)
  return { st: r.status, j: await r.json() }
}
const fim = (n) => String(n.numero).replace(/\D/g, '').slice(-4)

let ok = 0, mau = 0
const t = (c, o, d) => { if (c) { ok++; console.log('  ok    ' + o) } else { mau++; console.log('  FALHOU ' + o + (d ? '  -> ' + d : '')) } }

// ── ORDEM ──────────────────────────────────────────────────────────────────────────────────────
const r1 = await pede('/api/swweb/numeros', TK.dir)
const nums = r1.j.numeros || []
const donos = []
for (const n of nums) { const d = n.dono || '(disponiveis)'; if (donos[donos.length - 1] !== d) donos.push(d) }
t(donos.join(' | ') === 'Bryan Amorim | Vinicius | Barbara Marin | Borba | Heynan | Kevin | (disponiveis)',
  'cobradores A-Z, depois vendedores e direcao A-Z, Disponiveis no fim', donos.join(' | '))
t(new Set(donos).size === donos.length, 'cada dono aparece num bloco so (nada intercalado)')
t(nums.filter((n) => n.dono === 'Borba').map(fim).join(',') === '0026,3697',
  'o mesmo dono mantem a ordem de antes entre os numeros dele', nums.filter((n) => n.dono === 'Borba').map(fim).join(','))
t(nums.filter((n) => n.dono === 'Bryan Amorim' || n.dono === 'Vinicius').every((n) => n.cobranca === true),
  'os dois primeiros blocos sao mesmo de cobranca')

// ── CONECTADO ──────────────────────────────────────────────────────────────────────────────────
const por = Object.fromEntries(nums.map((n) => [fim(n), n]))
t(por['8842'].conectado === true, 'pronto = conectado')
t(por['0010'].conectado === true, 'fechado com a sessao de pe = conectado')
t(por['8709'].conectado === true, 'sincronizando = conectado')
t(por['1194'].conectado === false, 'pedindo QR = falta conectar')
t(por['0011'].conectado === false, 'caiu = falta conectar')
t(por['0026'].conectado === false, 'nunca aberto no app = falta conectar')

// ── /api/swweb/conexoes ────────────────────────────────────────────────────────────────────────
let c = await pede('/api/swweb/conexoes', TK.dir)
t(c.st === 200 && c.j.ok === true, 'a direcao le as conexoes', c.st + ' ' + JSON.stringify(c.j).slice(0, 120))
const ks = Object.keys(c.j.conn || {}).sort().join(',')
t(ks === '1574008709,4988908842,4988931194,4988990010,4988990011', 'so os numeros da casa que tem estado', ks)
t(c.j.conn['4988908842'].conectado === true && c.j.conn['4988931194'].conectado === false && c.j.conn['4988990010'].conectado === true,
  'com o mesmo "conectado" da lista do app')
t(!('1500000012' in (c.j.conn || {})), 'a casa NAO ve a conexao do numero do afiliado')

c = await pede('/api/swweb/conexoes', TK.ger)
t(c.st === 200 && Object.keys(c.j.conn || {}).length === 5, 'o gerente (que comanda a Contingencia) tambem le', c.st + ' ' + JSON.stringify(c.j).slice(0, 120))

c = await pede('/api/swweb/conexoes', TK.kevin)
t(c.st === 403, 'o vendedor nao le', String(c.st))

c = await pede('/api/swweb/conexoes', TK.gio)
t(c.st === 200 && Object.keys(c.j.conn || {}).join(',') === '1500000012', 'o afiliado le so o mundo dele', c.st + ' ' + JSON.stringify(c.j).slice(0, 120))

console.log('\n' + ok + ' certos, ' + mau + ' errados')
process.exit(mau ? 1 : 0)
