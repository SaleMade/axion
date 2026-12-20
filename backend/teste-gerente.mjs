// O CARGO GERENTE (12/12/2026). Comanda a operacao (todo pedido da casa, etapa, pago, vendedor,
// cobrador, distribuicao da cobranca) e NAO ve nem mexe no que e da direcao: comissao, folha,
// usuarios, permissao, saque, excluir pedido. E o vendedor continua como era.
//
// Roda o worker DE VERDADE (bundle do wrangler) contra um D1 de mentira. Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-gerente.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-gerente.mjs <bundle>/worker.js'); process.exit(2) }
const schema = JSON.parse(readFileSync(new URL('./teste-pedido-refeito-schema.json', import.meta.url), 'utf8'))
const sq = new DatabaseSync(':memory:')
for (const o of schema) { try { sq.exec(o.sql) } catch (_) {} }
const conv = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)
// O D1 aceita "" como texto vazio (o handleListUsers usa); o SQLite do Node nao.
function stmt(sql, args = []) {
  sql = String(sql).replace(/!= ""/g, "!= ''")
  return {
    __sql: sql,
    bind: (...a) => stmt(sql, a.map(conv)),
    first: async (col) => { const r = sq.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null },
    all: async () => ({ results: sq.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    run: async () => { const r = sq.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } } },
  }
}
const DB = {
  prepare: (sql) => stmt(sql),
  batch: async (l) => { const out = []; for (const s of (l || [])) out.push(/^\s*SELECT/i.test(String(s.__sql || '')) ? await s.all() : await s.run()); return out },
  exec: async (s) => sq.exec(s),
}
globalThis.fetch = async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })

const exp = Math.floor(Date.now() / 1000) + 86400
const user = (id, login, nome, role, pct) => sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role,com_pct) VALUES (?,?,?,?,?,?,?)')
  .run(id, login, 'x', nome, nome.slice(0, 2).toUpperCase(), role, pct || 0)
user('dir', 'dir', 'Diretor', 'diretor', 0)
user('ger', 'ger', 'Gerente', 'gerente', 10)
user('vend_a', 'va', 'Vendedor A', 'atendente', 10)
user('vend_b', 'vb', 'Vendedor B', 'atendente', 12)
user('cob_a', 'coba', 'Cobrador A', 'cobrador', 3)
try { sq.prepare("UPDATE users SET salario=7000 WHERE id='vend_b'").run() } catch (_) {}
const TK = { dir: 'd'.repeat(64), ger: 'a'.repeat(64), va: 'b'.repeat(64) }
for (const [tk, id] of [[TK.dir, 'dir'], [TK.ger, 'ger'], [TK.va, 'vend_a']]) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(tk, id, exp)

const lead = (id, extra) => ({ id, nome: 'Cliente ' + id, at: 'vend_a', cob: 'cob_a', col: 'Cobrança', vl: 497, com_pct: '', hist: [], ...extra })
const estado = {
  leads: [
    lead('A1'),
    lead('B1', { at: 'vend_b' }),
    lead('B2', { at: 'vend_b', col: 'A Enviar' }),
    lead('F1', { at: 'vend_b', afl: 'afl_x', cob: undefined }),
  ],
  chips: [], pressels: [],
  lancamentos: [{ id: 'lc1', tipo: 'pagamento_equipe', at: 'vend_b', valor: 900, cat: 'Salário fixo' }],
  gastos: [{ id: 1, valor: 100 }],
  regras: { kits: [], fixos: [{ nome: 'Salario - Fulano', valor: 3000 }] },
  doms_meta: { 'pressel-um.com': { status: 'uso', dono: '', obs: '' } },
  doms_off: ['velho.com'],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version,updated_at,updated_by) VALUES (1,?,1,0,?)').run(JSON.stringify(estado), 'teste')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-gerente.mjs'
writeFileSync(copia, fonte)
const worker = (await import(pathToFileURL(copia).href)).default
const env = { DB }
const pend = []
const ctx = { waitUntil: (p) => pend.push(Promise.resolve(p).catch(() => {})), passThroughOnException: () => {} }

const ler = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
const doId = (id) => (ler().leads || []).find((l) => l.id === id) || {}
const chama = async (tk, metodo, caminho, corpo) => {
  const ol = console.log, oe = console.error; console.log = () => {}; console.error = () => {}
  try {
    const r = await worker.fetch(new Request('https://x' + caminho, {
      method: metodo, headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined,
    }), env, ctx)
    while (pend.length) await pend.shift()
    return { st: r.status, j: await r.json().catch(() => ({})) }
  } finally { console.log = ol; console.error = oe }
}

let ok = 0, mau = 0
const t = (c, o, d) => { if (c) { ok++; console.log('  ok    ' + o) } else { mau++; console.log('  FALHOU ' + o + (d ? '  -> ' + d : '')) } }

console.log('\n1) O ESTADO DO GERENTE: toda a operacao da casa, nada do dinheiro da empresa')
let r = await chama(TK.ger, 'GET', '/api/state')
const ids = ((r.j.data && r.j.data.leads) || []).map((l) => l.id).sort()
t(r.st === 200, 'le o estado', r.st)
t(JSON.stringify(ids) === JSON.stringify(['A1', 'B1', 'B2']), 've os pedidos de todos os vendedores da casa, sem o do afiliado', JSON.stringify(ids))
t(!(r.j.data && 'gastos' in r.j.data), 'nao recebe os gastos')
t(!((r.j.data && r.j.data.regras) || {}).fixos, 'nao recebe a folha (regras.fixos)')
t(!((r.j.data && r.j.data.lancamentos) || []).length, 'nao recebe o pagamento de colega')
const tm = ((r.j.data && r.j.data.team) || []).find((x) => x.id === 'vend_b') || {}
t(Number(tm.com_pct) === 12, 've a taxa do vendedor no time', JSON.stringify(tm))

console.log('\n2) O VENDEDOR CONTINUA SO COM OS DELE')
r = await chama(TK.va, 'GET', '/api/state')
t(JSON.stringify(((r.j.data && r.j.data.leads) || []).map((l) => l.id)) === '["A1"]', 'so o pedido dele', JSON.stringify(((r.j.data && r.j.data.leads) || []).map((l) => l.id)))

console.log('\n3) O GERENTE MEXE NO PEDIDO DE QUALQUER VENDEDOR')
r = await chama(TK.ger, 'POST', '/api/lead/B1', { patch: { col: 'Pagos', spg: 'Pago', obs: 'cliente pagou no pix' } })
t(r.st === 200, 'marca pago no pedido do vendedor B', r.st + ' ' + JSON.stringify(r.j).slice(0, 140))
t(doId('B1').spg === 'Pago' && doId('B1').obs === 'cliente pagou no pix', 'gravou pago e anotacao', JSON.stringify({ spg: doId('B1').spg, obs: doId('B1').obs }))
r = await chama(TK.ger, 'POST', '/api/lead/A1', { patch: { at: 'vend_b' } })
t(r.st === 200 && doId('A1').at === 'vend_b', 'troca o vendedor do pedido', r.st + ' ' + doId('A1').at)
r = await chama(TK.ger, 'POST', '/api/lead/A1', { patch: { com_pct: 30 } })
t(Number(doId('A1').com_pct || 0) !== 30, 'NAO muda a comissao do pedido', JSON.stringify(r.j).slice(0, 140))
t(Array.isArray(r.j.negados) && r.j.negados.includes('com_pct'), 'e a tela recebe o aviso do que nao gravou', JSON.stringify(r.j).slice(0, 140))
r = await chama(TK.ger, 'POST', '/api/lead/B2/move', { col: 'Requer Atenção' })
t(r.st === 200 && doId('B2').col === 'Requer Atenção', 'arrasta o card no Kanban', r.st + ' ' + doId('B2').col)

console.log('\n4) O QUE FICA SO COM A DIRECAO')
r = await chama(TK.ger, 'POST', '/api/lead/delete', { id: 'B2' })
t(r.st === 403 && !!doId('B2').id, 'nao exclui pedido', r.st)
r = await chama(TK.ger, 'POST', '/api/acl/save', { acl: { gerente: { kanban: 1 } } })
t(r.st === 403, 'nao mexe em permissao', r.st)
r = await chama(TK.ger, 'POST', '/api/users', { id: 'vend_a', name: 'Vendedor A', login: 'va', role: 'atendente', com_pct: 50 })
const comA = sq.prepare("SELECT com_pct, role FROM users WHERE id='vend_a'").get()
t(Number(comA.com_pct) === 10 && comA.role === 'atendente', 'nao muda cadastro nem comissao de ninguem', r.st + ' ' + JSON.stringify(comA))
r = await chama(TK.ger, 'POST', '/api/users', { name: 'Novo', login: 'novo', password: 'segredo1', role: 'diretor' })
const novo = sq.prepare("SELECT role FROM users WHERE login='novo'").get()
t(!novo || novo.role !== 'diretor', 'nao contrata ninguem (muito menos diretor)', r.st + ' ' + JSON.stringify(novo || null))
r = await chama(TK.ger, 'GET', '/api/users')
const vb = ((r.j && r.j.users) || []).find((x) => x.id === 'vend_b') || {}
t(Number(vb.com_pct) === 12 && vb.salario == null && vb.login == null, 'na lista de usuarios ve a taxa, nao o salario nem o login', JSON.stringify(vb))
r = await chama(TK.ger, 'POST', '/api/saque/update', { id: 1, status: 'pago' })
t(r.st === 403, 'nao paga saque', r.st)

console.log('\n5) PEDIDO NOVO NO NOME DO VENDEDOR')
r = await chama(TK.ger, 'POST', '/api/pedido/novo', { lead: { id: 'N1', nome: 'Cliente N1', at: 'vend_a', col: 'A Enviar', vl: 297, hist: [] } })
t(r.st === 200 && doId('N1').at === 'vend_a', 'o gerente cadastra no nome do vendedor que escolheu', r.st + ' ' + doId('N1').at)
r = await chama(TK.va, 'POST', '/api/pedido/novo', { lead: { id: 'N2', nome: 'Cliente N2', at: 'vend_b', col: 'A Enviar', vl: 297, hist: [] } })
t(r.st !== 200 || doId('N2').at === 'vend_a', 'o vendedor continua sem poder cadastrar no nome de outro', r.st + ' ' + doId('N2').at)

console.log('\n6) DOMINIOS (19/12/2026): o gerente ve e grava, o vendedor nao')
r = await chama(TK.ger, 'GET', '/api/state')
t(!!(r.j.data && r.j.data.doms_meta && r.j.data.doms_meta['pressel-um.com']), 'o gerente recebe a lista de dominios', JSON.stringify(r.j.data && r.j.data.doms_meta))
t(!(r.j.data && 'gastos' in r.j.data), 'e continua sem os gastos')
let verG = r.j.version
const dG = { ...r.j.data, doms_meta: { ...r.j.data.doms_meta, 'pressel-dois.com': { status: 'livre', dono: '', obs: 'novo' } } }
r = await chama(TK.ger, 'POST', '/api/state', { data: dG, base_version: verG, app_version: '99.0.0' })
t(r.st === 200 && !!(ler().doms_meta || {})['pressel-dois.com'], 'o gerente salva um dominio novo', r.st + ' ' + JSON.stringify(r.j).slice(0, 120))
t(!!(ler().gastos || []).length && !!((ler().regras || {}).fixos || []).length, 'e o POST dele nao apaga gasto nem folha')
r = await chama(TK.va, 'GET', '/api/state')
t(!(r.j.data && 'doms_meta' in r.j.data), 'o vendedor nao recebe a lista de dominios')
const dV = { ...r.j.data, doms_meta: { 'hack.com': { status: 'uso' } } }
r = await chama(TK.va, 'POST', '/api/state', { data: dV, base_version: r.j.version, app_version: '99.0.0' })
t(!(ler().doms_meta || {})['hack.com'] && !!(ler().doms_meta || {})['pressel-dois.com'], 'e o POST do vendedor nao mexe nos dominios', r.st)

console.log('\n7) SELLWAVE WEB (19/12/2026): o gerente e a direcao do app')
r = await chama(TK.ger, 'GET', '/api/swweb/numeros')
t(r.st === 200 && r.j.direcao === true, 'o app abre com o gerente como direcao', r.st + ' ' + JSON.stringify(r.j).slice(0, 160))
r = await chama(TK.va, 'GET', '/api/swweb/numeros')
t(r.st === 200 && r.j.direcao === false, 'o vendedor continua vendedor no app', r.st + ' ' + JSON.stringify(r.j).slice(0, 160))
r = await chama(TK.ger, 'GET', '/api/swweb/numeros?como=vend_a')
t(r.st === 200 && r.j.direcao === false, 'o "ver como vendedor" do app funciona pro gerente', r.st + ' ' + JSON.stringify(r.j).slice(0, 120))
r = await chama(TK.ger, 'GET', '/api/swweb/numeros?como=dir')
t(r.st === 200 && r.j.direcao === true, 'mas nunca vira o diretor', r.st + ' ' + JSON.stringify(r.j).slice(0, 120))
r = await chama(TK.ger, 'GET', '/api/state?como=vend_a')
t(((r.j.data && r.j.data.leads) || []).length > 1, 'e fora do app o "ver como" nao vale pra ele', JSON.stringify(((r.j.data && r.j.data.leads) || []).map((l) => l.id)))
r = await chama(TK.ger, 'GET', '/api/swweb/auto/config')
t(r.st === 200 && r.j.casa === true, 'abre as automaticas da cobranca da casa no app', r.st + ' ' + JSON.stringify(r.j).slice(0, 120))
r = await chama(TK.va, 'GET', '/api/swweb/auto/config')
t(r.st === 403, 'o vendedor nao', r.st)
r = await chama(TK.ger, 'POST', '/api/swweb/app', { versao: '9.9.9' })
t(r.st === 403, 'publicar versao do app continua so da direcao', r.st)

console.log('\n8) ELE CONTINUA VENDEDOR NO PODIO E NA META')
r = await chama(TK.ger, 'GET', '/api/podio')
t(r.st === 200 && !!(r.j.vendedores && r.j.vendedores.ger), 'o gerente aparece no podio e na meta do mes', r.st + ' ' + Object.keys((r.j && r.j.vendedores) || {}).join(','))
t(!!(r.j.vendedores && r.j.vendedores.vend_a), 'junto com os vendedores')

console.log('\n' + ok + ' ok, ' + mau + ' falha(s)')
process.exit(mau ? 1 : 0)
