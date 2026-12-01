// PROVA DO ITEM 22 (arquivo de leads). Roda o worker de verdade (copia com o patch) contra um SQLite
// de verdade com a copia do estado de producao. Uso: node teste-arquivo-leads.mjs <worker.js com o patch> <state.json>
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { criaD1 } from './teste-arquivo-d1.mjs'

const [W, ESTADO] = process.argv.slice(2)
const dir = path.dirname(W)
// O bundle importa "cloudflare:sockets" (17/10/2026, proxy testada por socket TCP) e o Node nao resolve
// esse esquema: o import vira classe vazia, como nos outros testes que carregam o bundle. Sem isto o
// teste morria em ERR_UNSUPPORTED_ESM_URL_SCHEME antes de conferir qualquer coisa (visto em 05/11/2026).
const src = fs.readFileSync(W, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};' }).join(' ')) + `
export { _arqEnvolve, _arqCron, _arqTempo, _arqUltimoMov, _arqPassouDoTeto, _arqGenDe, _arqJunta, _arqTipoSql, handleStateArquivo, handleStateTrim, _cronEnxugarLeads, _trimBlobData, _readConfig, _writeConfig, _arqConfig, _arqTrazDeVolta, _leadRapidoLe, _estoqueResumeLista, _estoqueResume, _estoqueJaBaixou };
export function __arqZera() { _arqCache = null; _arqVerGen.clear(); _arqVazioAte = 0; _arqTabelaOk = false; }
export function __arqEspia() { return { cache: _arqCache, verGen: _arqVerGen }; }
export function __set(o) { for (const k of Object.keys(o)) { switch (k) { case 'authUser': authUser = o[k]; break; case 'isDirector': isDirector = o[k]; break; default: throw new Error('sem __set pra ' + k); } } }
`
const copia = path.join(dir, 'w-prova.mjs')
fs.writeFileSync(copia, src)
// DOIS "ISOLATES": o mesmo modulo carregado duas vezes = dois caches independentes, um banco so
const A = await import(pathToFileURL(copia).href + '?iso=a')
const B = await import(pathToFileURL(copia).href + '?iso=b')
A.__set({ authUser: async () => ({ id: 'dir', user_id: 'dir', role: 'diretor' }), isDirector: () => true })

let ok = 0, falha = 0
const t = (nome, cond, extra) => { if (cond) { ok++; if (!process.env.QUIETO) console.log('  ok  ' + nome) } else { falha++; console.log('  FALHA ' + nome + (extra !== undefined ? ' -> ' + JSON.stringify(extra).slice(0, 400) : '')) } }
const SEL = 'SELECT data, version FROM dashboard_state WHERE id = 1'
const UPD = 'UPDATE dashboard_state SET data=?, version=?, updated_at=?, updated_by=? WHERE id=1 AND version=?'
const bytes = (s) => Buffer.byteLength(s)
const ORIG = fs.readFileSync(ESTADO, 'utf8')
const origObj = JSON.parse(ORIG)
const TERM = new Set(['Pago', 'Pagos', 'Cancelado', 'Cancelado sem Custo', 'Devolvido', 'Roubos', 'Frustrados', 'Devolvido com Reverso', 'Retornado', 'Frustrado'])

function banco(dataStr = ORIG, ver = 100) {
  const d1 = criaD1()
  d1.__db.exec('CREATE TABLE dashboard_state (id INTEGER PRIMARY KEY, data TEXT, version INTEGER, updated_at INTEGER, updated_by TEXT)')
  d1.__db.prepare('INSERT INTO dashboard_state (id, data, version, updated_at, updated_by) VALUES (1, ?, ?, 0, ?)').run(dataStr, ver, 'prova')
  return d1
}
const cru = (d1) => d1.__db.prepare('SELECT data, version, updated_by FROM dashboard_state WHERE id = 1').get()
const arqLinhas = (d1) => { try { return d1.__db.prepare('SELECT id, json, col FROM leads_arquivo ORDER BY rowid').all() } catch { return [] } }
const env = (mod, d1) => mod._arqEnvolve({ DB: d1, MEDIA: null, OUTRA: 'x' })
const porId = (leads) => { const m = new Map(); for (const l of leads) m.set(String(l.id), JSON.stringify(l)); return m }
const mesmoConjunto = (a, b) => { if (a.size !== b.size) return 'tamanho ' + a.size + ' x ' + b.size; for (const [k, v] of a) { if (b.get(k) !== v) return 'difere ' + k } return '' }
const resto = (d) => { const o = {}; for (const k of Object.keys(d).sort()) if (k !== 'leads') o[k] = d[k]; return JSON.stringify(o) }
const le = async (e, sql = SEL) => e.DB.prepare(sql).first()
// le-altera-grava com a trava de versao, igual aos 34 gravadores do worker
async function rmw(e, muda, quem = 'prova') {
  for (let i = 0; i < 4; i++) {
    const row = await le(e)
    const d = JSON.parse(row.data)
    muda(d)
    const r = await e.DB.prepare(UPD).bind(JSON.stringify(d), row.version + 1, 1, quem, row.version).run()
    if (r && r.meta && r.meta.changes > 0) return true
  }
  return false
}
// o banco por dentro: nenhum pedido em dois lugares, linha no formato, arquivo so com encerrado
// (`aberto` = o arquivo pode ter pedido em andamento: secao 9, com `abertos` ligado)
function confere(d1, nome, aberto) {
  const r = cru(d1)
  const linhas = arqLinhas(d1)
  const gen = A._arqGenDe(r.data)
  let blob; try { blob = JSON.parse(r.data) } catch { t(nome + ': linha e JSON', false); return null }
  const idsBlob = new Set((blob.leads || []).map((l) => String(l.id)))
  const dup = linhas.filter((x) => idsBlob.has(String(x.id))).length
  const naoTerm = aberto ? 0 : linhas.filter((x) => !TERM.has(JSON.parse(x.json).col)).length
  const canon = gen === 0 ? !('_arq' in blob) : (r.data.startsWith('{"_arq":' + gen + ',') && r.data.endsWith('],"_fim":1}'))
  const okk = dup === 0 && naoTerm === 0 && canon && bytes(r.data) < 2000000 && (gen > 0 || linhas.length === 0)
  if (!okk) t(nome + ': banco coerente', false, { dup, naoTerm, canon, gen, bytes: bytes(r.data), arq: linhas.length })
  return { gen, nBlob: idsBlob.size, nArq: linhas.length, bytes: bytes(r.data) }
}

console.log('1. ARQUIVO NUNCA USADO = PASSAGEM DIRETA (o que sobe hoje, antes de ligar)')
{
  const d1 = banco(); const e = env(A, d1)
  const row = await le(e)
  t('leitura devolve a linha byte a byte', row.data === ORIG && row.version === 100)
  t('as outras duas formas de SELECT tambem', (await le(e, 'SELECT data FROM dashboard_state WHERE id = 1')).data === ORIG && (await le(e, 'SELECT data, version, updated_at, updated_by FROM dashboard_state WHERE id = 1')).updated_by === 'prova')
  const d = JSON.parse(row.data); d.notifs = (d.notifs || []).concat([{ id: 'x' }])
  const novo = JSON.stringify(d)
  const r = await e.DB.prepare(UPD).bind(novo, 101, 1, 'prova', 100).run()
  t('gravacao grava exatamente a string que recebeu, sem _arq', r.meta.changes === 1 && cru(d1).data === novo && !cru(d1).data.includes('"_arq"'))
  const r2 = await e.DB.prepare('UPDATE dashboard_state SET data = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = 1 AND version = ?').bind(novo, 102, 1, 'p', 999).run()
  t('trava de versao recusa como antes (0 linhas)', r2.meta.changes === 0)
  t('SQL que nao e do estado passa direto; os bindings do env continuam la', e.OUTRA === 'x' && A._arqTipoSql('SELECT value FROM app_config WHERE key = ?') === null && A._arqTipoSql('SELECT version FROM dashboard_state WHERE id = 1') === null && A._arqTipoSql("SELECT json_extract(data, '$.notifs') n FROM dashboard_state WHERE id = 1") === null && A._arqTipoSql('INSERT OR IGNORE INTO dashboard_state (id, data, version, updated_at, updated_by) VALUES (1, ?, ?, ?, ?)') === null)
  t('as 6 formas de SQL do estado no worker sao reconhecidas', ['SELECT data, version FROM dashboard_state WHERE id = 1', 'SELECT data FROM dashboard_state WHERE id = 1', 'SELECT data, version, updated_at, updated_by FROM dashboard_state WHERE id = 1'].every((s) => A._arqTipoSql(s) === 'le') && ['UPDATE dashboard_state SET data=?, version=?, updated_at=?, updated_by=? WHERE id=1 AND version=?', 'UPDATE dashboard_state SET data = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = 1 AND version = ?'].every((s) => A._arqTipoSql(s) === 'grava'))
  // quantas consultas a mais custa o envelope com o arquivo desligado? (uma, de 5 em 5 min por isolate)
  A.__arqZera(); d1.__conta.consultas = 0
  for (let i = 0; i < 20; i++) await le(e)
  t('20 leituras com o arquivo vazio = 21 consultas (1 conferencia do arquivo, que vale 5 min)', d1.__conta.consultas === 21, d1.__conta.consultas)
  let estourou = false; try { await e.DB.batch([e.DB.prepare(SEL)]) } catch { estourou = true }
  t('estado dentro de batch() e recusado em voz alta (ninguem usa hoje)', estourou)
}

console.log('2. RELOGIO DOS CARIMBOS')
{
  const agora = Date.UTC(2026, 9, 13, 3, 0)   // 13/10/2026 00:00 em Brasilia
  t('ISO', A._arqTempo('2026-10-08T23:22:21.695Z', agora) === Date.parse('2026-10-08T23:22:21.695Z'))
  t('"DD/MM HH:MM" e hora de Brasilia do ano corrente', A._arqTempo('09/10 23:42', agora) === Date.UTC(2026, 9, 10, 2, 42))
  t('"DD/MM HH:MM" que cairia no futuro volta um ano', A._arqTempo('25/12 10:00', agora) === Date.UTC(2025, 11, 25, 13, 0))
  t('epoch em ms e em s', A._arqTempo(1791600156442, 1791600156442 + 5e8) === 1791600156442 && A._arqTempo(1791501741, 1791600156442) === 1791501741000)
  t('lixo, vazio e data no futuro = 0', A._arqTempo('', agora) === 0 && A._arqTempo('amanha', agora) === 0 && A._arqTempo(5, agora) === 0 && A._arqTempo('2031-01-01T00:00:00Z', agora) === 0)
  t('ultimo movimento = o carimbo mais novo entre historico, comentario e pagamento', A._arqUltimoMov({ id: 1, hist: [{ time: '01/10 10:00' }, { time: '2026-10-05T10:00:00Z' }], comments: [{ time: '07/10 09:00' }], pago_ts: 1 }, agora) === Date.UTC(2026, 9, 7, 12, 0))
  t('pedido sem carimbo nenhum cai no id (ms da criacao)', A._arqUltimoMov({ id: 1791051817671 }, 1791051817671 + 9e9) === 1791051817671)
  // 30/11/2026: aviso automatico que nao muda a coluna nao segura o pedido na linha
  const pagoDia7 = { from: 'Cobrança', to: 'Pagos', who: 'kanban:cob', time: '07/10 09:00' }
  t('aviso da Payt no mesmo card (from == to) nao conta', A._arqUltimoMov({ id: 1, hist: [pagoDia7, { from: 'Pagos', to: 'Pagos', who: 'payt', time: '12/10 10:00', note: 'PAYT: abandono_checkout (lost_cart)' }] }, agora) === Date.UTC(2026, 9, 7, 12, 0))
  t('aviso da Five no mesmo card (from == to) nao conta', A._arqUltimoMov({ id: 1, hist: [pagoDia7, { from: 'Pagos', to: 'Pagos', who: 'five', time: '2026-10-12T10:00:00Z', note: 'a plataforma disse Roubos' }] }, agora) === Date.UTC(2026, 9, 7, 12, 0))
  t('Payt que MUDA a coluna conta', A._arqUltimoMov({ id: 1, hist: [pagoDia7, { from: 'Entregues', to: 'Pago', who: 'payt', time: '12/10 10:00' }] }, agora) === Date.UTC(2026, 9, 12, 13, 0))
  t('pessoa da equipe no mesmo card conta (nota de quem trabalha o pedido)', A._arqUltimoMov({ id: 1, hist: [pagoDia7, { from: 'Pagos', to: 'Pagos', who: 'dir', time: '12/10 10:00', note: 'conferido' }] }, agora) === Date.UTC(2026, 9, 12, 13, 0))
  t('comentario continua contando mesmo com aviso depois', A._arqUltimoMov({ id: 1, hist: [pagoDia7, { from: 'Pagos', to: 'Pagos', who: 'payt', time: '12/10 10:00' }], comments: [{ time: '10/10 08:00' }] }, agora) === Date.UTC(2026, 9, 10, 11, 0))
}

const AGORA = Date.now()
console.log('3. O CRON ARQUIVA, E QUEM LE NAO PERCEBE')
const d1 = banco(); const eA = env(A, d1), eB = env(B, d1)
A.__arqZera(); B.__arqZera()
{
  t('desligado sai sem tocar em nada', (await A._arqCron(eA)).desligado === true && arqLinhas(d1).length === 0 && cru(d1).data === ORIG)
  const r = await A._arqCron(eA, { dias: 7, lote: 25 })
  const c = confere(d1, 'apos o 1o lote')
  t('1o lote: 25 pedidos na tabela, geracao 1', r.ok && r.n === 25 && c.nArq === 25 && c.gen === 1, { r, c })
  const row = await le(eA); const d = JSON.parse(row.data)
  t('leitura (mesmo isolate): mesmos ' + origObj.leads.length + ' pedidos, um a um, e nenhuma chave nova', mesmoConjunto(porId(d.leads), porId(origObj.leads)) === '' && resto(d) === resto(origObj) && !('_arq' in d) && !('_fim' in d), mesmoConjunto(porId(d.leads), porId(origObj.leads)))
  const rowB = await le(eB)
  t('leitura (outro isolate, cache frio): identica', rowB.data === row.data && rowB.version === row.version)
  t('SELECT data sozinho e o de 4 colunas: identicos', (await le(eA, 'SELECT data FROM dashboard_state WHERE id = 1')).data === row.data && (await le(eB, 'SELECT data, version, updated_at, updated_by FROM dashboard_state WHERE id = 1')).data === row.data)
  const arq = arqLinhas(d1).map((x) => JSON.parse(x.json))
  t('so encerrado e parado ha 7+ dias foi arquivado', arq.every((l) => TERM.has(l.col) && A._arqUltimoMov(l, AGORA) <= AGORA - 7 * 86400000))
  let n = 25, voltas = 0
  while (voltas++ < 40) { const x = await (voltas % 2 ? B : A)._arqCron(voltas % 2 ? eB : eA, { dias: 7, lote: 40 }); if (!x.n) break; n += x.n }
  const esperado = origObj.leads.filter((l) => TERM.has(l.col) && A._arqUltimoMov(l, AGORA) > 0 && A._arqUltimoMov(l, AGORA) <= AGORA - 7 * 86400000).length
  const c2 = confere(d1, 'apos drenar')
  t('drenado em lotes, alternando isolates: ' + n + ' arquivados = todos os elegiveis (' + esperado + ')', n === esperado && c2.nArq === esperado, { n, esperado, c2 })
  console.log('     linha: ' + bytes(ORIG) + ' -> ' + c2.bytes + ' bytes (' + (c2.bytes / 20000).toFixed(1) + '% de 2 MB); arquivo: ' + c2.nArq + ' pedidos; na linha: ' + c2.nBlob)
  const d2 = JSON.parse((await le(eA)).data)
  t('depois de drenar: mesmos pedidos e mesmo resto', mesmoConjunto(porId(d2.leads), porId(origObj.leads)) === '' && resto(d2) === resto(origObj))
  const soma = (L) => { let pagos = 0, receita = 0; const col = {}; for (const l of L) { col[l.col] = (col[l.col] || 0) + 1; if (l.spg === 'Pago') { pagos++; receita += Number(l.vl_cobrado || l.vl || 0) || 0 } } return JSON.stringify({ pagos, receita: Math.round(receita * 100), col: Object.keys(col).sort().map((k) => k + ':' + col[k]) }) }
  t('pagos, receita e contagem por coluna: iguais antes e depois', soma(d2.leads) === soma(origObj.leads))
  t('rodar de novo com tudo arquivado = 0 (nao rearquiva)', (await A._arqCron(eA, { dias: 7, lote: 40 })).n === 0)
}

console.log('4. GRAVACAO COMUM COM O ARQUIVO CHEIO')
const arqIds = () => arqLinhas(d1).map((x) => String(x.id))
{
  const antes = cru(d1), nArq = arqLinhas(d1).length, gen0 = A._arqGenDe(antes.data)
  d1.__conta.consultas = 0; d1.__conta.lotes = 0
  t('le e regrava sem mudar nada: grava', await rmw(eA, () => {}))
  const dep = cru(d1)
  t('  ...a linha fica identica, o arquivo intocado, a geracao a mesma, sem lote, 2 consultas', dep.data === antes.data && arqLinhas(d1).length === nArq && A._arqGenDe(dep.data) === gen0 && d1.__conta.lotes === 0 && d1.__conta.consultas === 2, { c: d1.__conta.consultas, l: d1.__conta.lotes })
  const idVivo = JSON.parse(antes.data).leads[0].id
  await rmw(eA, (d) => { d.leads.find((l) => l.id === idVivo).obs = 'mexi no vivo' })
  t('mexer em pedido que esta na linha nao toca no arquivo', arqLinhas(d1).length === nArq && A._arqGenDe(cru(d1).data) === gen0 && JSON.parse(cru(d1).data).leads.find((l) => l.id === idVivo).obs === 'mexi no vivo')
  const idA = arqIds()[3]
  await rmw(eA, (d) => { const l = d.leads.find((x) => String(x.id) === idA); l.comments = (l.comments || []).concat([{ time: '12/10 23:00', who: 'dir', tx: 'comentario novo' }]) })
  const linhaA = arqLinhas(d1).find((x) => String(x.id) === idA)
  t('comentario em pedido arquivado: atualiza NO arquivo, geracao sobe, nao volta pra linha', JSON.parse(linhaA.json).comments.some((c) => c.tx === 'comentario novo') && A._arqGenDe(cru(d1).data) === gen0 + 1 && !JSON.parse(cru(d1).data).leads.some((l) => String(l.id) === idA))
  t('  ...e o outro isolate ja le o comentario (cache trocado pela geracao)', JSON.parse((await le(eB)).data).leads.find((l) => String(l.id) === idA).comments.some((c) => c.tx === 'comentario novo'))
  const idB = arqIds()[5]
  await rmw(eB, (d) => { const l = d.leads.find((x) => String(x.id) === idB); l.col = 'Cobrança'; l.spg = 'Pendente' })
  t('pedido arquivado que reabre (estorno) VOLTA pra linha e sai do arquivo', !arqIds().includes(idB) && JSON.parse(cru(d1).data).leads.some((l) => String(l.id) === idB && l.col === 'Cobrança'))
  const idC = arqIds()[7]
  await rmw(eA, (d) => { d.leads = d.leads.filter((l) => String(l.id) !== idC) })
  t('excluir um pedido arquivado: some do arquivo e da leitura', !arqIds().includes(idC) && !JSON.parse((await le(eB)).data).leads.some((l) => String(l.id) === idC))
  const seis = arqIds().slice(10, 16)
  await rmw(eA, (d) => { d.leads = d.leads.filter((l) => !seis.includes(String(l.id))) })
  t('gravacao que chega sem 6 arquivados NAO apaga nenhum (reaparecem na leitura)', seis.every((id) => arqIds().includes(id)) && JSON.parse((await le(eA)).data).leads.filter((l) => seis.includes(String(l.id))).length === 6)
  const eLib = env(A, d1); eLib.DB.__arqSumirAte = Infinity
  await rmw(eLib, (d) => { d.leads = d.leads.filter((l) => !seis.includes(String(l.id))) })
  t('com a liberacao explicita do diretor, apaga os 6', seis.every((id) => !arqIds().includes(id)))
  confere(d1, 'apos as gravacoes comuns')
}

console.log('5. DOIS GRAVANDO AO MESMO TEMPO')
{
  const rowA = await le(eA), rowB = await le(eB)
  const idX = arqIds()[2], idY = arqIds()[4]
  const dA = JSON.parse(rowA.data); dA.leads.find((l) => String(l.id) === idX).obs = 'A ganhou'
  const dB = JSON.parse(rowB.data); dB.leads.find((l) => String(l.id) === idY).obs = 'B perdeu'; dB.leads.find((l) => String(l.id) === idX).col = 'Cobrança'
  const rA = await eA.DB.prepare(UPD).bind(JSON.stringify(dA), rowA.version + 1, 1, 'A', rowA.version).run()
  const fotoArq = JSON.stringify(arqLinhas(d1)), fotoLinha = cru(d1).data
  const rB = await eB.DB.prepare(UPD).bind(JSON.stringify(dB), rowB.version + 1, 1, 'B', rowB.version).run()
  t('o primeiro grava; o segundo, com a versao velha, leva 0 linhas', rA.meta.changes === 1 && rB.meta.changes === 0)
  t('  ...e a gravacao recusada nao deixou NADA: nem na linha, nem no arquivo', JSON.stringify(arqLinhas(d1)) === fotoArq && cru(d1).data === fotoLinha)
  t('  ...o perdedor rele e ve o estado do vencedor', JSON.parse((await le(eB)).data).leads.find((l) => String(l.id) === idX).obs === 'A ganhou')
  const row = await le(eA); const d = JSON.parse(row.data); d.leads.find((l) => String(l.id) === idY).obs = 'isolate novo'
  B.__arqZera()
  const r = await eB.DB.prepare(UPD).bind(JSON.stringify(d), row.version + 1, 1, 'frio', row.version).run()
  t('gravador com o cache frio (isolate novo no meio): grava certo', r.meta.changes === 1 && JSON.parse(arqLinhas(d1).find((x) => String(x.id) === idY).json).obs === 'isolate novo')
  B.__arqZera()
  const r3 = await eB.DB.prepare(UPD).bind(JSON.stringify(d), row.version + 5, 1, 'frio-velho', row.version).run()
  t('gravador com o cache frio E versao velha: 0 linhas, sem estourar', r3.meta.changes === 0)
  confere(d1, 'apos concorrencia')
}

console.log('6. FUNCOES DE VERDADE DO WORKER, SEM MUDAR UMA LINHA DELAS')
{
  const alvoArq = arqIds().slice(0, 2), alvoVivo = JSON.parse(cru(d1).data).leads.slice(0, 2).map((l) => String(l.id))
  await rmw(eA, (d) => { for (const l of d.leads) if (alvoArq.includes(String(l.id)) || alvoVivo.includes(String(l.id))) l.raw = { lixo: 'x'.repeat(50) } })
  t('preparo: raw gravado nos 4 (2 ficaram no arquivo)', arqLinhas(d1).filter((x) => alvoArq.includes(String(x.id)) && JSON.parse(x.json).raw).length === 2)
  await A._cronEnxugarLeads(eA)
  const dd = JSON.parse((await le(eB)).data)
  t('_cronEnxugarLeads limpa o raw dos 4, na linha e no arquivo', dd.leads.every((l) => !('raw' in l)) && arqLinhas(d1).every((x) => !('raw' in JSON.parse(x.json))) && cru(d1).updated_by === 'enxuga-leads')
  const req = (m, b) => ({ method: m, json: async () => b || {}, headers: { get: () => '' } })
  const st = await (await A.handleStateArquivo(req('GET'), eA)).json()
  t('GET /api/state/arquivo: situacao bate com o banco', st.ok && st.arquivo.n === arqLinhas(d1).length && st.linha.gen === A._arqGenDe(cru(d1).data) && st.linha.bytes === Buffer.byteLength(cru(d1).data) && st.config.on === false, st)
  const lig = await (await A.handleStateArquivo(req('POST', { acao: 'ligar', dias: 10, lote: 30 }), eA)).json()
  t('ligar grava a config; o cron passa a rodar', lig.config.on === true && lig.config.dias === 10 && lig.config.lote === 30 && (await A._arqCron(eA)).ok === true)
  const nAntes = arqLinhas(d1).length
  const vol = await (await A.handleStateArquivo(req('POST', { acao: 'voltar', max: 15 }), eA)).json()
  t('voltar devolve 15 pedidos pra linha, sem perder nenhum', vol.voltaram === 15 && arqLinhas(d1).length === nAntes - 15, vol)
  await (await A.handleStateArquivo(req('POST', { acao: 'desligar' }), eA)).json()
  t('desligar: o cron volta a sair na primeira linha', (await A._arqCron(eA)).desligado === true)
  const merged = (await le(eA)).data
  t('corte de emergencia: estado de ' + bytes(merged) + ' bytes com a linha pequena NAO dispara', A._arqPassouDoTeto(merged) === false && A._arqPassouDoTeto(merged + 'x'.repeat(1700000)) === true)
  confere(d1, 'apos as funcoes do worker')
}

console.log('7. ESTADO REGRAVADO POR FORA DO WORKER (o pior caso)')
{
  const r = cru(d1); const blob = JSON.parse(r.data); delete blob._arq; delete blob._fim
  const dupId = arqIds()[0]; blob.leads.push({ ...JSON.parse(arqLinhas(d1)[0].json), obs: 'copia velha na linha' })
  d1.__db.prepare('UPDATE dashboard_state SET data = ?, version = version + 1').run(JSON.stringify(blob))
  A.__arqZera(); B.__arqZera()
  const row = await le(eA); const d = JSON.parse(row.data)
  const ids = d.leads.map((l) => String(l.id))
  t('a leitura junta assim mesmo, sem pedido em dobro', new Set(ids).size === ids.length && ids.length === blob.leads.length + arqLinhas(d1).length - 1, { n: ids.length })
  t('  ...e a copia que esta na linha vence a do arquivo', d.leads.find((l) => String(l.id) === dupId).obs === 'copia velha na linha')
  t('a primeira gravacao conserta: linha canonica de novo, sem dobro', (await rmw(eA, () => {})) && !!confere(d1, 'apos consertar') && A._arqGenDe(cru(d1).data) >= 1)
  const r2 = cru(d1).data
  d1.__db.prepare('UPDATE dashboard_state SET data = ?, version = version + 1').run(r2.slice(0, -1) + ',"chave_nova":[1,2]}')
  A.__arqZera()
  const d3 = JSON.parse((await le(eA)).data)
  t('chave acrescentada por fora depois do _fim: le certo (caminho lento) e a chave nao se perde', Array.isArray(d3.chave_nova) && d3.leads.length === ids.length && (await rmw(eA, () => {})) && JSON.parse((await le(eB)).data).chave_nova.length === 2 && !!confere(d1, 'apos chave por fora'))
  d1.__db.prepare("INSERT INTO leads_arquivo (id, json, col, ts) VALUES ('podre', '{quebrado', 'Pago', 1)").run()
  const g = A._arqGenDe(cru(d1).data)
  d1.__db.prepare('UPDATE dashboard_state SET data = ?, version = version + 1').run(cru(d1).data.replace('{"_arq":' + g + ',', '{"_arq":' + (g + 1) + ','))
  A.__arqZera()
  let leu = null; try { leu = JSON.parse((await le(eA)).data) } catch (e) { leu = null }
  t('linha corrompida no arquivo e ignorada; o estado continua abrindo', !!leu && leu.leads.length === ids.length)
  d1.__db.prepare("DELETE FROM leads_arquivo WHERE id = 'podre'").run()
}

console.log('8. OPERACOES AO ACASO CONTRA UM ESTADO DE REFERENCIA (sem arquivo)')
{
  let seed = Number(process.env.SEMENTE || 20261012)
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296 }
  const pick = (a) => a[Math.floor(rnd() * a.length)]
  const COLS = ['A Enviar', 'Enviado', 'Cobrança', 'Pago', 'Pagos', 'Cancelado', 'Devolvido', 'Frustrados', 'Rota de Entrega']
  const f = banco(); const fa = env(A, f), fb = env(B, f)
  A.__arqZera(); B.__arqZera()
  let ref = JSON.parse(ORIG)
  let proxId = 2000000000000, divergiu = ''
  const ops = { add: 0, edita: 0, move: 0, apaga: 0, outra: 0, cron: 0, frio: 0, velha: 0, volta: 0, massa: 0 }
  const N = Number(process.env.FUZZ || 600)
  for (let i = 0; i < N && !divergiu; i++) {
    const e = rnd() < 0.5 ? fa : fb, mod = e === fa ? A : B
    const x = rnd()
    const ids = ref.leads.map((l) => String(l.id))
    let muda = null
    if (x < 0.12) { const id = proxId++; const velho = rnd() < 0.7; const col = pick(COLS); const quando = new Date(AGORA - (velho ? 20 : 1) * 86400000).toISOString(); muda = (d) => { d.leads.unshift({ id, nome: 'Fuzz ' + id, col, spg: col.startsWith('Pag') ? 'Pago' : 'Pendente', vl: 197, hist: [{ from: '—', to: col, who: 'fuzz', time: quando }], comments: [] }) }; ops.add++ }
    else if (x < 0.40) { const id = pick(ids), v = 'obs ' + i, comHist = rnd() < 0.3; muda = (d) => { const l = d.leads.find((q) => String(q.id) === id); if (l) { l.obs = v; if (comHist) (l.hist = l.hist || []).push({ from: l.col, to: l.col, who: 'fuzz', time: '2026-09-01T00:00:00.000Z', note: 'n' + i }) } }; ops.edita++ }
    else if (x < 0.58) { const id = pick(ids), col = pick(COLS); muda = (d) => { const l = d.leads.find((q) => String(q.id) === id); if (l) { l.col = col; l.spg = col.startsWith('Pag') ? 'Pago' : 'Pendente' } }; ops.move++ }
    else if (x < 0.64) { const id = pick(ids); muda = (d) => { d.leads = d.leads.filter((q) => String(q.id) !== id) }; ops.apaga++ }
    else if (x < 0.74) { const k = pick(['notifs', 'gastos', 'fuzz_chave']); muda = (d) => { d[k] = (Array.isArray(d[k]) ? d[k] : []).concat([{ id: 'f' + i }]).slice(-200) }; ops.outra++ }
    // FUZZ_ABERTOS=1: o cron tambem arquiva pedido em andamento parado (01/12/2026)
    else if (x < 0.86) { await mod._arqCron(e, { dias: 2 + Math.floor(rnd() * 9), lote: 1 + Math.floor(rnd() * 40), ...(process.env.FUZZ_ABERTOS ? { abertos: 2 + Math.floor(rnd() * 9) } : {}) }); ops.cron++ }
    else if (x < 0.90) { mod.__arqZera(); ops.frio++ }
    else if (x < 0.94) {
      const row = await le(e); const d = JSON.parse(row.data); const id = pick(ids); const l = d.leads.find((q) => String(q.id) === id); if (l) { l.obs = 'NAO PODE GRAVAR'; l.col = pick(COLS) }
      const outro = e === fa ? fb : fa
      const mk = (dd) => { dd.fuzz_meio = i }
      await rmw(outro, mk); mk(ref)
      const r = await e.DB.prepare(UPD).bind(JSON.stringify(d), row.version + 1, 1, 'velha', row.version).run()
      if (r.meta.changes !== 0) divergiu = 'gravacao velha passou na op ' + i
      ops.velha++
    }
    else if (x < 0.97) {
      const row = await le(e); const mapa = row.__arq ? [...row.__arq.map.keys()] : []
      // metade das vezes pelo caminho curto (01/12/2026): um pedido volta por instrucao, sem o estado passar pelo Worker
      if (mapa.length && process.env.FUZZ_ABERTOS && rnd() < 0.5) await mod._arqTrazDeVolta(e, pick(mapa))
      else if (mapa.length) { const quais = new Set(mapa.filter(() => rnd() < 0.2).slice(0, 30)); if (quais.size) await e.DB.__arqGrava([row.data, row.version + 1, 1, 'volta', row.version], { voltar: quais }) }
      ops.volta++
    }
    else {
      const fora = new Set(ids.filter(() => rnd() < 0.02))
      if (fora.size > 2) {
        let arq = new Set(); try { arq = new Set(f.__db.prepare('SELECT id FROM leads_arquivo').all().map((r) => String(r.id))) } catch {}
        const nArqFora = [...fora].filter((id) => arq.has(id)).length
        const okk = await rmw(e, (d) => { d.leads = d.leads.filter((q) => !fora.has(String(q.id))) })
        if (okk) ref.leads = ref.leads.filter((q) => { const id = String(q.id); if (!fora.has(id)) return true; return arq.has(id) && nArqFora > 2 })
      }
      ops.massa++
    }
    if (muda) { const okk = await rmw(e, muda); if (okk) muda(ref); else divergiu = 'rmw nao gravou na op ' + i }
    const quem = rnd() < 0.5 ? fa : fb
    const d = JSON.parse((await le(quem)).data)
    const dif = mesmoConjunto(porId(d.leads), porId(ref.leads))
    if (dif) divergiu = 'pedidos divergem na op ' + i + ': ' + dif
    else if (d.leads.length !== ref.leads.length) divergiu = 'pedido em dobro na op ' + i
    else if (resto(d) !== resto(ref)) divergiu = 'resto do estado diverge na op ' + i
    else { const r = cru(f); const linhas = arqLinhas(f); const b = JSON.parse(r.data); const sb = new Set(b.leads.map((l) => String(l.id))); if (linhas.some((q) => sb.has(String(q.id)))) divergiu = 'pedido nos dois lugares na op ' + i; else if (!process.env.FUZZ_ABERTOS && linhas.some((q) => !TERM.has(JSON.parse(q.json).col))) divergiu = 'pedido aberto no arquivo na op ' + i }
  }
  const fim = confere(f, 'fuzz', !!process.env.FUZZ_ABERTOS)
  t(N + ' operacoes (' + Object.entries(ops).map(([k, v]) => k + ' ' + v).join(', ') + '): leitura sempre igual a referencia', divergiu === '', divergiu)
  if (fim) console.log('     no fim: ' + ref.leads.length + ' pedidos (' + fim.nBlob + ' na linha, ' + fim.nArq + ' no arquivo), geracao ' + fim.gen + ', linha ' + fim.bytes + ' bytes')
}

console.log('9. PEDIDO EM ANDAMENTO PARADO TAMBEM VAI PRO ARQUIVO (01/12/2026)')
{
  const f = banco(); const fa = env(A, f), fb = env(B, f)
  A.__arqZera(); B.__arqZera()
  const ids9 = () => arqLinhas(f).map((x) => String(x.id))
  const leitura = async (e) => porId(JSON.parse((await le(e)).data).leads)
  t('config: `abertos` vem do app_config; 0, ausente ou lixo = desligado; minimo 2', A._arqConfig('{"abertos":3}').abertos === 3 && A._arqConfig('{}').abertos === 0 && A._arqConfig('{"abertos":"x"}').abertos === 0 && A._arqConfig('{"abertos":1}').abertos === 2 && A._arqConfig('{"abertos":0}').abertos === 0 && A._arqConfig('{"on":1,"dias":3,"lote":25}').abertos === 0)
  let voltas = 0
  while (voltas++ < 80) { const x = await A._arqCron(fa, { dias: 3, lote: 60 }); if (!x.n) break }
  t('sem `abertos`, o cron continua arquivando so encerrado (o de antes)', arqLinhas(f).length > 0 && arqLinhas(f).every((x) => TERM.has(JSON.parse(x.json).col)))
  const bytesSoEnc = bytes(cru(f).data)
  voltas = 0; let nAb = 0
  while (voltas++ < 80) { const x = await (voltas % 2 ? B : A)._arqCron(voltas % 2 ? fb : fa, { dias: 3, lote: 60, abertos: 3 }); if (!x.n) break; nAb += x.n }
  const esperadoAb = origObj.leads.filter((l) => !TERM.has(l.col) && A._arqUltimoMov(l, AGORA) > 0 && A._arqUltimoMov(l, AGORA) <= AGORA - 3 * 86400000).length
  const c9 = confere(f, 'abertos drenado', true)
  t('com `abertos: 3`: ' + nAb + ' pedidos em andamento parados ha 3+ dias foram pro arquivo (esperado ' + esperadoAb + ')', nAb === esperadoAb && esperadoAb > 0, { nAb, esperadoAb })
  const arqAb = arqLinhas(f).map((x) => JSON.parse(x.json)).filter((l) => !TERM.has(l.col))
  t('  ...nenhum em andamento mexido ha menos de 3 dias foi junto', arqAb.length === nAb && arqAb.every((l) => A._arqUltimoMov(l, AGORA) <= AGORA - 3 * 86400000))
  console.log('     linha: ' + bytesSoEnc + ' bytes (so encerrado no arquivo) -> ' + c9.bytes + ' com os em andamento parados (' + (c9.bytes / 20000).toFixed(1) + '% de 2 MB)')
  const d9 = JSON.parse((await le(fb)).data)
  t('leitura: mesmos pedidos e mesmo resto, igual nos dois isolates', mesmoConjunto(porId(d9.leads), porId(origObj.leads)) === '' && resto(d9) === resto(origObj) && (await le(fa)).data === (await le(fb)).data)
  const idsAb = arqAb.map((l) => String(l.id))

  const ida = idsAb[0]
  await rmw(fa, (d) => { const l = d.leads.find((x) => String(x.id) === ida); l.comments = [{ time: new Date().toISOString(), who: 'cob', tx: 'liguei' }].concat(l.comments || []) })
  t('comentario em pedido em andamento arquivado: volta pra linha', !ids9().includes(ida) && JSON.parse(cru(f).data).leads.some((l) => String(l.id) === ida))
  t('  ...e o cron nao devolve pro arquivo (mexido agora)', (await A._arqCron(fa, { dias: 3, lote: 60, abertos: 3 })).n === 0 && !ids9().includes(ida))
  const idb = idsAb[1]
  await rmw(fb, (d) => { d.leads.find((x) => String(x.id) === idb).agend_avisado = 'x' })
  const voltouB = !ids9().includes(idb)
  const r9 = await A._arqCron(fa, { dias: 3, lote: 60, abertos: 3 })
  const lb = arqLinhas(f).find((x) => String(x.id) === idb)
  t('mudanca sem movimento: volta pra linha e o cron devolve pro arquivo na batida seguinte, com a mudanca', voltouB && r9.n === 1 && !!lb && JSON.parse(lb.json).agend_avisado === 'x', { voltouB, r9 })
  const idc = idsAb[2]
  await rmw(fa, (d) => { const l = d.leads.find((x) => String(x.id) === idc); l.hist = (l.hist || []).concat([{ from: l.col, to: 'Pagos', who: 'kanban:cob', time: new Date().toISOString() }]); l.col = 'Pagos'; l.spg = 'Pago' })
  const lc = arqLinhas(f).find((x) => String(x.id) === idc)
  t('em andamento arquivado que vira Pagos: fica no arquivo, ja como Pagos', !!lc && JSON.parse(lc.json).col === 'Pagos')
  confere(f, 'apos gravacoes comuns com abertos', true)

  const idd = idsAb[3]
  const jsD = arqLinhas(f).find((x) => String(x.id) === idd).json
  const antesLeit = await leitura(fb)
  const antesD = cru(f), genD = A._arqGenDe(antesD.data)
  const trouxe = await A._arqTrazDeVolta(fa, idd, 'prova')
  const depD = cru(f); const blobD = JSON.parse(depD.data)
  t('_arqTrazDeVolta: tira do arquivo e poe no fim da linha, geracao +1, versao +1', trouxe === true && !ids9().includes(idd) && String(blobD.leads[blobD.leads.length - 1].id) === idd && A._arqGenDe(depD.data) === genD + 1 && depD.version === antesD.version + 1 && depD.updated_by === 'prova', { trouxe, gen: A._arqGenDe(depD.data), genD })
  t('  ...a linha segue no formato canonico (comeca com _arq, termina com _fim)', depD.data.startsWith('{"_arq":' + (genD + 1) + ',') && depD.data.endsWith('],"_fim":1}'))
  t('  ...o pedido na linha e o mesmo que estava no arquivo', JSON.stringify(blobD.leads[blobD.leads.length - 1]) === JSON.stringify(JSON.parse(jsD)))
  t('  ...e a leitura nao muda nada, nos dois isolates (cache velho rele pela geracao)', mesmoConjunto(await leitura(fb), antesLeit) === '' && mesmoConjunto(await leitura(fa), antesLeit) === '')
  const fotoD = cru(f).data
  t('  ...chamar de novo, ou com pedido que nao esta no arquivo: false e nada muda', (await A._arqTrazDeVolta(fa, idd)) === false && (await A._arqTrazDeVolta(fa, 'nao-existe')) === false && cru(f).data === fotoD)
  confere(f, 'apos trazer de volta', true)

  const ide = idsAb[4]
  const velha = await le(fb)
  t('  ...quem leu ANTES e grava DEPOIS perde a trava (0 linhas), e ao reler grava sem duplicar', (await A._arqTrazDeVolta(fa, ide)) === true
    && (await fb.DB.prepare(UPD).bind(velha.data, velha.version + 1, 1, 'velha', velha.version).run()).meta.changes === 0
    && (await rmw(fb, (d) => { d.leads.find((x) => String(x.id) === ide).obs = 'depois' }))
    && JSON.parse(cru(f).data).leads.filter((l) => String(l.id) === ide).length === 1 && !ids9().includes(ide)
    && JSON.parse((await le(fa)).data).leads.filter((l) => String(l.id) === ide).length === 1)

  const idf = idsAb[5]
  const antesF = await leitura(fa)
  const lido = await A._leadRapidoLe(fa, idf, { id: 'dir', user_id: 'dir', role: 'diretor' })
  t('_leadRapidoLe (salvar/arrastar) com pedido no arquivo: traz pra linha e devolve o pedido', !!lido && String(lido.data.leads[0].id) === idf && !ids9().includes(idf) && JSON.parse(cru(f).data).leads[lido.idx] && String(JSON.parse(cru(f).data).leads[lido.idx].id) === idf, lido && { idx: lido.idx })
  t('  ...e a leitura continua igual', mesmoConjunto(await leitura(fb), antesF) === '')
  t('_leadRapidoLe com pedido que nao existe: null, sem mexer', (await A._leadRapidoLe(fa, 'nao-existe', { id: 'dir', role: 'diretor' })) === null)
  confere(f, 'fim da secao 9', true)
}

console.log('10. ESTOQUE: SAIDA VELHA VIRA UMA LINHA POR MES (01/12/2026)')
{
  const movs = origObj.estoque_movs || []
  const fotoMovs = JSON.stringify(movs)
  const corte = AGORA - 35 * 86400000
  const soma = (L) => { const t2 = {}; for (const m of L) t2[m.tipo] = (t2[m.tipo] || 0) + (Number(m.qtd) || 0); return JSON.stringify(Object.keys(t2).sort().map((k) => k + ':' + t2[k])) }
  const consumo = (L) => L.filter((m) => m.tipo === 'saida_pedido' && Number(m.ts) >= AGORA - 30 * 86400000).reduce((a, m) => a + (Number(m.qtd) || 0), 0)
  const { movs: res, velhos } = A._estoqueResumeLista(movs, corte)
  const nVelhos = movs.filter((m) => m.tipo === 'saida_pedido' && !m.ref && Number(m.ts) < corte).length
  t('resume ' + velhos.length + ' saidas com mais de 35 dias (esperado ' + nVelhos + '): ' + movs.length + ' -> ' + res.length + ' movimentos, ' + Buffer.byteLength(fotoMovs) + ' -> ' + Buffer.byteLength(JSON.stringify(res)) + ' bytes', velhos.length === nVelhos && nVelhos > 0 && res.length < movs.length)
  t('  ...a soma por tipo (o saldo) e a mesma, frasco por frasco', soma(res) === soma(movs))
  t('  ...a lista de entrada nao foi mexida', JSON.stringify(movs) === fotoMovs)
  const resumos = res.filter((m) => m.resumo)
  t('  ...um resumo por mes e afiliado, cobrindo cada pedido resumido', new Set(resumos.map((m) => m.id)).size === resumos.length && resumos.reduce((a, m) => a + m.resumo.n, 0) === velhos.length
    && resumos.reduce((a, m) => a + m.resumo.pedidos.length, 0) === velhos.filter((m) => m.order_id).length && resumos.every((m) => !('order_id' in m) && m.tipo === 'saida_pedido' && m.qtd > 0 && /^Resumo de [a-zç]+\/\d{4}: \d+ pedidos? despachados?$/.test(m.motivo)))
  t('  ...nada de 35 dias pra ca mudou, e o consumo de 30 dias da tela e o mesmo', JSON.stringify(res.filter((m) => !m.resumo)) === JSON.stringify(movs.filter((m) => !velhos.includes(m))) && consumo(res) === consumo(movs))
  t('  ...rodar de novo nao acha nada', A._estoqueResumeLista(res, corte).velhos.length === 0)
  const r2 = A._estoqueResumeLista(res, corte + 10 * 86400000)
  const r2res = r2.movs.filter((m) => m.resumo)
  t('  ...dez dias depois: os novos velhos entram no resumo do mes (sem resumo repetido) e a soma segue igual', r2.velhos.length > 0 && soma(r2.movs) === soma(movs) && new Set(r2res.map((m) => m.id)).size === r2res.length && r2res.reduce((a, m) => a + m.resumo.n, 0) === velhos.length + r2.velhos.length && JSON.stringify(res) === JSON.stringify(A._estoqueResumeLista(movs, corte).movs))
  const v0 = velhos.find((m) => m.order_id && m.lead_id) || velhos[0]
  t('baixa do despacho: pedido que esta num resumo conta como ja baixado, pelo pedido e pelo lead', A._estoqueJaBaixou(res, v0.order_id, '') && A._estoqueJaBaixou(res, 'PL-OUTRO', v0.lead_id))
  t('  ...pedido novo nao conta; order_id vazio nao casa com resumo', !A._estoqueJaBaixou(res, 'PL-NAOEXISTE', '999') && !A._estoqueJaBaixou(resumos, '', ''))
  t('  ...e o detalhado de antes continua valendo como sempre', A._estoqueJaBaixou(movs, v0.order_id, '') && !A._estoqueJaBaixou(movs, 'PL-NAOEXISTE', ''))
  const f = banco(ORIG); const fe = env(A, f)
  f.__db.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)')   // o _ensureConfigTable ja marcou "feito" noutro banco deste processo
  const r = await A._estoqueResume(fe, true)
  const st = JSON.parse((await le(fe)).data)
  const det = f.__db.prepare('SELECT COUNT(*) n FROM estoque_movs_arquivo').get().n
  t('_estoqueResume no banco: detalhe na tabela, resumo na linha, saldo igual', r.ok && r.n === velhos.length && det === velhos.length && st.estoque_movs.length === res.length && soma(st.estoque_movs) === soma(movs), r)
  t('  ...o resto do estado nao mudou', resto({ ...st, estoque_movs: 0 }) === resto({ ...origObj, estoque_movs: 0 }) && mesmoConjunto(porId(st.leads), porId(origObj.leads)) === '')
  t('  ...segunda vez (forcada): nada a fazer; sem forcar, espera as 12 horas', (await A._estoqueResume(fe, true)).n === 0 && (await A._estoqueResume(fe)).cedo === true)
  const um = f.__db.prepare('SELECT json FROM estoque_movs_arquivo LIMIT 1').get()
  t('  ...o detalhe guardado e o movimento inteiro', !!um && velhos.some((m) => JSON.stringify(m) === um.json))
}

console.log(`\n${ok} ok, ${falha} falha(s)`)
try { fs.unlinkSync(copia) } catch {}
process.exit(falha ? 1 : 0)
