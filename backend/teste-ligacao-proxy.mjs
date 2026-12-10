// A LIGACAO PELA PROXY LIGADA PELO SERVIDOR (10/12/2026, ver _swwebLigPelaProxy no worker.js e
// src/ligacao-proxy.js no SellWave Web). O que este teste prova, na rota de verdade contra um D1 de mentira:
//  1) sem nada no swweb_cfg, o GET /api/swweb/proxy diz lig=false (o audio sai como sempre saiu);
//  2) ligProxy.nks liga SO aqueles numeros; ligProxy.users liga o que aquela pessoa abrir;
//  3) ligProxy=true liga todos; qualquer outra coisa e desligado;
//  4) o POST /api/swweb/ligacao vira uma linha SWWEB_LIG no registro, sem deixar passar lixo.
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-ligacao-proxy.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-ligacao-proxy.mjs <dir>/worker.js'); process.exit(2) }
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

// O RELOGIO DO TESTE: 10/12/2026 as 18h de Brasilia.
const _now = Date.now
let AGORA = Date.parse('2026-12-10T18:00:00-03:00')
Date.now = () => AGORA

const exp = Math.floor(_now() / 1000) + 10 * 86400
sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run('dir', 'dir', 'x', 'Diretor', 'DI', 'diretor')
sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run('vend_kevin', 'kevin', 'x', 'Kevin', 'KE', 'atendente')
const TK = 'd'.repeat(64), TKV = 'e'.repeat(64)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK, 'dir', exp)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TKV, 'vend_kevin', exp)

const estado = {
  wa_statuses: [{ id: 'st_em', label: 'Em Uso', papel: 'em_uso' }],
  chips: [
    { id: 401, idx: 1, num: '(11) 91234-0201', at: 'vend_kevin', st: 'ativo', wa_st: 'st_em', em_uso: true },
    { id: 402, idx: 2, num: '(11) 91234-0202', at: 'vend_kevin', st: 'ativo', wa_st: 'st_em', em_uso: true },
  ],
  nextChip: 403, pressels: [], leads: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,100)').run(JSON.stringify(estado))
sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)')
sq.exec('CREATE TABLE IF NOT EXISTS leads_arquivo (id TEXT PRIMARY KEY, json TEXT NOT NULL, col TEXT, ts INTEGER)')
const PX = { host: 'proxy.teste', porta: 10001, usuario: 'u', senha: 's' }
const cfgGrava = (k, v) => sq.prepare('INSERT OR REPLACE INTO app_config (key,value,updated_at) VALUES (?,?,?)').run(k, JSON.stringify(v), 0)
cfgGrava('swweb_proxies', { '1112340201': PX, '1112340202': PX })

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-ligacao-proxy.mjs'
writeFileSync(copia, fonte)
const worker = (await import(pathToFileURL(copia).href)).default
const env = { DB }, ctx = { waitUntil: () => {} }
const chama = async (metodo, rota, corpo, tk = TK) => {
  const r = await worker.fetch(new Request('https://x' + rota, { method: metodo, headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json', 'x-sw-maquina': 'mteste' }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }), env, ctx)
  return { st: r.status, j: await r.json().catch(() => ({})) }
}
let ok = 0, mau = 0
const t = (c, nome, extra) => { if (c === true) { ok++; console.log('  ok  ' + nome) } else { mau++; console.log('  XX  ' + nome + '  ' + (extra || JSON.stringify(c))) } }
const lig = async (nk, tk) => { const r = await chama('GET', '/api/swweb/proxy?nk=' + nk, null, tk); return r.st === 200 && r.j.proxy && r.j.proxy.host === 'proxy.teste' ? r.j.lig : 'erro ' + r.st + ' ' + JSON.stringify(r.j).slice(0, 120) }

{ const v = await lig('1112340201', TKV); t(v === false, 'sem nada no swweb_cfg: desligado', JSON.stringify(v)) }
cfgGrava('swweb_cfg', { maxAbertos: 8, ligProxy: { nks: ['1112340202'] } })
t(await lig('1112340202', TKV) === true, 'ligProxy.nks liga o numero da lista')
t(await lig('1112340201', TKV) === false, 'e nao liga o numero de fora da lista')
cfgGrava('swweb_cfg', { ligProxy: { users: ['dir'] } })
t(await lig('1112340201', TK) === true, 'ligProxy.users liga o que a pessoa da lista abre')
t(await lig('1112340201', TKV) === false, 'e nao liga o mesmo numero aberto por outra pessoa')
cfgGrava('swweb_cfg', { ligProxy: true })
t(await lig('1112340201', TKV) === true && await lig('1112340202', TK) === true, 'ligProxy=true liga todos')
for (const v of ['sim', 1, ['1112340201'], null]) {
  cfgGrava('swweb_cfg', { ligProxy: v })
  t(await lig('1112340201', TKV) === false, 'ligProxy=' + JSON.stringify(v) + ' e desligado')
}

const linhas = []
const logOrig = console.log
console.log = (...a) => { const s = a.join(' '); if (s.startsWith('SWWEB_LIG')) linhas.push(s); else logOrig(...a) }
let r = await chama('POST', '/api/swweb/ligacao', { nk: '1112340201', ev: 'montou', ip: '104.165.113.56', rtt: 0.3762, ent: 75, sai: 75 }, TKV)
t(r.st === 200 && r.j.ok, 'o registro da ligacao responde ok', JSON.stringify(r))
t(linhas[0] === 'SWWEB_LIG nk=1112340201 ev=montou por=vend_kevin maq=mteste ip=104.165.113.56 rtt=0.376 ent=75 sai=75 seg=', 'a linha SWWEB_LIG sai com o numero, a pessoa, a maquina e a medida', linhas[0])
r = await chama('POST', '/api/swweb/ligacao', { nk: '1112340201', ev: 'falhou x; rm', erro: 'a b\nc' }, TKV)
t(/ ev=falhouxrm /.test(linhas[1] || '') && / erro=a_b_c$/.test(linhas[1] || ''), 'sem espaco nem quebra de linha vindo de fora', linhas[1])
r = await chama('POST', '/api/swweb/ligacao', { nk: '0201', ev: 'montou' }, TKV)
t(r.st === 400 && linhas.length === 2, 'numero sem DDD e recusado e nao vira linha', JSON.stringify(r))
console.log = logOrig

console.log('')
if (mau) { console.error('FALHOU: ' + mau + ' de ' + (ok + mau)); process.exit(1) }
console.log('  ' + ok + ' conferencias, todas passaram.')
