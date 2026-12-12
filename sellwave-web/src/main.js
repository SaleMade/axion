// SellWave Web - processo principal.
//
// O que este arquivo faz: abre uma janela com a casca da SellWave (barra lateral) e, pra cada
// numero de WhatsApp, cria uma WebContentsView COMPLETAMENTE isolada (particao propria, proxy
// proprio) carregando web.whatsapp.com.
//
// LEIA ANEXO-TECNICO.md ANTES DE MEXER. Quase toda linha estranha aqui existe por causa de uma
// armadilha medida em 15/10/2026, e o comentario diz qual.

const { app, BaseWindow, WebContentsView, session, ipcMain, shell, dialog, safeStorage, protocol, net, clipboard, powerMonitor, nativeImage, Menu, powerSaveBlocker, systemPreferences } = require('electron')

// A VERSAO DE MAC (04/11/2026, pedido do Bruno: o cobrador novo usa MacBook). E o MESMO codigo; o
// que muda no Mac mora nos trechos com `NO_MAC` e esta explicado em cada um. O pacote sai do runner
// macOS do GitHub (.github/workflows/sellwave-web-mac.yml), porque o electron-builder so empacota
// Mac num Mac. Sem conta de desenvolvedor da Apple o app e assinado "ad-hoc": o Mac pede um
// "Abrir mesmo assim" na primeira vez e NAO se atualiza sozinho (ver ligaAtualizador).
const NO_MAC = process.platform === 'darwin'

// ─── A MIDIA DA PREVIA (16/10/2026) ──────────────────────────────────────────────────────────
//
// O painel roda com CSP fechada (`default-src 'none'`), e a previa de um item de midia so
// conseguia desenhar o rotulo: "[imagem] Formula" num balao de texto, igual pra foto, video e
// documento. O Bruno: "quando eu cliquei no video deveria aparecer o video, parece apenas uma
// mensagem".
//
// POR QUE NAO E SO AFROUXAR A CSP: a origem da API e configuravel (a dash do afiliado aponta pra
// outro worker), e CSP em <meta> nao interpola - ficaria uma origem chumbada que quebra no dia em
// que alguem trocar o apiBase. E `default-src 'none'` e trava de proposito: o painel nao fala com
// a rede, ponto.
//
// POR QUE NAO E DATA URL POR IPC: os videos do funil tem 37 MB. Em base64 viram ~49 MB atravessando
// o IPC a cada clique, e o painel congela. Medido em 16/10 no acervo real: imagem 581 KB, audio
// 469 KB, video 37 MB.
//
// Entao: um esquema proprio. `swmedia://arq/<chave>` e resolvido AQUI, no processo principal, que
// busca no mesmo endereco publico que o envio ja usa. A pagina continua sem poder falar com a rede;
// ela so pede ao app. E o Range passa junto, entao o video abre na hora e deixa arrastar a barra em
// vez de baixar os 37 MB antes do primeiro quadro.
protocol.registerSchemesAsPrivileged([{
  scheme: 'swmedia',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}])
const path = require('node:path')
const fs = require('node:fs')
// A LIGACAO PELA PROXY (20/11/2026; no app desde 10/12/2026, 1.26.33). Ver src/ligacao-proxy.js. Quem
// liga e o SERVIDOR, por numero ou por pessoa (swweb_cfg.ligProxy, ver _swwebLigPelaProxy no worker),
// e chega na resposta do GET /api/swweb/proxy de cada abertura. SW_LIGACAO_PROXY=1 forca em todos
// (so pra teste local).
const { criaTurn, codigoDaPagina } = require('./ligacao-proxy')
const LIGACAO_PELA_PROXY = process.env.SW_LIGACAO_PROXY === '1'

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 1) USER-AGENT: a primeira coisa do arquivo, e tem que ser antes de QUALQUER janela.
//
// Sem isto o WhatsApp Web devolve "O WhatsApp funciona no Google Chrome 100 ou posterior" e o QR
// nunca aparece. O Electron monta o UA padrao como "<NomeDoApp>/<versao> Chrome/<v> Electron/<v>"
// sempre que o nome do app for diferente de "Electron" (BuildApplicationUserAgent em
// shell/common/application_info.cc), entao TODO app empacotado com nome proprio nasce bloqueado.
// Medido por bisseccao: Chrome/99 bloqueia, Chrome/100 passa, e qualquer token estranho perto do
// "Chrome/" derruba. A saida e um UA de Chrome puro, montado da versao real do Chromium embarcado
// (assim ele envelhece sozinho junto com o Electron).
// Conferido: vale no documento, nos subrecursos E no handshake do wss://web.whatsapp.com/ws/chat.
// NO MAC O UA DIZ MAC (04/11/2026). A pagina tambem le a plataforma por outros caminhos
// (navigator.platform, as dicas de cliente do Chromium), e um "Windows" no UA de quem roda num Mac e
// justamente a incoerencia que denuncia navegador montado. "Intel Mac OS X 10_15_7" e o que o
// Chrome de verdade manda em QUALQUER Mac, inclusive nos de chip Apple.
const UA_LIMPO =
  'Mozilla/5.0 (' + (NO_MAC ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64') + ') AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/' + process.versions.chrome + ' Safari/537.36'
app.userAgentFallback = UA_LIMPO

// SAIR DA JANELA E VOLTAR NAO PODE DEMORAR (19/10/2026, o Guilherme no primeiro teste: "quando eu
// saio da janela e volto, ta demorando pra carregar novamente"). Janela minimizada ou coberta, o
// Chromium joga o processo da pagina pra prioridade baixa e para de desenhar; na volta o WhatsApp
// (pesado, com centenas de conversas) leva segundos pra se refazer, com a janela preta no meio. O
// `backgroundThrottling: false` da view so segura os relogios da pagina, nao a prioridade do
// processo nem o calculo de "esta coberta". Num app que fica o dia inteiro aberto pra atender, o
// certo e ele nunca ir pro fundo. O preco e um pouco mais de CPU com a janela minimizada.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

// MODO DE TESTE: autoteste e modo foto.
//
// Os dois rodam o app DE VERDADE, e isso criou dois choques com o uso real no mesmo computador:
// a trava de instancia unica fazia o teste morrer calado quando o app do vendedor ja estava aberto
// (foi o que aconteceu comigo em 16/10), e a pasta de dados compartilhada punha o teste dentro da
// sessao pareada dele - mexendo no cache, na fila de captura e na configuracao de quem esta
// trabalhando. Teste nao pode encostar em producao, nem ser impedido por ela.
const EH_TESTE = process.env.SW_SMOKE === '1' || process.env.SW_FOTO === '1' || process.env.SW_JANELA === '1'
// OUTRO COMPUTADOR NA MESMA MAQUINA (19/10/2026, teste da sessao na nuvem): SW_DADOS=<pasta> roda uma
// segunda copia do app DE VERDADE, com outra pasta de dados - outra maquina pra trava de uso, outro
// disco de sessao. E o jeito de provar "pareei aqui, abre la" sem um segundo PC. Nao e modo de teste:
// faz tudo que o app faz, so nao briga com a copia instalada pela trava de instancia unica.
const DADOS_A_PARTE = /^sellwave-web-[a-z0-9-]{1,30}$/.test(String(process.env.SW_DADOS || '')) ? String(process.env.SW_DADOS) : ''

// UMA INSTANCIA SO (16/10/2026).
//
// Duas copias do app rodando compartilham a MESMA pasta de dados: a fila de captura, a
// configuracao e - o que morde primeiro - a trava de uso. Uma fecha o numero e manda soltar
// enquanto a outra renova o aluguel, e o numero fica "aberto por voce mesmo" por dois minutos. Foi
// o que o Bruno viu. Abrir duas vezes agora so traz a janela que ja existe pra frente.
if (!EH_TESTE && !DADOS_A_PARTE) {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
  } else {
    app.on('second-instance', () => {
      try { if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus() } } catch (_) { /* ok */ }
    })
  }
}

// PASTA DOS DADOS FIXA, e de proposito.
//
// `app.getPath('userData')` deriva do NOME do app. Trocar o nome no package.json - ou o empacotador
// resolver `productName` em vez de `name` - muda a pasta, e com ela somem TODAS as sessoes
// pareadas: o vendedor atualiza o app e cada numero volta pra tela do QR. Escrevendo o caminho aqui,
// renomear o produto deixa de ser perigoso e o app em dev usa exatamente a mesma pasta do instalado.
// Tem que vir antes de qualquer `session.fromPartition`, senao o disco ja foi escolhido.
// Em teste a pasta e OUTRA, de proposito: ela e apagavel e nao tem nada de ninguem dentro.
try { app.setPath('userData', path.join(app.getPath('appData'), EH_TESTE ? 'sellwave-web-teste' : (DADOS_A_PARTE || 'sellwave-web'))) } catch (_) { /* ok */ }

const WA_URL = 'https://web.whatsapp.com'
const WA_ORIGEM = 'https://web.whatsapp.com'
// GEOMETRIA DAS TRES COLUNAS (16/10/2026, pedido do Bruno: "cliquei sem querer numa setinha que
// esconde o painel e nao consegui abrir de volta; tive que ir nos Ajustes").
//
// O BURACO ERA ESTE: escondido, o painel devolvia a largura INTEIRA pro WhatsApp e nao sobrava um
// pixel pra desenhar o caminho de volta. A casca fica ATRAS da view do WhatsApp, entao botao
// flutuante dela tambem nao aparece. O unico jeito de voltar era os Ajustes, que e exatamente onde
// ele se perdeu. Esconder algo sem deixar como trazer de volta nao e esconder, e perder.
//
// Agora o painel escondido deixa uma FRESTA de 22px, que e onde mora a abinha de voltar, e a barra
// da esquerda ENCOLHE em vez de sumir - ele pediu que continuasse "uma coluna fininha mostrando o
// numero", porque sumir a lista inteira tira a unica forma de saber onde ele esta.
const LARGURA_BARRA = 268              // barra lateral da casca (lista de numeros)
const LARGURA_BARRA_MIN = 56           // encolhida: so o ponto de estado, os ultimos digitos e o contador
const LARGURA_PAINEL = 316             // painel de venda, na direita
const FRESTA_PAINEL = 22               // painel escondido: o tanto que sobra pra abinha de voltar
const ALTURA_TOPO = 0                  // a casca desenha o topo dentro da propria barra
// A FAIXA DO CRM DO ATENDIMENTO, no pe da area do WhatsApp da janela principal (23/10/2026, ver
// O CRM DO ATENDIMENTO). A view do WhatsApp termina em cima dela, entao ela aparece sempre, em
// qualquer numero e qualquer conversa.
const ALTURA_FAIXA_CRM = 34
let crmAberto = false

// Permissoes que a pagina do WhatsApp realmente pede (capturadas no handler em 15/10):
// 'media' (com mediaTypes ['audio'], que e o microfone pra audio e ligacao) e 'persistent-storage'.
// 'notifications' entra porque o vendedor precisa ser avisado de mensagem nova.
// Tudo o mais e NEGADO: o padrao do Electron e liberar tudo, entao o risco aqui e sobrar
// permissao, nao faltar.
// `notifications` SAIU em 16/10/2026, pedido do Bruno: "toda hora essa notificacao aparece, eu
// acho que nao precisa disso". Ele pareou um numero com 8.082 mensagens de historico e o Windows
// passou a repetir "WhatsApp - 8.082 novas mensagens" sem parar. Num numero de TRABALHO isso nunca
// vai ser util: ele esta olhando a conversa, e o painel do lado ja avisa o que importa. Notificacao
// que aparece o tempo todo nao avisa nada, so ensina a ignorar o canto da tela.
const PERMISSOES_OK = new Set(['media', 'persistent-storage', 'clipboard-sanitized-write'])

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 2) Configuracao local (token da dash, proxies por numero, trava)

const ARQ_CONFIG = () => path.join(app.getPath('userData'), 'sellwave-web.json')
const ARQ_LOG = () => path.join(app.getPath('userData'), 'sellwave-web.log')

// LOG EM ARQUIVO. Sem isto, quando o app falha na maquina do vendedor nao sobra nada pra olhar:
// ele nao abre o console e nao sabe descrever o erro. O arquivo fica em %APPDATA%, e o botao
// "Abrir registro" na barra lateral abre a pasta.
// Corta em 2 MB pra nao crescer pra sempre no computador dele.
function anota(txt) {
  const linha = new Date().toISOString().slice(0, 19).replace('T', ' ') + '  ' + String(txt) + '\n'
  try {
    const f = ARQ_LOG()
    try { if (fs.statSync(f).size > 2 * 1024 * 1024) fs.renameSync(f, f + '.old') } catch (_) { /* primeiro uso */ }
    fs.appendFileSync(f, linha, 'utf8')
  } catch (_) { /* log que quebra o app e pior que log nenhum */ }
}
// Tudo que ja ia pro console passa a ir junto pro arquivo.
for (const nivel of ['log', 'warn', 'error']) {
  const orig = console[nivel].bind(console)
  console[nivel] = (...a) => { orig(...a); anota((nivel === 'log' ? '' : nivel.toUpperCase() + ': ') + a.map(String).join(' ')) }
}

// AS DUAS REGRAS DE PROXY SAO CONSTANTES, nao configuracao (17/10/2026). Palavras do Bruno:
// "eu quero que todos os numeros, por padrao, exijam proxy e, sim, por padrao, todos eles tem que
// ter o IP do Brasil. NAO TEM COMO DESATIVAR ISSO AQUI. Ja quero deixar isso como regra."
//
// ELAS ERAM CAMPOS DO CONFIG e nao e so cosmetica tirar: o `exigirBrasil` nascia FALSE no disco, e
// so virava true quando a dash respondia a primeira listagem. A janela era estreita (abrir numero
// precisa do token e da lista, que vem na mesma resposta), mas um arquivo de configuracao com um
// default que diz o contrario da regra e exatamente o que alguem le daqui a tres meses e acha que
// pode mexer. Agora nao existe campo pra desligar: nem no disco, nem na rede, nem na tela.
// O servidor continua mandando os dois como true no /api/swweb/numeros; o app so nao os LE mais.
const TRAVA_PROXY = true     // sem proxy respondendo, o numero nao abre
const EXIGE_BRASIL = true    // proxy de fora num numero +55 e pior que proxy nenhum

const CONFIG_PADRAO = {
  token: '',
  apiBase: 'https://axion-api.axion-dash.workers.dev',
  proxies: {},             // { "<numkey>": { host, porta, usuario, senha } }
  numeros: [],             // cache da ultima lista vinda da dash
  maxAbertos: 6,           // teto de sessoes abertas ao mesmo tempo (ver hibernacao)
  painelLigado: true,      // o painel de venda aparece ao lado do WhatsApp?
  nome: '',                // nome de quem entrou, so pra barra lateral
  direcao: false,          // quem entrou e da direcao? quem decide e o servidor, nao o app
  sessoes: {},             // { "<numkey>": { ver, gen, em } } - de que versao da nuvem veio a sessao daqui
  lixo: [],                // [{ nome, em }] pastas de particao antigas, apagadas no boot seguinte
  cobUltimo: {},           // COBRADOR: { "<8 digitos do cliente>": "<numkey>" } por qual numero falou com ele por ultimo
}

let config = { ...CONFIG_PADRAO }

function lerConfig() {
  try {
    const txt = fs.readFileSync(ARQ_CONFIG(), 'utf8')
    config = { ...CONFIG_PADRAO, ...JSON.parse(txt) }
    config.token = decifra(config.token)
    for (const p of Object.values(config.proxies || {})) { if (p) p.senha = decifra(p.senha) }
  } catch (_) {
    config = { ...CONFIG_PADRAO }
  }
  return config
}

// SEGREDO NAO VAI EM TEXTO PURO (16/10/2026, revisao adversarial).
//
// O token da dash e as senhas de proxy ficavam legiveis em %APPDATA%. Qualquer um com acesso ao
// perfil do Windows do vendedor, ou um ladrao de credencial comum, saia com uma sessao valida da
// dash e com o proxy pago da operacao. O safeStorage usa o DPAPI do proprio Windows, entao o
// arquivo so se abre naquele usuario, naquela maquina.
// Sem DPAPI disponivel, o segredo simplesmente NAO e gravado: pedir a senha de novo e melhor que
// deixar ela em texto puro.
const MARCA_CIFRA = 'enc:v1:'
function cifra(txt) {
  if (!txt) return ''
  try {
    if (!safeStorage.isEncryptionAvailable()) return ''
    return MARCA_CIFRA + safeStorage.encryptString(String(txt)).toString('base64')
  } catch (_) { return '' }
}
function decifra(txt) {
  const v = String(txt || '')
  if (!v.startsWith(MARCA_CIFRA)) return v   // config antiga, em texto puro: migra ao gravar
  try { return safeStorage.decryptString(Buffer.from(v.slice(MARCA_CIFRA.length), 'base64')) } catch (_) { return '' }
}

function gravarConfig() {
  try {
    const guardar = { ...config, token: cifra(config.token), proxies: {} }
    for (const [k, p] of Object.entries(config.proxies || {})) {
      guardar.proxies[k] = { ...p, senha: cifra(p && p.senha) }
    }
    fs.mkdirSync(path.dirname(ARQ_CONFIG()), { recursive: true })
    fs.writeFileSync(ARQ_CONFIG(), JSON.stringify(guardar, null, 2), 'utf8')
  } catch (e) {
    console.error('[config] nao gravou:', e && e.message)
  }
}

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 3) Chave do numero.
//
// MESMA CONVENCAO DO WORKER (_waNumKey): DDD + 8 ultimos digitos. Isso importa porque a chave vira
// o nome da particao no disco, e particao e sessao: se a chave mudar, o numero pede QR de novo.
// Por isso ela e derivada do numero e NUNCA de um id gerado.
function numKey(numero) {
  let d = String(numero || '').replace(/\D/g, '')
  if (!d) return ''
  if (d.length >= 12 && d.slice(0, 2) === '55') d = d.slice(2)
  if (d.length < 10) return d
  return d.slice(0, 2) + d.slice(-8)
}

// A PARTICAO TEM GERACAO (19/10/2026, sessao na nuvem).
//
// Trazer a sessao que outra maquina salvou nao pode ser escrever POR CIMA da pasta de hoje: se o
// numero ja foi aberto nesta execucao do app, o Chromium segura aquela particao viva ate o app
// fechar (o Local Storage fica com o LevelDB aberto), e trocar os arquivos embaixo dele corrompe a
// sessao. Entao a versao baixada vai pra uma pasta NOVA (sw-<nk>-<geracao>) e a particao passa a
// ser ela; a velha fica pra ser apagada no proximo boot. Numero que nunca baixou nada continua na
// pasta de sempre (sem geracao), entao nenhuma sessao pareada antes disto muda de lugar.
function geracaoDe(nk) {
  const s = config.sessoes && config.sessoes[nk]
  return (s && /^[a-z0-9]{1,16}$/.test(String(s.gen || ''))) ? String(s.gen) : ''
}
const particaoDe = (nk) => 'persist:sw-' + nk + (geracaoDe(nk) ? '-' + geracaoDe(nk) : '')
// Onde o Electron poe a particao no disco: Partitions/<nome em minusculas> dentro da pasta de dados.
function pastaDaParticao(nk, gen) {
  return path.join(app.getPath('userData'), 'Partitions', ('sw-' + nk + (gen ? '-' + gen : '')).toLowerCase())
}

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 4) Proxy
//
// O QUE NAO FUNCIONA (medido, ver ANEXO-TECNICO A3):
//  - SOCKS5 com usuario e senha: o Chromium nao implementa autenticacao SOCKS. Morre em
//    ERR_NO_SUPPORTED_PROXIES.
//  - Credencial dentro do proxyRules: a regra e DESCARTADA em silencio e nada funciona.
//  - proxyBypassRules '<-loopback>': isso SUBTRAI o bypass de loopback, forcando 127.0.0.1 pelo
//    proxy. Nao ganha privacidade nenhuma e quebra coisa local.
// O QUE FUNCIONA: proxy HTTP com usuario e senha, regra unica sem "=", senha pelo evento
// app.on('login').
//
// O fail-closed sai de graca: SEM "direct://" na lista, proxy fora do ar devolve
// ERR_PROXY_CONNECTION_FAILED e o Chromium NAO sai pelo IP real.

// CREDENCIAL POR PARTICAO, nao por host:porta (16/10/2026, varredura final).
//
// Proxy de ISP (o caso do isp.decodo.com dele) distingue a sessao pelo USUARIO, com o mesmo host e
// a mesma porta pra todos. Chaveando por "host:porta", o segundo numero sobrescrevia a credencial
// do primeiro e os dois passavam a sair pelo MESMO IP - exatamente a correlacao que o proxy existe
// pra evitar, e em silencio.
// A chave agora e a particao, e o evento 'login' do Electron diz qual webContents pediu, o que
// permite achar de quem e a autenticacao.
const credenciais = new Map()   // particao -> { host, porta, usuario, senha }
const particaoDoWc = new Map()  // id do webContents -> particao

// ROTEIRO (respostas rapidas, funis, audios) e as credenciais de captura. Vem da dash uma vez e
// fica aqui: o painel de cada numero pede por IPC, entao N sessoes abertas = 1 busca, nao N.
let roteiro = null
let roteiroEm = 0
// O CARGO DE QUEM ESTA NO APP (31/10/2026, versao de cobrador). Vem do /api/swweb/numeros, e nao do
// login, pra o "ver como" da direcao virar cobrador junto (a dash responde como a pessoa do preview).
// Cobrador = modo cobranca: o quadro de pedidos e a agenda no lugar do CRM do atendimento, o roteiro
// de cobranca no painel, e nada de interruptor, limite ou placar de leads (numero dele nao e de venda).
let cargoAtual = ''
let cobradoresConhecidos = []   // [{ id, nome }] os cobradores do mundo, pro "ver como" da direcao
const modoCobranca = () => cargoAtual === 'cobrador'
async function pegaRoteiro(forcar) {
  if (!forcar && roteiro && (Date.now() - roteiroEm) < 600000) return roteiro
  if (!config.token) return null
  try {
    // COM TETO (23/10/2026): a drenagem da captura espera por esta funcao, e um pedido preso aqui
    // seguraria a fila inteira de todos os numeros.
    // COM O "VER COMO" (31/10/2026): no preview de um cobrador o painel mostra o roteiro de COBRANCA.
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/roteiro' + comoNaUrl(),
      { headers: { Authorization: 'Bearer ' + config.token }, signal: AbortSignal.timeout(20000) })
    if (!r.ok) return roteiro
    const d = await r.json()
    if (d && d.ok) { roteiro = d; roteiroEm = Date.now() }
  } catch (_) { /* fica com o que tinha: roteiro velho e melhor que painel vazio */ }
  return roteiro
}

function proxyDoNumero(nk) {
  const p = config.proxies && config.proxies[nk]
  if (!p || !p.host || !p.porta) return null
  return { host: String(p.host).trim(), porta: Number(p.porta), usuario: p.usuario || '', senha: p.senha || '' }
}

// O PROXY MANDA DA DASH, nao da maquina do vendedor.
// Proxy errado (ou de fora do Brasil) num numero +55 e pior que proxy nenhum, entao quem cadastra e
// a direcao, em Ferramentas > SellWave Web. A copia local existe so pra o app continuar abrindo se
// a dash estiver fora do ar na hora. A senha nao vem na listagem: so nesta chamada, por numero.
// Devolve { px, rede } - `rede` diz que NAO deu pra perguntar. Sem essa distincao, dash fora do ar
// virava a frase "Este numero nao tem proxy cadastrado. Cadastre na dash", mandando o vendedor
// cadastrar o que ja esta cadastrado, numa dash que ele nao alcanca.
async function puxaProxyDaDash(nk) {
  if (!config.token || !nk) return { px: null, rede: false }
  const url = String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/proxy?nk=' + encodeURIComponent(nk)
  try {
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + config.token }, signal: AbortSignal.timeout(15000) })
    ajustaRelogio(r)
    if (!r.ok) return { px: null, rede: true }
    const d = await r.json()
    const px = d && d.proxy
    // A ESPERA DEPOIS DE CONECTAR vem junto (ver livrePareado): o QR pode ter sido lido em outro PC.
    if (d && d.ok) guardaLivre(nk, d.livre, d.espera)
    config.proxies = config.proxies || {}
    if (px && px.host) config.proxies[nk] = px
    else delete config.proxies[nk]
    // A LIGACAO PELA PROXY fica guardada no disco: com a dash fora do ar, o numero que ja ligava pela
    // proxy continua ligando por ela (e o lado certo de errar, ver ligacao-proxy.js).
    config.ligProxy = config.ligProxy || {}
    if (d && d.ok) { if (d.lig) config.ligProxy[nk] = true; else delete config.ligProxy[nk] }
    gravarConfig()
    // A LIBERACAO VEM JUNTO, e NAO fica gravada no disco de proposito: ela tem hora pra morrer, e
    // copia local de coisa que vence e o jeito de ela sobreviver a propria validade. Se a dash
    // estiver fora do ar, nao existe liberacao - e fechar e o lado certo de errar.
    const exc = d && d.excecao;
    return { px: px && px.host ? px : null, rede: false, excecao: (exc && Number(exc.ate) > Math.floor(agoraCerto() / 1000)) ? exc : null, lig: !!config.ligProxy[nk] }
  } catch (_) {
    // dash fora do ar: segue com a copia local, se houver
    return { px: null, rede: true, lig: !!(config.ligProxy && config.ligProxy[nk]) }
  }
}

// O QUARTO ARGUMENTO EXISTE PORQUE "SEM PROXY" SAO DUAS COISAS DIFERENTES, e confundir as duas
// quebra calado. Sem ele, `px` nulo tinha um unico significado (buraco negro), e o numero liberado
// pela direcao abriria e NAO CONECTARIA EM NADA: a tela diria "abrindo sem proxy, liberado por
// Bruno" e o WhatsApp ficaria rodando pra sempre, que e pior que recusar.
//   px == null, direto FALSO  -> BURACO NEGRO. E o padrao, e o fail-closed: se alguma parte do
//                                codigo esquecer de travar, a requisicao FALHA em vez de vazar.
//   px == null, direto VERDADE -> SAI PELO IP DESTA MAQUINA, de propria vontade da direcao, e com
//                                a barra avisando enquanto durar.
// O argumento e explicito de proposito: quem le a chamada ve a intencao, em vez de ela estar
// escondida num nulo que significa duas coisas.
//
// DEVOLVE SE A REGRA ESTA VALENDO (04/11/2026). Ver confirmaProxy: quem abre o numero so carrega o
// WhatsApp com `true`.
async function aplicaProxy(ses, px, particao, direto) {
  if (particao) {
    if (px && px.usuario) credenciais.set(particao, px)
    else credenciais.delete(particao)
  }
  if (!px) {
    if (direto) {
      await ses.setProxy({ mode: 'direct' })
      await ses.closeAllConnections()
      return confirmaProxy(ses, (r) => /^DIRECT$/i.test(r.trim()))
    }
    // Sem proxy: deixa a sessao num buraco negro em vez de "direct". Assim, se alguma parte do
    // codigo esquecer de travar, a requisicao FALHA em vez de vazar o IP real.
    await ses.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1' })
    await ses.closeAllConnections()
    return confirmaProxy(ses, (r) => /127\.0\.0\.1:1\b/.test(r) && !/DIRECT/i.test(r))
  }
  // Regra UNICA e sem "=": vira PROXY_LIST e vale pra http, https, ws e wss. Com "scheme=" o que
  // ficou de fora sai DIRETO, que e o vazamento classico.
  await ses.setProxy({ mode: 'fixed_servers', proxyRules: 'http://' + px.host + ':' + px.porta })
  // Sem isto o socket velho do pool continua saindo pelo IP anterior por minutos.
  await ses.closeAllConnections()
  // Comparado em minusculas dos DOIS lados: o Chromium responde "PROXY host:porta".
  const alvo = ('PROXY ' + px.host + ':' + px.porta).toLowerCase()
  return confirmaProxy(ses, (r) => r.toLowerCase().includes(alvo) && !/DIRECT/i.test(r))
}

// A REGRA TEM QUE ESTAR VALENDO ANTES DA PRIMEIRA CARGA (04/11/2026, achado no primeiro autoteste no
// Mac). O `setProxy` devolve a promessa quando o pedido sai, nao quando o servico de rede passa a
// usar a regra. No Windows a primeira consulta logo depois ja vinha com a regra nova; no Mac veio
// DIRECT (a configuracao do sistema, que a particao nova usa ate a nossa chegar), e a consulta
// seguinte ja vinha certa. Requisicao que saisse nesse intervalo iria pelo IP da maquina: o teste de
// IP mostraria o IP do cobrador como se fosse o do proxy. Entao a aplicacao so termina quando a
// propria sessao responde com a regra nova (no Windows isso e a primeira consulta, sem espera).
// Nao respondeu em 3 s: `false`, e quem abre o numero recusa em vez de carregar no escuro.
async function confirmaProxy(ses, valendo) {
  const ate = Date.now() + 3000
  for (;;) {
    let r = ''
    try { r = String(await ses.resolveProxy('https://web.whatsapp.com')) } catch (_) { r = '' }
    if (valendo(r)) return true
    if (Date.now() > ate) { console.error('[proxy] a regra nao entrou em 3 s; a sessao responde: ' + r); return false }
    await new Promise((ok) => setTimeout(ok, 40))
  }
}

// Autenticacao do proxy. Vale pra navegacao de verdade (WebContents), que e o caminho que a gente
// usa. NAO vale pra net.fetch/ses.fetch: la o evento sai no proprio objeto, nao no app - foi por
// isso que o preflight abaixo e feito num WebContents escondido, e nao com ses.fetch.
app.on('login', (event, wc, _det, authInfo, callback) => {
  if (!authInfo || !authInfo.isProxy) return
  // De QUEM e esta autenticacao: acha a particao daquele webContents.
  const part = wc ? particaoDoWc.get(wc.id) : ''
  const c = part ? credenciais.get(part) : null
  if (!c || !c.usuario) return
  // So responde se for o MESMO proxy que a gente mandou aquela particao usar. Proxy diferente
  // pedindo senha significa que alguma coisa redirecionou o trafego: melhor nao autenticar.
  if (String(authInfo.host) !== String(c.host) || Number(authInfo.port) !== Number(c.porta)) return
  event.preventDefault()
  callback(c.usuario, c.senha)
})

// PREFLIGHT: confere, ANTES de carregar o WhatsApp, que a sessao realmente sai pelo proxy.
// Roda num WebContents escondido com a MESMA particao, porque e o unico jeito de a autenticacao
// do proxy funcionar. Devolve { ok, ip, pais, erro }.
// Views do preflight: sem guardar a referencia, o coletor de lixo destroi a view no meio do teste
// e o executeJavaScript morre com "Object has been destroyed" (medido).
const viewsDoTeste = new Set()

function testaSaida(particao) {
  return new Promise((resolve) => {
    const view = new WebContentsView({
      webPreferences: { partition: particao, sandbox: true, javascript: true, images: false },
    })
    viewsDoTeste.add(view)
    const wc = view.webContents
    particaoDoWc.set(wc.id, particao)
    let respondeu = false
    const acabou = (r) => {
      if (respondeu) return
      respondeu = true
      clearTimeout(relogio)
      try { if (!wc.isDestroyed()) wc.close() } catch (_) { /* ok */ }
      viewsDoTeste.delete(view)
      resolve(r)
    }
    const relogio = setTimeout(() => acabou({ ok: false, erro: 'O proxy nao respondeu em 20 segundos.' }), 20000)

    wc.once('did-fail-load', (_e, code, desc) => {
      acabou({ ok: false, erro: (desc || 'falhou') + ' (' + code + ')' })
    })
    wc.once('did-finish-load', async () => {
      try {
        const txt = await wc.executeJavaScript('document.body && document.body.innerText')
        const dados = JSON.parse(String(txt || '{}'))
        if (dados && dados.query) acabou({ ok: true, ip: dados.query, pais: dados.countryCode || '', cidade: dados.city || '', provedor: dados.isp || '' })
        else acabou({ ok: false, erro: 'Resposta inesperada do teste de IP.' })
      } catch (e) {
        acabou({ ok: false, erro: 'Nao deu pra ler o IP de saida: ' + (e && e.message) })
      }
    })
    wc.loadURL('http://ip-api.com/json/?fields=status,query,countryCode,city,isp')
  })
}

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 5) WebRTC: o UDP SAI DIRETO, de proposito, e isso e uma troca consciente.
//
// ATE 16/10/2026 AQUI ERA 'disable_non_proxied_udp', que e a unica politica que nao deixa o IP real
// aparecer. O preco dela foi MEDIDO numa ligacao de verdade do Bruno: 6 conexoes TCP, todas pelo
// proxy, ZERO UDP, e o WhatsApp dizendo "Sua rede Wi-Fi nao permite fazer ligacoes". Ou seja a
// chamada TOCA dos dois lados (a sinalizacao passa por TCP, pelo proxy) e o audio NUNCA monta.
//
// E nao ha jeito de ter os dois. O Chromium nao manda UDP por proxy nenhum - nem SOCKS5, que na
// documentacao dele so relaia TCP, e que aqui ainda esbarra em nao autenticar com senha (ANEXO A3).
// O AdsPower "funciona" porque NAO bloqueia UDP: ele troca o IP que a PAGINA enxerga e deixa o
// pacote sair direto. Tanto que tem um "Disabled UDP" separado, que faz o que a nossa trava fazia,
// com o mesmo efeito de derrubar a ligacao. A escolha e a mesma nos dois produtos.
//
// O BRUNO ESCOLHEU A LIGACAO, em 16/10/2026, depois de ouvir isso: "nao precisa de interruptor nem
// nada disso, pode deixar essa funcao como padrao".
//
// O QUE MUDA E O QUE NAO MUDA, e isso precisa estar certo aqui porque ele mesmo entendeu diferente
// ("vai ter que tirar ele da proxy"): NAO vai. Navegacao, mensagem, midia e a sinalizacao da
// chamada continuam saindo pelo proxy daquela particao, por TCP. SO os pacotes de audio passam a
// sair direto, e e so neles que o IP publico da maquina aparece.
//
// 'default_public_interface_only' e nao 'default': as duas deixam a ligacao funcionar, mas a
// `default` entrega junto a topologia da rede local (os IPs das interfaces internas). Perder o IP
// publico na ligacao e inevitavel pra ela existir; entregar o resto nao compra nada.
//
// DEIXOU DE SER INEVITAVEL EM 10/12/2026 (1.26.33): o servidor liga, por numero ou por pessoa, a
// LIGACAO PELA PROXY (src/ligacao-proxy.js). Nesse numero a view troca pra 'disable_non_proxied_udp'
// e o audio sai por um TURN local que solta o UDP pelo SOCKS5 da proxy (~0,38 s de ida e volta).
// Desligado no servidor, vale o que esta escrito acima.
app.on('web-contents-created', (_e, wc) => {
  try {
    wc.setWebRTCIPHandlingPolicy('default_public_interface_only')
    const lido = wc.getWebRTCIPHandlingPolicy && wc.getWebRTCIPHandlingPolicy()
    if (lido && lido !== 'default_public_interface_only') {
      console.error('[webrtc] POLITICA NAO APLICOU, esta em "' + lido + '".')
    }
  } catch (e) {
    console.error('[webrtc] falhou:', e && e.message)
  }
  // LINK EXTERNO ABRE NO NAVEGADOR DO SISTEMA, E ISSO E UMA TROCA, NAO UM DESCUIDO (17/10/2026).
  //
  // O QUE SE GANHA: o site aberto fica FORA da particao do numero. Se ele navegasse ali dentro, a
  // view viraria um navegador comum ainda carregando a sessao do WhatsApp daquele chip - e uma
  // pagina hostil no mesmo compartimento e o caminho curto pra roubar a sessao. E o fingerprint
  // daquela particao, que existe pra parecer um aparelho so, passaria a ser visto por qualquer site
  // que o vendedor abrir.
  //
  // O QUE SE PERDE, e e justo registrar: o navegador do Windows NAO passa pelo proxy daquele
  // numero. Quem receber o clique ve o IP de casa do Bruno, nao o do chip. Num app cuja razao de
  // existir e nao correlacionar numeros, isso soa contraditorio - mas o modelo de ameaca aqui e a
  // META correlacionar chips, e um site de terceiro vendo o IP residencial nao ajuda nisso. O que
  // ajudaria seria o contrario: expor a sessao do chip.
  //
  // SE UM DIA ISSO INCOMODAR, o meio-termo existe e e o que as ferramentas de multi-conta fazem:
  // abrir numa janela com particao PROPRIA (nao a do numero) e o proxy DAQUELE chip. Da os dois
  // lados, e custa uma sessao por chip. Nao foi feito porque ninguem pediu e porque o risco medido
  // e baixo - nao porque a opcao nao exista.
  //
  // O QUE NAO SE MEXE: so http e https vao pro navegador. Esquema desconhecido entregue ao Windows
  // e abrir porta.
  wc.setWindowOpenHandler(({ url }) => {
    // So http e https vao pro navegador do sistema. Outros esquemas (ms-..., file:, javascript:)
    // sao recusados sem abrir nada: entregar esquema desconhecido pro Windows e abrir porta.
    if (/^https?:\/\//i.test(String(url || ''))) shell.openExternal(url)
    return { action: 'deny' }
  })
  // O PAR DO DE CIMA. Sem isto, um link com target proprio navega a sessao PRA FORA do WhatsApp:
  // a view vira um navegador comum, ainda com o proxy e a sessao do numero. Link externo vai pro
  // navegador do sistema; a sessao so anda dentro do WhatsApp.
  // COMPARA ORIGEM, NAO PREFIXO. "https://web.whatsapp.com.evil.com/" comeca com o nosso endereco
  // e passaria num startsWith, levando junto o preload e a sessao autenticada daquele numero.
  wc.on('will-navigate', (ev, url) => {
    const u = String(url || '')
    let origem = ''
    try { origem = new URL(u).origin } catch (_) { origem = '' }
    if (origem === WA_ORIGEM) return
    // A casca e o painel sao file://, e cada um tem a propria view: a de numero nunca navega pra la.
    if (u.startsWith('file://') && wc.getURL().startsWith('file://')) return
    ev.preventDefault()
    if (/^https?:/i.test(u)) shell.openExternal(u)
  })
})

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 6) Janela e views

let janela = null
let casca = null
let painel = null   // a view do painel de venda da janela PRINCIPAL
const abertos = new Map()   // nk -> { view, nk, numero, carregado, ultimoUso }
let ativoAgora = ''         // qual numero esta na tela DA PRINCIPAL (a hibernacao nunca fecha este)

// ─── JANELAS DESTACADAS (17/10/2026, pedido do Bruno) ────────────────────────────────────────
//
// "No AdsPower, quando voce clica em abrir outra instancia, ele abre OUTRO navegador: na tela dele
// ficam dois navegadores funcionando ao mesmo tempo. No SellWave Web nao funciona assim: toda vez
// que eu clico em outra instancia, ele TROCA o meu navegador de um WhatsApp para outro."
//
// A VIEW SE MUDA DE JANELA, NAO SE DUPLICA. A mesma WebContentsView sai da janela principal e entra
// numa BaseWindow nova; o documento continua o mesmo, o WhatsApp nao recarrega e o funil que estiver
// no meio de um disparo nao sente nada. Duas views na MESMA particao seriam conflito de sessao no
// WhatsApp Web, que e o que o Set `abrindo` ja evita desde 16/10.
//
// SEM `parent: janela`: no Windows, janela filha fica SEMPRE na frente da mae e minimiza junto com
// ela. Isso mataria o pedido, que e justamente poder por um WhatsApp em cada monitor.
//
// SEM BARRA DE NUMEROS LA DENTRO: a lista e a torre de controle e e uma so, igual ao AdsPower (o
// launcher tem a lista; cada navegador aberto e so um navegador).
const destacados = new Map()   // nk -> { nk, win, painel }

// DE QUAL NUMERO E O PAINEL QUE PERGUNTOU. E a peca central do desenho e o unico lugar que decide:
// todo handler do painel passa por aqui em vez de ler `ativoAgora`.
//
// O BUG QUE ISTO IMPEDE: o painel pergunta "qual conversa esta aberta" tres vezes (no pulso de
// 1,5s, no clique do funil e no clique do lead). Com dois paineis lendo o mesmo global, o painel da
// janela destacada mostraria a conversa, o nome e o telefone do numero da janela PRINCIPAL - e o
// funil disparado la sairia pelo chip errado, pro lead errado, com a atribuicao da venda junto.
function nkDoPainel(wc) {
  for (const d of destacados.values()) {
    if (d.painel && !d.painel.webContents.isDestroyed() && d.painel.webContents === wc) return d.nk
  }
  return ativoAgora
}
// A JANELA DONA de um numero: a destacada dele, ou a principal.
const janelaDe = (nk) => { const d = destacados.get(nk); return d ? d.win : janela }

// TRES COLUNAS: barra de numeros | WhatsApp | painel de venda.
//
// O painel e uma VIEW PROPRIA, nao um pedaco injetado na pagina. Se fosse injetado, pra ele nao
// cobrir a conversa a gente teria que encolher o layout do WhatsApp por CSS - que depende do DOM
// deles e quebra quando eles mudam - e o CSS deles poderia quebrar o nosso. Separado, cada um cuida
// do seu espaco e nenhum estraga o outro.
// O painel pode ser escondido: em tela pequena ele e a barra comiam 584 px e sobrava pouco pro
// WhatsApp, que corta a tela de entrar da Meta.
let painelLigado = true
// O PAINEL SEM NUMERO ABERTO, SO PRA DIRECAO (13/11/2026). Pedido do Bruno: "para mim, como diretor,
// esta quase impossivel (...) tenho que ver como um dos meus cobradores, trocar para a visualizacao,
// clicar em um dos numeros. Ai sim eu vou ter ali a area de automacoes (...) eu gostaria que essa area
// lateral ficasse disponivel mesmo sem nenhum numero selecionado". Duas pecas:
//  `direcaoReal` = quem ENTROU no app e da direcao. O `config.direcao` nao serve: no "ver como" a dash
//    responde como a pessoa e ele vem falso.
//  `painelSolto` = a casca esta numa tela que convive com o painel (escolha um numero, o cartao de
//    abrir, o erro). Modal, trava e a tela de entrar cobrem a janela inteira e o painel, que e uma view
//    POR CIMA da casca, taparia um pedaco deles: nesses a casca chama o esconder sem pedir o painel.
// Vendedor e cobrador continuam como sempre: sem numero aberto, sem painel.
let direcaoReal = false
let painelSolto = false
const numeroNaTela = () => !!ativoAgora && abertos.has(ativoAgora)
const painelSemNumero = () => painelSolto && direcaoReal && !!config.token && !numeroNaTela()
function temPainel() { return painelLigado && (numeroNaTela() || painelSemNumero()) }

// A largura da barra AGORA, que depende de ela estar encolhida ou nao. A janela DESTACADA nao tem
// barra: la o WhatsApp comeca na borda.
const larguraBarra = (d) => (d ? 0 : (config.barraEncolhida ? LARGURA_BARRA_MIN : LARGURA_BARRA))

// `d` = o registro da janela destacada, ou nada pra janela principal. As tres funcoes abaixo eram
// de uma janela so: com duas, jogar a geometria da principal numa view que mora na outra fazia ela
// desenhar deslocada, com a largura da barra de vazio na esquerda.
function areaConteudo(d, semCrm) {
  const win = d ? d.win : janela
  if (!win || win.isDestroyed()) return { x: 0, y: 0, width: 0, height: 0 }
  const b = win.getContentBounds()
  // Painel escondido NAO devolve a largura inteira: deixa a fresta da abinha de voltar.
  const reserva = (d ? painelLigado : temPainel()) ? LARGURA_PAINEL : FRESTA_PAINEL
  const esq = larguraBarra(d)
  const topo = d ? 0 : ALTURA_TOPO
  const r = { x: esq, y: topo, width: Math.max(0, b.width - esq - reserva), height: Math.max(0, b.height - topo) }
  if (d) return r
  // SO NA JANELA PRINCIPAL: a view sobe a altura da faixa do CRM, e com o CRM aberto sai da area
  // visivel inteira (pra cima, com o mesmo tamanho). Sair da tela e nao `setVisible(false)` de
  // proposito: o WhatsApp nao muda de tamanho nem se acha escondido, e a captura do numero que esta
  // na frente continua do mesmo jeito. Quem posiciona view sempre passa por aqui, entao abrir um
  // numero com o CRM aberto tambem respeita.
  r.height = Math.max(0, r.height - ALTURA_FAIXA_CRM)
  if (crmAberto && !semCrm) r.y = -(r.height + 60)
  return r
}

function areaPainel(d) {
  const win = d ? d.win : janela
  if (!win || win.isDestroyed()) return { x: 0, y: 0, width: 0, height: 0 }
  const b = win.getContentBounds()
  return { x: Math.max(0, b.width - LARGURA_PAINEL), y: 0, width: LARGURA_PAINEL, height: b.height }
}

function reposiciona(d) {
  // SEM ARGUMENTO, REPOSICIONA TUDO. Os chamadores de antes (o resize, o liga/desliga do painel, o
  // encolher da barra) nao precisam saber que existem duas janelas.
  if (d === undefined) {
    reposicionaPrincipal()
    for (const x of destacados.values()) reposiciona(x)
    return
  }
  if (!d) { reposicionaPrincipal(); return }
  if (!d.win || d.win.isDestroyed()) return
  const s = abertos.get(d.nk)
  if (s && !s.view.webContents.isDestroyed()) s.view.setBounds(areaConteudo(d))
  if (d.painel && !d.painel.webContents.isDestroyed()) {
    d.painel.setVisible(painelLigado)
    if (painelLigado) { d.painel.setBounds(areaPainel(d)); d.win.contentView.addChildView(d.painel) }
  }
}

// A JANELA VOLTOU (restaurada, mostrada, maximizada): refaz a geometria e manda cada view se
// redesenhar. Medido em 19/10 que o tamanho guardado sobrevive ao minimizar; o que faltava era a
// pagina voltar a produzir quadro - o `invalidate` pede um quadro novo agora, em vez de esperar o
// WhatsApp mudar alguma coisa na tela.
function acordaJanela(d) {
  try {
    reposiciona(d || null)
    const views = d
      ? [abertos.get(d.nk) && abertos.get(d.nk).view, d.painel]
      : [casca, painel, ...[...abertos.values()].filter((s) => !destacados.has(s.nk)).map((s) => s.view)]
    for (const v of views) { try { if (v && !v.webContents.isDestroyed()) v.webContents.invalidate() } catch (_) { /* ok */ } }
  } catch (_) { /* redesenhar e conforto, nao pode derrubar nada */ }
}

function reposicionaPrincipal() {
  if (!janela || janela.isDestroyed()) return
  const b = janela.getContentBounds()
  if (casca) casca.setBounds({ x: 0, y: 0, width: b.width, height: b.height })
  const area = areaConteudo()
  // SO AS VIEWS DESTA JANELA. Jogar a geometria da principal na view destacada deixava ela cortada
  // e deslocada dentro da outra janela.
  for (const s of abertos.values()) { if (!destacados.has(s.nk)) s.view.setBounds(area) }
  if (painel) {
    const liga = temPainel()
    painel.setVisible(liga)
    if (liga) { painel.setBounds(areaPainel()); janela.contentView.addChildView(painel) }
  }
  avisaArea()
}

// ONDE A CASCA DESENHA O CRM: a mesma faixa horizontal do WhatsApp (entre a barra e o painel), que
// muda com a barra encolhida e com o painel escondido. So avisa quando muda.
let areaAvisada = ''
function avisaArea() {
  const a = areaConteudo(null, true)
  // `solto` = o painel esta na tela SEM numero aberto: a casca recua a tela do meio pra ela nao ficar
  // centrada embaixo dele.
  const g = { x: a.x, width: a.width, faixa: ALTURA_FAIXA_CRM, aberto: crmAberto, solto: painelLigado && painelSemNumero() }
  const j = JSON.stringify(g)
  if (j === areaAvisada) return
  areaAvisada = j
  avisaCasca('sw:area', g)
}

function avisaCasca(canal, dados) {
  try { casca && casca.webContents.send(canal, dados) } catch (_) { /* ok */ }
}

function preparaSessao(nk) {
  const ses = session.fromPartition(particaoDe(nk))
  // Permissao por particao, negando tudo que nao esta na lista e so pra origem do WhatsApp.
  ses.setPermissionRequestHandler((wc, permissao, callback, detalhes) => {
    const origem = (detalhes && detalhes.requestingUrl) || (wc && wc.getURL && wc.getURL()) || ''
    const daCasa = String(origem).startsWith(WA_ORIGEM)
    // MICROFONE SIM, CAMERA NAO. O vendedor manda audio e liga por voz; video nunca foi pedido, e
    // liberar camera numa tela que fica aberta o dia inteiro e risco sem contrapartida.
    const tipos = (detalhes && detalhes.mediaTypes) || []
    const soAudio = permissao !== 'media' || !tipos.includes('video')
    const libera = !!daCasa && PERMISSOES_OK.has(permissao) && soAudio
    // NO MAC O MICROFONE TAMBEM PASSA PELO SISTEMA: sem a licenca do macOS (Ajustes > Privacidade >
    // Microfone) o Chromium recebe silencio e o audio sai mudo, sem erro nenhum. Pedir aqui faz o Mac
    // perguntar uma vez, na primeira gravacao, com o texto do NSMicrophoneUsageDescription.
    if (NO_MAC && libera && permissao === 'media') {
      let st = ''
      try { st = systemPreferences.getMediaAccessStatus('microphone') } catch (_) { st = '' }
      if (st !== 'granted') {
        systemPreferences.askForMediaAccess('microphone').then((ok) => callback(!!ok)).catch(() => callback(false))
        return
      }
    }
    callback(libera)
  })
  ses.setPermissionCheckHandler((_wc, permissao, origem) => {
    return String(origem || '').startsWith(WA_ORIGEM) && PERMISSOES_OK.has(permissao)
  })
  return ses
}

// Abre (ou traz pra frente) a sessao de um numero. Faz o preflight do proxy ANTES de carregar o
// WhatsApp: se a trava estiver ligada e o proxy nao responder, a pagina nao chega a ser pedida.
// Quem ja esta no meio da abertura. Sem isto, dois cliques no mesmo numero (coisa que vendedor
// leigo faz direto, ainda mais com a lista redesenhando embaixo do dedo) criam DUAS views na MESMA
// particao, e o WhatsApp Web entra em conflito de sessao.
const abrindo = new Set()
// Qual foi o ULTIMO numero que o vendedor pediu. Duas aberturas correm em paralelo e a mais lenta
// terminava por ultimo, roubando a tela de quem ele clicou depois.
let pedidoAtual = 0

async function abreNumero(numero, opcoes) {
  const nk = numKey(numero)
  if (!nk) return { ok: false, erro: 'Numero invalido.' }
  // `fundo` e a passada que sobe pra nuvem as sessoes pareadas antes da 1.25.0 (ver sobeAsAntigas):
  // abre escondido, sem roubar a tela. Clique de gente no mesmo numero tira ele do fundo, e ai a
  // passada nao fecha mais um numero que alguem esta usando.
  const fundo = !!(opcoes && opcoes.fundo)
  if (!fundo) emFundo.delete(nk)

  // CLICAR NUM NUMERO JA ABERTO CONTA COMO PEDIDO NOVO.
  //
  // `pedidoAtual` so subia no caminho lento. Entao: o vendedor clica no (15), que esta frio e leva
  // oito segundos; cansa de esperar e clica no (19), que ja estava aberto e aparece na hora. Como o
  // contador nao mudou, quando o (15) termina ele se acha o pedido vigente e sobe POR CIMA do (19).
  // O vendedor passa a conversar numa tela que nao e a que a barra marca.
  //
  // O `abrindo.has(nk)` NAO incrementa de proposito: ele e o mesmo numero clicado duas vezes, e
  // subir o contador ali faria a abertura em voo se achar velha e terminar escondida - o numero que
  // ele pediu nunca apareceria.
  if (abertos.has(nk)) {
    pedidoAtual++
    mostra(nk)
    return { ok: true, jaAberto: true }
  }
  if (abrindo.has(nk)) return { ok: true, jaAberto: true }
  // O FECHAMENTO DESTE NUMERO AINDA ESTA SALVANDO NA NUVEM: espera terminar. Abrir no meio leria a
  // versao de antes do fechamento e, pior, o fim do fechamento soltaria o aluguel do numero aberto.
  const saindo = despedidas.get(nk)
  if (saindo) {
    avisaCasca('sw:status', { nk, texto: 'Terminando de salvar este número na nuvem...' })
    try { await saindo } catch (_) { /* o fechamento ja registrou o que deu errado */ }
    if (abertos.has(nk) || abrindo.has(nk)) return { ok: true, jaAberto: true }
  }
  // A TRAVA VEM ANTES DE QUALQUER COISA PESADA: antes do proxy, antes de subir a sessao. Se o
  // numero esta com outra maquina, nem comeca.
  const uso = await pedeUso(nk)
  if (!uso.ok) {
    return uso.ocupado
      ? { ok: false, ocupado: uso.ocupado, erro: 'Este número está aberto por ' + (uso.ocupado.nome || 'outra pessoa') + '.' }
      : { ok: false, erro: uso.erro || 'Não consegui reservar este número.' }
  }
  abrindo.add(nk)
  if (fundo) emFundo.add(nk)
  // O FUNDO NAO MEXE NO PEDIDO ATUAL: ele nao e pedido de ninguem, e subir o contador faria a
  // abertura que o vendedor clicou se achar velha e terminar escondida.
  const meu = fundo ? -1 : ++pedidoAtual
  // REDE DE SEGURANCA DO ALUGUEL (18/10/2026, auditoria da vespera da virada).
  //
  // O `desiste()` la dentro do abreDeVerdade cobre os quatro caminhos que RETORNAM erro, e cobre
  // bem. O que ele nao cobre e EXCECAO: entre o pedeUso aqui em cima e o `abertos.set` la embaixo
  // rodam preparaSessao, aplicaProxy, puxaProxyDaDash, pegaMotor, testaSaida e o
  // `new WebContentsView`, e qualquer um deles pode estourar. A excecao sobe, este `finally` so
  // tirava do `abrindo`, e o aluguel ficava em `alugados` sendo RENOVADO DE 45 EM 45 SEGUNDOS pelo
  // turno inteiro. Resultado: o numero fica trancado pra equipe toda, e a tela do dono do problema
  // diz "Aberto por <ele mesmo>". Nao vence sozinho porque a renovacao e um laco cego.
  // `soltaUso` e idempotente (tira do Set e manda soltar), e a guarda do `abertos` garante que isto
  // nunca derruba um numero que ABRIU de verdade.
  try {
    const r = await abreDeVerdade(nk, numero, meu)
    if ((!r || !r.ok) && !abertos.has(nk)) { try { soltaUso(nk) } catch (_) { /* vence em 2 min */ } }
    return r
  } catch (e) {
    if (!abertos.has(nk)) { try { soltaUso(nk) } catch (_) { /* vence em 2 min */ } }
    anota('abreNumero estourou em ' + nk + ': ' + ((e && e.stack) || e))
    return { ok: false, erro: 'Não consegui abrir este número agora. Tente de novo.' }
  } finally { abrindo.delete(nk) }
}

async function abreDeVerdade(nk, numero, meu) {
  // DEVOLVE O ALUGUEL E SAI. Toda saida de erro daqui passa por ela: o aluguel foi pedido antes do
  // preflight (ver `abreNumero`), e sem devolver, o numero fica trancado no nome de quem tentou
  // pra todo mundo MENOS pra ele - o `fechaNumero` nao serve aqui porque sai cedo quando o numero
  // nao esta em `abertos`, e abertura que falhou nunca entrou.
  const desiste = (resp) => { try { soltaUso(nk) } catch (_) { /* vence sozinho em 2 min */ } return resp }

  // A SESSAO DA NUVEM VEM ANTES DE TUDO (19/10/2026): ela pode trocar a particao (ver geracaoDe), e
  // o proxy, o preflight e a view abaixo tem que nascer ja na particao certa.
  const nuvem = await trazDaNuvem(nk)
  if (!nuvem.ok) return desiste({ ok: false, erro: nuvem.erro })

  avisaCasca('sw:status', { nk, texto: 'Buscando o proxy na dash...' })
  const busca = await puxaProxyDaDash(nk)
  const px = proxyDoNumero(nk)
  // SEM PROXY NAO ABRE, E NAO TEM INTERRUPTOR (17/10/2026, palavras do Bruno: "eu quero que todos
  // os numeros, por padrao, exijam proxy e, sim, por padrao, todos eles tem que ter o IP do Brasil.
  // NAO TEM COMO DESATIVAR ISSO AQUI. Ja quero deixar isso como regra").
  //
  // A frase do erro diz PRA ONDE IR, e nao so que recusou: a proxy se escolhe num seletor do banco,
  // na Contingencia, e e um clique. Antes a saida pra proxy caida era desligar a trava da operacao
  // inteira, e o custo disso nao era desligar, era RELIGAR - ninguem religa.
  if (!px && !busca.excecao) {
    if (busca.rede) return desiste({ ok: false, erro: 'Não deu pra falar com a dash pra pegar o proxy deste número. Tente de novo em um minuto.' })
    return desiste({ ok: false, erro: 'Este número não tem proxy. Escolha uma em Contingência > Proxies, na dash.' })
  }
  if (!px && busca.excecao) {
    // AVISA SEMPRE, E COM A HORA: numero aberto sem proxy e uma excecao, e excecao silenciosa vira
    // regra. A barra mostra isto enquanto ele estiver aberto, pro vendedor saber em que pe esta.
    const falta = Math.max(1, Math.round((Number(busca.excecao.ate) - agoraCerto() / 1000) / 60))
    avisaCasca('sw:status', { nk, texto: 'Abrindo SEM PROXY, liberado por ' + (busca.excecao.por || 'direção') + '. Volta a exigir em ' + falta + ' min.' })
  }

  const ses = preparaSessao(nk)
  // `!!busca.excecao` e a unica coisa que autoriza sair pelo IP da maquina. Sem proxy e sem
  // liberacao a funcao ja voltou la em cima, entao aqui o nulo com liberacao e intencional.
  if (!(await aplicaProxy(ses, px, particaoDe(nk), !!busca.excecao))) {
    // A regra nao entrou: buraco negro e recusa, em vez de carregar o WhatsApp sem saber por onde sai.
    await aplicaProxy(ses, null, particaoDe(nk))
    return desiste({ ok: false, erro: 'O proxy não entrou nesta sessão. Tente abrir de novo.' })
  }

  // O PREFLIGHT SO RODA SE HOUVER PROXY. Com numero liberado, `px` e null e nao ha o que conferir:
  // a sessao sai pelo IP da maquina de propria vontade da direcao, e quem avisa isso e a linha de
  // cima. Testar o buraco negro aqui daria "o proxy nao respondeu" e fecharia a liberacao.
  if (TRAVA_PROXY && px) {
    avisaCasca('sw:status', { nk, texto: 'Conferindo o proxy...' })
    const teste = await testaSaida(particaoDe(nk))
    if (!teste.ok) {
      // Fail-closed: deixa a sessao no buraco negro, pra nada escapar depois.
      await aplicaProxy(ses, null, particaoDe(nk))
      return desiste({ ok: false, erro: 'O proxy não respondeu: ' + teste.erro })
    }
    // FECHA quando NAO SABE o pais, nao so quando sabe que e outro. Antes, resposta sem countryCode
    // passava - e o teste e http em texto claro, entao o proprio dono do proxy podia forjar.
    if (EXIGE_BRASIL && teste.pais !== 'BR') {
      await aplicaProxy(ses, null, particaoDe(nk))
      // A FRASE NAO FALA MAIS DE "EXIGENCIA LIGADA": nao ha o que desligar, e mandar a pessoa
      // procurar um interruptor que nao existe e o pior tipo de mensagem de erro.
      return desiste({ ok: false, erro: teste.pais
        ? 'Este proxy sai por ' + teste.pais + ', e o número só abre com IP do Brasil. Escolha outro em Contingência > Proxies.'
        : 'Não deu pra confirmar que o IP é do Brasil. Teste este proxy em Contingência > Proxies.' })
    }
    avisaCasca('sw:saida', { nk, ip: teste.ip, pais: teste.pais, cidade: teste.cidade, provedor: teste.provedor })
    // Sem await: abrir o numero nao espera a dash. Se nao chegar, a proxima abertura conta.
    contaPais(nk, teste.pais)
  }

  // Baixa o motor ANTES de criar a view: o preload pede ele de forma sincrona no inicio do
  // documento, e se nao estiver em maos ali, a injecao cai pro caminho tardio.
  await pegaMotor()

  // SEM O SERVICE WORKER DO WHATSAPP NA ABERTURA (ver tiraServiceWorker): e ele que deixava a tela
  // branca 10 s em toda abertura, e minutos quando o site redireciona.
  await tiraServiceWorker(nk, 'abrir')

  // A LIGACAO PELA PROXY (ver src/ligacao-proxy.js): o TURN local nasce ANTES da view, porque o
  // preload pede o codigo da pagina de forma sincrona no inicio do documento.
  const ligPelaProxy = !!((LIGACAO_PELA_PROXY || busca.lig) && px)
  let turn = null
  if (ligPelaProxy) {
    try {
      turn = await criaTurn({ proxy: px, log: (t) => anota('[ligacao] ' + nk + ' ' + t) })
      anota('[ligacao] ' + nk + ' TURN local na porta ' + turn.porta + ': a ligacao sai pela proxy')
    } catch (e) {
      anota('[ligacao] ' + nk + ' o TURN local nao subiu: ' + ((e && e.message) || e))
      contaLigacao(nk, { ev: 'turn_falhou', erro: (e && e.message) || String(e) })
    }
  }

  const view = new WebContentsView({
    webPreferences: {
      partition: particaoDe(nk),
      preload: path.join(__dirname, 'preload-wa.js'),
      // SANDBOX LIGADO: esta view roda a pagina da Meta e um motor de 500 KB baixado da rede. O
      // preload so usa contextBridge, ipcRenderer e webFrame, que funcionam com sandbox, entao
      // desligar nao compraria nada e tiraria a caixa de areia do sistema operacional.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      backgroundThrottling: false,
    },
  })
  // TETO DE OUVINTES EXPLICITO. O padrao do Node e 10 e o Electron registra os dele (loadURL
  // sozinho poe tres por navegacao), entao uma pagina que recarrega sozinha - o WhatsApp faz isso -
  // enche o console de MaxListenersExceededWarning sem que haja vazamento no nosso codigo. O aviso
  // em si nao e o problema; o problema e ele ESCONDER um vazamento de verdade no meio do barulho.
  // 40 e folga pra recarga normal e ainda grita se algo passar disso.
  try { view.webContents.setMaxListeners(40) } catch (_) { /* ok */ }
  const s = { view, nk, numero, carregado: false, ultimoUso: Date.now() }
  if (ligPelaProxy) {
    s.turn = turn
    // FALHA FECHADA: com o modo ligado, nada de UDP direto nesta view. Sem o TURN, a ligacao nao monta,
    // e e isso que se quer: melhor nao ligar do que ligar pela internet de casa.
    try { view.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp') } catch (e) { anota('[ligacao] ' + nk + ' politica nao entrou: ' + e.message) }
    // O registro da pagina ([sw-lig]) vai pro log do app, e o resumo de cada ligacao vai pro servidor.
    const resumo = resumoDaLigacao(nk)
    view.webContents.on('console-message', (ev, ...resto) => {
      const msg = String((ev && ev.message) || resto[1] || '')
      if (!msg.startsWith('[sw-lig]')) return
      anota('[ligacao] ' + nk + ' ' + msg.slice(9))
      resumo(msg.slice(9))
    })
  }
  abertos.set(nk, s)
  particaoDoWc.set(view.webContents.id, particaoDe(nk))
  vigiaPareamento(s)

  // A ULTIMA VEZ QUE O VENDEDOR MEXEU NESTE NUMERO (teclado ou mouse). O conserto da pagina surda
  // (confereCaptura) nunca recarrega o numero que a pessoa esta usando agora.
  view.webContents.on('before-input-event', () => { s.mexeuEm = Date.now() })
  view.webContents.on('did-finish-load', () => {
    s.carregado = true
    avisaCasca('sw:aberto', { nk })
    injetaPainel(s)
  })
  // O RENDERER MORREU: ate hoje isso dava TELA BRANCA e mais nada.
  //
  // O Bruno ficou cinco minutos olhando uma tela branca que nao sincronizava: a pasta da particao
  // nao crescia um byte e o processo nao gastava CPU. Parado, nao carregando. O Electron avisa isso
  // por `render-process-gone` e ninguem estava escutando, entao o app nao tinha como contar - e
  // "esta sincronizando, espera" e exatamente a leitura errada que custa meia hora de alguem.
  view.webContents.on('render-process-gone', (_e, d) => {
    const motivo = (d && d.reason) || 'desconhecido'
    anota('[numero] ' + nk + ' o WhatsApp caiu: ' + motivo + (d && d.exitCode != null ? ' (codigo ' + d.exitCode + ')' : ''))
    avisaCasca('sw:erro', {
      nk,
      erro: motivo === 'oom'
        ? 'O WhatsApp deste número ficou sem memória. Feche algum outro número e abra este de novo.'
        : 'A tela deste número caiu (' + motivo + '). Clique em Tentar de novo.',
    })
  })
  // Pagina que trava de vez em quando tambem conta, e o Electron sabe antes de voce.
  view.webContents.on('unresponsive', () => {
    anota('[numero] ' + nk + ' parou de responder')
    avisaCasca('sw:status', { nk, texto: 'Esta tela parou de responder. Se não voltar, feche e abra o número.' })
  })
  view.webContents.on('responsive', () => { anota('[numero] ' + nk + ' voltou a responder') })

  view.webContents.on('did-fail-load', (_e, code, desc, url, ehPrincipal) => {
    if (code === -3) return                       // navegacao abortada, normal
    // SO O QUADRO PRINCIPAL. Um subframe do proprio WhatsApp falhando nao e o numero caindo, e
    // avisar a casca fazia a tela do numero que o vendedor estava usando sumir.
    if (ehPrincipal === false) return
    if (url && !String(url).startsWith(WA_URL)) return
    avisaCasca('sw:erro', { nk, erro: desc + ' (' + code + ')' })
  })

  janela.contentView.addChildView(view)
  view.setBounds(areaConteudo())
  // CARREGAMENTO QUE NAO TERMINA (16/10/2026). O Bruno ficou minutos numa tela branca e o 1.4.0
  // nao disse nada - porque o processo NAO morreu e NAO estava travado: ele estava vivo, a rede
  // viva, e o WhatsApp Web simplesmente nunca terminava de carregar. Esse caso nao dispara
  // `render-process-gone` nem `unresponsive`, entao precisa de relogio proprio.
  //
  // 45 segundos: o WhatsApp Web numa conta grande leva uns 15 a 20 pela rede do vendedor, com
  // proxy no meio. O dobro disso nao e lentidao, e emperro.
  const relogioCarga = setTimeout(() => {
    if (s.carregado) return
    anota('[numero] ' + nk + ' nao terminou de carregar em 45s')
    avisaCasca('sw:status', {
      nk,
      texto: 'O WhatsApp deste número não terminou de carregar. Feche e abra de novo; se repetir, avise a direção.',
    })
  }, 45000)
  // QUANTO A ABERTURA LEVOU, uma linha por abertura (24/11/2026). Ate aqui o log so falava quando
  // passava de 45 s, e "abriu em 3 s" ou "em 14 s" era invisivel: nao dava pra saber se o conserto
  // do Service Worker valeu no computador de cada um.
  const carregaDesde = Date.now()
  view.webContents.once('did-finish-load', () => {
    clearTimeout(relogioCarga)
    anota('[numero] ' + nk + ' carregou em ' + Math.round((Date.now() - carregaDesde) / 100) / 10 + ' s')
  })
  view.webContents.once('destroyed', () => clearTimeout(relogioCarga))

  // A VIGIA DA TELA BRANCA comeca em toda navegacao de verdade da pagina (a primeira, o recarregar do
  // painel e as que o proprio WhatsApp faz). Ver vigiaBranco.
  view.webContents.on('did-start-navigation', (e, url, noLugar, principal) => {
    const ehPrincipal = (e && typeof e.isMainFrame === 'boolean') ? e.isMainFrame : !!principal
    const mesmoDoc = (e && typeof e.isSameDocument === 'boolean') ? e.isSameDocument : !!noLugar
    if (ehPrincipal && !mesmoDoc) vigiaBranco(s)
  })
  view.webContents.loadURL(WA_URL)
  // SO VAI PRA TELA SE AINDA FOR O QUE ELE QUER.
  //
  // E PRECISA ESCONDER DE VERDADE: WebContentsView nasce VISIVEL. So deixar de chamar mostra()
  // nao bastava - a view do numero lento entrava por cima do numero que o vendedor escolheu
  // depois, e ele ficava conversando numa tela que nao era a que a barra mostrava marcada.
  const aindaQuero = !meu || meu === pedidoAtual
  if (aindaQuero) mostra(nk)
  else {
    view.setVisible(false)
    if (ativoAgora) mostra(ativoAgora)     // reempilha o que ele escolheu
    avisaCasca('sw:aberto', { nk })
  }
  return { ok: true, naTela: aindaQuero }
}

function mostra(nk) {
  // NUMERO FECHADO NAO VIRA ATIVO. Sem esta guarda, mostra() de um nk que nao esta em `abertos`
  // escondia TODAS as views e ainda gravava ativoAgora com um numero que nao existe: a tela ficava
  // preta, o painel passava a falar de um numero fechado e o Fechar do painel nao achava nada.
  if (!abertos.has(nk)) { avisaCasca('sw:ativo', { nk: ativoAgora }); return }
  // NUMERO DESTACADO NAO VEM PRA CA: ele mora na janela dele. Trazer a view de volta aqui a
  // arrancaria de dentro da outra janela, que ficaria em branco - o vendedor teria duas janelas e
  // um WhatsApp so. Clicar nele FOCA a janela dele, que e o que ele quer dizer com o clique.
  const d = destacados.get(nk)
  if (d) {
    if (d.win && !d.win.isDestroyed()) { d.win.show(); d.win.focus() }
    const s = abertos.get(nk)
    if (s) s.ultimoUso = Date.now()
    avisaCasca('sw:ativo', { nk: ativoAgora })
    return
  }
  const area = areaConteudo()
  for (const [chave, s] of abertos) {
    if (destacados.has(chave)) continue      // mora noutra janela: nao e irmao desta
    if (chave === nk) {
      s.ultimoUso = Date.now()
      s.view.setVisible(true)
      s.view.setBounds(area)
      janela.contentView.addChildView(s.view)   // re-adicionar traz pra frente
    } else {
      s.view.setVisible(false)
    }
  }
  ativoAgora = nk
  avisaCasca('sw:ativo', { nk })
  reposiciona()
  hibernaSePrecisar()
}

function escondeTodos() {
  for (const s of abertos.values()) { if (!destacados.has(s.nk)) s.view.setVisible(false) }
  ativoAgora = ''
  avisaCasca('sw:ativo', { nk: '' })
  reposiciona()
}

// HIBERNACAO. O Chromium NUNCA compartilha processo entre particoes diferentes, entao cada numero
// aberto e um navegador inteiro: foi medido ~430 MB so na tela de QR, e 600 MB a 2 GB logado com
// conversa. Sem teto, o vendedor abre oito numeros e a maquina dele morre.
//
// Quando passa do teto, fecha o que esta parado ha mais tempo (e nunca o que esta na tela). A
// sessao fica no disco, entao reabrir e so recarregar: NAO pede QR de novo.
//
// O PRECO, e e honesto dizer: numero hibernado para de capturar mensagem enquanto estiver fechado.
// Por isso o teto e configuravel e o padrao e 6, nao 2.
// QUEM PODE SER HIBERNADO, do mais parado pro menos. Funcao propria pra o teste de ponta a ponta
// exercitar ESTA regra, e nao uma copia dela: o filtro que protege o numero destacado e invisivel
// quando esta certo e silencioso quando some - sem ele o app fecha o WhatsApp que o vendedor esta
// olhando na outra janela.
function candidatosHibernacao() {
  // NA TELA DE QUALQUER JANELA, e com disparo vivo em QUALQUER numero.
  const naTela = new Set([ativoAgora, ...destacados.keys()].filter(Boolean))
  return [...abertos.values()]
    .filter((s) => !naTela.has(s.nk) && !disparos.has(s.nk) && !autoNoAr.has(s.nk))
    .sort((a, b) => (a.ultimoUso || 0) - (b.ultimoUso || 0))
    .map((s) => s.nk)
}

function hibernaSePrecisar() {
  // O PISO SOBE COM AS JANELAS: com duas janelas abertas e teto 1, a hibernacao fecharia sem parar
  // o que o vendedor acabou de abrir.
  const teto = Math.max(1 + destacados.size, Number(config.maxAbertos) || 6)
  if (abertos.size <= teto) return
  // O NUMERO QUE ESTA DISPARANDO TAMBEM NAO PODE SER FECHADO.
  //
  // Ele acabou de sair da tela (o vendedor trocou pra atender outro lead), logo e justamente o de
  // ultimoUso mais velho: a hibernacao fechava ele no meio do funil e o painel dizia "o numero foi
  // fechado, o funil parou aqui". Metade do funil ia pro lead e a outra metade nao, por causa de
  // uma decisao de memoria.
  const candidatos = candidatosHibernacao().map((nk) => abertos.get(nk)).filter(Boolean)
  while (abertos.size > teto && candidatos.length) {
    const s = candidatos.shift()
    console.log('[memoria] hibernando ' + s.nk + ' (teto de ' + teto + ' sessoes abertas)')
    fechaNumero(s.nk)
    avisaCasca('sw:hibernou', { nk: s.nk })
  }
}

// GRAVA A SESSAO NO DISCO AGORA, sem esperar o Chromium achar que e hora.
//
// O pareamento do WhatsApp Web mora em IndexedDB, e o Chromium grava quando quer: num fechamento
// a forca (gerenciador de tarefas, queda de luz, travamento) o que estava so na memoria SOME, e o
// numero volta pedindo QR. O Bruno pediu em letra maiuscula que sessao ficasse salva, entao nao da
// pra confiar no momento escolhido pelo navegador: a gente manda gravar ao fechar, ao hibernar e
// ao sair. E barato e so acontece nessas tres horas.
function salvaSessao(particao) {
  try {
    const ses = session.fromPartition(particao)
    ses.flushStorageData()
    if (ses.cookies && ses.cookies.flushStore) ses.cookies.flushStore().catch(() => {})
  } catch (_) { /* ok */ }
}

function fechaNumero(nk) {
  const s = abertos.get(nk)
  if (!s) return
  // SE ELE ESTAVA DESTACADO, a janela dele vai junto: janela com o WhatsApp fechado seria uma
  // janela preta sem saida. O `devolve` tira a view de la antes de ela ser destruida.
  if (destacados.has(nk)) {
    const d = destacados.get(nk)
    devolve(nk)
    try { if (d.win && !d.win.isDestroyed()) d.win.destroy() } catch (_) { /* ok */ }
  }
  // SAI DA TELA NA HORA, e o resto (conferir se esta conectado, gravar, mandar pra nuvem, soltar o
  // aluguel) segue na `despedida`. Quem chama isto (hibernacao, Fechar, sair) conta com o numero
  // fora de `abertos` quando a funcao volta.
  try { janela.contentView.removeChildView(s.view) } catch (_) { /* ok */ }
  if (s.turn) { try { s.turn.fecha() } catch (_) { /* ok */ } s.turn = null }
  abertos.delete(nk)
  emFundo.delete(nk)
  if (ativoAgora === nk) ativoAgora = ''
  avisaCasca('sw:fechado', { nk })
  reposiciona()
  const p = despedida(nk, s)
    .catch((e) => anota('[nuvem] fechamento de ' + nk + ' estourou: ' + ((e && e.stack) || e)))
    .finally(() => { if (despedidas.get(nk) === p) despedidas.delete(nk) })
  despedidas.set(nk, p)
}

// ──────────────────────────────────────────────────────────────────────────────────────────────
// A SESSAO DO NUMERO NA NUVEM (19/10/2026, pedido do Bruno).
//
// Ate aqui a sessao do WhatsApp morava SO no disco de quem pareou. O Bruno pareia os numeros do
// time no PC dele, com os celulares principais no LDPlayer de la, e o vendedor trabalha no PC do
// vendedor: la o numero pedia QR de novo, e o celular que le o QR estava na casa do Bruno. Palavras
// dele: "toda vez que eu fechar o WhatsApp, ele salve todos os cookies, todas as informacoes, para
// que quando o meu vendedor abrir na maquina dele e clicar nesse mesmo telefone, ele consiga abrir o
// WhatsApp e comecar a vender".
//
// O QUE VAI: as pastas IndexedDB e Local Storage da particao, que e onde o WhatsApp Web guarda o
// pareamento (as chaves do aparelho vinculado). E o mesmo recorte que o RemoteAuth do
// whatsapp-web.js usa pra levar sessao de um servidor pro outro. Os cookies vao a parte, exportados
// pelo Electron (ver cookiesDaParticao). Cache, Service Worker e GPU ficam: sao refeitos sozinhos.
//
// COMO VAI: cada arquivo cifrado com AES-256-GCM (chave do numero, guardada no servidor) e mandado
// pelo hash do conteudo. O LevelDB nao reescreve um .ldb depois de pronto, entao fechar de novo so
// manda o que mudou - em geral o .log e o MANIFEST, uns poucos MB.
//
// QUANDO VAI: ao fechar o numero (Fechar, hibernacao, sair, fechar o app), e SO se ele estava
// conectado. Mandar a tela do QR por cima de uma sessao boa apagaria o pareamento pra todo mundo.
// O aluguel do numero fica preso ate o envio terminar: assim ninguem abre no outro computador a
// versao de antes do fechamento.
//
// QUANDO VOLTA: ao abrir, se a nuvem tem versao mais nova que a daqui, baixa ANTES de carregar o
// WhatsApp (ver trazDaNuvem e geracaoDe).
const crypto = require('node:crypto')
const PASTAS_DA_SESSAO = ['IndexedDB', 'Local Storage']
// LOCK e trava do proprio LevelDB (o Chromium segura ele aberto); LOG e diario de texto.
const FORA_DA_SESSAO = new Set(['LOCK', 'LOG', 'LOG.old'])
const PEDACO = 32 * 1024 * 1024
const despedidas = new Map()     // nk -> fechamento em curso (conferir, gravar, mandar, soltar)
const emFundo = new Set()        // numeros abertos escondidos pela passada de sobeAsAntigas
const nuvemEstado = new Map()    // nk -> { st: enviando|baixando|salvo|erro, txt, ts }
const espera = (ms) => new Promise((r) => setTimeout(r, ms))
const baseApi = () => String(config.apiBase).replace(/\/+$/, '')
const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',') + ' MB'
const hashDe = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const pedacosDe = (n) => Math.max(1, Math.ceil((n + 28) / PEDACO))   // 28 = iv (12) + etiqueta (16)

function marcaNuvem(nk, st, txt) {
  nuvemEstado.set(nk, { st, txt: String(txt || ''), ts: Date.now() })
  avisaCasca('sw:nuvem', { nk, st, txt: String(txt || '') })
}

// Os arquivos da sessao, com o caminho relativo em barra normal (e o que vai no manifesto).
function arquivosDaSessao(dir) {
  const out = []
  const anda = (rel) => {
    let itens
    try { itens = fs.readdirSync(path.join(dir, ...rel.split('/')), { withFileTypes: true }) } catch (_) { return }
    for (const it of itens) {
      const r = rel + '/' + it.name
      if (it.isDirectory()) anda(r)
      else if (it.isFile() && !FORA_DA_SESSAO.has(it.name)) out.push({ rel: r, abs: path.join(dir, ...r.split('/')) })
    }
  }
  for (const raiz of PASTAS_DA_SESSAO) anda(raiz)
  return out
}
// TEM SESSAO DO WHATSAPP NESTA PASTA? A base de dados do WhatsApp Web e o que diz.
function temSessaoNoDisco(dir) {
  try { return fs.existsSync(path.join(dir, 'IndexedDB', 'https_web.whatsapp.com_0.indexeddb.leveldb', 'CURRENT')) } catch (_) { return false }
}

// A TROCA DE COPIA NAO PODE SER CALADA (05/11/2026, o caso do Bryan).
//
// Ele usa o mesmo numero em DOIS computadores. Cada um guarda a propria copia do WhatsApp, e a
// nuvem leva UMA copia inteira por vez: a do ultimo que fechou o numero. Ao abrir no outro, o app
// trazia a copia de la e as conversas feitas aqui sumiam da tela do WhatsApp - sem aviso nenhum,
// entao a equipe inteira achou que era erro do WhatsApp. O WhatsApp nao devolve o que nao esta na
// copia, e nao da pra juntar as duas: o que da pra fazer e DIZER, na hora, o que esta acontecendo.
// Quando esta maquina mexeu na sessao pela ultima vez.
function mexidoDaParticao(dir) {
  let maior = 0
  for (const a of arquivosDaSessao(dir)) {
    try { const t = fs.statSync(a.abs).mtimeMs; if (t > maior) maior = t } catch (_) { /* sumiu no meio, nao conta */ }
  }
  return maior
}
// A folga existe porque o proprio fechamento ainda grava uns segundos depois de mandar pra nuvem.
const FOLGA_NAO_SALVO_MS = 180000
function trabalhoNaoSalvo(mexidoMs, salvoMs) {
  const m = Number(mexidoMs) || 0
  if (!m) return false            // nao ha copia nenhuma nesta maquina: nada se perde
  const s = Number(salvoMs) || 0
  if (!s) return true             // tem copia aqui e ela NUNCA foi salva na nuvem
  return m > s + FOLGA_NAO_SALVO_MS
}
// "hoje as 00:49", "ontem as 23:10", "em 03/11 as 22:44". O carimbo da nuvem vem em SEGUNDOS.
function quandoFoiSalva(ts) {
  const ms = (Number(ts) || 0) * 1000
  if (!ms) return ''
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  const mesmoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  const hoje = new Date()
  if (mesmoDia(d, hoje)) return 'hoje às ' + hh
  if (mesmoDia(d, new Date(hoje.getTime() - 86400000))) return 'ontem às ' + hh
  return 'em ' + String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + ' às ' + hh
}
// O CAMINHO QUE VEM DO SERVIDOR VIRA ARQUIVO NO DISCO DO VENDEDOR: so dentro da particao nova, so nas
// duas pastas da sessao. O worker ja confere, e aqui confere de novo, porque e daqui que o arquivo
// sai escrito.
function caminhoSeguro(dir, rel) {
  const r = String(rel || '')
  if (!/^(IndexedDB|Local Storage|SellWave)\/[A-Za-z0-9 ._\-/]{1,300}$/.test(r)) return ''
  if (r.split('/').some((x) => x === '' || x === '.' || x === '..')) return ''
  const abs = path.resolve(dir, ...r.split('/'))
  return abs.startsWith(path.resolve(dir) + path.sep) ? abs : ''
}

function cifraArquivo(chave, buf) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv)
  const corpo = Buffer.concat([c.update(buf), c.final()])
  return Buffer.concat([iv, corpo, c.getAuthTag()])
}
function decifraArquivo(chave, enc) {
  if (enc.length < 28) throw new Error('pedaço curto demais')
  const d = crypto.createDecipheriv('aes-256-gcm', chave, enc.subarray(0, 12))
  d.setAuthTag(enc.subarray(enc.length - 16))
  return Buffer.concat([d.update(enc.subarray(12, enc.length - 16)), d.final()])
}

// OS COOKIES VAO JUNTO (19/10/2026, pedido do Bruno com o print do AdsPower, que exporta o JSON de
// cookies de cada perfil: wa_csrf, wa_lang_pref, wa_ul...).
//
// POR QUE NAO COPIAR O ARQUIVO Network/Cookies: ele e um SQLite que o Chromium segura aberto e reescreve
// quando quer, e o formato (com ou sem cifra - neste build, conferido em 19/10, os valores estao em
// texto) e detalhe interno do Chromium que muda entre versoes. O `session.cookies.get` entrega o que
// vale, do jeito que vale, com qualquer formato; eles viajam como um JSON (cifrado como o resto, em
// SellWave/cookies.json) e voltam pelo `cookies.set` na particao nova, antes de o WhatsApp carregar. Medido no teste de ponta a ponta: o
// numero abre conectado mesmo SEM eles; vao pra outra maquina ficar igual a esta.
const ARQ_COOKIES = 'SellWave/cookies.json'
async function cookiesDaParticao(particao) {
  try {
    const lista = await session.fromPartition(particao).cookies.get({})
    return lista.map((c) => ({
      name: c.name, value: c.value, domain: c.domain, hostOnly: !!c.hostOnly, path: c.path || '/',
      secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: c.sameSite || 'unspecified',
      ...(c.session || !c.expirationDate ? {} : { expirationDate: c.expirationDate }),
    }))
  } catch (e) { anota('[nuvem] nao li os cookies: ' + ((e && e.message) || e)); return [] }
}
async function poeCookies(particao, lista) {
  const ses = session.fromPartition(particao)
  const agora = Date.now() / 1000
  let postos = 0
  for (const c of (Array.isArray(lista) ? lista : [])) {
    if (!c || !c.name || !c.domain || (c.expirationDate && c.expirationDate < agora)) continue
    const host = String(c.domain).replace(/^\./, '')
    try {
      await ses.cookies.set({
        url: (c.secure ? 'https://' : 'http://') + host + (c.path || '/'),
        name: c.name, value: String(c.value || ''), path: c.path || '/',
        ...(c.hostOnly ? {} : { domain: c.domain }),
        secure: !!c.secure, httpOnly: !!c.httpOnly,
        // SEMPRE, inclusive 'unspecified': omitido, o `cookies.set` grava 'lax' e o cookie volta diferente.
        sameSite: ['unspecified', 'no_restriction', 'lax', 'strict'].includes(c.sameSite) ? c.sameSite : 'unspecified',
        ...(c.expirationDate ? { expirationDate: c.expirationDate } : {}),
      })
      postos++
    } catch (_) { /* um cookie recusado nao impede os outros */ }
  }
  try { await ses.cookies.flushStore() } catch (_) { /* ok */ }
  return postos
}

// N de cada vez, e o primeiro erro para os outros (o que ja estava no ar termina, mas nada novo sai).
async function emParalelo(itens, n, fn) {
  let i = 0
  let falha = null
  const corre = async () => {
    while (!falha && i < itens.length) {
      const k = i++
      try { await fn(itens[k], k) } catch (e) { falha = falha || e }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, corre))
  if (falha) throw falha
}

async function sessaoMeta(nk) {
  const r = await fetch(baseApi() + '/api/swweb/sessao?nk=' + encodeURIComponent(nk), { headers: cabecalhos(), signal: AbortSignal.timeout(20000) })
  ajustaRelogio(r)
  const d = await r.json().catch(() => null)
  if (!r.ok || !d || !d.ok) {
    const e = new Error((d && (d.error || d.erro)) || ('a dash respondeu ' + r.status))
    e.status = r.status
    throw e
  }
  return d
}

// UM PEDACO, com tres tentativas. Erro 4xx nao repete: e recusa, nao rede.
async function pedaco(metodo, nk, h, i, corpo) {
  const url = baseApi() + '/api/swweb/sessao/obj?nk=' + encodeURIComponent(nk) + '&h=' + h + '&i=' + i
  let ultimo = null
  for (let t = 0; t < 3; t++) {
    if (t) await espera(800 * t)
    let r
    try {
      r = await fetch(url, {
        method: metodo,
        headers: { Authorization: 'Bearer ' + config.token, 'x-sw-maquina': maquinaId(), ...(corpo ? { 'content-type': 'application/octet-stream' } : {}) },
        body: corpo || undefined,
        signal: AbortSignal.timeout(180000),
      })
      if (r.ok) return metodo === 'GET' ? Buffer.from(await r.arrayBuffer()) : true
    } catch (e) { ultimo = e; continue }   // rede: tenta de novo
    const d = await r.json().catch(() => null)
    ultimo = new Error((d && (d.error || d.erro)) || ('a dash respondeu ' + r.status))
    if (r.status < 500 && r.status !== 429) throw ultimo
  }
  throw ultimo || new Error('sem resposta da dash')
}

// MANDA A SESSAO DAQUI PRA NUVEM. Precisa estar com o aluguel do numero (o servidor confere).
async function enviaSessao(nk) {
  const dir = pastaDaParticao(nk, geracaoDe(nk))
  if (!temSessaoNoDisco(dir)) return { ok: false, pulou: 'sem sessão no disco' }
  const meta = await sessaoMeta(nk)
  const local = (config.sessoes && config.sessoes[nk]) || {}
  const base = Number(local.ver) || 0
  // A NUVEM ESTA NA FRENTE DESTA COPIA: alguem salvou depois da versao que esta aqui. Mandar daqui
  // seria voltar o numero no tempo; o servidor recusaria de qualquer jeito.
  if (Number(meta.ver) !== base) return { ok: false, conflito: true, ver: Number(meta.ver) || 0 }
  const chave = Buffer.from(String(meta.chave || ''), 'base64')
  if (chave.length !== 32) throw new Error('a chave da sessão veio errada')
  const laNaNuvem = new Set((Array.isArray(meta.manifesto) ? meta.manifesto : []).map((e) => e && (e.h + ':' + e.k)))
  const manifesto = []
  const subir = new Map()
  const itens = arquivosDaSessao(dir)
  // Os cookies entram como um arquivo a mais, que so existe na memoria (ver cookiesDaParticao).
  const ck = await cookiesDaParticao(particaoDe(nk))
  if (ck.length) itens.push({ rel: ARQ_COOKIES, buf: Buffer.from(JSON.stringify(ck)) })
  for (const a of itens) {
    let buf = a.buf
    if (!buf) { try { buf = fs.readFileSync(a.abs) } catch (e) { if (e && e.code === 'ENOENT') continue; throw e } }
    const h = hashDe(buf)
    const k = pedacosDe(buf.length)
    manifesto.push({ p: a.rel, h, n: buf.length, k })
    if (!laNaNuvem.has(h + ':' + k) && !subir.has(h)) subir.set(h, { abs: a.abs, buf: a.buf, h, n: buf.length, k })
  }
  if (!manifesto.length) return { ok: false, pulou: 'sem arquivos' }
  const total = [...subir.values()].reduce((t, x) => t + x.n, 0)
  let feito = 0
  marcaNuvem(nk, 'enviando', 'Salvando na nuvem' + (total ? ' (' + mb(total) + ')' : '') + '...')
  await emParalelo([...subir.values()], 3, async (x) => {
    const buf = x.buf || fs.readFileSync(x.abs)
    // O ARQUIVO MUDOU ENTRE A LEITURA E O ENVIO: alguma coisa ainda esta escrevendo na sessao, e uma
    // copia feita assim pode nao abrir. Melhor nao mandar esta vez do que mandar quebrada.
    if (hashDe(buf) !== x.h) throw new Error('a sessão mudou no meio do envio')
    const enc = cifraArquivo(chave, buf)
    for (let i = 0; i < x.k; i++) await pedaco('PUT', nk, x.h, i, enc.subarray(i * PEDACO, (i + 1) * PEDACO))
    feito += x.n
    if (total > 4 * 1048576) marcaNuvem(nk, 'enviando', 'Salvando na nuvem ' + mb(feito) + ' de ' + mb(total))
  })
  const r = await fetch(baseApi() + '/api/swweb/sessao/fim', {
    method: 'POST', headers: cabecalhos(), body: JSON.stringify({ nk, base, manifesto }), signal: AbortSignal.timeout(60000),
  })
  ajustaRelogio(r)
  const d = await r.json().catch(() => null)
  if (d && d.conflito) return { ok: false, conflito: true, ver: Number(d.ver) || 0 }
  if (!r.ok || !d || !d.ok) throw new Error((d && (d.error || d.erro)) || ('a dash respondeu ' + r.status))
  config.sessoes = config.sessoes || {}
  config.sessoes[nk] = { ...local, ver: Number(d.ver) || base + 1, gen: geracaoDe(nk), em: Date.now() }
  gravarConfig()
  return { ok: true, ver: Number(d.ver) || base + 1, bytes: manifesto.reduce((t, e) => t + e.n, 0), mandou: total }
}

// BAIXA A VERSAO DA NUVEM PRA UMA PASTA NOVA e vira a particao do numero pra ela.
async function baixaSessao(nk, meta) {
  const chave = Buffer.from(String(meta.chave || ''), 'base64')
  if (chave.length !== 32) throw new Error('a chave da sessão veio errada')
  const lista = Array.isArray(meta.manifesto) ? meta.manifesto : []
  const genVelha = geracaoDe(nk)
  const dirVelho = pastaDaParticao(nk, genVelha)
  let genNova = Date.now().toString(36)
  while (fs.existsSync(pastaDaParticao(nk, genNova))) genNova = (Date.now() + Math.floor(Math.random() * 1e6)).toString(36)
  const dirNovo = pastaDaParticao(nk, genNova)
  // O QUE JA ESTA AQUI NAO DESCE DE NOVO: arquivo igual (mesmo hash) na pasta de hoje e copiado do
  // disco. E o caso de quem so ficou uma versao atras.
  const precisa = new Set(lista.map((e) => String(e && e.h)))
  const temAqui = new Map()
  for (const a of arquivosDaSessao(dirVelho)) {
    try { const b = fs.readFileSync(a.abs); const h = hashDe(b); if (precisa.has(h) && !temAqui.has(h)) temAqui.set(h, a.abs) } catch (_) { /* fica pra baixar */ }
  }
  const total = lista.filter((e) => !temAqui.has(e.h)).reduce((t, e) => t + (Number(e.n) || 0), 0)
  let feito = 0
  marcaNuvem(nk, 'baixando', 'Baixando a sessão salva' + (total ? ' (' + mb(total) + ')' : '') + '...')
  try {
    fs.mkdirSync(dirNovo, { recursive: true })
    await emParalelo(lista, 3, async (e) => {
      const destino = caminhoSeguro(dirNovo, e && e.p)
      const k = Number(e && e.k) || 0
      if (!destino || !/^[0-9a-f]{64}$/.test(String(e && e.h)) || k < 1 || k > 200) throw new Error('a lista de arquivos da nuvem veio estranha')
      fs.mkdirSync(path.dirname(destino), { recursive: true })
      let buf = null
      if (temAqui.has(e.h)) {
        try { buf = fs.readFileSync(temAqui.get(e.h)); if (hashDe(buf) !== e.h) buf = null } catch (_) { buf = null }
      }
      if (!buf) {
        const partes = []
        for (let i = 0; i < k; i++) partes.push(await pedaco('GET', nk, e.h, i))
        buf = decifraArquivo(chave, Buffer.concat(partes))
        if (hashDe(buf) !== e.h) throw new Error('um arquivo da sessão veio diferente do que foi salvo')
        feito += buf.length
        if (total > 4 * 1048576) {
          marcaNuvem(nk, 'baixando', 'Baixando a sessão salva ' + mb(feito) + ' de ' + mb(total))
          avisaCasca('sw:status', { nk, texto: 'Baixando a sessão salva deste número: ' + mb(feito) + ' de ' + mb(total) })
        }
      }
      fs.writeFileSync(destino, buf)
    })
  } catch (e) {
    try { fs.rmSync(dirNovo, { recursive: true, force: true }) } catch (_) { /* fica pro lixo */ }
    throw e
  }
  // O CACHE DO WHATSAPP VEM JUNTO DA PASTA VELHA (20/10/2026, "o WhatsApp esta demorando muito pra
  // carregar"). Particao nova nasce sem cache, sem Service Worker e sem codigo compilado, entao o
  // WhatsApp baixava o aplicativo inteiro de novo pela proxy (medido: 1 a 2 s so pra abrir cada
  // conexao, 5 a 13 Mbit/s). Isso nao e sessao - e o mesmo site pra qualquer numero -, entao copiar
  // do disco desta maquina e seguro. So quando a pasta velha esta PARADA: com a particao viva neste
  // app (o Chromium segura o LevelDB dela), a copia pegaria arquivo no meio de uma gravacao.
  try {
    let viva = false
    try { fs.readFileSync(path.join(dirVelho, 'Local Storage', 'leveldb', 'LOCK')) } catch (e) { viva = !!(e && e.code === 'EBUSY') }
    if (!viva && fs.existsSync(dirVelho)) {
      for (const p of ['Cache', 'Code Cache', 'Service Worker']) {
        const de = path.join(dirVelho, p)
        if (fs.existsSync(de)) fs.cpSync(de, path.join(dirNovo, p), { recursive: true, force: false, errorOnExist: false, filter: (src) => path.basename(src) !== 'LOCK' })
      }
    }
  } catch (e) { anota('[nuvem] ' + nk + ' nao copiou o cache do WhatsApp (abre igual, so mais devagar): ' + ((e && e.message) || e)) }
  config.sessoes = config.sessoes || {}
  config.sessoes[nk] = { ver: Number(meta.ver) || 0, gen: genNova, em: Date.now() }
  if (fs.existsSync(dirVelho)) config.lixo = [...(Array.isArray(config.lixo) ? config.lixo : []), { nome: path.basename(dirVelho), em: Date.now() }]
  gravarConfig()
}

// ANTES DE ABRIR: a nuvem tem versao mais nova que a daqui? Entao baixa.
//
// SE A DASH NAO RESPONDER SOBRE A SESSAO, ABRE COM A DAQUI. O aluguel acabou de passar (a dash
// estava de pe um segundo atras), entao isso e soluco, e travar o numero do vendedor por causa da
// nuvem seria trocar "pode estar uma versao atras" por "nao trabalha". Ja se a dash RESPONDEU que ha
// versao nova e o download falhou, nao abre: abrir a velha por cima de uma nova e o caso que
// desconecta.
async function trazDaNuvem(nk) {
  if (!config.token) return { ok: true }
  let meta
  try { meta = await sessaoMeta(nk) } catch (e) {
    anota('[nuvem] ' + nk + ' sem resposta sobre a sessao, abre com a daqui: ' + ((e && e.message) || e))
    return { ok: true, semNuvem: true }
  }
  const local = (config.sessoes && config.sessoes[nk]) || {}
  const ver = Number(meta.ver) || 0
  if (!(ver > (Number(local.ver) || 0)) || !Array.isArray(meta.manifesto) || !meta.manifesto.length) {
    if (ver) marcaNuvem(nk, 'salvo', 'Sessão salva na nuvem')
    return { ok: true }
  }
  // O QUE ESTA NESTA MAQUINA VAI SAIR DA FRENTE (ver mexidoDaParticao): mede ANTES de baixar.
  const perde = trabalhoNaoSalvo(mexidoDaParticao(pastaDaParticao(nk, geracaoDe(nk))), Number(local.em) || 0)
  avisaCasca('sw:status', { nk, texto: 'Baixando a sessão salva deste número...' })
  try {
    await baixaSessao(nk, meta)
    // OS COOKIES QUE VIERAM JUNTO entram na particao nova antes de o WhatsApp carregar, e o JSON sai
    // do disco: o lugar deles e o banco de cookies do Chromium, cifrado por esta maquina.
    let postos = 0
    const arqCk = path.join(pastaDaParticao(nk, geracaoDe(nk)), ...ARQ_COOKIES.split('/'))
    try {
      if (fs.existsSync(arqCk)) {
        postos = await poeCookies(particaoDe(nk), JSON.parse(fs.readFileSync(arqCk, 'utf8')))
        fs.rmSync(path.dirname(arqCk), { recursive: true, force: true })
      }
    } catch (e) { anota('[nuvem] ' + nk + ' cookies da nuvem nao entraram: ' + ((e && e.message) || e)) }
    const quando = quandoFoiSalva(meta.ts)
    anota('[nuvem] ' + nk + ' baixou a versao ' + ver + ' (' + meta.arquivos + ' arquivos, ' + mb(Number(meta.bytes) || 0) + ', ' + postos + ' cookies, salva ' + (quando || '?') + ' por ' + (meta.nome || '?') + ')')
    if (perde) {
      anota('[nuvem] ' + nk + ' a copia que estava AQUI saiu da frente: tinha conversa depois da ultima vez que foi salva')
      marcaNuvem(nk, 'erro', 'Conversas vieram do outro computador' + (quando ? ' (salvas ' + quando + ')' : ''))
      avisaCasca('sw:aviso', {
        nk,
        texto: 'Este número foi usado em outro computador. As conversas que apareceram aqui são as de lá'
          + (quando ? ', salvas ' + quando : '') + ', e as que você fez neste computador depois disso não aparecem no WhatsApp. '
          + 'Elas estão guardadas na dash. Use o número sempre no mesmo computador pra isso não acontecer.',
      })
    } else marcaNuvem(nk, 'salvo', 'Sessão da nuvem aberta aqui' + (quando ? ' (salva ' + quando + ')' : ''))
    return { ok: true, baixou: true }
  } catch (e) {
    anota('[nuvem] ' + nk + ' nao baixou a versao ' + ver + ': ' + ((e && e.stack) || e))
    marcaNuvem(nk, 'erro', 'Não baixou a sessão da nuvem')
    return { ok: false, erro: 'Não consegui baixar a sessão salva deste número (' + String((e && e.message) || e) + '). Tente de novo.' }
  }
}

// ESTA CONECTADO? Quem diz e o motor (isAuthenticated). Sem o motor de pe, o `last-wid-md` do
// Local Storage, que o WhatsApp Web so grava depois de parear. Pareado com OUTRO aparelho (o slot diz
// um numero e o WhatsApp outro) nao conta: aquela sessao nao e deste numero.
// `estrito` (a passada de sobeAsAntigas) so aceita o motor dizendo que esta autenticado: la ninguem
// esta olhando, e o `last-wid-md` sobra no disco de numero que foi desconectado pelo celular ate o
// WhatsApp carregar e limpar. No Fechar de gente o numero acabou de ser usado, e o plano B vale.
const JS_CONECTADO = '(function(){try{var e=window.__swEstado?window.__swEstado():null;'
  + 'return {auth:!!(e&&e.autenticado),eu:String((e&&e.eu)||""),st:String((e&&e.conn&&e.conn.st)||""),wid:!!localStorage.getItem("last-wid-md")}}catch(_){return null}})()'
async function lerConexao(wc) {
  try { return await Promise.race([wc.executeJavaScript(JS_CONECTADO), espera(3000).then(() => null)]) } catch (_) { return null }
}
function conectadoDe(r, nk, estrito) {
  if (!r) return false
  if (r.eu && numKey(r.eu) && numKey(r.eu) !== nk) return false
  if (r.st === 'qr' || r.st === 'caiu' || r.st === 'bloqueado') return false
  return estrito ? !!r.auth : !!(r.auth || r.wid)
}
async function estaConectado(wc, nk, estrito) { return conectadoDe(await lerConexao(wc), nk, estrito) }

// PAREAMENTO NOVO SO VAI PRA NUVEM DEPOIS DE 3 MINUTOS CONECTADO (21/10/2026, pergunta do Bruno: "o
// WhatsApp esta detectando que ele mudou de maquina?").
//
// MEDIDO NOS LOGS DE 19 A 21/10, todas as copias que subiram e o que aconteceu com elas na maquina
// seguinte: os numeros copiados de 20 a 40 SEGUNDOS depois de ler o QR caíram ao abrir em outro PC
// (9743: 24 s, abriu no Kevin ja pedindo QR; 2193: 22 s, abriu no Guilherme e caiu 2 min depois;
// 8847: uns 40 s, REQUIRE_AUTH na Barbara). Os copiados com 87 s ou mais abriram e seguiram de pe
// (3450, 1859, 4144, 2248, 5847, 3697), atravessando quatro maquinas em tres cidades. Ou seja, NAO
// e a troca de maquina: e a copia sair antes de o WhatsApp terminar de montar o aparelho vinculado
// (as chaves que o celular manda logo depois do QR). O "pronto" chega antes disso acabar.
//
// O relogio comeca no primeiro PRONTO depois de um QR NESTA abertura (numero restaurado ja conectado
// nao espera nada: ele ja passou por isso). Os primeiros 10 minutos de cada abertura sao lidos de 4
// em 4 s, porque a batida do sinal e de minuto em minuto e um QR lido entre duas batidas passaria
// sem ser visto; depois disso a batida cobre uma queda e um QR novo no meio do expediente.
const PAREAMENTO_MIN_MS = 180000

// ESPERA DE 10 MINUTOS DEPOIS DE CONECTAR (20/11/2026, pedido do Bruno: "esperar por 5 a 10 minutos.
// Eu acho que 10 minutos talvez seria um periodo bom"). Numero pareado agora fica SO RECEBENDO: funil,
// item do painel e mensagem automatica esperam. Digitar na mao continua livre.
//
// O caso: o (49) 98893-1194 foi pareado no PC do Bruno as 17:47, o Guilherme abriu no PC dele as 17:50
// e o funil saiu as 17:51; um minuto depois a conta estava banida.
//
// DUAS FONTES, porque quem pareia e quem dispara quase nunca sao a mesma maquina:
//   - o SERVIDOR (`livre`, epoch s), que vem no GET da proxy antes de abrir e em todo "pronto"
//     reportado: e assim que o PC do vendedor fica sabendo do QR lido no PC da direcao;
//   - o pareamento DESTA abertura (`s.pareouEm`, o mesmo relogio da subida pra nuvem), que vale na hora,
//     sem esperar a batida de minuto em minuto que reporta o estado.
// Quem decide os 10 min e o servidor (`espera`); o valor daqui so vale ate a primeira resposta dele.
const livrePareado = new Map()     // nk -> epoch s em que os envios voltam (do servidor)
let esperaPareadoMs = 600000
function guardaLivre(nk, livre, espera) {
  const e = Number(espera)
  if (e > 0 && e <= 3600) esperaPareadoMs = e * 1000
  const l = Number(livre) || 0
  if (l > 0) livrePareado.set(String(nk), l)
  else livrePareado.delete(String(nk))
}
function esperaPareadoFaltaMs(nk) {
  const k = String(nk || '')
  if (!k) return 0
  let falta = 0
  const l = Number(livrePareado.get(k) || 0)
  if (l) falta = l * 1000 - agoraCerto()
  const s = abertos.get(k)
  if (s && s.pareouEm) falta = Math.max(falta, s.pareouEm + esperaPareadoMs - Date.now())
  return Math.max(0, falta)
}
function avisoEsperaPareado(faltaMs) {
  const min = Math.max(1, Math.ceil(faltaMs / 60000))
  return 'número conectado há pouco: funil e envios do painel liberam em ' + min + ' min'
}

function notaPareamento(s, st) {
  if (!s) return
  if (st === 'qr' || st === 'caiu') { s.viuQr = true; s.pareouEm = 0; return }
  if (st === 'pronto' && s.viuQr && !s.pareouEm) {
    s.pareouEm = Date.now()
    anota('[nuvem] ' + s.nk + ' pareado agora: so sobe pra nuvem depois de ' + Math.round(PAREAMENTO_MIN_MS / 60000) + ' min conectado')
  }
}
// A BARRA E O PAINEL NAO TEM ZOOM (23/10/2026, o Guilherme). Ele segurou Ctrl e girou o mouse (ou
// Ctrl e menos) achando que diminuia o WhatsApp, mas o foco estava na barra: o Chromium diminuiu a
// BARRA, que ficou pequena e longe do WhatsApp. E o zoom fica GRAVADO na pasta do app por endereco,
// por isso reinstalar nao resolveu. Aqui o zoom da barra e do painel fica preso em 100%: o atalho e
// ignorado, qualquer mudanca volta na hora, e ao carregar a pagina volta pra 100% - o que ja conserta
// quem ficou com a barra pequena, na primeira abertura desta versao.
// O ZOOM DO WHATSAPP CONTINUA LIVRE (cada numero guarda o seu): e la que o vendedor quer mexer.
function travaZoom(wc) {
  if (!wc) return
  const volta = () => { try { if (!wc.isDestroyed() && Math.abs(wc.getZoomFactor() - 1) > 0.001) wc.setZoomFactor(1) } catch (_) { /* ok */ } }
  try { wc.setVisualZoomLevelLimits(1, 1) } catch (_) { /* ok */ }
  wc.on('did-finish-load', volta)
  wc.on('zoom-changed', () => setTimeout(volta, 0))
  wc.on('before-input-event', (e, input) => {
    if (!input || input.type !== 'keyDown' || !(input.control || input.meta)) return
    if (['-', '=', '+', '0', '_'].includes(String(input.key))) { e.preventDefault(); volta() }
  })
  volta()
}

// Chamada na despedida, com a janela ja fora da tela: devolve a leitura de conexao com que a despedida
// segue (null = nao sobe). Numero que nao foi pareado nesta abertura passa direto.
async function esperaPareamentoAssentar(s, nk, wc, r) {
  if (r) notaPareamento(s, r.st)
  if (!r || !s.viuQr || !conectadoDe(r, nk, false)) return r
  if (!s.pareouEm) s.pareouEm = Date.now()
  const ate = s.pareouEm + PAREAMENTO_MIN_MS
  if (Date.now() < ate) anota('[nuvem] ' + nk + ' pareado ha ' + Math.round((Date.now() - s.pareouEm) / 1000) + ' s: espero ' + Math.round((ate - Date.now()) / 1000) + ' s antes de copiar')
  while (Date.now() < ate && !wc.isDestroyed()) {
    marcaNuvem(nk, 'enviando', 'Terminando o pareamento: salva na nuvem em ' + Math.ceil((ate - Date.now()) / 1000) + ' s')
    await espera(Math.min(5000, Math.max(200, ate - Date.now())))
    r = wc.isDestroyed() ? null : await lerConexao(wc)
    if (!conectadoDe(r, nk, false)) break
  }
  if (!conectadoDe(r, nk, false)) {
    anota('[nuvem] ' + nk + ' desconectou durante a espera do pareamento: nao subo')
    marcaNuvem(nk, 'erro', 'O WhatsApp desconectou antes de terminar o pareamento: abra e leia o QR de novo')
    return null
  }
  return r
}
function vigiaPareamento(s) {
  const fim = Date.now() + 10 * 60000
  const t = setInterval(async () => {
    const wc = s && s.view && s.view.webContents
    if (!wc || wc.isDestroyed() || abertos.get(s.nk) !== s || Date.now() > fim) { clearInterval(t); return }
    const r = await lerConexao(wc)
    if (!r) return
    notaPareamento(s, r.st)
    // Restaurado ja conectado, sem QR: nao ha pareamento pra vigiar nesta abertura.
    if (!s.viuQr && r.auth && r.st === 'pronto') clearInterval(t)
  }, 4000)
}

// O SERVICE WORKER DO WHATSAPP SAI ANTES DE A PAGINA CARREGAR (24/11/2026, Bruno: "acho que ta
// acontecendo muito disso de eu abrir um dos numeros de WhatsApp e ele ficar com a tela branca, e fica
// assim um tempao"). No PC dele os dois numeros do Bryan levaram mais de um minuto em branco.
//
// MEDIDO com o cache de verdade dos numeros (so o cache do site, sem a sessao) e a mesma proxy:
//   - com o Service Worker que o WhatsApp deixa na particao, a pagina so comeca DEPOIS que ele sobe, e
//     ele leva 9,5 a 10 s pra subir (sao 17 MB de script). Dez segundos de tela branca em toda abertura;
//   - quando o site responde com redirecionamento (302 pra /login/), a abertura fica PRESA: o Service
//     Worker sobe, nao atende, para 30 s depois, e a pagina segue em branco (212 s no teste, sem fim);
//   - sem ele, a mesma particao desenha em 3 s, com 22 de 27 arquivos vindos do cache do disco.
// O remedio e o mesmo que os apps que abrem varios WhatsApp fazem: tirar o registro do Service Worker
// antes de carregar. Ele e so do site (o login mora no IndexedDB e no Local Storage, que ficam), o
// WhatsApp registra de novo sozinho quando quiser, e o 2o degrau da vigia ja tira ele com a pagina viva
// desde 20/10. O CacheStorage NAO sai aqui: ha suspeita de numero deslogado depois de limpar ele (ver
// vigiaBranco). Leva ~80 ms; o teto de 3 s e so pra nunca segurar a abertura.
async function tiraServiceWorker(nk, onde) {
  try {
    const r = await Promise.race([
      session.fromPartition(particaoDe(nk)).clearStorageData({ storages: ['serviceworkers'] }).then(() => 'ok'),
      espera(3000).then(() => 'demorou'),
    ])
    if (r !== 'ok') anota('[numero] ' + nk + ' tirar o service worker passou de 3 s (' + onde + '): segui sem esperar')
  } catch (e) { anota('[numero] ' + nk + ' nao tirei o service worker (' + onde + '): ' + ((e && e.message) || e)) }
}
// Toda recarga de numero passa por aqui pelo mesmo motivo: recarregar e carregar de novo.
function recarregaSemSw(nk, wc, onde) {
  return tiraServiceWorker(nk, onde).then(() => { try { if (wc && !wc.isDestroyed()) wc.reload() } catch (_) { /* ok */ } })
}

// O WHATSAPP EM BRANCO SE CONSERTA SOZINHO (20/10/2026, Bruno: "diversas vezes, quando eu entro em um
// dos numeros, o WhatsApp abre totalmente branco; preciso fechar e abrir de novo").
//
// Branco = a pagina do WhatsApp sem nada desenhado dentro do #app: nem a tela de abertura com a
// barrinha, nem o QR, nem as conversas. Acontece quando um pedido fica preso no caminho da proxy (cada
// conexao por ela leva 1 a 2 s pra abrir, medido em 20/10, e uma que trava segura a pagina inteira) ou
// quando o Service Worker do WhatsApp fica num estado ruim. Fechar e abrir resolvia porque refaz as
// conexoes - entao o app faz isso sozinho, em degraus, e para no terceiro pra nao virar recarga sem fim:
//   1o branco (25 s): recarrega a pagina (sem o Service Worker, desde 24/11: ver tiraServiceWorker);
//   2o branco: apaga SO o Service Worker e o cache do WhatsApp (o login mora no IndexedDB e no Local
//      Storage, que ficam) e recarrega sem cache;
//   3o: fecha e abre o numero, que era o que resolvia na mao (no maximo uma vez a cada 10 min).
// Qualquer tela de verdade zera a contagem.
//
// A TELA DE CARREGAMENTO DO WHATSAPP MUDOU DE LUGAR (09/11/2026, o 9124 do Guilherme). Ela morava
// dentro do #app, e por isso esta vigia nasceu contando a "tela de abertura com a barrinha" como tela.
// Agora o WhatsApp manda essa abertura pronta no HTML, num bloco proprio (#wa_web_initial_startup)
// FORA do #app, e o #app so nasce quando o carregamento acaba. A vigia passou a ver branco num numero
// que estava so carregando, e o remedio piorava: cada degrau (recarregar, limpar o cache, fechar e
// abrir) deixa a carga seguinte mais fria e mais lenta, entao ela tambem passava dos 25 s. O 9124
// voltou do bloqueio com uma sessao morta de 20 MB pra descartar e ficou 10 min nesse laco com o QR
// girando, ate a vigia desistir; a recarga seguinte mostrou o QR em segundos. O log do PC do Bruno
// tem o mesmo laco num numero CONECTADO (3213 em 30/10, quatro recargas com o WhatsApp 'pronto') e
// um 8709 que estava sincronizando e foi pro QR logo depois da limpeza do cache (29/10).
// Entao a pagina diz o que mostra: 'tela' (o WhatsApp desenhou: QR, conversas, aviso), 'abrindo' (a
// tela de carregamento dele) ou '' (nada). Carregando nao e branco: a vigia olha de novo a cada 15 s
// e so segue os degraus se a abertura passar de PACIENCIA_ABRINDO_MS desde a navegacao - ai e emperro
// de verdade (uma conexao presa na proxy segura a abertura pra sempre).
// E PAGINA QUE NAO RESPONDE EM 3 S ESTA CARREGANDO, NAO EM BRANCO: o executeJavaScript do Electron so
// roda o codigo depois que a pagina para de carregar. Medido em 09/11 com os scripts do WhatsApp presos
// 40 s (o que uma proxy lenta faz): a pergunta ficou 39 s sem resposta, e a vigia antiga contava isso
// como branco e recarregava aos 25 s, recomecando a carga do zero.
const reabertoBranco = new Map()   // nk -> quando o app fechou e abriu sozinho por tela branca
// Escondida (numero aberto em segundo plano) a pagina pode nao ter altura de layout: ali basta o #app ter
// filho, senao a vigia recarregaria sem parar um numero que esta certo e so nao esta na tela.
const JS_TEM_TELA = '(function(){var a=document.getElementById("app");if(a&&a.children.length&&(document.visibilityState==="hidden"||a.getBoundingClientRect().height>0))return "tela";var s=document.getElementById("wa_web_initial_startup");return s&&s.getClientRects().length?"abrindo":""})()'
const PACIENCIA_ABRINDO_MS = 3 * 60000
function vigiaBranco(s, tempo, continua) {
  if (!s || !s.view) return
  const gen = (s.vigiaGen = (Number(s.vigiaGen) || 0) + 1)
  // O relogio da paciencia e o da NAVEGACAO: a volta de "ainda carregando" nao zera.
  if (!continua || !s.navEm) s.navEm = Date.now()
  const wc = s.view.webContents
  const prazo = tempo || 25000
  setTimeout(async () => {
    if (gen !== s.vigiaGen || wc.isDestroyed() || abertos.get(s.nk) !== s) return
    let tela = ''
    try { tela = await Promise.race([wc.executeJavaScript(JS_TEM_TELA), espera(3000).then(() => 'ocupada')]) } catch (_) { tela = '' }
    if (gen !== s.vigiaGen || wc.isDestroyed()) return
    if (tela === 'tela') { s.brancos = 0; return }
    const faz = Date.now() - s.navEm
    if ((tela === 'abrindo' || tela === 'ocupada') && faz < PACIENCIA_ABRINDO_MS) {
      vigiaBranco(s, Math.min(prazo, 15000), true)
      return
    }
    s.brancos = (Number(s.brancos) || 0) + 1
    if (s.brancos === 1) {
      anota('[branco] ' + s.nk + (tela === 'abrindo' ? ' parado na tela de carregamento do WhatsApp ha ' : tela === 'ocupada' ? ' ainda carregando ha ' : ' sem nada na tela em ')
        + Math.round(faz / 1000) + ' s: recarregando')
      // Recarregar com o Service Worker parado e esperar ele subir de novo (ver tiraServiceWorker).
      await tiraServiceWorker(s.nk, 'vigia')
      if (gen !== s.vigiaGen || wc.isDestroyed()) return
      try { wc.reload() } catch (_) { /* ok */ }
    } else if (s.brancos === 2) {
      anota('[branco] ' + s.nk + ' branco de novo: limpando o Service Worker e o cache do WhatsApp (o login fica) e recarregando')
      try { await session.fromPartition(particaoDe(s.nk)).clearStorageData({ storages: ['serviceworkers', 'cachestorage'] }) } catch (e) { anota('[branco] limpeza falhou: ' + ((e && e.message) || e)) }
      try { if (!wc.isDestroyed()) wc.reloadIgnoringCache() } catch (_) { /* ok */ }
    } else if (s.brancos === 3) {
      // O QUE O BRUNO FAZIA NA MAO: fecha e abre o numero (sessao nova do Chromium, proxy conferida de
      // novo). Uma vez a cada 10 min por numero, senao proxy morta viraria abre-e-fecha sem fim.
      const ult = reabertoBranco.get(s.nk) || 0
      if (Date.now() - ult < 600000) { anota('[branco] ' + s.nk + ' continua branco; ja reabri ha pouco, paro aqui'); return }
      reabertoBranco.set(s.nk, Date.now())
      anota('[branco] ' + s.nk + ' continua branco depois de duas recargas: fechando e abrindo de novo')
      const naTela = ativoAgora === s.nk
      const numero = s.numero
      fechaNumero(s.nk)
      try { await despedidas.get(s.nk) } catch (_) { /* ok */ }
      abreNumero(numero, { fundo: !naTela }).catch((e) => anota('[branco] reabrir falhou: ' + ((e && e.message) || e)))
    }
  }, prazo)
}

// O RESTO DO FECHAMENTO, fora da tela.
async function despedida(nk, s) {
  const wc = s && s.view && s.view.webContents
  // O NUMERO FOI PRA OUTRA MAQUINA (ver perdeuONumero): so fecha. Subir daqui passaria uma copia
  // atrasada por cima da certa, e soltar o aluguel nao e nosso - e de quem esta com ele agora.
  if (s && s.semDespedida) {
    salvaSessao(particaoDe(nk))
    try { if (wc && !wc.isDestroyed()) wc.close() } catch (_) { /* ok */ }
    return
  }
  let conectado = false
  if (wc && !wc.isDestroyed()) {
    // NUMERO PAREADO AGORA E AINDA SINCRONIZANDO NAO SOBE (20/10/2026, o 8847 da Barbara). O Bruno
    // pareou o 8847 as 01:02 e fechou 40 s depois, no meio da primeira sincronizacao: a copia subiu
    // e, aberta no PC dela de manha, o WhatsApp pediu pra conectar de novo (REQUIRE_AUTH). Numero
    // que ainda nao ficou "pronto" nesta abertura espera ate 2 min a sincronizacao acabar antes de
    // ser copiado; se nao acabar, fica sem subir - melhor a nuvem sem copia do que com uma quebrada.
    let r = await lerConexao(wc)
    if (r && r.st === 'sincronizando' && !s.jaPronto) {
      marcaNuvem(nk, 'enviando', 'Esperando o WhatsApp terminar de sincronizar pra salvar...')
      const ate = Date.now() + 120000
      while (Date.now() < ate && r && r.st === 'sincronizando' && !wc.isDestroyed()) {
        await espera(3000)
        r = wc.isDestroyed() ? null : await lerConexao(wc)
      }
      if (!r || r.st !== 'pronto') {
        anota('[nuvem] ' + nk + ' fechado no meio da primeira sincronizacao: nao subo uma copia pela metade')
        marcaNuvem(nk, 'erro', 'Fechou antes de terminar de sincronizar: abra de novo e espere ficar pronto pra salvar')
        r = null
      }
    }
    // PAREAMENTO NOVO ESPERA OS 3 MINUTOS (ver PAREAMENTO_MIN_MS). A janela ja saiu da tela; a pagina
    // continua viva por tras, terminando de receber as chaves, e o aluguel segue com esta maquina, entao
    // ninguem abre o numero no meio. Se o WhatsApp desconectar durante a espera, nao sobe nada.
    r = await esperaPareamentoAssentar(s, nk, wc, r)
    conectado = conectadoDe(r, nk, false)
  }
  salvaSessao(particaoDe(nk))
  try { if (wc && !wc.isDestroyed()) wc.close() } catch (_) { /* ok */ }
  if (conectado && config.token) {
    marcaNuvem(nk, 'enviando', 'Salvando na nuvem...')
    // O Chromium termina de gravar e fecha a base do IndexedDB uns instantes depois de a pagina sair.
    await espera(2500)
    try {
      const r = await enviaSessao(nk)
      if (r.ok) {
        anota('[nuvem] ' + nk + ' salvou a versao ' + r.ver + ' (' + mb(r.bytes) + ', mandou ' + mb(r.mandou) + ')')
        marcaNuvem(nk, 'salvo', 'Sessão salva na nuvem')
      } else if (r.conflito) {
        anota('[nuvem] ' + nk + ' nao salvou: a nuvem ja tem a versao ' + r.ver + ', mais nova que a daqui')
        marcaNuvem(nk, 'erro', 'Outro computador salvou uma versão mais nova deste número')
      } else anota('[nuvem] ' + nk + ' nao salvou: ' + r.pulou)
    } catch (e) {
      anota('[nuvem] ' + nk + ' falhou ao salvar: ' + ((e && e.stack) || e))
      marcaNuvem(nk, 'erro', 'Não salvou na nuvem: ' + String((e && e.message) || e))
    }
  }
  // O ALUGUEL SO SOLTA DEPOIS DO ENVIO, e nunca de um numero que ja foi reaberto aqui no meio tempo.
  if (!abertos.has(nk) && !abrindo.has(nk)) await soltaUso(nk)
}

// AS SESSOES PAREADAS ANTES DA 1.25.0 SOBEM SOZINHAS (19/10/2026).
//
// O Bruno pareou os numeros do time na 1.24.0, que nao mandava nada pra nuvem, e o vendedor abre
// amanha. Sem isto, cada sessao so subiria quando alguem abrisse e fechasse aquele numero aqui. A
// passada abre ESCONDIDO, um de cada vez, cada numero que tem sessao no disco e nenhuma na nuvem;
// espera o WhatsApp dizer que esta conectado e fecha, e o fechamento normal manda. Numero na tela do
// QR fecha sem mandar nada (ver despedida). Abrir de verdade e o unico jeito de saber se a sessao
// presta: os .ldb do LevelDB sao comprimidos, e procurar "conectado" no arquivo e adivinhar.
// OS NUMEROS DO VENDEDOR ABREM SOZINHOS AO INICIAR (20/10/2026, pedido do Bruno: "eu quero que o
// SellWave Web esteja 100%").
//
// Sem o Datacrazy, numero da casa so recebe lead com o app ABERTO nele (a roleta exige o sinal do
// app, ver roleta-casa-sem-api): o vendedor que abre so o numero em que esta conversando deixa os
// outros fora da fila o dia inteiro, sem saber. E cada WhatsApp leva de 30 s a mais de 1 min pra
// carregar pela proxy na primeira abertura do dia - medido em 20/10 no PC do Bruno, com tres
// numeros abrindo juntos e travando os tres.
//
// Entao, ao entrar, o app abre ESCONDIDO, UM DE CADA VEZ, cada numero do vendedor que pode receber
// (Em uso ou aquecimento, interruptor ligado) e que tem sessao salva (aqui ou na nuvem) - numero que
// pediria QR nao adianta abrir escondido. Clicar nele depois so traz pra frente, ja carregado.
// So pra VENDEDOR: a direcao ve os numeros da operacao inteira e abriria todos.
let abriuAoIniciar = false
function quaisAbrirAoIniciar(lista) {
  return (Array.isArray(lista) ? lista : []).filter((n) => {
    if (!n || !n.numero) return false
    // O COBRADOR ABRE TODOS OS DELE (31/10/2026): numero de cobranca nao tem roleta, entao "apto" e
    // "ligado" (que sao da pressel) nao dizem nada sobre ele. Fica de fora so o banido.
    if (modoCobranca() ? n.banido : (n.apto === false || n.ligado === false)) return false
    if (n.uso && !n.uso.meu) return false                       // esta com outra maquina
    const nk = numKey(n.numero)
    if (!nk || abertos.has(nk) || abrindo.has(nk) || despedidas.has(nk)) return false
    const naNuvem = !!(n.nuvem && Number(n.nuvem.ver) > 0)
    return naNuvem || temSessaoNoDisco(pastaDaParticao(nk, geracaoDe(nk)))
  })
}
async function esperaCarregar(nk, ms) {
  const ate = Date.now() + ms
  while (Date.now() < ate) {
    const s = abertos.get(nk)
    if (!s || s.carregado) return
    await espera(500)
  }
}
async function abreOsMeusAoIniciar() {
  if (abriuAoIniciar || !config.token || EH_TESTE || config.direcao || comoId) return
  abriuAoIniciar = true
  const fila = quaisAbrirAoIniciar(config.numeros)
  if (!fila.length) return
  anota('[inicio] abrindo ' + fila.length + ' numero(s) do vendedor em segundo plano')
  for (const n of fila) {
    const nk = numKey(n.numero)
    if (abertos.has(nk) || abrindo.has(nk)) continue           // ele clicou nesse enquanto o anterior abria
    const teto = Math.max(1 + destacados.size, Number(config.maxAbertos) || 6)
    if (abertos.size + 1 > teto) break                         // sem folga: nao fecha o de ninguem
    const r = await abreNumero(n.numero, { fundo: true }).catch((e) => ({ ok: false, erro: String((e && e.message) || e) }))
    if (!r || !r.ok) { anota('[inicio] ' + nk + ' nao abriu: ' + ((r && r.erro) || '?')); continue }
    // UM DE CADA VEZ: as proxies sao lentas e quatro WhatsApps carregando juntos travam os quatro.
    await esperaCarregar(nk, 40000)
  }
}

let passadaRodando = false
let ultimaPassada = 0
async function sobeAsAntigas() {
  if (passadaRodando || !config.token || EH_TESTE) return
  passadaRodando = true
  try {
    const lista = Array.isArray(config.numeros) ? config.numeros : []
    for (const n of lista) {
      const nk = numKey(n && n.numero)
      if (!nk || abertos.has(nk) || abrindo.has(nk) || despedidas.has(nk)) continue
      if (n.nuvem && Number(n.nuvem.ver) > 0) continue                     // a nuvem ja tem
      if (n.uso && !n.uso.meu) continue                                   // esta com outra maquina
      const local = (config.sessoes && config.sessoes[nk]) || {}
      if (Number(local.ver) > 0) continue                                 // ja subiu daqui
      if (local.tentou && Date.now() - Number(local.tentou) < 12 * 3600000) continue
      if (!temSessaoNoDisco(pastaDaParticao(nk, geracaoDe(nk)))) continue
      // SO COM FOLGA NA MEMORIA: abrir mais um com o teto cheio faria a hibernacao fechar o numero
      // de alguem.
      const teto = Math.max(1 + destacados.size, Number(config.maxAbertos) || 6)
      if (abertos.size + 1 >= teto) break
      config.sessoes = config.sessoes || {}
      config.sessoes[nk] = { ...local, tentou: Date.now() }
      gravarConfig()
      anota('[nuvem] passada: abrindo ' + nk + ' escondido pra subir a sessao')
      marcaNuvem(nk, 'enviando', 'Preparando pra salvar na nuvem...')
      const r = await abreNumero(n.numero, { fundo: true }).catch((e) => ({ ok: false, erro: String((e && e.message) || e) }))
      if (!r || !r.ok || r.jaAberto) {
        anota('[nuvem] passada: ' + nk + ' nao abriu: ' + ((r && r.erro) || 'ja estava aberto'))
        nuvemEstado.delete(nk)
        avisaCasca('sw:nuvem', { nk, st: '', txt: '' })
        continue
      }
      // ATE 90 s PRA CONECTAR. O WhatsApp de uma conta grande leva uns 20 s pra ficar de pe.
      // A TELA DO QR FIRME POR NOVE SEGUNDOS ENCERRA A ESPERA: numero que nunca pareou nesta maquina
      // nao tem o que salvar, e esperar os 90 s em cada um faria a passada levar meia hora.
      let conectado = false
      let qrSeguido = 0
      for (let t = 0; t < 30 && emFundo.has(nk); t++) {
        await espera(3000)
        const s = abertos.get(nk)
        if (!s || !s.view || s.view.webContents.isDestroyed()) break
        const r = await lerConexao(s.view.webContents)
        if (conectadoDe(r, nk, true)) { conectado = true; break }
        qrSeguido = (r && (r.st === 'qr' || r.st === 'caiu')) ? qrSeguido + 1 : 0
        if (qrSeguido >= 3) break
      }
      // ALGUEM CLICOU NELE NO MEIO: o numero e dele agora, a passada nao fecha.
      if (!emFundo.has(nk)) continue
      if (!conectado) {
        // NAO E "NAO SALVA": o motor nao confirmou (medido em 19/10: escondido e com a tela do PC
        // apagada, tres numeros pareados ficaram sem estado ate o fim do prazo e abriram normais
        // depois, na tela). Quem decide e o fechamento, pelo pareamento gravado no disco; numero que
        // nunca pareou nao tem esse registro e fecha sem mandar nada.
        anota('[nuvem] passada: ' + nk + ' o motor nao confirmou a conexao; o fechamento decide pelo disco')
        nuvemEstado.delete(nk)
        avisaCasca('sw:nuvem', { nk, st: '', txt: '' })
      } else await espera(4000)   // mais um respiro pro WhatsApp gravar o que baixou ao conectar
      fechaNumero(nk)
      try { await despedidas.get(nk) } catch (_) { /* ja anotado */ }
    }
  } finally { passadaRodando = false }
}

// APAGA AS PASTAS DE PARTICAO QUE FICARAM PRA TRAS, dois dias depois de trocadas. Roda no boot, antes
// de qualquer sessao subir, porque e o unico momento em que o Chromium nao segura nenhuma delas.
function limpaParticoesVelhas() {
  const lista = Array.isArray(config.lixo) ? config.lixo : []
  if (!lista.length) return
  const emUso = new Set(Object.keys(config.sessoes || {}).map((nk) => path.basename(pastaDaParticao(nk, geracaoDe(nk)))))
  const fica = []
  for (const x of lista) {
    const nome = String((x && x.nome) || '')
    if (!/^sw-\d{10}(-[a-z0-9]{1,16})?$/.test(nome) || emUso.has(nome)) continue
    if (Date.now() - (Number(x.em) || 0) < 2 * 86400000) { fica.push(x); continue }
    try { fs.rmSync(path.join(app.getPath('userData'), 'Partitions', nome), { recursive: true, force: true }) } catch (_) { fica.push(x) }
  }
  config.lixo = fica
  gravarConfig()
}

// FECHAR O APP ESPERA A NUVEM. Sem isto o X fechava tudo no mesmo instante e o que estava aberto
// nunca subia: justamente o caso do Bruno, que pareia os numeros e fecha o app.
let saindoDeVez = false

// FECHOU O APP, PARA DE RECEBER LEAD (31/10/2026, pedido do Bruno: "sempre que alguem fechasse o
// aplicativo, ele tambem parasse de receber leads (...) quando ele acessasse novamente o aplicativo,
// ele teria que ligar novamente"). A dash desliga TODOS os interruptores da pessoa logada.
//
// O worker ja faz isso sozinho quando os alugueis somem (o cron olha o swweb_uso), entao este aviso
// nao e a unica trava: e o que faz valer NA HORA. Sem ele o fechamento espera a nuvem (ate 5 min)
// com os alugueis vivos, e nesse meio tempo os numeros seguiriam recebendo clique pago.
// Uma vez por login: sair da conta e entrar de novo rearma (ver sw:entrar).
let avisouFechando = null
function avisaFechando(por) {
  if (avisouFechando) return avisouFechando
  if (!config.token || EH_TESTE) return Promise.resolve()
  anota('[roleta] ' + por + ': pedindo pra dash desligar os interruptores')
  avisouFechando = fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/fechando', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token, 'x-sw-maquina': maquinaId() },
    body: JSON.stringify({ por }),
    signal: AbortSignal.timeout(8000),
  }).then(async (r) => {
    const d = await r.json().catch(() => null)
    anota('[roleta] dash respondeu ' + r.status + ': ' + ((d && d.desligou) || 0) + ' interruptor(es) desligado(s)')
  }).catch((e) => {
    anota('[roleta] o aviso nao chegou (' + ((e && e.message) || e) + '); a dash desliga sozinha quando os alugueis vencerem')
  })
  return avisouFechando
}

async function saiGuardando() {
  saindoDeVez = true
  // PRIMEIRO O AVISO, antes de fechar qualquer numero: ele usa o token, e o que interessa e o lead
  // parar de chegar agora, nao daqui a cinco minutos.
  const aviso = avisaFechando('fechou o app')
  const n = abertos.size + despedidas.size
  avisaCasca('sw:saindo', { n })
  for (const nk of [...abertos.keys()]) {
    marcaFechouNaMao(nk)
    try { fechaNumero(nk) } catch (_) { /* um que falhe nao segura os outros */ }
  }
  // CINCO MINUTOS NO MAXIMO: a primeira subida de uma conta grande demora, e um numero pareado agora
  // ainda espera os 3 minutos do PAREAMENTO_MIN_MS antes de subir (21/10/2026). Mas o app nao pode
  // ficar preso pra sempre por causa de uma rede ruim.
  await Promise.race([Promise.allSettled([...despedidas.values(), aviso]), espera(300000)])
  try { if (janela && !janela.isDestroyed()) janela.destroy() } catch (_) { /* ok */ }
  app.quit()
}

// INJECAO DO MOTOR E DO PAINEL.
//
// POR QUE executeJavaScript E NAO <script>: a pagina do WhatsApp tem CSP apertada e barra script
// externo e inline. O executeJavaScript roda no mundo PRINCIPAL e nao passa pela CSP, entao a gente
// nao precisa arrancar o cabecalho de seguranca da pagina - que seria piorar a seguranca do
// vendedor pra ganhar conveniencia.
//
// ORDEM IMPORTA: primeiro o motor (WA-JS), depois o painel. O painel espera o window.WPP ficar
// pronto sozinho, entao nao trava se o motor demorar.
const CAMINHO_AGENTE = path.join(__dirname, 'ui', 'agente.js')

// ──────────────────────────────────────────────────────────────────────────────────────────────
// AGENTE ATUALIZAVEL SEM REINSTALAR (16/10/2026, pergunta do Bruno: "preciso baixar o aplicativo de
// novo, ou voce atualiza tudo?").
//
// POR QUE SO O AGENTE, e nao o app inteiro. Ele e o arquivo mais acoplado ao DOM e as APIs da Meta:
// e ele que quebra quando o WhatsApp muda, e quebra pra todo mundo no mesmo dia. E e o UNICO que da
// pra trocar QUENTE, porque o app rele o arquivo a cada injecao - recarregar a pagina do numero ja
// pega o novo, sem fechar nada.
//
// O QUE NUNCA VEM DO SERVIDOR: main.js e os tres preloads. Eles sao a FRONTEIRA DE CONFIANCA - a
// lista fechada de canais que a pagina do WhatsApp alcanca, o token da dash, a senha do proxy, o
// DPAPI. Baixar a fronteira significa que uma resposta ruim apaga a propria trava que deveria
// conter o estrago. O agente nao acrescenta poder nenhum: ele ja roda no mesmo mundo do MOTOR, que
// e biblioteca de terceiro e desce do servidor desde o primeiro dia.
//
// A COPIA DO INSTALADOR E O PISO. Ela mora no app.asar, e read-only e nunca falta. Toda duvida -
// sem rede, arquivo curto, sintaxe que nao parseia, ou as funcoes nao de pe depois de injetar -
// cai nela.
// AVISO DE VERSAO NOVA.
//
// O que NAO da pra atualizar sozinho (o processo principal, os preloads, o Electron) continua
// exigindo baixar o instalador. A diferenca e o vendedor SABER: antes ele rodava versao velha pra
// sempre e ninguem descobria. E exatamente o que causou o banimento da dash de teste - codigo
// velho na tela de quem achava que era o atual.
let versaoPublicada = ''
let urlInstalador = ''
// O POP-UP GRANDE E SO NA ENTRADA (21/10/2026, pedido do Bruno: "quando eles forem trabalhar, na
// primeira vez que entrarem no aplicativo, se tiver atualizacao nova, que apareca um pop-up bem
// grande (...) depois que ja comecaram a usar, nao, pra nao interromper o trabalho deles").
//
// AS DUAS TRAVAS MORAM AQUI, NO PROCESSO PRINCIPAL, E NAO NA CASCA. A pagina da casca recarrega
// sozinha quando a vigia de tela branca age, e qualquer marca que morasse nela voltaria do zero -
// o pop-up reapareceria no meio do atendimento, que e exatamente o que ele nao quer.
//   1) uma vez por ABERTURA do app;
//   2) so nos primeiros minutos de app no ar. Se a primeira checagem falhar por rede, a seguinte
//      (6 h depois) ja nao vira pop-up, vira a faixinha - ninguem leva modal no meio da tarde.
const APP_SUBIU_EM = Date.now()
const POPUP_VERSAO_JANELA_MS = 10 * 60 * 1000
let popupVersaoFeito = false
// Funcao com nome pra dar pra TESTAR a regra sem subir o app (teste-versao-popup.mjs recorta daqui).
function podeAbrirPopupVersao(agora) {
  if (popupVersaoFeito) return false                                   // ja apareceu nesta abertura
  if ((agora - APP_SUBIU_EM) >= POPUP_VERSAO_JANELA_MS) return false   // o app ja esta em uso
  return true
}
// Compara 1.2.3 numero a numero. Comparar como texto diz que "1.10.0" e menor que "1.9.0".
function versaoMenor(a, b) {
  const pa = String(a || '').split('.').map((x) => Number(x) || 0)
  const pb = String(b || '').split('.').map((x) => Number(x) || 0)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) < (pb[i] || 0)) return true
    if ((pa[i] || 0) > (pb[i] || 0)) return false
  }
  return false
}
// A ATUALIZACAO SOZINHA (23/10/2026, pedido do Bruno: "que essas atualizacoes entrem direto, sem eles
// precisarem ficar baixando o aplicativo toda vez"). E o electron-updater lendo o feed do worker
// (/api/swweb/atualizacao/latest.yml, ver build.publish no package.json):
//   - confere 1 min depois de abrir e de 2 em 2 horas;
//   - versao nova BAIXA SOZINHA, em segundo plano, e confere o sha512 do latest.yml antes de aceitar;
//   - INSTALA QUANDO O VENDEDOR FECHAR o app (autoInstallOnAppQuit), em silencio. Nunca reinicia o
//     app no meio do trabalho: e a regra do Bruno de 21/10 pro aviso de versao ("depois que ja
//     comecaram a usar, nao, pra nao interromper o trabalho deles"). A versao nova entra na proxima
//     vez que ele abrir, sem baixar nada nem clicar em nada.
// Download inteiro, sem o diferencial por pedacos: o worker serve o arquivo inteiro e assim nao ha
// um segundo jeito de baixar pra dar errado. Sao ~110 MB por versao, em segundo plano.
// So no app instalado: rodando do codigo (teste, foto, segunda copia) nao tem o app-update.yml.
let atualizador = null
let atualizadorFalhouEm = 0
let atualizacaoBaixada = ''
// O QUE A ATUALIZACAO SOZINHA ESTA FAZENDO AGORA, PRA FAIXA DA BARRA (06/11/2026, pedido do Bruno:
// "em vez dessa mensagem para eu baixar, como ele ja baixou e esta baixando em segundo plano,
// aparecesse ali 'Baixando em segundo plano' e tivesse uma bolinha girando (...) quando estiver tudo
// pronto, 'Versao nova instalada. Reinicie quando quiser'"). Ate a 1.26.11 a faixa pedia pra baixar
// na mao SEMPRE que havia versao nova, porque o `precisaBaixar` do estado nao olhava o atualizador:
// o vendedor via "Clique pra baixar" de uma coisa que ja estava chegando sozinha.
//   fase ''         nada a mostrar por ela (sem versao nova, ou ainda nao conferiu)
//   fase 'baixando' achou versao nova e esta baixando: bolinha girando e o quanto ja veio
//   fase 'pronta'   baixou e conferiu: entra quando o app fechar e abrir de novo
// Vai pela casca na hora (sw:atualizacao) E junto do estado de 20 em 20 s: a casca recarrega sozinha
// quando a vigia de tela branca age, e o que ela so tivesse recebido por aviso sumiria.
let atualizacao = { fase: '', versao: '', pct: 0 }
let atualizacaoAvisoEm = 0
// A ultima versao que o FEED da sozinha anunciou (latest.yml). Se ele estiver ATRAS da publicada
// (carimbaram a versao sem subir o latest.yml), a sozinha nao vai trazer a nova, e a faixa de baixar
// na mao volta: melhor um clique a mais do que o vendedor preso na versao velha sem saber.
let versaoDoFeed = ''
function mudaAtualizacao(fase, versao, pct) {
  atualizacao = { fase, versao: String(versao || ''), pct: Number(pct) || 0 }
  atualizacaoAvisoEm = Date.now()
  avisaCasca('sw:atualizacao', atualizacao)
}
function ligaAtualizador() {
  if (!app.isPackaged || EH_TESTE || DADOS_A_PARTE) return
  // NO MAC NAO TEM ATUALIZACAO SOZINHA (04/11/2026). O electron-updater no Mac instala pelo
  // Squirrel.Mac, que so aceita a versao nova se ela tiver a MESMA assinatura de desenvolvedor da
  // Apple da instalada; o nosso app e assinado ad-hoc, entao toda tentativa morreria com erro de
  // assinatura. Sem o atualizador, o `atualizaSozinho()` da falso e o Mac cai no aviso de sempre
  // (pop-up na entrada, faixa depois) com o link do .dmg, que e o feed de Mac (ver confereVersao).
  if (NO_MAC) return
  try { atualizador = require('electron-updater').autoUpdater } catch (e) { anota('[atualiza] sem o modulo: ' + ((e && e.message) || e)); return }
  atualizador.autoDownload = true
  atualizador.autoInstallOnAppQuit = true
  atualizador.allowDowngrade = false
  atualizador.disableDifferentialDownload = true
  atualizador.logger = {
    info: (m) => anota('[atualiza] ' + String(m).slice(0, 300)),
    warn: (m) => anota('[atualiza] aviso: ' + String(m).slice(0, 300)),
    error: (m) => anota('[atualiza] erro: ' + String(m).slice(0, 300)),
    debug: () => {},
  }
  atualizador.on('error', (e) => {
    atualizadorFalhouEm = Date.now()
    anota('[atualiza] falhou: ' + String((e && e.message) || e).slice(0, 300))
    // Falhou BAIXANDO: a faixa sai do "baixando" (que ficaria girando pra sempre) e, como o
    // atualizaSozinho() passa a dar falso por 6 h, volta a faixa de baixar na mao. Falha numa
    // checagem DEPOIS de baixar nao apaga o "pronta": o arquivo baixado continua valendo e instala
    // quando o app fechar.
    if (atualizacao.fase === 'baixando') mudaAtualizacao('', '', 0)
  })
  atualizador.on('update-available', (info) => {
    const v = String((info && info.version) || '')
    versaoDoFeed = v
    // A checagem de 2 em 2 horas acha de novo a versao que ja esta baixada: o electron-updater manda
    // "update-available" e, logo depois, "update-downloaded" do arquivo que ele guardou. Sem esta
    // guarda a faixa piscaria de "pronta" pra "baixando" e voltaria.
    if (atualizacao.fase === 'pronta' && atualizacao.versao === v) return
    mudaAtualizacao('baixando', v, 0)
  })
  atualizador.on('update-not-available', (info) => {
    versaoDoFeed = String((info && info.version) || '')
    if (atualizacao.fase === 'baixando') mudaAtualizacao('', '', 0)
  })
  atualizador.on('download-progress', (p) => {
    if (atualizacao.fase !== 'baixando') return
    // 99 no maximo: 100% e so quando o arquivo passou na conferencia do sha512 (update-downloaded).
    const pct = Math.max(0, Math.min(99, Math.floor(Number(p && p.percent) || 0)))
    if (pct === atualizacao.pct) return
    atualizacao = { ...atualizacao, pct }
    // Um aviso a cada 2 s no maximo: o electron-updater manda varios por segundo, e o estado de 20 em
    // 20 s leva o numero de qualquer jeito.
    if (Date.now() - atualizacaoAvisoEm < 2000) return
    atualizacaoAvisoEm = Date.now()
    avisaCasca('sw:atualizacao', atualizacao)
  })
  atualizador.on('update-downloaded', (info) => {
    atualizacaoBaixada = String((info && info.version) || '')
    anota('[atualiza] ' + atualizacaoBaixada + ' baixada: instala quando o app fechar')
    // Sem o aviso de 30 s que existia aqui ("Versao X baixada..."): a faixa agora diz isso e fica.
    mudaAtualizacao('pronta', atualizacaoBaixada, 100)
  })
  const confere = () => { try { atualizador.checkForUpdates().catch((e) => { atualizadorFalhouEm = Date.now(); anota('[atualiza] nao conferiu: ' + String((e && e.message) || e).slice(0, 200)) }) } catch (_) { /* ok */ } }
  setTimeout(confere, 60000)
  setInterval(confere, 2 * 3600000)
}
// O aviso de baixar na mao so aparece se a atualizacao sozinha NAO estiver dando conta: app sem o
// atualizador, ou o atualizador falhou nas ultimas 6 horas.
const atualizaSozinho = () => !!atualizador && (Date.now() - atualizadorFalhouEm) > 6 * 3600000
// A FAIXA DE BAIXAR NA MAO (o `precisaBaixar` do estado) segue a MESMA regra do aviso acima, mais o
// feed atrasado. Antes ela olhava so "tem versao nova publicada", e por isso aparecia em cima da
// sozinha baixando (ver `atualizacao` la em cima). Funcao com nome pra dar pra testar recortada.
function precisaBaixarNaMao() {
  if (!versaoPublicada || !versaoMenor(app.getVersion(), versaoPublicada)) return false
  if (!atualizaSozinho()) return true
  return !!(versaoDoFeed && versaoMenor(versaoDoFeed, versaoPublicada))
}

async function confereVersao() {
  try {
    // O MAC TEM FEED PROPRIO: o pacote dele sai de outro lugar (runner do GitHub) e pode ficar atras
    // do de Windows. Ler a versao do Windows faria o Mac pedir pra baixar uma versao que nao existe
    // pra ele, toda vez que abrisse.
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/versao' + (NO_MAC ? '?so=mac' : ''),
      { signal: AbortSignal.timeout(15000) })
    if (!r.ok) return
    ajustaRelogio(r)
    const d = await r.json()
    versaoPublicada = String((d && d.versao) || '')
    urlInstalador = String((d && d.url) || '')
    if (versaoPublicada && versaoMenor(app.getVersion(), versaoPublicada) && !atualizaSozinho()) {
      // `entrada` = pode abrir o pop-up grande. Ver as duas travas la em cima.
      const entrada = podeAbrirPopupVersao(Date.now())
      if (entrada) popupVersaoFeito = true
      anota('[versao] este app e ' + app.getVersion() + ' e a publicada e ' + versaoPublicada + (entrada ? ' (pop-up de entrada)' : ' (so a faixa)'))
      // As `notas` sao o que mudou na versao nova: sem elas o pop-up pede pra atualizar sem dizer
      // por que, e a resposta natural de quem esta atendendo e fechar.
      avisaCasca('sw:versao', { atual: app.getVersion(), publicada: versaoPublicada, url: urlInstalador, notas: String((d && d.notas) || ''), entrada })
    }
  } catch (_) { /* sem rede: o aviso espera, o app funciona */ }
}

// ID DESTA MAQUINA, sorteado uma vez e guardado junto da configuracao.
//
// E o que distingue "o Bruno no PC dele" de "o Bruno no PC do vendedor". Tem que ser a MAQUINA e
// nao a pessoa: ele mesmo contou que pareia os numeros do time no computador dele e depois o
// vendedor usa no dele - sao dois lugares, o mesmo login, e e exatamente o cruzamento que a trava
// existe pra impedir.
function maquinaId() {
  if (!config.maquina) {
    config.maquina = 'm' + require('node:crypto').randomBytes(8).toString('hex')
    gravarConfig()
  }
  return config.maquina
}
const cabecalhos = () => ({
  'content-type': 'application/json',
  Authorization: 'Bearer ' + config.token,
  'x-sw-maquina': maquinaId(),
  // A VERSAO (19/10/2026): o servidor nao deixa app sem ela abrir numero que esta salvo na nuvem,
  // porque o app velho abriria a copia velha do disco por cima da nova.
  'x-sw-versao': app.getVersion(),
})

// TRAVA DE USO: PEDE, RENOVA E SOLTA.
//
// O aluguel vale 2 minutos no servidor e a renovacao vai de 45 em 45 segundos: tres chances de
// renovar antes de vencer, entao uma falha de rede nao derruba o numero da mao de quem esta
// usando. Fechou, solta na hora; caiu a luz, vence sozinho.
const alugados = new Set()
async function pedeUso(nk) {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/uso', {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify({ nk }), signal: AbortSignal.timeout(15000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('a dash respondeu ' + r.status) }
    if (d && d.ok) { alugados.add(nk); return { ok: true } }
    // A DIRECAO LIBEROU A FORCA (quarentena desta maquina): nao e "outra pessoa", e a frase do
    // servidor diz o que fazer.
    if (d && d.revogado) return { ok: false, revogado: true, erro: d.erro || d.error || 'A direção liberou este número.' }
    return { ok: false, ocupado: (d && d.ocupado) || { nome: 'outra pessoa' } }
  } catch (_) {
    // SEM RESPOSTA, NAO ABRE. Abrir "no escuro" e justamente o cruzamento que a trava evita, e o
    // preco de errar pro lado permissivo e um chip banido.
    return { ok: false, erro: 'Não deu pra falar com a dash pra conferir se alguém está usando este número.' }
  }
}
// SOLTAR TEM QUE VENCER A RENOVACAO.
//
// `soltaUso` e `pedeUso` podem estar no ar ao mesmo tempo: se a renovacao de 45s disparou um
// instante antes do fechamento, o INSERT dela chega DEPOIS do DELETE e ressuscita o aluguel por
// mais dois minutos. O `soltandoAgora` corta isso: a renovacao confere na hora de mandar, nao so
// quando o laco comecou.
const soltandoAgora = new Set()
async function soltaUso(nk) {
  alugados.delete(nk)
  soltandoAgora.add(nk)
  if (!config.token) { soltandoAgora.delete(nk); return }
  try {
    await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/uso', {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify({ nk, soltar: true }), signal: AbortSignal.timeout(10000),
    })
  } catch (_) { /* vence sozinho em 2 min */ }
  finally { soltandoAgora.delete(nk) }
}
// A renovacao confere DUAS vezes: ao montar o laco e na hora de mandar. Entre uma e outra cabe um
// fechamento inteiro.
//
// E A RESPOSTA DA RENOVACAO E LIDA (19/10/2026, revisao da sessao na nuvem). Ela era jogada fora: se
// o aluguel se perdia (esta maquina ficou mais de 2 min sem falar com a dash e outra pegou o numero,
// ou a direcao liberou a forca), o WhatsApp continuava aberto AQUI e abria LA tambem - o mesmo
// aparelho vinculado em dois computadores, que e o que a trava existe pra impedir, e com a sessao na
// nuvem pior ainda: as duas copias das chaves passam a andar separadas. Agora resposta "esta com
// outra maquina" ou "liberado pela direcao" fecha o numero aqui na hora, sem subir nada pra nuvem
// (quem tem a versao certa e a outra maquina). Falha de REDE nao fecha: sem dash ninguem pega o
// aluguel, e soluco de internet nao pode derrubar o numero de quem esta vendendo; o que vale e a
// primeira resposta de verdade depois que a rede volta.
const falhasRenova = new Map()
function perdeuONumero(nk, r) {
  alugados.delete(nk)
  falhasRenova.delete(nk)
  const s = abertos.get(nk)
  const quem = (r && r.ocupado && r.ocupado.nome) || ''
  anota('[uso] ' + nk + ' perdeu o aluguel (' + (r && r.revogado ? 'liberado pela direcao' : 'com ' + (quem || 'outra maquina')) + '): fecha aqui')
  if (!s) return
  s.semDespedida = true
  marcaFechouNaMao(nk)
  fechaNumero(nk)
  avisaCasca('sw:erro', {
    nk,
    erro: r && r.revogado
      ? (r.erro || 'A direção liberou este número, e ele foi fechado aqui.')
      : 'Este número foi aberto em outro computador' + (quem ? ' (' + quem + ')' : '') + ' e foi fechado aqui, pra não ficar o mesmo WhatsApp nos dois. '
        + 'As conversas que você fez aqui ficam só neste computador: quem abrir lá vê a cópia de lá.',
  })
}
setInterval(async () => {
  for (const nk of [...alugados]) {
    if (!alugados.has(nk) || soltandoAgora.has(nk)) continue
    const r = await pedeUso(nk)
    // FECHOU ENQUANTO A RENOVACAO VOAVA (20/10/2026, pego no teste de ponta a ponta): o pedido saiu
    // antes do fechamento, chegou no servidor DEPOIS do soltar e recriou o aluguel - e o `pedeUso`,
    // com o ok, pos o numero de volta em `alugados`, entao a renovacao seguia sozinha pra sempre e o
    // numero fechado aparecia "Aberto por" ele pra equipe inteira. Numero que nao esta mais aberto,
    // abrindo nem se despedindo nao e mais nosso: solta de novo.
    if (soltandoAgora.has(nk) || (!abertos.has(nk) && !abrindo.has(nk) && !despedidas.has(nk))) {
      alugados.delete(nk)
      if (r && r.ok) soltaUso(nk)
      continue
    }
    if (r && r.ok) { falhasRenova.delete(nk); continue }
    if (r && (r.ocupado || r.revogado)) { perdeuONumero(nk, r); continue }
    const f = (falhasRenova.get(nk) || 0) + 1
    falhasRenova.set(nk, f)
    if (f === 3) anota('[uso] ' + nk + ' sem renovar o aluguel ha ~2 min (' + ((r && r.erro) || 'sem resposta') + '); continua aberto e confere na volta da rede')
  }
}, 45000)

const ARQ_AGENTE_BAIXADO = () => path.join(app.getPath('userData'), 'agente-servido.js')
let agenteReprovado = false        // a copia baixada ja falhou nesta sessao: nao tenta de novo
let agenteDeOnde = 'instalador'    // so pro log e pro rodape dizerem a verdade

// O agente que vale AGORA, resolvido na hora da injecao (nao no boot): e isso que faz o conserto
// chegar sem fechar o app.
function agenteAgora() {
  if (!agenteReprovado) {
    try {
      const txt = fs.readFileSync(ARQ_AGENTE_BAIXADO(), 'utf8')
      if (agenteServe(txt)) { agenteDeOnde = 'servidor'; return txt }
      console.error('[agente] a copia baixada nao passou na conferencia; usando a do instalador')
    } catch (_) { /* nunca baixou, ou foi apagada: o piso resolve */ }
  }
  agenteDeOnde = 'instalador'
  try { return fs.readFileSync(CAMINHO_AGENTE, 'utf8') } catch (_) { return '' }
}

// TRES PORTAS ANTES DE DEIXAR O TEXTO ENTRAR NA PAGINA.
//  1. tamanho: resposta curta e pagina de erro disfarcada de script (o mesmo golpe que o motor leva)
//  2. assinatura: tem que ser o nosso arquivo, nao um HTML qualquer que tambem seja grande
//  3. sintaxe: `new vm.Script` parseia SEM executar. Pega arquivo truncado no meio do caminho.
// A quarta porta nao cabe aqui e acontece depois de injetar: conferir se as funcoes subiram.
function agenteServe(txt) {
  try {
    if (!txt || txt.length < 8000) return false
    if (txt.indexOf('window.__swEstado') < 0 || txt.indexOf('window.__swManda') < 0) return false
    new (require('node:vm').Script)(txt, { filename: 'agente-servido.js' })
    return true
  } catch (_) { return false }
}

// Busca a versao servida em segundo plano. Nunca bloqueia o boot: o que chegar vale na proxima
// injecao, que e recarregar a pagina do numero.
let buscandoAgente = false
async function atualizaAgente() {
  if (buscandoAgente || agenteReprovado) return
  buscandoAgente = true
  try {
    const url = String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/agente.js'
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) })
    if (!r.ok) throw new Error('respondeu ' + r.status)
    const txt = await r.text()
    if (!agenteServe(txt)) throw new Error('nao passou na conferencia (' + txt.length + ' bytes)')
    let igual = false
    try { igual = fs.readFileSync(ARQ_AGENTE_BAIXADO(), 'utf8') === txt } catch (_) { igual = false }
    if (igual) return
    // Grava em temporario e renomeia: queda de luz no meio nao deixa arquivo pela metade.
    const tmp = ARQ_AGENTE_BAIXADO() + '.tmp'
    fs.writeFileSync(tmp, txt, 'utf8')
    fs.renameSync(tmp, ARQ_AGENTE_BAIXADO())
    // QUANTOS NUMEROS FICARAM PRA TRAS. Todo numero ABERTO neste instante esta rodando o motor
    // anterior, porque o motor entra na pagina no momento em que ela carrega; numero que abrir
    // depois daqui ja nasce com o novo. Se nao ha nenhum aberto, nao ha o que recarregar - e a
    // casca nao mostra pop-up nenhum (visto no PC do Bruno em 27/10: o motor desceu as 13:40:54
    // com o app recem-aberto e sem numero, o pop-up subiu e o log registrou "recarreguei 0").
    let precisam = 0
    for (const [, st] of abertos) {
      const w = st && st.view && st.view.webContents
      if (w && !w.isDestroyed()) precisam += 1
    }
    anota('[agente] versao nova baixada (' + txt.length + ' bytes); '
      + (precisam ? precisam + ' numero(s) aberto(s) ficaram no motor anterior' : 'nenhum numero aberto, nada a recarregar'))
    avisaCasca('sw:agente', { novo: true, precisam })
  } catch (e) {
    console.error('[agente] nao atualizei: ' + ((e && e.message) || e))
  } finally { buscandoAgente = false }
}

// A QUARTA PORTA, e a que de fato protege: depois de injetar, as tres funcoes tem que estar de pe.
// Se nao estiverem, a copia baixada e REPROVADA na hora e o piso do instalador entra no lugar, na
// MESMA sessao - sem reiniciar, sem o vendedor ficar parado esperando alguem perceber.
async function confereAgente(wc) {
  let ok = false
  try {
    ok = !!(await wc.executeJavaScript(
      'typeof window.__swEstado === "function" && typeof window.__swManda === "function" && typeof window.__swIndica === "function"'))
  } catch (_) { ok = false }
  if (ok || agenteDeOnde !== 'servidor') return ok
  agenteReprovado = true
  try { fs.unlinkSync(ARQ_AGENTE_BAIXADO()) } catch (_) { /* ok */ }
  anota('[agente] a versao servida nao subiu; voltei pra do instalador e nao tento de novo nesta sessao')
  try {
    await wc.executeJavaScript(fs.readFileSync(CAMINHO_AGENTE, 'utf8'), true)
    return true
  } catch (_) { return false }
}
let motorCache = ''
async function pegaMotor() {
  if (motorCache) return motorCache
  const r = await pegaRoteiro(false)
  const url = (r && r.motor) || (String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/motor.js')
  try {
    const resp = await fetch(url)
    if (!resp.ok) throw new Error('motor respondeu ' + resp.status)
    const txt = await resp.text()
    // O motor tem ~500 KB. Resposta curta demais e pagina de erro disfarcada de script.
    if (txt.length < 100000) throw new Error('motor veio pela metade (' + txt.length + ' bytes)')
    motorCache = txt
    return txt
  } catch (e) {
    console.error('[painel] nao baixei o motor:', e && e.message)
    return ''
  }
}
// O PRELOAD PEDE O CODIGO DE FORMA SINCRONA e injeta no inicio do documento, que e o momento certo
// pro WA-JS: ele precisa estar la antes dos scripts do WhatsApp engancharem. O caminho pelo
// did-finish-load continua existindo como rede de seguranca (se o motor ainda nao tinha sido
// baixado na hora em que a pagina comecou).
ipcMain.on('sw:codigo', (e) => {
  let agente = ''
  try { agente = agenteAgora() } catch (_) { /* ok */ }
  // A troca do RTCPeerConnection (ligacao pela proxy, em teste) vai so pra view do numero com TURN.
  let lig = ''
  try { for (const s of abertos.values()) if (s.turn && s.view && s.view.webContents === e.sender) lig = codigoDaPagina(s.turn) } catch (_) { /* ok */ }
  e.returnValue = { motor: motorCache || '', agente, lig }
})

async function injetaPainel(s) {
  if (!s || !s.view || s.view.webContents.isDestroyed()) return
  const wc = s.view.webContents
  // DUAS PERGUNTAS SEPARADAS. O agente vem do disco e sempre entra; o MOTOR vem da rede e pode ter
  // falhado. Perguntar so pelo agente dava "ja esta instalado" com o motor ausente, e o painel
  // ficava em "esperando o WhatsApp carregar" pra sempre, sem ninguem saber por que.
  try {
    const temMotor = await wc.executeJavaScript('typeof window.WPP !== "undefined"').catch(() => false)
    if (!temMotor) {
      motorCache = ''                      // a copia vazia nao serve: busca de novo
      const motor = await pegaMotor()
      if (motor) await wc.executeJavaScript(motor, true).catch((e) => console.error('[painel] motor nao rodou:', e && e.message))
      else console.error('[painel] sem motor em ' + s.nk + ': o painel nao vai conseguir mandar')
    }
    const temAgente = await wc.executeJavaScript('typeof window.__swEstado === "function"').catch(() => false)
    if (!temAgente) await wc.executeJavaScript(agenteAgora(), true)
    // A troca da ligacao, se o inicio do documento perdeu (ver sw:codigo). Tarde, mas antes de alguem ligar.
    if (s.turn) {
      const temLig = await wc.executeJavaScript('window.__swLig === true').catch(() => false)
      if (!temLig) { await wc.executeJavaScript(codigoDaPagina(s.turn), true).catch(() => {}); anota('[ligacao] ' + s.nk + ' troca injetada no fim da carga') }
    }
    // A QUARTA PORTA. Injetou (ou ja estava la): as funcoes estao de pe? Se a copia servida falhar,
    // `confereAgente` volta pra do instalador aqui mesmo, sem reiniciar nada.
    await confereAgente(wc)
    console.log('[painel] pronto em ' + s.nk + (temMotor ? '' : ' (motor injetado agora)'))
  } catch (e) {
    console.error('[painel] falhou em ' + s.nk + ': ' + ((e && e.message) || e))
  }
}

// FILA DE CAPTURA. O painel manda lotes; aqui eles viram POST pra rota de ingestao do Sale Chat,
// que e a MESMA que ja alimenta o inbox, a atribuicao e o pixel. Reusar em vez de criar um segundo
// caminho evita ter duas verdades sobre a mesma conversa.
// A FILA SOBREVIVE A FECHAR O APP. Ela so existia em memoria: fechar o programa (ou um
// travamento) perdia tudo que ainda nao tinha subido, calado.
//
// ELA DEIXOU DE SER PEQUENA, e isso mudou duas regras.
//
// Quando o audio do lead passou a viajar junto (o cliente manda o endereco por audio), cada evento
// virou ate ~6,7 MB de base64. O teto da fila era de 5000 EVENTOS, o que em bytes nao quer dizer
// nada, e o arquivo era reescrito INTEIRO, de forma SINCRONA, a cada 10 segundos. Com a dash fora
// do ar e a fila cheia de audio, isso congelava o processo principal (e com ele o painel, o funil
// em andamento e o botao Parar) por centenas de milissegundos a cada ciclo; no extremo, o
// JSON.stringify estourava o limite de string do V8 e o arquivo nunca mais era escrito, ou seja a
// fila que existe pra sobreviver ao fechamento parava de existir justo no dia em que era precisa.
//
// Duas travas, as duas simples de proposito:
//   1. teto da fila em BYTES. Estourou, o anexo do evento MAIS ANTIGO e jogado fora e a mensagem
//      fica: sem o anexo a bolha ainda aparece no inbox e o lead ainda e criado (conferido no
//      worker: mediaB64 e opcional). Perder o audio e ruim; perder a mensagem e pior.
//   2. o ARQUIVO nunca guarda os bytes. Fechar o app com anexo pendente perde o anexo, nao a
//      mensagem - e em troca a gravacao sincrona volta a ser barata e o estouro do V8 some.
const ARQ_FILA = () => path.join(app.getPath('userData'), 'captura-pendente.json')
const TETO_FILA_BYTES = 40 * 1024 * 1024
const filaCaptura = []
let drenando = false
let filaSuja = false
const pesoDe = (ev) => (ev && ev.mediaB64 ? String(ev.mediaB64).length : 0) + 400
function pesoDaFila() {
  let n = 0
  for (const ev of filaCaptura) n += pesoDe(ev)
  return n
}
function gravaFila() {
  if (!filaSuja) return
  gravaFilaAgora()
}
function gravaFilaAgora() {
  filaSuja = false
  // SINCRONO DE PROPOSITO: o before-quit nao espera promessa, entao gravacao assincrona na saida
  // perde justamente o que a fila em disco existe pra salvar. Sem os bytes, o custo e irrelevante.
  try {
    const semBytes = filaCaptura.slice(0, 5000).map((ev) => {
      if (!ev || !ev.mediaB64) return ev
      const copia = { ...ev }
      delete copia.mediaB64
      delete copia.mediaMime
      return copia
    })
    fs.writeFileSync(ARQ_FILA(), JSON.stringify(semBytes), 'utf8')
  } catch (_) { /* ok */ }
}
function leFila() {
  try {
    const v = JSON.parse(fs.readFileSync(ARQ_FILA(), 'utf8'))
    if (Array.isArray(v) && v.length) {
      filaCaptura.push(...v)
      console.log('[captura] ' + v.length + ' mensagens esperando do uso anterior')
      // A BARRA TEM QUE MOSTRAR ISSO. O contador so era escrito quando chegava mensagem nova:
      // abrir o app com 200 pendentes do dia anterior parecia fila zerada.
      avisaCasca('sw:fila', { n: filaCaptura.length })
    }
  } catch (_) { /* primeiro uso */ }
}
setInterval(gravaFila, 10000)
// NO MAC, Cmd+Q (e "Sair" no Dock, e desligar o Mac) CHEGA NO before-quit PRIMEIRO, antes do X da
// janela. No Windows a saida sempre comeca pelo X, que segura a janela e sobe as sessoes pra nuvem
// antes de soltar os alugueis. Se o Mac seguisse direto, o before-quit soltaria os alugueis ANTES da
// subida, e a nuvem recusa gravar de quem nao esta com o numero: a proxima maquina abriria a copia
// velha. Entao o Cmd+Q vira o mesmo X, e o X chama app.quit() de novo quando terminar.
function macSaiPelaJanela(e) {
  if (!NO_MAC || saindoDeVez || EH_TESTE || !janela || janela.isDestroyed() || !config.token || !(abertos.size || despedidas.size)) return false
  e.preventDefault()
  try { janela.close() } catch (_) { /* ok */ }
  return true
}
app.on('before-quit', (e) => {
  if (macSaiPelaJanela(e)) return
  // FECHAR O APP E ACAO DE GENTE, pra TODO numero aberto. Sem isto, sair do programa no fim do
  // expediente geraria um alarme de queda por numero aberto, e alarme falso diario mata a
  // credibilidade do aviso em uma semana.
  try { for (const nk of abertos.keys()) marcaFechouNaMao(nk) } catch (_) { /* saindo mesmo */ }
  // O AVISO DE FECHAMENTO tambem sai daqui (ver avisaFechando): sem numero aberto o X nao passa pelo
  // saiGuardando. O before-quit nao espera promessa; se nao chegar, a dash desliga pelo aluguel.
  try { avisaFechando('fechou o app') } catch (_) { /* saindo mesmo */ }
  gravaFila()
  // Solta o que esta na mao antes de sair. Nao da pra esperar a resposta (o before-quit nao espera
  // promessa), mas o pedido sai; e se nao sair, o aluguel vence em 2 minutos de qualquer jeito.
  for (const nk of alugados) soltaUso(nk)
  // Antes de morrer, manda gravar TODAS as sessoes abertas. Sem isto, fechar o app com seis
  // numeros abertos podia perder o pareamento dos ultimos que o Chromium ainda nao tinha gravado.
  for (const nk of abertos.keys()) salvaSessao(particaoDe(nk))
})
// O RELOGIO QUE VALE E O DO SERVIDOR.
//
// `velha` (mensagem de mais de 30 minutos) decide no worker se a atribuicao e reescrita e se um
// "Pedido Concluido" vira venda. Ele saia do `Date.now()` do PC do vendedor: Windows sem servico
// de hora, maquina virtual ou bateria da placa fraca adiantam o relogio em dezenas de minutos, e
// com 40 minutos de adianto TODA mensagem recebida chegava marcada velha. Resultado silencioso:
// wa_attrib nunca gravado (a resposta sai pelo chip errado) e NENHUMA venda registrada.
//
// Calcular no servidor tambem nao serve: a fila pode ficar a noite inteira esperando a dash voltar,
// e ai a mensagem de ontem chegaria "velha" hoje e as vendas da noite seriam todas descartadas.
// Entao o carimbo continua acontecendo na CAPTURA, so que com o relogio corrigido.
let desvioRelogio = 0
// Toda resposta HTTP traz o cabecalho `Date` com a hora do servidor. Nao precisa de rota nova nem
// de campo novo: qualquer conversa com a dash ja corrige o relogio, com precisao de um segundo -
// de sobra pra uma regra de trinta minutos.
function ajustaRelogio(resp) {
  try {
    const h = resp && resp.headers && resp.headers.get('date')
    if (!h) return
    const t = Date.parse(h)
    if (!Number.isFinite(t)) return
    const novo = t - Date.now()
    if (Math.abs(novo - desvioRelogio) > 60000) {
      console.log('[relogio] o PC esta ' + Math.round(novo / 1000) + 's fora da hora do servidor; corrigindo')
    }
    desvioRelogio = novo
  } catch (_) { /* ok */ }
}
const agoraCerto = () => Date.now() + desvioRelogio
const ehVelha = (ts) => (Number(ts) > 0 && (agoraCerto() / 1000 - Number(ts)) > 1800 ? 1 : 0)

async function drenaCaptura() {
  if (drenando || !filaCaptura.length) return
  // A TRAVA VEM ANTES DE QUALQUER ESPERA. Com ela depois do await do roteiro, duas drenagens
  // entravam juntas no boot (quando o roteiro ainda nao esta em cache e a busca demora de verdade):
  // as duas montavam o mesmo lote e a fila era cortada duas vezes.
  drenando = true
  try {
    await drenaLotes()
  } finally {
    drenando = false
    gravaFila()
    avisaCasca('sw:fila', { n: filaCaptura.length })
  }
}

async function drenaLotes() {
  const r = await pegaRoteiro(false)
  // A captura vai pela rota AUTENTICADA, com o Bearer do proprio usuario. O token de ingestao nao
  // desce mais pro app (ver worker: quem o tivesse podia inventar venda).
  const alvo = (r && r.captura) || (String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/captura')
  if (!config.token) return
  while (filaCaptura.length) {
    // NAO TIRA DA FILA ANTES DA CONFIRMACAO. Antes o lote saia da fila no splice e so existia em
    // memoria: fechar o app no meio do envio perdia aquelas mensagens, sem erro nenhum. Agora a
    // fila so encolhe depois da resposta, e reenviar e seguro porque a ingestao deduplica por id.
    // LOTE POR TAMANHO, NAO SO POR CONTAGEM. Audio e foto do lead viajam em base64: 50 eventos com
    // anexo passariam de 300 MB num POST so, e o Worker derruba a requisicao sem explicar.
    const lote = []
    let peso = 0
    for (const ev of filaCaptura) {
      const tam = ev && ev.mediaB64 ? String(ev.mediaB64).length : 400
      if (lote.length && (peso + tam > 6 * 1024 * 1024 || lote.length >= 50)) break
      lote.push(ev)
      peso += tam
    }
    gravaFilaAgora()
    let aceitos = null
    try {
      // PRAZO LONGO DE PROPOSITO. O lote vai ate 6 MB de base64 e o AbortSignal e relogio de
      // parede, nao inatividade: 60 s abortaria um envio legitimo de vendedor com subida de 512
      // kbps, que cairia no catch, daria break e tentaria o MESMO lote pra sempre. 240 s cobre 6 MB
      // em ~200 kbps e ainda assim solta uma conexao meia-aberta, que era o buraco original.
      const resp = await fetch(alvo, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
        body: JSON.stringify({ events: lote }),
        signal: AbortSignal.timeout(240000),
      })
      ajustaRelogio(resp)
      if (resp.status === 401 || resp.status === 403) {
        console.error('[captura] sessao vencida: a fila fica guardada ate entrar de novo')
        avisaCasca('sw:fila', { n: filaCaptura.length, erro: 'entre de novo na dash' })
        break
      }
      if (!resp.ok) { console.error('[captura] ingestao respondeu ' + resp.status); saude.erro = 'ingestao ' + resp.status; saude.erroEm = Date.now(); break }
      const d = await resp.json().catch(() => null)
      aceitos = d && Array.isArray(d.ack) ? new Set(d.ack.map(String)) : null
      // O QUE O SERVIDOR CONFIRMOU fica registrado (ver COLHEITA): sem ack, vale o lote inteiro.
      marcaEntregues(aceitos ? [...aceitos] : lote.map((ev) => ev && ev.msgId))
      saude.drenouEm = Date.now()
      const barrados = Number(d && d.barrados) || 0
      if (barrados) console.error('[captura] o servidor recusou ' + barrados + ' evento(s) deste lote')
    } catch (e) {
      console.error('[captura] nao enviou: ' + ((e && e.message) || e))
      saude.erro = String((e && e.message) || e).slice(0, 80); saude.erroEm = Date.now()
      break
    }
    // REMOVE POR IDENTIDADE, NUNCA POR POSICAO. Entre montar o lote e chegar a resposta, o agente
    // pode ter empurrado mensagem nova pra fila; cortar os 50 primeiros por posicao jogaria fora o
    // que nunca foi enviado.
    const antes = filaCaptura.length
    const doLote = new Set(lote)
    for (let i = filaCaptura.length - 1; i >= 0; i--) {
      if (doLote.has(filaCaptura[i])) filaCaptura.splice(i, 1)
    }
    if (aceitos && aceitos.size && lote.length) {
      const naoVoltou = lote.filter((ev) => !aceitos.has(String(ev && ev.msgId))).length
      if (naoVoltou) console.error('[captura] ' + naoVoltou + ' evento(s) do lote nao voltaram no ack')
    }
    if (filaCaptura.length === antes) break   // nada saiu: para em vez de girar
    filaSuja = true
  }
}

setInterval(drenaCaptura, 15000)

// ──────────────────────────────────────────────────────────────────────────────────────────────
// A COLHEITA (23/10/2026, pedido do Bruno: "me garanta que a marcacao vai funcionar, nao importa o
// meio"). Ver o comentario do __swColheRecentes no agente.js.
//
// O QUE FALHOU, medido: a Barbara (20-21/10, 26 h) e o app INTEIRO do Guilherme (23/10, das 08:35 em
// diante, todos os numeros) pararam de mandar captura com a pagina viva - funil saindo, sinal de vida
// batendo. A captura so esperava o aviso da pagina; quando o aviso cala, ninguem perguntava.
//
// AGORA O APP PERGUNTA, de dois jeitos, e manda DIRETO pro servidor (fora da fila) o que ele nunca
// confirmou:
//   1) de 2 em 2 minutos, em cada numero aberto e conectado: as conversas que mexeram desde a ultima
//      colheita daquele numero (com 10 min de folga). Na primeira colheita de um numero vale o que
//      ficou gravado da ultima vez, ate 24 h pra tras - e o que o servidor aceita de lead atrasado.
//   2) no disparo do funil, a conversa daquele lead (ideia do Bruno: quem dispara a Etapa 1 acabou
//      de receber o lead, e a primeira mensagem dele e a que tem o codigo de desconto).
// QUEM DECIDE O QUE FALTA e o registro do que o SERVIDOR CONFIRMOU (o `ack` da ingestao), guardado em
// disco e nao o que a pagina diz que mandou: e justamente quando a pagina acha que mandou e nao
// chegou que isto precisa agir. Mensagem que esta na fila ha menos de 5 min ainda e da fila; presa ha
// mais que isso, a colheita manda de novo (o servidor joga fora a repetida pelo id).
// NUNCA TRAVA O APP: cada pergunta tem teto, e pagina que nao responde fica pra proxima volta com a
// mesma janela.
const ARQ_ENTREGUES = () => path.join(app.getPath('userData'), 'captura-entregue.json')
const entregues = new Map()      // msgId -> quando o servidor confirmou (ms)
// OS QUE FORAM ENTREGUES CIFRADOS (27/10/2026): o WhatsApp Web nao conseguiu decifrar na hora
// ("Aguardando mensagem. Abra o WhatsApp no seu celular") e a gente mandou a cifrada pra nao perder
// o lead. Quando o aparelho reenvia e a versao legivel aparece, ela tem o MESMO msg_id e a colheita
// pulava ela por ja estar em `entregues` - a conversa ficava vazia na dash pra sempre. Estes ids
// passam uma segunda vez, so com tipo de mensagem de verdade.
const cifradas = new Set()       // msgId que o servidor confirmou com corpo cifrado
const ultimaColheita = new Map() // nk -> inicio (s) da ultima colheita que a pagina respondeu
let entreguesSujo = false
let jaTinhaRegistro = false
const saude = { drenouEm: 0, erro: '', erroEm: 0, colhidas: 0, colheuEm: 0 }
function carregaEntregues() {
  try {
    const v = JSON.parse(fs.readFileSync(ARQ_ENTREGUES(), 'utf8'))
    const corte = Date.now() - 26 * 3600000
    for (const [id, t] of (Array.isArray(v && v.ids) ? v.ids : [])) if (Number(t) > corte) entregues.set(String(id), Number(t))
    for (const [nk, t] of Object.entries((v && v.colheita) || {})) ultimaColheita.set(String(nk), Number(t) || 0)
    for (const id of (Array.isArray(v && v.cifradas) ? v.cifradas : [])) if (entregues.has(String(id))) cifradas.add(String(id))
    jaTinhaRegistro = true
  } catch (_) { /* primeiro uso: a primeira colheita olha so a ultima hora */ }
}
function gravaEntregues() {
  if (!entreguesSujo) return
  entreguesSujo = false
  try {
    const corte = Date.now() - 26 * 3600000
    for (const [id, t] of entregues) if (t < corte) { entregues.delete(id); cifradas.delete(id) }
    const tmp = ARQ_ENTREGUES() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ ids: [...entregues], colheita: Object.fromEntries(ultimaColheita), cifradas: [...cifradas] }), 'utf8')
    fs.renameSync(tmp, ARQ_ENTREGUES())
  } catch (_) { /* proxima volta */ }
}
setInterval(gravaEntregues, 30000)
function marcaEntregues(ids) {
  const t = Date.now()
  for (const id of ids || []) if (id) { entregues.set(String(id), t); entreguesSujo = true }
}
function saudeDaCaptura() {
  return { fila: filaCaptura.length, drenouEm: saude.drenouEm, erro: saude.erroEm > Date.now() - 600000 ? saude.erro : '',
    colhidas: saude.colhidas, colheuEm: saude.colheuEm, entregues: entregues.size }
}
// O que a colheita trouxe e o servidor ainda nao confirmou. Na fila ha pouco tempo = ainda e da fila.
function faltamNaDash(evs, agora) {
  const naFila = new Map()
  for (const ev of filaCaptura) if (ev && ev.msgId) naFila.set(String(ev.msgId), Number(ev.__em) || 0)
  const vistos = new Set()
  return (evs || []).filter((ev) => {
    if (!ev || !ev.msgId) return false
    const id = String(ev.msgId)
    if (vistos.has(id)) return false
    // A UNICA REPETICAO QUE VALE A PENA: o id ja entregue, mas que foi entregue CIFRADO e agora tem
    // versao legivel. O servidor reconhece o msg_id e promove a linha, nao cria balao em dobro.
    if (entregues.has(id) && !(cifradas.has(id) && ev.type && ev.type !== 'ciphertext')) return false
    vistos.add(id)
    const em = naFila.get(id)
    return em === undefined || (agora - em) > 5 * 60000
  })
}
// A janela da colheita de um numero: desde a ultima (com folga), no maximo 24 h; sem registro
// nenhum (primeira vez nesta maquina), so a ultima hora - senao o primeiro dia mandaria de novo tudo
// o que ja esta na dash.
function janelaDaColheita(nk, agoraS) {
  const ult = ultimaColheita.get(nk)
  if (ult) return Math.max(agoraS - 86400, ult - 600)
  return agoraS - (jaTinhaRegistro ? 6 * 3600 : 3600)
}
async function mandaColheita(evs) {
  if (!evs.length || !config.token) return 0
  const alvo = String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/captura'
  let foram = 0
  for (let i = 0; i < evs.length; i += 40) {
    const lote = evs.slice(i, i + 40).map((ev) => ({ ...ev, velha: ehVelha(ev.ts) }))
    try {
      const resp = await fetch(alvo, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
        body: JSON.stringify({ events: lote }),
        signal: AbortSignal.timeout(60000),
      })
      ajustaRelogio(resp)
      if (!resp.ok) throw new Error('ingestao ' + resp.status)
      const d = await resp.json().catch(() => null)
      marcaEntregues(d && Array.isArray(d.ack) ? d.ack : lote.map((ev) => ev.msgId))
      foram += lote.length
    } catch (e) {
      // NAO SE PERDE: vai pra fila de sempre, que tenta de novo e fica gravada em disco.
      anota('[colheita] nao mandou direto (' + ((e && e.message) || e) + '): ' + lote.length + ' vao pra fila')
      const naFila = new Set(filaCaptura.map((x) => x && String(x.msgId)))
      for (const ev of lote) if (!naFila.has(String(ev.msgId))) filaCaptura.push({ ...ev, __em: Date.now() })
      filaSuja = true
    }
  }
  saude.colhidas += foram
  return foram
}
const perguntaPagina = (wc, codigo, teto) => Promise.race([
  wc.executeJavaScript(codigo, false),   // sem gesto: ler a pagina nao e clique (e o "clique" destravaria o plim, ver agente.js)
  espera(teto).then(() => null),
]).catch(() => null)
let colhendo = false
async function colheTodos() {
  if (colhendo || !config.token || comoId) return
  colhendo = true
  // O QUE ESTA VOLTA CONFERIU, pra faixa do CRM dizer (ver O CRM DO ATENDIMENTO): quantos numeros
  // responderam e quantas mensagens faltavam na dash.
  const marca = { em: 0, faltavam: 0, numeros: 0 }
  try {
    for (const [nk, s] of [...abertos]) {
      const wc = s && s.view && s.view.webContents
      // NAO PULA MAIS POR CAUSA DO ULTIMO ESTADO DE CONEXAO (26/10/2026). Este `continue` tinha
      // `s.connUltimo !== 'pronto'` junto, e era uma porta que so fechava: bastava a pagina reportar
      // 'qr' ou 'caiu' UMA vez pra aquele numero nunca mais ser colhido, mesmo voltando a funcionar.
      // Foi o que aconteceu com o (15) 99797-3450 hoje: conn virou 'qr' as 09:18 e a captura dele
      // morreu ali, com cliques continuando a chegar. A colheita e justamente a rede pra quando o
      // caminho normal cala - condicionar ela ao caminho normal estar bem anula o proposito.
      // Perguntar pra uma pagina que nao pode responder nao custa nada: o `perguntaPagina` ja tem
      // teto proprio e devolve null, e o laco segue pro numero seguinte.
      if (!wc || wc.isDestroyed()) continue
      const agoraS = Math.floor(agoraCerto() / 1000)
      const desde = janelaDaColheita(nk, agoraS)
      const evs = await perguntaPagina(wc, 'window.__swColheRecentes ? window.__swColheRecentes(' + desde + ', 80, 400) : null', 25000)
      if (!Array.isArray(evs)) continue   // pagina sem a funcao ou que nao respondeu: mesma janela na proxima
      // QUANTO A VOLTA CUSTOU E SE ELA COBRIU TUDO (27/10/2026). Em 26/10 eu deixei as duas voltas
      // da captura mais pesadas e o vendedor sentiu como "WhatsApp lento, funil demorando, ligacao
      // que nao completa" - e nao havia um numero em lugar nenhum pra confirmar ou desmentir.
      const carga = await perguntaPagina(wc, '({ leu: window.__swColheLeu, pulou: window.__swColhePulou, completa: window.__swColheCompleta, faltou: window.__swColheFaltou })', 3000)
      // A JANELA SO ANDA QUANDO COBRIU TUDO. A pagina le no maximo 16 conversas por volta (ler e
      // BUSCAR no servidor quando a mensagem nao esta em cache, e numero recem-aberto nesta maquina
      // nao tem nada em cache). Carimbar a hora com conversa por ler encolheria a janela na volta
      // seguinte e as que ficaram pra tras sumiriam pra sempre.
      if (!(carga && Number(carga.faltou))) { ultimaColheita.set(nk, agoraS); entreguesSujo = true }
      if (carga && (Number(carga.leu) || Number(carga.pulou))) {
        anota('[colheita] ' + nk + ': li ' + Number(carga.leu) + ' conversa(s), pulei ' + Number(carga.pulou)
          + ' que nao mexeram' + (Number(carga.completa) ? ' (volta completa)' : '')
          + (Number(carga.faltou) ? '; bati o teto, o resto vem na proxima e a janela nao andou' : ''))
      }
      saude.colheuEm = Date.now()
      const falta = faltamNaDash(evs, Date.now())
      marca.numeros += 1; marca.faltavam += falta.length
      if (!falta.length) continue
      anota('[colheita] ' + nk + ': ' + falta.length + ' mensagem(ns) que nao estavam na dash (de ' + evs.length + ' lidas desde ' + new Date(desde * 1000).toISOString().slice(11, 16) + ' UTC)')
      await mandaColheita(falta)
    }
  } catch (e) {
    anota('[colheita] estourou: ' + ((e && e.stack) || e))
  } finally {
    colhendo = false
    if (marca.numeros) { marca.em = Date.now(); saude.marcacao = marca; avisaCasca('sw:marcacao', estadoMarcacao()) }
  }
}
setInterval(() => { colheTodos().catch(() => {}) }, 120000)
// A CONVERSA DO FUNIL, uma vez por lead a cada 15 min (o funil tem varios passos; basta o primeiro).
const colheuConversa = new Map()   // nk|chatId -> ms
async function colheConversa(nk, chatId) {
  const k = String(nk) + '|' + String(chatId)
  if (Date.now() - (colheuConversa.get(k) || 0) < 15 * 60000) return
  colheuConversa.set(k, Date.now())
  if (colheuConversa.size > 2000) { for (const [x, t] of colheuConversa) if (Date.now() - t > 15 * 60000) colheuConversa.delete(x) }
  const s = abertos.get(String(nk))
  const wc = s && s.view && s.view.webContents
  if (!wc || wc.isDestroyed()) return
  const evs = await perguntaPagina(wc, 'window.__swColhe ? window.__swColhe(' + JSON.stringify(String(chatId)) + ', 25) : null', 15000)
  if (!Array.isArray(evs)) return
  const falta = faltamNaDash(evs, Date.now())
  if (!falta.length) return
  anota('[colheita] funil em ' + nk + ': ' + falta.length + ' mensagem(ns) do lead que nao estavam na dash')
  await mandaColheita(falta)
}

// ──────────────────────────────────────────────────────────────────────────────────────────────
// O CRM DO ATENDIMENTO (23/10/2026, pedido do Bruno: os vendedores gostavam do CRM do inbox da dash
// e querem o mesmo aqui, "sempre disponivel quando eles rolassem para baixo, mesmo que troquem de
// conversa").
//
// ONDE: uma faixa fixa no pe da area do WhatsApp da janela principal (ALTURA_FAIXA_CRM), desenhada
// pela casca. Clicar nela, ou rolar o mouse pra baixo em cima dela, abre o quadro na area inteira do
// WhatsApp; a view sai da tela (ver areaConteudo) e volta quando fecha. A faixa e da casca, nao do
// numero: trocar de conversa ou de numero nao mexe nela.
//
// O MESMO CRM DA DASH: os cards e as etapas saem do /api/wa/crm (o mesmo corte por cargo do inbox) e
// arrastar grava pelo /api/wa/chat/stage. Nada novo no servidor, entao a dash e o app nunca discordam.
//
// E A MARCACAO: abrir ou reler o quadro tambem roda a colheita na hora (no maximo uma vez por
// minuto). E o que faz o CRM cumprir o que o Bruno pediu dele, "o SellWave Web vai conseguir
// registrar todos os leads que chegaram": a colheita manda pra dash a mensagem que o caminho normal
// perdeu, e o lead aparece no quadro na volta seguinte. A faixa diz quando ela conferiu.
function defineCrm(v) {
  v = !!v
  if (crmAberto === v) return
  crmAberto = v
  reposicionaPrincipal()
  // O FOCO VAI JUNTO: com o quadro aberto, o teclado nao pode continuar escrevendo na conversa que
  // saiu da tela (e o Esc do quadro tem que chegar na casca).
  try {
    if (v && casca) casca.webContents.focus()
    else {
      const s = ativoAgora && !destacados.has(ativoAgora) ? abertos.get(ativoAgora) : null
      if (s && !s.view.webContents.isDestroyed()) s.view.webContents.focus()
    }
  } catch (_) { /* foco e conforto */ }
  avisaArea()
}

// O comeco de cada periodo do quadro, no horario de Brasilia (o mesmo da dash).
function inicioDoPeriodo(periodo) {
  const agora = new Date(agoraCerto() - 3 * 3600000)   // o relogio de Brasilia lido como UTC
  const meiaNoite = Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate()) + 3 * 3600000
  if (periodo === 'hoje') return Math.floor(meiaNoite / 1000)
  if (periodo === '7d') return Math.floor((meiaNoite - 6 * 86400000) / 1000)
  return Math.floor((Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1) + 3 * 3600000) / 1000)   // 'mes'
}
const diaBr = (s) => new Date(s * 1000 - 3 * 3600000).toISOString().slice(0, 10)

let crmColheuEm = 0
function garanteMarcacao() {
  if (Date.now() - crmColheuEm < 60000) return
  crmColheuEm = Date.now()
  colheTodos().catch(() => {})
}
function estadoMarcacao() {
  const m = saude.marcacao || null
  const prontos = [...abertos.values()].filter((s) => s && s.connUltimo === 'pronto').length
  return { prontos, em: (m && m.em) || 0, faltavam: (m && m.faltavam) || 0, numeros: (m && m.numeros) || 0 }
}

const authCrm = () => ({ Authorization: 'Bearer ' + config.token })
const comoQs = () => (comoId ? '&como=' + encodeURIComponent(comoId) : '')
const respostaRuim = (r) => (r.status === 401 || r.status === 403) ? 'Entre de novo na dash.' : 'A dash respondeu ' + r.status + '.'

ipcMain.handle('sw:crm-abrir', (_e, { aberto }) => {
  if (aberto && !config.token) return { ok: false }
  defineCrm(!!aberto)
  if (aberto) garanteMarcacao()
  return { ok: true, aberto: crmAberto }
})

ipcMain.handle('sw:crm-dados', async (_e, { periodo, sig }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const de = inicioDoPeriodo(String(periodo || 'mes'))
  if (crmAberto) garanteMarcacao()
  try {
    const r = await fetch(baseApi() + '/api/wa/crm?de=' + de + '&ate=0' + (sig ? '&sig=' + encodeURIComponent(sig) : '') + comoQs(),
      { headers: authCrm(), signal: AbortSignal.timeout(20000) })
    ajustaRelogio(r)
    if (!r.ok) return { ok: false, erro: respostaRuim(r), marcacao: estadoMarcacao() }
    const d = await r.json()
    return { ...(d || {}), de, marcacao: estadoMarcacao() }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.', marcacao: estadoMarcacao() } }
})

ipcMain.handle('sw:crm-etapa', async (_e, { fone, etapa }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  try {
    const r = await fetch(baseApi() + '/api/wa/chat/stage', {
      method: 'POST', headers: { ...authCrm(), 'content-type': 'application/json' },
      body: JSON.stringify({ phone: String(fone || ''), stage: String(etapa || '') }), signal: AbortSignal.timeout(15000),
    })
    ajustaRelogio(r)
    if (!r.ok) { let m = ''; try { m = ((await r.json()) || {}).error || '' } catch (_) { /* ok */ } return { ok: false, erro: m || respostaRuim(r) } }
    return { ok: true }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
})

// O "PEDIDO CONCLUIDO" do card em Fechou: so quando ele clica (a lista de vendas traz o texto inteiro
// de cada pedido, e nao tem por que viajar a cada releitura do quadro). 60 dias, como a dash: o card
// entra em Fechou pela data em que fechou, e o pedido pode ser de antes do comeco do periodo.
let crmVendas = { chave: '', em: 0, lista: [] }
ipcMain.handle('sw:crm-pedido', async (_e, { fone }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const agoraS = Math.floor(agoraCerto() / 1000)
  const chave = String(comoId)
  try {
    if (crmVendas.chave !== chave || Date.now() - crmVendas.em > 120000) {
      const r = await fetch(baseApi() + '/api/wa/sales?from=' + diaBr(agoraS - 60 * 86400) + '&to=' + diaBr(agoraS),
        { headers: authCrm(), signal: AbortSignal.timeout(20000) })
      ajustaRelogio(r)
      if (!r.ok) return { ok: false, erro: respostaRuim(r) }
      const d = await r.json()
      const lista = Array.isArray(d && d.sales) ? d.sales : (Array.isArray(d) ? d : [])
      crmVendas = { chave, em: Date.now(), lista }
    }
    const k8 = String(fone || '').replace(/\D/g, '').slice(-8)
    const venda = crmVendas.lista.filter((v) => String((v && v.phone) || '').replace(/\D/g, '').slice(-8) === k8)
      .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))[0] || null
    return { ok: true, venda: venda ? { raw: String(venda.raw || ''), valor: Number(venda.value) || 0, ts: Number(venda.ts) || 0, nome: String(venda.name || '') } : null }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
})

// ABRIR A CONVERSA DO CARD no numero em que o lead chegou. A instancia da conversa termina nos 8
// digitos do numero (ax_<at>_<8 digitos>), que e como a casa casa telefone.
//  - numero aberto aqui: vai pra ele (ou pra janela dele, se estiver destacado) e abre a conversa;
//  - numero fechado: a casca abre ele pelo caminho de sempre (o mesmo do clique na lista, com a
//    trava de "em uso" e tudo) e a conversa abre sozinha quando o WhatsApp dele ficar pronto.
let crmPendente = null   // { k8, fone, ate }
async function abreConversaNa(nk, fone) {
  const s = abertos.get(nk)
  const wc = s && s.view && s.view.webContents
  if (!wc || wc.isDestroyed()) return false
  if (s.connUltimo !== 'pronto') { crmPendente = { k8: nk.slice(-8), fone, ate: Date.now() + 120000 }; return false }
  const r = await perguntaPagina(wc, 'window.__swAbreConversa ? window.__swAbreConversa(' + JSON.stringify(String(fone)) + ') : null', 15000)
  try { wc.focus() } catch (_) { /* ok */ }
  return !!(r && r.ok)
}
function crmAbrePendente(s) {
  const p = crmPendente
  if (!p || !s || !s.nk || s.nk.slice(-8) !== p.k8) return
  crmPendente = null
  if (Date.now() > p.ate) return
  // O WhatsApp diz "pronto" antes de terminar de montar a lista de conversas: um respiro antes.
  setTimeout(() => { abreConversaNa(s.nk, p.fone).catch(() => {}) }, 2500)
}
ipcMain.handle('sw:crm-conversa', async (_e, { fone, instancia, nk: escolhido, origem: naOrigem }) => {
  // CHAMAR POR OUTRO NUMERO (24/10/2026, pedido do Bruno: o numero em que o lead chegou foi banido, e
  // o vendedor nao tinha como chamar o lead por outro). O vendedor escolhe um numero ABERTO aqui e a
  // conversa abre nele: o motor acha a conversa que ja existe ou comeca uma nova com aquele telefone.
  if (escolhido) {
    const nkE = numKey(escolhido)
    if (!abertos.has(nkE)) return { ok: false, erro: 'Esse número não está aberto aqui. Abra ele na lista primeiro.' }
    defineCrm(false)
    mostra(nkE)
    const abriu = await abreConversaNa(nkE, fone)
    return { ok: true, nk: nkE, abriu }
  }
  const k8 = (String(instancia || '').match(/_(\d{8})$/) || [])[1] || ''
  if (!k8) return { ok: false, semNumero: true, erro: 'Não sei em qual número essa conversa chegou. Escolha por qual chamar.' }
  const n = (config.numeros || []).find((x) => x && numKey(x.numero).slice(-8) === k8)
  // O NUMERO DE ORIGEM SAIU (banido some da lista; ou nunca foi desta pessoa): em vez de erro, a casca
  // oferece os numeros abertos aqui pra chamar o lead por outro.
  if (!n || n.banido) return { ok: false, semNumero: true, erro: 'O número em que esse lead chegou ' + (n ? 'foi banido' : 'não está mais na sua lista') + '. Escolha por qual número chamar.' }
  const nk = [...abertos.keys()].find((k) => k.slice(-8) === k8)
  if (nk) {
    defineCrm(false)
    mostra(nk)                      // destacado: foca a janela dele
    const abriu = await abreConversaNa(nk, fone)
    return { ok: true, nk, abriu }
  }
  // FECHADO E FORA DE USO (Restrito, Em analise): antes de abrir ele, pergunta. O vendedor pode chamar
  // por outro numero ou abrir o de origem mesmo assim.
  if (n.apto === false && !naOrigem) {
    return { ok: false, semNumero: true, origem: n.numero,
      erro: 'O número em que esse lead chegou está ' + String(n.status || 'fora de uso').toLowerCase() + '. Escolha por qual número chamar.' }
  }
  crmPendente = { k8, fone: String(fone), ate: Date.now() + 300000 }
  defineCrm(false)
  return { ok: true, fechado: true, numero: n.numero }
})

// ──────────────────────────────────────────────────────────────────────────────────────────────
// A COBRANCA (31/10/2026, versao de cobrador: "o nosso Kanban, pra ele visualizar quem ele deve
// estar cobrando", e uma agenda "dos pedidos que ele deve cobrar, os atrasados e os que vao chegar").
//
// O quadro e a agenda moram na casca (ui/cobranca.js), na mesma faixa do pe da area do WhatsApp que
// o CRM do atendimento usa (e por isso o defineCrm serve aos dois: so um aparece por vez, pelo modo).
// A ficha do pedido (ui/cob-comum.js) aparece no quadro e no painel ao lado da conversa.
//
// LER: /api/swweb/cobranca (a lista, com assinatura pra nao baixar igual) e /api/swweb/cobranca/pedido
// (a ficha com os links). GRAVAR: /api/lead/:id com patch, a mesma rota da dash. Tudo com o login de
// quem esta no app; no "ver como" da direcao a LEITURA vem como o cobrador e a GRAVACAO como a direcao.
const baseCob = () => String(config.apiBase).replace(/\/+$/, '')
const comoE = () => (comoId ? '&como=' + encodeURIComponent(comoId) : '')
async function lerCob(caminho, prazoMs) {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  try {
    const r = await fetch(baseCob() + caminho, { headers: authCrm(), signal: AbortSignal.timeout(prazoMs || 25000) })
    ajustaRelogio(r)
    if (!r.ok) { let m = ''; try { m = ((await r.json()) || {}).error || '' } catch (_) { /* ok */ } return { ok: false, erro: m || respostaRuim(r) } }
    return await r.json()
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
}
async function salvaCob(id, patch) {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const lid = String(id || '').trim()
  if (!/^[\w.-]{1,40}$/.test(lid) || !patch || typeof patch !== 'object') return { ok: false, erro: 'Pedido inválido.' }
  try {
    const r = await fetch(baseCob() + '/api/lead/' + encodeURIComponent(lid), {
      method: 'POST', headers: { ...authCrm(), 'content-type': 'application/json' },
      body: JSON.stringify({ patch }), signal: AbortSignal.timeout(25000),
    })
    ajustaRelogio(r)
    let d = {}
    try { d = await r.json() } catch (_) { d = {} }
    if (!r.ok || !d.ok) return { ok: false, erro: (d && d.error) || respostaRuim(r), mudou: !!(d && d.mudou) }
    anota('[cobranca] pedido ' + lid + ' gravado: ' + Object.keys(patch).filter((k) => k !== 'antes').join(','))
    // `parcelas` (05/11/2026): quantas parcelas o pedido ficou tendo quando o patch levou pagamento_add.
    // Servidor que nao conhece a parcela nao manda, e a ficha sabe que ela NAO entrou.
    return { ok: true, negados: Array.isArray(d.negados) ? d.negados : [], ...(d.avisada ? { avisada: true } : {}), ...(Number.isFinite(Number(d.parcelas)) && d.parcelas != null ? { parcelas: Number(d.parcelas) } : {}) }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
}
// O LINK CURTO e o mesmo encurtador da dash. Dominio que ele nao aceita (plataforma de Pix nova, por
// exemplo) volta 400 e a ficha manda o link inteiro.
async function curtoCob(url, id) {
  const u = String(url || '')
  if (!/^https?:\/\//i.test(u) || !config.token) return { ok: false }
  try {
    const r = await fetch(baseCob() + '/api/short', {
      method: 'POST', headers: { ...authCrm(), 'content-type': 'application/json' },
      body: JSON.stringify({ url: u, lead_id: String(id || '') }), signal: AbortSignal.timeout(12000),
    })
    if (!r.ok) return { ok: false }
    const d = await r.json()
    return d && d.short_url ? { ok: true, url: String(d.short_url) } : { ok: false }
  } catch (_) { return { ok: false } }
}
const abreLinkCob = (url) => {
  const u = String(url || '')
  // SO http(s): o texto vem de dado de pedido, e `shell.openExternal` abriria qualquer esquema.
  if (!/^https?:\/\//i.test(u)) return { ok: false }
  try { shell.openExternal(u) } catch (_) { return { ok: false } }
  return { ok: true }
}
ipcMain.handle('sw:cob-dados', (_e, { sig }) => lerCob('/api/swweb/cobranca?sig=' + encodeURIComponent(String(sig || '')) + comoE()))
// O PULSO DO QUADRO (06/12/2026, queixa dos cobradores: "o segundo Kanban acaba nao atualizando no mesmo
// instante"): a versao do estado, uns 40 bytes. Mudou, o quadro rele na hora em vez de esperar os 30 s.
ipcMain.handle('sw:cob-pulso', () => lerCob('/api/state/pulso'))
ipcMain.handle('sw:cob-pedido', (_e, { id }) => lerCob('/api/swweb/cobranca/pedido?id=' + encodeURIComponent(String(id || '')) + comoE()))
ipcMain.handle('sw:cob-salva', (_e, { id, patch }) => salvaCob(id, patch))
ipcMain.handle('sw:cob-curto', (_e, { url, id }) => curtoCob(url, id))
ipcMain.handle('sw:abrir-link', (_e, { url }) => abreLinkCob(url))
ipcMain.handle('swp:cob-pedido', (_e, { phone }) => {
  const f = String(phone || '').replace(/\D/g, '')
  if (f.length < 8) return { ok: true, pedidos: [] }
  return lerCob('/api/swweb/cobranca/pedido?phone=' + encodeURIComponent(f) + comoE())
})
ipcMain.handle('swp:cob-salva', (_e, { id, patch }) => salvaCob(id, patch))
ipcMain.handle('swp:cob-curto', (_e, { url, id }) => curtoCob(url, id))
// O PRINT DO PAGAMENTO E DO COMENTARIO (17/11/2026, audio do Bryan: "nao da pra colar a imagem pelo
// aplicativo, so pelo web"). Sobe pro MESMO lugar do comprovante da dash (/api/comprovante, R2) com o
// login de quem esta no app, e devolve o link; a ficha grava o comentario com a imagem. So imagem, ate
// 20 MB. Os bytes vem da pagina (arquivo ou Ctrl+V) ou da area de transferencia (sw:cob-cola-print).
async function sobeCob(id, arq) {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const lid = String(id || '').trim()
  if (!/^[\w.-]{1,40}$/.test(lid)) return { ok: false, erro: 'Pedido inválido.' }
  const mime = String((arq && arq.mime) || '').toLowerCase()
  // PDF tambem (06/12/2026): o comprovante do pagamento as vezes e PDF. O servidor so guarda imagem e PDF.
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(mime) && mime !== 'application/pdf') return { ok: false, erro: 'Só imagem ou PDF' }
  let corpo = null
  try { corpo = Buffer.from(arq && arq.bytes ? arq.bytes : []) } catch (_) { corpo = null }
  if (!corpo || !corpo.length) return { ok: false, erro: 'Imagem vazia' }
  if (corpo.length > 20 * 1024 * 1024) return { ok: false, erro: 'Imagem muito grande (máximo 20 MB)' }
  const nome = String((arq && arq.nome) || 'print.png').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60)
  try {
    const r = await fetch(baseCob() + '/api/comprovante?lead=' + encodeURIComponent(lid) + '&nome=' + encodeURIComponent(nome), {
      method: 'POST', headers: { ...authCrm(), 'content-type': mime }, body: corpo, signal: AbortSignal.timeout(60000),
    })
    ajustaRelogio(r)
    let d = {}
    try { d = await r.json() } catch (_) { d = {} }
    if (!r.ok || !d.ok || !d.url) return { ok: false, erro: (d && d.error) || respostaRuim(r) }
    anota('[cobranca] imagem do pedido ' + lid + ' enviada (' + Math.round(corpo.length / 1024) + ' KB)')
    return { ok: true, url: String(d.url), mime: String(d.mime || mime) }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
}
// AS FRASES PRONTAS (17/11/2026, o lapis que o Bryan pediu): grava a lista inteira pela rota da dash,
// que decide quem pode (direcao e cobrador da casa).
async function prontosCob(lista) {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const l = (Array.isArray(lista) ? lista : []).map((x) => String(x == null ? '' : x).trim().slice(0, 200)).filter(Boolean).slice(0, 60)
  try {
    const r = await fetch(baseCob() + '/api/coment-prontos', {
      method: 'POST', headers: { ...authCrm(), 'content-type': 'application/json' }, body: JSON.stringify({ lista: l }), signal: AbortSignal.timeout(25000),
    })
    ajustaRelogio(r)
    let d = {}
    try { d = await r.json() } catch (_) { d = {} }
    if (!r.ok || !d.ok) return { ok: false, erro: (d && d.error) || respostaRuim(r) }
    return { ok: true, lista: Array.isArray(d.lista) ? d.lista : l }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
}
function printDaAreaCob() {
  try {
    const img = clipboard.readImage()
    if (!img || img.isEmpty()) return { ok: false, vazio: true }
    const png = img.toPNG()
    if (!png || !png.length) return { ok: false, vazio: true }
    return { ok: true, bytes: new Uint8Array(png), mime: 'image/png', nome: 'print-' + Date.now() + '.png' }
  } catch (e) { anota('[colar] ' + (e && e.message)); return { ok: false, erro: String((e && e.message) || 'não li a área de transferência') } }
}
ipcMain.handle('sw:cob-sobe', (_e, { id, arq }) => sobeCob(id, arq))
ipcMain.handle('swp:cob-sobe', (_e, { id, arq }) => sobeCob(id, arq))
ipcMain.handle('sw:cob-cola-print', () => printDaAreaCob())
ipcMain.handle('sw:cob-prontos', (_e, { lista }) => prontosCob(lista))
ipcMain.handle('swp:cob-prontos', (_e, { lista }) => prontosCob(lista))
// A ABA AUTOMACOES do painel do cobrador (11/11/2026): o que cada mensagem automatica faz, se esta
// ligada pra ESTA pessoa e o que saiu hoje. Ligar e desligar grava so a dela (a direcao, no "ver
// como", grava a do cobrador que esta vendo: `de`). Quem decide o que sai continua sendo o servidor.
//
// DE QUEM E A ABA (13/11/2026, rodada 2). O cobrador ve a dele. A direcao escolhe NA PROPRIA ABA, sem
// passar pelo "ver como" dos Ajustes: `quem` = 'casa' (a operacao inteira: o liga/desliga e o texto da
// casa, os envios de todos) ou o id de um cobrador. Sem escolha vale o "ver como" de um cobrador, se
// ela estiver nele, e fora dele a casa. Pro servidor, direcao sem `como` e sem `de` E a casa.
// So a direcao escolhe: o `quem` de qualquer outra pessoa e ignorado aqui (e o servidor recusaria).
function autoAlvo(quem) {
  const q = String(quem || '')
  if (direcaoReal && q === 'casa') return ''
  if (direcaoReal && /^[A-Za-z0-9_-]{3,60}$/.test(q)) return q
  return modoCobranca() ? comoId : ''
}
ipcMain.handle('swp:auto-config', (_e, o) => {
  const alvo = autoAlvo(o && o.quem)
  return lerCob('/api/swweb/auto/config?v=1' + (alvo ? '&como=' + encodeURIComponent(alvo) : ''))
})
ipcMain.handle('swp:auto-liga', async (_e, { id, ligado, quem }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const aid = String(id || '')
  if (!/^[a-z]{2,6}$/.test(aid)) return { ok: false, erro: 'Automação inválida.' }
  try {
    const r = await fetch(baseCob() + '/api/swweb/auto/config', {
      method: 'POST', headers: { ...authCrm(), 'content-type': 'application/json' },
      body: JSON.stringify({ id: aid, ligado: !!ligado, ...(autoAlvo(quem) ? { de: autoAlvo(quem) } : {}) }), signal: AbortSignal.timeout(25000),
    })
    let d = {}
    try { d = await r.json() } catch (_) { d = {} }
    if (!r.ok || !d.ok) return { ok: false, erro: (d && d.error) || respostaRuim(r) }
    anota('[auto] ' + aid + ' ' + (ligado ? 'ligada' : 'desligada') + ' pelo painel')
    // a proxima pergunta ao servidor nao espera o minuto: o que foi desligado para de vir ja
    autoProximaEm = 0
    return d
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
})
// O TEXTO DE CADA AUTOMACAO (13/11/2026, pedido do Bruno: "eu quero que tanto eu quanto os meus
// cobradores tenham autonomia para poder editar essas mensagens"). O cobrador grava a versao DELE (so
// vale no que sai pelos numeros dele); a direcao, no "ver como", grava a do cobrador que esta vendo
// (`de`) ou a da casa (`todos`). `padrao` apaga a versao da pessoa. Quem confere o texto (palavra
// entre chaves que a mensagem nao sabe preencher) e o servidor, e a frase dele volta pra tela.
ipcMain.handle('swp:auto-texto', async (_e, { campo, texto, todos, padrao, quem }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const c = String(campo || '')
  if (!/^[a-z0-9]{2,12}$/.test(c)) return { ok: false, erro: 'Mensagem inválida.' }
  const t = String(texto == null ? '' : texto)
  if (!padrao && t.length > 2000) return { ok: false, erro: 'A mensagem passou de 2.000 letras.' }
  try {
    const r = await fetch(baseCob() + '/api/swweb/auto/config', {
      method: 'POST', headers: { ...authCrm(), 'content-type': 'application/json' },
      body: JSON.stringify({ campo: c, ...(padrao ? { padrao: true } : { texto: t }), ...(todos && !padrao ? { todos: true } : {}), ...(autoAlvo(quem) ? { de: autoAlvo(quem) } : {}) }),
      signal: AbortSignal.timeout(25000),
    })
    let d = {}
    try { d = await r.json() } catch (_) { d = {} }
    if (!r.ok || !d.ok) return { ok: false, erro: (d && d.error) || respostaRuim(r) }
    anota('[auto] texto ' + c + (padrao ? ' de volta ao padrão' : todos ? ' trocado pra todos' : ' trocado') + ' pelo painel')
    // o que ja esta na mao saiu com o texto antigo; a proxima pergunta ao servidor nao espera o minuto
    autoProximaEm = 0
    return d
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
})
ipcMain.handle('swp:abrir-link', (_e, { url }) => abreLinkCob(url))
ipcMain.handle('swp:copiar', (_e, { texto }) => {
  const t = String(texto || '')
  // 20 mil: a mensagem do roteiro copiada pela previa pode passar dos 2 mil de antes.
  if (!t || t.length > 20000) return { ok: false }
  try { clipboard.writeText(t); return { ok: true } } catch (_) { return { ok: false } }
})

// POR QUAL NUMERO CHAMAR O CLIENTE (a contingencia do cobrador: "caso tenha algum problema com algum
// numero, ele consiga utilizar o outro"). Pedido nao tem instancia (ele nasceu no numero do VENDEDOR),
// entao a escolha e daqui, nesta ordem:
//   1) o numero que ele escolheu no menu;
//   2) O NUMERO EM QUE O CLIENTE JA FALOU COM ELE (03/11/2026, pedido do Bruno: "toda vez que um
//      cobrador clicar ali no iconezinho, ele ja abra o numero que ja esta vinculado para ele, na
//      conversa daquele lead"). O vendedor passa o contato do cobrador e o cliente escreve num dos
//      numeros dele: e ali que a conversa continua, aberto ou fechado (fechado abre e a conversa vem
//      sozinha). Mais de um: o da mensagem mais recente. Ver vinculadoCob;
//   3) "caso aquele cliente nunca tenha entrado em contato (...) ele vai abrir uma nova conversa com o
//      numero que ele esta aberto naquele momento": o numero da tela, se conectado;
//   4) qualquer aberto e conectado que nao esteja Restrito.
// Nenhum conectado: a casca mostra a lista dele pra escolher (os fechados abrem e a conversa vem
// sozinha quando o WhatsApp ficar pronto, o mesmo caminho do CRM).
const restritoCob = (n) => /restrit/i.test(String((n && n.status) || ''))
const prontoCob = (nk) => { const s = abertos.get(nk); return !!(s && s.connUltimo === 'pronto') }
// Numero aberto que nao vai responder (caiu, pede QR, proxy fora): o vinculado nesse estado cede pro
// da tela em vez de deixar a conversa pendurada esperando um WhatsApp que nao volta sozinho.
const quebradoCob = (nk) => { const s = abertos.get(nk); return !!(s && /^(qr|caiu|bloqueado|conflito|proxy|versao)$/.test(String(s.connUltimo || ''))) }
// O ESCOLHIDO ENTRE OS VISTOS: `vistos` = [{ n8, ts }] de onde vier (a pagina de cada numero e o
// servidor), `meus` = os numeros dele que nao estao banidos. Devolve o numero da lista dele, ou null.
function numeroVinculadoCob(vistos, meus) {
  const dele = new Map()
  for (const n of (meus || [])) { const k = numKey(n && n.numero).slice(-8); if (k.length === 8) dele.set(k, n) }
  let melhor = null, tsM = 0
  for (const v of (vistos || [])) {
    const k = String((v && v.n8) || ''), ts = Number(v && v.ts) || 0
    if (!dele.has(k) || ts <= 0 || ts <= tsM) continue
    tsM = ts; melhor = dele.get(k)
  }
  return melhor
}
// AS DUAS FONTES, AO MESMO TEMPO E COM PRAZO CURTO (e um clique esperando):
//  - a PAGINA de cada numero aberto e conectado (so leitura, ver __swConversaCom no agente): ve a
//    conversa que o WhatsApp tem, inclusive a de antes do app existir e a que chegou agora;
//  - o SERVIDOR (/api/swweb/cobranca/contato): ve os numeros FECHADOS e os de outra maquina.
// Qualquer uma que falhar so deixa de votar.
async function vinculadoCob(f, meus) {
  const dele8 = new Set(meus.map((n) => numKey(n.numero).slice(-8)))
  const vistos = []
  const daPagina = [...abertos.entries()]
    .filter(([nk, s]) => dele8.has(nk.slice(-8)) && s.connUltimo === 'pronto' && s.view && !s.view.webContents.isDestroyed())
    .map(async ([nk, s]) => {
      const r = await perguntaPagina(s.view.webContents, 'window.__swConversaCom ? window.__swConversaCom(' + JSON.stringify(f) + ') : null', 4000)
      if (r && r.ok && r.recebeu) vistos.push({ n8: nk.slice(-8), ts: Number(r.ts) || 1 })
    })
  const doServidor = lerCob('/api/swweb/cobranca/contato?phone=' + encodeURIComponent(f) + comoE(), 5000).then((r) => {
    for (const x of ((r && r.ok && Array.isArray(r.numeros)) ? r.numeros : [])) vistos.push({ n8: String(x.n8 || ''), ts: Number(x.ts) || 0 })
  })
  await Promise.allSettled([...daPagina, doServidor])
  return numeroVinculadoCob(vistos, meus)
}
function lembraCob(k8, nk) {
  if (!k8 || !nk) return
  const m = (config.cobUltimo && typeof config.cobUltimo === 'object') ? config.cobUltimo : {}
  delete m[k8]
  m[k8] = nk
  const ks = Object.keys(m)
  for (const k of ks.slice(0, Math.max(0, ks.length - 800))) delete m[k]   // os 800 mais recentes
  config.cobUltimo = m
  gravarConfig()
}
// O MESMO CAMINHO PRO QUADRO (icone do card) E PRO PAINEL (lista da aba Cobranca, 14/11/2026).
ipcMain.handle('sw:cob-conversa', (_e, { fone, nk }) => cobConversa(fone, nk))
async function cobConversa(fone, escolhido) {
  const f = String(fone || '').replace(/\D/g, '')
  if (f.length < 10) return { ok: false, erro: 'Esse pedido está sem telefone válido.' }
  const k8 = f.slice(-8)
  const meus = (config.numeros || []).filter((n) => n && n.numero && !n.banido)
  const naTela = async (nk) => {
    defineCrm(false)
    mostra(nk)
    const abriu = await abreConversaNa(nk, f)
    lembraCob(k8, nk)
    return { ok: true, nk, abriu }
  }
  if (escolhido) {
    const nkE = numKey(escolhido)
    if (abertos.has(nkE)) return naTela(nkE)
    const n = meus.find((x) => numKey(x.numero) === nkE)
    if (!n) return { ok: false, erro: 'Esse número não está na sua lista.' }
    crmPendente = { k8: nkE.slice(-8), fone: f, ate: Date.now() + 300000 }
    defineCrm(false)
    lembraCob(k8, nkE)
    return { ok: true, fechado: true, numero: n.numero }
  }
  const naoRestrito = (nk) => !restritoCob(meus.find((n) => numKey(n.numero) === nk))
  // 2) O NUMERO EM QUE O CLIENTE JA FALOU (ver o comentario de cima). Restrito tambem vale: a conversa
  // ja existe, e responder quem escreveu e o que o numero restrito ainda faz.
  const vinc = await vinculadoCob(f, meus)
  let aviso = ''
  if (vinc) {
    const nkV = numKey(vinc.numero)
    if (abertos.has(nkV) && !quebradoCob(nkV)) return naTela(nkV)
    if (!abertos.has(nkV)) {
      crmPendente = { k8: nkV.slice(-8), fone: f, ate: Date.now() + 300000 }
      defineCrm(false)
      lembraCob(k8, nkV)
      return { ok: true, fechado: true, numero: vinc.numero, aviso: 'Abrindo o número em que esse cliente falou com você.' }
    }
    aviso = 'Esse cliente falou com você no ' + vinc.numero + ', mas esse número está fora do ar. Abri no número da tela.'
  }
  // 3) NUNCA FALOU: o numero da tela (03/11/2026, pedido do Bruno: "o cobrador seleciona um dos numeros
  // (...) no momento em que ele clicar nesse botaozinho verde, eu quero que ele ja abra a conversa").
  if (ativoAgora && abertos.has(ativoAgora) && prontoCob(ativoAgora) && !destacados.has(ativoAgora) && naoRestrito(ativoAgora)) return { ...(await naTela(ativoAgora)), aviso }
  const outro = [...abertos.keys()].find((k) => prontoCob(k) && !destacados.has(k) && naoRestrito(k))
  if (outro) return { ...(await naTela(outro)), aviso }
  return {
    ok: false, semNumero: true,
    erro: meus.length ? 'Nenhum número conectado agora. Escolha por qual chamar.' : 'Você ainda não tem número. Peça pra direção pôr um no seu nome na Contingência.',
  }
}

// A LISTA DA ABA COBRANCA DO PAINEL (14/11/2026). Pedido do Bruno: o cobrador com dois numeros "troca de
// numero de cobranca para outro [e] nao visualiza nenhuma das cobrancas (...) gostaria que aparecessem
// ali os leads, mesmo que sejam de outro numero, porem com um pouco mais apagado". E o mesmo quadro do
// app (/api/swweb/cobranca), que agora diz de qual numero e cada cliente (`numCli`) e onde ele ja falou
// (`falou`). `sig` = a assinatura da lista que o painel ja tem: sem mudanca volta { igual: true }.
ipcMain.handle('swp:cob-lista', (_e, o) => lerCob('/api/swweb/cobranca?sig=' + encodeURIComponent(String((o && o.sig) || '')) + comoE()))
// PASSAR O CLIENTE PRA ESTE NUMERO ("uma opcao bem discreta (...) com aviso de que o lead ja chamou no
// outro numero"). O aviso e da tela; aqui so grava. O servidor confere de quem e o numero.
ipcMain.handle('swp:cob-numero', async (_e, { phone, nk }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const f = String(phone || '').replace(/\D/g, ''), n = numKey(nk)
  if (f.length < 10 || n.length < 10) return { ok: false, erro: 'Telefone inválido.' }
  try {
    const r = await fetch(baseCob() + '/api/swweb/cobranca/numero', {
      method: 'POST', headers: { ...authCrm(), 'content-type': 'application/json' },
      body: JSON.stringify({ phone: f, nk: n }), signal: AbortSignal.timeout(20000),
    })
    ajustaRelogio(r)
    let d = {}
    try { d = await r.json() } catch (_) { d = {} }
    if (!r.ok || !d.ok) return { ok: false, erro: (d && d.error) || respostaRuim(r) }
    anota('[cobranca] cliente ...' + f.slice(-4) + ' passou pro numero ...' + n.slice(-4))
    return { ok: true, n8: String(d.n8 || n.slice(-8)) }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
})
// ABRIR A CONVERSA DE UM CLIENTE DA LISTA, no numero dele. Numero fechado: a casca abre ele (o mesmo que
// clicar nele na lista da esquerda) e a conversa vem sozinha quando ficar pronto (crmPendente).
ipcMain.handle('swp:cob-abre', async (_e, { fone, nk }) => {
  const r = await cobConversa(fone, nk)
  if (r && r.ok && r.fechado && r.numero) avisaCasca('sw:abre-numero', { numero: r.numero })
  return r
})

// O LEMBRETE DO RETORNO: a agenda avisa na hora marcada, mesmo com o quadro fechado ou o app atras de
// outra janela. Clicar no aviso traz o app e abre a ficha daquele pedido.
let NotificacaoCob = null
ipcMain.handle('sw:cob-lembrete', (_e, { id, nome, quando }) => {
  try {
    if (!NotificacaoCob) NotificacaoCob = require('electron').Notification
    if (!NotificacaoCob || !NotificacaoCob.isSupported()) return { ok: false }
    const n = new NotificacaoCob({ title: 'Hora de cobrar: ' + String(nome || 'cliente').slice(0, 60), body: 'Retorno marcado ' + String(quando || '').slice(0, 40) + '. Clique pra abrir o pedido.', silent: false })
    n.on('click', () => {
      try { if (janela) { if (janela.isMinimized()) janela.restore(); janela.show(); janela.focus() } } catch (_) { /* ok */ }
      avisaCasca('sw:cob-abrir', { id: String(id || '') })
    })
    n.show()
    return { ok: true }
  } catch (_) { return { ok: false } }
})

// SINAL DE VIDA DOS NUMEROS ABERTOS.
//
// A roleta so manda lead pra numero que ela considera vivo, e a linha expira em 3 minutos. Sem
// isto, numero que sai do Datacrazy e passa a viver aqui some da roleta e para de receber lead em
// silencio - o pior desfecho possivel numa migracao. Manda a cada 60 segundos, e so marca vivo
// quando o motor do WhatsApp esta de pe naquela sessao.
async function bateSinal() {
  if (!config.token || !abertos.size) return
  const url = String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/heartbeat'
  // EM PARALELO, E COM PRAZO. Era um laco sequencial sem prazo nenhum: bastava UM numero com a
  // conexao pendurada pra que os outros cinco nunca batessem sinal, e em tres minutos eles saiam
  // da roleta em silencio.
  await Promise.allSettled([...abertos.values()].map((s) => sinalDeUm(s, url)))
}

async function sinalDeUm(s, url) {
  if (!s.view || s.view.webContents.isDestroyed()) return
  let e = null
  try { e = await s.view.webContents.executeJavaScript('window.__swEstado ? window.__swEstado() : null') } catch (_) { e = null }
  // SO BATE SINAL COM APARELHO PAREADO DE VERDADE.
  //
  // Duas guardas, e as duas sao necessarias. Sem `e.eu` nao existe numero pra reportar: o antigo
  // plano B de usar o numero do SLOT carimbava a linha com um numero que ninguem conectou, e a
  // sessao na tela do QR entrava na roleta. E sem `autenticado` o sinal diria "vivo" so porque a
  // biblioteca carregou - medido: na tela do QR, motor e envia ja sao true.
  //
  // Nao bater sinal tambem e importante: a linha de sc_heartbeat tem o numero como chave e e
  // COMPARTILHADA com o heartbeat do Sale Chat. Mandar "nao vivo" daqui tiraria da roleta um
  // numero que esta pareado la.
  // SEM MOTOR, O NUMERO SOME DA ROLETA EM SILENCIO. Isso nao pode passar calado: `autenticado`
  // depende do WA-JS, entao motor que nao carregou faz um numero PAREADO parar de bater sinal.
  // Falhar fechado continua certo (lead pago indo pra ninguem e pior), mas tem que aparecer.
  if (e && !e.motor) {
    if (!s.avisouMotor) {
      s.avisouMotor = true
      console.error('[sinal] ' + s.nk + ' sem o motor do WhatsApp: nao bate sinal e sai da roleta em 3 min')
      avisaCasca('sw:semMotor', { nk: s.nk })
    }
  } else if (s.avisouMotor && e && e.motor) {
    s.avisouMotor = false
    avisaCasca('sw:semMotor', { nk: s.nk, ok: true })
  }
  // O ESTADO DA CONEXAO, reportado SEMPRE, inclusive o ruim. Vai num canal proprio, separado do
  // sinal que alimenta a roleta: misturar os dois poria numero caido de volta na distribuicao, que
  // e o oposto do que isto serve.
  try { await reportaConexao(s, e) } catch (_) { /* nunca atrapalha o sinal */ }
  // AS NAO LIDAS deste numero, pra lista do app mostrar do lado dele (o agente conta na varredura).
  if (e && typeof e.naoLidas === 'number') s.naoLidas = e.naoLidas
  if (!e || !e.eu || !e.autenticado) return
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
      // `auth` e campo NOVO de proposito: o worker exige ele e trata ausencia como "nao vivo".
      // Assim, uma copia velha do app instalada por ai nao consegue mais marcar numero como vivo.
      body: JSON.stringify({ numero: e.eu, auth: true, motor: !!e.motor, saude: saudeDaCaptura() }),
      signal: AbortSignal.timeout(15000),
    })
    ajustaRelogio(r)
  } catch (_) { /* sem rede o sinal expira sozinho, que e o certo */ }
}
// REPORTA O ESTADO DA CONEXAO quando ele MUDA, nunca a cada minuto: o servidor so precisa saber
// das viradas, e mandar o mesmo estado 1.440 vezes por dia seria ruido caro.
//
// `espontaneo` e o campo que vale: TRUE quer dizer "a janela estava aberta e o WhatsApp caiu
// sozinho", que e o unico caso que merece alarme. Fechar o numero ou sair do app marca
// `fechouNaMao` e o estado ruim que vier depois chega com `espontaneo: false`.
async function reportaConexao(s, e) {
  if (!config.token || !s || !s.nk) return
  const c = (e && e.conn) || null
  const st = String((c && c.st) || (e ? 'naosei' : 'naosei'))
  if (st === s.connUltimo) return          // nada mudou
  const antes = s.connUltimo || ''
  s.connUltimo = st
  if (st === 'pronto') s.jaPronto = true   // ja ficou de pe nesta abertura (ver despedida)
  if (st === 'pronto') s.prontoEm = Date.now()   // desde quando (as mensagens automaticas esperam 2 min, ver AUTO_PRONTO_MS)
  if (st === 'pronto') crmAbrePendente(s)  // o card do CRM pediu esta conversa antes do numero abrir
  notaPareamento(s, st)                    // QR lido no meio do expediente tambem conta (ver PAREAMENTO_MIN_MS)
  const ruim = (st === 'caiu' || st === 'bloqueado' || st === 'conflito' || st === 'proxy')
  const espontaneo = ruim && !foiAcaoDeGente(s.nk)
  // O LOG LOCAL GUARDA O CRU, sempre. E dele que vai sair a resposta de qual sinal um ban de
  // verdade dispara: hoje ninguem sabe, e e melhor ter o registro do primeiro caso real do que
  // uma regra inventada agora.
  anota('[conn] ' + s.nk + ' ' + antes + ' -> ' + st
    + ' modo=' + String((c && c.modo) || '') + ' info=' + String((c && c.info) || '')
    + ' queda=' + JSON.stringify((c && c.queda) || null) + ' espontaneo=' + (espontaneo ? 1 : 0))
  avisaCasca('sw:conexao', { nk: s.nk, st, espontaneo })
  // PAREOU NESTA ABERTURA: avisa uma vez (ver livrePareado). O servidor tambem ve a virada qr -> pronto,
  // mas o QR lido entre duas batidas so chega la como "sincronizando" -> "pronto".
  const pareou = st === 'pronto' && !!s.pareouEm && s.pareouAvisado !== s.pareouEm
  if (pareou) s.pareouAvisado = s.pareouEm
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/conexao', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
      // O NUMERO VAI PELO SLOT (`nk`), nunca pelo que o agente diz: depois do logout o
      // `numeroDoAparelho()` volta VAZIO, e usar ele como identidade foi um furo ja consertado.
      body: JSON.stringify({
        nk: s.nk, st, espontaneo, pareou,
        modo: String((c && c.modo) || ''), info: String((c && c.info) || ''),
        queda: (c && c.queda) || null,
      }),
      signal: AbortSignal.timeout(15000),
    })
    // So o "pronto" traz a espera; os outros estados voltam sem ela e nao podem apagar a que ja veio.
    if (st === 'pronto' && r.ok) {
      const d = await r.json().catch(() => null)
      if (d && d.ok) guardaLivre(s.nk, d.livre, d.espera)
    }
  } catch (_) { /* sem rede: a proxima virada reporta */ }
}

setInterval(bateSinal, 60000)

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 7) Conversa com a dash

// VER COMO UM DOS VENDEDORES (16/10/2026, pedido do Bruno: "quero ver como seria a visualizacao
// dele, pra acompanhar o dia a dia e ver se ele esta convertendo certinho").
//
// Isto NAO e simulacao do lado do app. Quem responde como a pessoa e a dash: qualquer GET com
// `?como=<id>` vindo de diretor volta com as MESMAS colunas que o login dela traria, inclusive as
// que mudam o recorte. E a mesma peca que ja faz o "ver como" da dash inteira desde 15/09, e ela
// so ESTREITA: o alvo nunca e diretor, entao nao da pra ver mais do que se ve.
//
// So vale pra LEITURA, de proposito. Ligar ou desligar um numero enquanto esta no preview continua
// acontecendo como VOCE, nao como ele - gravacao com a cara de outra pessoa seria registro falso.
let comoId = ''
let donosConhecidos = []   // [{ id, nome }] dos donos vistos na ultima leitura REAL
const comoNaUrl = () => (comoId ? '?como=' + encodeURIComponent(comoId) : '')

ipcMain.handle('sw:como', async (_e, { id }) => {
  comoId = String(id || '')
  const r = await buscaNumeros()
  return { ok: true, como: comoId, numeros: (r && r.numeros) || [] }
})

// AS FOTOS DE QUEM ATENDE (23/10/2026, pedido do Bruno: "a fotinha deles, redondinha, do lado do
// nome"). Elas moram na dash; a barra e uma pagina local com CSP que so aceita imagem `data:`, e
// assim deve continuar. Entao o main baixa cada foto UMA vez, reduz pra 64 px e entrega pronta - a
// original chega a 190 KB, e a barra pede o estado varias vezes por minuto. Nao vai pro disco: e
// refeito a cada abertura. Foto que falhou tenta de novo na proxima leitura da lista.
const fotosCache = new Map()   // endereco -> data:image/png 64 px
const fotosBuscando = new Set()
async function trazFotos(urls) {
  let novas = 0
  for (const u of [...new Set((urls || []).filter(Boolean).map(String))]) {
    if (fotosCache.has(u) || fotosBuscando.has(u) || !/^https:\/\//i.test(u)) continue
    fotosBuscando.add(u)
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(15000) })
      if (!r.ok) continue
      const img = nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer()))
      if (img.isEmpty()) continue
      const t = img.getSize()
      fotosCache.set(u, (t.width >= t.height ? img.resize({ height: 64, quality: 'good' }) : img.resize({ width: 64, quality: 'good' })).toDataURL())
      novas += 1
    } catch (_) { /* tenta de novo na proxima leitura */ } finally { fotosBuscando.delete(u) }
  }
  return novas
}

async function buscaNumeros() {
  if (!config.token) return { ok: false, erro: 'Falta entrar com o token da dash.' }
  const url = String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/numeros' + comoNaUrl()
  try {
    // COM A MAQUINA NO CABECALHO (19/10/2026): sem ele o servidor nao tem como dizer que o aluguel e
    // DESTA maquina, e o `uso.meu` vinha sempre falso.
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + config.token, 'x-sw-maquina': maquinaId() }, signal: AbortSignal.timeout(20000) })
    ajustaRelogio(r)
    if (!r.ok) return { ok: false, erro: 'A dash respondeu ' + r.status }
    const d = await r.json()
    const lista = Array.isArray(d && d.numeros) ? d.numeros : []
    config.numeros = lista
    config.direcao = !!(d && d.direcao)
    // QUEM ENTROU E DA DIRECAO? So a leitura REAL diz (no "ver como" a resposta e a da pessoa vista).
    // Mudou (entrou a direcao, ou saiu): o painel sem numero aparece ou some.
    if (!comoId && direcaoReal !== !!(d && d.direcao)) {
      direcaoReal = !!(d && d.direcao)
      setImmediate(() => { try { reposiciona() } catch (_) { /* a janela pode nem existir ainda */ } })
    }
    // O MODO SAI DO CARGO (31/10/2026). Mudou (entrou o cobrador, ou a direcao entrou/saiu do preview
    // de um): o roteiro do painel e outro, entao ele e relido na hora e as duas telas sao avisadas.
    const cargoAntes = cargoAtual
    cargoAtual = String((d && d.cargo) || '').toLowerCase()
    if (!comoId) cobradoresConhecidos = (Array.isArray(d && d.cobradores) ? d.cobradores : []).filter((c) => c && c.id).map((c) => ({ id: String(c.id), nome: String(c.nome || c.id) }))
    if (cargoAtual !== cargoAntes) {
      anota('[modo] ' + (cargoAntes || '-') + ' -> ' + (cargoAtual || '-') + (modoCobranca() ? ' (cobranca)' : ''))
      roteiro = null; roteiroEm = 0
      pegaRoteiro(true).then(() => avisaPainel('swp:modo', { cobranca: modoCobranca() })).catch(() => {})
      avisaCasca('sw:modo', { cobranca: modoCobranca() })
    }
    // A EQUIPE E AS FOTOS (ver trazFotos). As fotos descem em segundo plano: a lista nao espera.
    config.equipe = Array.isArray(d && d.equipe) ? d.equipe : []
    trazFotos([...lista.map((n) => n && n.foto), ...config.equipe.map((e) => e && e.foto)])
      .then((novas) => { if (novas) avisaCasca('sw:fotos', {}) }).catch(() => {})
    // A PASSADA QUE SOBE AS SESSOES ANTIGAS sai depois da lista chegar (ela precisa do campo `nuvem`
    // de cada numero), no maximo de meia em meia hora.
    if (!comoId && Date.now() - ultimaPassada > 30 * 60000) {
      ultimaPassada = Date.now()
      setTimeout(() => { sobeAsAntigas().catch((e) => anota('[nuvem] passada estourou: ' + ((e && e.stack) || e))) }, 15000)
    }
    // OS NUMEROS DO VENDEDOR, uma vez por execucao (ver abreOsMeusAoIniciar).
    if (!abriuAoIniciar && !comoId && !config.direcao) {
      setTimeout(() => { abreOsMeusAoIniciar().catch((e) => anota('[inicio] estourou: ' + ((e && e.stack) || e))) }, 3000)
    }
    // APROVEITA A VOLTA PRA BUSCAR O ROTEIRO TAMBEM (16/10/2026, pergunta do Bruno: "quando eu mexo
    // no Sale Chat, queria que atualizasse aqui").
    //
    // Esta leitura acontece a cada 20s e ao a janela ganhar foco, que e exatamente o momento em que
    // ele volta da dash depois de mexer no roteiro. Sem isso o painel so pegava a mudanca quando o
    // cache de 10 minutos vencesse, e "mexi la e nao mudou aqui" parece quebrado mesmo nao estando.
    // Dois minutos de folga pra o alt-tab repetido nao virar leitura em rajada.
    if (Date.now() - roteiroEm > 120000) pegaRoteiro(true).catch(() => {})
    // A LISTA DE QUEM DA PRA VER so e remontada fora do preview. Dentro dele a resposta traz so os
    // numeros de uma pessoa, e guardar isso apagaria as outras opcoes do seletor.
    if (!comoId) {
      const vistos = new Map()
      for (const n of lista) if (n && n.at && n.dono) vistos.set(String(n.at), String(n.dono))
      donosConhecidos = [...vistos].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
    }
    // NUMEROS ABERTOS AO MESMO TEMPO VEM DA DIRECAO (31/10/2026). Era so do disco desta maquina: o
    // Bruno pos 8 no PC dele e os vendedores seguiram no padrao 6, cada um no seu. Agora o servidor
    // manda o da operacao e ele vence o do disco; sem valor la (nunca gravado), fica o daqui.
    // Abaixou com mais numeros abertos que o novo teto: a hibernacao fecha os mais parados, nunca o
    // que esta na tela nem o que esta disparando funil (ver candidatosHibernacao).
    if (d && d.config) {
      const op = Math.floor(Number(d.config.maxAbertos) || 0)
      if (op >= 1 && op <= 20 && op !== (Number(config.maxAbertos) || 0)) {
        anota('[memoria] teto da operacao: ' + (Number(config.maxAbertos) || 6) + ' -> ' + op + ' numeros abertos')
        config.maxAbertos = op
        setTimeout(() => { try { hibernaSePrecisar() } catch (_) { /* a proxima abertura confere */ } }, 0)
      }
    }
    gravarConfig()
    return { ok: true, numeros: lista }
  } catch (e) {
    return { ok: false, erro: 'Nao deu pra falar com a dash: ' + (e && e.message) }
  }
}

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 8) IPC

ipcMain.handle('sw:estado', () => ({
  temToken: !!config.token,
  nome: config.nome || '',
  apiBase: config.apiBase,
  // A casca ainda recebe os dois, SEMPRE TRUE, porque ela desenha a linha "Proxy obrigatória, e
  // do Brasil / sempre" nos Ajustes. Vem da constante, nao do disco: o que ela mostra e a regra.
  travaProxy: TRAVA_PROXY,
  exigirBrasil: EXIGE_BRASIL,
  numeros: config.numeros,
  equipe: config.equipe || [],
  fotos: Object.fromEntries(fotosCache),
  // onde a casca desenha o CRM (o mesmo que o aviso sw:area manda quando muda) e o que a colheita conferiu
  crm: (() => { const a = areaConteudo(null, true); return { x: a.x, width: a.width, faixa: ALTURA_FAIXA_CRM, aberto: crmAberto, solto: painelLigado && painelSemNumero() } })(),
  marcacao: estadoMarcacao(),
  // SO O ENDERECO, NUNCA A CREDENCIAL. `config.proxies` guarda usuario e senha decifrados (o
  // lerConfig abre o DPAPI), e a casca so usa host, porta e "tem proxy?" - conferido: app.js le
  // px.host, px.porta e a existencia, mais nada. Mandar a senha inteira pra um renderer era
  // credencial viajando a troco de nada, e vira risco de verdade no dia em que a casca for servida
  // do servidor.
  proxies: Object.fromEntries(Object.entries(config.proxies || {}).map(([k, p]) => [k, {
    host: (p && p.host) || '', porta: Number(p && p.porta) || 0, temSenha: !!(p && (p.usuario || p.senha)),
  }])),
  maxAbertos: Number(config.maxAbertos) || 6,
  direcao: !!config.direcao,
  direcaoReal: direcaoReal,
  // Em preview, `direcao` ja vem false do servidor (ele responde como a pessoa), entao a tela
  // esconde proxy e trava sozinha. `comoId` existe so pra marcar a tela: preview sem aviso e o
  // jeito mais rapido de alguem achar que perdeu permissao.
  como: comoId,
  // De quem da pra ver a tela. Sai dos donos dos numeros que a dash mandou na ULTIMA leitura REAL
  // (sem preview), senao entrar no preview de um vendedor apagaria a lista de escolha.
  vendedores: donosConhecidos,
  // O MODO COBRANCA (31/10/2026): o cargo de quem esta no app (ou de quem a direcao esta vendo), e os
  // cobradores que a direcao pode "ver como" mesmo sem numero nenhum no nome deles.
  cargo: cargoAtual,
  cobranca: modoCobranca(),
  cobradores: cobradoresConhecidos,
  painelLigado: painelLigado,
  barraEncolhida: !!config.barraEncolhida,
  abertos: [...abertos.keys()],
  // QUAIS ESTAO EM JANELA PROPRIA. A barra precisa disto pra dizer "está na outra janela" em vez de
  // tentar trazer a view de volta: trazer arrancaria ela de la e a outra janela ficaria em branco.
  destacados: [...destacados.keys()],
  // O que a nuvem esta fazendo com cada numero AGORA (enviando, baixando, salvo, erro). O que ja esta
  // salvo de antes vem do servidor, no campo `nuvem` de cada numero.
  nuvem: Object.fromEntries(nuvemEstado),
  // Conversas com mensagem nao lida em cada numero ABERTO (o agente conta, o sinal de minuto traz).
  naoLidas: Object.fromEntries([...abertos.values()].map((x) => [x.nk, Number(x.naoLidas) || 0])),
  versao: app.getVersion(),
  // O que esta publicado agora. Vazio = ainda nao perguntei, ou a dash nao respondeu.
  versaoPublicada,
  // So quando a atualizacao sozinha NAO da conta (Mac, falha, feed atrasado). Ver precisaBaixarNaMao.
  precisaBaixar: precisaBaixarNaMao(),
  // O que a sozinha esta fazendo (baixando, pronta). A casca desenha isso antes do baixar na mao.
  atualizacao,
  urlInstalador,
  agenteDeOnde,
  chromium: process.versions.chrome,
}))

// ENTRAR COM USUARIO E SENHA, nao com token (16/10/2026, pedido do Bruno: "eu vou passar isso pros
// meus vendedores, eles sao bem leigos, como e que eles vao entender o que e token da dash e
// endereco da API"). O app troca login e senha por token no MESMO /auth/login da dash, e guarda o
// token aqui dentro. O endereco da API saiu da tela: e sempre o nosso worker.
ipcMain.handle('sw:entrar', async (_e, { login, senha }) => {
  const usuario = String(login || '').trim()
  if (!usuario || !senha) return { ok: false, erro: 'Preencha usuário e senha.' }
  const url = String(config.apiBase).replace(/\/+$/, '') + '/auth/login'
  let d = null
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: usuario, password: String(senha) }),
    })
    d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || (r.status === 401 ? 'Usuário ou senha errados.' : 'A dash respondeu ' + r.status) }
  } catch (e) {
    return { ok: false, erro: 'Não deu pra falar com a dash. Confira a internet.' }
  }
  const tk = d && (d.token || (d.user && d.user.token))
  if (!tk) return { ok: false, erro: 'A dash não devolveu o acesso. Avise a direção.' }
  config.token = String(tk)
  config.nome = (d.user && (d.user.name || d.user.login)) || usuario
  avisouFechando = null   // login novo: o proximo fechamento avisa de novo (ver avisaFechando)
  gravarConfig()
  return buscaNumeros()
})

ipcMain.handle('sw:sair', async () => {
  // SAIR DA CONTA E FECHAR O APP PRA ESTA REGRA (31/10/2026, ver avisaFechando): os interruptores
  // da pessoa desligam. Antes de fechar os numeros e de apagar o token, que o aviso precisa.
  const aviso = avisaFechando('saiu da conta')
  // FECHA OS NUMEROS ANTES DE APAGAR O TOKEN. O `fechaNumero` solta o aluguel de uso no servidor, e
  // isso so funciona com o token ainda valido: invertendo a ordem, o numero ficaria carimbado como
  // "em uso por voce" pra equipe inteira ate o aluguel vencer sozinho, e ninguem conseguiria abrir.
  for (const nk of [...abertos.keys()]) {
    try { fechaNumero(nk) } catch (_) { /* um que falhe nao pode impedir os outros */ }
  }
  // E ESPERA A NUVEM: o envio da sessao e o soltar do aluguel precisam do token que vai sumir abaixo.
  // Cinco minutos pelo mesmo motivo do saiGuardando (pareamento novo espera 3 antes de subir).
  await Promise.race([Promise.allSettled([...despedidas.values(), aviso]), espera(300000)])
  config.token = ''
  config.nome = ''
  cargoAtual = ''
  cobradoresConhecidos = []
  direcaoReal = false
  painelSolto = false
  gravarConfig()
  return { ok: true }
})
ipcMain.handle('sw:numeros', () => buscaNumeros())
// O IPC NAO PODE REJEITAR (18/10/2026). Do outro lado, `abrirDeVerdade` faz carregando.add(nk)
// antes do await e carregando.delete(nk) DEPOIS dele: promessa rejeitada pula o delete e o numero
// fica preso em `carregando` ate o vendedor fechar o app - e `abrir()` comeca com
// `if (carregando.has(nk)) return`, entao o botao para de responder e nada na tela explica.
ipcMain.handle('sw:abrir', async (_e, { numero }) => {
  defineCrm(false)   // clicou num numero da lista: quer o WhatsApp, nao o quadro
  try { return await abreNumero(numero) } catch (e) {
    anota('sw:abrir estourou: ' + ((e && e.stack) || e))
    return { ok: false, erro: 'Não consegui abrir este número agora. Tente de novo.' }
  }
})
ipcMain.handle('sw:mostrar', (_e, { nk }) => { defineCrm(false); mostra(nk); return { ok: true } })

// O TELEFONE NO TITULO DA JANELA. Gemeo do `bonito` do app.js, escrito aqui porque o processo
// principal nao compartilha codigo com a pagina - e porque usar o nome de la daria ReferenceError,
// que `node --check` nao pega e so aparece quando alguem clica no botao.
function telefoneBonito(n) {
  const d = String(n || '').replace(/\D/g, '').replace(/^55/, '')
  if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7)
  if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6)
  return String(n || '')
}

// ─── DESTACAR: o numero sai pra uma janela propria ───────────────────────────────────────────
//
// A MESMA view muda de mae. Medido pelo levantamento antes de escrever isto: mudar uma
// WebContentsView de BaseWindow mantem o mesmo processo de renderizacao, o mesmo documento, o
// setInterval sem pular e a conexao sem furo - uma navegacao e uma carga do inicio ao fim. Ou seja
// o WhatsApp NAO recarrega e o funil que estiver no meio de um disparo nao sente nada.
function destaca(nk) {
  const s = abertos.get(nk)
  if (!s || s.view.webContents.isDestroyed()) return { ok: false, erro: 'esse número não está aberto' }
  const ja = destacados.get(nk)
  if (ja) {
    // IDEMPOTENTE: destacar duas vezes so traz a janela pra frente. Criar uma segunda view na mesma
    // particao seria conflito de sessao no WhatsApp Web.
    if (ja.win && !ja.win.isDestroyed()) { ja.win.show(); ja.win.focus() }
    return { ok: true, ja: true }
  }

  const num = (config.numeros || []).find((x) => x && numKey(x.numero) === nk) || {}
  const b = janela && !janela.isDestroyed() ? janela.getContentBounds() : { width: 1200, height: 860 }
  const win = new BaseWindow({
    width: Math.max(912, Math.min(1280, b.width - 120)),
    height: Math.max(600, b.height - 40),
    // O PISO E OUTRO AQUI. O 1180 da principal e barra + WhatsApp + painel; sem barra, o piso e o
    // painel (316) mais o que o WhatsApp precisa pra nao cortar a tela de entrar da Meta (596).
    minWidth: 912,
    minHeight: 600,
    backgroundColor: '#0b0e14',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    title: 'SellWave Web · ' + (num.numero ? telefoneBonito(num.numero) : nk),
    // SEM `parent`: no Windows, janela filha fica SEMPRE na frente da mae e minimiza junto. Isso
    // mataria o pedido, que e poder deixar um WhatsApp em cada monitor.
  })

  const d = { nk, win, painel: null }
  destacados.set(nk, d)

  // A VIEW MUDA DE MAE. Tirar da antiga antes de por na nova, e mandar aparecer DE PROPOSITO: a
  // visibilidade cola na view, e ela estaria escondida se o vendedor tivesse trocado de numero.
  try { janela.contentView.removeChildView(s.view) } catch (_) { /* ja pode ter saido */ }
  win.contentView.addChildView(s.view)
  s.view.setVisible(true)
  s.ultimoUso = Date.now()
  if (ativoAgora === nk) ativoAgora = ''

  // O PAINEL DELA, na MESMA particao do outro: e o que faz o `swmedia`, os favoritos e o roteiro
  // funcionarem sem nenhum caminho novo.
  d.painel = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-painel.js'),
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true,
      partition: 'persist:sw-painel',
    },
  })
  travaZoom(d.painel.webContents)
  win.contentView.addChildView(d.painel)
  d.painel.webContents.loadFile(path.join(__dirname, 'ui', 'painel.html'))

  win.on('resize', () => reposiciona(d))
  // NA VOLTA DA JANELA, REDESENHA NA HORA (ver acordaJanela).
  for (const ev of ['restore', 'show', 'maximize', 'unmaximize']) win.on(ev, () => acordaJanela(d))
  // FECHAR A JANELA DEVOLVE O NUMERO, NAO O MATA. No `close` os filhos ainda estao vivos e
  // alcancaveis; depois disso nao estariam.
  win.on('close', () => devolve(nk))
  reposiciona(d)
  win.show()
  avisaCasca('sw:destacado', { nk })
  return { ok: true }
}

// DEVOLVE O NUMERO PRA JANELA PRINCIPAL. Chamado ao fechar a janela destacada e tambem quando o
// numero e fechado de vez.
function devolve(nk) {
  const d = destacados.get(nk)
  if (!d) return { ok: true }
  destacados.delete(nk)
  const s = abertos.get(nk)
  if (s && !s.view.webContents.isDestroyed()) {
    try { d.win.contentView.removeChildView(s.view) } catch (_) { /* a janela pode estar indo embora */ }
    if (janela && !janela.isDestroyed()) {
      janela.contentView.addChildView(s.view)
      // ESCONDIDA DE PROPOSITO: a visibilidade cola na view, e ela voltaria aparecendo POR CIMA do
      // numero que estiver na principal. Quem decide o que aparece la e o `mostra`.
      s.view.setVisible(false)
      s.view.setBounds(areaConteudo())
    }
  }
  try { if (d.painel && !d.painel.webContents.isDestroyed()) d.painel.webContents.close() } catch (_) { /* ok */ }
  d.painel = null
  avisaCasca('sw:devolvido', { nk })
  reposicionaPrincipal()
  return { ok: true }
}

ipcMain.handle('sw:destacar', (_e, { numero, nk }) => destaca(String(nk || numKey(numero || ''))))
ipcMain.handle('sw:devolver', (_e, { nk }) => {
  const d = destacados.get(String(nk || ''))
  if (d && d.win && !d.win.isDestroyed()) { d.win.close(); return { ok: true } }   // o close chama devolve
  return devolve(String(nk || ''))
})
// `painel: true` = a tela que a casca vai desenhar convive com o painel (ver painelSolto, la em cima).
ipcMain.handle('sw:esconder', (_e, o) => { painelSolto = !!(o && o.painel); escondeTodos(); return { ok: true } })
// O MODAL FECHOU: o painel pode voltar. Nao mexe em view nenhuma (o `sw:mostrar` cuida do numero).
ipcMain.handle('sw:solta-painel', () => { painelSolto = true; reposiciona(); return { ok: true } })
// QUEM FECHOU: A PESSOA OU O WHATSAPP? (18/10/2026, a distincao e do Bruno)
//
// "quando voce detectar que alguem fechou o WhatsApp ou clicou em fechar na janela, voce sabe que
// ele nao foi banido. Agora, se (...) a janela esta toda aberta, tudo funcionando, e do nada o
// WhatsApp caiu, nao foi nenhuma acao que o vendedor tomou."
//
// Ele esta certo, e o APP e o unico que sabe separar os dois: ele e quem fecha a janela. O servidor
// so ve o sinal parar de chegar, e silencio nao distingue nada. Este conjunto guarda os numeros
// que foram fechados POR ACAO DE GENTE nos ultimos minutos, pra o estado ruim que aparecer logo
// depois nao virar alarme de queda.
const fechouNaMao = new Map()   // nk -> quando (ms)
const FECHOU_VALE = 120000      // 2 min: tempo de sobra pra view morrer e o ultimo sinal passar
function marcaFechouNaMao(nk) { if (nk) fechouNaMao.set(String(nk), Date.now()) }
function foiAcaoDeGente(nk) {
  const t = fechouNaMao.get(String(nk))
  return !!t && (Date.now() - t) < FECHOU_VALE
}

ipcMain.handle('sw:fechar', (_e, { nk }) => { marcaFechouNaMao(nk); fechaNumero(nk); return { ok: true } })

// O APP NAO CADASTRA PROXY (16/10/2026, revisao adversarial).
//
// Antes o vendedor podia abrir o numero com o proxy da direcao, passar no preflight, e DEPOIS
// trocar por um proxy dele (ou pelo IP da casa dele) com o botao direito: a trava era contornada
// pelo proprio lado que ela deveria conter. Quem cadastra e a direcao, em Ferramentas > SellWave
// Web, e o app so LE.
// CADASTRAR PROXY PELO PROPRIO APP, e so a direcao.
//
// Isto esteve de fora por um tempo e foi erro meu. A revisao de 16/10 tirou o cadastro do app com
// um motivo certo - o VENDEDOR nao pode trocar o proxy pelo dele e furar a trava - mas eu apaguei
// a tela pra todo mundo, inclusive pra quem cadastra. Resultado medido no mesmo dia: o Bruno ficou
// preso na tela "Nao abriu / cadastre na dash" sem conseguir cadastrar nada, porque e no app que
// ele esta quando descobre que falta proxy.
//
// Quem segura o vendedor NAO e esconder o formulario, e o servidor: o POST /api/swweb/proxy recusa
// com 403 quem nao manda na operacao, e recusa chip de outro mundo. A tela aqui so mostra o que o
// servidor ja deixaria fazer.
ipcMain.handle('sw:proxy-salvar', async (_e, { nk, host, porta, usuario, senha }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const chave = numKey(nk)
  if (!chave) return { ok: false, erro: 'Número inválido.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
      body: JSON.stringify({ nk: chave, host: String(host || ''), porta: Number(porta) || 0, usuario: String(usuario || ''), senha: String(senha || '') }),
      signal: AbortSignal.timeout(20000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok) {
      return { ok: false, erro: (d && (d.error || d.erro)) || (r.status === 403 ? 'Só a direção cadastra proxy.' : 'A dash respondeu ' + r.status) }
    }
    // Busca de volta pra copia local ficar igual ao servidor na hora, sem esperar o proximo ciclo.
    await puxaProxyDaDash(chave)
    return { ok: true, apagou: !String(host || '').trim() }
  } catch (_) {
    return { ok: false, erro: 'Não deu pra falar com a dash.' }
  }
})

// CONTA PRO SERVIDOR COMO FOI A LIGACAO PELA PROXY (10/12/2026). Vira uma linha SWWEB_LIG no registro
// do worker: e por ela que se sabe, sem pedir print, se o audio montou na maquina de cada um. Nao segura
// nada: falhou o envio, so perde a linha.
function contaLigacao(nk, dados) {
  if (!config.token || !nk) return
  fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/ligacao', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token, 'x-sw-maquina': maquinaId() },
    body: JSON.stringify({ nk: String(nk), ...dados }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => { /* so registro */ })
}
// Le o registro [sw-lig] da pagina (ver codigoDaPagina) e manda TRES coisas por conexao: quando montou
// (com o IP que o outro lado enxerga e o tempo de ida e volta), quando falhou, e o total no fim.
// Cada RTCPeerConnection do WhatsApp e uma ligacao (pc1, pc2...).
function resumoDaLigacao(nk) {
  const pcs = new Map()
  const de = (id) => { if (!pcs.has(id)) pcs.set(id, { ini: Date.now(), ok: false, contou: false, ip: '', rtt: null, ent: 0, sai: 0 }); return pcs.get(id) }
  return (t) => {
    // a pagina recarregou: a contagem pc1, pc2... recomeca la dentro
    if (t.startsWith('pronto:')) { pcs.clear(); return }
    let m = /^(pc\d+) audio entrou (\d+) saiu (\d+)(?: par \S+ (\S+) -> \S+ rtt ([\d.]+))?/.exec(t)
    if (m) {
      const p = de(m[1]); p.ent = Number(m[2]); p.sai = Number(m[3]); if (m[4]) p.ip = m[4]; if (m[5]) p.rtt = Number(m[5])
      if (p.ok && !p.contou) { p.contou = true; contaLigacao(nk, { ev: 'montou', ip: p.ip, rtt: p.rtt, ent: p.ent, sai: p.sai }) }
      return
    }
    m = /^(pc\d+) conexao (\w+)/.exec(t)
    if (m) {
      const p = de(m[1]), st = m[2]
      if (st === 'connected') p.ok = true
      else if (st === 'failed' && !p.ok) contaLigacao(nk, { ev: 'falhou', seg: (Date.now() - p.ini) / 1000 })
      else if ((st === 'closed' || st === 'failed') && p.ok && !p.fim) { p.fim = true; contaLigacao(nk, { ev: 'fim', ip: p.ip, rtt: p.rtt, ent: p.ent, sai: p.sai, seg: (Date.now() - p.ini) / 1000 }) }
      return
    }
    m = /^(pc\d+) erro de candidato (\S+) (.*)/.exec(t)
    if (m) { const p = de(m[1]); if (!p.errou) { p.errou = true; contaLigacao(nk, { ev: 'erro_ice', erro: m[2] + ' ' + m[3] }) } }
  }
}

// CONTA PRA DASH POR ONDE A PROXY SAIU (17/10/2026, banco de proxies).
//
// QUEM MEDE E QUEM USA, e por isso o deposito nasce aqui: o worker roda na borda da Cloudflare e
// sairia pela rede DELA, nao pela do vendedor - testar de la nao diria nada sobre a proxy deste PC.
// O app ja faz esse teste de verdade (testaSaida) toda vez que abre um numero e toda vez que o
// Bruno aperta Testar; isto so manda o resultado.
//
// POR QUE IMPORTA: sem deposito, a proxy fica pra sempre como "nunca testada" na tela do banco - e
// "nunca testada" numa lista onde o resto esta verde e exatamente a linha que o olho pula. A proxy
// recem cadastrada e a mais provavel de estar errada, e e a que mais precisa aparecer.
//
// NAO SEGURA NADA e nao avisa erro: e informacao de tela. Falhou, a proxima abertura tenta.
async function contaPais(nk, pais) {
  if (!config.token || !nk) return
  try {
    await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/proxy-visto', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
      body: JSON.stringify({ nk: String(nk), pais: String(pais || '') }),
      signal: AbortSignal.timeout(10000),
    })
  } catch (_) { /* informacao de tela: a proxima abertura conta de novo */ }
}

ipcMain.handle('sw:proxy-testar', async (_e, { nk }) => {
  const busca = await puxaProxyDaDash(nk)
  const px = proxyDoNumero(nk)
  if (!px) {
    if (busca.rede) return { ok: false, erro: 'Não deu pra falar com a dash pra pegar o proxy deste número.' }
    return { ok: false, erro: 'Sem proxy cadastrado pra este número. Cadastre na dash.' }
  }
  // PARTICAO DESCARTAVEL: testar na particao viva aplicaria o proxy numa sessao ja aberta.
  const teste = 'persist:sw-teste-' + nk
  // Sem a regra valendo, o teste leria o IP DESTA maquina e diria que e o do proxy.
  if (!(await aplicaProxy(session.fromPartition(teste), px, teste))) {
    await aplicaProxy(session.fromPartition(teste), null, teste)
    return { ok: false, erro: 'O proxy não entrou na sessão de teste. Tente de novo.' }
  }
  const r = await testaSaida(teste)
  await aplicaProxy(session.fromPartition(teste), null, teste)
  // Testar na mao e o caminho mais rapido pra proxy nova sair de "nunca testada": ele cadastra,
  // aperta Testar, e a lista do banco ja mostra o pais.
  if (r && r.ok) contaPais(nk, r.pais)
  return r
})

// O `sw:trava` SAIU (17/10/2026). Ele era o cano que ligava e desligava as duas travas no
// servidor, e nao existe mais o que ligar: TRAVA_PROXY e EXIGE_BRASIL sao constantes aqui em cima.
// Deixar o canal aberto sem tela nenhuma chamando ele seria um jeito de desligar a regra que o
// Bruno acabou de pedir pra ser incondicional - escondido, e por isso pior.
// O POST /api/swweb/config continua no worker, recusando desligar com uma frase que diz o porque:
// a v1.18.0 esta instalada e ainda tem os dois interruptores na tela.

// ── IPC DO PAINEL (vem de dentro da pagina do WhatsApp, pela ponte do preload-wa.js)
ipcMain.handle('swp:roteiro', async (_e, opts) => {
  const r = await pegaRoteiro(!!(opts && opts.forcar))
  if (!r) return { ok: false }
  // O TOKEN DE INGESTAO NAO DESCE PRO PAINEL. Ele roda no mesmo mundo da pagina do WhatsApp; se
  // vazar dali, da pra injetar venda falsa (comissao e pixel). A captura sobe por IPC e quem
  // posta e o processo principal.
  // `ocultos` e `organiza` (05/11/2026): o que esta pessoa escondeu, e se o painel pode criar e
  // esconder (no "ver como" da direcao, nao: la tudo e so leitura).
  // `grupos` (05/11/2026): a ordem dos grupos que esta pessoa escolheu, por aba ({ itens, funis }).
  const g = (r.grupos && typeof r.grupos === 'object') ? r.grupos : {}
  return { ok: true, messages: r.messages, sequences: r.sequences, media: r.media, mediaBase: r.mediaBase,
    ocultos: Array.isArray(r.ocultos) ? r.ocultos : [], organiza: !comoId,
    grupos: { itens: Array.isArray(g.itens) ? g.itens : [], funis: Array.isArray(g.funis) ? g.funis : [] } }
})

// ── O QUE O VENDEDOR CRIA NO PAINEL (05/11/2026, pedido do Bruno) ───────────────────────────────
// Mensagem, audio, video, foto e funil proprios, e o "esconder". Quem grava e o servidor (tabela
// swweb_itens, fora do estado); aqui so a travessia, e depois de gravar o roteiro e relido na hora
// pra o item novo aparecer em todos os paineis abertos desta maquina.
// NO "VER COMO" NAO GRAVA: o POST sairia com a identidade da direcao, e o item nasceria no nome
// errado sem ninguem perceber.
const naoNoVerComo = () => (comoId ? { ok: false, erro: 'No "ver como" o painel é só de leitura.' } : null)
async function postaPainel(rota, corpo) {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + rota, {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify(corpo || {}), signal: AbortSignal.timeout(20000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('a dash respondeu ' + r.status) }
    return { ok: true, ...(d || {}) }
  } catch (_) { return { ok: false, erro: 'não deu pra falar com a dash' } }
}
ipcMain.handle('swp:item-salvar', async (_e, { dados }) => {
  const nao = naoNoVerComo(); if (nao) return nao
  const r = await postaPainel('/api/swweb/item', dados)
  if (r.ok) await pegaRoteiro(true)
  return r
})
ipcMain.handle('swp:item-apagar', async (_e, { id }) => {
  const nao = naoNoVerComo(); if (nao) return nao
  const r = await postaPainel('/api/swweb/item/apagar', { id })
  if (r.ok) await pegaRoteiro(true)
  return r
})
ipcMain.handle('swp:ocultar', async (_e, { id, oculto }) => {
  const nao = naoNoVerComo(); if (nao) return nao
  const r = await postaPainel('/api/swweb/ocultar', { id, oculto: !!oculto })
  // Guarda na copia do roteiro daqui, sem reler tudo: o proximo painel que pedir ja ve escondido.
  if (r.ok && roteiro && Array.isArray(r.ocultos)) roteiro.ocultos = r.ocultos
  return r
})
// OS GRUPOS (05/11/2026): a ordem e de cada pessoa; renomear so vale pro grupo que e todo dela.
ipcMain.handle('swp:grupo-ordem', async (_e, { qual, ordem }) => {
  const nao = naoNoVerComo(); if (nao) return nao
  const q = qual === 'funis' ? 'funis' : 'itens'
  const r = await postaPainel('/api/swweb/grupos/ordem', { qual: q, ordem: Array.isArray(ordem) ? ordem.slice(0, 200).map(String) : [] })
  if (r.ok && roteiro && Array.isArray(r.ordem)) roteiro.grupos = Object.assign({}, roteiro.grupos || {}, { [q]: r.ordem })
  return r
})
ipcMain.handle('swp:grupo-renomear', async (_e, { qual, de, para }) => {
  const nao = naoNoVerComo(); if (nao) return nao
  const r = await postaPainel('/api/swweb/grupos/renomear', { qual: qual === 'funis' ? 'funis' : 'itens', de: String(de || ''), para: String(para || '') })
  if (r.ok) await pegaRoteiro(true)
  return r
})
// O ARQUIVO DO ITEM NOVO vai em bytes crus (como o comprovante) pra mesma rota da midia do Sale
// Chat, que devolve a chave `m/...` que o envio e a previa ja sabem buscar.
// O teto e o do ENVIO (TETO_MIDIA, mais abaixo), nao os 60 MB da rota: acima de 32 MB o arquivo
// subia, salvava e nunca saia no disparo. Numero repetido de proposito: o TETO_MIDIA e declarado
// depois desta linha e le-lo aqui no carregamento quebraria o app inteiro.
const MIDIA_ITEM_MAX = 32 * 1024 * 1024
ipcMain.handle('swp:sobe-midia', async (_e, { mime, bytes }) => {
  const nao = naoNoVerComo(); if (nao) return nao
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const tipo = String(mime || '').split(';')[0].trim().toLowerCase()
  if (!/^(image|audio|video)\//.test(tipo) && tipo !== 'application/pdf') return { ok: false, erro: 'Esse tipo de arquivo não dá pra mandar.' }
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || [])
  if (!buf.length) return { ok: false, erro: 'O arquivo veio vazio.' }
  if (buf.length > MIDIA_ITEM_MAX) return { ok: false, erro: 'Arquivo de ' + Math.round(buf.length / 1048576) + ' MB. O limite é 32 MB.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/salechat/media', {
      method: 'POST',
      headers: { 'content-type': tipo, Authorization: 'Bearer ' + config.token, 'x-sw-maquina': maquinaId() },
      body: buf,
      signal: AbortSignal.timeout(300000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok || !d || !d.key) return { ok: false, erro: (d && (d.error || d.erro)) || ('a dash respondeu ' + r.status) }
    return { ok: true, key: d.key, mime: d.mime || tipo }
  } catch (_) { return { ok: false, erro: 'não deu pra subir o arquivo' } }
})

// O painel pergunta o estado e manda item pela view do numero que esta na tela. Quem executa de
// verdade e o agente, dentro da pagina: aqui so se faz a travessia.
function viewAtiva() {
  const s = ativoAgora && abertos.get(ativoAgora)
  if (!s || !s.view || s.view.webContents.isDestroyed()) return null
  return s.view.webContents
}

const ESTADO_VAZIO = { motor: false, autenticado: false, envia: false, chatId: '', phone: '', nome: '', eu: '', trocado: '', grupo: 0 }

ipcMain.handle('swp:estado-wa', async (ev) => {
  // DE QUEM E ESTE PAINEL. Era `viewAtiva()` + `ativoAgora`, ou seja a resposta vinha do numero que
  // esta na tela da PRINCIPAL - com dois paineis, o da janela destacada mostraria a conversa, o
  // nome e o telefone do numero errado, e o funil disparado la sairia pelo chip errado.
  const nkAtual = nkDoPainel(ev && ev.sender)
  const sa = nkAtual && abertos.get(nkAtual)
  const wc = sa && sa.view && !sa.view.webContents.isDestroyed() ? sa.view.webContents : null
  // `cobranca` vai em toda resposta: e por ela que o painel troca o cadastro de pedido pela ficha de
  // cobranca e rele o roteiro (31/10/2026, versao de cobrador).
  // `direcao` tambem (13/11/2026): com ela a aba Automacoes aparece fora da versao de cobrador.
  // `semNumero` = este painel esta na tela sem numero aberto (so acontece com a direcao): ele diz isso
  // em vez de "carregando o WhatsApp".
  const vazio = () => ({ ...ESTADO_VAZIO, cobranca: modoCobranca(), direcao: direcaoReal, semNumero: !sa })
  if (!wc) return vazio()
  let e
  try { e = await wc.executeJavaScript('window.__swEstado ? window.__swEstado() : null') } catch (_) { e = null }
  if (!e) return vazio()
  // O NUMERO PAREADO E O MESMO DO SLOT? (16/10/2026, revisao adversarial.)
  // Se o vendedor ler o QR do slot (15) 97407-6200 com OUTRO aparelho, a barra continua dizendo
  // (15), o proxy usado continua sendo o do (15) e a captura sai carimbada com o numero de verdade.
  // A dash e o app passam a discordar do que esta acontecendo, em silencio. Melhor gritar.
  const esperado = nkAtual
  const real = numKey(e.eu || '')
  // MANDA O NUMERO CHEIO, nao a chave de 10 digitos: a chave formatada como telefone perde o nono
  // digito e mostra um numero que nao existe.
  e.trocado = (real && esperado && real !== esperado) ? String(e.eu || '') : ''
  if (e.trocado) console.error('[slot] ' + esperado + ' esta pareado com ' + real)
  e.nk = nkAtual
  e.cobranca = modoCobranca()
  e.direcao = direcaoReal
  // Quantos segundos faltam pra soltar os envios deste numero (ver livrePareado): o painel recusa o
  // clique com o aviso em vez de pôr o funil na fila.
  e.esperaPareado = Math.ceil(esperaPareadoFaltaMs(nkAtual) / 1000)
  return e
})

// A MIDIA E BAIXADA AQUI, NAO NA PAGINA.
//
// A CSP do web.whatsapp.com tem connect-src que nao inclui os nossos dominios, entao um fetch pra
// /api/salechat/media/... de dentro da pagina e bloqueado pelo navegador. O processo principal nao
// passa por CSP nem por CORS: ele baixa, vira dataUri e manda pronto junto do item.
// Cacheado porque o mesmo audio e usado o dia inteiro, em todos os leads.
const cacheMidia = new Map()
const TETO_MIDIA = 32 * 1024 * 1024   // 32 MB: acima disso o WhatsApp recusa de qualquer jeito
async function dataUriDe(url) {
  if (cacheMidia.has(url)) return cacheMidia.get(url)
  // PRAZO E TETO. Sem prazo, o fetch do Node fica pendurado por ate 5 minutos quando a rede ou o
  // R2 engasgam: o funil trava no meio, o botao Parar nao resolve (ele so e olhado ENTRE itens) e
  // o vendedor fica olhando pra tela sem saber o que houve.
  const r = await fetch(url, { signal: AbortSignal.timeout(25000) })
  if (!r.ok) throw new Error('o arquivo respondeu ' + r.status)
  const buf = Buffer.from(await r.arrayBuffer())
  if (!buf.length) throw new Error('o arquivo veio vazio')
  if (buf.length > TETO_MIDIA) throw new Error('o arquivo tem ' + Math.round(buf.length / 1048576) + ' MB, grande demais')
  // O TIPO VAI SEM PARAMETRO, E ESSA LINHA E O CONSERTO DO FUNIL QUE NAO ENVIAVA (16/10/2026).
  //
  // O R2 devolve `audio/ogg; codecs=opus` nos audios do Sale Chat. Jogando isso inteiro numa URL de
  // dados sai `data:audio/ogg; codecs=opus;base64,...`, que e INVALIDA por causa do espaco - e o
  // WhatsApp recusa com `invalid_data_url`, que foi exatamente o que apareceu no rodape do Bruno:
  // "parou no item 1 de 2: invalid_data_url". Todo funil com audio morria no primeiro passo.
  //
  // Guardei um dia cacando isso no lugar errado (achei que era o indicador de "gravando"). O que
  // fechou foi a FRASE DO RODAPE: `invalid_data_url` aponta pro conteudo, nao pro fluxo.
  //
  // Fica so `tipo/subtipo`. Os parametros nao servem pra nada aqui: quem decide o formato do audio
  // enviado e o proprio WhatsApp, pelo `isPtt`.
  const tipoCru = r.headers.get('content-type') || 'application/octet-stream'
  const tipo = String(tipoCru).split(';')[0].trim().toLowerCase() || 'application/octet-stream'
  // SO CACHEIA O QUE PASSOU. Guardar um resultado ruim grudava o erro na sessao inteira.
  const uri = 'data:' + tipo + ';base64,' + buf.toString('base64')
  // E CONFERE ANTES DE ENTREGAR. Um content-type esquisito nunca mais vira URL invalida chegando
  // na pagina como erro tecnico: morre aqui, com nome.
  if (!/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/.test(uri)) {
    throw new Error('o arquivo veio com tipo estranho (' + tipoCru + ')')
  }
  // TETO EM BYTES, nao so em contagem. 120 itens de ate 32 MB dariam quase 4 GB de dataUri vivo
  // na memoria do processo principal - e um roteiro com video de oferta chega perto disso.
  cacheMidia.set(url, uri)
  let pesoCache = 0
  for (const v of cacheMidia.values()) pesoCache += v.length
  if (cacheMidia.size > 120 || pesoCache > 120 * 1024 * 1024) {
    cacheMidia.clear()
    cacheMidia.set(url, uri)   // o que acabou de ser pedido fica: e o que vai ser usado agora
  }
  return uri
}

// "DIGITANDO..." NA CONVERSA, sem bloquear ninguem. Quem conta o tempo e o painel.
// O QUE ESTA SAINDO AGORA, POR NUMERO.
//
// O main.js nao sabe nada de funil: quem sabe e o painel, que avisa ao entrar e ao sair. Aqui e so
// o REGISTRO - e e por isso que ele mora aqui e nao la: a hibernacao por memoria precisa saber pra
// nao fechar a sessao no meio do disparo, e a aba de Pedidos precisa mostrar o que esta saindo nos
// OUTROS numeros, que o painel da vez nao tem como saber sozinho.
//
// ELA TEM MAIS DE UM ITEM DE VERDADE (corrigido em 27/10). O comentario antigo dizia que na pratica
// a lista tinha 0 ou 1, porque o painel travava em `ocupado` enquanto um funil rodava. Desde 17/10
// cada numero tem consumidor proprio e a janela destacada tem painel dela, entao dois numeros
// disparam ao mesmo tempo. Quem for decidir "posso mexer nesta pagina?" tem que perguntar
// `disparos.has(nk)` - nunca comparar com `disparandoNk`, que e so o ultimo que comecou.
const disparos = new Map()   // nk -> { funil, passo, total, alvo, inicio }
let disparandoNk = ''

function avisaPainel(canal, dados) {
  // TODOS OS PAINEIS, nao so o da principal: a pilha de disparos da janela destacada tambem precisa
  // saber o que esta saindo nos outros numeros.
  try { if (painel && !painel.webContents.isDestroyed()) painel.webContents.send(canal, dados) } catch (_) { /* ok */ }
  for (const d of destacados.values()) {
    try { if (d.painel && !d.painel.webContents.isDestroyed()) d.painel.webContents.send(canal, dados) } catch (_) { /* ok */ }
  }
}

ipcMain.handle('swp:disparo', (e, d) => {
  const nk = String((d && d.nk) || '')
  const quem = e && e.sender ? e.sender.id : 0
  if (d && d.ligado) {
    // UM DONO POR NUMERO. Se outro painel ja esta disparando neste nk, este NAO entra: o laco de
    // la recebe a recusa e para antes do primeiro item, em vez de intercalar mensagens na conversa
    // que o outro esta conduzindo. Mesmo painel reentrando no mesmo nk (o passo seguinte do mesmo
    // funil) passa, que e o caso normal.
    const dono = disparos.get(nk)
    if (dono && dono.quem && dono.quem !== quem) {
      return { ok: false, erro: 'esse número já está disparando na outra janela' }
    }
    disparos.set(nk, {
      funil: String((d && d.funil) || ''),
      passo: Number(d && d.passo) || 0,
      total: Number(d && d.total) || 0,
      alvo: String((d && d.alvo) || ''),
      inicio: Number(d && d.inicio) || Date.now(),
      quem,
    })
    disparandoNk = nk
  } else {
    // SO O DONO SOLTA. Sem isto, o painel que foi recusado derrubaria o arrendamento do outro ao
    // terminar o proprio job, e a protecao da hibernacao cairia junto no meio do funil alheio.
    const dono = disparos.get(nk)
    if (!dono || !dono.quem || dono.quem === quem) {
      disparos.delete(nk)
      if (disparandoNk === nk) disparandoNk = ''
    }
  }
  avisaPainel('swp:disparos-mudou', { n: disparos.size })
  return { ok: true }
})

// O nome e o dono saem da lista que a dash ja mandou: o painel nao precisa saber de cadastro.
ipcMain.handle('swp:disparos', () => ({
  ok: true,
  itens: [...disparos].map(([nk, d]) => {
    const n = (config.numeros || []).find((x) => x && numKey(x.numero) === nk) || {}
    const { quem, ...resto } = d          // `quem` e id de renderer: nao sai daqui
    return { nk, numero: n.numero || '', dono: n.dono || '', ...resto }
  }),
}))

// O PARAR CHEGA NA PAGINA. A espera do passo agora acontece DENTRO da pagina (igual ao Sale Chat
// que roda em producao), entao o botao Parar precisa alcancar la: ele liga uma bandeirinha que o
// `esperaOuPara` confere a cada 400ms.
ipcMain.handle('swp:parar', async (_e, { nk, parar }) => {
  // SOLTA PRIMEIRO O ENVIO QUE ESTA ESPERANDO ESTE NUMERO (ver comTetoNode): com a pagina congelada,
  // a bandeirinha abaixo so seria lida quando ela acordasse, e o vendedor ficava olhando a rodinha.
  if (parar) soltaEnviosDe(nk)
  const alvo = String(nk || '') ? abertos.get(String(nk)) : null
  const wc = alvo && alvo.view && !alvo.view.webContents.isDestroyed() ? alvo.view.webContents : (nk ? null : viewAtiva())
  if (!wc) return { ok: false }
  // com teto: pagina congelada nao pode prender quem chamou
  try { await Promise.race([wc.executeJavaScript('window.__swParar = ' + (parar ? 'true' : 'false') + '; true'), espera(3000)]) } catch (_) { /* ok */ }
  return { ok: true }
})

ipcMain.handle('swp:indica', async (_e, { nk, chatId, kind, seg }) => {
  const alvo = String(nk || '') ? abertos.get(String(nk)) : null
  const wc = alvo && alvo.view && !alvo.view.webContents.isDestroyed() ? alvo.view.webContents : (nk ? null : viewAtiva())
  if (!wc) return { ok: false }
  try {
    // PRAZO CURTO E DE PROPOSITO. Este caminho e enfeite: se a pagina engasgar, o funil nao pode
    // ficar esperando por ele. Estourou, segue - a pausa e o envio acontecem do mesmo jeito.
    const r = await Promise.race([
      wc.executeJavaScript(
        'window.__swIndica ? window.__swIndica(' + JSON.stringify(String(chatId || '')) + ','
        + JSON.stringify(String(kind || '')) + ',' + JSON.stringify(Math.max(0, Number(seg) || 0) * 1000) + ') : false', true
      ),
      new Promise((ok) => setTimeout(() => ok(false), 3000)),
    ])
    return { ok: !!r }
  } catch (_) { return { ok: false } }
})

// O ENVIO TEM TETO DO LADO DO NODE (22/10/2026, achado da sessao f5 / sale-made-inc-34, pedido do
// Bruno; teto POR ITEM apontado pelas sessoes do app sale-made-inc-67 e -33). O passo ja tinha prazo
// (o comPrazo do agente.js), mas ele roda DENTRO da pagina do WhatsApp: com o numero em segundo plano a
// pagina pode congelar, o setTimeout dela nao dispara, o __swManda nunca volta e este await ficava
// preso pra sempre. Caso real: o funil do 8066 do Guilherme girou 4 h em "Enviando passo 1 de 5" e o
// Parar nao cancelava, porque o laco do painel estava parado esperando esta resposta. O processo do
// Node nao congela: o teto POR ITEM (tetoDoItem) e sempre maior que o prazo da pagina pra aquele passo,
// entao pagina VIVA responde com o erro dela (o bom), e pagina CONGELADA cai aqui e o funil para limpo.
// O PARAR TAMBEM CHEGA AQUI: ele solta na hora o envio que esta esperando aquele numero (ver swp:parar).
//
// POR ITEM, nao um numero fixo: a espera (pausa, ate 120 s) e o envio acontecem DENTRO do mesmo
// __swManda, entao o teto cobre os dois. O pior caso LEGITIMO e pausa 120 s + video 180 s = 300 s; um
// teto fixo de 135 s cortava envio bom (todo video, e audio/texto com pausa longa, que e o coracao do
// funil). +30 s de folga pra pagina recem-descongelada recusar sozinha com o erro do comPrazo.
function tetoDoItem(it) {
  // AUDIO ESPERA METADE DA PROPRIA DURACAO, NAO A PAUSA DO ROTEIRO (apontado pela sessao Sell 02 em
  // 27/10). Desde 26/10 quem decide a espera e o `respiroDoItem` do agente, com teto de 120 s: o
  // audio de 186 s do roteiro espera 93 s, enquanto `it.pausa` continua dizendo 3 a 5 s. O teto
  // saia em ~155 s contra 93 s de espera MAIS o upload, sobrando ~1 min pro arquivo subir pela
  // proxy compartilhada (7 Mbps divididos por 3 a 4 numeros). Estourando, o main diz "o numero nao
  // respondeu a tempo" com a pagina AINDA enviando - erro na cara do vendedor e risco de repetir.
  // Agora o audio conta o teto cheio da espera, que e o mesmo que o agente usa.
  // 30 s cobre a maior espera possivel da regra de 27/10 (teto de 20 s) com folga. Antes eram 120,
  // porque a regra de 26/10 esperava metade da duracao do audio e o roteiro tem audio de 186 s.
  // O TEMPO QUE O VENDEDOR ESCOLHEU no funil dele (`espera`, 0 a 120 s, 05/11/2026) vence a regra
  // no agente, entao o teto tem que caber ele tambem.
  const regra = (it && it.kind === 'audio') ? 30 : Math.min(120, Number(it && it.pausa) || 0)
  const escolhida = (it && it.espera != null && it.espera !== '') ? Math.min(120, Math.max(0, Number(it.espera) || 0)) : 0
  const esperaS = Math.max(regra, escolhida)
  const pausaMs = Math.max(0, esperaS) * 1000
  const envioMs = (it && it.kind === 'video') ? 180000 : (it && it.tipo === 'texto') ? 60000 : 120000
  return pausaMs + envioMs + 30000
}
const mandasNoAr = new Map()   // nk -> Set de funcoes que soltam o envio em curso
// Roda `codigo` na pagina com teto do Node e com a porta do Parar aberta pra aquele numero.
function comTetoNode(wc, chave, codigo, tetoMs) {
  let solta = null, relogio = null
  return Promise.race([
    wc.executeJavaScript(codigo, true),
    new Promise((_, x) => { relogio = setTimeout(() => x(new Error('o número não respondeu a tempo (ficou em segundo plano?). Traga ele pra frente e dispare de novo')), tetoMs) }),
    new Promise((_, x) => {
      solta = () => x(new Error('você parou este funil'))
      if (!mandasNoAr.has(chave)) mandasNoAr.set(chave, new Set())
      mandasNoAr.get(chave).add(solta)
    }),
  ]).finally(() => {
    clearTimeout(relogio)
    const vivos = mandasNoAr.get(chave)
    if (vivos) { vivos.delete(solta); if (!vivos.size) mandasNoAr.delete(chave) }
  })
}
function soltaEnviosDe(chave) {
  for (const f of [...(mandasNoAr.get(String(chave || '')) || [])]) { try { f() } catch (_) { /* ok */ } }
}
// O NUMERO QUE PAROU DE REGISTRAR SE CONSERTA SOZINHO (22/10/2026, a Barbara).
//
// O CASO: as 11:41 de 20/10 o (31) 97362-3697 reabriu no PC da Barbara e, dali ate ela fechar o app
// as 14:13 do dia seguinte, NENHUMA mensagem saiu da maquina dela pra dash. A pagina estava viva: ela
// mandou 41 funis num dia (o envio funcionava), recebia lead e o sinal de vida batia. So o aviso de
// "mensagem nova" do WhatsApp tinha parado de chegar no app. Quando o Bruno abriu o mesmo numero no PC
// dele em 22/10, a captura voltou na hora - entao nao era o numero nem o servidor, era aquela pagina.
//
// A PROVA E O PROPRIO ENVIO: toda mensagem que o painel manda volta pela captura como "saiu de mim".
// Envio que deu certo e nao voltou em 90 s, TRES VEZES SEGUIDAS, e a pagina surda. Ai o app recarrega
// a pagina daquele numero (o login fica, e o que recarregar refaz e o ouvinte), no maximo uma vez a
// cada 30 min e nunca com um funil no meio, e avisa na barra. O relogio do envio comeca ANTES do
// envio porque o WhatsApp pode avisar a mensagem nova antes de o envio terminar.
//
// OS CUIDADOS, porque recarregar sozinho por engano e pior que nao recarregar (o Bruno, 22/10: "pode
// dar um puta problema, entao cuidado"): (1) tres seguidas e nao duas; (2) o numero que o vendedor
// esta USANDO (mexeu nele, teclado ou mouse, nos ultimos 2 min) NUNCA recarrega: so ganha o aviso pra
// ele mesmo atualizar quando puder, porque recarregar no meio de uma digitacao apaga o que ele escrevia;
// (3) cada recarga e cada aviso ficam no log com o motivo, pra conferir se a regra esta acertando.
const CAPTURA_ESPERA_MS = 90000
const capturaVistaEm = new Map()      // nk -> ultima captura que chegou da pagina daquele numero
const capturaFaltou = new Map()       // nk -> envios seguidos que nao voltaram
const recarregouSurdaEm = new Map()   // nk -> quando o app recarregou por isso
function nkDaPagina(wcId) {
  for (const [nk, s] of abertos) { try { if (s.view.webContents.id === wcId) return nk } catch (_) { /* ok */ } }
  return ''
}
function confereCaptura(nk, desde) {
  if (!nk) return
  if ((capturaVistaEm.get(nk) || 0) >= desde) { capturaFaltou.delete(nk); return }
  const n = (capturaFaltou.get(nk) || 0) + 1
  capturaFaltou.set(nk, n)
  anota('[captura] ' + nk + ' mandou e a mensagem nao voltou na captura (' + n + ' seguida' + (n > 1 ? 's' : '') + ')')
  if (n < 3) return
  const s = abertos.get(nk)
  const wc = s && s.view && s.view.webContents
  if (!wc || wc.isDestroyed()) return
  if (mandasNoAr.has(nk)) return   // funil no meio: a conferencia do proximo envio decide
  if (Date.now() - (recarregouSurdaEm.get(nk) || 0) < 30 * 60000) return
  recarregouSurdaEm.set(nk, Date.now())
  capturaFaltou.delete(nk)
  const d0 = cheioDe(nk)
  if (Date.now() - (s.mexeuEm || 0) < 120000) {
    anota('[captura] ' + nk + ' parou de registrar, mas o vendedor esta mexendo nele: so aviso, nao recarrego')
    avisaCasca('sw:aviso', { nk, texto: (d0 ? d0 + ' ' : 'Um número ') + 'parou de registrar as conversas na dash. Quando puder, clique em Atualizar no painel dele.' })
    return
  }
  anota('[captura] ' + nk + ' parou de registrar as conversas: recarrego a pagina')
  recarregaSemSw(nk, wc, 'captura')
  avisaCasca('sw:aviso', { nk, texto: (d0 ? d0 + ' ' : 'Um número ') + 'parou de registrar as conversas na dash e foi recarregado sozinho.' })
}
const cheioDe = (nk) => {
  const n = (config.numeros || []).find((x) => numKey(x.numero) === String(nk))
  const d = String((n && n.numero) || '').replace(/\D/g, '').replace(/^55/, '')
  return d.length >= 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, -4) + '-' + d.slice(-4) : ''
}

// UM ENVIO POR VEZ EM CADA NUMERO (09/11/2026, mensagens automaticas da cobranca). Ate aqui so o painel
// mandava, e o painel ja tem um consumidor por numero. Com o envio automatico entrando por este mesmo
// caminho, os dois poderiam ficar "digitando" em duas conversas do mesmo WhatsApp ao mesmo tempo, que
// e coisa que gente nao faz. A vez e por ITEM: um passo do funil e uma mensagem automatica se
// alternam, nunca se sobrepoem. A midia baixa ANTES de entrar na vez (baixar nao segura ninguem).
const vezDoNumero = new Map()   // nk -> promessa do ultimo envio daquele numero
function naVezDoNumero(nk, fn) {
  const chave = String(nk || '')
  const antes = vezDoNumero.get(chave) || Promise.resolve()
  const agora = antes.catch(() => {}).then(fn)
  const fim = agora.catch(() => {})
  vezDoNumero.set(chave, fim)
  fim.then(() => { if (vezDoNumero.get(chave) === fim) vezDoNumero.delete(chave) })
  return agora
}
async function mandaItem(nk, chatId, item) {
  // O ENVIO VAI PRA VIEW DAQUELE NUMERO, nao pra "a que esta na tela".
  //
  // O funil dura dezenas de segundos (tem pausa e simulacao de digitando). Se o vendedor clicasse
  // noutro numero no meio, os passos seguintes saiam pelo OUTRO chip, pro mesmo lead: metade da
  // conversa de um numero, metade de outro, e a atribuicao da venda quebrada.
  const alvo = String(nk || '') ? abertos.get(String(nk)) : null
  const wc = alvo && alvo.view && !alvo.view.webContents.isDestroyed() ? alvo.view.webContents : (nk ? null : viewAtiva())
  if (!wc) return { ok: false, erro: nk ? 'o número foi fechado, o funil parou aqui' : 'nenhum número aberto' }
  // NUMERO RECEM PAREADO SO RECEBE (ver livrePareado). Todo envio do app passa por aqui: funil, item
  // avulso e mensagem automatica.
  const faltaPar = esperaPareadoFaltaMs(nk)
  if (faltaPar > 0) return { ok: false, erro: avisoEsperaPareado(faltaPar), espera: true }
  const pedaco = { ...(item || {}) }
  if (pedaco.tipo === 'midia') {
    if (!pedaco.url) return { ok: false, erro: 'esse item nao tem arquivo' }
    try { pedaco.dataUri = await dataUriDe(pedaco.url) }
    catch (e) { return { ok: false, erro: 'nao baixei a midia: ' + ((e && e.message) || e) } }
    delete pedaco.url
  }
  return naVezDoNumero(nk, async () => {
    if (wc.isDestroyed()) return { ok: false, erro: 'o número foi fechado, o funil parou aqui' }
    try {
      const antes = Date.now()
      const r = await comTetoNode(wc, String(nk || ''),
        'window.__swManda(' + JSON.stringify(String(chatId || '')) + ',' + JSON.stringify(pedaco) + ')', tetoDoItem(pedaco))
      if (r && nk) setTimeout(() => confereCaptura(String(nk), antes), CAPTURA_ESPERA_MS)   // ver CAPTURA_ESPERA_MS
      // A CONVERSA DO LEAD VAI PRA DASH NO DISPARO DO FUNIL (ver COLHEITA). Depois do envio e sem
      // esperar: o funil nao pode ficar mais lento por causa disto.
      if (r && nk && chatId) setTimeout(() => { colheConversa(String(nk), String(chatId)).catch(() => {}) }, 1500)
      return { ok: !!r }
    } catch (e) {
      return { ok: false, erro: String((e && e.message) || e).replace(/^Error:\s*/, '').slice(0, 160) }
    }
  })
}
ipcMain.handle('swp:manda', (_e, { nk, chatId, item }) => mandaItem(nk, chatId, item))

// ══ MENSAGENS AUTOMATICAS DA COBRANCA (09/11/2026) ═══════════════════════════════════════════════
// Pedido do Bruno: o cliente que chama o cobrador recebe a recepcao "mesmo que o cobrador nao esteja
// online", e quem ja chamou recebe o codigo de rastreio quando o pedido sai. O SERVIDOR decide o que e
// pra quem (_cobAutoItens no worker); aqui so se manda, pelo mesmo envio do painel.
//
// O LACO: a cada 15 s olha se ha numero de COBRANCA aberto aqui, conectado ha pelo menos 2 min (ao
// abrir, o WhatsApp ainda esta trazendo o que o cobrador respondeu pelo celular com o app fechado) e
// com o aluguel desta maquina. Tendo, pergunta ao servidor no ritmo que ele mandar (`proxima`). Cada
// item, um de cada vez:
//   1. espera o painel terminar um funil naquele numero (ate 3 min);
//   2. CONFERE A CONVERSA NA PAGINA (__swChatDe): recepcao so se ninguem respondeu depois que o
//      cliente escreveu; codigo so se ele ainda nao esta na conversa;
//   3. PEGA no servidor (a trava contra mandar duas vezes) e manda texto por texto, com "digitando";
//   4. conta como foi, e a barra avisa o cobrador. Respiro de 30 a 60 s entre um cliente e outro.
// Nao tem botao aqui: ligar e desligar e da direcao, na dash (Cobranca > Cobradores).
const AUTO_TICK_MS = 15000
const AUTO_PRONTO_MS = 120000
const AUTO_POR_RODADA = 4
let autoRodando = false
let autoProximaEm = 0
const autoDepois = new Map()   // k -> voltas em que a pagina pediu "depois"
// NUMERO MANDANDO MENSAGEM AUTOMATICA AGORA. A hibernacao e o "recarregar todos" pulam ele, como pulam
// quem esta no meio de um funil. Marca propria, e nao o `disparos` do painel: la cada numero tem UM
// dono, e o painel recusado ali perderia a protecao do funil dele quando a automatica acabasse.
const autoNoAr = new Set()
const ehDeCobranca = (nk) => (config.numeros || []).some((n) => n && n.cobranca && numKey(n.numero) === nk)
// O "digitando" de cada texto, em segundos: o primeiro de 4 a 7 (ninguem responde em 0 s), os outros
// pelo tamanho, de 4 a 16.
function esperaDoTexto(texto, i, sorte) {
  const r = typeof sorte === 'number' ? sorte : Math.random()
  if (i === 0) return 4 + Math.round(r * 3)
  return Math.min(14, 3 + Math.ceil(String(texto || '').length / 40)) + Math.round(r * 2)
}
// O que a pagina viu decide: null = pode mandar; { depois } = tenta na proxima volta sem pegar;
// { pula } = pega e conta como pulado (nao volta mais). `conta` = esse "depois" e da CONVERSA (nao
// achou, nao carregou) e conta pras 5 voltas; pagina ocupada, agente velho (antes de a pagina
// recarregar) e cobrador falando agora nao contam: so esperam.
function confereAuto(it, c, agoraS) {
  if (!c || !c.ok) return { depois: (c && c.erro) || 'a página não respondeu' }
  if (!c.achou) return { depois: 'conversa não encontrada', conta: true }
  if (!c.n) return { depois: 'conversa sem mensagens carregadas', conta: true }
  if (it.tipo === 'recepcao') {
    if (!c.ultIn) return { depois: 'a mensagem do cliente ainda não carregou', conta: true }
    if (c.ultOut && c.ultOut >= (Number(it.desde) || 0) - 5) return { pula: 'já respondido na conversa' }
    return null
  }
  if (it.tipo === 'postado' && c.temCodigo) return { pula: 'o código já está na conversa' }
  if (c.ultOut && agoraS - c.ultOut < 120) return { depois: 'o cobrador está falando com ele agora' }
  // AS AUTOMACOES NOVAS (11/11/2026: saiu, entregue, retirada, nao pagou...) trazem `falouDesde`: se o
  // cobrador escreveu pro cliente depois disso (o pedido chegou e ele ja perguntou; ja cobrou hoje),
  // a mensagem automatica seria repetir o que ele acabou de dizer. O servidor ja soma a ultima
  // automatica nessa conta, entao a nossa propria mensagem nao passa por "o cobrador falou".
  const fd = Number(it.falouDesde) || 0
  if (fd && c.ultOut && c.ultOut >= fd) return { pula: 'o cobrador já falou com ele' }
  return null
}
async function postaAuto(rota, corpo) {
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + rota, {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify(corpo), signal: AbortSignal.timeout(20000),
    })
    return await r.json().catch(() => null)
  } catch (_) { return null }
}
async function rodaAuto(it) {
  const s = abertos.get(it.nk)
  const wc = s && s.view && !s.view.webContents.isDestroyed() ? s.view.webContents : null
  if (!wc || !prontoCob(it.nk)) return 'fechado'
  // `partes` (11/11/2026): texto e MIDIA (a foto da entrega), na ordem. Servidor antigo so manda `textos`.
  const partes = (Array.isArray(it.partes) && it.partes.length ? it.partes : (Array.isArray(it.textos) ? it.textos : []).map((t) => ({ tipo: 'texto', texto: t })))
    .map((p) => {
      if (p && p.tipo === 'midia') {
        const url = String(p.url || '')
        const kind = p.kind === 'video' ? 'video' : 'image'
        return /^https:\/\//i.test(url) ? { tipo: 'midia', kind, url } : null
      }
      const texto = String((p && p.texto) || '').trim()
      return texto ? { tipo: 'texto', texto } : null
    }).filter(Boolean).slice(0, 8)
  const textos = partes.filter((p) => p.tipo === 'texto').map((p) => p.texto)
  if (!textos.length) return 'vazio'
  // 1) o painel disparando um funil neste numero: espera ele acabar
  for (let i = 0; i < 36 && disparos.has(it.nk); i++) await espera(5000)
  // 2) a conversa, na pagina
  let c = null
  try {
    c = await Promise.race([
      wc.executeJavaScript('window.__swChatDe ? window.__swChatDe(' + JSON.stringify(String(it.fone || '')) + ',' + JSON.stringify(String(it.codigo || ''))
        + ') : ({ ok: false, erro: "agente sem __swChatDe" })', true),
      espera(20000).then(() => null),
    ])
  } catch (_) { c = null }
  // a pagina disse que ele esta ocupado NESTE numero (voltou a mexer depois da pergunta do laco)
  if (c && c.ocupado) { anotaEspera(String(c.erro || 'cobrador ocupado')); return 'depois' }
  const v = confereAuto(it, c, Math.floor(Date.now() / 1000))
  if (v && v.depois) {
    if (!v.conta) { anota('[auto] ' + it.k + ' depois: ' + v.depois); return 'depois' }
    // CONVERSA QUE NUNCA APARECE (telefone que a pagina nao resolve) nao gira pra sempre: na quinta
    // volta vira pulado.
    const n = (autoDepois.get(it.k) || 0) + 1
    autoDepois.set(it.k, n)
    if (n < 5) { anota('[auto] ' + it.k + ' depois: ' + v.depois); return 'depois' }
  }
  autoDepois.delete(it.k)
  // 3) a trava do servidor
  const p = await postaAuto('/api/swweb/auto/pega', { k: it.k, chaves: it.chaves, nk: it.nk, tipo: it.tipo, fone: it.fone, pedido: it.pedido || '', nome: it.nome || '' })
  if (!p || !p.ok) { anota('[auto] ' + it.k + ' nao peguei (' + ((p && (p.erro || (p.ja && 'ja foi'))) || 'sem resposta') + ')'); return 'ja' }
  if (v) {
    const motivo = v.pula || v.depois
    await postaAuto('/api/swweb/auto/feito', { k: it.k, chaves: it.chaves, nk: it.nk, ok: false, pulado: true, n: 0, motivo })
    anota('[auto] ' + it.k + ' pulado: ' + motivo)
    return 'pulado'
  }
  // protegido da hibernacao e do "recarregar todos" enquanto manda (ver autoNoAr)
  autoNoAr.add(it.nk)
  let n = 0, erro = ''
  try {
    for (let i = 0; i < partes.length; i++) {
      const p = partes[i]
      // a foto entra 3 s depois do texto, sem "digitando" (o mesmo silencio da imagem do funil)
      const seg = p.tipo === 'midia' ? 3 : esperaDoTexto(p.texto, i)
      const item = p.tipo === 'midia'
        ? { tipo: 'midia', kind: p.kind, url: p.url, caption: '', label: '', auto: true, espera: seg, pausa: seg }
        : { tipo: 'texto', texto: p.texto, auto: true, espera: seg, pausa: seg }
      const r = await mandaItem(it.nk, c.chatId, item)
      if (!r || !r.ok) { erro = (r && r.erro) || 'sem resposta'; break }
      n++
    }
  } finally { autoNoAr.delete(it.nk) }
  const tudo = n === partes.length
  await postaAuto('/api/swweb/auto/feito', { k: it.k, chaves: it.chaves, nk: it.nk, ok: tudo, n, motivo: erro })
  anota('[auto] ' + it.k + ' ' + (tudo ? 'enviado (' + n + ')' : 'parou em ' + n + '/' + partes.length + ': ' + erro))
  if (tudo) {
    const oQue = {
      postado: 'Código de rastreio enviado automaticamente para ', saiu: 'Aviso de saída para entrega enviado para ',
      entregue: 'Mensagem de pedido entregue enviada para ', retirada: 'Lembrete de retirada enviado para ',
      naoachou: 'Aviso de entrega não concluída enviado para ', naopagou: 'Lembrete de pagamento enviado para ',
      atrasou: 'Aviso de atraso enviado para ', pagou: 'Agradecimento do pagamento enviado para ',
      agendado: 'Aviso de pedido separado enviado para ',
    }[it.tipo] || 'Recepção automática enviada para '
    avisaCasca('sw:aviso', { nk: it.nk, texto: oQue + (it.nome || 'o cliente') + '.' })
  }
  return tudo ? 'enviado' : 'falhou'
}
// O COBRADOR ESTA LIVRE? (12/11/2026, pedido do Bruno: a automatica so sai "quando o meu cobrador nao
// estiver em ligacao, quando ele nao estiver respondendo a ninguem, quando estiver tudo tranquilo".)
// Cada pagina sabe do seu numero (__swOcupado no agente: microfone aberto, ligacao, tecla ou clique,
// mensagem que ele mandou, audio tocando). Aqui a pergunta vai pra TODOS os numeros abertos, porque
// quem esta ocupado e a PESSOA: ligacao num numero segura a automatica do outro. Funil saindo pelo
// painel tambem e ele trabalhando. Devolve '' (livre) ou o motivo, pro registro.
// Pagina que nao responde em 3 s nao vota (agente antigo, numero carregando): nesse numero o
// __swChatDe ainda recusa sozinho na hora de mandar.
async function cobradorOcupado() {
  if (disparos.size) return 'um funil está saindo pelo painel'
  const vivos = [...abertos.entries()].filter(([, s]) => s && s.connUltimo === 'pronto' && s.view && !s.view.webContents.isDestroyed())
  const rs = await Promise.all(vivos.map(([nk, s]) => perguntaPagina(s.view.webContents, 'window.__swOcupado ? window.__swOcupado() : null', 3000)
    .then((r) => ({ nk, r }), () => ({ nk, r: null }))))
  const o = rs.find((x) => x.r && x.r.ocupado)
  return o ? String(o.r.motivo || 'ocupado') + ' (' + (cheioDe(o.nk) || o.nk) + ')' : ''
}
// O registro nao enche: uma linha quando o motivo muda, e de novo a cada 10 min se continuar.
let autoEspera = { motivo: '', em: 0 }
function anotaEspera(motivo) {
  const a = Date.now()
  if (motivo === autoEspera.motivo && a - autoEspera.em < 600000) return
  autoEspera = { motivo, em: a }
  anota('[auto] esperando o cobrador ficar livre: ' + motivo)
}
async function autoCobranca() {
  if (autoRodando || !config.token || Date.now() < autoProximaEm) return
  // OS NUMEROS DE VENDA TAMBEM (06/12/2026): o aviso de PEDIDO AGENDADO sai pelo numero em que o cliente
  // conversou por ultimo, que normalmente e o do vendedor. O servidor decide o que vai por cada um: pelo
  // numero de venda so sai esse aviso; as mensagens da cobranca continuam so nos numeros de cobranca.
  const nks = [...abertos.keys()].filter((nk) => {
    const s = abertos.get(nk)
    return alugados.has(nk) && prontoCob(nk) && !!(s && s.prontoEm) && Date.now() - s.prontoEm >= AUTO_PRONTO_MS
      && esperaPareadoFaltaMs(nk) <= 0   // recem pareado so recebe (ver livrePareado)
  })
  if (!nks.length) return
  autoRodando = true
  try {
    // SO COM O COBRADOR LIVRE: ocupado, nem pergunta ao servidor; olha de novo em 30 s.
    const ocupado = await cobradorOcupado()
    if (ocupado) { anotaEspera(ocupado); autoProximaEm = Date.now() + 30000; return }
    let d = null
    try {
      const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/auto?nks=' + nks.join(','), { headers: cabecalhos(), signal: AbortSignal.timeout(25000) })
      ajustaRelogio(r)
      d = r.ok ? await r.json().catch(() => null) : null
    } catch (_) { d = null }
    if (!d || !d.ok) { autoProximaEm = Date.now() + 120000; return }
    autoProximaEm = Date.now() + Math.max(30, Math.min(600, Number(d.proxima) || 60)) * 1000
    const itens = (Array.isArray(d.itens) ? d.itens : []).filter((x) => x && x.k && nks.includes(String(x.nk))).slice(0, AUTO_POR_RODADA)
    for (let i = 0; i < itens.length; i++) {
      // ele pode ter voltado a trabalhar no respiro entre um cliente e outro: o resto fica pra depois
      if (i > 0) {
        const voltou = await cobradorOcupado()
        if (voltou) { anotaEspera(voltou); autoProximaEm = Date.now() + 30000; return }
      }
      let r = ''
      try { r = await rodaAuto(itens[i]) } catch (e) { anota('[auto] ' + itens[i].k + ' erro: ' + ((e && e.message) || e)) }
      // O RESPIRO entre um cliente e outro, so depois de mandar de verdade.
      if (r === 'enviado' && i < itens.length - 1) await espera(30000 + Math.floor(Math.random() * 30000))
    }
    // tinha mais na fila: a proxima volta nao espera o minuto inteiro
    if ((Array.isArray(d.itens) ? d.itens.length : 0) > itens.length) autoProximaEm = Date.now() + 30000
  } finally { autoRodando = false }
}
setInterval(() => { autoCobranca().catch(() => {}) }, AUTO_TICK_MS)

// Fechar e recarregar a sessao que esta na tela, pelo proprio painel: e onde a mao do vendedor ja
// esta. A sessao fica no disco, entao fechar NAO pede QR de novo depois.
// A BARRA ENCOLHE E VOLTA. Guarda na configuracao, igual ao painel: se ele encolheu, e porque
// quer assim, e reabrir o app com ela larga de novo seria desfazer a escolha dele todo dia.
ipcMain.handle('sw:barra', (_e, { encolhida }) => {
  config.barraEncolhida = !!encolhida
  gravarConfig()
  reposiciona()
  return { ok: true, encolhida: !!config.barraEncolhida }
})

ipcMain.handle('swp:painel', (_e, { ligado }) => {
  painelLigado = ligado !== false
  if (config.painelLigado !== painelLigado) { config.painelLigado = painelLigado; gravarConfig() }
  reposiciona()
  return { ok: true, ligado: painelLigado }
})

ipcMain.handle('swp:fechar-ativo', (ev) => {
  const nk = nkDoPainel(ev && ev.sender)
  if (nk) fechaNumero(nk)        // se estiver destacado, o fechaNumero derruba a janela junto
  return { ok: true }
})
// RECARREGAR TODOS OS NUMEROS (27/10/2026, pedido do Bruno). O motor de conversa novo so vale
// quando a pagina do numero recarrega, e esperar o vendedor fechar o app pode levar o dia inteiro -
// em 27/10 o agente leve foi publicado as 11:19 e as 11:26 o funil ainda estava lento na maquina
// dele, rodando o agente velho que ja estava na memoria.
//
// QUEM ESTA DISPARANDO FICA DE FORA. Recarregar a pagina no meio de um funil cortaria o disparo
// pela metade, e mensagem do funil pela metade e pior que funil lento. Ele entra na proxima volta,
// e a casca avisa quantos ficaram.
//
// E A CONTA E PELO `disparos`, NAO PELO `disparandoNk` (apontado pela sessao Sell 02 em 27/10). O
// `disparandoNk` guarda UM numero, o ultimo que comecou: com dois numeros disparando em paralelo -
// que acontece desde 17/10, cada numero com consumidor proprio - o botao recarregaria o outro no
// meio do funil, exatamente o que este comentario promete que nao acontece. A hibernacao por
// memoria ja usa `disparos.has` pelo mesmo motivo.
ipcMain.handle('sw:recarregar-todos', () => {
  let feitos = 0
  let noFunil = 0
  for (const [nk, s] of [...abertos]) {
    const wc = s && s.view && s.view.webContents
    if (!wc || wc.isDestroyed()) continue
    if (disparos.has(nk) || autoNoAr.has(nk)) { noFunil += 1; continue }
    recarregaSemSw(nk, wc, 'todos'); feitos += 1
  }
  anota('[agente] recarreguei ' + feitos + ' numero(s) pro motor novo valer'
    + (noFunil ? '; ' + noFunil + ' no meio do funil ficaram pra depois' : ''))
  return { ok: true, feitos, noFunil }
})

ipcMain.handle('swp:recarregar-ativo', async (ev) => {
  const nk = nkDoPainel(ev && ev.sender)
  const s = nk && abertos.get(nk)
  if (s && !s.view.webContents.isDestroyed()) await recarregaSemSw(nk, s.view.webContents, 'painel')
  return { ok: true }
})

// "NAO ACHEI O LEAD" E "NAO FALEI COM A DASH" SAO COISAS DIFERENTES.
//
// Os dois devolviam {ok:true, achou:false}, e o painel escrevia "sem pedido na dash". Com a
// internet oscilando, um cliente com tres pedidos aparecia como lead novo e o vendedor repetia a
// oferta de entrada. Pior: o painel guarda o ultimo telefone consultado e nao tentava de novo,
// entao a linha continuava mentindo depois que a dash voltava.
// ────────────────────────────────────────────────────────────────────────────────────────────
// PEDIDO PELO PROPRIO APP (16/10/2026, pedido do Bruno: o vendedor cadastra o pedido do cliente que
// esta na conversa, e o que nao terminar fica em rascunho).
//
// O APP NAO INVENTA CAMINHO NOVO. O cadastro usa a MESMA rota que o Novo Pedido da dash usa
// (POST /api/pedido/novo): o pedido vira CARD e cai em Aceitacoes, e quem cria de verdade na PayLog
// continua sendo o botao Aceitar. Isso nao e detalhe de arquitetura, e dinheiro: o Aceitar tem
// anti-dobro por CPF, conferencia dupla e trava de aceite, e a API da PayLog NAO tem idempotencia -
// pedido em dobro la nao tem desfazer barato. Qualquer atalho daqui pulava os tres portoes.
//
// Quem recorta por cargo e o servidor (`_stateProtegido` devolve 403 "Seu cargo nao cadastra
// pedido"), entao nao ha regra de permissao escrita aqui pra envelhecer.
ipcMain.handle('swp:pedido-novo', async (_e, { lead }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  if (!lead || typeof lead !== 'object') return { ok: false, erro: 'Pedido vazio.' }
  // NO PREVIEW NAO SE CADASTRA PEDIDO. A dash ja barra isso no createOrder, com a mesma frase, e o
  // motivo e o mesmo: a LEITURA responde como a outra pessoa, mas a GRAVACAO acontece como voce.
  // Cadastrar olhando a tela dela e gravando no seu nome e o jeito de criar pedido no dono errado.
  if (comoId) return { ok: false, erro: 'Você está vendo como outra pessoa. Volte a ser você para cadastrar.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/pedido/novo', {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify({ lead }), signal: AbortSignal.timeout(30000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('a dash respondeu ' + r.status) }
    return { ok: true, id: d && d.id, ja: !!(d && d.ja) }
  } catch (_) { return { ok: false, erro: 'não deu pra falar com a dash' } }
})

// RASCUNHO: guardado no SERVIDOR, nao no disco desta maquina.
//
// O de hoje na dash vive no localStorage e o proprio arquivo avisa que "some se trocar de maquina".
// Aqui isso seria pior: o vendedor comeca o pedido no app e termina na dash, ou troca de PC, e o
// trabalho sumiria sem aviso. Fica numa tabela propria (nunca no blob do estado, que tem teto e
// perde chave nova quando outra tela regrava).
// A LISTA DE TRATAMENTO, com o PRECO, pro app nao deixar digitar nenhum dos dois.
//
// Na dash o tratamento e SEMPRE escolhido de uma lista cadastrada e o valor vem do catalogo, so
// leitura - decisao do Bruno em 14/08/2026. O motivo esta escrito no novo-pedido.jsx e e de
// dinheiro: preco digitado a mao diverge do catalogo e contamina receita, comissao e margem sem
// ninguem ver de onde veio. O app nascia com "Produto / kit" em texto livre e "Valor" digitado, ou
// seja deixava cadastrar pelo celular do vendedor um pedido que a propria dash recusaria.
//
// Quem monta a lista e o SERVIDOR (GET /api/swweb/tratamentos), juntando o que ja vendeu com o
// catalogo cadastrado - a mesma dupla fonte da dash, numa conta so, pra nao existirem dois
// catalogos. Guardado em memoria por 10 minutos: o vendedor abre essa aba dezenas de vezes por dia
// e o catalogo muda uma vez por semana.
let tratCache = { t: 0, lista: [] }
ipcMain.handle('swp:tratamentos', async () => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.', offers: [] }
  if (tratCache.lista.length && Date.now() - tratCache.t < 600000) return { ok: true, offers: tratCache.lista }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/tratamentos' + comoNaUrl(),
      { headers: cabecalhos(), signal: AbortSignal.timeout(20000) })
    ajustaRelogio(r)
    if (!r.ok) return { ok: false, erro: 'a dash respondeu ' + r.status, offers: tratCache.lista }
    const d = await r.json()
    const lista = Array.isArray(d && d.offers) ? d.offers : []
    // SO GUARDA LISTA CHEIA. Guardar uma resposta vazia (dash engasgada, catalogo ainda carregando)
    // deixaria o vendedor dez minutos sem conseguir escolher tratamento nenhum.
    if (lista.length) tratCache = { t: Date.now(), lista }
    return { ok: true, offers: lista }
  } catch (_) {
    return { ok: false, erro: 'não deu pra falar com a dash', offers: tratCache.lista }
  }
})

// O COMPROVANTE. Na dash ele e OBRIGATORIO quando o pedido e na entrega (COD), e pedido sem anexo
// chega capenga na fila de Aceitacoes do Bruno.
//
// OS BYTES SOBEM DAQUI, nao da tela: o processo principal nao passa por CSP nem por CORS, e o
// arquivo vai DIRETO pro corpo da requisicao - sem base64, que incharia um video de 9 MB pra 12 e
// ainda passaria duas vezes pela memoria.
// ─── BUSCA DE CEP (16/10/2026) ───────────────────────────────────────────────────────────────
//
// GEMEO do axion-produtor/src/lib/cep.js: mexeu num, mexe no outro. Esta aqui, no processo
// principal, porque a pagina do painel roda com `default-src 'none'` e nao pode falar com a rede -
// e porque assim o cache vale pros N numeros abertos, em vez de um por janela.
//
// TRES FONTES EM PARALELO, e sao tres por medicao, nao por chute (06/10/2026, na dash):
//   BrasilAPI 128ms (agrega Correios, a mais completa) · OpenCEP 180ms · ViaCEP 472ms (a menos).
// O caso que decidiu: o CEP 99999-999 existe de verdade e a ViaCEP responde "erro" nele. Sozinha,
// ela reprovaria um pedido bom.
//
// FONTE FORA DO AR NUNCA VIRA "CEP INVALIDO": so e invalido quando TODAS as que responderam
// disseram que nao existe. Nao da pra reprovar o pedido de um cliente porque a internet de
// terceiro caiu.
const _cepCache = new Map()
const _cepLimpa = (r) => ({
  end: String(r.end || '').trim(), bairro: String(r.bairro || '').trim(),
  cidade: String(r.cidade || '').trim(), uf: String(r.uf || '').trim().toUpperCase().slice(0, 2),
})
const _cepNota = (d) => {
  if (!d || !d.cidade) return 0
  if (d.end && d.bairro) return 3
  if (d.end || d.bairro) return 2
  return 1
}
// O `fetch` AQUI E O DO NODE, DE PROPOSITO, e trocar por `net.fetch` quebra a busca inteira.
//
// O BUG QUE ISTO CONSERTA (17/10/2026): o Bruno digitava os oito digitos e o campo ficava girando
// pra sempre, sem endereco e sem erro. O `net.fetch` do Electron sai pela SESSAO PADRAO, e a sessao
// padrao deste app esta num buraco negro de proxy DE PROPOSITO (nenhuma pagina fala com a rede sem
// passar pelo proxy do numero), entao as tres bases de CEP morriam em ERR_PROXY e as tres viravam
// `falhou` - resultado identico ao de um CEP que ninguem respondeu, e a tela nao tinha o que dizer.
//
// O `fetch` global vem do undici do Node e nao passa por sessao nenhuma, que e o que se quer aqui:
// consultar CEP e assunto do APP, nao do numero do vendedor. As outras dez chamadas de rede deste
// arquivo ja usavam ele; esta era a unica fora do padrao.
//
// ARMADILHA IRMA, pra nao cair de novo: passar `{ session }` pro `net.fetch` NAO DA ERRO - a
// assinatura dele so tem `bypassCustomProtocolHandlers` e o campo e ignorado em silencio. Quem
// respeita sessao e `ses.fetch` (foi assim que a previa de midia foi consertada no mesmo dia).
async function _cepBusca(url, ms = 7000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) })
  return r
}
const _cepFontes = [
  async (c) => {
    const r = await _cepBusca('https://brasilapi.com.br/api/cep/v2/' + c)
    if (r.status === 404) return { naoAchou: true }
    if (!r.ok) return { falhou: true }
    const d = await r.json()
    // Quando as bases internas dela falham, ela responde 200 com um objeto de ERRO.
    if (d && d.name === 'CepPromiseError') return { naoAchou: true }
    return _cepLimpa({ end: d.street, bairro: d.neighborhood, cidade: d.city, uf: d.state })
  },
  async (c) => {
    const r = await _cepBusca('https://opencep.com/v1/' + c)
    if (r.status === 404) return { naoAchou: true }
    if (!r.ok) return { falhou: true }
    const d = await r.json()
    if (d && d.error) return { naoAchou: true }
    return _cepLimpa({ end: d.logradouro, bairro: d.bairro, cidade: d.localidade, uf: d.uf })
  },
  async (c) => {
    const r = await _cepBusca('https://viacep.com.br/ws/' + c + '/json/')
    if (!r.ok) return { falhou: true }
    const d = await r.json()
    if (d.erro) return { naoAchou: true }
    return _cepLimpa({ end: d.logradouro, bairro: d.bairro, cidade: d.localidade, uf: d.uf })
  },
]
async function buscaCep(cep) {
  const c = String(cep || '').replace(/\D/g, '')
  if (c.length !== 8) return { achou: false, invalido: false, dados: null, completo: false, respondeu: false }
  if (_cepCache.has(c)) return _cepCache.get(c)
  // CEP DO BRASIL COMECA EM 01000-000. Prefixo 00 nao existe, entao 00000-000 e digitacao e nao o
  // CEP geral de uma cidade - sem esta linha a regra do 000 abaixo o daria por valido.
  if (c.slice(0, 2) === '00') {
    const ruim = { achou: false, invalido: true, dados: null, completo: false, respondeu: true }
    _cepCache.set(c, ruim)
    return ruim
  }
  // CEP TERMINADO EM 000 e o CEP geral da cidade: SEMPRE considerado real. O que vem dele varia
  // (um traz rua, outro so bairro e cidade), entao quem decide o que travar na tela e o campo que
  // voltou preenchido, um por um, nunca o formato do CEP.
  const geral = c.endsWith('000')
  let melhor = null, naoAchou = 0, responderam = 0

  // CORRIDA, NAO Promise.all - identica a da dash (cep.js:102-119).
  //
  // O QUE O Promise.all CUSTAVA: ele so devolve quando as TRES acabam, entao quem mandava no tempo
  // era a ViaCEP, a mais lenta e a menos completa (medido na dash: BrasilAPI 128ms, OpenCEP 180ms,
  // ViaCEP 472ms). Se ela pendurasse, o campo girava os 7 segundos inteiros COM O ENDERECO CERTO JA
  // NA MEMORIA. Resposta completa encerra: esperar as outras pra chegar na mesma coisa e so espera.
  await new Promise((pronto) => {
    let faltam = _cepFontes.length
    let acabou = false
    const fim = () => { if (!acabou) { acabou = true; pronto() } }
    for (const fonte of _cepFontes) {
      fonte(c)
        .then((r) => {
          if (!r || r.falhou) return
          responderam += 1
          if (r.naoAchou) { naoAchou += 1; return }
          if (_cepNota(r) > _cepNota(melhor)) melhor = r
          if (_cepNota(melhor) === 3) fim()
        })
        .catch(() => { /* fonte fora do ar: as outras seguem */ })
        .finally(() => { if (--faltam === 0) fim() })
    }
  })

  const saida = {
    achou: !!melhor,
    // DUAS FONTES PRECISAM DIZER QUE NAO EXISTE, a regra da dash (cep.js:123-125). A regra antiga
    // daqui era "todas as que responderam disseram que nao", e com UMA respondendo (as outras duas
    // fora do ar) isso dava CEP INVALIDO: um 404 solto de uma base ruim barrava o pedido de um
    // cliente de verdade, e o vendedor nao tinha como cadastrar.
    invalido: !melhor && !geral && naoAchou >= 2,
    dados: melhor,
    completo: _cepNota(melhor) === 3,
    // ALGUMA BASE RESPONDEU? Sem este campo, "as bases disseram que nao tem" e "ninguem respondeu"
    // chegavam na tela como a mesma coisa (achou: false, invalido: false), e a tela so podia chutar
    // um dos dois recados. Medido em 17/10/2026: NENHUMA das tres bases conhece CEP terminado em
    // 000, nem 01000-000 nem 13000-000, entao esse caso acontece todo dia e nao e falha de rede.
    respondeu: responderam > 0,
  }
  // SO GUARDA O QUE DEU CERTO, tambem igual a dash (cep.js:126-131). Guardar a recusa junto
  // PRENDIA o pedido: o "tentar de novo" relia o cache e devolvia na hora a MESMA recusa, ou seja o
  // botao de tentar de novo nao tentava de novo. Recusa quase sempre e rede de terceiro oscilando,
  // que e exatamente o caso em que repetir resolve. (O prefixo 00 acima continua em cache: aquele e
  // decidido sem sair da maquina e nao muda nunca.)
  if (saida.achou) _cepCache.set(c, saida)
  return saida
}
// FIM DA BUSCA DE CEP. Esta linha e MARCA DE TESTE: o src/teste-cep.js recorta o bloco daqui pra
// cima e roda o codigo de verdade contra as bases. Nao apague.
// ─── fim-busca-cep ───────────────────────────────────────────────────────────────────────────
// O PRINT DA AREA DE TRANSFERENCIA (17/10/2026, pedido do Bruno). Depois que o cliente aceita o
// termo, o vendedor da um print e ele fica na area de transferencia; anexar sem salvar arquivo no PC
// e o caminho mais curto, e e o que a dash ja faz com Ctrl+V.
//
// LIDO AQUI E NAO NA PAGINA: o painel roda em file://, onde o `navigator.clipboard.read()` depende
// de permissao e falha calado. O `clipboard` do Electron le direto, sem pedir nada a ninguem.
ipcMain.handle('swp:cola-print', async () => {
  try {
    const img = clipboard.readImage()
    if (!img || img.isEmpty()) return { ok: false, vazio: true }
    const png = img.toPNG()
    if (!png || !png.length) return { ok: false, vazio: true }
    return { ok: true, bytes: new Uint8Array(png), mime: 'image/png', nome: 'print.png' }
  } catch (e) { anota('[colar] ' + (e && e.message)); return { ok: false, erro: String((e && e.message) || 'não li a área de transferência') } }
})

ipcMain.handle('swp:cep', async (_e, { cep }) => {
  try { return { ok: true, ...(await buscaCep(cep)) } }
  catch (e) { anota('[cep] ' + (e && e.message)); return { ok: false, achou: false, invalido: false, dados: null } }
})

// ABRE O DOCUMENTO NO PROGRAMA DO WINDOWS. A pagina manda so a CHAVE; quem monta o endereco e
// aqui, e a mesma conferencia do protocolo swmedia vale: chave que nao e de midia nao abre nada.
// Sem ela, um `shell.openExternal` com texto vindo da pagina abriria qualquer coisa.
// ABRE O DOCUMENTO DENTRO DO APP (17/10/2026). Antes ia pro navegador por `shell.openExternal`,
// e ele foi direto ao ponto: "gostaria de ver pelo proprio aplicativo". Mandar pro navegador tambem
// tirava o documento da sessao do painel - abria no Chrome do Windows, logado com outra conta, com
// a janela do app perdendo o foco no meio do atendimento.
//
// A janela e FILHA da janela do app e usa a particao do painel, que e onde o `swmedia://` existe e
// onde a saida e direta. O visualizador e o do proprio Chromium (ver `plugins: true` no painel).
let janelaDoc = null
ipcMain.handle('swp:abrir-midia', async (_e, { chave, titulo }) => {
  const k = String(chave || '')
  if (!/^m\/[A-Za-z0-9._-]+$/.test(k)) return { ok: false, erro: 'chave inválida' }
  const url = 'swmedia://arq/' + encodeURIComponent(k)
  try {
    // UMA JANELA SO, reaproveitada: abrir o mesmo certificado cinco vezes nao pode virar cinco
    // janelas empilhadas em cima do WhatsApp.
    if (janelaDoc && !janelaDoc.isDestroyed()) {
      janelaDoc.setTitle(String(titulo || 'Documento'))
      await janelaDoc.webContents.loadURL(url)
      janelaDoc.show(); janelaDoc.focus()
      return { ok: true }
    }
    const { BrowserWindow } = require('electron')
    janelaDoc = new BrowserWindow({
      width: 900, height: 860, parent: janela || undefined,
      title: String(titulo || 'Documento'),
      backgroundColor: '#0b0e14',
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:sw-painel',   // onde o swmedia existe
        plugins: true,                    // leitor de PDF do Chromium
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    janelaDoc.on('closed', () => { janelaDoc = null })
    // Nada de navegar pra fora daqui: a janela existe pra UM arquivo nosso.
    janelaDoc.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    janelaDoc.webContents.on('will-navigate', (ev, alvo) => { if (!String(alvo).startsWith('swmedia://')) ev.preventDefault() })
    await janelaDoc.webContents.loadURL(url)
    return { ok: true }
  } catch (e) {
    anota('[midia] nao abri ' + k + ': ' + (e && e.message))
    // RESERVA: se o leitor embutido falhar, melhor abrir no navegador do que nao abrir nada.
    try {
      const base = (roteiro && roteiro.mediaBase) || (String(config.apiBase).replace(/\/+$/, '') + '/api/salechat/media/')
      await shell.openExternal(base + k)
      return { ok: true, fora: true }
    } catch (_) { return { ok: false, erro: String((e && e.message) || 'não abriu') } }
  }
})

ipcMain.handle('swp:comprovante', async (_e, { nome, mime, bytes, lead }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  const tipo = String(mime || '').split(';')[0].trim().toLowerCase()
  if (!/^(image|audio|video)\//.test(tipo)) return { ok: false, erro: 'Só imagem, áudio ou vídeo.' }
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || [])
  if (!buf.length) return { ok: false, erro: 'O arquivo veio vazio.' }
  // O teto e o mesmo do servidor (95 MB). Recusar aqui poupa subir 90 MB pra levar erro no fim.
  if (buf.length > 95 * 1024 * 1024) {
    return { ok: false, erro: 'Arquivo de ' + Math.round(buf.length / 1048576) + ' MB. O limite é 95 MB.' }
  }
  const qs = new URLSearchParams({ nome: String(nome || 'comprovante'), lead: String(lead || 'sem') })
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/comprovante?' + qs.toString(), {
      method: 'POST',
      headers: { 'content-type': tipo, Authorization: 'Bearer ' + config.token, 'x-sw-maquina': maquinaId() },
      body: buf,
      // Video de 9 MB numa subida de vendedor pode levar minutos. 5 minutos e folgado e ainda solta
      // conexao meia-aberta, que e o que o prazo existe pra pegar.
      signal: AbortSignal.timeout(300000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('a dash respondeu ' + r.status) }
    return { ok: true, url: (d && d.url) || '', mime: (d && d.mime) || tipo }
  } catch (_) {
    return { ok: false, erro: 'não deu pra subir o comprovante' }
  }
})

// FUNIL JA DISPARADO PRO LEAD (18/10/2026). Leitura e carimbo, os dois por telefone.
ipcMain.handle('swp:funis-feitos', async (_e, { fone }) => {
  if (!config.token) return { ok: false, feitos: [] }
  const q = String(fone || '').replace(/\D/g, '')
  if (q.length < 8) return { ok: true, feitos: [] }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/funis-feitos?fone=' + encodeURIComponent(q),
      { headers: cabecalhos(), signal: AbortSignal.timeout(12000) })
    ajustaRelogio(r)
    if (!r.ok) return { ok: false, feitos: [] }
    const d = await r.json()
    return { ok: true, feitos: (d && d.feitos) || [] }
  } catch (_) { return { ok: false, feitos: [] } }
})
ipcMain.handle('swp:funil-feito', async (_e, { fone, seq }) => {
  if (!config.token) return { ok: false }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/funil-feito', {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify({ fone, seq }), signal: AbortSignal.timeout(12000),
    })
    ajustaRelogio(r)
    return { ok: r.ok }
  } catch (_) { return { ok: false } }
})

// A CONVERSA ABERTA PASSA A CONTAR COMO LIDA NA DASH (19/10/2026, item 5 da lista do Bruno).
//
// O vendedor le a mensagem AQUI DENTRO, no WhatsApp de verdade, e a dash nunca ficava sabendo: o app
// nao chamava /api/wa/chat/read em lugar nenhum do projeto, e o `wa_chats.unread` so crescia. Medido
// em producao em 19/10/2026, antes deste conserto: 3.487 conversas com nao lida pendente, 10.037
// somadas, a pior com 245 e 400 paradas assim ha mais de um mes. Com esse numero, o filtro
// "Nao lidas" da dash vira ruido e o contador do topo mente.
//
// Silencioso de proposito: contador atrasado e incomodo, erro na cara do vendedor no meio do
// atendimento e pior. Quem decide se pode marcar e o worker, que confere o dono da conversa.
ipcMain.handle('swp:marcar-lida', async (_e, { phone }) => {
  if (!config.token) return { ok: false }
  const f = String(phone || '').replace(/\D/g, '')
  if (!f) return { ok: false }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/wa/chat/read', {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify({ phone: f }), signal: AbortSignal.timeout(12000),
    })
    ajustaRelogio(r)
    return { ok: r.ok }
  } catch (_) { return { ok: false } }
})

ipcMain.handle('swp:rascunhos', async (_e, { phone }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.', rascunhos: [] }
  try {
    const q = String(phone || '').replace(/\D/g, '')
    // SEM `como` AQUI (18/10/2026). O GET mandava o preview e o POST nao manda (nem poderia): o
    // rascunho era GRAVADO no diretor e BUSCADO no vendedor, entao quem estivesse em "ver como"
    // gravava e nunca mais achava. O worker so aceita preview em GET/HEAD, e esta e a unica rota em
    // que isso vira divergencia de dono. Rascunho e do PROPRIO usuario, sempre.
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/rascunhos'
      + (q.length >= 8 ? '?phone=' + encodeURIComponent(q) : ''),
      { headers: cabecalhos(), signal: AbortSignal.timeout(15000) })
    ajustaRelogio(r)
    if (!r.ok) return { ok: false, erro: 'a dash respondeu ' + r.status, rascunhos: [] }
    const d = await r.json()
    return { ok: true, rascunhos: (d && d.rascunhos) || [] }
  } catch (_) { return { ok: false, erro: 'não deu pra falar com a dash', rascunhos: [] } }
})

ipcMain.handle('swp:rascunho-salvar', async (_e, { id, phone, dados, apagar }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/rascunho', {
      method: 'POST', headers: cabecalhos(),
      body: JSON.stringify(apagar ? { id, apagar: true } : { id, phone, dados }),
      signal: AbortSignal.timeout(15000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('a dash respondeu ' + r.status) }
    return { ok: true, id: (d && d.id) || id }
  } catch (_) { return { ok: false, erro: 'não deu pra falar com a dash' } }
})

ipcMain.handle('swp:lead', async (_e, { phone }) => {
  const fone = String(phone || '').replace(/\D/g, '')
  if (fone.length < 8) return { ok: true, achou: false }
  if (!config.token) return { ok: false, erro: 'entre de novo na dash' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/lead?phone=' + encodeURIComponent(fone)
      + (comoId ? '&como=' + encodeURIComponent(comoId) : ''),
      { headers: { Authorization: 'Bearer ' + config.token }, signal: AbortSignal.timeout(15000) })
    ajustaRelogio(r)
    if (r.status === 401 || r.status === 403) return { ok: false, erro: 'entre de novo na dash' }
    if (!r.ok) return { ok: false, erro: 'a dash respondeu ' + r.status }
    return await r.json()
  } catch (_) { return { ok: false, erro: 'não deu pra falar com a dash' } }
})

ipcMain.on('swp:captura', (_e, dados) => {
  const evs = (dados && Array.isArray(dados.eventos)) ? dados.eventos : []
  if (!evs.length) return
  // A pagina daquele numero esta ouvindo (ver CAPTURA_ESPERA_MS).
  try { const nkCap = nkDaPagina(_e.sender.id); if (nkCap) capturaVistaEm.set(nkCap, Date.now()) } catch (_) { /* ok */ }
  for (const ev of evs) {
    // `velha` E CARIMBADO AQUI, com o relogio corrigido pelo servidor. Ver desvioRelogio.
    if (ev && typeof ev === 'object') { ev.velha = ehVelha(ev.ts); if (!ev.__em) ev.__em = Date.now() }
    // ANOTA QUEM SAIU CIFRADO pra colheita poder trazer a versao legivel depois (ver `cifradas`).
    if (ev && ev.msgId && ev.type === 'ciphertext') { cifradas.add(String(ev.msgId)); entreguesSujo = true }
    if (ev && ev.msgId && ev.type && ev.type !== 'ciphertext') cifradas.delete(String(ev.msgId))
    filaCaptura.push(ev)
  }
  // TETO EM BYTES, nao em eventos. Primeiro larga os ANEXOS mais antigos (a mensagem fica), e so
  // se ainda assim nao couber e que evento inteiro e descartado.
  let peso = pesoDaFila()
  if (peso > TETO_FILA_BYTES) {
    let semAnexo = 0
    for (const ev of filaCaptura) {
      if (peso <= TETO_FILA_BYTES) break
      if (!ev || !ev.mediaB64) continue
      peso -= String(ev.mediaB64).length
      delete ev.mediaB64
      delete ev.mediaMime
      semAnexo++
    }
    if (semAnexo) console.error('[captura] fila cheia: ' + semAnexo + ' anexo(s) antigo(s) descartado(s), as mensagens ficaram')
  }
  // Teto de seguranca final: segura as ultimas 5 mil e descarta as mais velhas, em vez de estourar
  // a memoria do vendedor.
  if (filaCaptura.length > 5000) {
    const perdidas = filaCaptura.length - 5000
    filaCaptura.splice(0, perdidas)
    console.error('[captura] fila cheia: ' + perdidas + ' mensagem(ns) antiga(s) descartada(s)')
  }
  filaSuja = true
  avisaCasca('sw:fila', { n: filaCaptura.length })
  if (filaCaptura.length >= 50) drenaCaptura()
})

// LIGA E DESLIGA A CHEGADA DE LEAD naquele numero.
//
// Vai pela MESMA rota que a Contingencia usa (POST /api/pressel/num), nao por um caminho novo: a
// roleta ja derrubou a operacao antes e nao e lugar pra ter duas implementacoes. O `at` sai da
// lista que o servidor mandou, e o servidor confere de novo que o numero e daquele vendedor.
ipcMain.handle('sw:roleta', async (_e, { nk, on }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo.' }
  const n = (config.numeros || []).find((x) => numKey(x.numero) === String(nk))
  if (!n || !n.at) return { ok: false, erro: 'Número não encontrado na lista.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/pressel/num', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
      body: JSON.stringify({ at: n.at, num: n.numero, on: !!on }),
    })
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('A dash respondeu ' + r.status) }
    // O INTERRUPTOR e o que mudou; o `roleta` (recebe agora) depende tambem da conexao e quem decide e
    // a proxima leitura. Ligar apaga o "desligado ate a meia-noite", igual o servidor.
    n.ligado = !!on
    if (on) n.volta = ''
    else n.roleta = false
    gravarConfig()
    // Puxa a lista de novo pra pegar o estado de verdade (e o placar de leads).
    buscaNumeros().catch(() => {})
    return { ok: true, on: !!on }
  } catch (e) {
    return { ok: false, erro: 'Não deu pra falar com a dash.' }
  }
})

// O TETO DE LEADS DO DIA daquele numero (28/10/2026, pedido do Bruno: "eu gostaria que fosse
// possivel mexer dentro do SellWave Web, clicando ali no limite"). Antes so dava pela area de
// Pressels da dash, e so pra ele.
//
// Vai pela rota PROPRIA (POST /api/chip/limite) e nao pelo /api/chip/save, que e do diretor e
// aceita qualquer campo do chip: a rota nova mexe em UM campo, e e por isso que o VENDEDOR pode
// chamar ela. Quem confere de quem e o numero continua sendo o servidor, pelo `at` do chip no
// banco - o que o app manda aqui e so QUAL numero.
ipcMain.handle('sw:limite', async (_e, { nk, lim }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo.' }
  const n = (config.numeros || []).find((x) => numKey(x.numero) === String(nk))
  if (!n) return { ok: false, erro: 'Número não encontrado na lista.' }
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/chip/limite', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token },
      body: JSON.stringify({ num: n.numero, lim: Math.max(0, Number(lim) || 0) }),
    })
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('A dash respondeu ' + r.status) }
    // O VALOR QUE VALE E O QUE O SERVIDOR DEVOLVEU, nao o que a tela pediu: ele corta no teto de
    // 100, e guardar aqui o 150 que a pessoa digitou faria a linha mostrar 150 ate a proxima
    // leitura e depois "voltar sozinha" pra 100, que se le como clique que nao pegou.
    const salvo = Math.max(0, Number(d && d.lim) || 0)
    n.lim_dia = salvo
    gravarConfig()
    // Puxa a lista de novo pra pegar a fila refeita (mudar um teto muda a vez dos outros).
    buscaNumeros().catch(() => {})
    return { ok: true, lim: salvo }
  } catch (e) {
    return { ok: false, erro: 'Não deu pra falar com a dash.' }
  }
})

// NUMEROS ABERTOS AO MESMO TEMPO (31/10/2026): da OPERACAO, nao desta maquina. Quem muda e a
// direcao, e o valor vai pro servidor (POST /api/swweb/config) e chega em todo app da equipe na
// leitura seguinte da lista. So grava aqui o que o servidor confirmou: guardar o pedido antes faria
// esta tela mostrar um teto que os outros computadores nao tem.
ipcMain.handle('sw:teto', async (_e, { maxAbertos }) => {
  const atual = Number(config.maxAbertos) || 6
  if (!config.direcao) return { ok: false, erro: 'Quem define é a direção.', maxAbertos: atual }
  if (!config.token) return { ok: false, erro: 'Entre de novo.', maxAbertos: atual }
  const n = Math.max(1, Math.min(20, Number(maxAbertos) || 6))
  try {
    const r = await fetch(String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.token, 'x-sw-maquina': maquinaId() },
      body: JSON.stringify({ maxAbertos: n }),
      signal: AbortSignal.timeout(15000),
    })
    const d = await r.json().catch(() => null)
    if (!r.ok || !d || !d.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('A dash respondeu ' + r.status), maxAbertos: atual }
    config.maxAbertos = Math.max(1, Math.min(20, Number(d.maxAbertos) || n))
    gravarConfig()
    hibernaSePrecisar()
    return { ok: true, maxAbertos: config.maxAbertos }
  } catch (e) {
    return { ok: false, erro: 'Não deu pra falar com a dash.', maxAbertos: atual }
  }
})

ipcMain.handle('sw:abrirLog', () => { try { shell.showItemInFolder(ARQ_LOG()) } catch (_) { /* ok */ } return { ok: true } })
// ABRE O INSTALADOR NO NAVEGADOR. O arquivo tem 111 MB: baixar por dentro do app seria uma barra
// de progresso nova pra manter e nenhuma vantagem. O navegador ja sabe fazer isso, e a rota e
// publica de proposito (um <a href> nao manda Authorization).
ipcMain.handle('sw:uso-soltar', async (_e, { nk }) => { await soltaUso(numKey(nk)); return { ok: true } })
// COPIAR (24/10/2026): o telefone do lead no CRM. Pelo processo principal, que nao depende de a casca
// estar em foco nem da permissao de area de transferencia da pagina.
ipcMain.handle('sw:copiar', (_e, { texto }) => {
  try { clipboard.writeText(String(texto || '').slice(0, 200)); return { ok: true } } catch (_) { return { ok: false } }
})
// FECHAR NO COMPUTADOR DE QUEM ESTA COM O NUMERO (24/10/2026, pedido do Bruno: "eu sou o responsavel
// por reconectar o WhatsApp, entao eu tenho que ter essa autonomia"). E o mesmo "liberar a forca" que a
// tela Ferramentas > SellWave Web da dash ja faz (soltar + forcar no /api/swweb/uso, so a direcao): o
// servidor apaga o aluguel e poe a maquina dele em quarentena por 3 min, e o app dele fecha o numero
// na renovacao seguinte (ate 45 s, ver perdeuONumero). A casca espera esse tempo antes de abrir aqui,
// pra nao ficar o mesmo WhatsApp aberto em dois computadores.
ipcMain.handle('sw:uso-forcar', async (_e, { nk }) => {
  if (!config.token) return { ok: false, erro: 'Entre de novo na dash.' }
  if (!config.direcao || comoId) return { ok: false, erro: 'Só a direção fecha número no computador de outra pessoa.' }
  const chave = numKey(nk)
  if (!chave) return { ok: false, erro: 'Número inválido.' }
  try {
    const r = await fetch(baseApi() + '/api/swweb/uso', {
      method: 'POST', headers: cabecalhos(), body: JSON.stringify({ nk: chave, soltar: true, forcar: true }), signal: AbortSignal.timeout(15000),
    })
    ajustaRelogio(r)
    const d = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, erro: (d && (d.error || d.erro)) || ('A dash respondeu ' + r.status + '.') }
    anota('[uso] ' + chave + ' fechado a forca no computador de ' + ((d && d.estava) || '?') + ' pela direcao')
    return { ok: true, soltou: !!(d && d.soltou), jaLivre: !!(d && d.jaLivre), estava: String((d && d.estava) || '') }
  } catch (_) { return { ok: false, erro: 'Não deu pra falar com a dash.' } }
})

ipcMain.handle('sw:abrirInstalador', () => {
  const url = urlInstalador || (String(config.apiBase).replace(/\/+$/, '') + '/api/swweb/instalador' + (NO_MAC ? '-mac' : ''))
  try { shell.openExternal(url) } catch (_) { /* ok */ }
  return { ok: true }
})

// O RECARREGAR DA BARRA tambem tira o Service Worker antes (ver tiraServiceWorker): e o botao que a
// pessoa aperta justamente quando a tela ficou branca, e recarregar com ele no meio repetia o branco.
ipcMain.handle('sw:recarregar', async (_e, { nk }) => {
  const s = abertos.get(nk)
  if (!s) return { ok: true }
  await tiraServiceWorker(nk, 'recarregar')
  if (abertos.get(nk) === s && !s.view.webContents.isDestroyed()) s.view.webContents.reload()
  return { ok: true }
})

// ──────────────────────────────────────────────────────────────────────────────────────────────
// 9) Ligar

app.whenReady().then(() => {
  lerConfig()
  // O AVISO DO WINDOWS (o lembrete de retorno do cobrador, 31/10/2026) so aparece com a identidade do
  // app igual a do atalho que o instalador cria, que e o appId do package.json.
  try { if (process.platform === 'win32') app.setAppUserModelId('br.com.sellwave.web') } catch (_) { /* sem ela o aviso so nao aparece */ }
  if (NO_MAC) {
    // O MENU DO MAC (04/11/2026). Sem menu de Editar, Cmd+C e Cmd+V NAO funcionam em app Electron no
    // Mac: e o menu que da os atalhos. O padrao do Electron resolve isso mas traz o Cmd+W "fechar
    // janela" (que aqui fecharia o app inteiro, quando no app o Cmd+W fecha o numero ativo), o
    // recarregar e o zoom. Este tem so o que o cobrador usa.
    try {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { label: app.name, submenu: [
          { role: 'about', label: 'Sobre o SellWave Web' },
          { type: 'separator' },
          { role: 'hide', label: 'Ocultar o SellWave Web' },
          { role: 'hideOthers', label: 'Ocultar os outros' },
          { role: 'unhide', label: 'Mostrar tudo' },
          { type: 'separator' },
          { role: 'quit', label: 'Sair do SellWave Web' },
        ] },
        { label: 'Editar', submenu: [
          { role: 'undo', label: 'Desfazer' },
          { role: 'redo', label: 'Refazer' },
          { type: 'separator' },
          { role: 'cut', label: 'Recortar' },
          { role: 'copy', label: 'Copiar' },
          { role: 'paste', label: 'Colar' },
          { role: 'selectAll', label: 'Selecionar tudo' },
        ] },
        { label: 'Janela', submenu: [
          { role: 'minimize', label: 'Minimizar' },
          { role: 'zoom', label: 'Ampliar janela' },
          { type: 'separator' },
          { role: 'front', label: 'Trazer tudo para a frente' },
        ] },
      ]))
    } catch (_) { /* sem menu proprio fica o padrao do Electron */ }
    // O MAC COCHILA APP ESCONDIDO ("App Nap"): janela atras de outra ou minimizada passa a ter os
    // relogios esticados pelo sistema, e e com relogio que a captura, a renovacao do aluguel (45 s) e
    // a varredura das nao lidas andam. Este pedido tira o app do cochilo; a tela ainda apaga normal.
    try { powerSaveBlocker.start('prevent-app-suspension') } catch (_) { /* ok */ }
  }
  // Antes de qualquer sessao subir: e o unico momento em que nenhuma particao esta presa.
  try { limpaParticoesVelhas() } catch (e) { anota('[nuvem] limpeza das particoes velhas falhou: ' + ((e && e.message) || e)) }

  // Resolve swmedia://arq/<chave> buscando no mesmo endereco publico que o envio usa.
  //
  // NA SESSAO DO PAINEL, E ISSO E O CONSERTO (17/10/2026). A versao anterior registrava com
  // `protocol.handle(...)` do modulo, que vale pra SESSAO PADRAO - e o painel nao roda nela, roda
  // em `persist:sw-painel`. Resultado: o pedido `swmedia://` do painel nao achava handler nenhum e
  // morria antes de chegar aqui. O vendedor via a foto quebrada, o audio em 0:00 e o video preto, e
  // nada aparecia no log, porque este bloco nunca executava.
  //
  // O TESTE QUE NAO PEGOU ensina mais que o bug: o handler foi provado chamando ele direto, com a
  // midia de verdade, e passou - imagem 200, video 206, audio 200. So que o que estava quebrado nao
  // era o handler, era quem chega nele. Teste de midia tem que RENDERIZAR na particao de verdade.
  //
  // E O `fetch` TAMBEM E DAQUI, pela mesma razao: `net.fetch` sai pela sessao padrao, que esta no
  // buraco negro de proxy de proposito (socks5://127.0.0.1:1, pra nada vazar por engano). Buscar
  // por ali nunca chegaria na API. A sessao do painel esta em `direct`, que e o certo pra ela: a
  // midia e NOSSA, nao e trafego do numero do cliente, e nao pode sair pelo proxy dele.
  try {
    const sesPainel = session.fromPartition('persist:sw-painel')
    sesPainel.protocol.handle('swmedia', async (req) => {
      try {
        const u = new URL(req.url)
        const chave = decodeURIComponent(u.pathname.replace(/^\//, ''))
        // So chave de midia. Sem esta linha, qualquer caminho vira um proxy aberto pra API inteira.
        if (!chave || !/^m\/[A-Za-z0-9._-]+$/.test(chave)) return new Response('', { status: 404 })
        const base = (roteiro && roteiro.mediaBase) || (String(config.apiBase).replace(/\/+$/, '') + '/api/salechat/media/')
        const cab = {}
        const range = req.headers.get('range')
        if (range) cab.range = range            // sem isto o video nao deixa arrastar a barra
        // `sesPainel.fetch`, NAO `net.fetch`: o net.fetch nao aceita sessao (a assinatura dele so
        // tem `bypassCustomProtocolHandlers`) e sai SEMPRE pela padrao, que e o buraco negro. Passar
        // { session } pra ele nao da erro, so e ignorado em silencio - foi assim que a primeira
        // metade deste conserto pareceu funcionar e nao funcionou.
        // bypass ligado: a busca e https e nao pode reentrar no proprio handler.
        return await sesPainel.fetch(base + chave, { headers: cab, bypassCustomProtocolHandlers: true })
      } catch (e) {
        anota('[midia] ' + (e && e.message))
        return new Response('', { status: 502 })
      }
    })
  } catch (e) { anota('[midia] nao registrei o swmedia: ' + (e && e.message)) }
  // O MICROFONE DO PAINEL (05/11/2026): o vendedor grava o audio do item novo ali mesmo. So audio,
  // nunca camera. O resto continua como sempre foi (sem handler o Electron libera tudo, e o painel
  // e um arquivo nosso). No Mac o sistema tambem precisa deixar, igual ao do WhatsApp.
  try {
    session.fromPartition('persist:sw-painel').setPermissionRequestHandler((_wc, permissao, callback, detalhes) => {
      if (permissao !== 'media') { callback(true); return }
      const tipos = (detalhes && detalhes.mediaTypes) || []
      if (tipos.includes('video')) { callback(false); return }
      if (NO_MAC) {
        let st = ''
        try { st = systemPreferences.getMediaAccessStatus('microphone') } catch (_) { st = '' }
        if (st !== 'granted') {
          systemPreferences.askForMediaAccess('microphone').then((ok) => callback(!!ok)).catch(() => callback(false))
          return
        }
      }
      callback(true)
    })
  } catch (e) { anota('[painel] microfone: ' + (e && e.message)) }
  painelLigado = config.painelLigado !== false
  leFila()
  carregaEntregues()

  // EM SEGUNDO PLANO, SEMPRE. Nenhuma das duas segura o boot: sem internet o app abre igual, com a
  // copia do instalador e sem aviso de versao. Esperar rede pra abrir seria trocar "painel da
  // semana passada" por "o app nao abre", que e pior.
  ligaAtualizador()
  setTimeout(() => { confereVersao(); atualizaAgente() }, 3000)
  setInterval(() => { confereVersao(); atualizaAgente() }, 6 * 60 * 60 * 1000)

  // A sessao PADRAO tambem vai pro buraco negro. Assim, qualquer parte do app que esqueca de usar
  // a particao certa FALHA em vez de vazar o IP real da maquina.
  try {
    session.defaultSession.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1' })
  } catch (_) { /* ok */ }

  // MODO DE TESTE NAO ABRE JANELA NA TELA (16/10/2026). O autoteste e o modo foto rodam o app de
  // verdade, e cada rodada piscava uma janela no monitor de quem estiver usando o computador.
  // O ICONE DA JANELA. No app instalado quem manda e o icone do executavel (electron-builder, ver
  // build/icon.ico e o src/icone.js que gera ele); isto aqui e pro `npm start`, que senao abre com
  // o atomo do Electron. Caminho relativo ao src/, e se o arquivo nao existir o Electron ignora.
  janela = new BaseWindow({
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    // 1180 = barra (268) + painel (316) + 596 pro WhatsApp. Medido: abaixo disso a tela de entrar
    // da Meta corta na direita e o vendedor nao ve o QR inteiro.
    width: 1440, height: 920, minWidth: 1180, minHeight: 680,
    title: 'SellWave Web',
    backgroundColor: '#0b0e14',
    autoHideMenuBar: true,
    // O modo FOTO precisa da janela desenhando (capturePage nao funciona em janela escondida),
    // entao so o autoteste roda invisivel. Quem mexer aqui: ver o comentario em foto.js.
    show: process.env.SW_SMOKE !== '1',
  })

  // A casca usa a sessao PROPRIA dela (nao a default, que esta no buraco negro) e fala com a dash
  // pelo processo principal, nunca direto.
  casca = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'persist:sw-casca',
    },
  })
  session.fromPartition('persist:sw-casca').setProxy({ mode: 'direct' })
  travaZoom(casca.webContents)
  janela.contentView.addChildView(casca)
  casca.webContents.loadFile(path.join(__dirname, 'ui', 'index.html'))

  // O PAINEL DE VENDA. Uma view so, reaproveitada por todos os numeros: ela nao guarda estado do
  // WhatsApp, so pergunta pro numero que esta na tela. Fica escondida ate ter numero aberto.
  painel = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-painel.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // LIGA O VISUALIZADOR DE PDF do proprio Chromium (17/10/2026, pedido do Bruno: "o documento
      // nao abre, fica so um link pra ver no navegador, eu gostaria de ver pelo proprio
      // aplicativo"). Sem isto, PDF em iframe vira download em vez de pagina.
      // Nao e NPAPI nem Flash: no Chromium de hoje `plugins` liga o leitor de PDF e mais nada.
      plugins: true,
      partition: 'persist:sw-painel',
    },
  })
  session.fromPartition('persist:sw-painel').setProxy({ mode: 'direct' })
  travaZoom(painel.webContents)
  painel.setVisible(false)
  janela.contentView.addChildView(painel)
  painel.webContents.loadFile(path.join(__dirname, 'ui', 'painel.html'))

  reposiciona()

  janela.on('resize', reposiciona)
  for (const ev of ['restore', 'show', 'maximize', 'unmaximize']) janela.on(ev, () => acordaJanela(null))
  janela.on('closed', () => { janela = null })
  // FECHAR NO X ESPERA A NUVEM (ver saiGuardando). Em teste nao: o autoteste fecha o app sozinho.
  janela.on('close', (e) => {
    if (saindoDeVez || EH_TESTE || !config.token || !(abertos.size || despedidas.size)) return
    e.preventDefault()
    saiGuardando().catch(() => { try { app.exit(0) } catch (_) { /* ok */ } })
  })
  // DESLIGAR O WINDOWS COM NUMERO ABERTO (19/10/2026, pedido do Bruno: "contramedidas pra nao perder
  // sessao"). O Windows pergunta antes de encerrar a sessao; segurar aqui faz ele mostrar "o SellWave
  // Web esta impedindo o desligamento" enquanto a nuvem recebe, e o app sai sozinho quando termina.
  // Quem clicar em "Desligar mesmo assim" ganha: queda de luz e desligar a forca nao tem como salvar.
  janela.on('query-session-end', (e) => {
    if (saindoDeVez || EH_TESTE || !config.token || !(abertos.size || despedidas.size)) return
    e.preventDefault()
    anota('[nuvem] o Windows vai encerrar: salvando ' + (abertos.size + despedidas.size) + ' numero(s) antes')
    saiGuardando().catch(() => { try { app.exit(0) } catch (_) { /* ok */ } })
  })
  // TAMPA FECHANDO (suspensao). Nao da tempo de subir nada - a rede cai em segundos -, mas da pra
  // garantir que o disco desta maquina tem tudo: ao voltar, o numero continua de onde parou, e ao
  // fechar ele sobe normalmente.
  try {
    powerMonitor.on('suspend', () => {
      anota('[nuvem] o computador vai suspender: gravando ' + abertos.size + ' sessao(oes) no disco')
      for (const nk of abertos.keys()) salvaSessao(particaoDe(nk))
    })
  } catch (_) { /* sem powerMonitor o app funciona igual */ }

  if (process.argv.includes('--dev')) casca.webContents.openDevTools({ mode: 'detach' })

  // AUTOTESTE (SW_SMOKE=1). Nao entra no app empacotado: so roda quando a variavel esta setada.
  // Existe porque as armadilhas deste projeto falham EM SILENCIO (ver src/smoke.js).
  // FOTO DAS TELAS (SW_FOTO=1), pra conferir o visual sem abrir na mao.
  if (process.env.SW_FOTO === '1') {
    const injeta = async (wc) => {
      try {
        const motor = await pegaMotor()
        if (motor) await wc.executeJavaScript(motor, true)
        await wc.executeJavaScript(fs.readFileSync(CAMINHO_AGENTE, 'utf8'), true)
        await new Promise((r) => setTimeout(r, 1500))
      } catch (e) { console.error('[foto] injecao falhou: ' + ((e && e.message) || e)) }
    }
    casca.webContents.once('did-finish-load', () => {
      setTimeout(() => require('./foto').rodar({ casca, injeta }), 1200)
    })
  }

  // TESTE DE PONTA A PONTA DA JANELA PROPRIA (SW_JANELA=1). Roda no app DE VERDADE e so finge a
  // pagina da view, que carrega HTML local em vez do WhatsApp Web: sem isso o teste precisaria de
  // chip, proxy e rede, e passaria a medir a internet. Ele ABRE JANELA na tela de proposito -
  // janela escondida nao desenha, e o que esta sendo conferido e quem desenha onde.
  if (process.env.SW_JANELA === '1') {
    casca.webContents.once('did-finish-load', () => {
      setTimeout(() => require('./teste-destaque').rodar({
        janela, abertos, destacados, destaca, devolve, mostra, escondeTodos,
        nkDoPainel, fechaNumero, particaoDe, candidatosHibernacao, vigiaBranco,
      }).catch((e) => { console.log('ESTOUROU: ' + ((e && e.stack) || e)); app.exit(1) }), 1200)
    })
  }

  if (process.env.SW_SMOKE === '1') {
    // As duas funcoes do caminho REAL do proxy vao junto, pro autoteste exercitar o mesmo
    // codigo que o app usa (incluindo a autenticacao pelo evento app.on('login')).
    // `injeta` deixa o autoteste exercitar o MESMO caminho de injecao que o app usa de verdade.
    const injeta = async (wc) => {
      const out = { wpp: false, agente: false, estado: null, wppErro: '', painelErro: '' }
      try {
        const motor = await pegaMotor()
        if (!motor) { out.wppErro = 'nao baixei o motor'; return out }
        await wc.executeJavaScript(motor, true)
        out.wpp = !!(await wc.executeJavaScript('typeof window.WPP !== "undefined"'))
      } catch (e) { out.wppErro = String((e && e.message) || e).slice(0, 110) }
      try {
        await wc.executeJavaScript(fs.readFileSync(CAMINHO_AGENTE, 'utf8'), true)
        await new Promise((r) => setTimeout(r, 1200))
        out.agente = !!(await wc.executeJavaScript('typeof window.__swEstado === "function" && typeof window.__swManda === "function" && typeof window.__swIndica === "function"'))
        // a varredura das nao lidas (agente.js) usa estas duas do motor: sem elas ela fica muda
        out.varredura = !!(await wc.executeJavaScript('!!(window.WPP && window.WPP.chat && typeof window.WPP.chat.list === "function" && typeof window.WPP.chat.getMessages === "function")'))
        out.estado = await wc.executeJavaScript('window.__swEstado ? window.__swEstado() : null')
      } catch (e) { out.painelErro = String((e && e.message) || e).slice(0, 110) }
      return out
    }
    const ctx = { cascaOk: false, cascaErro: '', temBarra: false, textoBarra: '', modal: '', aplicaProxy, testaSaida, particaoDe, injeta, tiraServiceWorker }
    // O PAINEL SEM NUMERO ABERTO (13/11/2026): a geometria de verdade, com a casca de verdade. Finge
    // so quem entrou (vendedor, depois direcao) e pede pra casca desenhar as telas dela; quem decide se
    // o painel aparece e o codigo do app. Devolve tudo como estava.
    ctx.painelSemNumero = async () => {
      const js = (c) => casca.webContents.executeJavaScript(c, true)
      const ve = async () => {
        await new Promise((r) => setTimeout(r, 300))
        const b = janela.getContentBounds(), a = areaConteudo(null, true)
        let visivel = null
        try { visivel = painel.getVisible() } catch (_) { visivel = null }
        return { tem: temPainel(), reserva: b.width - (a.x + a.width), visivel, painelX: painel.getBounds().x, largura: b.width,
          classe: await js('document.body.classList.contains("painel-solto")'), recuo: await js('getComputedStyle(document.getElementById("palco")).paddingRight') }
      }
      const guarda = { token: config.token, dir: direcaoReal, solto: painelSolto }
      const out = {}
      try {
        config.token = 'autoteste'
        direcaoReal = false
        await js('telaVazia()'); out.vendedor = await ve()
        direcaoReal = true; reposiciona(); out.direcao = await ve()
        // o painel de verdade, lendo o estado de verdade: depois de um pulso (1,5 s) ele sabe que nao ha
        // numero aberto e que quem esta no app e a direcao
        await new Promise((r) => setTimeout(r, 2300))
        out.painel = await painel.webContents.executeJavaScript('({ lead: document.getElementById("lead").textContent, rod: document.getElementById("rod").textContent, auto: !document.getElementById("aba-auto").hidden, fechar: getComputedStyle(document.getElementById("fechar")).display })', true)
        if (process.env.SW_SMOKE_FOTOS) {
          for (const [nome, v] of [['casca-direcao', casca], ['painel-direcao', painel]]) {
            try { fs.writeFileSync(path.join(process.env.SW_SMOKE_FOTOS, nome + '.png'), (await v.webContents.capturePage()).toPNG()) } catch (_) { /* foto e conforto */ }
          }
        }
        await js('document.getElementById("ajustes").click()'); out.modal = await ve()
        await js('document.onkeydown({ key: "Escape" })'); out.fechou = await ve()
        config.token = ''; reposiciona(); out.semConta = await ve()
      } catch (e) { out.erro = String((e && e.message) || e).slice(0, 160) } finally {
        config.token = guarda.token; direcaoReal = guarda.dir; painelSolto = guarda.solto
        try { await js('telaLogin()') } catch (_) { /* a casca volta pra tela de entrar na proxima leitura */ }
        reposiciona()
      }
      return out
    }
    casca.webContents.once('did-finish-load', async () => {
      ctx.cascaOk = true
      try {
        // A marca e a LOGO, nao texto: confere que a imagem carregou de verdade (naturalWidth > 0),
        // porque <img> quebrada tambem existe no DOM e passaria num teste de presenca.
        ctx.textoBarra = String(await casca.webContents.executeJavaScript(
          '(() => { const i = document.querySelector("aside .marca img"); return i ? (i.naturalWidth + "x" + i.naturalHeight) : "sem logo" })()'
        ) || '')
        ctx.temBarra = /^[1-9]\d*x[1-9]\d*$/.test(ctx.textoBarra)
        // AS JANELINHAS ABREM? E o tipo de quebra que nao aparece em teste de sintaxe: ja houve uma
        // versao em que abreModal chamava a si mesma e NENHUM dialogo do app abria.
        ctx.modal = await casca.webContents.executeJavaScript(`(async () => {
          try {
            document.getElementById('ajustes').click()
            await new Promise((r) => setTimeout(r, 250))
            const on = !!document.querySelector('.fundo-modal.on')
            const temTexto = (document.getElementById('modal-corpo') || {}).textContent || ''
            document.onkeydown({ key: 'Escape' })
            return on && temTexto.indexOf('Ajustes') >= 0 ? 'abriu' : ('nao abriu (on=' + on + ')')
          } catch (e) { return 'erro: ' + (e && e.message) }
        })()`).catch((e) => 'erro: ' + (e && e.message))
      } catch (e) { ctx.textoBarra = 'erro: ' + (e && e.message) }
      require('./smoke').rodar(ctx)
    })
    casca.webContents.once('did-fail-load', (_e, code, desc) => {
      ctx.cascaErro = desc + ' (' + code + ')'
      require('./smoke').rodar(ctx)
    })
    setTimeout(() => { if (!ctx.cascaOk && !ctx.cascaErro) { ctx.cascaErro = 'nao carregou em 20s'; require('./smoke').rodar(ctx) } }, 20000)
  }
})

// FECHOU A JANELA, SAIU DO APP, no Mac tambem (04/11/2026). O padrao do Mac e o app ficar vivo no
// Dock sem janela; aqui isso seria o cobrador achar que fechou e o app seguir com os alugueis e os
// interruptores ligados. Fechar e fim de expediente nos dois sistemas.
app.on('window-all-closed', () => app.quit())
// Clicou no icone do Dock com a janela minimizada ou escondida (Cmd+H): ela volta pra frente.
app.on('activate', () => {
  try { if (janela && !janela.isDestroyed()) { if (janela.isMinimized()) janela.restore(); janela.show(); janela.focus() } } catch (_) { /* ok */ }
})

process.on('uncaughtException', (e) => {
  console.error('[sellwave-web] erro nao tratado:', e)
  try { dialog.showErrorBox('SellWave Web', String((e && e.message) || e)) } catch (_) { /* ok */ }
})
