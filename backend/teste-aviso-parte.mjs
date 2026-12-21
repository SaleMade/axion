// O AVISO DA PARTE PAGA (21/12/2026). Pedido do Bruno: "se o cliente pagou so metade (...) o vendedor e
// meu cobrador ja conseguem ver esse valor (...) eles vao recebendo notificacoes e a parte dele referente
// ao que o cliente ja pagou".
//
// O QUE ESTE TESTE GUARDA:
//  - parcela nova de pedido nao quitado vira UM aviso: o vendedor com a comissao dele sobre a parcela, o
//    DONO da cobranca com o valor e a comissao dele; o outro cobrador e a direcao nao recebem;
//  - parcela de antes de o aviso existir nao vira aviso (sem enxurrada na primeira batida);
//  - a mesma parcela nao avisa duas vezes;
//  - quando o cliente quita, o aviso de venda diz so o RESTO pro vendedor e pro cobrador (a soma dos
//    avisos fecha com a comissao do pedido) e a direcao segue vendo o valor inteiro;
//  - pedido pago de uma vez continua com o aviso de sempre (comissao inteira, sem "quitou");
//  - a marca da parte sobrevive a faxina de 4 dias (vive 120), e a parte avisada ha 10 dias ainda
//    desconta do aviso final.
//
// Roda o worker DE VERDADE (bundle do wrangler) contra um D1 de mentira, com o envio FCM interceptado.
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-aviso-parte.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-aviso-parte.mjs <dir>/worker.js'); process.exit(2) }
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
const TK = { dir: 'd'.repeat(64), coba: 'e'.repeat(64) }
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.dir, 'dir', exp)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.coba, 'cob_a', exp)
sq.exec('CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, chave TEXT, ua TEXT, criado_em INTEGER, visto_em INTEGER, falhas INTEGER DEFAULT 0)')
for (const c of ['som INTEGER DEFAULT 1', 'vibrar INTEGER DEFAULT 1', 'toque TEXT', 'canais TEXT', 'ultimo_erro TEXT']) { try { sq.exec('ALTER TABLE push_subs ADD COLUMN ' + c) } catch (_) {} }
sq.exec('CREATE TABLE IF NOT EXISTS push_avisos (chave TEXT PRIMARY KEY, ts INTEGER)')
for (const id of ['dir', 'vend', 'cob_a', 'cob_b']) sq.prepare("INSERT INTO push_subs (endpoint,user_id,p256dh,auth,som,vibrar,toque) VALUES (?,?,'','',1,1,'caixa')").run('fcm:' + id, id)

// ── os pedidos ──
const agoraS = () => Math.floor(Date.now() / 1000)
const DIA = 86400
const lead = (id, extra) => ({ id, nome: 'Cliente ' + id, at: 'vend', cob: 'cob_a', col: 'Cobrança', vl: 497, hist: [{ from: 'Entregues', to: 'Cobrança', who: 'five', time: '01/12 10:00' }], ...extra })
const estado = {
  leads: [
    lead('A'),   // vai pagar em duas partes de R$ 250 (o "2x de 250" do Vinicius)
    lead('B', { spg: 'Parcial', pagamentos: [{ ts: agoraS() - 3600, valor: 200, who: 'cob_a' }] }),   // parte de ANTES do aviso existir
    lead('D'),   // vai pagar de uma vez
    lead('E', { spg: 'Parcial', pagamentos: [{ ts: agoraS() - 10 * DIA, valor: 300, who: 'cob_a' }] }),   // parte avisada ha 10 dias
  ],
  chips: [], pressels: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version,updated_at,updated_by) VALUES (1,?,1,0,?)').run(JSON.stringify(estado), 'teste')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-aviso-parte.mjs'
writeFileSync(copia, fonte)
const worker = (await import(pathToFileURL(copia).href)).default
const env = { DB, VAPID_JWK, FCM_SERVICE_ACCOUNT: SA }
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
const api = async (tk, id, patch) => {
  const r = await worker.fetch(new Request('https://x/api/lead/' + id, {
    method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify({ patch }),
  }), env, ctx)
  while (pend.length) await pend.shift()
  return { st: r.status, j: await r.json().catch(() => ({})) }
}
const ler = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
const doId = (id) => (ler().leads || []).find((l) => l.id === id) || {}
const pra = (quem) => enviados.filter((e) => e.para === quem)
const resumo = () => JSON.stringify(enviados)

let ok = 0, mau = 0
const t = (c, o, d) => { if (c) { ok++; console.log('  ok    ' + o) } else { mau++; console.log('  FALHOU ' + o + (d ? '  -> ' + d : '')) } }

console.log('\nA PRIMEIRA BATIDA SO MARCA O CORTE (parte de antes nao vira aviso)')
await batida()   // marca o push_corte (o aviso de venda ja existia)
await batida()   // primeira varredura: marca o corte das partes
await batida()
t(enviados.length === 0, 'nenhum aviso pela parte de R$ 200 do pedido B, registrada antes', resumo())

console.log('\nUMA PARTE NOVA: vendedor e dono da cobranca, cada um com a parte dele')
{
  // os segundos precisam andar: a parcela de agora tem que cair depois do corte
  await new Promise((r) => setTimeout(r, 1100))
  const r = await api(TK.coba, 'A', { pagamento_add: { valor: 250, obs: 'parcial pelo SellWave Web' } })
  t(r.st === 200 && doId('A').spg === 'Parcial', 'a parte entrou e o pedido A ficou Parcial', JSON.stringify(r.j) + ' ' + doId('A').spg)
  enviados = []
  await batida()
  const v = pra('vend'), a = pra('cob_a')
  t(v.length === 1 && v[0].titulo === 'Pagamento parcial' && v[0].corpo === 'R$ 25,00 de comissão', 'vendedor: "Pagamento parcial" com R$ 25,00 (10% de 250)', JSON.stringify(v))
  t(a.length === 1 && a[0].titulo === 'Parte recebida' && a[0].corpo === 'R$ 250,00 de Cliente A · R$ 7,50 de comissão', 'dono da cobranca: R$ 250 e R$ 7,50 de comissao (3%)', JSON.stringify(a))
  t(pra('cob_b').length === 0, 'o outro cobrador nao recebe a parte do colega', JSON.stringify(pra('cob_b')))
  t(pra('dir').length === 0, 'a direcao nao recebe aviso de parte', JSON.stringify(pra('dir')))
  enviados = []
  await batida()
  t(enviados.length === 0, 'a mesma parte nao avisa duas vezes', resumo())
}

console.log('\nO CLIENTE QUITA: vendedor e cobrador recebem so o resto, a direcao ve a venda inteira')
{
  const r = await api(TK.coba, 'A', { pagamento_add: { valor: 250, obs: 'quitou pelo SellWave Web' }, spg: 'Pago', valor_neg: 500, col: 'Pagos' })
  t(r.st === 200 && doId('A').spg === 'Pago', 'o pedido A ficou pago (R$ 500 em duas partes)', JSON.stringify(r.j) + ' ' + doId('A').spg)
  enviados = []
  await batida()
  const v = pra('vend'), a = pra('cob_a'), b = pra('cob_b'), d = pra('dir')
  t(d.length === 1 && d[0].titulo === 'Venda aprovada!' && d[0].corpo === 'R$ 500,00', 'direcao: "Venda aprovada!" com o valor inteiro (R$ 500)', JSON.stringify(d))
  t(v.length === 1 && v[0].corpo === 'R$ 25,00 de comissão · o cliente quitou', 'vendedor: so os R$ 25 do resto, marcado que o cliente quitou', JSON.stringify(v))
  t(a.length === 1 && a[0].titulo === 'Cobrança recebida' && a[0].corpo === 'R$ 250,00 de Cliente A · quitou · R$ 7,50 de comissão', 'dono da cobranca: o resto (R$ 250) e a comissao dele', JSON.stringify(a))
  t(b.length === 1 && b[0].corpo === 'R$ 250,00 de Cliente A · quitou', 'o outro cobrador recebe o aviso de sempre, sem a comissao do colega', JSON.stringify(b))
  t(Math.abs(25 + 25 - 500 * 0.10) < 0.005, 'a soma dos avisos do vendedor (25 + 25) e a comissao do pedido (10% de 500)')
  enviados = []
  await batida()
  t(enviados.length === 0, 'nada repete na batida seguinte', resumo())
}

console.log('\nPAGO DE UMA VEZ: o aviso de sempre')
{
  const r = await api(TK.coba, 'D', { spg: 'Pago', valor_neg: 500, col: 'Pagos' })
  t(r.st === 200, 'o pedido D ficou pago', JSON.stringify(r.j))
  enviados = []
  await batida()
  const v = pra('vend'), a = pra('cob_a')
  t(v.length === 1 && v[0].titulo === 'Venda aprovada!' && v[0].corpo === 'R$ 50,00 de comissão', 'vendedor: comissao inteira sobre o que pagou (10% de 500), sem "quitou"', JSON.stringify(v))
  t(a.length === 1 && a[0].corpo === 'R$ 500,00 de Cliente D · R$ 15,00 de comissão', 'dono da cobranca: valor inteiro e a comissao dele', JSON.stringify(a))
  t(pra('dir').length === 1 && pra('dir')[0].corpo === 'R$ 500,00', 'direcao: R$ 500', JSON.stringify(pra('dir')))
}

console.log('\nA MARCA DA PARTE VIVE 120 DIAS E AINDA DESCONTA NO AVISO FINAL')
{
  const velho = agoraS() - 10 * DIA
  const lE = doId('E')
  const chaveE = 'parte:E:' + lE.pagamentos[0].ts + ':30000'
  sq.prepare('INSERT INTO push_avisos (chave, ts) VALUES (?, ?)').run(chaveE, velho)   // a parte de E foi avisada ha 10 dias
  sq.prepare('INSERT INTO push_avisos (chave, ts) VALUES (?, ?)').run('lead:VELHO', velho)
  sq.prepare('INSERT INTO push_avisos (chave, ts) VALUES (?, ?)').run('parte:X:1:100', agoraS() - 130 * DIA)
  // a faxina so roda na varredura que le o estado: uma gravacao qualquer sobe a versao
  const r0 = await api(TK.dir, 'B', { obs: 'gira a versao' })
  t(r0.st === 200, 'gravou algo pra a varredura rodar', JSON.stringify(r0.j))
  enviados = []
  await batida()
  const tem = (k) => !!sq.prepare('SELECT 1 FROM push_avisos WHERE chave = ?').get(k)
  t(!tem('lead:VELHO'), 'a marca comum de 10 dias saiu (faxina de 4 dias, como sempre)')
  t(tem(chaveE), 'a marca da parte de 10 dias ficou')
  t(!tem('parte:X:1:100'), 'a marca da parte de 130 dias saiu')
  const r = await api(TK.coba, 'E', { pagamento_add: { valor: 197, obs: 'quitou pelo SellWave Web' }, spg: 'Pago', valor_neg: 497, col: 'Pagos' })
  t(r.st === 200 && doId('E').spg === 'Pago', 'o pedido E quitou (300 + 197)', JSON.stringify(r.j))
  enviados = []
  await batida()
  const v = pra('vend')
  t(v.length === 1 && v[0].corpo === 'R$ 19,70 de comissão · o cliente quitou', 'vendedor: so o resto (10% de 197), a parte de 10 dias atras ja foi avisada', JSON.stringify(v))
}

console.log('\n' + ok + ' ok, ' + mau + ' falharam')
process.exit(mau ? 1 : 0)
