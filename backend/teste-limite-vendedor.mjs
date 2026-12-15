// O TETO DE LEADS DO DIA AGORA E DO VENDEDOR TAMBEM (28/10/2026, POST /api/chip/limite).
//
// Pedido do Bruno: "gostaria tambem que fosse possivel para os meus vendedores conseguirem fazer a
// edicao do limite. Eles vao poder controlar o limite de chegada de cada um dos numeros tambem.
// Quero deixar esse controle na mao deles, porque eles vao ter mais autonomia no dia a dia."
//
// O QUE ESTE TESTE GUARDA, e cada linha e um jeito de a coisa dar errado:
//  - o vendedor mexe NO DELE e so nele. A trava olha o `at` do CHIP NO BANCO, nunca o que veio no
//    corpo: mandar o numero do colega na mao tem que tomar 403;
//  - o corte casa x afiliado continua de pe pelo `afl` do PROPRIO chip. Sem ele, o afiliado mudaria
//    o teto de um numero da casa sabendo so os 8 digitos;
//  - 100 e o teto DE VERDADE, no servidor. Botao e sugestao, trava e servidor: mandar 150 na mao
//    grava 100;
//  - numero SEM DONO (a prateleira "Disponiveis") e numero EM AQUECIMENTO nao tem `lim_dia` que
//    valha - num quem manda e ninguem, no outro quem manda e a rampa - e gravar ali faria a tela
//    mostrar um teto que a distribuicao ignora;
//  - o gestor de trafego (roleta resumida) nao mexe em teto, igual na dash.
//
// A REGRA DOS 50 (15/12/2026, pedido do Bruno depois do Kevin por um numero em "sem limite" e receber
// 109 leads nele e 2 no outro): quem nao e da direcao nunca poe "sem limite", vai ate 50 sempre e so
// passa de 50 no dia em que DOIS numeros dele chegaram a 50 leads novos, contando o numero que caiu
// e saiu do nome dele (conta pelo dono da hora, `inst` do lead). Baixar nunca e recusado. O que o
// vendedor sobe acima de 50 volta pra 50 depois da meia-noite (passo 'agenda' do cron); o que a
// direcao poe fica. Os testes do Guilherme subindo pra 100 e mandando -5 mudaram por isso.
//
// Roda a ROTA DE VERDADE (bundle do wrangler) contra um D1 de mentira. Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-limite-vendedor.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
const schema = JSON.parse(readFileSync('C:/Users/bruno/Desktop/Sale Made Inc/AXION/backend/teste-pedido-refeito-schema.json', 'utf8'))
const sq = new DatabaseSync(':memory:')
for (const o of schema) { try { sq.exec(o.sql) } catch (_) {} }
sq.exec('CREATE TABLE IF NOT EXISTS wa_lead (phone TEXT PRIMARY KEY, inst TEXT, num TEXT, src TEXT, ts INTEGER, pid TEXT, ttclid TEXT)')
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
user('dir', 'dir', 'Diretor', 'diretor')
user('vend_kevin', 'kevin', 'Kevin', 'atendente')
user('vend_gui', 'gui', 'Guilherme', 'atendente')
user('traf', 'traf', 'Diego', 'gestor')
user('gio', 'gio', 'Giovane', 'afiliado', 'afl_3d767329')
// Token HEXADECIMAL: o _authSessao casa /^Bearer\s+([a-f0-9]{64})$/ e devolve 401 em qualquer outra
// letra, antes de olhar o banco.
const TK = { dir: 'd'.repeat(64), kevin: 'a'.repeat(64), gui: 'b'.repeat(64), traf: 'c'.repeat(64), gio: 'e'.repeat(64) }
for (const [k, id] of [['dir', 'dir'], ['kevin', 'vend_kevin'], ['gui', 'vend_gui'], ['traf', 'traf'], ['gio', 'gio']]) {
  sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[k], id, exp)
}

const ST = [
  { id: 'st_em', label: 'Em Uso', papel: 'em_uso' },
  { id: 'st_disp', label: 'Disponível' },
  { id: 'st_aq', label: 'Em Aquecimento', papel: 'aquecimento' },
]
const estado = {
  wa_statuses: ST,
  chips: [
    { id: 1, num: '(17) 99701-1859', at: 'vend_kevin', st: 'ativo', wa_st: 'st_em', em_uso: true, lim_dia: 70 },
    { id: 2, num: '(81) 99227-7130', at: 'vend_gui', st: 'ativo', wa_st: 'st_em', em_uso: true, lim_dia: 50 },
    // sem dono: a prateleira "Disponiveis"
    { id: 3, num: '(15) 97400-8709', at: '', st: 'ativo', wa_st: 'st_disp', lim_dia: 70 },
    // numa coluna do cadastro: tambem nao e de ninguem
    { id: 4, num: '(15) 90000-0004', at: 'ccol_1', st: 'ativo', wa_st: 'st_disp' },
    // AQUECENDO com dono: quem manda no teto dele e a rampa
    { id: 5, num: '(15) 90000-0005', at: 'vend_kevin', st: 'aquecimento', wa_st: 'st_aq', warm_start: '2026-10-25' },
    // do mundo do AFILIADO
    { id: 6, num: '(15) 90000-0007', at: 'gio', st: 'ativo', wa_st: 'st_em', em_uso: true, afl: 'afl_3d767329', lim_dia: 50 },
    // o SEGUNDO numero do Guilherme, e um que era dele e CAIU (hoje sem dono, na prateleira)
    { id: 7, num: '(19) 99598-3293', at: 'vend_gui', st: 'ativo', wa_st: 'st_em', em_uso: true, lim_dia: 50, dist: 'limite' },
    { id: 8, num: '(49) 98888-0001', at: '', st: 'ativo', wa_st: 'st_disp' },
  ],
  pressels: [{ id: 'p1', vendedores: [] }],
  leads: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado))

// O bundle importa cloudflare:sockets, que o node nao abre: vira uma classe vazia numa copia ao lado.
const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-limite.mjs'
writeFileSync(copia, fonte)
// O PLACAR DO DIA FICA 30 s EM MEMORIA (_leadsHojePorNumero). Depois de pôr lead no banco, o teste
// importa o modulo de novo (outra copia, memoria zerada), como uma requisicao em outro isolate.
let _v = 0
let worker = (await import(pathToFileURL(copia).href + '?v=' + (_v++))).default
const novoIsolate = async () => { worker = (await import(pathToFileURL(copia).href + '?v=' + (_v++))).default }
const pend = []
const env = { DB }, ctx = { waitUntil: (p) => pend.push(Promise.resolve(p).catch(() => {})), passThroughOnException: () => {} }
const agoraS = Math.floor(Date.now() / 1000)
let _ph = 0
const leads = (num, n, at) => {
  const inst = 'ax_' + at + '_' + String(num).replace(/\D/g, '').slice(-8)
  for (let k = 0; k < n; k++) sq.prepare('INSERT INTO wa_lead (phone, inst, num, src, ts) VALUES (?,?,?,?,?)').run('5511' + String(300000000 + _ph++), inst, num, 'code', agoraS - 60)
}
const chipNoBanco = (num) => {
  const d = JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
  const nk = String(num).replace(/\D/g, '').slice(-8)
  return (d.chips || []).find((x) => String(x.num).replace(/\D/g, '').slice(-8) === nk) || {}
}
const mexeChip = (num, f) => {
  const d = JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
  const nk = String(num).replace(/\D/g, '').slice(-8)
  const c = (d.chips || []).find((x) => String(x.num).replace(/\D/g, '').slice(-8) === nk)
  f(c)
  sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d))
}
const hojeBR = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10)
const ontemBR = new Date(Date.now() - 27 * 3600000).toISOString().slice(0, 10)
// Uma batida do cron no passo 'agenda' (o rodizio e conexao, agenda, conexao, agenda, manutencao)
const batidaAgenda = async () => {
  let alvo = Math.floor(Date.now() / 60000)
  while (alvo % 5 !== 1) alvo++
  sq.prepare("DELETE FROM app_config WHERE key IN ('cron_lock','cron_passo_ult')").run()
  const ol = console.log, oe = console.error
  console.log = () => {}; console.error = () => {}
  try { await worker.scheduled({ scheduledTime: alvo * 60000, cron: '* * * * *' }, env, ctx); while (pend.length) await pend.shift() }
  finally { console.log = ol; console.error = oe }
}
const lista = async (tk) => { const r = await worker.fetch(new Request('https://x/api/swweb/numeros', { headers: { authorization: 'Bearer ' + tk, 'x-sw-maquina': 'mteste0000000001', 'x-sw-versao': '1.26.35' } }), env, ctx); return r.json() }
const grava = async (tk, num, lim) => {
  const r = await worker.fetch(new Request('https://x/api/chip/limite', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json', 'x-sw-maquina': 'm'.repeat(16), 'x-sw-versao': '1.25.36' },
    body: JSON.stringify({ num: String(num).replace(/\D/g, ''), lim }),
  }), env, ctx)
  return { st: r.status, j: await r.json().catch(() => ({})) }
}
// O que REALMENTE ficou gravado, lido do banco e nao da resposta: resposta otimista ja mentiu antes.
const limNoBanco = (num) => {
  const d = JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
  const nk = String(num).replace(/\D/g, '').slice(-8)
  const c = (d.chips || []).find((x) => String(x.num).replace(/\D/g, '').slice(-8) === nk)
  return c ? (c.lim_dia === undefined ? 'sem campo' : c.lim_dia) : 'sem chip'
}

let ok = 0, mau = 0
const t = (c, o, d) => { if (c) { ok++; console.log('  ok    ' + o) } else { mau++; console.log('  FALHOU ' + o + (d ? '  -> ' + d : '')) } }

console.log('\nA DIRECAO MEXE EM QUALQUER UM')
let r = await grava(TK.dir, '(17) 99701-1859', 30)
t(r.st === 200 && r.j.ok && r.j.lim === 30, 'o diretor baixa o teto do numero do Kevin pra 30', JSON.stringify(r))
t(limNoBanco('(17) 99701-1859') === 30, 'e o 30 esta no banco', String(limNoBanco('(17) 99701-1859')))

console.log('\nO VENDEDOR MEXE NO DELE, ATE 50 (28/10 e 15/12/2026)')
r = await grava(TK.gui, '(81) 99227-7130', 30)
t(r.st === 200 && r.j.lim === 30, 'o Guilherme baixa o teto do numero DELE pra 30', JSON.stringify(r))
t(limNoBanco('(81) 99227-7130') === 30, 'e ficou gravado', String(limNoBanco('(81) 99227-7130')))
r = await grava(TK.gui, '(81) 99227-7130', 50)
t(r.st === 200 && r.j.lim === 50, 'e sobe de volta pra 50, que e sempre dele', JSON.stringify(r))

console.log('\nSEM LIMITE, SO A DIRECAO (15/12/2026)')
r = await grava(TK.gui, '(81) 99227-7130', 0)
t(r.st === 403 && /Sem limite só a direção/.test(String(r.j.error || '')), 'o vendedor NAO poe sem limite, e a mensagem diz por que', JSON.stringify(r))
r = await grava(TK.gui, '(81) 99227-7130', -5)
t(r.st === 403, 'nem mandando numero negativo na mao (vira 0)', JSON.stringify(r))
t(limNoBanco('(81) 99227-7130') === 50, 'e o teto continua 50 no banco', String(limNoBanco('(81) 99227-7130')))

console.log('\nACIMA DE 50 SO COM DOIS NUMEROS QUE CHEGARAM A 50 HOJE')
r = await grava(TK.gui, '(81) 99227-7130', 100)
t(r.st === 403 && /Hoje: 0 de 2/.test(String(r.j.error || '')), 'sem nenhum numero cheio hoje, 100 e recusado e ele ve quantos faltam', JSON.stringify(r))
t(limNoBanco('(81) 99227-7130') === 50, 'e nada mudou no banco', String(limNoBanco('(81) 99227-7130')))
leads('5581992277130', 50, 'vend_gui')
leads('5519995983293', 49, 'vend_gui')
leads('5517997011859', 60, 'vend_kevin')   // lead de OUTRO vendedor nao conta pro Guilherme
await novoIsolate()
r = await grava(TK.gui, '(81) 99227-7130', 70)
t(r.st === 403 && /Hoje: 1 de 2/.test(String(r.j.error || '')), 'um numero com 50 e outro com 49: ainda nao (49 nao chegou a 50)', JSON.stringify(r))
// O NUMERO QUE CAIU CONTA (pedido dele: "isso tambem conta dos chips que acabaram caindo mas estavam
// com ele"). O (49) 98888-0001 hoje esta na prateleira, sem dono; os leads dele chegaram no Guilherme.
leads('5549988880001', 50, 'vend_gui')
await novoIsolate()
r = await grava(TK.gui, '(81) 99227-7130', 100)
t(r.st === 200 && r.j.lim === 100, 'com o numero que caiu chegando a 50, sao dois: libera o 100', JSON.stringify(r))
t(chipNoBanco('(81) 99227-7130').lim_vend === hojeBR, 'e o chip leva a marca do dia (volta pra 50 depois da meia-noite)', JSON.stringify(chipNoBanco('(81) 99227-7130')))

console.log('\nE SO NO DELE')
r = await grava(TK.gui, '(17) 99701-1859', 100)
t(r.st === 403, 'o Guilherme NAO mexe no numero do Kevin, mesmo mandando na mao', JSON.stringify(r))
t(limNoBanco('(17) 99701-1859') === 30, 'o teto do Kevin continua 30', String(limNoBanco('(17) 99701-1859')))

console.log('\nO CORTE CASA x AFILIADO')
r = await grava(TK.gio, '(17) 99701-1859', 100)
t(r.st === 404, 'o afiliado nao enxerga numero da casa nem sabendo os 8 digitos', JSON.stringify(r))
r = await grava(TK.gio, '(15) 90000-0007', 70)
t(r.st === 200 && r.j.lim === 70, 'mas mexe no numero do mundo dele', JSON.stringify(r))
r = await grava(TK.dir, '(15) 90000-0007', 30)
t(r.st === 200, 'e a direcao da casa alcanca o numero do afiliado (ela manda na operacao)', JSON.stringify(r))

console.log('\nO TETO DE 100 E DO SERVIDOR, NAO DO BOTAO')
r = await grava(TK.gui, '(81) 99227-7130', 150)
t(r.st === 200 && r.j.lim === 100, 'mandar 150 na mao grava 100', JSON.stringify(r))
t(limNoBanco('(81) 99227-7130') === 100, 'e o banco tem 100, nao 150', String(limNoBanco('(81) 99227-7130')))
r = await grava(TK.dir, '(81) 99227-7130', -5)
t(r.st === 200 && r.j.lim === 0, 'a direcao mandando negativo vira 0 (sem limite), nao erro', JSON.stringify(r))
t(limNoBanco('(81) 99227-7130') === 'sem campo', 'e "sem limite" APAGA o campo, nao grava zero', String(limNoBanco('(81) 99227-7130')))
t(!('lim_vend' in chipNoBanco('(81) 99227-7130')), 'e o que a direcao poe nao leva a marca do vendedor', JSON.stringify(chipNoBanco('(81) 99227-7130')))

console.log('\nONDE O CAMPO NAO VALE, A ROTA RECUSA')
r = await grava(TK.dir, '(15) 97400-8709', 50)
t(r.st === 400, 'numero sem vendedor (Disponiveis) nao tem teto pra mexer', JSON.stringify(r))
t(limNoBanco('(15) 97400-8709') === 70, 'e a sobra dele nao foi tocada', String(limNoBanco('(15) 97400-8709')))
r = await grava(TK.dir, '(15) 90000-0004', 50)
t(r.st === 400, 'chip numa coluna do cadastro tambem nao', JSON.stringify(r))
r = await grava(TK.kevin, '(15) 90000-0005', 50)
t(r.st === 400 && /rampa/i.test(String(r.j.error || '')), 'em aquecimento quem manda e a rampa, e a mensagem diz isso', JSON.stringify(r))
t(limNoBanco('(15) 90000-0005') === 'sem campo', 'e nada foi gravado nele', String(limNoBanco('(15) 90000-0005')))

console.log('\nQUEM NAO PODE')
r = await grava(TK.traf, '(17) 99701-1859', 50)
t(r.st === 403, 'o gestor de trafego nao mexe em teto (roleta resumida), igual na dash', JSON.stringify(r))
r = await grava('f'.repeat(64), '(17) 99701-1859', 50)
t(r.st === 401, 'sem sessao valida, 401', JSON.stringify(r))
r = await grava(TK.dir, '(15) 99999-9999', 50)
t(r.st === 404, 'numero que nao existe, 404', JSON.stringify(r))
r = await grava(TK.dir, '123', 50)
t(r.st === 400, 'numero curto demais, 400', JSON.stringify(r))

console.log('\nBAIXAR NUNCA E RECUSADO')
r = await grava(TK.dir, '(17) 99701-1859', 100)
t(r.st === 200 && !('lim_vend' in chipNoBanco('(17) 99701-1859')), 'a direcao poe o numero do Kevin em 100 (sem marca)', JSON.stringify(r))
r = await grava(TK.kevin, '(17) 99701-1859', 80)
t(r.st === 200 && r.j.lim === 80, 'o Kevin, sem numero cheio nenhum, baixa de 100 pra 80', JSON.stringify(r))
t(chipNoBanco('(17) 99701-1859').lim_vend === hojeBR, 'e o 80 dele leva a marca do dia', JSON.stringify(chipNoBanco('(17) 99701-1859')))
r = await grava(TK.kevin, '(17) 99701-1859', 90)
t(r.st === 403, 'mas subir de 80 pra 90 ja e passar de 50 sem os dois numeros: recusado', JSON.stringify(r))
r = await grava(TK.kevin, '(17) 99701-1859', 0)
t(r.st === 403, 'e sem limite tambem nao', JSON.stringify(r))

console.log('\nO APP RECEBE O QUE PODE GRAVAR')
await novoIsolate()
let L = await lista(TK.kevin)
let n1 = (L.numeros || []).find((x) => String(x.numero || x.num || '').replace(/\D/g, '').endsWith('97011859')) || {}
t(n1.lim_sem === false && n1.lim_max === 80 && /Hoje: 1 de 2/.test(String(n1.lim_regra || '')),
  'Kevin: sem "Sem limite", maximo = o teto de agora (so baixa), e a regra com o placar', JSON.stringify({ lim_sem: n1.lim_sem, lim_max: n1.lim_max, lim_regra: n1.lim_regra }))
L = await lista(TK.gui)
let n2 = (L.numeros || []).find((x) => String(x.numero || x.num || '').replace(/\D/g, '').endsWith('95983293')) || {}
t(n2.lim_sem === false && n2.lim_max === 100 && /até a meia-noite/.test(String(n2.lim_regra || '')),
  'Guilherme, com os dois numeros cheios: vai ate 100 hoje', JSON.stringify({ lim_sem: n2.lim_sem, lim_max: n2.lim_max, lim_regra: n2.lim_regra }))
L = await lista(TK.dir)
let n3 = (L.numeros || []).find((x) => String(x.numero || x.num || '').replace(/\D/g, '').endsWith('97011859')) || {}
t(n3.lim_sem === true && n3.lim_max === 100 && !n3.lim_regra, 'a direcao: sem limite e 100, sem regra nenhuma', JSON.stringify({ lim_sem: n3.lim_sem, lim_max: n3.lim_max, lim_regra: n3.lim_regra }))

console.log('\nA MEIA-NOITE: O QUE O VENDEDOR SUBIU VOLTA PRA 50')
mexeChip('(17) 99701-1859', (c) => { c.lim_vend = ontemBR })                         // o Kevin subiu ontem (80)
mexeChip('(19) 99598-3293', (c) => { c.lim_dia = 100; c.lim_vend = hojeBR })         // o Guilherme subiu hoje
r = await grava(TK.dir, '(81) 99227-7130', 70)                                        // a direcao pos 70
await batidaAgenda()
t(limNoBanco('(17) 99701-1859') === 50 && !('lim_vend' in chipNoBanco('(17) 99701-1859')), 'o 80 de ontem do Kevin voltou pra 50 e perdeu a marca', JSON.stringify(chipNoBanco('(17) 99701-1859')))
t(limNoBanco('(19) 99598-3293') === 100 && chipNoBanco('(19) 99598-3293').lim_vend === hojeBR, 'o 100 de HOJE continua (so volta amanha)', JSON.stringify(chipNoBanco('(19) 99598-3293')))
t(limNoBanco('(81) 99227-7130') === 70, 'o 70 que a direcao pos fica', String(limNoBanco('(81) 99227-7130')))
const marca = (sq.prepare("SELECT value FROM app_config WHERE key='lim_vend_volta'").get() || {}).value
t(marca === hojeBR, 'e o dia fica anotado: a proxima batida nem le os chips', String(marca))
mexeChip('(17) 99701-1859', (c) => { c.lim_dia = 90; c.lim_vend = ontemBR })
await batidaAgenda()
t(limNoBanco('(17) 99701-1859') === 90, 'no mesmo dia uma segunda batida nao mexe de novo (ja passou a meia-noite)', String(limNoBanco('(17) 99701-1859')))

console.log('\n' + ok + ' certos, ' + mau + ' errados')
process.exit(mau ? 1 : 0)
