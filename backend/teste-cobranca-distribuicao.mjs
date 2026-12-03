// A DISTRIBUICAO DA COBRANCA E O LINK DE ENTREGA (04/11/2026).
//
// Pedido do Bruno com o segundo cobrador (Bryan): controlar pra quem vai cada pedido novo ("todos
// os leads do Guilherme pro cobrador 1, todos do Kevin pro cobrador 2") e, agora, "todos os novos
// pro Bryan". E o link que o vendedor manda pro cliente tem que abrir o WhatsApp do MESMO cobrador.
//
// O furo que este teste guarda: antes o pedido novo ia pro Bryan, mas o link da mensagem era o
// numero fixo do Haynan; o cliente escrevia pra ele e a regra "o pedido e de quem o cliente chamou"
// devolvia o pedido pro Haynan. A regra e UMA (app_config cob_regra) e a varredura e o link leem dela.
//
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-cobranca-distribuicao.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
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
globalThis.fetch = async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })

const exp = Math.floor(Date.now() / 1000) + 86400
const user = (id, login, nome, role, pct) => sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role,com_pct) VALUES (?,?,?,?,?,?,?)')
  .run(id, login, 'x', nome, nome.slice(0, 2).toUpperCase(), role, pct || 0)
user('dir', 'dir', 'Diretor', 'diretor', 0)
user('cob_haynan', 'haynan', 'Haynan', 'cobrador', 3)
user('cob_bryan', 'bryan', 'Bryan', 'cobrador', 3)
user('vend_gui', 'gui', 'Guilherme', 'atendente', 12)
user('vend_kev', 'kev', 'Kevin', 'atendente', 12)
user('vend_bar', 'bar', 'Barbara', 'atendente', 12)
const TK = { dir: 'd'.repeat(64), gui: 'b'.repeat(64), hay: 'c'.repeat(64) }
for (const [t, id] of [[TK.dir, 'dir'], [TK.gui, 'vend_gui'], [TK.hay, 'cob_haynan']]) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(t, id, exp)

let seq = Date.now() - 3600e3
const lead = (extra) => ({ id: String(++seq), nome: 'Cliente ' + seq, col: 'A Enviar', vl: 497, hist: [], ...extra })
// O Haynan com 3 em aberto, o Bryan com 0: na regra antiga (menos em aberto) tudo novo iria pro Bryan.
const estado = {
  leads: [
    lead({ at: 'vend_gui', col: 'Cobrança', cob: 'cob_haynan', wa: '5515900000001' }),
    lead({ at: 'vend_kev', col: 'Cobrança', cob: 'cob_haynan', wa: '5515900000002' }),
    lead({ at: 'vend_kev', col: 'Enviado', cob: 'cob_haynan', wa: '5515900000003' }),
  ],
  chips: [
    { id: 1, num: '(15) 99198-0514', at: 'cob_haynan', st: 'ativo', em_uso: true },
    { id: 2, num: '(15) 99286-0587', at: 'cob_haynan', st: 'ativo', em_uso: false },
    { id: 3, num: '(11) 92733-5679', at: 'cob_bryan', st: 'ativo', em_uso: true },
  ],
  pressels: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version,updated_at,updated_by) VALUES (1,?,1,0,?)').run(JSON.stringify(estado), 'teste')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-distribuicao.mjs'
writeFileSync(copia, fonte)
const worker = (await import(pathToFileURL(copia).href)).default
const env = { DB }
const pend = []
const ctx = { waitUntil: (p) => pend.push(Promise.resolve(p).catch(() => {})), passThroughOnException: () => {} }
const batida = async () => {
  let alvo = Math.floor(Date.now() / 60000)
  while (alvo % 5 !== 1) alvo++
  sq.prepare("DELETE FROM app_config WHERE key IN ('cron_lock','cron_passo_ult')").run()
  const ol = console.log, oe = console.error
  console.log = () => {}; console.error = () => {}
  try { await worker.scheduled({ scheduledTime: alvo * 60000, cron: '* * * * *' }, env, ctx); while (pend.length) await pend.shift() }
  finally { console.log = ol; console.error = oe }
}
const ler = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
const poe = (...ls) => { const d = ler(); d.leads.push(...ls); sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d)); return ls }
const doId = (id) => (ler().leads || []).find((l) => l.id === id) || {}
// O clique de gente chega com o user-agent do navegador do celular; a previa do WhatsApp chega com
// "WhatsApp/2.x" e nao marca ninguem (26/11/2026). `ua` troca o do navegador.
const NAVEGADOR = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const req = async (metodo, caminho, tk, corpo, ua) => {
  const h = { 'content-type': 'application/json', 'user-agent': ua === undefined ? NAVEGADOR : ua }
  if (tk) h.authorization = 'Bearer ' + tk
  const ol = console.log; console.log = () => {}
  try {
    const r = await worker.fetch(new Request('https://x' + caminho, { method: metodo, headers: h, body: corpo ? JSON.stringify(corpo) : undefined, redirect: 'manual' }), env, ctx)
    return { st: r.status, loc: r.headers.get('location') || '', j: await r.clone().json().catch(() => null) }
  } finally { console.log = ol }
}
const regra = (corpo, tk = TK.dir) => req('POST', '/api/cob/regra', tk, corpo)
const b36 = (fone) => Number(fone).toString(36)
const WA_HAY = 'https://wa.me/5515991980514', WA_BRY = 'https://wa.me/5511927335679'

let ok = 0, mau = 0
const t = (c, o, d) => { if (c) { ok++; console.log('  ok    ' + o) } else { mau++; console.log('  FALHOU ' + o + (d ? '  -> ' + d : '')) } }

console.log('\nSEM REGRA SALVA: o de antes (quem tem menos em aberto)')
let [n1] = poe(lead({ at: 'vend_gui', wa: '5511911110001' }))
await batida()
t(doId(n1.id).cob === 'cob_bryan', 'pedido novo foi pro Bryan (0 em aberto contra 3)', doId(n1.id).cob)

console.log('\nQUEM PODE MEXER NA REGRA')
let r = await regra({ modo: 'fixo', alvo: 'cob_bryan' }, TK.gui)
t(r.st === 403, 'vendedor nao grava a regra', String(r.st))
r = await regra({ modo: 'fixo', alvo: 'cob_bryan' }, TK.hay)
t(r.st === 403, 'cobrador nao grava a regra', String(r.st))
r = await req('GET', '/api/cob/regra', TK.hay)
t(r.st === 200 && r.j && r.j.regra && r.j.regra.modo === 'menos', 'cobrador le a regra (e sem regra salva vale "menos")', JSON.stringify(r.j && r.j.regra))
r = await regra({ modo: 'fixo', alvo: 'vend_gui' })
t(r.st === 400, 'alvo que nao e cobrador ativo e recusado', String(r.st))
r = await regra({ modo: 'qualquer' })
t(r.st === 400, 'modo desconhecido e recusado', String(r.st))
r = await regra({ modo: 'fixo' })
t(r.st === 400, '"todos para" sem cobrador e recusado', String(r.st))

console.log('\nTODOS OS NOVOS PRO HAYNAN (fixo), mesmo ele tendo mais em aberto')
r = await regra({ modo: 'fixo', alvo: 'cob_haynan' })
t(r.st === 200 && r.j.regra.modo === 'fixo', 'diretor grava a regra', JSON.stringify(r.j))
let [n2, n3] = poe(lead({ at: 'vend_gui', wa: '5511911110002' }), lead({ at: 'vend_kev', wa: '5511911110003' }))
await batida()
t(doId(n2.id).cob === 'cob_haynan' && doId(n3.id).cob === 'cob_haynan', 'os dois novos foram pro Haynan', doId(n2.id).cob + ' / ' + doId(n3.id).cob)
t(doId(n1.id).cob === 'cob_bryan', 'o que ja tinha dono nao muda quando a regra muda', doId(n1.id).cob)

console.log('\nTODOS OS NOVOS PRO BRYAN (a decisao do Bruno em 04/11)')
await regra({ modo: 'fixo', alvo: 'cob_bryan' })
let [n4] = poe(lead({ at: 'vend_kev', wa: '5511911110004' }))
await batida()
t(doId(n4.id).cob === 'cob_bryan', 'pedido novo foi pro Bryan', doId(n4.id).cob)

console.log('\nPOR VENDEDOR: Guilherme -> Haynan, Kevin -> Bryan, os outros dividem igual')
await regra({ modo: 'vendedor', porVend: { vend_gui: 'cob_haynan', vend_kev: 'cob_bryan' } })
let [g1, k1, g2] = poe(lead({ at: 'vend_gui', wa: '5511911110005' }), lead({ at: 'vend_kev', wa: '5511911110006' }), lead({ at: 'vend_gui', wa: '5511911110007' }))
await batida()
t(doId(g1.id).cob === 'cob_haynan' && doId(g2.id).cob === 'cob_haynan', 'os do Guilherme foram pro Haynan', doId(g1.id).cob + ' / ' + doId(g2.id).cob)
t(doId(k1.id).cob === 'cob_bryan', 'o do Kevin foi pro Bryan', doId(k1.id).cob)
// vendedor sem cobrador escolhido divide igual (a contagem recomeca quando a regra e salva)
await regra({ modo: 'vendedor', porVend: { vend_gui: 'cob_haynan', vend_kev: 'cob_bryan' } })
let [b1, b2] = poe(lead({ at: 'vend_bar', wa: '5511911110008' }), lead({ at: 'vend_bar', wa: '5511911110009' }))
await batida()
t(doId(b1.id).cob !== doId(b2.id).cob && [doId(b1.id).cob, doId(b2.id).cob].every(Boolean), 'os dois da Barbara (sem cobrador escolhido) dividiram, um pra cada', doId(b1.id).cob + ' / ' + doId(b2.id).cob)
await regra({ modo: 'vendedor', alvo: 'cob_bryan', porVend: { vend_gui: 'cob_haynan' } })
let [b3, g3] = poe(lead({ at: 'vend_bar', wa: '5511911110010' }), lead({ at: 'vend_gui', wa: '5511911110011' }))
await batida()
t(doId(b3.id).cob === 'cob_bryan' && doId(g3.id).cob === 'cob_haynan', 'com "os outros vendedores vao pro Bryan": Barbara -> Bryan, Guilherme -> Haynan', doId(b3.id).cob + ' / ' + doId(g3.id).cob)

console.log('\nDIVIDIR IGUAL: um pra cada, contando so os que chegaram depois de salvar')
await regra({ modo: 'igual' })
const quatro = poe(...[12, 13, 14, 15].map((i) => lead({ at: 'vend_gui', wa: '55119111100' + i })))
await batida()
const cont = quatro.reduce((m, l) => { const c = doId(l.id).cob; m[c] = (m[c] || 0) + 1; return m }, {})
t(cont.cob_haynan === 2 && cont.cob_bryan === 2, 'quatro novos: 2 pra cada', JSON.stringify(cont))

console.log('\nO LINK DE ENTREGA abre o WhatsApp do dono do pedido')
await regra({ modo: 'fixo', alvo: 'cob_bryan' })
r = await req('GET', '/entrega/' + b36('5515900000001'))
t(r.st === 302 && r.loc.startsWith(WA_HAY), 'cliente com pedido do Haynan cai no numero "Em uso" do Haynan', r.st + ' ' + r.loc)
t(/text=Ol%C3%A1!%20Quero%20acompanhar%20o%20meu%20pedido\./.test(r.loc), 'com a mesma frase de hoje ja escrita', r.loc)
r = await req('GET', '/entrega/' + b36('5511911110004'))
t(r.st === 302 && r.loc.startsWith(WA_BRY), 'cliente com pedido do Bryan cai no Bryan', r.loc)
r = await req('GET', '/entrega/' + b36('5511977770000'))
t(r.st === 302 && r.loc.startsWith(WA_BRY), 'cliente ainda sem pedido segue a regra (todos pro Bryan)', r.loc)
r = await req('GET', '/entrega')
t(r.st === 302 && r.loc.startsWith(WA_BRY), 'link sem telefone (app antigo) tambem segue a regra', r.loc)
r = await req('GET', '/entrega/xx')
t(r.st === 302 && r.loc.startsWith(WA_BRY), 'codigo quebrado nao derruba: vale a regra', r.st + ' ' + r.loc)
// sem pedido ainda, no modo por vendedor: o vendedor sai da conversa (wa_attrib)
await regra({ modo: 'vendedor', porVend: { vend_gui: 'cob_haynan', vend_kev: 'cob_bryan' } })
sq.prepare('INSERT INTO wa_attrib (phone, instance, updated_at) VALUES (?,?,?)').run('5511966660000', 'ax_vend_gui_66660000', Date.now())
r = await req('GET', '/entrega/' + b36('5511966660000'))
t(r.st === 302 && r.loc.startsWith(WA_HAY), 'sem pedido, por vendedor: a conversa diz que e do Guilherme e vai pro Haynan', r.loc)
// pedido que acabou de nascer, antes da varredura dar dono
let [nv] = poe(lead({ at: 'vend_kev', wa: '5511955550000' }))
r = await req('GET', '/entrega/' + b36('5511955550000'))
t(r.st === 302 && r.loc.startsWith(WA_BRY), 'pedido ainda sem dono: a regra com o vendedor dele (Kevin -> Bryan)', r.loc)
await batida()
t(doId(nv.id).cob === 'cob_bryan', 'e a varredura da o mesmo dono que o link mostrou', doId(nv.id).cob)
// o cobrador sem numero ativo: cai no de outro cobrador, nunca em link morto
{ const d = ler(); d.chips.forEach((c) => { if (c.at === 'cob_bryan') c.st = 'banido' }); sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d)) }
r = await req('GET', '/entrega/' + b36('5511911110004'))
t(r.st === 302 && r.loc.startsWith(WA_HAY), 'numero do Bryan caido: o link abre o de outro cobrador', r.loc)
{ const d = ler(); d.chips.forEach((c) => { if (c.at === 'cob_haynan') c.em_uso = false; if (c.at === 'cob_bryan') c.st = 'ativo' }); sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d)) }
r = await req('GET', '/entrega/' + b36('5515900000001'))
t(r.st === 302 && r.loc.startsWith('https://wa.me/551599'), 'sem numero "Em uso", vale qualquer numero ativo dele', r.loc)

console.log('\nO ENDERECO NOVO: /acompanhar-pedido (o /entrega continua valendo)')
{ const d = ler(); d.chips.forEach((c) => { c.st = 'ativo'; if (c.id === 1 || c.id === 3) c.em_uso = true }); sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d)) }
await regra({ modo: 'fixo', alvo: 'cob_bryan' })
r = await req('GET', '/acompanhar-pedido/' + b36('5515900000001'))
t(r.st === 302 && r.loc.startsWith(WA_HAY), '/acompanhar-pedido com telefone abre o dono do pedido', r.loc)
r = await req('GET', '/acompanhar-pedido')
t(r.st === 302 && r.loc.startsWith(WA_BRY), '/acompanhar-pedido sem telefone segue a regra', r.loc)
r = await req('GET', '/entrega/' + b36('5515900000001'))
t(r.st === 302 && r.loc.startsWith(WA_HAY), '/entrega (mensagem ja mandada) continua funcionando', r.loc)

console.log('\nPEDIDO QUE A DIRECAO TOMOU PRA SI (09/11/2026): o link abre o numero dela se tiver; sem numero, a regra; e a varredura nao devolve')
user('socio_bruno', 'bruno', 'Bruno', 'socio', 0)
{ const d = ler(); d.chips.push({ id: 9, num: '(11) 98888-7777', at: 'dir', st: 'ativo', em_uso: true }); sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d)) }
const [pd, ps] = poe(lead({ at: 'vend_gui', col: 'Cobrança', cob: 'dir', cob_ts: Date.now(), wa: '5511944440000' }), lead({ at: 'vend_gui', col: 'Cobrança', cob: 'socio_bruno', cob_ts: Date.now(), wa: '5511944440001' }))
r = await req('GET', '/entrega/' + b36('5511944440000'))
t(r.st === 302 && r.loc.startsWith('https://wa.me/5511988887777'), 'pedido do diretor, que tem chip: o cliente cai no WhatsApp do diretor', r.loc)
r = await req('GET', '/entrega/' + b36('5511944440001'))
t(r.st === 302 && r.loc.startsWith(WA_BRY), 'pedido do socio SEM chip: o cliente cai na regra (Bryan)', r.loc)
await batida()
t(doId(pd.id).cob === 'dir' && doId(ps.id).cob === 'socio_bruno', 'e os dois pedidos continuam da direcao depois da varredura', doId(pd.id).cob + ' / ' + doId(ps.id).cob)
r = await req('GET', '/api/cob/regra', TK.dir)
const nomes = ((r.j && r.j.cobradores) || []).map((c) => c.name).sort().join(',')
t(nomes === 'Bryan,Haynan', 'a tela recebe os cobradores com nome', nomes)
t((r.j.vendedores || []).map((v) => v.name).join(',') === 'Barbara,Guilherme,Kevin', 'e os vendedores da casa', (r.j.vendedores || []).map((v) => v.name).join(','))
t(r.j.numeros && r.j.numeros.cob_bryan === '5511927335679' && r.j.numeros.cob_haynan === '5515991980514', 'e o WhatsApp que o link abre de cada um', JSON.stringify(r.j.numeros))
t(r.j.link === 'https://sellwave.com.br/acompanhar-pedido', 'o link mostrado e o novo', r.j.link)

// ══ O RODIZIO DOS NUMEROS DO COBRADOR (12/11/2026) ═══════════════════════════════════════════
// Pedido do Bruno: "o Haynan aqui esta com dois numeros. Toda vez que um lead chegar para ele, eu
// gostaria que chegasse por um desses numeros (...) ja ficasse marcado aquele lead naquele numero".
// Antes o link abria sempre o PRIMEIRO chip Em uso; o segundo ficava parado.
console.log('\nO RODIZIO DOS NUMEROS: dois numeros Em uso do mesmo cobrador dividem os clientes novos')
try { sq.exec('ALTER TABLE wa_messages ADD COLUMN mundo TEXT') } catch (_) {}
sq.exec('CREATE TABLE IF NOT EXISTS swweb_conn (nk TEXT PRIMARY KEY, st TEXT, espontaneo INTEGER DEFAULT 0, modo TEXT, info TEXT, queda TEXT, por TEXT, ts INTEGER)')
const WA_H2 = 'https://wa.me/5515992860587'
const NK_A = '1591980514', NK_B = '1592860587'
const mexe = (f) => { const d = ler(); f(d); sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d)) }
const marcas = (onde = '1=1') => sq.prepare('SELECT k, nk, at, origem FROM cob_num_cli WHERE ' + onde + ' ORDER BY k').all()
const marcaDe = (fone) => sq.prepare('SELECT nk, origem FROM cob_num_cli WHERE k = ?').get(fone.slice(2, 4) + fone.slice(-8)) || {}
const qual = (loc) => (loc.startsWith(WA_HAY) ? 'A' : loc.startsWith(WA_H2) ? 'B' : loc.startsWith(WA_BRY) ? 'Y' : '?')
const clica = async (fone) => qual((await req('GET', '/acompanhar-pedido/' + b36(fone))).loc)
let nMsg = 0
const falou = (fone, n8, segAtras, dono = 'cob_haynan') => sq.prepare('INSERT INTO wa_messages (msg_id, phone, instance, direction, type, body, ts) VALUES (?,?,?,?,?,?,?)')
  .run('rod' + (++nMsg), fone, 'ax_' + dono + '_' + n8, 'in', 'chat', 'oi', Math.floor(Date.now() / 1000) - segAtras)
mexe((d) => d.chips.forEach((c) => { if (c.id === 2) c.em_uso = true }))
await regra({ modo: 'fixo', alvo: 'cob_haynan' })
let s4 = ''
for (const f of ['5511970000001', '5511970000002', '5511970000003', '5511970000004']) s4 += await clica(f)
t(s4 === 'ABAB', 'quatro clientes novos alternam entre os dois numeros', s4)
t(marcas().length === 4 && marcas().every((m) => m.origem === 'rodizio' && m.at === 'cob_haynan'), 'cada um ficou marcado no numero que recebeu', JSON.stringify(marcas()))
let de1 = ''
for (let i = 0; i < 3; i++) de1 += await clica('5511970000001')
t(de1 === 'AAA', 'o mesmo cliente clicando de novo (ou a previa do WhatsApp) volta sempre pro mesmo numero', de1)
t(await clica('11970000002') === 'B', 'e o telefone sem o 55 e o mesmo cliente', '')
t(marcas().length === 4, 'clicar de novo nao cria marca nova nem gasta a vez de ninguem', String(marcas().length))
r = await req('GET', '/acompanhar-pedido')
t(r.st === 302 && marcas().length === 4, 'link sem telefone abre um numero e nao marca ninguem', r.st + ' ' + marcas().length)

console.log('\nQUEM JA CONVERSA NUM NUMERO FICA NELE (mensagem de numero desconhecido e o que derruba numero)')
falou('5511970000010', '92860587', 3600)
t(await clica('5511970000010') === 'B', 'cliente que ja escreveu no segundo numero cai nele, mesmo com a vez sendo do outro', '')
t(marcaDe('5511970000010').nk === NK_B && marcaDe('5511970000010').origem === 'conversa', 'e a marca dele diz que foi pela conversa (nao conta como cliente novo no rodizio)', JSON.stringify(marcaDe('5511970000010')))
falou('5511970000001', '92860587', 60)
t(await clica('5511970000001') === 'B' && marcaDe('5511970000001').nk === NK_B, 'marcado num numero mas escreveu no outro: vale onde ele esta conversando, e a marca acompanha', JSON.stringify(marcaDe('5511970000001')))
falou('5511970000011', '91980514', 86400); falou('5511970000011', '92860587', 600)
t(await clica('5511970000011') === 'B', 'falou nos dois: vale o da mensagem mais recente', '')
falou('551170000012', '92860587', 600)
t(await clica('5511970000012') === 'B', 'a conversa gravada sem o nono digito e do mesmo cliente', '')
falou('5511970000013', '92860587', 70 * 86400)
const antes13 = marcas("origem = 'rodizio'").length
await clica('5511970000013')
t(marcaDe('5511970000013').origem === 'rodizio' && marcas("origem = 'rodizio'").length === antes13 + 1, 'conversa de mais de 60 dias nao prende ninguem: entra no rodizio', JSON.stringify(marcaDe('5511970000013')))
falou('5511970000014', '27335679', 600, 'cob_bryan')
t(['A', 'B'].includes(await clica('5511970000014')), 'conversa no numero de OUTRO cobrador nao decide o numero deste', '')

console.log('\nNUMERO FORA DO AR sai da vez enquanto o outro esta de pe')
sq.prepare("INSERT OR REPLACE INTO swweb_conn (nk, st, ts) VALUES (?, 'qr', 0)").run(NK_B)
let s3 = ''
for (const f of ['5511970000021', '5511970000022', '5511970000023']) s3 += await clica(f)
t(s3 === 'AAA', 'segundo numero pedindo QR: os clientes novos vao todos pro primeiro', s3)
t(await clica('5511970000010') === 'B', 'quem ja conversa no numero que pede QR continua nele (o celular segue recebendo)', '')
sq.prepare("UPDATE swweb_conn SET st = 'bloqueado' WHERE nk = ?").run(NK_B)
t(await clica('5511970000010') === 'A' && marcaDe('5511970000010').nk === NK_A, 'numero BLOQUEADO pelo WhatsApp: ate quem conversava nele passa pro outro', JSON.stringify(marcaDe('5511970000010')))
sq.prepare("INSERT OR REPLACE INTO swweb_conn (nk, st, ts) VALUES (?, 'caiu', 0)").run(NK_A)
sq.prepare("UPDATE swweb_conn SET st = 'qr' WHERE nk = ?").run(NK_B)
t(['A', 'B'].includes(await clica('5511970000024')), 'os dois fora do ar: o link continua abrindo um numero (nunca link morto)', '')
sq.exec('DELETE FROM swweb_conn')

// 25/11/2026: o segundo numero do Haynan ficou dias sem abrir em app nenhum, com o "pronto" velho no
// swweb_conn, e o rodizio mandou metade dos clientes novos pra ele (conversas que ninguem via).
console.log('\nNUMERO QUE NINGUEM ABRIU NO APP nao recebe cliente novo enquanto o outro esta aberto')
sq.exec('CREATE TABLE IF NOT EXISTS swweb_uso (nk TEXT PRIMARY KEY, user_id TEXT, nome TEXT, maquina TEXT, desde INTEGER, ate INTEGER)')
const abreNoApp = (nk, seg) => sq.prepare('INSERT OR REPLACE INTO swweb_uso (nk, user_id, nome, maquina, desde, ate) VALUES (?,?,?,?,?,?)')
  .run(nk, 'cob_haynan', 'Haynan', 'pc1', Math.floor(Date.now() / 1000) - 600, Math.floor(Date.now() / 1000) + seg)
sq.prepare("INSERT OR REPLACE INTO swweb_conn (nk, st, ts) VALUES (?, 'pronto', 0)").run(NK_A)
sq.prepare("INSERT OR REPLACE INTO swweb_conn (nk, st, ts) VALUES (?, 'pronto', 0)").run(NK_B)
abreNoApp(NK_A, 120)
let s5 = ''
for (const f of ['5511970000041', '5511970000042', '5511970000043']) s5 += await clica(f)
t(s5 === 'AAA', 'so o primeiro aberto no app (o segundo com o pronto velho): os clientes novos vao todos pro aberto', s5)
t(await clica('5511970000002') === 'B' && marcaDe('5511970000002').nk === NK_B, 'quem ja estava marcado no fechado continua nele (pode ter escrito pelo celular)', JSON.stringify(marcaDe('5511970000002')))
abreNoApp(NK_B, 120)
const s7a = await clica('5511970000046'), s7b = await clica('5511970000047')
t(s7a === 'B' && s7b === 'B', 'abriu o segundo tambem: volta o rodizio, e ele recebe a vez de quem ficou pra tras', s7a + s7b)
abreNoApp(NK_A, -10); abreNoApp(NK_B, -10)
const s6 = await clica('5511970000044') + await clica('5511970000045')
t(/^[AB]{2}$/.test(s6) && s6.includes('B'), 'nenhum aberto (PC desligado de noite): o rodizio de sempre entre os de pe', s6)
abreNoApp(NK_B, 120)
sq.prepare("UPDATE swweb_conn SET st = 'qr' WHERE nk = ?").run(NK_B)
t(await clica('5511970000048') === 'A', 'aberto mas pedindo QR nao conta como aberto: vai pro de pe', '')
sq.exec('DELETE FROM swweb_conn'); sq.exec('DELETE FROM swweb_uso')

// 26/11/2026: o "26 novos hoje" do Haynan nao batia com o que chegou pra ele. O proprio WhatsApp abre o
// link pra montar a previa (user-agent WhatsApp/2.x); em 25/11 duas rajadas de previa de mensagens antigas
// (numero de vendedor reaberto) viraram 24 "clientes novos", e a marca da previa prendia o cliente no
// segundo numero, que estava fechado.
console.log('\nA PREVIA DO WHATSAPP nao marca cliente nem gasta a vez do rodizio')
const PREVIA = 'WhatsApp/2.23.20.0'
const nM0 = marcas().length
const pv = await req('GET', '/acompanhar-pedido/' + b36('5511970000051'), null, null, PREVIA)
t(pv.st === 302 && ['A', 'B'].includes(qual(pv.loc)), 'a previa recebe um numero do Haynan (o link nunca morre)', pv.st + ' ' + pv.loc)
t(marcas().length === nM0 && !marcaDe('5511970000051').nk, 'e o cliente nao fica marcado', String(marcas().length))
for (const f of ['5511970000052', '5511970000053', '5511970000054', '5511970000055']) await req('GET', '/acompanhar-pedido/' + b36(f), null, null, PREVIA)
t(marcas().length === nM0, 'rajada de previa de mensagens antigas nao vira cliente novo nenhum', String(marcas().length))
for (const ua of ['facebookexternalhit/1.1', 'curl/8.21.0', '']) await req('GET', '/acompanhar-pedido/' + b36('5511970000056'), null, null, ua)
t(marcas().length === nM0, 'outros robos (previa do Facebook, curl, sem navegador) tambem nao marcam', String(marcas().length))
const real = await clica('5511970000051')
t(['A', 'B'].includes(real) && marcaDe('5511970000051').origem === 'rodizio' && marcas().length === nM0 + 1, 'o clique de verdade (navegador) marca normalmente', real + ' ' + JSON.stringify(marcaDe('5511970000051')))

console.log('\nQUAIS NUMEROS ENTRAM NO RODIZIO: os Em uso (flag ou tag), sem restrito')
r = await req('GET', '/api/cob/regra', TK.dir)
const rodH = (r.j.rodizio && r.j.rodizio.cob_haynan) || []
t(rodH.length === 2 && rodH[0].num === '5515991980514' && rodH[1].num === '5515992860587', 'a tela recebe os dois numeros do rodizio do Haynan', JSON.stringify(rodH))
const hojeA = marcas("origem = 'rodizio' AND nk = '" + NK_A + "'").length, hojeB = marcas("origem = 'rodizio' AND nk = '" + NK_B + "'").length
t(rodH[0].hoje === hojeA && rodH[1].hoje === hojeB && hojeA > 0 && hojeB > 0, 'com quantos clientes novos cada um recebeu hoje', JSON.stringify(rodH) + ' x ' + hojeA + '/' + hojeB)
// `chamaram`: dos clientes que clicaram hoje e cairam no numero, quantos mandaram mensagem pra ELE hoje
const chamou = (j, nk) => { const x = ((j.rodizio && j.rodizio.cob_haynan) || []).find((y) => y.num === '55' + nk.slice(0, 2) + '9' + nk.slice(2)); return x ? x.chamaram : -1 }
const nk51 = marcaDe('5511970000051').nk, nkOutro = nk51 === NK_A ? NK_B : NK_A
const c0 = await req('GET', '/api/cob/regra', TK.dir)
falou('5511970000051', nkOutro.slice(-8), 30)
const c1 = await req('GET', '/api/cob/regra', TK.dir)
t(chamou(c1.j, nk51) === chamou(c0.j, nk51) && chamou(c1.j, nkOutro) === chamou(c0.j, nkOutro), 'mensagem no OUTRO numero nao conta como chamou neste', chamou(c0.j, nk51) + '/' + chamou(c1.j, nk51))
falou('5511970000051', nk51.slice(-8), 20)
const c2 = await req('GET', '/api/cob/regra', TK.dir)
t(chamou(c2.j, nk51) === chamou(c0.j, nk51) + 1, 'clicou e mandou mensagem no numero dele: conta 1 em chamaram', chamou(c0.j, nk51) + ' -> ' + chamou(c2.j, nk51))
sq.prepare('UPDATE cob_num_cli SET criado = criado - 2 * 86400 WHERE k = ?').run('1170000051')
const c3 = await req('GET', '/api/cob/regra', TK.dir)
t(chamou(c3.j, nk51) === chamou(c0.j, nk51) && c3.j.rodizio.cob_haynan.every((x) => x.chamaram <= x.hoje), 'quem clicou em outro dia nao entra na conta de hoje (e chamaram nunca passa de clicaram)', JSON.stringify(c3.j.rodizio.cob_haynan))
sq.prepare('UPDATE cob_num_cli SET criado = criado + 2 * 86400 WHERE k = ?').run('1170000051')
t(r.j.numeros.cob_haynan === '5515991980514' && (r.j.rodizio.cob_bryan || []).length === 1, 'o campo antigo (um numero por cobrador) continua vindo; o Bryan tem um so', JSON.stringify(r.j.numeros))
sq.prepare("INSERT OR REPLACE INTO swweb_conn (nk, st, ts) VALUES (?, 'qr', 0)").run(NK_B)
r = await req('GET', '/api/cob/regra', TK.dir)
t(r.j.rodizio.cob_haynan[1].fora === true && r.j.rodizio.cob_haynan[0].fora === false, 'e a tela sabe qual numero o app disse que esta fora do ar', JSON.stringify(r.j.rodizio.cob_haynan))
sq.exec('DELETE FROM swweb_conn')
mexe((d) => { d.wa_statuses = [{ id: 'st_uso1', label: 'Em uso', papel: 'em_uso' }, { id: 'st_rest1', label: 'Restrito', papel: 'restrito' }]; d.chips.forEach((c) => { if (c.id === 2) { c.em_uso = false; c.wa_st = 'st_uso1' } }) })
r = await req('GET', '/api/cob/regra', TK.dir)
t((r.j.rodizio.cob_haynan || []).length === 2, 'numero Em uso pela TAG (sem a flag) tambem entra', JSON.stringify(r.j.rodizio.cob_haynan))
mexe((d) => d.chips.forEach((c) => { if (c.id === 2) { c.em_uso = true; c.wa_st = 'st_rest1' } }))
r = await req('GET', '/api/cob/regra', TK.dir)
t((r.j.rodizio.cob_haynan || []).length === 1 && r.j.rodizio.cob_haynan[0].num === '5515991980514', 'numero com tag de Restrito sai do rodizio', JSON.stringify(r.j.rodizio.cob_haynan))
t(await clica('5511970000011') === 'A', 'e quem estava nele passa a abrir o numero que sobrou', '')
mexe((d) => d.chips.forEach((c) => { if (c.id === 2) { c.em_uso = true; c.wa_st = '' } }))

console.log('\nA CONSULTA DA DIRECAO (pra qual numero vai este cliente) nao marca ninguem')
const nAntes = marcas().length
r = await req('GET', '/api/cob/regra?fone=5511970000099', TK.dir)
t(r.j.simula && r.j.simula.quem === 'cob_haynan' && /^55159(9198|9286)/.test(r.j.simula.num) && /rodizio/.test(r.j.simula.porque), 'a direcao ve o cobrador, o numero e o motivo', JSON.stringify(r.j.simula))
t(marcas().length === nAntes, 'sem gravar marca', marcas().length + ' x ' + nAntes)
r = await req('GET', '/api/cob/regra?fone=5511970000002', TK.dir)
t(r.j.simula && r.j.simula.num === '5515992860587' && /marcado/.test(r.j.simula.porque), 'cliente ja marcado: mostra o numero dele', JSON.stringify(r.j.simula))
r = await req('GET', '/api/cob/regra?fone=5511970000099', TK.hay)
t(r.st === 200 && !r.j.simula, 'o cobrador nao consulta', JSON.stringify(r.j && r.j.simula))

// ══ O INTERRUPTOR DO NUMERO DO COBRADOR (30/11/2026) ═════════════════════════════════════════
// Pedido do Bruno: "apenas os numeros que estao de fato em uso e estao com o interruptor ligado
// recebam (...) caso todos eles estejam desligados no interruptor, ai segue o padrao que ja tem hoje
// (...) para que, caso algum numero caia ou seja banido, o outro numero receba".
console.log('\nO INTERRUPTOR DO COBRADOR: so os numeros ligados recebem cliente novo')
const NUM_A = '(15) 99198-0514', NUM_B = '(15) 99286-0587'
const chave = (tk, at, num, on) => req('POST', '/api/pressel/num', tk, { at, num, on })
const chaveNoBanco = (nk) => (sq.prepare('SELECT value FROM app_config WHERE key = ?').get('cob_chave_' + nk) || {}).value || ''
sq.exec('DELETE FROM swweb_conn'); sq.exec('DELETE FROM swweb_uso')
const pressAntes = JSON.stringify(ler().pressels)
r = await chave(TK.hay, 'cob_haynan', NUM_B, true)
t(r.st === 200 && r.j.on === true && r.j.cobranca === true, 'o Haynan liga o segundo numero dele', r.st + ' ' + JSON.stringify(r.j))
t(chaveNoBanco(NK_B) === '1' && JSON.stringify(ler().pressels) === pressAntes, 'grava a chave do numero e NAO toca em pressel nenhuma', chaveNoBanco(NK_B) + ' ' + JSON.stringify(ler().pressels))
let sc = ''
for (const f of ['5511970000061', '5511970000062', '5511970000063', '5511970000064']) sc += await clica(f)
t(sc === 'BBBB', 'com so o segundo ligado, todos os clientes novos caem nele', sc)
t(await clica('5511970000021') === 'A' && marcaDe('5511970000021').nk === NK_A, 'quem ja estava no primeiro continua nele (a chave e so pra cliente novo)', JSON.stringify(marcaDe('5511970000021')))
r = await req('GET', '/api/cob/regra', TK.dir)
const rc = (r.j.rodizio && r.j.rodizio.cob_haynan) || []
t(rc.length === 2 && rc[0].ligado === false && rc[1].ligado === true && rc[0].recebe === false && rc[1].recebe === true, 'a tela da dash sabe qual esta ligado e qual recebe', JSON.stringify(rc))
r = await req('GET', '/api/cob/regra?fone=5511970000098', TK.dir)
t(r.j.simula && r.j.simula.num === '5515992860587' && /chave/.test(r.j.simula.porque), 'a consulta da direcao diz que foi pela chave', JSON.stringify(r.j.simula))

sq.prepare("INSERT OR REPLACE INTO swweb_conn (nk, st, ts) VALUES (?, 'caiu', 0)").run(NK_B)
let sq2 = ''
for (const f of ['5511970000065', '5511970000066']) sq2 += await clica(f)
t(sq2 === 'AA', 'o ligado CAIU: os clientes novos vao pro outro (nunca ficam sem numero)', sq2)
r = await req('GET', '/api/cob/regra', TK.dir)
t(r.j.rodizio.cob_haynan[0].recebe === true && r.j.rodizio.cob_haynan[1].recebe === false, 'e a tela mostra o outro recebendo', JSON.stringify(r.j.rodizio.cob_haynan))
sq.exec('DELETE FROM swweb_conn')

r = await chave(TK.dir, 'cob_haynan', NUM_A, true)
t(r.st === 200 && chaveNoBanco(NK_A) === '1', 'a direcao tambem liga (agora os dois ligados)', r.st + ' ' + chaveNoBanco(NK_A))
let s2l = ''
for (const f of ['5511970000067', '5511970000068', '5511970000069']) s2l += await clica(f)
t(s2l.includes('A') && s2l.includes('B'), 'os dois ligados: o rodizio de sempre entre eles', s2l)
r = await chave(TK.hay, 'cob_haynan', NUM_A, false)
r = await chave(TK.hay, 'cob_haynan', NUM_B, false)
t(r.st === 200 && r.j.on === false && chaveNoBanco(NK_A) === '' && chaveNoBanco(NK_B) === '', 'desligar apaga a chave', JSON.stringify(r.j))
const antesSemChave = marcas("origem = 'rodizio'").length
let s0 = ''
for (const f of ['5511970000070', '5511970000071', '5511970000072', '5511970000073']) s0 += await clica(f)
t(s0.includes('A') && s0.includes('B') && marcas("origem = 'rodizio'").length === antesSemChave + 4, 'TODOS DESLIGADOS: volta o padrao (os dois dividem)', s0)

r = await chave(TK.gui, 'cob_haynan', NUM_B, true)
t(r.st === 403 && chaveNoBanco(NK_B) === '', 'vendedor nao mexe na chave do cobrador', String(r.st))
r = await chave(TK.hay, 'cob_bryan', '(11) 92733-5679', true)
t(r.st === 403, 'um cobrador nao mexe na chave do outro', String(r.st))
mexe((d) => d.chips.forEach((c) => { if (c.id === 2) c.em_uso = false }))
r = await chave(TK.hay, 'cob_haynan', NUM_B, true)
t(r.st === 409 && chaveNoBanco(NK_B) === '' && /Em uso/.test(String(r.j && r.j.error)), 'numero que nao esta Em uso nao liga (e diz por que)', r.st + ' ' + JSON.stringify(r.j))
r = await chave(TK.hay, 'cob_haynan', NUM_B, false)
t(r.st === 200, 'mas desligar sempre pode', String(r.st))
mexe((d) => d.chips.forEach((c) => { if (c.id === 2) c.em_uso = true }))
r = await chave(TK.hay, 'cob_haynan', NUM_B, true)
const lnk = await clica('5511970000074')
t(lnk === 'B', 'e o link segue a chave no primeiro clique depois de ligar', lnk)
r = await req('GET', '/api/swweb/numeros', TK.dir)
const nH = ((r.j && r.j.numeros) || []).filter((n) => n.at === 'cob_haynan')
const nB2 = nH.find((n) => String(n.numero).replace(/\D/g, '').endsWith('92860587')), nA2 = nH.find((n) => String(n.numero).replace(/\D/g, '').endsWith('91980514'))
t(nA2 && nB2 && nA2.cob_rodizio === 2 && nB2.ligado === true && nA2.ligado === false && nB2.cob_recebe === true && nA2.cob_recebe === false,
  'a lista do SellWave Web manda a chave, o rodizio e quem recebe', JSON.stringify(nH.map((n) => ({ n: n.numero, l: n.ligado, rod: n.cob_rodizio, rec: n.cob_recebe }))))
r = await chave(TK.hay, 'cob_haynan', NUM_B, false)

console.log('\nCOBRADOR COM UM NUMERO SO: nada muda, nada e gravado')
await regra({ modo: 'fixo', alvo: 'cob_bryan' })
const nB = marcas().length
t(await clica('5511970000031') === 'Y' && await clica('5511970000032') === 'Y', 'os clientes do Bryan caem no numero dele', '')
t(marcas().length === nB && marcas("at = 'cob_bryan'").length === 0, 'e nenhuma marca e criada', String(marcas().length))
r = await req('GET', '/entrega/' + b36('5515900000001'))
t(r.st === 302 && (r.loc.startsWith(WA_HAY) || r.loc.startsWith(WA_H2)), 'cliente com pedido do Haynan continua caindo num numero do Haynan', r.loc)

console.log('\nESCOLHER QUEM RECEBE E A PORCENTAGEM (03/12/2026)')
user('cob_vini', 'vini', 'Vinicius', 'cobrador', 3)
{
  // o Haynan fica de fora: so Vinicius e Bryan recebem
  r = await regra({ modo: 'partes', partes: { cob_vini: 70, cob_bryan: 20 } })
  t(r.st === 400 && /somam 90%/.test(String(r.j && r.j.error)), 'porcentagem que nao fecha 100 nao salva, e diz quanto deu', r.st + ' ' + JSON.stringify(r.j))
  r = await regra({ modo: 'partes', partes: {} })
  t(r.st === 400, 'sem ninguem escolhido nao salva', String(r.st))
  r = await regra({ modo: 'partes', partes: { cob_vini: 70, vend_gui: 30 } })
  t(r.st === 400, 'vendedor nao entra na divisao da cobranca', String(r.st))
  r = await regra({ modo: 'partes', partes: { cob_vini: 70, cob_bryan: 30 } })
  t(r.st === 200 && r.j.regra.quem.sort().join() === 'cob_bryan,cob_vini' && r.j.regra.partes.cob_vini === 70, '70/30 salva, e quem recebe sai das porcentagens', JSON.stringify(r.j))
  await new Promise((z) => setTimeout(z, 5))
  let n = 0
  const cria = () => { n++; return { id: String(Date.now() + n), nome: 'Parte ' + n, col: 'A Enviar', vl: 497, hist: [], at: n % 2 ? 'vend_gui' : 'vend_kev', wa: '55119600' + String(10000 + n) } }
  const donos = []
  for (let i = 0; i < 10; i++) { const [x] = poe(cria()); await batida(); donos.push(doId(x.id).cob) }
  const c = (id, l = donos) => l.filter((x) => x === id).length
  t(c('cob_vini') === 7 && c('cob_bryan') === 3 && c('cob_haynan') === 0, '10 pedidos um a um: 7 pro Vinicius, 3 pro Bryan, nenhum pro que esta fora', donos.join(','))
  t(donos.slice(0, 4).includes('cob_bryan'), 'o de 30% nao espera o fim da fila pra receber', donos.join(','))
  const lote = poe(...Array.from({ length: 40 }, cria)); await batida()
  const d40 = lote.map((x) => doId(x.id).cob)
  t(c('cob_vini', d40) === 28 && c('cob_bryan', d40) === 12, '40 de uma vez: 28 e 12', c('cob_vini', d40) + ' / ' + c('cob_bryan', d40))
  // o cliente de um pedido do Vinicius escreveu pro Bryan: o pedido e do Bryan, e os proximos compensam
  const d = ler(); let passou = 0
  for (const l of d.leads) if (passou < 5 && l.cob === 'cob_vini' && /^Parte/.test(l.nome)) { l.cob = 'cob_bryan'; passou++ }
  sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d))
  const mais = poe(...Array.from({ length: 50 }, cria)); await batida()
  const tot = ler().leads.filter((l) => /^Parte/.test(l.nome))
  t(mais.length === 50 && c('cob_vini', tot.map((l) => l.cob)) === 70 && c('cob_bryan', tot.map((l) => l.cob)) === 30, '5 pedidos trocaram de dono no caminho: em 100, continua 70 e 30', c('cob_vini', tot.map((l) => l.cob)) + ' / ' + c('cob_bryan', tot.map((l) => l.cob)))
  r = await req('GET', '/api/cob/regra', TK.dir)
  t(r.j.novos && r.j.novos.cob_vini === 70 && r.j.novos.cob_bryan === 30 && r.j.novos.cob_haynan === 0, 'a tela recebe quantos cada um ja pegou desde que a regra foi salva', JSON.stringify(r.j.novos))
  // o link do cliente novo segue a mesma regra: quem esta fora nunca atende cliente novo
  const links = []
  for (let i = 0; i < 6; i++) { const x = await req('GET', '/entrega/' + b36('55119700' + (20000 + i))); links.push(x.loc) }
  t(links.every((x) => !x.startsWith(WA_HAY)), 'o link de acompanhar pedido nao manda cliente novo pro que esta fora', links.map((x) => x.slice(14, 27)).join(' '))
  const antigo = ler().leads.find((l) => l.wa === '5515900000001')
  t(antigo && antigo.cob === 'cob_haynan', 'e o que ja era do Haynan continua com ele', antigo && antigo.cob)

  // `quem` nos outros modos
  r = await regra({ modo: 'menos', quem: ['cob_haynan', 'cob_bryan'] })
  const l2 = poe(...Array.from({ length: 8 }, cria)); await batida()
  t(r.st === 200 && l2.every((x) => doId(x.id).cob !== 'cob_vini'), '"quem tem menos" so entre os dois escolhidos', l2.map((x) => doId(x.id).cob).join(','))
  r = await regra({ modo: 'vendedor', quem: ['cob_vini', 'cob_bryan'], porVend: { vend_gui: 'cob_haynan', vend_kev: 'cob_vini' } })
  const l3 = poe({ ...cria(), at: 'vend_gui' }, { ...cria(), at: 'vend_kev' }); await batida()
  t(doId(l3[0].id).cob !== 'cob_haynan' && doId(l3[1].id).cob === 'cob_vini', 'por vendedor: quem esta fora nao recebe nem do vendedor dele', l3.map((x) => doId(x.id).cob).join(','))
  r = await regra({ modo: 'menos', quem: ['nao_existe'] }); t(r.st === 400, 'cobrador que nao existe nao entra', String(r.st))
  // quem recebia saiu da casa: a regra nao para a operacao
  await regra({ modo: 'partes', partes: { cob_vini: 100 } })
  sq.prepare("UPDATE users SET archived=1 WHERE id='cob_vini'").run()
  const [l4] = poe(cria()); await batida()
  t(['cob_bryan', 'cob_haynan'].includes(doId(l4.id).cob), 'o unico escolhido foi arquivado: o pedido novo vai pros que ficaram, nunca fica sem dono', doId(l4.id).cob)
}

console.log('\n' + ok + ' de ' + (ok + mau) + ' conferencias passaram')
process.exit(mau ? 1 : 0)
