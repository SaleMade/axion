// QUAL COMENTARIO E A TAXA DO VENDEDOR CONGELADA (06/12/2026, achados da segunda varredura).
//
//  1) Editar ou apagar comentario mexe em UM comentario so. O carimbo `time` e DD/MM HH:MM, entao dois
//     comentarios da mesma pessoa no mesmo minuto tinham a mesma chave: editar o mais velho trocava o
//     texto do mais novo, e apagar o print levava junto a anotacao de texto do mesmo minuto. A tela nova
//     manda `antes` (o texto de antes) e `url` (o arquivo); sem nada que desempate, so mexe se a chave
//     for de um comentario so.
//  2) A taxa do vendedor congela no pedido quando entra dinheiro (pago ou primeira parte), na varredura
//     do dono da cobranca. Mudar a taxa do cadastro depois nao reescreve o que ja foi pago; trocar o
//     vendedor do pedido devolve a taxa pro vazio e a varredura grava a do vendedor novo.
//
// Roda o worker DE VERDADE (bundle do wrangler) contra um D1 de mentira. Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-comentario-e-taxa.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [bundle] = process.argv.slice(2)
if (!bundle) { console.error('uso: node teste-comentario-e-taxa.mjs <bundle>/worker.js'); process.exit(2) }
const schema = JSON.parse(readFileSync(new URL('./teste-pedido-refeito-schema.json', import.meta.url), 'utf8'))
const sq = new DatabaseSync(':memory:')
for (const o of schema) { try { sq.exec(o.sql) } catch (_) {} }
const conv = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)
function stmt(sql, args = []) {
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
const user = (id, login, nome, role, pct, ant, ent) => sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role,com_pct) VALUES (?,?,?,?,?,?,?)')
  .run(id, login, 'x', nome, nome.slice(0, 2).toUpperCase(), role, pct || 0)
user('dir', 'dir', 'Diretor', 'diretor', 0)
user('cob_a', 'coba', 'Cobrador A', 'cobrador', 3)
user('vend_gui', 'gui', 'Guilherme', 'atendente', 12)
user('vend_kev', 'kev', 'Kevin', 'atendente', 8)
user('dir10', 'dir10', 'Diretor Dez', 'diretor', 10)
let temModalidade = true
try { sq.prepare("UPDATE users SET com_ant=15 WHERE id='vend_gui'").run() } catch (_) { temModalidade = false }
const TK = { dir: 'd'.repeat(64), gui: 'b'.repeat(64), coba: 'e'.repeat(64) }
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.dir, 'dir', exp)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.gui, 'vend_gui', exp)
sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK.coba, 'cob_a', exp)

const DIA = 86400000
const agora = Date.now()
const seg = (ms) => Math.floor(ms / 1000)
const lead = (id, extra) => ({ id, nome: 'Cliente ' + id, at: 'vend_gui', cob: 'cob_a', col: 'Cobrança', vl: 497, com_pct: '', hist: [], ...extra })
const MIN = '05/12 14:30'
const estado = {
  leads: [
    // dois comentarios do cobrador NO MESMO MINUTO (o mais novo primeiro, como o estado guarda) + um print
    lead('C1', { comments: [
      { who: 'cob_a', tx: 'Liguei, vai pagar sexta', time: MIN },
      { who: 'cob_a', tx: '', time: MIN, kind: 'image', url: 'https://x/comprovante/abc.png', mime: 'image/png' },
      { who: 'cob_a', tx: 'Liguei, nao atendeu', time: MIN },
      { who: 'cob_a', tx: 'Mandei o link', time: '05/12 09:00' },
    ] }),
    // taxa: pago, sem taxa gravada -> 12
    lead('S1', { col: 'Pagos', spg: 'Pago', pago_ts: agora - 2 * DIA }),
    // parte paga, pedido antecipado, vendedor com 15% no antecipado -> 15
    lead('S2', { spg: 'Parcial', mod: 'antecipado', pagamentos: [{ ts: seg(agora - DIA), valor: 200 }] }),
    // nada pago -> continua sem taxa
    lead('S3'),
    // pedido de AFILIADO pago -> nunca recebe a taxa da casa
    lead('S4', { afl: 'afl_x', cob: undefined, col: 'Pagos', spg: 'Pago', pago_ts: agora - DIA }),
    // ja tinha taxa combinada -> fica a dele
    lead('S5', { col: 'Pagos', spg: 'Pago', pago_ts: agora - DIA, com_pct: 10 }),
    // vendedor sem taxa (a direcao) -> continua vazio
    lead('S6', { at: 'dir', col: 'Pagos', spg: 'Pago', pago_ts: agora - DIA }),
    // a direcao COM taxa no cadastro (o login dir da casa tem 10) -> nao congela, a conta segue a de hoje
    lead('S7', { at: 'dir10', col: 'Pagos', spg: 'Pago', pago_ts: agora - DIA }),
    // venda antiga de quem hoje e cobrador (o Haynan vendeu antes de cobrar) -> nao congela os 3% da cobranca
    lead('S8', { at: 'cob_a', cob: 'cob_a', col: 'Pagos', spg: 'Pago', pago_ts: agora - DIA }),
  ],
  chips: [], pressels: [],
}
sq.prepare('INSERT INTO dashboard_state (id,data,version,updated_at,updated_by) VALUES (1,?,1,0,?)').run(JSON.stringify(estado), 'teste')

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' '))
const copia = bundle.replace(/\.js$/, '') + '-teste-comentario-taxa.mjs'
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
const grava = (d) => sq.prepare('UPDATE dashboard_state SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d))
const doId = (id) => (ler().leads || []).find((l) => l.id === id) || {}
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
const textos = (id) => (doId(id).comments || []).map((c) => (c.kind ? '[print]' : c.tx))
const repoe = () => { const d = ler(); const l = d.leads.find((x) => x.id === 'C1'); l.comments = estado.leads[0].comments.map((c) => ({ ...c })); grava(d) }

let ok = 0, mau = 0
const t = (c, o, d) => { if (c) { ok++; console.log('  ok    ' + o) } else { mau++; console.log('  FALHOU ' + o + (d ? '  -> ' + d : '')) } }

console.log('\n1) EDITAR O COMENTARIO MAIS VELHO DO MESMO MINUTO (so comentario: caminho rapido)')
let r = await api(TK.coba, 'C1', { comment_set: { time: MIN, who: 'cob_a', tx: 'Liguei, nao atendeu. Retorno amanha', antes: 'Liguei, nao atendeu' } })
t(r.st === 200, 'grava', r.st + ' ' + JSON.stringify(r.j).slice(0, 120))
t(JSON.stringify(textos('C1')) === JSON.stringify(['Liguei, vai pagar sexta', '[print]', 'Liguei, nao atendeu. Retorno amanha', 'Mandei o link']), 'troca o certo e deixa o mais novo como estava', JSON.stringify(textos('C1')))

console.log('\n2) APAGAR O PRINT DO MESMO MINUTO (junto com outro campo: caminho normal)')
r = await api(TK.coba, 'C1', { comment_del: { time: MIN, who: 'cob_a', url: 'https://x/comprovante/abc.png', antes: '' }, obs: 'conferido' })
t(r.st === 200, 'grava', r.st + ' ' + JSON.stringify(r.j).slice(0, 120))
t(JSON.stringify(textos('C1')) === JSON.stringify(['Liguei, vai pagar sexta', 'Liguei, nao atendeu. Retorno amanha', 'Mandei o link']), 'sai so o print; as anotacoes do mesmo minuto ficam', JSON.stringify(textos('C1')))

console.log('\n3) SEM NADA QUE DESEMPATE (app antigo)')
repoe()
r = await api(TK.coba, 'C1', { comment_set: { time: MIN, who: 'cob_a', tx: 'texto novo' } })
t(r.st === 200 && !textos('C1').includes('texto novo'), 'chave de 3 comentarios: nao reescreve nenhum', JSON.stringify(textos('C1')))
r = await api(TK.coba, 'C1', { comment_set: { time: '05/12 09:00', who: 'cob_a', tx: 'Mandei o link de novo' } })
t(r.st === 200 && textos('C1')[3] === 'Mandei o link de novo', 'chave de 1 comentario so: reescreve, como antes', JSON.stringify(textos('C1')))
r = await api(TK.coba, 'C1', { comment_del: { time: MIN, who: 'cob_a' } })
t(r.st === 200 && textos('C1').length === 4, 'apagar com chave de 3: nao apaga nenhum (antes apagava os tres)', JSON.stringify(textos('C1')))

console.log('\n4) O TEXTO DE ANTES NAO BATE (alguem ja mexeu)')
r = await api(TK.coba, 'C1', { comment_del: { time: MIN, who: 'cob_a', url: 'https://x/comprovante/outro.png', antes: '' } })
t(r.st === 200 && textos('C1').length === 4, 'print que nao existe mais: nao apaga o vizinho', JSON.stringify(textos('C1')))
r = await api(TK.coba, 'C1', { comment_set: { time: '05/12 09:00', who: 'cob_a', tx: 'xyz', antes: 'texto que mudou' } })
t(r.st === 200 && textos('C1')[3] === 'Mandei o link de novo', 'editar com `antes` velho: nao reescreve', JSON.stringify(textos('C1')))

console.log('\n5) A TAXA DO VENDEDOR CONGELA QUANDO ENTRA DINHEIRO')
await batida()
t(doId('S1').com_pct === 12, 'pago sem taxa gravada: grava os 12% que a conta ja usava', String(doId('S1').com_pct))
if (temModalidade) t(doId('S2').com_pct === 15, 'parte paga num pedido antecipado: grava a taxa do antecipado (15%)', String(doId('S2').com_pct))
t(doId('S3').com_pct === '', 'nada pago: continua sem taxa', JSON.stringify(doId('S3').com_pct))
t(doId('S4').com_pct === '', 'pedido de afiliado: nunca recebe a taxa da casa', JSON.stringify(doId('S4').com_pct))
t(doId('S5').com_pct === 10, 'taxa ja combinada no pedido: fica a dele', String(doId('S5').com_pct))
t(doId('S6').com_pct === '', 'vendedor sem taxa (direcao): continua vazio', JSON.stringify(doId('S6').com_pct))
t(doId('S7').com_pct === '', 'direcao com taxa no cadastro: nao congela', JSON.stringify(doId('S7').com_pct))
t(doId('S8').com_pct === '', 'venda de quem hoje e cobrador: nao congela a taxa da cobranca', JSON.stringify(doId('S8').com_pct))
t(doId('S1').spg === 'Pago' && doId('S1').col === 'Pagos' && doId('S1').cob === 'cob_a', 'o carimbo nao mexe em pago, etapa nem cobrador', doId('S1').spg + ' ' + doId('S1').col + ' ' + doId('S1').cob)

console.log('\n6) MUDAR A TAXA DO CADASTRO NAO REESCREVE O QUE JA FOI PAGO')
sq.prepare("UPDATE users SET com_pct=10 WHERE id='vend_gui'").run()
await batida()
t(doId('S1').com_pct === 12, 'o pedido pago continua com 12%', String(doId('S1').com_pct))

console.log('\n7) TROCAR O VENDEDOR DE UM PEDIDO PAGO')
r = await api(TK.dir, 'S1', { at: 'vend_kev' })
t(r.st === 200 && doId('S1').at === 'vend_kev' && doId('S1').com_pct === '', 'a taxa do vendedor antigo sai', r.st + ' ' + JSON.stringify(doId('S1').com_pct))
await batida()
t(doId('S1').com_pct === 8, 'a varredura grava a do vendedor novo (8%)', String(doId('S1').com_pct))
r = await api(TK.dir, 'S5', { at: 'vend_kev', com_pct: 9 })
t(r.st === 200 && doId('S5').com_pct === 9, 'trocando junto com a taxa: vale a que veio', String(doId('S5').com_pct))
r = await api(TK.dir, 'S4', { at: 'vend_kev' })
t(doId('S4').com_pct === '', 'pedido de afiliado: nada muda na taxa', JSON.stringify(doId('S4').com_pct))

console.log('\n' + ok + ' ok, ' + mau + ' falharam')
if (mau) process.exit(1)
