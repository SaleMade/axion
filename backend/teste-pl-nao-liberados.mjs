// PEDIDO QUE A PAYLOG NAO LIBEROU (13/11/2026).
//
// O caso: 14 pedidos do Ceara ficaram parados em "Cadastrado" no AfterPayLog de 18/10 a 13/11 (a
// cotacao de frete falhou e a aprovacao automatica nunca rodou). Ninguem viu ate o cliente reclamar.
// A vigia pergunta a PayLog o status de cada pedido sem envio e guarda os parados ha mais de 3 dias (era 1 hora);
// a direcao recebe UM aviso por pedido novo na lista; as Aceitacoes leem pelo GET.
//
// Este teste recorta do worker.js as tres funcoes de verdade e roda com um SQLite em memoria e uma
// PayLog falsa.
//
//   node teste-pl-nao-liberados.mjs
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const src = readFileSync(new URL('./worker.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const recorta = (inicio) => {
  const i = src.indexOf(inicio)
  if (i < 0) throw new Error('nao achei ' + inicio)
  const fim = src.indexOf('\n}\n', i)
  return src.slice(i, fim + 3)
}
const codigo = [
  /const _PL_NAO_LIB_ESPERA_S = [^\n]*\n/.exec(src)[0],
  recorta('async function _plVigiaNaoLiberados('),
  recorta('async function _plAvisaNaoLiberados('),
  recorta('async function _plLeadsDosPedidos('),
  recorta('async function handlePaylogNaoLiberados('),
].join('\n')

let ok = 0, ruim = 0
const conta = (nome, bom, detalhe) => {
  if (bom) { ok += 1; console.log('  ok   ' + nome) } else { ruim += 1; console.log('  RUIM ' + nome + (detalhe !== undefined ? '  ->  ' + detalhe : '')) }
}

// ── D1 de mentira em cima do SQLite ──
const db = new DatabaseSync(':memory:')
db.exec(`CREATE TABLE five_orders (order_id TEXT PRIMARY KEY, shipping_status TEXT, shipping_code TEXT, charge_status TEXT, last_status TEXT, created_at INTEGER);
         CREATE TABLE push_avisos (chave TEXT PRIMARY KEY, ts INTEGER);
         CREATE TABLE app_config (k TEXT PRIMARY KEY, v TEXT);
         CREATE TABLE dashboard_state (id INTEGER PRIMARY KEY, data TEXT, version INTEGER);
         CREATE TABLE leads_arquivo (id TEXT PRIMARY KEY, json TEXT NOT NULL, col TEXT, ts INTEGER);`)
const DB = {
  prepare(sql) {
    let args = []
    const st = () => db.prepare(sql)
    const o = {
      bind(...a) { args = a; return o },
      async all() { return { results: st().all(...args) } },
      async first() { return st().get(...args) || null },
      async run() { const r = st().run(...args); return { meta: { changes: Number(r.changes) } } },
    }
    return o
  },
}
const env = { DB }

// ── PayLog falsa ──
const agora = Math.floor(Date.now() / 1000)
const iso = (s) => new Date(s * 1000).toISOString()
let pl = {}            // code -> { status, criado, nome }
let falhaEm = ''       // code que faz a consulta falhar
let chamadas = 0
const _plApi = async (_env, caminho, mundo) => {
  chamadas++
  if (mundo) return { erro: 'mundo errado' }
  const code = decodeURIComponent(/search=([^&]+)/.exec(caminho)[1])
  if (code === falhaEm) return { erro: 'http 500' }
  const p = pl[code]
  const data = p ? [{ code, platform_status: { value: p.status }, created_at: iso(p.criado), client: { name: p.nome } }] : []
  return { ok: true, dados: { data } }
}
const avisos = []
let apoio = { diretoresDaCasa: ['dir_bruno', 'dir_heynan'] }   // a secao do cobrador e do gerente troca no fim
const stubs = {
  _ehDashDaCasa: () => true,
  _plMundoPronto: async () => ({ ok: true }),
  _plApi,
  _readConfig: async (_e, k) => { const r = db.prepare('SELECT v FROM app_config WHERE k = ?').get(k); return r ? r.v : null },
  _writeConfig: async (_e, k, v) => { db.prepare('INSERT INTO app_config (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v) },
  _ensurePushTables: async () => {},
  _wpChaves: async () => true,
  _wpApoio: async () => apoio,
  _wpParaPessoa: async (_e, id, payload) => { avisos.push({ id, ...payload }); return 1 },
  isDirector: (u) => u && u.role === 'diretor',
  authUser: async (req) => req.__user || null,
  json: (o) => o,
  err: (m, s) => ({ erro: m, status: s }),
}
const fabrica = new Function(...Object.keys(stubs), codigo + '\nreturn { _plVigiaNaoLiberados, handlePaylogNaoLiberados };')
const { _plVigiaNaoLiberados, handlePaylogNaoLiberados } = fabrica(...Object.values(stubs))
const pede = (user, q = '') => handlePaylogNaoLiberados({ url: 'https://x/api/paylog/nao-liberados' + q, __user: user }, env)
const DIR = { id: 'dir_bruno', role: 'diretor' }
const VEND = { id: 'atendente_x', role: 'atendente' }
const AFL = { id: 'afiliado_y', role: 'afiliado', afiliado_id: 'afl_1' }

// ── o cenario ──
const poe = (id, c) => db.prepare('INSERT INTO five_orders VALUES (?,?,?,?,?,?)').run(id, c.sh ?? null, c.sc ?? null, c.ch ?? null, c.ls ?? 'Pedido Cadastrado', c.criado ?? agora - 5 * 3600)
poe('PL-ORDPARADO1', { criado: agora - 26 * 86400 })                 // o caso do Antonio: 26 dias parado
poe('PL-ORDPARADO2', { criado: agora - 4 * 86400, ls: 'Cadastrado' })  // rotulo da varredura, sem "Pedido"
poe('PL-ORDAPROVADO', {})                                              // aprovado, ainda sem etiqueta
poe('PL-ORDNOVINHO', { criado: agora - 600 })                          // 10 minutos: ainda pode aprovar sozinho
poe('PL-ORDENVIADO', { sc: 'AB123BR', sh: 'IN_TRANSIT', ls: 'Pedido Em Trânsito' })
poe('PL-ORDCANCEL', { ch: 'CANCELED', ls: 'Pedido Cancelado sem Custo' })
poe('PL-ORDVELHO', { criado: agora - 70 * 86400 })                     // fora da janela de 60 dias
poe('MAN-123', {})                                                     // nao e da PayLog
pl = {
  ORDPARADO1: { status: 'cadastrado', criado: agora - 26 * 86400, nome: 'Antonio Cesar Bentes' },
  ORDPARADO2: { status: 'cadastrado', criado: agora - 4 * 86400, nome: 'Maria Lucineide' },
  ORDAPROVADO: { status: 'aprovado', criado: agora - 5 * 3600, nome: 'Raimundo X' },
  ORDNOVINHO: { status: 'cadastrado', criado: agora - 600, nome: 'Joao Y' },
  ORDENVIADO: { status: 'em_transito', criado: agora - 5 * 3600, nome: 'Z' },
  ORDCANCEL: { status: 'cadastrado', criado: agora - 5 * 3600, nome: 'W' },
  ORDVELHO: { status: 'cadastrado', criado: agora - 70 * 86400, nome: 'V' },
}

console.log('\nvigia:')
let r = await _plVigiaNaoLiberados(env)
const codigos = (x) => (x.itens || []).map((i) => i.code).join(',')
conta('acha os dois parados, do mais velho pro mais novo', r.ok && codigos(r) === 'ORDPARADO1,ORDPARADO2', JSON.stringify(r))
conta('aprovado sem etiqueta NAO entra', !codigos(r).includes('ORDAPROVADO'))
conta('criado ha 10 minutos ainda nao entra (a aprovacao automatica leva 5)', !codigos(r).includes('ORDNOVINHO'))
conta('so pergunta a PayLog de quem esta sem envio, sem cancelar e dentro de 60 dias (4 de 8)', r.conferidos === 4 && chamadas === 4, 'conferidos=' + r.conferidos + ' chamadas=' + chamadas)
conta('a lista guardada nao leva nome de cliente', !/Antonio|Maria/.test(db.prepare("SELECT v FROM app_config WHERE k='pl_nao_lib'").get().v))
conta('UM aviso pra cada diretor, dizendo quantos', avisos.length === 2 && avisos.every((a) => a.title === 'PayLog não liberou 2 pedidos'), JSON.stringify(avisos))
conta('o aviso abre as Aceitacoes', avisos[0].url === '/pressels/aceitacoes')
{
  // regra do Bruno (21/12/2026): Cadastrado so vira alerta depois de 3 dias
  const guarda = avisos.slice()
  avisos.length = 0
  pl.ORDNOVINHO.criado = agora - (2 * 86400 + 23 * 3600)
  const r2 = await _plVigiaNaoLiberados(env)
  conta('Cadastrado ha 2 dias e 23 h ainda nao entra nem avisa (so depois de 3 dias)', r2.ok && codigos(r2) === 'ORDPARADO1,ORDPARADO2' && avisos.length === 0, codigos(r2) + ' ' + JSON.stringify(avisos))
  avisos.length = 0
  avisos.push(...guarda)
}

console.log('\nsegunda vigia, nada novo:')
avisos.length = 0
r = await _plVigiaNaoLiberados(env)
conta('mesma lista', codigos(r) === 'ORDPARADO1,ORDPARADO2')
conta('nao avisa de novo', avisos.length === 0, JSON.stringify(avisos))

console.log('\nentra um parado novo:')
pl.ORDNOVINHO.criado = agora - (3 * 86400 + 600)
r = await _plVigiaNaoLiberados(env)
conta('ele entra na lista', codigos(r).includes('ORDNOVINHO'))
conta('o aviso e so dele, com o nome', avisos.length === 2 && avisos[0].title === 'PayLog não liberou um pedido' && /^Joao Y está parado em Cadastrado/.test(avisos[0].body), JSON.stringify(avisos[0]))

console.log('\nconsulta que falha no meio:')
falhaEm = 'ORDPARADO2'
const antes = db.prepare("SELECT v FROM app_config WHERE k='pl_nao_lib'").get().v
pl.ORDPARADO1.status = 'aprovado'
r = await _plVigiaNaoLiberados(env)
conta('devolve erro', r.ok === false)
conta('a lista velha fica como estava (lista pela metade apagaria aviso de verdade)', db.prepare("SELECT v FROM app_config WHERE k='pl_nao_lib'").get().v === antes)
falhaEm = ''
pl.ORDPARADO1.status = 'cadastrado'

console.log('\nGET das Aceitacoes:')
let g = await pede(DIR)
conta('o diretor ve os tres', codigos(g) === 'ORDPARADO1,ORDPARADO2,ORDNOVINHO', JSON.stringify(g))
g = await pede(VEND)
conta('quem esta logado ve a lista (so codigo e data)', codigos(g) === 'ORDPARADO1,ORDPARADO2,ORDNOVINHO' && Object.keys(g.itens[0]).sort().join() === 'code,criado')
g = await pede(AFL)
conta('o afiliado nao ve a lista da casa', g.itens.length === 0)
g = await pede(null)
conta('sem login: 401', g.status === 401)
// a pessoa clicou em Aprovar no painel: o webhook 'aprovado' grava o last_status
db.prepare("UPDATE five_orders SET last_status = 'Pedido Aprovado' WHERE order_id = 'PL-ORDPARADO1'").run()
g = await pede(DIR)
conta('aprovado depois da vigia sai na hora, sem esperar meia hora', codigos(g) === 'ORDPARADO2,ORDNOVINHO', codigos(g))
db.prepare("UPDATE five_orders SET charge_status = 'CANCELED' WHERE order_id = 'PL-ORDPARADO2'").run()
g = await pede(DIR)
conta('cancelado depois da vigia sai na hora', codigos(g) === 'ORDNOVINHO', codigos(g))

console.log('\natualizar=1:')
pl.ORDPARADO1.status = 'aprovado'
avisos.length = 0
const ch0 = chamadas
await pede(VEND, '?atualizar=1')
conta('quem nao e diretor nao dispara a vigia', chamadas === ch0)
g = await pede(DIR, '?atualizar=1')
conta('o diretor dispara e a lista vem nova', chamadas > ch0 && !codigos(g).includes('ORDPARADO1'), codigos(g))
conta('e nao toca o celular de ninguem', avisos.length === 0)

// PARADO NA CORRECAO DE ENDERECO (25/11/2026): o AfterPayLog poe em aguardando_endereco quando nao
// aceita o CEP; o webhook 'aprovado' ja tinha chegado, entao o quadro diz Aprovado.
console.log('\ncorrecao de endereco:')
poe('PL-ORDENDERECO', { criado: agora - 2 * 86400, ls: 'Pedido Aprovado' })
poe('PL-ORDENDNOVO', { criado: agora - 300, ls: 'Pedido Aprovado' })
pl.ORDENDERECO = { status: 'aguardando_endereco', criado: agora - 2 * 86400, nome: 'Raimunda Teste Silva' }
pl.ORDENDNOVO = { status: 'aguardando_endereco', criado: agora - 300, nome: 'Benedito Teste' }
avisos.length = 0
r = await _plVigiaNaoLiberados(env)
const doCodigo = (x, c) => (x.itens || []).find((i) => i.code === c)
conta('pedido na Correcao entra na lista com o motivo', doCodigo(r, 'ORDENDERECO')?.motivo === 'endereco', JSON.stringify(r.itens))
conta('entra na hora, sem esperar a hora da aprovacao automatica', doCodigo(r, 'ORDENDNOVO')?.motivo === 'endereco')
conta('o de Cadastrado continua sem motivo', !!doCodigo(r, 'ORDNOVINHO') && !('motivo' in doCodigo(r, 'ORDNOVINHO')))
const avEnd = avisos.filter((a) => a.tag === 'pl-endereco')
conta('aviso proprio da Correcao, um por diretor, dizendo quantos', avEnd.length === 2 && avEnd[0].title === 'PayLog pede o endereço certo de 2 pedidos', JSON.stringify(avisos))
conta('e nao repete o aviso do Cadastrado que ja foi dado', avisos.every((a) => a.tag === 'pl-endereco'))
avisos.length = 0
r = await _plVigiaNaoLiberados(env)
conta('segunda vigia nao avisa de novo', avisos.length === 0, JSON.stringify(avisos))
pl.ORDNOVINHO.status = 'aguardando_endereco'
r = await _plVigiaNaoLiberados(env)
conta('o de Cadastrado que cai na Correcao avisa de novo, pelo endereco, com o nome', avisos.length === 2 && avisos[0].title === 'PayLog pede o endereço certo' && /^Joao Y: a PayLog não aceitou o endereço/.test(avisos[0].body), JSON.stringify(avisos[0]))
g = await pede(DIR)
conta('o GET mantem o da Correcao com Aprovado no quadro', doCodigo(g, 'ORDENDERECO')?.motivo === 'endereco', codigos(g))
conta('e entrega so codigo, data e motivo', Object.keys(doCodigo(g, 'ORDENDERECO') || {}).sort().join() === 'code,criado,motivo')
db.prepare("UPDATE five_orders SET shipping_code = 'AP1BR', last_status = 'Pedido em Preparação' WHERE order_id = 'PL-ORDENDERECO'").run()
g = await pede(DIR)
conta('corrigiu e a etiqueta saiu: sai na hora', !doCodigo(g, 'ORDENDERECO') && !!doCodigo(g, 'ORDENDNOVO'), codigos(g))
db.prepare("UPDATE five_orders SET charge_status = 'CANCELED' WHERE order_id = 'PL-ORDENDNOVO'").run()
g = await pede(DIR)
conta('cancelado sai na hora tambem', !doCodigo(g, 'ORDENDNOVO'), codigos(g))

// O COBRADOR E O GERENTE (15/12/2026, pedido do Bruno: "preciso que eles fiquem bem antenados").
console.log('\ncobrador do pedido e gerente:')
apoio = { diretoresDaCasa: ['dir_bruno', 'dir_heynan'], gerentesDaCasa: ['ger_gui'], cobradoresDaCasa: ['cob_vini', 'cob_bryan'] }
const leadsDash = [
  { id: 'L1', five_id: 'PL-ORDCOBVINI', cob: 'cob_vini', nome: 'Cliente Um' },
  { id: 'L2', five_id: 'PL-ORDSEMDONO', nome: 'Cliente Dois' },
  { id: 'L3', five_id: 'PL-ORDDIRECAO', cob: 'dir_heynan' },
  { id: 'L4', five_id: 'PL-ORDAFL', cob: 'cob_bryan', afl: 'afl_1' },
  { id: 'L5', five_id: 'PL-ORDSAIU', cob: 'cob_haynan' },
  { id: 'L6', five_id: 'PL-ORDDOGER', cob: 'ger_gui' },
]
db.prepare('INSERT INTO dashboard_state (id, data, version) VALUES (1, ?, 1)').run(JSON.stringify({ _arq: 3, leads: leadsDash }))
for (const c of ['ORDCOBVINI', 'ORDSEMDONO', 'ORDDIRECAO', 'ORDAFL', 'ORDSAIU', 'ORDDOGER', 'ORDSEMLEAD']) {
  poe('PL-' + c, { criado: agora - 3600, ls: 'Pedido Aprovado' })
  pl[c] = { status: 'aguardando_endereco', criado: agora - 3600, nome: 'Nome ' + c }
}
avisos.length = 0
r = await _plVigiaNaoLiberados(env)
const para = (id) => avisos.filter((a) => a.id === id)
conta('direcao e gerente recebem o aviso do endereco, um cada, dos 7', ['dir_bruno', 'dir_heynan', 'ger_gui'].every((id) => para(id).length === 1 && para(id)[0].title === 'PayLog pede o endereço certo de 7 pedidos' && para(id)[0].url === '/pressels/aceitacoes'), JSON.stringify(avisos))
const vini = para('cob_vini'), bryan = para('cob_bryan')
conta('o cobrador recebe UM aviso juntando os dele: o pedido dele, o sem dono e o de quem saiu (3)', vini.length === 1 && vini[0].title === 'PayLog pede o endereço certo de 3 pedidos', JSON.stringify(vini))
conta('o outro cobrador recebe so o sem dono e o de quem saiu (2): o do colega nao', bryan.length === 1 && bryan[0].title === 'PayLog pede o endereço certo de 2 pedidos', JSON.stringify(bryan))
conta('pedido da direcao, do gerente, do afiliado e sem pedido na dash nao chamam cobrador', avisos.filter((a) => a.id.startsWith('cob_')).length === 2)
conta('o texto do cobrador manda falar com o cliente e anotar no pedido (ele nao tem a AfterPayLog)', /Fale com o cliente, pegue o CEP da rua e anote no pedido\.$/.test(vini[0].body) && !/AfterPayLog/.test(vini[0].body), vini[0].body)
conta('com varios pedidos, abre o Kanban', vini[0].url === '/apps/projects/kanban' && vini[0].aviso === true)

console.log('\num so pro cobrador:')
leadsDash.push({ id: 'L7', five_id: 'PL-ORDBRYAN', cob: 'cob_bryan' })
db.prepare('UPDATE dashboard_state SET data = ? WHERE id = 1').run(JSON.stringify({ _arq: 3, leads: leadsDash }))
poe('PL-ORDBRYAN', { criado: agora - 3600, ls: 'Pedido Aprovado' })
pl.ORDBRYAN = { status: 'aguardando_endereco', criado: agora - 3600, nome: 'Juliana Teste Souza' }
avisos.length = 0
r = await _plVigiaNaoLiberados(env)
const b1 = para('cob_bryan')
conta('so o dono recebe, com o nome do cliente', b1.length === 1 && /^Juliana Teste: a PayLog não aceitou o endereço/.test(b1[0].body) && para('cob_vini').length === 0, JSON.stringify(avisos))
conta('e o aviso abre a ficha do pedido no Kanban', b1[0].url === '/apps/projects/kanban?pedido=L7', b1[0].url)
conta('a direcao e o gerente recebem o mesmo pedido', ['dir_bruno', 'dir_heynan', 'ger_gui'].every((id) => para(id).length === 1 && para(id)[0].title === 'PayLog pede o endereço certo'))

console.log('\npedido que ja foi pro arquivo:')
db.prepare('INSERT INTO leads_arquivo (id, json, col, ts) VALUES (?, ?, ?, ?)').run('L9', JSON.stringify({ id: 'L9', five_id: 'PL-ORDARQ', cob: 'cob_vini', col: 'A Enviar' }), 'A Enviar', agora)
poe('PL-ORDARQ', { criado: agora - 5 * 86400, ls: 'Pedido Aprovado' })
pl.ORDARQ = { status: 'aguardando_endereco', criado: agora - 5 * 86400, nome: 'Arquivada Teste' }
avisos.length = 0
r = await _plVigiaNaoLiberados(env)
conta('parado ha dias e ja no arquivo: o dono da cobranca recebe mesmo assim', para('cob_vini').length === 1 && para('cob_vini')[0].url === '/apps/projects/kanban?pedido=L9' && para('cob_bryan').length === 0, JSON.stringify(avisos))

console.log('\nnao liberado (Cadastrado) nao vai pro cobrador:')
leadsDash.push({ id: 'L8', five_id: 'PL-ORDCADVINI', cob: 'cob_vini' })
db.prepare('UPDATE dashboard_state SET data = ? WHERE id = 1').run(JSON.stringify({ _arq: 3, leads: leadsDash }))
poe('PL-ORDCADVINI', { criado: agora - 4 * 86400 })
pl.ORDCADVINI = { status: 'cadastrado', criado: agora - 4 * 86400, nome: 'Pedro Teste' }
avisos.length = 0
r = await _plVigiaNaoLiberados(env)
conta('direcao e gerente recebem o "nao liberou"', ['dir_bruno', 'dir_heynan', 'ger_gui'].every((id) => para(id).length === 1 && para(id)[0].title === 'PayLog não liberou um pedido'), JSON.stringify(avisos))
conta('o cobrador nao (aprovar e um clique na PayLog, que ele nao tem)', para('cob_vini').length === 0 && para('cob_bryan').length === 0)

console.log('\n' + ok + ' ok, ' + ruim + ' ruim')
process.exit(ruim ? 1 : 0)
