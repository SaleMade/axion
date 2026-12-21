// ENDERECO CORRIGIDO DEPOIS DE IR PRA PAYLOG (21/12/2026). Pedido do Bruno: os vendedores corrigem o
// endereco dos pedidos parados e o pedido segue pra PayLog. A API do AfterPayLog nao troca endereco, entao
// a correcao fica no pedido (marca end_corr) e a direcao e avisada pra trocar no painel deles.
//
// O QUE ESTE TESTE GUARDA:
//  - mudar o endereco de pedido da PayLog que ainda nao saiu marca end_corr (quem, quando), poe a nota no
//    historico e avisa a direcao (sino + celular), uma vez por hora;
//  - pedido ja enviado, da Five, nao aceito ou de afiliado nao marca; quem nao e dono nao mexe;
//  - "Ja troquei na PayLog" (end_corr_ok) e so da direcao/gerente, e corrigir de novo abre outra vez.
//
// Roda o worker DE VERDADE (bundle do wrangler) contra um D1 de mentira, com o envio FCM interceptado.
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-endereco-corrigido.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-endereco-corrigido.mjs <dir>/worker.js'); process.exit(2) }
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

// ── a rede: so o FCM interessa; o resto do cron fala com o vazio ──
let enviados = []
globalThis.fetch = async (u, o) => {
  const url = String(u)
  if (url.includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'ya29.fingido', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } })
  if (url.includes('fcm.googleapis.com')) {
    const m = JSON.parse(String(o.body)).message
    enviados.push({ para: m.token, titulo: m.notification.title, corpo: m.notification.body })
    return new Response(JSON.stringify({ name: 'projects/x/messages/1' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
}
const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', par.privateKey))
const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(pkcs8).toString('base64').replace(/(.{64})/g, '$1\n') + '\n-----END PRIVATE KEY-----\n'
const SA = JSON.stringify({ type: 'service_account', project_id: 'sellwave-teste', client_email: 'push@sellwave-teste.iam.gserviceaccount.com', private_key: pem, token_uri: 'https://oauth2.googleapis.com/token' })
const vapid = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const VAPID_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', vapid.privateKey))

// ── gente e aparelhos ──
const exp = Math.floor(Date.now() / 1000) + 86400
const user = (id, nome, role, pct) => sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role,com_pct) VALUES (?,?,?,?,?,?,?)')
  .run(id, id, 'x', nome, nome.slice(0, 2).toUpperCase(), role, pct || 0)
user('dir', 'Diretor', 'diretor', 0)
user('vend', 'Vendedor', 'atendente', 10)
user('cob_a', 'Cobrador A', 'cobrador', 3)
user('cob_b', 'Cobrador B', 'cobrador', 4)
const TK = { dir: 'd'.repeat(64), coba: 'e'.repeat(64), vend: 'f'.repeat(64), outro: 'a'.repeat(64) }
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.dir, 'dir', exp)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.coba, 'cob_a', exp)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.vend, 'vend', exp)
user('outro', 'Outro Vendedor', 'atendente', 10)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.outro, 'outro', exp)
sq.exec('CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, chave TEXT, ua TEXT, criado_em INTEGER, visto_em INTEGER, falhas INTEGER DEFAULT 0)')
for (const c of ['som INTEGER DEFAULT 1', 'vibrar INTEGER DEFAULT 1', 'toque TEXT', 'canais TEXT', 'ultimo_erro TEXT']) { try { sq.exec('ALTER TABLE push_subs ADD COLUMN ' + c) } catch (_) {} }
sq.exec('CREATE TABLE IF NOT EXISTS push_avisos (chave TEXT PRIMARY KEY, ts INTEGER)')
for (const id of ['dir', 'vend', 'cob_a', 'cob_b']) sq.prepare("INSERT INTO push_subs (endpoint,user_id,p256dh,auth,som,vibrar,toque) VALUES (?,?,'','',1,1,'caixa')").run('fcm:' + id, id)


// ── os pedidos ──
const lead = (id, extra) => ({ id, nome: 'Cliente ' + id, at: 'vend', cob: 'cob_a', col: 'A Enviar', orig: 'Manual', aceito: true, vl: 497,
  cep: '20000-000', end: 'Rua Velha', num: '10', bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ', transp: '', track: '', hist: [], ...extra })
const estado = {
  leads: [
    lead('P', { five_id: 'PL-ORDPARADO' }),                       // na PayLog, ainda nao saiu
    lead('S', { five_id: 'PL-ORDSAIU', col: 'Enviado', track: 'AA123BR' }),   // ja saiu
    lead('F', { five_id: 'f1e2d3c4-five' }),                       // da Five, nao da PayLog
    lead('N', { five_id: '', aceito: false }),                     // ainda nao aceito (nao foi pra PayLog)
    lead('G', { five_id: 'PL-ORDAFL', afl: 'afl_x' }),             // de afiliado (a PayLog e outra)
    lead('D', { five_id: 'PL-ORDDIRECAO', at: 'dir', cob: '' }),   // venda da propria direcao
  ],
  chips: [], pressels: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version,updated_at,updated_by) VALUES (1,?,1,0,?)').run(JSON.stringify(estado), 'teste')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
// o aviso da vigia nao tem rota propria (roda no cron, depois de perguntar a PayLog pedido a pedido):
// o teste chama a funcao direto, exportada so nesta copia do bundle
const copia = bundle.replace(/\.js$/, '') + '-teste-endereco.mjs'
writeFileSync(copia, fonte + '\nexport { _plAvisaNaoLiberados as __plAvisa };\n')
const modulo = await import(pathToFileURL(copia).href)
const worker = modulo.default
const env = { DB, VAPID_JWK, FCM_SERVICE_ACCOUNT: SA }
const pend = []
const ctx = { waitUntil: (p) => pend.push(Promise.resolve(p).catch(() => {})), passThroughOnException: () => {} }
const api = async (tk, id, patch) => {
  const ol = console.log; console.log = () => {}
  try {
    const r = await worker.fetch(new Request('https://x/api/lead/' + id, {
      method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify({ patch }),
    }), env, ctx)
    while (pend.length) await pend.shift()
    return { st: r.status, j: await r.json().catch(() => ({})) }
  } finally { console.log = ol }
}
const ler = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
const doId = (id) => (ler().leads || []).find((l) => l.id === id) || {}
const pra = (quem) => enviados.filter((e) => e.para === quem)
const sino = () => (ler().notifs || []).filter((n) => n.type === 'endereco')

let ok = 0, mau = 0
const t = (c, o, d) => { if (c) { ok++; console.log('  ok    ' + o) } else { mau++; console.log('  FALHOU ' + o + (d ? '  -> ' + d : '')) } }

console.log('\nO VENDEDOR CORRIGE O ENDERECO DE UM PEDIDO QUE JA ESTA NA PAYLOG')
{
  enviados = []
  const r = await api(TK.vend, 'P', { cep: '20040-002', end: 'Rua Nova', num: '45' })
  const l = doId('P')
  t(r.st === 200 && l.cep === '20040-002' && l.end === 'Rua Nova', 'o endereco novo gravou', JSON.stringify(r.j))
  t(r.j.end_corr && r.j.end_corr.por === 'vend' && !r.j.end_corr.ok, 'a resposta traz a marca (a tela troca o card sem reler o quadro)', JSON.stringify(r.j))
  t(l.end_corr && l.end_corr.por === 'vend' && l.end_corr.ts > 0 && !l.end_corr.ok, 'marca end_corr com quem corrigiu', JSON.stringify(l.end_corr))
  t((l.hist || []).some((h) => /falta trocar na PayLog \(ORDPARADO\)/.test(h.note || '')), 'o historico diz que falta trocar na PayLog, com o codigo', JSON.stringify(l.hist))
  t(pra('dir').length === 1 && pra('dir')[0].titulo === 'Endereço corrigido: falta trocar na PayLog' && /Vendedor corrigiu o endereço de Cliente P \(Rio de Janeiro\/RJ\)/.test(pra('dir')[0].corpo), 'a direcao recebe no celular, com quem, cliente e cidade', JSON.stringify(enviados))
  t(pra('vend').length === 0 && pra('cob_a').length === 0, 'quem corrigiu e o cobrador nao recebem esse aviso', JSON.stringify(enviados))
  t(sino().length === 1 && sino()[0].to === 'diretor' && /\?pedido=P$/.test(sino()[0].link), 'entra no sino da direcao, abrindo o pedido', JSON.stringify(sino()))
}

console.log('\nCORRIGIR DE NOVO NA MESMA HORA NAO AVISA DE NOVO (mas a marca acompanha)')
{
  enviados = []
  const antes = (doId('P').end_corr || {}).ts
  await new Promise((r) => setTimeout(r, 5))
  const r = await api(TK.vend, 'P', { num: '47' })
  t(r.st === 200 && doId('P').num === '47', 'gravou o numero', JSON.stringify(r.j))
  t(enviados.length === 0 && sino().length === 1, 'sem segundo aviso na mesma hora', JSON.stringify(enviados))
  t((doId('P').end_corr || {}).ts >= antes, 'a marca e da ultima correcao')
}

console.log('\nSALVAR SEM MUDAR O ENDERECO NAO MARCA')
{
  const r = await api(TK.vend, 'F', { obs: 'cliente pediu pra ligar depois' })
  t(r.st === 200 && !doId('F').end_corr, 'pedido da Five: sem marca')
  const r2 = await api(TK.vend, 'P', { obs: 'so uma observacao' })
  t(r2.st === 200, 'gravou a observacao')
  const r3 = await api(TK.vend, 'N', { obs: 'x', cep: '20040-002', end: 'Rua Nova' })
  t(r3.st === 200 && !doId('N').end_corr, 'nao aceito (nao foi pra PayLog): mudar o endereco nao marca')
}

console.log('\nONDE NAO VALE')
{
  enviados = []
  await api(TK.vend, 'S', { cep: '20040-002', end: 'Rua Nova' })
  t(!doId('S').end_corr, 'pedido que ja saiu (rastreio, Enviado): sem marca', JSON.stringify(doId('S').end_corr))
  await api(TK.vend, 'F', { cep: '20040-002', end: 'Rua Nova' })
  t(!doId('F').end_corr, 'pedido da Five: sem marca')
  await api(TK.dir, 'G', { cep: '20040-002', end: 'Rua Nova' })
  t(!doId('G').end_corr, 'pedido de afiliado: sem marca (a PayLog dele e outra)')
  t(enviados.length === 0, 'nenhum aviso nesses', JSON.stringify(enviados))
  const r = await api(TK.outro, 'P', { cep: '99999-999' })
  t(r.st === 403 && doId('P').cep === '20040-002', 'vendedor que nao e dono nao mexe (so leitura)', JSON.stringify(r.j))
}

console.log('\nJA TROQUEI NA PAYLOG: so a direcao')
{
  const r = await api(TK.vend, 'P', { end_corr_ok: true })
  t((r.j.negados || []).includes('end_corr_ok') && !(doId('P').end_corr || {}).ok, 'o vendedor nao fecha (volta em negados)', JSON.stringify(r.j))
  const r2 = await api(TK.dir, 'P', { end_corr_ok: true })
  const ec = doId('P').end_corr || {}
  t(r2.st === 200 && ec.ok > 0 && ec.ok_por === 'dir' && ec.por === 'vend', 'a direcao fecha: ok, quem e quando, sem perder quem corrigiu', JSON.stringify(ec))
  t(r2.j.end_corr && r2.j.end_corr.ok === ec.ok, 'a resposta do Ja troquei traz a marca fechada', JSON.stringify(r2.j))
  const r3 = await api(TK.vend, 'P', { obs: 'nada de endereco' })
  t(!('end_corr' in r3.j), 'salvar outra coisa nao manda a marca na resposta', JSON.stringify(r3.j))
  t((doId('P').hist || []).some((h) => h.note === 'endereço trocado na PayLog'), 'fica no historico')
  const okAntes = ec.ok
  await api(TK.dir, 'P', { end_corr_ok: true })
  t((doId('P').end_corr || {}).ok === okAntes, 'fechar de novo nao mexe')
}

console.log('\nCORRIGIR DEPOIS DE FECHADO ABRE DE NOVO')
{
  enviados = []
  sq.prepare("DELETE FROM push_avisos WHERE chave LIKE 'endcorr:%'").run()
  await api(TK.vend, 'P', { cep: '20040-003' })
  const ec = doId('P').end_corr || {}
  t(ec && !ec.ok && ec.por === 'vend', 'marca nova, sem o ok da anterior', JSON.stringify(ec))
  t(pra('dir').length === 1, 'e avisa a direcao de novo', JSON.stringify(enviados))
}

console.log('\nA VIGIA ACHA PEDIDO PEDINDO ENDERECO: o vendedor do pedido tambem recebe')
{
  enviados = []
  const ol = console.log; console.log = () => {}
  try {
    await modulo.__plAvisa(env, [
      { code: 'ORDPARADO', criado: '2026-12-20T10:00:00Z', motivo: 'endereco' },
      { code: 'ORDAFL', criado: '2026-12-20T10:00:00Z', motivo: 'endereco' },
      { code: 'ORDDIRECAO', criado: '2026-12-20T10:00:00Z', motivo: 'endereco' },
    ], { ORDPARADO: 'Cliente P', ORDAFL: 'Cliente G', ORDDIRECAO: 'Cliente D' }, Math.floor(Date.now() / 1000))
  } finally { console.log = ol }
  const v = pra('vend')
  t(v.length === 1 && v[0].titulo === 'PayLog pede o endereço certo' && /corrija o endereço no pedido/.test(v[0].corpo) && /^Cliente P:/.test(v[0].corpo),
    'o vendedor recebe UM aviso, so do pedido dele (o de afiliado fica de fora)', JSON.stringify(enviados))
  t(pra('dir').length === 1, 'a direcao recebe um so, mesmo sendo dona de um dos pedidos', JSON.stringify(pra('dir')))
  t(pra('cob_a').length === 1 && /anote no pedido/.test(pra('cob_a')[0].corpo), 'o cobrador segue recebendo o dele', JSON.stringify(pra('cob_a')))
  enviados = []
  const ol2 = console.log; console.log = () => {}
  try { await modulo.__plAvisa(env, [{ code: 'ORDPARADO', criado: '2026-12-20T10:00:00Z', motivo: 'endereco' }], {}, Math.floor(Date.now() / 1000)) } finally { console.log = ol2 }
  t(enviados.length === 0, 'na proxima volta da vigia o mesmo pedido nao avisa de novo', JSON.stringify(enviados))
}

console.log('\n' + ok + ' ok, ' + mau + ' falha(s)')
process.exit(mau ? 1 : 0)
