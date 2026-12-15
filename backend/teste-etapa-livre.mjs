// O COBRADOR LEVA O PEDIDO PRA QUALQUER ETAPA, E A DIRECAO FICA SABENDO (03/12/2026, pedido do Bruno).
//
// O que este teste prova, na rota de verdade (POST /api/lead/:id) contra um SQLite de verdade:
//  1. todas as 13 etapas pra todas as 13: o cobrador move e grava;
//  2. sair de Pagos pro caminho desfaz o pagamento (spg, data, parcela que fechou a conta) e sair pra
//     perda nao mexe nele, como sempre;
//  3. sair de Pagos ou de Roubos poe UM aviso no sino pra direcao e, pra quem da direcao nao recebe no
//     celular, UMA mensagem no WhatsApp pela fila do bot; qualquer outra mudanca nao avisa ninguem;
//  4. a direcao movendo nao avisa ninguem; pedido de afiliado avisa o dono daquele mundo, nunca a casa;
//  5. pedido cadastrado a mao que ninguem aceitou nao some das Aceitacoes;
//  6. etapa movida por gente nao dispara mensagem automatica pro cliente.
// Uso: npx wrangler deploy --dry-run --outdir <dir> && node teste-etapa-livre.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-etapa-livre.mjs <dir>/worker.js'); process.exit(2) }
const schema = JSON.parse(readFileSync('C:/Users/bruno/Desktop/Sale Made Inc/AXION/backend/teste-pedido-refeito-schema.json', 'utf8'))
const sq = new DatabaseSync(':memory:')
for (const o of schema) { try { sq.exec(o.sql) } catch (_) {} }
sq.exec('CREATE TABLE IF NOT EXISTS leads_arquivo (id TEXT PRIMARY KEY, json TEXT NOT NULL, col TEXT, ts INTEGER)')
sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)')
const conv = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)
let noMeio = null   // roda UMA vez logo depois da leitura dos avisos: outra pessoa gravando no meio
const stmt = (sql, args = []) => ({
  __sql: sql,
  bind: (...a) => stmt(sql, a.map(conv)),
  first: async (col) => { const r = sq.prepare(sql).get(...args); if (noMeio && /json_extract\(data, '\$\.notifs'\) AS c0/.test(sql)) { const f = noMeio; noMeio = null; f() } return r ? (col ? r[col] : { ...r }) : null },
  all: async () => ({ results: sq.prepare(sql).all(...args).map((r) => ({ ...r })) }),
  run: async () => { const r = sq.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } } },
})
const DB = {
  prepare: (sql) => stmt(sql),
  batch: async (l) => { const out = []; for (const s of (l || [])) out.push(/^\s*SELECT/i.test(String(s.__sql || '')) ? await s.all() : await s.run()); return out },
  exec: async (s) => sq.exec(s),
}
globalThis.fetch = async (u) => { throw new Error('rede bloqueada no teste: ' + String(u).slice(0, 60)) }
const exp = Math.floor(Date.now() / 1000) + 86400
const user = (id, nome, role, afl) => sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role,afiliado_id) VALUES (?,?,?,?,?,?,?)').run(id, id, 'x', nome, nome.slice(0, 2).toUpperCase(), role, afl || null)
user('dir', 'Socio Um', 'diretor'); user('soc', 'Socio Dois', 'socio'); user('vend', 'Vendedor', 'atendente'); user('cob', 'Cobra Dor Silva', 'cobrador')
user('dono_afl', 'Dono Afiliado', 'afiliado', 'afl_1'); user('cob_afl', 'Cobrador Dele', 'cobrador', 'afl_1')
user('ger', 'Gerente Gui', 'gerente')   // 15/12/2026: o gerente tambem fica sabendo
const TK = { dir: 'd'.repeat(64), vend: 'a'.repeat(64), cob: 'b'.repeat(64), cob_afl: 'c'.repeat(64), ger: 'e'.repeat(64) }
for (const id of Object.keys(TK)) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[id], id, exp)
// so um dos dois socios tem WhatsApp conhecido pelo bot (jid), o outro tem telefone
sq.prepare('INSERT INTO app_config (key,value,updated_at) VALUES (?,?,0)').run('bot_wa', JSON.stringify({ ativo: true, pessoas: [{ id: 'dir', nome: 'Socio Um', fone: '5524900000001', jid: '111222333@lid' }, { id: 'soc', nome: 'Socio Dois', fone: '554900000002' }, { id: 'ger', nome: 'Gerente Gui', fone: '5519900000003' }] }))

const COLS = ['A Enviar', 'Preparando', 'Enviados', 'Saiu para Entrega', 'Entregues', 'Retirar nos Correios', 'Requer Atenção', 'Pagos', 'Frustrados', 'Roubos', 'Devolvido com Reverso', 'Retornado', 'Cancelado sem Custo']
const PERDA = new Set(['Frustrados', 'Roubos', 'Devolvido com Reverso', 'Retornado', 'Cancelado sem Custo'])
const novo = (id, col, x = {}) => ({ id, nome: 'Cliente ' + id, col, spg: col === 'Pagos' ? 'Pago' : 'Pendente', ...(col === 'Pagos' ? { pago_ts: 1796000000000 } : {}), vl: 497, at: 'vend', afl: '', five_id: 'PL-' + id, hist: [], tags: [], ...x })
const poe = (leads, notifs = []) => { sq.prepare('DELETE FROM dashboard_state').run(); sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify({ tags: [], regras: {}, team: [], leads, notifs })); sq.prepare('DELETE FROM leads_arquivo').run(); try { sq.prepare('DELETE FROM bot_outbox').run() } catch (_) {} }

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
  + '\nexport { _cobAutoEntrou as __entrou };\n'
const copia = bundle.replace(/\.js$/, '') + '-teste-etapa-livre.mjs'
writeFileSync(copia, fonte)
const mod = await import(pathToFileURL(copia).href)
const worker = mod.default
poe([])
const espera = []
const env = { DB }, ctx = { waitUntil: (p) => espera.push(p) }
const post = async (tk, url, corpo) => {
  const r = await worker.fetch(new Request('https://x' + url, { method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify(corpo) }), env, ctx)
  const j = await r.json().catch(() => ({}))
  await Promise.all(espera.splice(0))
  return { st: r.status, j }
}
const salva = (tk, id, patch) => post(tk, '/api/lead/' + id, { patch })
const st = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data)
const lead = (id) => st().leads.find((l) => String(l.id) === String(id))
const avisos = () => st().notifs.filter((n) => n.type === 'etapa')
const zap = () => { try { return sq.prepare("SELECT jid, nome, texto, tipo, status FROM bot_outbox WHERE tipo='etapa_aviso' ORDER BY id").all() } catch (_) { return [] } }
let ok = 0, mau = 0
const t = (c, nome, extra) => { if (c) { ok++; console.log('  ok  ' + nome) } else { mau++; console.log('  XX  ' + nome + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')) } }

console.log('\n1. DE QUALQUER ETAPA PRA QUALQUER ETAPA')
{
  const leads = []
  for (const de of COLS) for (const para of COLS) if (de !== para) leads.push(novo(de + '>' + para, de))
  poe(leads)
  const nao = [], naoAvisou = [], aMais = []
  for (const de of COLS) for (const para of COLS) {
    if (de === para) continue
    const id = de + '>' + para
    const n0 = avisos().length
    const r = await salva(TK.cob, encodeURIComponent(id), { col: para, antes: { spg: de === 'Pagos' ? 'Pago' : 'Pendente', col: de } })
    if (!(r.st === 200 && r.j.ok && !(r.j.negados || []).length && lead(id).col === para)) nao.push(id + ' ' + JSON.stringify(r.j))
    const dif = avisos().length - n0, esperado = de === 'Pagos' || de === 'Roubos' ? 1 : 0
    if (esperado && dif !== 1 && avisos().length < 200) naoAvisou.push(id)
    if (!esperado && dif !== 0) aMais.push(id)
  }
  t(nao.length === 0, '156 mudancas (13 etapas x 12 destinos): todas gravam', nao.slice(0, 5))
  t(naoAvisou.length === 0, 'as 24 que saem de Pagos ou de Roubos avisam, uma vez cada', naoAvisou)
  t(aMais.length === 0, 'as outras 132 nao avisam ninguem', aMais.slice(0, 5))
  const d = st().leads
  const deP = d.filter((l) => String(l.id).startsWith('Pagos>'))
  t(deP.filter((l) => !PERDA.has(l.col)).every((l) => l.spg === 'Pendente' && !l.pago_ts), 'de Pagos pro caminho: deixa de ser pago, sem data de pagamento')
  t(deP.filter((l) => PERDA.has(l.col)).every((l) => l.spg === 'Pago'), 'de Pagos pra perda: o pagamento fica como estava (a regra de sempre)')
  t(d.filter((l) => l.col === 'Pagos' && l.spg !== 'Pago' && !l.pago_ts).length === 0, 'quem entrou em Pagos tem data de pagamento')
}

console.log('\n2. O AVISO')
{
  poe([novo('10', 'Pagos', { nome: 'Joao Teste' }), novo('11', 'Roubos', { nome: 'Maria Teste' }), novo('12', 'Cobrança'), novo('13', 'Enviado', { spg: 'Pago', pago_ts: 1796000000000 })], [{ id: 7, type: 'saque', to: 'diretor', title: 'antigo' }])
  let r = await salva(TK.cob, '10', { col: 'Entregues', antes: { spg: 'Pago', col: 'Pagos' } })
  let n = avisos()[0]
  t(r.j.avisada === true && n && n.title === 'Cobra Dor tirou um pedido de Pagos' && n.to === 'diretor' && n.unread === true && n.ref === 'lead:10' && n.from_id === 'cob', 'sino: quem, de onde, pra direcao, nao lido', n)
  t(n.id === 8 && st().notifs.length === 2 && st().notifs[1].title === 'antigo', 'entra na frente, com id novo, sem perder os avisos que ja estavam la')
  t(/Joao Teste · R\$\s497,00 · agora em Cobrança/.test(n.description) && n.link === '/apps/projects/kanban?pedido=10', 'diz o cliente, o valor, a etapa nova e abre o pedido', n)
  t(lead('10').hist.slice(-1)[0].who === 'kanban:cob' && /pagamento desfeito/.test(lead('10').hist.slice(-1)[0].note), 'o historico do pedido guarda quem tirou e que o pagamento foi desfeito', lead('10').hist)
  const z = zap()
  t(z.length === 3 && z[0].jid === '111222333@lid' && z[1].jid === '554900000002@s.whatsapp.net' && z[2].jid === '5519900000003@s.whatsapp.net' && z.every((x) => x.status === 'pend' && /Cobra Dor tirou um pedido de Pagos/.test(x.texto) && /kanban\?pedido=10/.test(x.texto)), 'sem celular recebendo, os dois socios e o gerente recebem no WhatsApp, no privado', z)
  r = await salva(TK.cob, '11', { col: 'Requer Atenção', antes: { spg: 'Pendente', col: 'Roubos' } })
  t(r.j.avisada === true && avisos()[0].title === 'Cobra Dor tirou um pedido de Roubos' && /agora em Requer Atenção/.test(avisos()[0].description), 'sair de Roubos avisa')
  const n0 = avisos().length
  r = await salva(TK.cob, '12', { col: 'Roubos' })
  t(!r.j.avisada && avisos().length === n0 && lead('12').col === 'Roubos', 'levar PRA Roubos nao avisa')
  r = await salva(TK.cob, '13', { spg: 'Pendente' })
  t(r.j.avisada === true && /continua em Enviado, sem o pagamento/.test(avisos()[0].description), 'desfazer o pagamento de um pedido a caminho avisa (nao mudou de etapa, mas deixou de ser pago)', avisos()[0])
  const n1 = avisos().length
  r = await salva(TK.dir, '11', { col: 'Pagos', spg: 'Pago' }); r = await salva(TK.dir, '11', { col: 'Entregues' })
  t(avisos().length === n1 && !r.j.avisada && lead('11').spg === 'Pendente', 'a direcao movendo nao avisa ninguem, e o pagamento tambem desfaz')
  noMeio = () => { const d = st(); d.notifs.unshift({ id: 999, type: 'pago', title: 'no meio' }); sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d)) }
  poe([novo('20', 'Pagos')]); r = await salva(TK.cob, '20', { col: 'Frustrados' })
  t(avisos().length === 1 && st().notifs.some((x) => x.title === 'no meio'), 'outro aviso gravado no meio: ficam os dois', st().notifs)
}

console.log('\n2b. O GERENTE TIRANDO DE PAGOS')
{
  poe([novo('15', 'Pagos', { nome: 'Rosa Teste' })])
  const r = await salva(TK.ger, '15', { col: 'Entregues', antes: { spg: 'Pago', col: 'Pagos' } })
  const z = zap()
  t(r.j.avisada === true && avisos().length === 1 && avisos()[0].title === 'Gerente Gui tirou um pedido de Pagos', 'o gerente tirando de Pagos avisa', avisos())
  t(z.length === 2 && z.every((x) => x.jid !== '5519900000003@s.whatsapp.net'), 'a direcao recebe; o gerente nao recebe o proprio aviso', z)
}

console.log('\n3. A FICHA DE PARCELAS')
{
  const p = (valor, ts, x = {}) => ({ ts, valor, data: '01/12/2026', obs: '', who: 'cob', ...x })
  poe([novo('30', 'Pagos', { pagamentos: [p(250, 1), p(247, 2, { obs: 'quitou' })] }), novo('31', 'Pagos', { pagamentos: [p(497, 1, { who: 'payt', payt: 'T1' })] }), novo('33', 'Pagos')])
  let r = await salva(TK.cob, '30', { col: 'Entregues' })
  t(r.st === 200 && lead('30').spg === 'Parcial' && lead('30').pagamentos.length === 1 && lead('30').pagamentos[0].valor === 250 && /R\$ 247,00/.test(lead('30').hist.slice(-1)[0].note), 'pago em duas partes: sai a que fechou a conta, fica a primeira e o pedido volta a dever o resto', lead('30'))
  r = await salva(TK.cob, '31', { col: 'Entregues' })
  t(r.st === 409 && /confirmado pela plataforma/.test(r.j.error) && lead('31').col === 'Pagos' && lead('31').spg === 'Pago' && avisos().length === 1, 'pagamento que a Payt confirmou nao se desfaz na mao: recusa com a frase e nada muda', r)
  r = await salva(TK.cob, '33', { col: 'Cobrança', spg: 'Parcial', valor_neg: 0, pagamento_add: { valor: 200, quando: '2026-12-02', obs: 'parcial' }, antes: { spg: 'Pago', col: 'Pagos' } })
  t(r.st === 200 && lead('33').spg === 'Parcial' && lead('33').pagamentos.length === 1 && lead('33').pagamentos[0].valor === 200 && r.j.avisada === true, 'a volta de Pagos pro pagamento parcial fica com a parte que ele disse, e avisa', lead('33'))
}

// O PAGO INTEIRO QUE A PLATAFORMA CONFIRMOU (06/12/2026): pelo link da Payt (pago_link) ou com a data vinda
// dela (pago_ts_fonte 'plataforma') tambem fica em Pagos. Marcado na mao (fonte 'dash') continua desfazendo.
{
  poe([novo('34', 'Pagos', { pago_link: 1796500000 }), novo('35', 'Pagos', { pago_ts: 1796500000000, pago_ts_fonte: 'plataforma' }), novo('36', 'Pagos', { pago_ts: 1796500000000, pago_ts_fonte: 'dash' })])
  let r = await salva(TK.cob, '34', { col: 'Entregues' })
  t(r.st === 409 && lead('34').col === 'Pagos' && lead('34').spg === 'Pago', 'pago inteiro pelo link da Payt nao se desfaz na mao', r)
  r = await salva(TK.dir, '35', { col: 'Entregues' })
  t(r.st === 409 && lead('35').col === 'Pagos' && lead('35').spg === 'Pago', 'pago que a plataforma confirmou nao se desfaz nem pela direcao', r)
  r = await salva(TK.cob, '36', { col: 'Entregues' })
  t(r.st === 200 && lead('36').spg === 'Pendente', 'pago marcado na mao continua desfazendo', r)
}

console.log('\n4. QUEM NAO PODE, NAO PODE')
{
  poe([novo('40', 'Pagos', { afl: 'afl_1', at: 'x' }), novo('41', 'A Enviar', { orig: 'Manual', aceito: false, five_id: '' }), novo('42', 'A Enviar', { orig: 'Manual', aceito: true, five_id: '' }), novo('43', 'Cobrança')])
  let r = await salva(TK.cob_afl, '40', { col: 'Entregues' })
  const n = avisos()
  t(r.st === 200 && n.length === 1 && n[0].to === 'dono_afl' && zap().length === 0, 'pedido de afiliado: avisa o dono daquele mundo, e a casa nao recebe nada', n)
  r = await salva(TK.cob, '41', { col: 'Enviados' })
  t((r.j.negados || []).includes('col') && lead('41').col === 'A Enviar', 'pedido a mao que ninguem aceitou nao sai das Aceitacoes pra "Enviado"', r.j)
  r = await salva(TK.cob, '41', { col: 'Frustrados' }); t(r.st === 200 && lead('41').col === 'Frustrados', 'mas pra perda ele leva, como antes')
  r = await salva(TK.cob, '42', { col: 'Enviados' }); t(r.st === 200 && lead('42').col === 'Enviados', 'o aceito ele leva')
  r = await salva(TK.vend, '43', { col: 'Enviados' }); t((r.j.negados || []).includes('col') && lead('43').col === 'Cobrança', 'o vendedor continua sem mover etapa')
}

console.log('\n5. MENSAGEM AUTOMATICA NAO SAI POR CARD ARRASTADO')
{
  const iso = (h) => new Date(Date.now() - h * 3600000).toISOString()
  const e = mod.__entrou
  t(e({ hist: [{ from: 'Enviado', to: 'Saiu para Entrega', who: 'kanban:cob', time: iso(1) }] }, 'Saiu para Entrega') === 0, 'cobrador arrastou pra Saiu para Entrega: o cliente nao recebe "saiu pra entrega"')
  t(e({ hist: [{ from: 'Cobrança', to: 'Requer Atenção', who: 'kanban:cob', time: iso(2) }] }, 'Requer Atenção') === 0, 'nem "o entregador nao achou ninguem" quando ele so tirou da fila')
  t(Math.abs(e({ hist: [{ from: 'Enviado', to: 'Rota de Entrega', who: 'five', time: iso(5) }, { from: 'Rota de Entrega', to: 'Enviado', who: 'dir', time: iso(3) }, { from: 'Enviado', to: 'Saiu para Entrega', who: 'kanban:cob', time: iso(1) }] }, 'Saiu para Entrega') - (Date.now() - 5 * 3600000)) < 60000, 'com evento da transportadora, vale a hora dela')
  t(Math.abs(e({ ship: 'DELIVERED', ship_ts: Math.floor(Date.now() / 1000) - 7200, hist: [{ from: 'Enviado', to: 'Entregues', who: 'kanban:cob', time: iso(1) }] }, 'Entregues') - (Date.now() - 7200000)) < 60000, 'cobrador moveu antes e a entrega foi confirmada: vale a hora da confirmacao')
}
try { unlinkSync(copia) } catch (_) {}
console.log('\n' + (mau ? 'FALHOU: ' + mau + ' de ' + (ok + mau) : ok + ' conferencias, todas passaram.'))
process.exit(mau ? 1 : 0)
