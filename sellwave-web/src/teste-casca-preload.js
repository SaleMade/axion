// Preload FALSO da CASCA (a barra lateral), pro teste do index.html. Responde no lugar do processo
// principal e guarda o que foi chamado pra o teste conferir.
const { contextBridge, ipcRenderer } = require('electron')   // eslint-disable-line no-unused-vars

const chamadas = []
let barraEncolhida = false
let painelLigado = true
// AS TRAVAS E O TETO RESPONDEM DE VERDADE desde 17/10: a tela dos Ajustes passou a pintar o estado
// (trava desligada fica ambar), e stub que devolve sempre a mesma coisa nunca deixaria o teste ver
// a troca de cor. O mesmo vale pro teto, que agora tem botoes de mais e menos.
let maxAbertos = 6
// QUEM ESTA LOGADO E DA DIRECAO? (31/10/2026) O teto de numeros abertos virou ajuste da OPERACAO: a
// direcao muda, o vendedor so ve. O teste troca pra vendedor com __poeDirecao(false) e volta.
let direcao = true
// A REGRA DOS 50 DO VENDEDOR (15/12/2026): os campos que o servidor manda no numero (lim_sem, lim_max,
// lim_regra). null = servidor antigo, sem os campos. O teste poe com __poeLimRegra e tira no fim.
let limRegra = null
// AS FOTOS DA EQUIPE (23/10/2026): comecam VAZIAS, como no app de verdade (o main baixa depois da
// lista chegar e avisa por 'sw:fotos'). O teste chama __fotosChegaram e confere que a barra redesenha.
const URL_FOTO_GUI = 'https://axion-api.axion-dash.workers.dev/api/users/foto/a1/h1'
let fotos = {}
const ouvintes = {}
// O ALUGUEL DE OUTRA PESSOA (24/10/2026): o teste do "Fechar no computador de" poe e tira
const usoExtra = {}
// O NUMERO PAUSADO PELA RESTRICAO (08/12/2026): o teste liga e desliga com __poePausado.
let pausadoNoStub = false
// O NUMERO FORA DA FILA (09/12/2026): Restrito com a posicao que um worker antigo ainda mandava (1).
// O teste liga e desliga com __poeFora.
let foraNoStub = false
// O CRM DO ATENDIMENTO (23/10/2026): o quadro que o /api/wa/crm devolveria. Um card por etapa e dois
// em Lead Novo; Em Atendimento passa do limite (1.234 no total, 1 na tela) pra conferir o rodape.
const agoraS = Math.floor(Date.now() / 1000)
const CRM = {
  ok: true, sig: 's1', lim: 200,
  totais: { novo: 2, atendimento: 1234, qualificado: 1, fechou: 1 },
  cards: [
    { phone: '5516982508480', instance: 'ax_atendente_vra3lh_92503977', name: 'Zélia Souza', last_text: '[ptt]', last_ts: agoraS - 300, unread: 2, crm_stage: 'novo' },
    { phone: '554598094898', instance: 'ax_atendente_vra3lh_77001122', name: '', last_text: 'Quero saber o preço', last_ts: agoraS - 600, unread: 0, crm_stage: 'novo' },
    { phone: '558481093434', instance: 'ax_atendente_vra3lh_66632248', name: 'Joana Lima', last_text: 'Oi', last_ts: agoraS - 900, unread: 0, crm_stage: 'atendimento' },
    { phone: '553398306226', instance: 'ax_atendente_vra3lh_95983293', name: 'Cleuza Helena', last_text: 'ok', last_ts: agoraS - 1200, unread: 0, crm_stage: 'qualificado' },
    { phone: '5511950238615', instance: 'ax_atendente_vra3lh_95983293', name: 'Maria do Carmo', last_text: 'Segue o contato', last_ts: agoraS - 1500, unread: 0, crm_stage: 'fechou' },
  ],
}
let MARCACAO = { prontos: 1, em: Date.now(), faltavam: 0, numeros: 1 }

// A VERSAO DE COBRADOR (31/10/2026). `__poeCobranca(true)` vira o app do Haynan: os numeros dele
// (de cobranca, sem roleta), o cargo e o quadro de pedidos com a agenda. O que o /api/swweb/cobranca
// devolveria: um atrasado, um de hoje, um de amanha, um sem retorno, um chegando, um pago hoje, e um
// de OUTRO cobrador (o "so os meus" tem que esconder ele).
let cobranca = false
const H = 3600000
const brAg = (msDaqui) => { const d = new Date(Date.now() + msDaqui); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) }
const meiaNoite = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() }
const ped = (o) => ({ vl: 297, valor: 297, saldo: 297, pago: false, pagoTs: 0, spg: 'Pendente', mod: 'entrega', agend: '', selo: null, entrega: null, entrou: Date.now() - H, criado: Date.now() - 5 * 24 * H, at: 'a1', atNome: 'Guilherme', cob: 'hc', cobNome: 'Haynan', track: '', transp: '', tags: [], ncom: 0, vc: true, cidade: 'Campinas', uf: 'SP', prod: 'GlicoSix 3 Meses', ...o })
const COB_PEDIDOS = [
  ped({ id: '9001', nome: 'Ana Atrasada', wa: '11911110001', col: 'Entregues', colBruta: 'Cobrança', agend: brAg(-26 * H), selo: { label: 'Entregue', cor: '#10b981', quando: '' } }),
  ped({ id: '9002', nome: 'Bia Hoje', wa: '11911110002', col: 'Entregues', colBruta: 'Cobrança', agend: brAg(Math.min(meiaNoite() + 24 * H - 60000, Date.now() + 2 * 60000) - Date.now()) }),
  ped({ id: '9003', nome: 'Caio Amanha', wa: '11911110003', col: 'Retirar nos Correios', colBruta: 'Retirada', agend: brAg(meiaNoite() + 34 * H - Date.now()) }),
  ped({ id: '9004', nome: 'Davi Sem Data', wa: '11911110004', col: 'Entregues', colBruta: 'Cobrança', saldo: 497, valor: 497, vl: 497 }),
  ped({ id: '9005', nome: 'Eva Chegando', wa: '11911110005', col: 'Saiu para Entrega', colBruta: 'Rota de Entrega', selo: { label: 'Rota de entrega', cor: '#10b981', quando: '' } }),
  ped({ id: '9006', nome: 'Fabio Pago', wa: '11911110006', col: 'Pagos', colBruta: 'Pagos', pago: true, spg: 'Pago', pagoTs: Date.now() - 60000, saldo: 0 }),
  ped({ id: '9007', nome: 'Gil De Outro', wa: '11911110007', col: 'Entregues', colBruta: 'Cobrança', cob: 'outro', cobNome: 'Outra Pessoa' }),
  ped({ id: '9008', nome: 'Hugo Frustrado', wa: '11911110008', col: 'Frustrados', colBruta: 'Frustrado' }),
  // ENTROU EM CONTATO (03/11/2026): tinha retorno amanha e e de OUTRO cobrador, mas escreveu pros
  // numeros deste. Vai pra primeira coluna, mesmo com o "so os meus" ligado.
  ped({ id: '9009', nome: 'Ivo Escreveu', wa: '11911110009', col: 'Entregues', colBruta: 'Cobrança', agend: brAg(meiaNoite() + 34 * H - Date.now()), cob: 'outro', cobNome: 'Outra Pessoa', contato: Date.now() - 5 * 60000 }),
]
const COB = { ok: true, sig: 'c1', eu: 'hc', cargo: 'cobrador', pedidos: COB_PEDIDOS, prontos: ['Cliente não atendeu, vou tentar de novo mais tarde', 'Aguardando resposta do cliente'] }
// PEDIDOS A MAIS, so pra um teste (o calendario cheio, 05/11/2026): `__poeCobPedidos([...])` poe e
// muda a assinatura, pra proxima leitura trazer; `__poeCobPedidos([])` tira.
let COB_EXTRA = []
const cobAtual = () => ({ ...COB, sig: COB_EXTRA.length ? 'c1+' + COB_EXTRA.length : 'c1', pedidos: [...COB_PEDIDOS, ...COB_EXTRA] })
const NUMS_COB = [
  { numero: '5511988887777', at: 'hc', dono: 'Haynan', roleta: false, ligado: true, cobranca: true, apto: true, dist: '', leads_hoje: 0, lim_dia: 0, cor: '', em_uso: true, st: 'ativo', status: 'Em uso', conn: { st: 'pronto', ts: 0 } },
  { numero: '5511977776666', at: 'hc', dono: 'Haynan', roleta: false, ligado: true, cobranca: true, apto: true, dist: '', leads_hoje: 0, lim_dia: 0, cor: '', em_uso: true, st: 'ativo', status: 'Em uso', conn: null },
]

const ESTADO = () => (cobranca ? {
  temToken: true, nome: 'Haynan', versao: '1.5.0', como: '', cargo: 'cobrador', cobranca: true, cobradores: [],
  direcao: false, travaProxy: true, exigirBrasil: true, maxAbertos,
  abertos: [], barraEncolhida, painelLigado, naoLidas: {}, fotos,
  crm: { x: 268, width: 900, faixa: 34, aberto: false }, marcacao: MARCACAO, equipe: [],
  numeros: NUMS_COB, vendedores: [],
} : {
  temToken: true, nome: 'Bruno Correa', versao: '1.5.0', como: '', cargo: 'socio', cobranca: false,
  cobradores: [{ id: 'hc', nome: 'Haynan' }],
  // Os dois campos vem SEMPRE TRUE, como o main.js real manda desde que viraram constante.
  direcao, travaProxy: true, exigirBrasil: true, maxAbertos,
  abertos: ['1574060653'], barraEncolhida, painelLigado,
  // o numero aberto (e fora da tela) tem 3 conversas esperando: a lista mostra o contador (20/10/2026)
  naoLidas: { '1574060653': 3 },
  fotos,
  crm: { x: 268, width: 640, faixa: 34, aberto: false },
  marcacao: MARCACAO,
  // o placar de hoje: Guilherme tem foto, o Heynan nao (sai a sigla), e quem esta logado e o Heynan
  equipe: [
    { id: 'a1', nome: 'Guilherme Souza', foto: URL_FOTO_GUI, sigla: 'GS', cor: '#24c278', leads: 112, eu: false },
    { id: 'a2', nome: 'Heynan Dantas', foto: '', sigla: 'HD', cor: '#7c3aed', leads: 0, eu: true },
  ],
  numeros: [
    // OS DE "DISPONIVEIS" (24/10/2026): sem dono ainda, a prateleira de onde ele tira numero. Vem
    // PRIMEIRO de proposito - o grupo nasce no topo pela ordem de insercao e o codigo tem que mandar
    // ele pro fim. Um ja esta conectado e o outro nao, pro cabecalho ter o que contar.
    // AS SOBRAS DE QUANDO ELE TEVE DONO (dist, fila, lim_dia, leads_hoje) ficam aqui DE PROPOSITO:
    // sao elas que faziam a linha mostrar a posicao "1" e "13/70 sem app aberto" num numero que nao
    // esta em fila nenhuma. A tela tem que IGNORAR tudo isso quando o numero nao tem dono.
    // FORA DA FILA (09/12/2026): vem PRIMEIRO e com `fila.pos` 1 de proposito, que e o que o worker
    // antigo mandava pro Restrito. A tela tem que descer ele pro fim do bloco e trocar o 1 pela bolinha.
    ...(foraNoStub ? [{ numero: '5515977009900', at: 'a1', dono: 'Guilherme', idx: 72, roleta: false, ligado: false, apto: false, dist: 'limite', fila: { pos: 1, st: 'off' }, leads_hoje: 0, lim_dia: 35, cor: '#ecf755', em_uso: true, st: 'ativo', status: 'Restrito' }] : []),
    { numero: '5515974008709', at: '', dono: '', idx: 12, roleta: false, apto: false, dist: 'limite', fila: { pos: 1, st: 'vez' }, leads_hoje: 13, lim_dia: 70, cor: '', st: 'ativo', status: 'Disponível', conn: { st: 'pronto', ts: 0 } },
    { numero: '5515992503977', at: '', dono: '', idx: 32, roleta: false, apto: false, dist: '', leads_hoje: 0, lim_dia: 0, cor: '', st: 'ativo', status: 'Disponível', conn: null },
    { numero: '5511966632248', at: 'a1', dono: 'Guilherme', foto: URL_FOTO_GUI, sigla: 'GS', corDono: '#24c278', roleta: true, dist: 'limite', fila: { pos: 1, st: 'bateu' }, leads_hoje: 70, lim_dia: 70, cor: '', em_uso: true, st: 'ativo' },
    { numero: '5519995983293', at: 'a1', dono: 'Guilherme', roleta: true, dist: 'limite', fila: { pos: 2, st: 'vez' }, leads_hoje: 32, lim_dia: 70, cor: '', em_uso: true, st: 'ativo', ...(limRegra || {}) },
    // LIGADO E SEM APP ABERTO (19/10/2026): o interruptor esta ligado (`ligado`), mas ninguem tem o numero aberto,
    // entao `roleta` (recebe agora) e falso. A chave tem que aparecer LIGADA.
    { numero: '5515974060653', at: 'a2', dono: 'Heynan Dantas', foto: '', sigla: 'HD', corDono: '#7c3aed', roleta: false, ligado: true, vivo: false, dist: 'roleta', leads_hoje: 0, lim_dia: 70, cor: '', em_uso: true, st: 'ativo' },
    // em aquecimento: area propria e interruptor liberado
    // lim_dia ZERO de proposito: o teto de quem aquece vem da RAMPA (`aquec.teto`), nao do campo do
    // chip. Era assim que o 8551 aparecia na tela do Bruno, e por isso ele ficava sem contador.
    { numero: '5515974068551', at: 'a1', dono: 'Guilherme', roleta: true, dist: 'limite', fila: { pos: 1, st: 'vez' }, leads_hoje: 3, lim_dia: 0, cor: '', st: 'aquecimento', aquec: { dia: 3, teto: 5, agora: 2, regra: '5 até o dia 10, 10 até o 20, 15 até o 30 e 50 do dia 31 em diante' } },
    // estado que NAO recebe: sem interruptor
    { numero: '5515977001122', at: 'a1', dono: 'Guilherme', roleta: false, dist: 'roleta', leads_hoje: 0, lim_dia: 0, cor: '', st: 'ativo', em_uso: false, apto: false, status: 'Em análise', ...(usoExtra['5515977001122'] ? { uso: usoExtra['5515977001122'] } : {}) },
    // O SERVIDOR REPROVOU, mas o campo cru `em_uso` ficou true parado (ex: tag virou Restrito e
    // ninguem limpou o campo). Quem manda e o `apto`: o interruptor NAO pode aparecer.
    { numero: '5515977003344', at: 'a1', dono: 'Guilherme', roleta: false, dist: 'roleta', leads_hoje: 0, lim_dia: 0, cor: '', st: 'ativo', em_uso: true, apto: false, status: 'Restrito' },
    // AQUECENDO E JA PEGOU A COTA DESTA HORA (fila.st 'bateu'). O teto do DIA e 20 e ele tem 7, ou
    // seja nao bateu limite nenhum: a rampa libera a cota aos poucos e ele volta na hora seguinte.
    // E o caso que fazia o app escrever "recebendo" o dia inteiro, antes de o worker passar a
    // carimbar a fila de quem aquece.
    { numero: '5515977005566', at: 'a1', dono: 'Guilherme', roleta: true, dist: 'limite', fila: { pos: 1, st: 'bateu' }, leads_hoje: 7, lim_dia: 0, cor: '', st: 'aquecimento', aquec: { dia: 8, teto: 20, agora: 7 } },
    // AQUECIMENTO PAUSADO PELA RESTRICAO (08/12/2026): caiu no dia 8 e esta Restrito. So entra quando o
    // teste liga (__poePausado), pra nao mexer na contagem das secoes que vieram antes. O `lim_dia` 5 e
    // sobra de proposito: a linha nao pode mostrar contador nenhum (ele nao recebe).
    ...(pausadoNoStub ? [{ numero: '5515977007788', at: 'a1', dono: 'Guilherme', roleta: false, dist: 'roleta', leads_hoje: 0, lim_dia: 5, cor: '#ecf755', st: 'ativo', em_uso: false, apto: false, aquecendo: false, aquec: null, aquec_pausa: 8, status: 'Restrito' }] : []),
  ],
  vendedores: [],
})

contextBridge.exposeInMainWorld('sw', {
  estado: () => { chamadas.push({ nome: 'estado' }); return Promise.resolve(ESTADO()) },
  barra: (encolhida) => { chamadas.push({ nome: 'barra', args: [encolhida] }); barraEncolhida = !!encolhida; return Promise.resolve({ ok: true, encolhida: barraEncolhida }) },
  painel: (ligado) => { chamadas.push({ nome: 'painel', args: [ligado] }); painelLigado = ligado !== false; return Promise.resolve({ ok: true, ligado: painelLigado }) },
  abrir: (n) => { chamadas.push({ nome: 'abrir', args: [n] }); return Promise.resolve({ ok: true }) },
  destacar: (numero, nk) => { chamadas.push({ nome: 'destacar', args: [numero, nk] }); return Promise.resolve({ ok: true }) },
  devolver: (nk) => { chamadas.push({ nome: 'devolver', args: [nk] }); return Promise.resolve({ ok: true }) },
  fechar: (n) => { chamadas.push({ nome: 'fechar', args: [n] }); return Promise.resolve({ ok: true }) },
  // O 5566 RECUSA de proposito: e o caso em que a chave tem que voltar e dizer por que.
  roleta: (n, l) => { chamadas.push({ nome: 'roleta', args: [n, l] }); return new Promise((r) => setTimeout(() => r(n === '1577005566' ? { ok: false, erro: 'recusado no teste' } : { ok: true }), 300)) },
  // O TETO DE LEADS (28/10/2026). Devolve o valor JA CORTADO em 100, como o servidor faz: a tela
  // tem que desenhar o que VOLTOU, nao o que ela pediu. O 2248 recusa de proposito.
  limite: (nk, lim) => {
    chamadas.push({ nome: 'limite', args: [nk, lim] })
    const v = Math.max(0, Math.min(100, Math.floor(Number(lim) || 0)))
    return new Promise((r) => setTimeout(() => r(nk === '1166632248'
      ? { ok: false, erro: 'Esse número não é seu' }
      : { ok: true, lim: v }), 120))
  },
  entrar: () => Promise.resolve({ ok: true }),
  sair: () => { chamadas.push({ nome: 'sair' }); return Promise.resolve({ ok: true }) },
  verComo: () => Promise.resolve({ ok: true }),
  proxy: () => Promise.resolve({ ok: true }),
  // O `trava` SAIU DO DUBLE junto com a ponte de verdade (17/10/2026): duble que oferece o que o
  // preload real nao tem faz o teste "nao existe jeito de desligar" passar por sorte do lado errado.
  abrirLog: () => Promise.resolve({ ok: true }),
  abrirInstalador: () => Promise.resolve({ ok: true }),
  // Os que a casca chama e o teste nao exercita direto. Faltar UM aqui quebra a tela inteira com
  // "x is not a function", que foi o que este teste pegou na primeira rodada.
  numeros: () => { chamadas.push({ nome: 'numeros' }); return Promise.resolve({ ok: true, numeros: ESTADO().numeros }) },
  esconder: () => { chamadas.push({ nome: 'esconder' }); return Promise.resolve({ ok: true }) },
  mostrar: () => { chamadas.push({ nome: 'mostrar' }); return Promise.resolve({ ok: true }) },
  // O main de verdade manda pro servidor e so grava o que ele confirmou; vendedor e recusado ali.
  // O 13 RECUSA de proposito: e o caso em que a dash nao gravou e a tela tem que voltar pro valor
  // que vale, dizendo por que.
  teto: (v) => {
    chamadas.push({ nome: 'teto', args: [v] })
    if (!direcao) return Promise.resolve({ ok: false, erro: 'Quem define é a direção.', maxAbertos })
    if (Number(v) === 13) return Promise.resolve({ ok: false, erro: 'A dash respondeu 503', maxAbertos })
    maxAbertos = Math.max(1, Math.min(20, Number(v) || 6))
    return Promise.resolve({ ok: true, maxAbertos })
  },
  ao: (canal, fn) => { (ouvintes[canal] = ouvintes[canal] || []).push(fn) },
  usoForcar: (nk) => { chamadas.push({ nome: 'usoForcar', args: [nk] }); delete usoExtra['5515977001122']; return Promise.resolve({ ok: true, soltou: true, forcado: true, estava: 'Guilherme' }) },
  crmAbrir: (aberto) => { chamadas.push({ nome: 'crmAbrir', args: [aberto] }); return Promise.resolve({ ok: true, aberto }) },
  crmDados: (periodo, sig) => { chamadas.push({ nome: 'crmDados', args: [periodo, sig] }); return Promise.resolve(sig === CRM.sig ? { ok: true, igual: true, sig, marcacao: MARCACAO } : { ...JSON.parse(JSON.stringify(CRM)), marcacao: MARCACAO }) },
  // O 4898 RECUSA de proposito: e o caso em que o card tem que voltar pra onde estava.
  crmEtapa: (fone, etapa) => { chamadas.push({ nome: 'crmEtapa', args: [fone, etapa] }); return new Promise((r) => setTimeout(() => r(fone === '554598094898' ? { ok: false, erro: 'Sem acesso a essa conversa' } : { ok: true }), 120)) },
  // O numero do 4898 (77001122) esta FECHADO nesta maquina: o main manda a casca abrir ele.
  // O 66632248 (da Joana) "foi banido": o main responde semNumero e a casca oferece os outros numeros.
  // A Cleuza (95983293, numero "Restrito" e fechado aqui): o main pergunta antes de abrir o de origem.
  crmConversa: (fone, instancia, nk, origem) => { chamadas.push({ nome: 'crmConversa', args: nk ? [fone, instancia, nk] : origem ? [fone, instancia, '', true] : [fone, instancia] }); return Promise.resolve(nk ? { ok: true, nk, abriu: true } : (/95983293$/.test(instancia) && !origem) ? { ok: false, semNumero: true, origem: '5519995983293', erro: 'O número em que esse lead chegou está restrito. Escolha por qual número chamar.' } : /66632248$/.test(instancia) ? { ok: false, semNumero: true, erro: 'O número em que esse lead chegou foi banido. Escolha por qual número chamar.' } : /77001122$/.test(instancia) ? { ok: true, fechado: true, numero: '5515977001122' } : { ok: true, nk: '1992503977', abriu: true }) },
  copiar: (texto) => { chamadas.push({ nome: 'copiar', args: [texto] }); return Promise.resolve({ ok: true }) },
  // A COBRANCA (31/10/2026). O 9002 RECUSA de proposito: e o caso em que o card tem que voltar.
  cobDados: (sig) => { chamadas.push({ nome: 'cobDados', args: [sig] }); const c = cobAtual(); return Promise.resolve(sig === c.sig ? { ok: true, igual: true, sig } : JSON.parse(JSON.stringify(c))) },
  cobPedido: (id) => {
    chamadas.push({ nome: 'cobPedido', args: [id] })
    const p = COB_PEDIDOS.find((x) => x.id === String(id))
    if (!p) return Promise.resolve({ ok: true, pedidos: [] })
    // O 9004 (Davi, 497) JA PAGOU UMA PARTE (05/11/2026, pagamento parcial): a ficha dele vem com a
    // parcela e o saldo, como o /api/swweb/cobranca/pedido manda depois de um pagamento_add.
    const parcial = String(id) === '9004' ? { saldo: 347, spg: 'Parcial', pagamentos: [{ valor: 150, data: '03/11/2026', quem: 'Haynan', obs: 'parcial pelo SellWave Web' }] } : {}
    return Promise.resolve({ ok: true, pedidos: [{ ...JSON.parse(JSON.stringify(p)), ...parcial, data: '27/10', links: { checkout: 'https://checkout.exemplo/k3?x=1', pix: 'https://pix.exemplo/p?ped=' + p.id, boleto: '', cartao: '', rastreio: 'https://glico-six.rastreio.vip/rastreio?codigo=AB1' }, hist: [{ de: 'Enviado', para: 'Entregue', quando: '30/10 10:00', quem: 'Sistema', nota: '' }], comentarios: [{ quem: 'Guilherme', tx: 'cliente pediu pra ligar depois', quando: '30/10 11:00', tipo: '', url: '' }] }] })
  },
  // O 9002 recusa como o worker recusa (409, `mudou`, a frase ja com ponto). Parcela (pagamento_add)
  // responde `parcelas`, a prova de que entrou (05/11/2026).
  cobSalva: (id, patch) => { chamadas.push({ nome: 'cobSalva', args: [id, patch] }); return new Promise((r) => setTimeout(() => r(String(id) === '9002' ? { ok: false, erro: 'O pedido mudou desde que você abriu. Recarregue e tente de novo.', mudou: true } : { ok: true, negados: [], ...(patch && patch.pagamento_add ? { parcelas: 2 } : {}) }), 80)) },
  cobCurto: (url, id) => { chamadas.push({ nome: 'cobCurto', args: [url, id] }); return Promise.resolve({ ok: true, url: 'https://sw.li/abc' }) },
  abrirLink: (url) => { chamadas.push({ nome: 'abrirLink', args: [url] }); return Promise.resolve({ ok: true }) },
  // Sem numero escolhido e nenhum conectado: o main pede pra escolher (semNumero). Com numero: abre.
  cobConversa: (fone, nk) => { chamadas.push({ nome: 'cobConversa', args: [fone, nk] }); return Promise.resolve(nk ? { ok: true, nk, abriu: true } : { ok: false, semNumero: true, erro: 'Nenhum número conectado agora. Escolha por qual chamar.' }) },
  cobLembrete: (d) => { chamadas.push({ nome: 'cobLembrete', args: [d] }); return Promise.resolve({ ok: true }) },
  crmPedido: (fone) => { chamadas.push({ nome: 'crmPedido', args: [fone] }); return Promise.resolve({ ok: true, venda: { raw: ['Pedido Concluído', 'Nome: Maria do Carmo', 'CPF: 123'].join(String.fromCharCode(10)), valor: 297, ts: agoraS - 1500, nome: 'Maria do Carmo' } }) },
})
// O main avisando a casca (sw:area, sw:marcacao...), como o webContents.send faria.
contextBridge.exposeInMainWorld('__poeUso', (numero, uso) => { if (uso) usoExtra[numero] = uso; else delete usoExtra[numero] })
contextBridge.exposeInMainWorld('__avisaCasca', (canal, dados) => { if (canal === 'sw:marcacao') MARCACAO = dados; for (const fn of ouvintes[canal] || []) fn(dados) })
// O main terminou de baixar as fotos: grava no estado e avisa a barra, como o main.js faz.
contextBridge.exposeInMainWorld('__fotosChegaram', () => {
  fotos = { [URL_FOTO_GUI]: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }
  for (const fn of ouvintes['sw:fotos'] || []) fn({})
})
contextBridge.exposeInMainWorld('__poeDirecao', (v) => { direcao = !!v })
contextBridge.exposeInMainWorld('__poeLimRegra', (o) => { limRegra = o ? JSON.parse(JSON.stringify(o)) : null })
contextBridge.exposeInMainWorld('__poePausado', (v) => { pausadoNoStub = !!v })
contextBridge.exposeInMainWorld('__poeFora', (v) => { foraNoStub = !!v })
contextBridge.exposeInMainWorld('__poeCobranca', (v) => { cobranca = !!v })
contextBridge.exposeInMainWorld('__poeCobPedidos', (lista) => { COB_EXTRA = Array.isArray(lista) ? lista.map((o) => ped(o)) : [] })
// Ver a nota no teste-painel-preload: array exposto direto nasce congelado.
contextBridge.exposeInMainWorld('__ver', () => JSON.parse(JSON.stringify(chamadas)))
// Pra o teste poder simular o que o processo principal devolveria depois de esconder o painel.
contextBridge.exposeInMainWorld('__painelOff', () => { painelLigado = false })
// O PROPRIO STUB, pro teste contar a partir dele em vez de repetir o numero na mao. Expectativa
// escrita a mao quebra toda vez que a lista cresce, e quem le o erro acha que quebrou alguma coisa
// de verdade - ja aconteceu duas vezes aqui.
contextBridge.exposeInMainWorld('__stub', () => JSON.parse(JSON.stringify(ESTADO())))
