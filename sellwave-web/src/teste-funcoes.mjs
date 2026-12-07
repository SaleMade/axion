// TESTE DAS CONTAS QUE DECIDEM DINHEIRO E BAN.
//
// Roda em Node puro (sem Electron, sem janela, sem rede):
//   node src/teste-funcoes.mjs
//
// Por que existe: o autoteste do Electron prova que a tela abre e que o WhatsApp carrega, mas NAO
// prova que a pausa do passo e a marca de "mensagem velha" estao certas. As duas ja estiveram
// erradas, e as duas erram CALADAS:
//   - a pausa somava `delay` + `sim`, e funil com `sim` preenchido saia todo no mesmo segundo
//     (varias mensagens de uma vez num chip novo e o jeito mais rapido de derrubar numero);
//   - `velha` saia do relogio do PC do vendedor, e Windows 40 minutos adiantado marcava TODA
//     mensagem como velha, o que no servidor significa nenhuma venda registrada.
//
// O teste le o codigo de verdade e executa a funcao de verdade: nao ha copia pra envelhecer.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const leia = (rel) => fs.readFileSync(path.join(AQUI, rel), 'utf8')

let falhas = 0
function vale(nome, condicao, detalhe) {
  const ok = !!condicao
  if (!ok) falhas++
  console.log('  ' + (ok ? 'OK    ' : 'FALHOU') + '  ' + nome + (detalhe ? '  ->  ' + detalhe : ''))
}

// Recorta uma funcao pelo nome, do `function nome(` ate a chave que fecha.
function recorta(fonte, assinatura) {
  const i = fonte.indexOf(assinatura)
  if (i < 0) throw new Error('nao achei: ' + assinatura)
  let nivel = 0
  for (let j = fonte.indexOf('{', i); j < fonte.length; j++) {
    if (fonte[j] === '{') nivel++
    else if (fonte[j] === '}') { nivel--; if (!nivel) return fonte.slice(i, j + 1) }
  }
  throw new Error('nao fechou: ' + assinatura)
}

console.log('\n=== contas do SellWave Web ===\n')

// ── 1) A PAUSA DO PASSO (painel-ui.js). Uma so, nunca a soma.
{
  const fonte = leia('ui/painel-ui.js')
  const pausaDoPasso = eval('(' + recorta(fonte, 'function pausaDoPasso(p)') + ')')
  vale('passo so com delay usa o delay', pausaDoPasso({ delay: 7 }) === 7, String(pausaDoPasso({ delay: 7 })))
  vale('passo so com sim usa o sim', pausaDoPasso({ sim: 5 }) === 5, String(pausaDoPasso({ sim: 5 })))
  vale('com os dois, NAO soma (vale o sim)', pausaDoPasso({ sim: 10, delay: 10 }) === 10, String(pausaDoPasso({ sim: 10, delay: 10 })))
  vale('passo vazio nao pausa', pausaDoPasso({}) === 0 && pausaDoPasso(null) === 0)
  vale('numero negativo vira zero', pausaDoPasso({ delay: -5 }) === 0)
  vale('texto no campo nao vira NaN', pausaDoPasso({ delay: 'abc' }) === 0)
}

// ── 2) A MARCA DE MENSAGEM VELHA (main.js), com o relogio corrigido pelo servidor.
{
  const fonte = leia('main.js')
  const linha = fonte.split('\n').find((l) => l.startsWith('const ehVelha ='))
  if (!linha) throw new Error('nao achei ehVelha')
  let desvioRelogio = 0
  const agoraCerto = () => Date.now() + desvioRelogio
  const ehVelha = eval('(' + linha.replace('const ehVelha =', '') .replace(/;?\s*$/, '') + ')')
  const agora = Math.floor(Date.now() / 1000)

  vale('mensagem de agora nao e velha', ehVelha(agora) === 0)
  vale('mensagem de 2 horas e velha', ehVelha(agora - 7200) === 1)
  vale('sem hora nenhuma nao e velha', ehVelha(0) === 0 && ehVelha(undefined) === 0)

  // O cenario que quebrava: relogio do PC 40 minutos ADIANTADO.
  desvioRelogio = -40 * 60 * 1000   // o servidor esta 40 min ATRAS do PC: o desvio corrige pra tras
  vale('relogio 40 min adiantado NAO marca mensagem nova como velha', ehVelha(agora - 40 * 60) === 0,
    'desvio ' + (desvioRelogio / 60000) + ' min')
  vale('mesmo com o relogio torto, mensagem de ontem continua velha', ehVelha(agora - 86400) === 1)
  desvioRelogio = 0
}

// ── 3) O ARQUIVO DA FILA NUNCA LEVA OS BYTES DO AUDIO.
{
  const fonte = leia('main.js')
  const corpo = recorta(fonte, 'function gravaFilaAgora()')
  vale('gravaFilaAgora apaga o mediaB64 antes de escrever',
    /delete copia\.mediaB64/.test(corpo) && /delete copia\.mediaMime/.test(corpo))
  vale('gravaFilaAgora continua sincrona (o before-quit nao espera promessa)',
    /fs\.writeFileSync/.test(corpo) && !/await/.test(corpo))

  const ipc = fonte.slice(fonte.indexOf("ipcMain.on('swp:captura'"))
  vale('a fila tem teto em BYTES, nao so em eventos', /TETO_FILA_BYTES/.test(ipc))
  vale('o teto larga o ANEXO antes de largar a mensagem', /delete ev\.mediaB64/.test(ipc))
}

// ── 4) O AGENTE NAO BAIXA MIDIA DE HISTORICO, E MANDA A MENSAGEM ANTES DO ANEXO.
{
  const fonte = leia('ui/agente.js')
  vale('historico de mais de 6 horas nao baixa midia', /var antiga = ts && \(Date\.now\(\) \/ 1000 - ts\) > 21600/.test(fonte))
  vale('a condicao do download olha o antiga', /!deMim && !antiga/.test(fonte))
  const trecho = fonte.slice(fonte.indexOf('if (/^(image|audio|sticker)$/i.test(tipo)'))
  const iManda = trecho.indexOf('manda(ev)')
  const iBaixa = trecho.indexOf('baixaMidia(msg)')
  vale('a mensagem vai ANTES do download (nao se perde se a pagina recarregar)',
    iManda >= 0 && iBaixa >= 0 && iManda < iBaixa)
}

// ── 5) FORMATACAO DO BALAO: marcacao vira estilo e texto do lead sai ESCAPADO.
{
  const fonte = leia('ui/painel-ui.js')
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const MARCAS = { '*': 'neg', _: 'ita', '~': 'ris' }
  const podeAbrir = (t, i) => i === 0 || /[\s(]/.test(t[i - 1])
  const podeFechar = (t, i) => i === t.length - 1 || /[\s.,!?:;)]/.test(t[i + 1])
  void MARCAS; void podeAbrir; void podeFechar; void esc
  const formatado = eval('(' + recorta(fonte, 'function formatado(txt)') + ')')
  vale('negrito vira estilo', formatado('*oi*') === '<span class="neg">oi</span>')
  vale('asterisco de conta nao vira marcacao', formatado('2*3 reais') === '2*3 reais')
  vale('html do lead sai escapado', formatado('<script>x</script>').indexOf('<script') < 0,
    formatado('<script>x</script>'))
  vale('aspas do lead saem escapadas', formatado('ele disse "oi"').indexOf('&quot;') >= 0)
}

// ── 6) VERSAO: comparar como TEXTO diz que 1.10.0 e menor que 1.9.0.
{
  const fonte = leia('main.js')
  const versaoMenor = eval('(' + recorta(fonte, 'function versaoMenor(a, b)') + ')')
  vale('1.0.0 e menor que 1.1.0', versaoMenor('1.0.0', '1.1.0') === true)
  vale('1.1.0 NAO e menor que 1.1.0', versaoMenor('1.1.0', '1.1.0') === false)
  vale('1.2.0 NAO e menor que 1.1.9', versaoMenor('1.2.0', '1.1.9') === false)
  vale('1.9.0 e menor que 1.10.0 (o caso que texto erra)', versaoMenor('1.9.0', '1.10.0') === true)
  vale('versao vazia nao derruba', versaoMenor('', '1.0.0') === true && versaoMenor('1.0.0', '') === false)
}

// ── 7) AS PORTAS DO AGENTE SERVIDO. Deixar entrar texto ruim aqui e tela em branco no
//    WhatsApp do vendedor, entao cada porta tem um teste.
{
  const fonte = leia('main.js')
  const require = createRequire(import.meta.url)
  void require
  const agenteServe = eval('(' + recorta(fonte, 'function agenteServe(txt)') + ')')
  const bom = 'window.__swEstado = function(){}; window.__swManda = function(){};' + ' '.repeat(9000)
  vale('o agente de verdade passa', agenteServe(bom) === true)
  vale('vazio nao passa', agenteServe('') === false && agenteServe(null) === false)
  vale('arquivo curto nao passa (pagina de erro disfarcada)', agenteServe('window.__swEstado=1;window.__swManda=1') === false)
  vale('arquivo grande SEM as nossas funcoes nao passa', agenteServe('<html>' + 'x'.repeat(9000) + '</html>') === false)
  vale('sintaxe quebrada nao passa', agenteServe('window.__swEstado = function({ window.__swManda' + ' '.repeat(9000)) === false)
}

// ── 8) A SENHA DO PROXY NAO PODE SAIR NO ESTADO DA CASCA.
{
  const fonte = leia('main.js')
  const bloco = fonte.slice(fonte.indexOf("ipcMain.handle('sw:estado'"), fonte.indexOf("ipcMain.handle('sw:estado'") + 1400)
  vale('sw:estado manda so host, porta e temSenha', /temSenha: !!\(p && \(p\.usuario \|\| p\.senha\)\)/.test(bloco))
  vale('sw:estado NAO manda config.proxies cru', !/proxies: config\.proxies/.test(bloco))
}

// ── 9) COLAR O PROXY DE UMA LINHA SO. O Bruno cola do painel do Decodo; errar aqui faz o
//    numero sair pelo lugar errado, ou nao sair.
{
  const fonte = leia('ui/app.js')
  const separaProxy = eval('(' + recorta(fonte, 'function separaProxy(txt)') + ')')
  const d = separaProxy('isp.decodo.com:10001:sp6ekfnce5:1ZyltWnn5st_9KnrK7')
  vale('formato host:porta:usuario:senha', d && d.host === 'isp.decodo.com' && d.porta === '10001'
    && d.usuario === 'sp6ekfnce5' && d.senha === '1ZyltWnn5st_9KnrK7', JSON.stringify(d))
  const u = separaProxy('http://user:pa:ss@proxy.com:8080')
  vale('formato de URL com senha contendo dois-pontos', u && u.host === 'proxy.com' && u.porta === '8080'
    && u.usuario === 'user' && u.senha === 'pa:ss', JSON.stringify(u))
  const sp = separaProxy('isp.decodo.com:10001')
  vale('so host e porta, sem credencial', sp && sp.host === 'isp.decodo.com' && sp.porta === '10001' && !sp.usuario)
  const ds = separaProxy('host:10001:user:se:nha:com:dois')
  vale('senha com dois-pontos nao e cortada', ds && ds.senha === 'se:nha:com:dois', ds && ds.senha)
  vale('texto solto nao vira proxy', separaProxy('nada') === null && separaProxy('') === null && separaProxy(null) === null)
  vale('porta que nao e numero nao passa', separaProxy('host:abc:u:s') === null)
}

// ── 10) O ENVIO TEM QUE SER IGUAL AO DO SALE CHAT QUE JA RODA EM PRODUCAO.
//
//    Eu tinha concluido que `markIsRecording` travava o envio do audio e tirei ele. O sc-panel do
//    Bruno desmente: usa ha meses e manda audio. Estes testes amarram o app NAQUELE desenho -
//    indicador, espera e envio GRUDADOS na mesma promessa, dentro da pagina - pra ninguem (eu
//    inclusive) voltar a quebrar isso em saltos entre processos.
{
  const fonte = leia('ui/agente.js')
  const bloco = fonte.slice(fonte.indexOf('window.__swManda = function'))
  vale('o audio mostra "gravando", como em producao', /markIsRecording/.test(bloco))
  vale('o texto mostra "digitando"', /markIsComposing/.test(bloco))
  vale('a espera do passo acontece DENTRO do envio', bloco.indexOf('esperaOuPara(pausaMs)') > 0)
  const ramoAudio = bloco.slice(bloco.indexOf("item.kind === 'audio'"))
  vale('no audio o indicador vem ANTES da espera',
    ramoAudio.indexOf('markIsRecording') > 0 && ramoAudio.indexOf('markIsRecording') < ramoAudio.indexOf('esperaOuPara'))
  vale('o envio vem depois da espera', bloco.indexOf('esperaOuPara') < bloco.indexOf('sendFileMessage'))

  const espera = recorta(fonte, 'function esperaOuPara(ms)')
  vale('a espera confere o Parar em fatias', espera.indexOf('__swParar') > 0 && espera.indexOf('400') > 0)

  const main = leia('main.js')
  vale('o Parar alcanca a pagina', main.indexOf("ipcMain.handle('swp:parar'") > 0 && main.indexOf('__swParar') > 0)
}

// ── 10b) O NOME DO LEAD. Com o contato NAO salvo, o WhatsApp Web poe o NUMERO no titulo e o push
//    name logo abaixo, com til: "+55 74 9995-7871" / "~Amor". O painel estava levando o NUMERO pro
//    campo NOME do cadastro de pedido. Este teste roda a funcao DE VERDADE, tirada do fonte, pra
//    nao virar uma segunda copia da regra que pode discordar dela.
{
  const fonte = leia('ui/agente.js')
  const pedaco = fonte.slice(fonte.indexOf('var NAO_E_NOME'), fonte.indexOf('function nomeDaConversa'))
  const limpaNome = new Function(pedaco + '; return limpaNome')()

  const casos = [
    ['+55 74 9995-7871', '', 'numero do cabecalho nao e nome'],
    ['(19) 99598-3293', '', 'numero formatado em (DD) tambem nao'],
    ['+5574999957871', '', 'numero colado tambem nao'],
    ['~Amor', 'Amor', 'o push name entra, sem o til'],
    ['~ Joao Pedro', 'Joao Pedro', 'til com espaco tambem sai'],
    ['Maria Silva', 'Maria Silva', 'nome salvo na agenda passa inteiro'],
    ['Loja do Ze LTDA', 'Loja do Ze LTDA', 'nome de empresa passa'],
    ['Dados do perfil', '', 'rotulo da gaveta de contato continua barrado'],
    ['2112', '2112', 'apelido curto de digito ainda e nome'],
    ['   ', '', 'so espaco nao e nome'],
  ]
  for (const [entra, sai, oque] of casos) vale(oque, limpaNome(entra) === sai, JSON.stringify(limpaNome(entra)))

  // PRESENCA NAO PODE VIRAR NOME. A linha onde o push name aparece e a MESMA onde o WhatsApp
  // escreve "online" e "visto por ultimo". Sem este filtro, "visto por ultimo hoje as 14:02" ia
  // parar no campo Nome do pedido e, dali, na etiqueta de despacho.
  for (const p of ['online', 'digitando...', 'gravando audio...', 'visto por ultimo hoje as 14:02',
    'última vez hoje às 09:12', 'last seen today at 3:04 PM']) {
    vale('presenca "' + p + '" nao vira nome', limpaNome(p) === '', JSON.stringify(limpaNome(p)))
  }

  // EMOJI SAI. O valor nao para na tela: vai pro campo Nome do pedido e, quando o Bruno aceita,
  // pro customer[name] da PayLog - ou seja pra etiqueta e pra cobranca. Coracao na etiqueta nao
  // ajuda ninguem, e o campo continua editavel.
  vale('o emoji sai e o nome fica', limpaNome('~Amor ❤️') === 'Amor', limpaNome('~Amor ❤️'))
  vale('acento NAO e emoji, fica', limpaNome('João Pedro') === 'João Pedro', limpaNome('João Pedro'))

  // ── A FUNCAO INTEIRA, com um WPP de mentira. Isto e o que pega a causa raiz de verdade:
  //    `WPP.contact.get` e ASSINCRONO (devolve Promise), entao qualquer versao que leia nome dele
  //    volta vazio. Aqui o fake devolve Promise de proposito.
  const corpo = recorta(fonte, 'function nomeDaConversa()')
  const monta = (chat, titulo) => {
    const ctx = {
      window: {
        WPP: {
          contact: { get: async () => ({ name: 'NAO DEVE SER LIDO', pushname: 'NAO DEVE SER LIDO' }) },
          chat: { get: () => chat },
        },
      },
      document: { querySelector: () => (titulo ? { getAttribute: () => titulo, textContent: titulo } : null) },
      // Grupo = conversaAberta devolve vazio (o ehPessoa recusa). E o caso que prova que o DOM
      // nao e consultado sem conversa de pessoa aberta.
      conversaAberta: () => (chat ? '5574999957871@c.us' : ''),
    }
    const f = new Function('window', 'document', 'conversaAberta',
      pedaco + '\n' + corpo + '\n; return nomeDaConversa')
    return f(ctx.window, ctx.document, ctx.conversaAberta)()
  }

  vale('contato NAO salvo: o push name vence o numero do titulo',
    monta({ formattedTitle: '+55 74 9995-7871', contact: { pushname: 'Amor', formattedName: '+55 74 9995-7871' } }) === 'Amor',
    monta({ formattedTitle: '+55 74 9995-7871', contact: { pushname: 'Amor', formattedName: '+55 74 9995-7871' } }))
  vale('contato SALVO: o nome da agenda vence o push name',
    monta({ formattedTitle: 'Maria', contact: { name: 'Maria Cliente', pushname: 'Amor' } }) === 'Maria Cliente')
  vale('empresa: o nome verificado vence o apelido',
    monta({ formattedTitle: 'Loja', contact: { verifiedName: 'Loja do Ze LTDA', pushname: 'Zezinho' } }) === 'Loja do Ze LTDA')
  vale('sem push name nenhum, volta VAZIO em vez de devolver o numero',
    monta({ formattedTitle: '+55 74 9995-7871', contact: { formattedName: '+55 74 9995-7871' } }) === '')
  vale('sem conversa aberta (grupo), nem olha o desenho da tela',
    monta(null, 'Equipe SellWave') === '')
  vale('com conversa aberta, o DOM so vale pelo titulo e passa pelo mesmo filtro',
    monta({ formattedTitle: '' }, 'Maria Cliente') === 'Maria Cliente')
  vale('e o DOM nao entrega presenca como nome',
    monta({ formattedTitle: '' }, 'visto por ultimo hoje as 14:02') === '')
}

// ── 10c) NENHUMA CHAMADA DE REDE DO APP PODE SAIR PELA SESSAO PADRAO.
//    Dois bugs da MESMA familia morderam o Bruno em duas semanas, e nenhum dos dois deu erro
//    visivel: a previa de midia (que nao carregava nada, 17/10) e a busca de CEP (que girava pra
//    sempre, pedida quatro vezes). Nos dois, `net.fetch` saia pela sessao PADRAO, que esta num
//    buraco negro de proxy DE PROPOSITO (socks5://127.0.0.1:1, pra nada vazar por engano) - entao
//    a chamada morria em ERR_PROXY, que e indistinguivel de "ninguem respondeu".
//
//    NO PROCESSO PRINCIPAL EXISTEM DOIS CAMINHOS CERTOS: o `fetch` global do Node, que nao passa
//    por sessao nenhuma, e `ses.fetch(...)` numa sessao que saia direto (a do painel esta em
//    'direct'). `net.fetch` nao e nenhum dos dois.
//
//    E A ARMADILHA QUE FAZ ISSO CUSTAR CARO: passar { session } pro `net.fetch` NAO DA ERRO. A
//    assinatura dele so tem bypassCustomProtocolHandlers, entao o campo e ignorado em silencio e o
//    sintoma aparece tres camadas depois, numa midia que nao carrega.
{
  const fonte = leia('main.js')
  const linhas = fonte.split(String.fromCharCode(10))
  const semComentario = linhas.filter((l) => !/^\s*(\/\/|\*)/.test(l)).join(String.fromCharCode(10))
  const usos = (semComentario.match(/net\.fetch\(/g) || []).length
  vale('o processo principal nao usa net.fetch em lugar nenhum', usos === 0, usos + ' uso(s)')
  vale('a midia busca pela sessao do painel, que sai direto', /sesPainel\.fetch\(/.test(semComentario))
  vale('e o handler do swmedia mora na sessao do painel, nao na padrao',
    /sesPainel\.protocol\.handle\(/.test(semComentario))
}

// ── 11) A URL DE DADOS DA MIDIA. Este custou o dia: todo funil com audio morria no primeiro
//    passo com `invalid_data_url`, porque o R2 devolve "audio/ogg; codecs=opus" e o espaco
//    invalida a URL. O teste usa os tipos REAIS que a nossa midia tem.
{
  const fonte = leia('main.js')
  const corpo = recorta(fonte, 'async function dataUriDe(url)')
  const limpa = (t) => String(t).split(';')[0].trim().toLowerCase() || 'application/octet-stream'
  const valida = (u) => /^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/.test(u)

  vale('o tipo e cortado no ponto-e-virgula', /split\(';'\)\[0\]/.test(corpo))
  vale('a URL montada e conferida antes de sair', /invalid|tipo estranho/.test(corpo) && /base64,/.test(corpo))

  for (const t of ['audio/ogg; codecs=opus', 'audio/ogg', 'image/jpeg', 'video/mp4; codecs="avc1.4d"', '']) {
    const u = 'data:' + limpa(t) + ';base64,QUJD'
    vale('tipo real "' + (t || '(vazio)') + '" vira URL valida', valida(u), u.slice(0, 34))
  }
}

// ── 12) PAREAMENTO NOVO SO VAI PRA NUVEM DEPOIS DE 3 MINUTOS CONECTADO (21/10/2026). Medido: copia
//    feita 20 a 40 s depois do QR caiu na maquina seguinte (9743, 2193, 8847); com 87 s ou mais,
//    abriu e seguiu de pe. As funcoes de verdade, com um relogio e uma pagina de mentira.
{
  const fonte = leia('main.js')
  const constante = fonte.split('\n').find((l) => l.startsWith('const PAREAMENTO_MIN_MS ='))
  const codigo = [constante, recorta(fonte, 'function numKey(numero)'), recorta(fonte, 'function conectadoDe(r, nk, estrito)'),
    recorta(fonte, 'function notaPareamento(s, st)'), recorta(fonte, 'async function esperaPareamentoAssentar(s, nk, wc, r)')].join('\n')
  let agora = 1792600000000
  const anotado = [], nuvem = []
  let roteiro = []   // o que a pagina responde a cada leitura
  const F = new Function('Date', 'anota', 'marcaNuvem', 'espera', 'lerConexao',
    codigo + '\nreturn { notaPareamento, esperaPareamentoAssentar, PAREAMENTO_MIN_MS }')(
    { now: () => agora },
    (t) => anotado.push(t),
    (nk, st, txt) => nuvem.push(st + ':' + txt),
    async (ms) => { agora += ms },
    async () => (roteiro.length > 1 ? roteiro.shift() : roteiro[0]))
  const wc = { isDestroyed: () => false }
  const NK = '1591872193'
  const pronto = { st: 'pronto', auth: true, eu: '5515991872193', wid: true }

  vale('o minimo e de 3 minutos', F.PAREAMENTO_MIN_MS === 180000, String(F.PAREAMENTO_MIN_MS))

  // o 2193 de 21/10: QR, leu, PRONTO, e fechou 22 s depois
  let s = { nk: NK }
  F.notaPareamento(s, 'qr'); F.notaPareamento(s, 'pronto')
  const t0 = agora
  agora += 22000
  roteiro = [pronto]
  let r = await F.esperaPareamentoAssentar(s, NK, wc, pronto)
  vale('fechou 22 s depois do QR: espera ate completar 3 min conectado', r && agora - t0 >= 180000, Math.round((agora - t0) / 1000) + ' s')
  vale('e a nuvem pisca "terminando o pareamento" enquanto espera', nuvem.some((x) => /^enviando:Terminando o pareamento/.test(x)), nuvem[0])

  // desconectou no meio da espera: nao sobe
  s = { nk: NK }; nuvem.length = 0
  F.notaPareamento(s, 'qr'); F.notaPareamento(s, 'pronto')
  roteiro = [pronto, pronto, { st: 'qr', auth: false, eu: '', wid: false }]
  r = await F.esperaPareamentoAssentar(s, NK, wc, pronto)
  vale('caiu durante a espera: devolve null (nao sobe copia)', r === null, JSON.stringify(r))
  vale('e avisa que precisa ler o QR de novo', nuvem.some((x) => /^erro:.*QR de novo/.test(x)), nuvem.slice(-1)[0])

  // restaurado ja conectado (sem QR nesta abertura): passa direto, sem esperar
  s = { nk: NK }; nuvem.length = 0
  F.notaPareamento(s, 'pronto')
  const t1 = agora
  r = await F.esperaPareamentoAssentar(s, NK, wc, pronto)
  vale('numero que ja abriu conectado nao espera nada', r === pronto && agora === t1 && !nuvem.length)

  // pareado ha 4 minutos: ja passou do minimo
  s = { nk: NK }
  F.notaPareamento(s, 'qr'); F.notaPareamento(s, 'pronto')
  agora += 240000
  const t2 = agora
  r = await F.esperaPareamentoAssentar(s, NK, wc, pronto)
  vale('pareado ha 4 min: sobe na hora', r === pronto && agora === t2)

  // fechou tao rapido que nenhuma leitura viu o PRONTO: o relogio comeca no fechamento
  s = { nk: NK }
  F.notaPareamento(s, 'qr')
  const t3 = agora
  roteiro = [pronto]
  r = await F.esperaPareamentoAssentar(s, NK, wc, pronto)
  vale('QR visto e PRONTO so no fechamento: espera os 3 min inteiros', r && agora - t3 >= 180000, Math.round((agora - t3) / 1000) + ' s')

  // caiu e foi pareado de novo no meio do expediente: o relogio recomeca
  s = { nk: NK }
  F.notaPareamento(s, 'pronto'); F.notaPareamento(s, 'caiu'); F.notaPareamento(s, 'pronto')
  vale('QR lido de novo no meio do dia conta como pareamento novo', s.viuQr === true && s.pareouEm === agora)

  vale('a despedida chama a espera antes de decidir se sobe',
    /r = await esperaPareamentoAssentar\(s, nk, wc, r\)\n\s*conectado = conectadoDe\(r, nk, false\)/.test(fonte))
  vale('toda abertura liga o vigia do pareamento', /abertos\.set\(nk, s\)\n[^\n]*\n\s*vigiaPareamento\(s\)/.test(fonte))
}

// ── 13) O ENVIO DO FUNIL TEM TETO DO LADO DO NODE (22/10/2026). O funil do 8066 do Guilherme girou
//    4 h em "Enviando passo 1 de 5": a pagina congelou em segundo plano, o prazo DELA nao disparou e o
//    main esperava pra sempre. Aqui a pagina congelada e uma promessa que nunca volta.
{
  const fonte = leia('main.js')
  const codigo = ['const mandasNoAr = new Map()', recorta(fonte, 'function comTetoNode(wc, chave, codigo, tetoMs)'),
    recorta(fonte, 'function soltaEnviosDe(chave)'), recorta(fonte, 'function tetoDoItem(it)')].join('\n')
  const F = new Function(codigo + '\nreturn { comTetoNode, soltaEnviosDe, mandasNoAr, tetoDoItem }')()
  const congelada = { executeJavaScript: () => new Promise(() => {}) }
  const viva = { executeJavaScript: async () => true }
  const quebra = { executeJavaScript: async () => { throw new Error('a pagina disse que nao') } }

  // TETO POR ITEM: cobre pausa (ate 120 s) + envio, e e sempre MAIOR que o prazo da pagina daquele
  // passo, pra pagina viva cair no erro bom do comPrazo e so a congelada chegar no teto do Node.
  vale('video com pausa longa nao e cortado (pior caso legitimo 300 s, teto >= 330 s)',
    F.tetoDoItem({ tipo: 'midia', kind: 'video', pausa: 120 }) >= 330000, String(F.tetoDoItem({ tipo: 'midia', kind: 'video', pausa: 120 })))
  vale('o teto do item passa do prazo da pagina dele (audio 120 s, texto 60 s)',
    F.tetoDoItem({ tipo: 'midia', kind: 'audio', pausa: 10 }) > 120000 && F.tetoDoItem({ tipo: 'texto', pausa: 0 }) > 60000)
  vale('texto curto sem pausa nao espera o pior caso do video (teto justo)',
    F.tetoDoItem({ tipo: 'texto', pausa: 0 }) < F.tetoDoItem({ tipo: 'midia', kind: 'video', pausa: 120 }))
  let erro = ''
  const t0 = Date.now()
  try { await F.comTetoNode(congelada, '80668066', 'x', 60) } catch (e) { erro = e.message }
  vale('pagina congelada: o envio desiste sozinho no teto, nao fica preso',
    /não respondeu a tempo/.test(erro) && Date.now() - t0 < 1000, erro)
  vale('e nao sobra nada pendurado do envio que desistiu', !F.mandasNoAr.size, String(F.mandasNoAr.size))

  erro = ''
  const p = F.comTetoNode(congelada, '80668066', 'x', 60000).catch((e) => { erro = e.message })
  F.soltaEnviosDe('11112222')
  await new Promise((r) => setTimeout(r, 20))
  vale('o Parar de OUTRO numero nao solta este', erro === '', erro)
  const t1 = Date.now()
  F.soltaEnviosDe('80668066')
  await p
  vale('o Parar solta na hora o envio preso daquele numero', /você parou este funil/.test(erro) && Date.now() - t1 < 200, erro)
  vale('e limpa a porta do Parar', !F.mandasNoAr.size, String(F.mandasNoAr.size))

  vale('pagina viva: o envio volta normal', (await F.comTetoNode(viva, '80668066', 'x', 60)) === true)
  erro = ''
  try { await F.comTetoNode(quebra, '80668066', 'x', 60) } catch (e) { erro = e.message }
  vale('pagina que responde erro: o erro dela e que aparece', erro === 'a pagina disse que nao', erro)
  vale('o swp:manda usa o teto POR ITEM e o swp:parar solta o envio',
    /comTetoNode\(wc, String\(nk \|\| ''\),\s*\n?\s*'window\.__swManda\(/.test(fonte) && /tetoDoItem\(pedaco\)/.test(fonte) && /if \(parar\) soltaEnviosDe\(nk\)/.test(fonte))
}

// ── 14) A PAGINA QUE PAROU DE REGISTRAR SE CONSERTA SOZINHA (22/10/2026, a Barbara). Envio que deu
//    certo e nao voltou na captura em 90 s, duas vezes seguidas, recarrega a pagina daquele numero.
{
  const fonte = leia('main.js')
  const codigo = [recorta(fonte, 'function nkDaPagina(wcId)'), recorta(fonte, 'function confereCaptura(nk, desde)')].join('\n')
  let agora = 1792640000000
  const anotado = [], avisos = []
  let recargas = 0
  const wc = { id: 7, isDestroyed: () => false, reload: () => { recargas++ } }
  const abertos = new Map([['3173623697', { view: { webContents: wc } }]])
  const mandasNoAr = new Map()
  const capturaVistaEm = new Map(), capturaFaltou = new Map(), recarregouSurdaEm = new Map()
  // A recarga passa pela limpeza do Service Worker desde 24/11 (ver a secao da tela branca); aqui so
  // importa SE recarrega, entao a recarga de mentira e na hora.
  const recarregaSemSw = (_nk, w) => { w.reload(); return Promise.resolve() }
  const F = new Function('Date', 'anota', 'avisaCasca', 'abertos', 'mandasNoAr', 'capturaVistaEm', 'capturaFaltou', 'recarregouSurdaEm', 'cheioDe', 'recarregaSemSw',
    codigo + '\nreturn { nkDaPagina, confereCaptura }')(
    { now: () => agora }, (t) => anotado.push(t), (c, d) => avisos.push(d), abertos, mandasNoAr,
    capturaVistaEm, capturaFaltou, recarregouSurdaEm, () => '(31) 97362-3697', recarregaSemSw)
  const NK = '3173623697'

  vale('a captura acha de qual numero veio pela pagina', F.nkDaPagina(7) === NK && F.nkDaPagina(99) === '')
  let t = agora; capturaVistaEm.set(NK, agora + 500)
  F.confereCaptura(NK, t)
  vale('envio que voltou na captura: nada a fazer', recargas === 0 && !capturaFaltou.size)
  agora += 100000; t = agora
  F.confereCaptura(NK, t)
  vale('um envio que nao voltou: so anota, nao recarrega', recargas === 0 && capturaFaltou.get(NK) === 1, JSON.stringify([...capturaFaltou]))
  agora += 100000; F.confereCaptura(NK, agora)
  vale('o segundo seguido ainda nao recarrega (sao tres)', recargas === 0 && capturaFaltou.get(NK) === 2)
  // o vendedor esta mexendo neste numero: no terceiro, so avisa
  abertos.get(NK).mexeuEm = agora + 50000
  agora += 100000; F.confereCaptura(NK, agora)
  vale('o terceiro com o vendedor mexendo no numero: NAO recarrega, so avisa', recargas === 0 && avisos.length === 1 && /Quando puder, clique em Atualizar/.test(avisos[0].texto), JSON.stringify(avisos))
  // passada a meia hora e o vendedor parado: recarrega
  abertos.get(NK).mexeuEm = 0; avisos.length = 0
  agora += 31 * 60000; F.confereCaptura(NK, agora); agora += 100000; F.confereCaptura(NK, agora); agora += 100000; F.confereCaptura(NK, agora)
  vale('tres seguidas e ninguem mexendo: recarrega a pagina daquele numero', recargas === 1)
  vale('e avisa na barra com o numero', avisos.length === 1 && /\(31\) 97362-3697 parou de registrar/.test(avisos[0].texto), JSON.stringify(avisos[0]))
  agora += 100000; F.confereCaptura(NK, agora); agora += 100000; F.confereCaptura(NK, agora); agora += 100000; F.confereCaptura(NK, agora)
  vale('surda de novo logo depois: nao recarrega mais de uma vez em 30 min', recargas === 1, String(recargas))
  mandasNoAr.set(NK, new Set([() => {}]))
  agora += 31 * 60000; F.confereCaptura(NK, agora)
  vale('com um funil no meio, espera ele acabar', recargas === 1, String(recargas))
  mandasNoAr.clear(); agora += 100000; F.confereCaptura(NK, agora)
  vale('sem funil no meio e passada a meia hora: recarrega de novo', recargas === 2, String(recargas))
  vale('toda pagina de numero guarda quando o vendedor mexeu nela', /before-input-event', \(\) => \{ s\.mexeuEm = Date\.now\(\) \}/.test(fonte))
  capturaVistaEm.set(NK, agora + 10); agora += 100000; F.confereCaptura(NK, agora - 100000)
  vale('voltou a registrar: zera a contagem', !capturaFaltou.has(NK))
  vale('o envio do painel liga a conferencia e o relogio comeca antes do envio',
    /const antes = Date\.now\(\)\n\s*const r = await comTetoNode\([\s\S]{0,260}?if \(r && nk\) setTimeout\(\(\) => confereCaptura\(String\(nk\), antes\), CAPTURA_ESPERA_MS\)/.test(fonte))
  vale('a captura marca a pagina que esta ouvindo', /const nkCap = nkDaPagina\(_e\.sender\.id\); if \(nkCap\) capturaVistaEm\.set\(nkCap, Date\.now\(\)\)/.test(fonte))
  // pela LISTA de canais permitidos, nao pela posicao: canal novo no fim (sw:fotos, 23/10) nao pode quebrar isto
  const permitidosBarra = (leia('preload.js').match(/const permitidos = \[([^\]]*)\]/) || [])[1] || ''
  vale('o aviso passa pelo preload da barra', /'sw:aviso'/.test(permitidosBarra))
  vale('e o aviso de que as fotos da equipe chegaram tambem', /'sw:fotos'/.test(permitidosBarra))
}

// ── 15) A COLHEITA (23/10/2026): o app pergunta a pagina e manda direto o que o servidor nunca
//    confirmou. O caso: o app inteiro do Guilherme parou de mandar captura as 08:35 com funil saindo.
{
  const fonte = leia('main.js')
  const codigo = [recorta(fonte, 'function marcaEntregues(ids)'), recorta(fonte, 'function faltamNaDash(evs, agora)'),
    recorta(fonte, 'function janelaDaColheita(nk, agoraS)'), recorta(fonte, 'async function mandaColheita(evs)')].join('\n')
  const filaCaptura = []
  const entregues = new Map(), ultimaColheita = new Map()
  // os ids que o servidor confirmou com o corpo CIFRADO (27/10/2026): a colheita pode trazer a
  // versao legivel deles de novo, e so deles.
  const cifradas = new Set()
  const saude = { colhidas: 0 }
  const anotado = []
  let respostas = []   // o que o "servidor" responde a cada POST
  const posts = []
  const fetchFalso = async (url, o) => {
    posts.push(JSON.parse(o.body).events.map((e) => e.msgId))
    const r = respostas.shift() || { ok: true, ack: null }
    if (r.erro) throw new Error(r.erro)
    return { ok: r.ok !== false, status: r.ok === false ? 500 : 200, headers: { get: () => null }, json: async () => ({ ack: r.ack }) }
  }
  const mk = (jaTinha) => new Function('filaCaptura', 'entregues', 'cifradas', 'ultimaColheita', 'saude', 'anota', 'config', 'fetch', 'ajustaRelogio', 'ehVelha', 'jaTinhaRegistro',
    'let entreguesSujo = false; let filaSuja = false;\n' + codigo + '\nreturn { marcaEntregues, faltamNaDash, janelaDaColheita, mandaColheita }')(
    filaCaptura, entregues, cifradas, ultimaColheita, saude, (t) => anotado.push(t), { token: 'x', apiBase: 'https://api' }, fetchFalso, () => {}, () => 0, jaTinha)
  const F = mk(true)
  const agora = 1792700000000
  const ev = (id, extra) => Object.assign({ msgId: id, phone: '5511933332222', ts: Math.floor(agora / 1000) - 60, body: 'oi' }, extra || {})

  entregues.set('JA', agora - 1000)
  filaCaptura.push({ msgId: 'FILA_NOVA', __em: agora - 60000 }, { msgId: 'FILA_PRESA', __em: agora - 6 * 60000 })
  const falta = F.faltamNaDash([ev('JA'), ev('NOVA'), ev('NOVA'), ev('FILA_NOVA'), ev('FILA_PRESA'), ev('')], agora).map((e) => e.msgId)
  vale('a colheita manda so o que o servidor nunca confirmou', !falta.includes('JA') && falta.includes('NOVA'), JSON.stringify(falta))
  vale('sem repetir a mesma mensagem duas vezes', falta.filter((x) => x === 'NOVA').length === 1, JSON.stringify(falta))
  vale('o que entrou na fila agora e da fila; o que esta preso nela ha mais de 5 min, a colheita manda', !falta.includes('FILA_NOVA') && falta.includes('FILA_PRESA'), JSON.stringify(falta))
  vale('e evento sem id fica de fora', !falta.includes(''))
  // A CIFRADA QUE VIROU LEGIVEL (27/10/2026). O WhatsApp Web entrega como 'ciphertext' vazia a
  // mensagem que nao conseguiu decifrar - "Aguardando mensagem. Abra o WhatsApp no seu celular" na
  // tela do vendedor - e o aparelho reenvia a legivel depois, com o MESMO id. A colheita e quem
  // rele a conversa inteira, e era a unica que podia achar essa legivel; estava proibida.
  entregues.set('CIFRA', agora - 1000); cifradas.add('CIFRA')
  const dep = F.faltamNaDash([ev('CIFRA', { type: 'text', body: 'Codigo de desconto Au3fte' })], agora).map((e) => e.msgId)
  vale('a legivel do id entregue CIFRADO volta, e e isso que enche a conversa vazia', dep.includes('CIFRA'), JSON.stringify(dep))
  const dep2 = F.faltamNaDash([ev('CIFRA', { type: 'ciphertext', body: '' })], agora).map((e) => e.msgId)
  vale('e a mesma cifrada nao volta: repetir balao vazio nao conserta nada', !dep2.includes('CIFRA'), JSON.stringify(dep2))

  const agoraS = Math.floor(agora / 1000)
  vale('primeira vez nesta maquina: a colheita olha so a ultima hora', mk(false).janelaDaColheita('NK', agoraS) === agoraS - 3600)
  vale('maquina com registro, numero sem colheita ainda: ultimas 6 h', F.janelaDaColheita('NK', agoraS) === agoraS - 6 * 3600)
  ultimaColheita.set('NK', agoraS - 300)
  vale('depois: desde a ultima colheita, com 10 min de folga', F.janelaDaColheita('NK', agoraS) === agoraS - 300 - 600)
  ultimaColheita.set('NK', agoraS - 3 * 86400)
  vale('app fechado ha dias: no maximo 24 h pra tras (o que o servidor aceita de lead atrasado)', F.janelaDaColheita('NK', agoraS) === agoraS - 86400)

  const muitos = Array.from({ length: 85 }, (_, i) => ev('M' + i))
  respostas = [{ ok: true, ack: muitos.slice(0, 40).map((e) => e.msgId) }, { ok: true, ack: null }, { erro: 'sem rede' }]
  const foram = await F.mandaColheita(muitos)
  vale('manda direto, em lotes de 40', posts.length === 3 && posts[0].length === 40 && posts[2].length === 5, JSON.stringify(posts.map((x) => x.length)))
  vale('o que o servidor confirmou fica registrado (com ack e sem ack)', entregues.has('M0') && entregues.has('M79') && !entregues.has('M80'))
  vale('o lote que falhou NAO se perde: vai pra fila de sempre, marcado com a hora', filaCaptura.some((e) => e.msgId === 'M84' && e.__em > 0) && foram === 80, String(foram))
  respostas = [{ erro: 'de novo' }]
  await F.mandaColheita([ev('M84')])
  vale('e nao entra duplicado na fila se falhar de novo', filaCaptura.filter((e) => e.msgId === 'M84').length === 1)

  vale('a drenagem da fila registra o que o servidor confirmou', /marcaEntregues\(aceitos \? \[\.\.\.aceitos\] : lote\.map\(\(ev\) => ev && ev\.msgId\)\)/.test(fonte))
  vale('o envio do funil colhe a conversa daquele lead', /if \(r && nk && chatId\) setTimeout\(\(\) => \{ colheConversa\(String\(nk\), String\(chatId\)\)/.test(fonte))
  vale('a colheita roda de 2 em 2 minutos', /setInterval\(\(\) => \{ colheTodos\(\)\.catch\(\(\) => \{\}\) \}, 120000\)/.test(fonte))
  vale('o sinal de vida leva a saude da captura', /auth: true, motor: !!e\.motor, saude: saudeDaCaptura\(\)/.test(fonte))
  // (o `+ comoNaUrl()` entrou em 31/10/2026: no preview de um cobrador o painel le o roteiro de cobranca)
  vale('o roteiro (que a drenagem espera) tem teto', /'\/api\/swweb\/roteiro'(?: \+ comoNaUrl\(\))?,\n\s*\{ headers: \{ Authorization: 'Bearer ' \+ config\.token \}, signal: AbortSignal\.timeout\(20000\) \}/.test(fonte))
  vale('o registro do que foi confirmado carrega na abertura', /leFila\(\)\n\s*carregaEntregues\(\)/.test(fonte))
}

// ── 16) A ATUALIZACAO SOZINHA (23/10/2026, pedido do Bruno). O app baixa a versao nova em segundo
//    plano e instala quando o vendedor fecha. Aqui: a fiacao e as travas que nao podem sumir.
{
  const fonte = leia('main.js')
  const pkg = JSON.parse(leia('../package.json'))
  const pub = (pkg.build && pkg.build.publish && pkg.build.publish[0]) || {}
  vale('o feed e o do worker, generico', pub.provider === 'generic' && pub.url === 'https://axion-api.axion-dash.workers.dev/api/swweb/atualizacao', JSON.stringify(pub))
  vale('o electron-updater vai no pacote, com versao fixa', /^\d+\.\d+\.\d+$/.test(String((pkg.dependencies || {})['electron-updater'] || '')), JSON.stringify(pkg.dependencies))
  const liga = recorta(fonte, 'function ligaAtualizador()')
  vale('so liga no app instalado (nunca em teste, foto ou segunda copia)', /if \(!app\.isPackaged \|\| EH_TESTE \|\| DADOS_A_PARTE\) return/.test(liga))
  vale('baixa sozinho e instala quando o app fecha', /autoDownload = true/.test(liga) && /autoInstallOnAppQuit = true/.test(liga))
  vale('nunca volta pra versao mais velha', /allowDowngrade = false/.test(liga))
  vale('e NUNCA reinicia o app no meio do trabalho', !/quitAndInstall/.test(fonte))
  vale('o app liga o atualizador ao subir', /ligaAtualizador\(\)\n\s*setTimeout\(\(\) => \{ confereVersao\(\); atualizaAgente\(\) \}, 3000\)/.test(fonte))
  vale('o aviso de baixar na mao so aparece se a atualizacao sozinha nao der conta',
    /versaoMenor\(app\.getVersion\(\), versaoPublicada\) && !atualizaSozinho\(\)/.test(fonte))
}

// ── 16b) A FAIXA DA ATUALIZACAO SOZINHA (06/11/2026, pedido do Bruno: "Baixando em segundo plano"
//    com bolinha girando, e depois "versao nova, reinicie quando quiser", no lugar do "Clique pra
//    baixar" que aparecia mesmo com a sozinha baixando por baixo). Roda o ligaAtualizador DE VERDADE,
//    recortado do main.js, contra um electron-updater de mentira que deixa o teste disparar os eventos.
{
  const fonte = leia('main.js')
  const pedacos = [
    recorta(fonte, 'function versaoMenor(a, b)'),
    recorta(fonte, 'function mudaAtualizacao(fase, versao, pct)'),
    recorta(fonte, 'function ligaAtualizador()'),
    (fonte.match(/const atualizaSozinho = .*\n/) || [''])[0],
    recorta(fonte, 'function precisaBaixarNaMao()'),
  ].join('\n')
  // O relogio e do teste (anda quando o teste manda), e o app esta na 1.26.11.
  const relogio = { t: 1793970000000 }
  const nova = (noMac = false) => new Function('relogio', 'noMac', `
    const ouvintes = {}, avisos = []
    const falso = { on: (ev, fn) => { ouvintes[ev] = fn }, checkForUpdates: () => Promise.resolve() }
    const require = () => ({ autoUpdater: falso })
    const app = { isPackaged: true, getVersion: () => '1.26.11' }
    const EH_TESTE = false, DADOS_A_PARTE = false, NO_MAC = noMac
    const anota = () => {}
    const avisaCasca = (canal, d) => avisos.push([canal, JSON.parse(JSON.stringify(d))])
    const setTimeout = () => 0, setInterval = () => 0
    const Date = { now: () => relogio.t }
    let atualizador = null, atualizadorFalhouEm = 0, atualizacaoBaixada = ''
    let atualizacao = { fase: '', versao: '', pct: 0 }, atualizacaoAvisoEm = 0, versaoDoFeed = ''
    let versaoPublicada = ''
    ${pedacos}
    ligaAtualizador()
    return { ouvintes, avisos, fase: () => atualizacao, naMao: () => precisaBaixarNaMao(), publica: (v) => { versaoPublicada = v } }
  `)(relogio, noMac)

  // a) o caso do Bruno: versao nova publicada, a sozinha saudavel. NAO pede pra baixar na mao.
  let u = nova()
  vale('o atualizador escuta as cinco fases', ['error', 'update-available', 'update-not-available', 'download-progress', 'update-downloaded'].every((ev) => typeof u.ouvintes[ev] === 'function'), Object.keys(u.ouvintes).join(','))
  u.publica('1.26.12')
  vale('versao nova com a sozinha saudavel: NAO pede pra baixar na mao (era o "Clique pra baixar" do Bruno)', u.naMao() === false)
  u.ouvintes['update-available']({ version: '1.26.12' })
  vale('achou a versao: a faixa vai pra "baixando", com a versao', u.fase().fase === 'baixando' && u.fase().versao === '1.26.12' && u.fase().pct === 0, JSON.stringify(u.fase()))
  vale('e a casca e avisada na hora', u.avisos.length === 1 && u.avisos[0][0] === 'sw:atualizacao' && u.avisos[0][1].fase === 'baixando', JSON.stringify(u.avisos))
  relogio.t += 3000
  u.ouvintes['download-progress']({ percent: 37.6 })
  vale('o quanto ja veio sobe (37,6% vira 37)', u.fase().pct === 37 && u.avisos.length === 2 && u.avisos[1][1].pct === 37, JSON.stringify(u.avisos[1]))
  relogio.t += 300
  u.ouvintes['download-progress']({ percent: 38.2 })
  vale('mas a casca nao e avisada mais de uma vez a cada 2 s', u.fase().pct === 38 && u.avisos.length === 2, String(u.avisos.length))
  relogio.t += 3000
  u.ouvintes['download-progress']({ percent: 100 })
  vale('100% so depois da conferencia: o progresso para em 99', u.fase().pct === 99, String(u.fase().pct))
  u.ouvintes['update-downloaded']({ version: '1.26.12' })
  vale('baixou: a faixa vai pra "pronta"', u.fase().fase === 'pronta' && u.fase().versao === '1.26.12' && u.avisos[u.avisos.length - 1][1].fase === 'pronta', JSON.stringify(u.fase()))
  const nAvisos = u.avisos.length
  u.ouvintes['update-available']({ version: '1.26.12' })
  vale('a checagem de 2 em 2 h que acha a MESMA versao nao faz a faixa piscar pra "baixando"', u.fase().fase === 'pronta' && u.avisos.length === nAvisos, JSON.stringify(u.fase()))
  u.ouvintes['error'](new Error('rede caiu numa checagem'))
  vale('erro numa checagem depois de baixar nao apaga o "pronta" (o arquivo instala ao fechar)', u.fase().fase === 'pronta')
  u.ouvintes['update-available']({ version: '1.26.13' })
  vale('saiu outra versao depois: volta a baixar, com o numero novo', u.fase().fase === 'baixando' && u.fase().versao === '1.26.13', JSON.stringify(u.fase()))

  // b) falhou baixando: a bolinha nao gira pra sempre e o baixar na mao volta
  u = nova()
  u.publica('1.26.12')
  u.ouvintes['update-available']({ version: '1.26.12' })
  u.ouvintes['error'](new Error('ERR_CHECKSUM_MISMATCH'))
  vale('falhou baixando: a faixa sai do "baixando"', u.fase().fase === '', JSON.stringify(u.fase()))
  vale('e o baixar na mao volta (a sozinha fica 6 h de castigo)', u.naMao() === true)

  // c) o feed atrasado: carimbaram a versao e o latest.yml ainda e o velho
  u = nova()
  u.publica('1.26.12')
  u.ouvintes['update-not-available']({ version: '1.26.11' })
  vale('feed atras da versao publicada: pede pra baixar na mao', u.naMao() === true)
  u = nova()
  u.publica('1.26.12')
  u.ouvintes['update-available']({ version: '1.26.12' })
  u.ouvintes['update-not-available']({ version: '1.26.12' })
  vale('"nao tem" depois de "achou" tira a faixa do "baixando"', u.fase().fase === '', JSON.stringify(u.fase()))

  // d) o Mac nao tem a sozinha: continua no baixar na mao, como sempre
  u = nova(true)
  u.publica('1.26.12')
  vale('no Mac a faixa continua pedindo pra baixar', u.naMao() === true && Object.keys(u.ouvintes).length === 0)
  u.publica('1.26.11')
  vale('e sem versao nova nao pede nada', u.naMao() === false)

  // e) a fiacao ate a tela
  vale('o estado leva o baixar-na-mao pela regra nova e a fase da sozinha',
    /precisaBaixar: precisaBaixarNaMao\(\),/.test(fonte) && /\n\s+atualizacao,\n/.test(fonte))
  vale('o canal sw:atualizacao passa pelo preload da barra', /'sw:atualizacao'/.test(leia('preload.js')))
  const casca = leia('ui/app.js')
  vale('a casca escuta o sw:atualizacao', /window\.sw\.ao\('sw:atualizacao', \(d\) => \{/.test(casca))
  vale('a fase da sozinha vence o baixar na mao', /if \(atualizacao && \(atualizacao\.fase === 'baixando' \|\| atualizacao\.fase === 'pronta'\)\) \{ desenhaAtualizacao\(el\); return \}/.test(casca))
  vale('o estado de 20 em 20 s traz a fase antes de desenhar a faixa', /if \(estado\.atualizacao\) atualizacao = estado\.atualizacao\r?\n\s+avisaVersao\(/.test(casca))
  vale('baixando e pronta nao tem clique', /el\.classList\.add\('parada'\)\r?\n\s+el\.onclick = null/.test(casca))
}

// ── 17) O CRM DO ATENDIMENTO (23/10/2026, pedido do Bruno). A faixa no pe da area do WhatsApp e o
//    quadro que abre por cima dela. Aqui: a geometria (a view sobe a altura da faixa so na janela
//    principal, e sai da tela com o quadro aberto) e a fiacao que nao pode sumir.
{
  const fonte = leia('main.js')
  const area = recorta(fonte, 'function areaConteudo(d, semCrm)')
  const monta = new Function('crm', 'painel', area.replace('function areaConteudo', 'return function areaConteudo')
    .replace(/^/, 'const ALTURA_FAIXA_CRM = 34; const ALTURA_TOPO = 0; const LARGURA_PAINEL = 316; const FRESTA_PAINEL = 22;'
      + ' const janela = { isDestroyed: () => false, getContentBounds: () => ({ width: 1600, height: 900 }) };'
      + ' const larguraBarra = (d) => (d ? 0 : 268); const temPainel = () => painel; const painelLigado = true; let crmAberto = crm;'))
  const fechado = monta(false, true), aberto = monta(true, true)
  const destacada = { win: { isDestroyed: () => false, getContentBounds: () => ({ width: 1200, height: 800 }) } }
  vale('a view do WhatsApp termina em cima da faixa do CRM (34 px)', JSON.stringify(fechado()) === JSON.stringify({ x: 268, y: 0, width: 1016, height: 866 }), JSON.stringify(fechado()))
  vale('com o quadro aberto ela sai da tela inteira, com o MESMO tamanho (o WhatsApp nao se redesenha)',
    aberto().y + aberto().height < 0 && aberto().height === 866 && aberto().width === 1016, JSON.stringify(aberto()))
  vale('a casca recebe a area de verdade mesmo com o quadro aberto', JSON.stringify(aberto(null, true)) === JSON.stringify(fechado()), JSON.stringify(aberto(null, true)))
  vale('a janela destacada nao tem faixa nem quadro', JSON.stringify(aberto(destacada)) === JSON.stringify({ x: 0, y: 0, width: 884, height: 800 }), JSON.stringify(aberto(destacada)))
  vale('quem posiciona view passa pela areaConteudo (abrir numero com o quadro aberto respeita)', !/setBounds\(\{ x: larguraBarra/.test(fonte))
  vale('clicar num numero da lista fecha o quadro', /ipcMain\.handle\('sw:abrir', async \(_e, \{ numero \}\) => \{\n\s*defineCrm\(false\)/.test(fonte)
    && /ipcMain\.handle\('sw:mostrar', \(_e, \{ nk \}\) => \{ defineCrm\(false\); mostra\(nk\)/.test(fonte))
  vale('o quadro le o mesmo CRM da dash e grava a etapa pela mesma rota', /'\/api\/wa\/crm\?de='/.test(fonte) && /'\/api\/wa\/chat\/stage'/.test(fonte))
  vale('abrir ou reler o quadro roda a colheita (no maximo 1 vez por minuto)', /function garanteMarcacao\(\) \{\n\s*if \(Date\.now\(\) - crmColheuEm < 60000\) return/.test(fonte)
    && /if \(aberto\) garanteMarcacao\(\)/.test(fonte))
  vale('a conversa pedida com o numero fechado abre quando ele ficar pronto', /if \(st === 'pronto'\) crmAbrePendente\(s\)/.test(fonte))
  vale('numero de origem banido ou fora da lista: o card oferece os outros numeros (semNumero)', /if \(!n \|\| n\.banido\) return \{ ok: false, semNumero: true/.test(fonte))
  vale('numero de origem fora de uso e fechado: pergunta antes de abrir', /if \(n\.apto === false && !naOrigem\) \{/.test(fonte))
  vale('chamar por outro numero so vale pra numero aberto aqui', /if \(!abertos\.has\(nkE\)\) return \{ ok: false/.test(fonte))
  vale('a conversa do card e achada pelos 8 digitos do numero na instancia', /String\(instancia \|\| ''\)\.match\(\/_\(\\d\{8\}\)\$\/\)/.test(fonte))
  const ini = recorta(fonte, 'function inicioDoPeriodo(periodo)')
  const per = new Function('agoraCerto', ini + '\nreturn inicioDoPeriodo')(() => Date.parse('2026-10-23T15:30:00-03:00'))
  vale('Hoje comeca a meia-noite de Brasilia', per('hoje') === Date.parse('2026-10-23T00:00:00-03:00') / 1000, String(per('hoje')))
  vale('7 dias e hoje mais os 6 anteriores', per('7d') === Date.parse('2026-10-17T00:00:00-03:00') / 1000, String(per('7d')))
  vale('Este mes comeca no dia 1', per('mes') === Date.parse('2026-10-01T00:00:00-03:00') / 1000, String(per('mes')))
  const pre = leia('preload.js')
  vale('o preload da barra deixa passar a area e a marcacao', /'sw:area'/.test(pre) && /'sw:marcacao'/.test(pre))
  vale('a pagina da barra carrega o crm.js', /<script src="crm\.js"><\/script>/.test(leia('ui/index.html')))
}

// ══ FECHOU O APP, DESLIGA OS INTERRUPTORES; TETO DE ABERTOS DA OPERACAO (31/10/2026) ══════════
//
// "Sempre que alguem fechasse o aplicativo, ele tambem parasse de receber leads (...) quando ele
// acessasse novamente o aplicativo, ele teria que ligar novamente" (Bruno). O worker ja desliga
// pelo aluguel vencido; o aviso do app e o que faz valer NA HORA, sem esperar a nuvem.
{
  console.log('\nfechou o app / teto de abertos da operacao')
  const fonte = leia('main.js')
  const corpo = recorta(fonte, 'function avisaFechando(por)')
  const pedidos = []
  const monta = (token) => new Function('config', 'EH_TESTE', 'anota', 'maquinaId', 'fetch',
    'let avisouFechando = null\n' + corpo + '\nreturn { avisaFechando, zera: () => { avisouFechando = null } }')(
    { token, apiBase: 'https://x.dev/' }, false, () => {}, () => 'maq-1',
    (url, op) => { pedidos.push({ url, op }); return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true, desligou: 3 }) }) })
  const F = monta('tk-1')
  await F.avisaFechando('fechou o app')
  const p0 = pedidos[0] || { op: { headers: {} } }
  vale('o aviso vai pro POST /api/swweb/fechando', pedidos.length === 1 && p0.url === 'https://x.dev/api/swweb/fechando' && p0.op.method === 'POST', JSON.stringify(pedidos.map((x) => x.url)))
  vale('com o token e com a maquina (o servidor ignora os alugueis DESTA maquina)',
    p0.op.headers.Authorization === 'Bearer tk-1' && p0.op.headers['x-sw-maquina'] === 'maq-1', JSON.stringify(p0.op.headers))
  await F.avisaFechando('fechou o app')
  vale('uma vez so por login: o X e o before-quit nao mandam dois', pedidos.length === 1, String(pedidos.length))
  F.zera(); await F.avisaFechando('saiu da conta')
  vale('depois de entrar de novo, o proximo fechamento avisa de novo', pedidos.length === 2, String(pedidos.length))
  pedidos.length = 0
  await monta('').avisaFechando('fechou o app')
  vale('sem token nao manda nada', pedidos.length === 0, String(pedidos.length))
  const sai = recorta(fonte, 'async function saiGuardando()')
  vale('fechar pelo X avisa ANTES de fechar os numeros (o lead para de chegar agora, nao em 5 min)',
    sai.indexOf("avisaFechando('fechou o app')") > 0 && sai.indexOf("avisaFechando('fechou o app')") < sai.indexOf('fechaNumero(nk)'))
  vale('e o fechamento espera o aviso junto com a nuvem', /Promise\.allSettled\(\[\.\.\.despedidas\.values\(\), aviso\]\)/.test(sai))
  const iSair = fonte.indexOf("ipcMain.handle('sw:sair'")
  const trechoSair = fonte.slice(iSair, fonte.indexOf("config.token = ''", iSair))
  vale('sair da conta avisa antes de fechar os numeros e de apagar o token',
    trechoSair.indexOf("avisaFechando('saiu da conta')") > 0 && trechoSair.indexOf("avisaFechando('saiu da conta')") < trechoSair.indexOf('fechaNumero(nk)'))
  const iQuit = fonte.indexOf("app.on('before-quit'")
  vale('o before-quit tambem avisa (X sem numero aberto nao passa pelo saiGuardando)',
    iQuit > 0 && /avisaFechando\('fechou o app'\)/.test(fonte.slice(iQuit, iQuit + 900)))
  vale('entrar de novo rearma o aviso', /avisouFechando = null[^\n]*login novo/.test(fonte))
  // O TETO: o servidor manda e vence o do disco; a tela da direcao grava no servidor, nao aqui.
  vale('a lista traz o teto da operacao e ele vence o do disco', /const op = Math\.floor\(Number\(d\.config\.maxAbertos\) \|\| 0\)/.test(fonte) && /config\.maxAbertos = op/.test(fonte))
  const iTeto = fonte.indexOf("ipcMain.handle('sw:teto'")
  const trechoTeto = fonte.slice(iTeto, iTeto + 1600)
  vale('so a direcao muda o teto', /if \(!config\.direcao\) return \{ ok: false/.test(trechoTeto))
  vale('e muda NO SERVIDOR, gravando aqui so o que ele confirmou',
    trechoTeto.indexOf("/api/swweb/config") > 0 && trechoTeto.indexOf('/api/swweb/config') < trechoTeto.indexOf('config.maxAbertos = Math.max'))
}

// ══ A VERSAO DE COBRADOR (31/10/2026) ═════════════════════════════════════════════════════════
// As regras da agenda e da ficha moram no ui/cob-comum.js e decidem o que o cobrador cobra hoje.
// Aqui elas rodam DE VERDADE (o arquivo e carregado inteiro, com uma janela de mentira), com um
// relogio fixo: 31/10/2026 15:00 na hora da maquina.
{
  console.log('\nA VERSAO DE COBRADOR')
  const vm = await import('node:vm')
  const janela = {}
  const ctx = vm.createContext({ window: janela, document: { getElementById: () => null, createElement: () => ({}), head: { appendChild() {} } }, CSS: { escape: (x) => x } })
  vm.runInContext(leia('ui/cob-comum.js'), ctx)
  const C = janela.SWCob
  vale('o cob-comum.js carrega e expoe as regras', !!(C && C.agenda && C.fichaHtml && C.ligaFicha))
  const AGORA = new Date(2026, 9, 31, 15, 0, 0).getTime()
  const p2 = (n) => String(n).padStart(2, '0')
  const ag = (d, h) => { const x = new Date(2026, 9, 31 + d, h, 0, 0); return x.getFullYear() + '-' + p2(x.getMonth() + 1) + '-' + p2(x.getDate()) + 'T' + p2(x.getHours()) + ':00' }
  const P = (id, o) => ({ id, nome: id, valor: 100, saldo: 100, pago: false, col: 'Entregues', agend: '', ...o })
  const lista = [
    P('ontem', { agend: ag(-1, 10) }),
    P('hoje_cedo', { agend: ag(0, 9) }),            // ja passou a hora, mas e HOJE: fica em Hoje, nao em atrasado
    P('hoje_noite', { agend: ag(0, 21) }),
    P('amanha', { agend: ag(1, 9) }),
    P('sem_data', { saldo: 50 }), P('sem_data_maior', { saldo: 500 }),
    P('retirada', { col: 'Retirar nos Correios', agend: ag(-3, 9) }),
    P('pago_com_retorno', { pago: true, agend: ag(-2, 9) }),     // pago nunca e atrasado
    P('pago_hoje_marcado', { pago: true, agend: ag(0, 16) }),    // pago com retorno HOJE (regra de 30/08 da dash): so no calendario, verde, conta em hoje
    P('pago_amanha_marcado', { pago: true, agend: ag(1, 11) }),
    P('cancelado', { col: 'Cancelado sem Custo', agend: ag(-5, 9) }),   // fora da fila: nao e trabalho
    P('na_rua', { col: 'Saiu para Entrega' }), P('enviado', { col: 'Enviados' }),
    P('a_enviar', { col: 'A Enviar', agend: ag(-1, 9) }),       // retorno em pedido que nem saiu: nao e cobranca
    P('pago_hoje', { pago: true, col: 'Pagos', vc: true, pagoTs: new Date(2026, 9, 31, 11, 0).getTime(), valor: 297 }),
    P('pago_ontem', { pago: true, col: 'Pagos', vc: true, pagoTs: new Date(2026, 9, 30, 11, 0).getTime(), valor: 197 }),
  ]
  const a = C.agenda(lista, AGORA)
  const ids = (l) => l.map((x) => x.id).join(',')
  vale('atrasado = na fila e com retorno de ANTES de hoje (o mais velho primeiro)', ids(a.atrasados) === 'retirada,ontem', ids(a.atrasados))
  vale('hoje = retorno de hoje, inclusive o de 9h que ja passou', ids(a.hoje) === 'hoje_cedo,hoje_noite', ids(a.hoje))
  vale('proximos = depois de hoje', ids(a.proximos) === 'amanha', ids(a.proximos))
  vale('sem retorno = na fila sem data, o maior valor primeiro', ids(a.semRetorno) === 'sem_data_maior,sem_data', ids(a.semRetorno))
  vale('chegando = enviado e saindo pra entrega, quem esta na rua primeiro', ids(a.chegando) === 'na_rua,enviado', ids(a.chegando))
  vale('pago, cancelado e pedido que nem saiu NUNCA entram na fila', !/pago_com_retorno|pago_hoje_marcado|pago_amanha_marcado|cancelado|a_enviar/.test(ids([...a.atrasados, ...a.hoje, ...a.proximos, ...a.semRetorno])))
  vale('recebido hoje soma so o que foi pago hoje e passou pela cobranca', a.pagosHoje.length === 1 && a.recebidoHoje === 297, a.recebidoHoje)
  vale('valor digitado le virgula como decimal e ponto como milhar', C.valorDigitado('1.000,50') === 1000.5 && C.valorDigitado('297,00') === 297 && C.valorDigitado('297.5') === 297.5 && C.valorDigitado('1.500') === 1500 && isNaN(C.valorDigitado('')))
  // OS ATALHOS POR DIA (05/11/2026, o Bruno: "nenhum lead retorna daqui a 1 hora (...) a partir de
  // 1 dia, 2 dias, 7 dias, 10 dias, algo assim"). AGORA e sabado 31/10 15:00.
  const at = C.atalhosRetorno(AGORA)
  vale('os atalhos de retorno sao por DIA, todos as 9h (amanha, 2, 3, 7, 10 e 15 dias), no formato do agend',
    at.map((x) => x.rot).join('|') === 'Amanhã|2 dias|3 dias|7 dias|10 dias|15 dias' && at.every((x) => /^\d{4}-\d\d-\d\dT09:00$/.test(x.v)) && at[0].v === ag(1, 9) && at[3].v === ag(7, 9) && at[5].v === ag(15, 9), JSON.stringify(at.map((x) => x.v)))
  vale('nada de "daqui 1 h" nem "hoje 18h": o atalho mais perto e amanha, em qualquer hora do dia', !at.some((x) => /1 h|Hoje/.test(x.rot)) && at.every((x) => Date.parse(x.v) > AGORA + 12 * 3600000) && C.atalhosRetorno(new Date(2026, 9, 31, 8, 0).getTime())[0].v === ag(1, 9))
  vale('cada atalho diz o dia por extenso (sai no passar do mouse)', at[0].quando === 'Amanhã · 01/11 às 09:00' && at[3].quando === 'Sábado · 07/11 às 09:00', at[0].quando + ' | ' + at[3].quando)
  // O CALENDARIO DA FICHA (05/11/2026, "esse calendario esta muito feio (...) deixa no design padrao da
  // nossa dash"): o estado inicial e a grade. 31/10/2026 e sabado; novembro comeca num domingo.
  const st = C.calInicial({ agend: '' }, AGORA)
  vale('calendario da ficha: sem retorno, nasce em amanha as 9h, no mes de amanha', st.dia === '2026-11-01' && st.hh === '09' && st.mm === '00' && st.ano === 2026 && st.mes === 10, JSON.stringify(st))
  const st2 = C.calInicial({ agend: '2026-11-13T14:35' }, AGORA)
  vale('com retorno marcado, nasce nele, com hora e minuto exatos', st2.dia === '2026-11-13' && st2.hh === '14' && st2.mm === '35' && st2.mes === 10, JSON.stringify(st2))
  const st3 = C.calInicial({ agend: '2026-10-20T10:00' }, AGORA)
  vale('retorno atrasado nao serve de ponto de partida: vai pra amanha as 9h', st3.dia === '2026-11-01' && st3.hh === '09', JSON.stringify(st3))
  const out = C.calFicha({ ano: 2026, mes: 9, dia: '2026-11-01', hh: '09', mm: '00' }, AGORA)
  vale('outubro: "Outubro de 2026", D S T Q Q S S, hoje (31) marcado e sem "passado", os 34 dias antes desabilitados, nenhum escolhido na tela',
    /<b>Outubro de 2026<\/b>/.test(out) && /fx-cal-sem"><span>D<\/span><span>S<\/span><span>T<\/span><span>Q<\/span><span>Q<\/span><span>S<\/span><span>S<\/span><\/div>/.test(out)
    && /class="fx-cal-d hoje" data-acao="cal-dia" data-v="2026-10-31">31</.test(out) && (out.match(/ disabled>/g) || []).length === 34 && !/fx-cal-d[^"]* sel"/.test(out), out.slice(0, 200))
  const nov = C.calFicha(st2, AGORA)
  vale('novembro: o dia escolhido sai no verde, nada desabilitado, 13 horas de 08h a 20h com a 14 marcada, :00/:30, e o pe diz quando',
    /class="fx-cal-d sel" data-acao="cal-dia" data-v="2026-11-13">13</.test(nov) && !/ disabled>/.test(nov) && (nov.match(/data-acao="cal-hora"/g) || []).length === 13
    && /class="fx-cal-h sel" data-acao="cal-hora" data-v="14">14h</.test(nov) && /data-acao="cal-min" data-v="30">:30</.test(nov) && /fx-cal-escolhido">Sexta · 13\/11 às 14:35</.test(nov), nov.slice(nov.indexOf('fx-cal-pe'), nov.indexOf('fx-cal-pe') + 80))
  vale('dezembro entra como "fora" (mes seguinte na mesma grade)', /class="fx-cal-d fora" data-acao="cal-dia" data-v="2026-12-01">1</.test(nov))
  const raizCom = (cal, armado, com) => ({ querySelector: (s) => s === '.fx-cal' ? { hidden: !cal } : s === '[data-armado="1"]' ? (armado ? {} : null) : s === '.fx-com' ? { value: com || '' } : null, contains: () => false })
  vale('a ficha esta "ocupada" com o calendario aberto, com o botao armado ou com comentario escrito; senao, livre pra releitura',
    C.fichaOcupada(raizCom(true)) === true && C.fichaOcupada(raizCom(false, true)) === true && C.fichaOcupada(raizCom(false, false, ' ' + 'combinou sexta')) === true && C.fichaOcupada(raizCom(false, false, '  ')) === false && C.fichaOcupada(null) === false)
  vale('o que falta e o que ja entrou saem do saldo do servidor', C.faltaDe({ valor: 297, saldo: 147 }) === 147 && C.jaPagoDe({ valor: 297, saldo: 147 }) === 150 && C.faltaDe({ valor: 297 }) === 297 && C.jaPagoDe({ valor: 297 }) === 0 && C.faltaDe({ valor: 297, saldo: 0 }) === 297)
  const pedido = { ...P('9', { col: 'Pagos', pago: true, pagoTs: AGORA }), wa: '11911110000', links: { pix: 'https://pix', rastreio: 'https://r' }, comentarios: [], hist: [] }
  const htmlPainel = C.fichaHtml(pedido, { enviar: true })
  const htmlQuadro = C.fichaHtml({ ...pedido, pago: false, col: 'Entregues' }, { conversa: true })
  vale('ficha do painel tem "Enviar" (manda na conversa); a do quadro nao, mas abre a conversa',
    /data-acao="enviar"/.test(htmlPainel) && !/data-acao="enviar"/.test(htmlQuadro) && /data-acao="conversa"/.test(htmlQuadro) && !/data-acao="conversa"/.test(htmlPainel))
  vale('pedido pago nao oferece o painel de pagamento e sai pra qualquer etapa (03/12/2026)', !/data-acao="pg-modo"/.test(htmlPainel) && /value="Enviados"/.test(htmlPainel) && /value="Frustrados"/.test(htmlPainel) && !/value="Pagos"/.test(htmlPainel))
  vale('pedido em aberto nao oferece Pagos no "mudar etapa" (pago pede o valor, no painel de pagamento)', !/value="Pagos"/.test(htmlQuadro) && /data-acao="pg-modo" data-v="tudo"/.test(htmlQuadro))
  // PAGAMENTO PARCIAL E O CAMPO SEM ROTULO (05/11/2026)
  const nb = (s) => String(s).replace(/ /g, ' ')
  vale('a ficha nao tem o rotulo "Valor recebido" nem o campo nativo de data; o valor diz o que e so pro leitor de tela',
    !/Valor recebido</.test(htmlQuadro) && !/datetime-local|agend-campo/.test(htmlQuadro) && /aria-label="Valor"/.test(htmlQuadro) && /data-acao="cal-abre"/.test(htmlQuadro) && /class="fx-cal" hidden/.test(htmlQuadro))
  // O PAINEL DE PAGAMENTO COM ICONES (17/11/2026, pedido do Bruno com os audios do Bryan)
  vale('pedido em aberto oferece os dois cartoes (pagou tudo, uma parte) e o painel nasce fechado; pago nao tem nenhum',
    /data-acao="pg-modo" data-v="tudo"[^>]*>[\s\S]*?Pagou tudo/.test(htmlQuadro) && /data-acao="pg-modo" data-v="parte"[^>]*>[\s\S]*?Uma parte/.test(htmlQuadro) && /class="fx-pg" hidden/.test(htmlQuadro)
    && !/data-acao="pg-modo"/.test(htmlPainel) && !/data-acao="pago"|data-acao="parcial"/.test(htmlQuadro))
  vale('as quatro linhas com icone: valor, pagou em (Hoje, Ontem, calendario), proximo (Amanha, 7, 15, 30 dias, calendario) e print (Colar, Arquivo)',
    /data-acao="pg-quando" data-v="\d{4}-\d\d-\d\d">Hoje</.test(htmlQuadro) && />Ontem</.test(htmlQuadro) && (htmlQuadro.match(/data-acao="pg-prox"/g) || []).length === 4
    && /data-linha="prox"/.test(htmlQuadro) && /data-acao="pg-colar"/.test(htmlQuadro) && /data-acao="pg-arquivo"/.test(htmlQuadro) && (htmlQuadro.match(/data-acao="pg-cal"/g) || []).length === 2)
  const parcial = nb(C.fichaHtml({ ...pedido, pago: false, col: 'Entregues', valor: 297, saldo: 147, spg: 'Parcial', pagamentos: [{ valor: 150, data: '03/11/2026', quem: 'Haynan', obs: '' }] }, {}))
  vale('com parcela registrada: a barra diz o que entrou e o que falta, lista a parcela, e o cartao vira "Quitou"',
    /<b>R\$ 150,00<\/b> de R\$ 297,00<\/span><span>falta <b>R\$ 147,00<\/b>/.test(parcial) && /fx-barra"><i style="width:51%">/.test(parcial) && /03\/11 · R\$ 150,00<\/span>/.test(parcial) && />Quitou</.test(parcial) && /fx-parc-tag/.test(parcial),
    parcial.slice(parcial.indexOf('fx-prog'), parcial.indexOf('fx-prog') + 160))
  vale('sem parcela a ficha nao mostra a barra', !/fx-prog/.test(htmlQuadro) && />Pagou tudo</.test(htmlQuadro))
  vale('a coluna do parcial: quem pagou parte e nao quitou, de qualquer etapa do caminho menos Requer Atencao (07/12); pago e perda nao',
    C.ehParcial({ valor: 297, saldo: 147 }) && !C.ehParcial({ valor: 297, saldo: 297 }) && !C.ehParcial({ valor: 297, saldo: 0, pago: true }) && !C.ehParcial({ valor: 297 })
    && C.colunaDoQuadro({ valor: 297, saldo: 147, col: 'Entregues' }) === 'Parcial' && C.colunaDoQuadro({ valor: 297, saldo: 147, col: 'Retirar nos Correios' }) === 'Parcial'
    && C.colunaDoQuadro({ valor: 297, saldo: 147, col: 'Requer Atenção' }) === 'Requer Atenção'
    && C.colunaDoQuadro({ valor: 297, saldo: 147, col: 'Devolvido com Reverso' }) === 'Devolvido com Reverso' && C.colunaDoQuadro({ valor: 297, col: 'Entregues' }) === 'Entregues')
  vale('de Requer Atencao de volta pro parcial: a etapa de antes pelo historico da ficha; sem historico ou de antes fora do caminho, Cobranca',
    C.etapaAntesDaAtencao([{ de: 'Enviado', para: 'Cobrança' }, { de: 'Cobrança', para: 'Requer Atenção' }]) === 'Entregues'
    && C.etapaAntesDaAtencao([{ de: 'Retirar nos Correios', para: 'Requer Atenção' }, { de: 'Requer Atenção', para: 'Requer Atenção' }]) === 'Retirar nos Correios'
    && C.etapaAntesDaAtencao([{ de: 'Enviados', para: 'Requer Atenção' }]) === 'Enviados'
    && C.etapaAntesDaAtencao([{ de: 'Pagos', para: 'Requer Atenção' }]) === 'Entregues' && C.etapaAntesDaAtencao([{ de: 'Roubos', para: 'Requer Atenção' }]) === 'Entregues'
    && C.etapaAntesDaAtencao([]) === 'Entregues' && C.etapaAntesDaAtencao(undefined) === 'Entregues')
  vale('o quadro tem a coluna "Pagamento parcial" logo antes de Pagos', C.QUADRO.map((c) => c.id).join('>').endsWith('Requer Atenção>Parcial>Pagos') && C.colDef('Parcial').lbl === 'Pagamento parcial')
  vale('uma parte que cobre o que falta vira quitacao', C.modoEfetivo('parte', 147, 147) === 'tudo' && C.modoEfetivo('parte', 100, 147) === 'parte' && C.modoEfetivo('tudo', 10, 147) === 'tudo')
  const pp = C.patchPagamento({ modo: 'parte', valor: 250, quando: '2026-11-16', prox: '2026-11-30T09:00', jaPago: 0, spg: 'Pendente', col: 'Cobrança', comentario: { tx: 'x' } })
  vale('patch da parte: parcela com o dia, proximo = retorno, sem spg nem coluna, com o comentario e o "antes"',
    pp.pagamento_add.valor === 250 && pp.pagamento_add.quando === '2026-11-16' && pp.agend === '2026-11-30T09:00' && !('spg' in pp) && !('col' in pp) && pp.comment_add.tx === 'x' && pp.antes.col === 'Cobrança', JSON.stringify(pp))
  const pt = C.patchPagamento({ modo: 'tudo', valor: 297, quando: '2026-11-16', jaPago: 0, spg: 'Pendente', col: 'Cobrança' })
  vale('patch do pagou tudo: Pago, Pagos, valor e o dia (pago_quando), sem parcela', pt.spg === 'Pago' && pt.col === 'Pagos' && pt.valor_neg === 297 && pt.pago_quando === '2026-11-16' && !pt.pagamento_add, JSON.stringify(pt))
  const pq = C.patchPagamento({ modo: 'tudo', valor: 147, quando: '2026-11-17', jaPago: 150, spg: 'Parcial', col: 'Cobrança' })
  vale('patch do quitou: o resto vira parcela e o valor e a soma', pq.spg === 'Pago' && pq.valor_neg === 297 && pq.pagamento_add.valor === 147 && pq.pagamento_add.quando === '2026-11-17', JSON.stringify(pq))
  const tp = nb(C.textoPagamento({ modo: 'parte', valor: 250, quando: '2026-11-16', prox: '2026-11-30T09:00', falta: 500 }))
  vale('a anotacao da parte diz quanto, quando, quanto falta e o proximo', tp === 'Pagou R$ 250,00 em 16/11. Falta R$ 250,00, próximo pagamento 30/11.', tp)
  // (AGORA e 31/10/2026, 15h)
  const cq = C.calDia({ ano: 2026, mes: 9, sel: '2026-10-30' }, AGORA, 'quando')
  const cqNov = C.calDia({ ano: 2026, mes: 10, sel: '' }, AGORA, 'quando')
  vale('o calendario do "pagou em" nao deixa escolher depois de hoje', /class="fx-cal-d sel" data-acao="pg-cal-dia" data-para="quando" data-v="2026-10-30">30</.test(cq) && /data-v="2026-11-01"[^>]* disabled>/.test(cqNov) && !/data-v="2026-10-31"[^>]* disabled>/.test(cq), '')
  const cp = C.calDia({ ano: 2026, mes: 9, sel: '' }, AGORA, 'prox')
  vale('o do proximo so deixa de amanha em diante', /data-v="2026-10-31"[^>]* disabled>/.test(cp) && !/data-v="2026-11-01"[^>]* disabled>/.test(cp), '')
  const raizPg = (pgAberto) => ({ querySelector: (s) => s === '.fx-pg' ? { hidden: !pgAberto } : s === '.fx-com' ? { value: '' } : null, contains: () => false })
  vale('o painel de pagamento aberto segura a releitura de fundo', C.fichaOcupada(raizPg(true)) === true && C.fichaOcupada(raizPg(false)) === false)
  // O LAPIS E A IMAGEM DOS COMENTARIOS, E AS FRASES PRONTAS (17/11/2026, audios do Bryan)
  const coms = C.fichaHtml({ ...pedido, pago: false, col: 'Entregues', comentarios: [
    { quem: 'Bryan', tx: 'liguei', quando: '16/11 10:00', time: '16/11 10:00', who: 'b', meu: true },
    { quem: 'Kevin', tx: 'vendi', quando: '15/11 10:00', time: '15/11 10:00', who: 'k', meu: false },
    { quem: 'Bryan', tx: 'comprovante', quando: '14/11 10:00', time: '14/11 10:00', who: 'b', meu: true, tipo: 'image', url: 'https://x/a.png?exp=1&sig=2' },
  ] }, { prontos: ['Cliente não atendeu'], podeProntos: true })
  vale('o lapis so aparece no comentario de texto que e dele; a imagem tem "Ver imagem"',
    (coms.match(/data-acao="com-edita"/g) || []).length === 1 && /data-acao="com-edita" data-i="0"/.test(coms) && /data-acao="com-img" data-i="2"/.test(coms) && !/\[imagem\]/.test(coms))
  vale('o campo do comentario tem o botao de imagem', /data-acao="com-print"/.test(coms))
  vale('com permissao, o lapis das frases prontas aparece; sem, nao',
    /data-acao="prontos-edita"/.test(coms) && !/data-acao="prontos-edita"/.test(C.fichaHtml({ ...pedido, pago: false }, { prontos: ['a'] })))
  vale('o nome do cliente sai escapado (nada de HTML do pedido na tela)', !/<img/.test(C.fichaHtml({ ...pedido, nome: '<img src=x onerror=1>' }, {})))

  // COPIAR DADOS E ABRIR O LINK (05/11/2026, pedido do Haynan via Bruno): a ficha ganha o "Copiar
  // dados" (o mesmo bloco do "Copiar tudo" das Aceitacoes da dash) e o botao de abrir o link no
  // navegador ganha a palavra "Abrir" (era so um icone e ele nao achou).
  const joselina = { ...pedido, pago: false, col: 'Entregues', nome: 'Joselina Da Silva', cpf: '65515129768', wa: '22997980020', email: '', end: 'Estrada Carvão', num: '38', comp: '', bairro: 'Parque Aurora', cidade: 'Campos dos Goytacazes', uf: 'RJ', cep: '28026450', prod: 'Glico Six - 4 Meses', valor: 497, mod: 'entrega' }
  const semNbsp = (s) => String(s).replace(/ /g, ' ')
  const txt = semNbsp(C.textoDados(joselina))
  vale('copiar dados: nome, CPF, WhatsApp, endereco, CEP, produto, valor e pagamento, no bloco das Aceitacoes',
    txt === 'Joselina Da Silva\nCPF: 655.151.297-68\nWhatsApp: (22) 99798-0020\n\nEstrada Carvão, 38\nParque Aurora - Campos dos Goytacazes/RJ\nCEP: 28026-450\n\nProduto: Glico Six - 4 Meses\nValor: R$ 497,00\nPagamento: Na entrega (COD)', JSON.stringify(txt))
  const txt2 = semNbsp(C.textoDados({ ...joselina, comp: 'Fundos', email: 'j@x.com', mod: 'antecipado', cpf: '', cep: '' }))
  vale('copiar dados: complemento, e-mail e antecipado entram; sem CPF e sem CEP as linhas somem',
    txt2 === 'Joselina Da Silva\nWhatsApp: (22) 99798-0020\nE-mail: j@x.com\n\nEstrada Carvão, 38 - Fundos\nParque Aurora - Campos dos Goytacazes/RJ\n\nProduto: Glico Six - 4 Meses\nValor: R$ 497,00\nPagamento: Antecipado', JSON.stringify(txt2))
  vale('copiar dados: CPF e CEP que ja vem com pontuacao nao ganham pontuacao em dobro', /CPF: 655\.151\.297-68\n/.test(C.textoDados({ ...joselina, cpf: '655.151.297-68', cep: '28026-450' })) && /CEP: 28026-450\n/.test(C.textoDados({ ...joselina, cpf: '655.151.297-68', cep: '28026-450' })))
  vale('copiar dados: pedido so com nome nao deixa linha vazia', C.textoDados({ nome: 'Fulano' }) === 'Fulano\n\nPagamento: Na entrega (COD)', JSON.stringify(C.textoDados({ nome: 'Fulano' })))
  const hJ = C.fichaHtml(joselina, { conversa: true })
  vale('a ficha tem o botao "Copiar dados" no cabecalho, no quadro e no painel',
    /data-acao="copiar-dados"[^>]*>[^<]*<svg[\s\S]*?<\/svg>Copiar dados<\/button>/.test(hJ) && /data-acao="copiar-dados"/.test(C.fichaHtml(joselina, { enviar: true })))
  vale('o botao de abrir o link no navegador tem a palavra "Abrir"', /data-acao="abrir-link"[^>]*title="Abrir no navegador">[\s\S]*?<\/svg>Abrir<\/button>/.test(hJ), hJ.slice(hJ.indexOf('abrir-link') - 10, hJ.indexOf('abrir-link') + 260))
  const fonteCob = leia('ui/cob-comum.js')
  vale('o clique em Copiar dados copia o bloco pelo adaptador da tela', /acao === 'copiar-dados'[\s\S]{0,80}ad\.copiar\(textoDados\(p\)\)/.test(fonteCob))

  const m = leia('main.js')
  vale('o modo sai do cargo que o /api/swweb/numeros manda', /cargoAtual = String\(\(d && d\.cargo\) \|\| ''\)\.toLowerCase\(\)/.test(m))
  vale('mudou o modo: o roteiro e relido e as duas telas sao avisadas', /roteiro = null; roteiroEm = 0/.test(m) && /avisaPainel\('swp:modo'/.test(m) && /avisaCasca\('sw:modo'/.test(m))
  vale('o cobrador abre todos os numeros dele no inicio (so o banido fica)', /modoCobranca\(\) \? n\.banido : \(n\.apto === false \|\| n\.ligado === false\)/.test(m))
  vale('gravar no pedido vai pela rota da dash (/api/lead/:id com patch)', /'\/api\/lead\/' \+ encodeURIComponent\(lid\)/.test(m) && /body: JSON\.stringify\(\{ patch \}\)/.test(m))
  vale('abrir link so aceita http(s)', /if \(!\/\^https\?:\\\/\\\/\/i\.test\(u\)\) return \{ ok: false \}/.test(m))
  const iConv = m.indexOf("ipcMain.handle('sw:cob-conversa'")
  const conv = m.slice(iConv, iConv + 3400)
  // 03/11/2026, pedido do Bruno: o icone abre o numero em que o cliente JA FALOU com o cobrador; nunca
  // falou, o numero da tela; depois qualquer conectado.
  vale('conversa: o numero em que o cliente ja falou vem antes do da tela, e o da tela antes de qualquer outro',
    conv.indexOf('await vinculadoCob(f, meus)') > 0 && conv.indexOf('await vinculadoCob(f, meus)') < conv.indexOf('ativoAgora && abertos.has(ativoAgora)') && conv.indexOf('ativoAgora && abertos.has(ativoAgora)') < conv.indexOf('const outro'))
  vale('conversa: numero Restrito nao e escolhido sozinho', /naoRestrito\(ativoAgora\)/.test(conv) && /prontoCob\(k\) && !destacados\.has\(k\) && naoRestrito\(k\)/.test(conv))
  vale('conversa: o vinculado fechado abre (e a conversa vem quando ficar pronto); quebrado cede pro da tela',
    /if \(!abertos\.has\(nkV\)\) \{\n\s*crmPendente = /.test(conv) && /abertos\.has\(nkV\) && !quebradoCob\(nkV\)/.test(conv))
  {
    const fn = new Function(recorta(m, 'function numKey(') + '\n' + recorta(m, 'function numeroVinculadoCob(') + '\nreturn numeroVinculadoCob')()
    const meus = [{ numero: '(15) 99286-0587' }, { numero: '(11) 92733-5679' }, { numero: '(15) 99198-0514' }]
    const v = (l) => { const r = fn(l, meus); return r ? r.numero : null }
    vale('vinculado: o da mensagem mais recente do cliente ganha', v([{ n8: '92860587', ts: 100 }, { n8: '27335679', ts: 300 }, { n8: '91980514', ts: 200 }]) === '(11) 92733-5679')
    vale('vinculado: numero que nao e dele (ou banido, fora da lista) nao conta', v([{ n8: '11112222', ts: 900 }, { n8: '92860587', ts: 10 }]) === '(15) 99286-0587')
    vale('vinculado: ninguem falou, ninguem vinculado (o app abre no da tela)', v([]) === null && v([{ n8: '92860587', ts: 0 }]) === null)
    vale('vinculado: a pagina e o servidor votando no mesmo numero nao atrapalham', v([{ n8: '91980514', ts: 50 }, { n8: '91980514', ts: 70 }, { n8: '92860587', ts: 60 }]) === '(15) 99198-0514')
  }
  const ag2 = m.indexOf('async function vinculadoCob(')
  const vc = m.slice(ag2, ag2 + 1400)
  vale('vinculado: pergunta a pagina de cada numero dele e o servidor, os dois com prazo curto',
    /__swConversaCom/.test(vc) && /perguntaPagina\(s\.view\.webContents, [\s\S]{0,140}?, 4000\)/.test(vc) && /\/api\/swweb\/cobranca\/contato\?phone=/.test(vc) && /comoE\(\), 5000\)/.test(vc) && /Promise\.allSettled/.test(vc))

  // ENTRARAM EM CONTATO (03/11/2026): sai da coluna em que estava e vai pra primeira
  const lc = [
    P('esperando', { agend: ag(1, 9), contato: AGORA - 600000 }),       // tinha retorno amanha: vai pra contato
    P('a_caminho', { col: 'Enviados', contato: AGORA - 60000 }),        // chegando tambem
    P('pago_escreveu', { pago: true, col: 'Pagos', contato: AGORA }),   // pago nao e cobranca
    P('normal', { agend: ag(1, 10) }),
  ]
  const a2 = C.agenda(lc, AGORA)
  vale('contato: quem escreveu sai de Proximos/Chegando e vai pra coluna, o mais recente primeiro', ids(a2.contato) === 'a_caminho,esperando' && ids(a2.proximos) === 'normal' && !a2.chegando.length, JSON.stringify({ c: ids(a2.contato), p: ids(a2.proximos) }))
  vale('contato: pedido pago que escreveu nao entra (nao e cobranca)', !a2.contato.some((x) => x.id === 'pago_escreveu'))
  vale('contato: a fila conta quem esta na cobranca e escreveu', a2.fila === 2, String(a2.fila))
  vale('contato: "escreveu ha quanto" le minuto, hora e dia', C.haQuanto(AGORA - 20000, AGORA) === 'agora' && C.haQuanto(AGORA - 12 * 60000, AGORA) === 'há 12 min' && C.haQuanto(AGORA - 3 * 3600000, AGORA) === 'há 3 h' && /^ontem \d\d:\d\d$/.test(C.haQuanto(AGORA - 20 * 3600000, AGORA)), C.haQuanto(AGORA - 20 * 3600000, AGORA))

  // O COBRADOR LEVA DE QUALQUER ETAPA PRA QUALQUER ETAPA (03/12/2026, igual a dash e ao worker)
  const todas = C.TODAS.map((c) => c.id)
  vale('arrastar: de qualquer etapa pra qualquer etapa, menos pra ela mesma', todas.length === 13 && todas.every((a) => todas.every((b) => C.podeIrCob(a, b) === (a !== b))) && !C.podeIrCob('Enviados', 'Etapa Que Nao Existe'))
  const avisa = (de, para, spg) => C.saidaAvisada({ col: de, spg: spg || (de === 'Pagos' ? 'Pago' : 'Pendente') }, { col: para })
  vale('pop-up: toda saida de Pagos e de Roubos, e so elas', todas.every((a) => todas.every((b) => a === b || avisa(a, b) === (a === 'Pagos' || a === 'Roubos' ? a : ''))))
  vale('pop-up: deixar de ser pago sem mudar de etapa tambem; marcar pago e mexer no retorno nao',
    C.saidaAvisada({ col: 'Enviados', spg: 'Pago' }, { spg: 'Pendente' }) === 'Pagos' && !C.saidaAvisada({ col: 'Entregues', spg: 'Pendente' }, { spg: 'Pago', col: 'Pagos' }) && !C.saidaAvisada({ col: 'Pagos', spg: 'Pago' }, { agend: '' }))
  const pE = C.patchEtapa({ col: 'Pagos', colBruta: 'Pago', spg: 'Pago' }, 'Entregues'), pF = C.patchEtapa({ col: 'Pagos', colBruta: 'Pago', spg: 'Pago' }, 'Frustrados')
  vale('de Pagos pro caminho o pedido volta a dever; pra frustracao o pagamento fica', pE.spg === 'Pendente' && pE.col === 'Entregues' && pE.antes.col === 'Pago' && pE.antes.spg === 'Pago' && !('spg' in pF) && !('spg' in C.patchEtapa({ col: 'Enviados' }, 'Entregues')), JSON.stringify([pE, pF]))
  const hEt = C.fichaHtml({ ...pedido, col: 'Entregues', pago: false }, { conversa: true })
  const opts = (hEt.match(/<select class="fx-etapa">([\s\S]*?)<\/select>/) || [])[1] || ''
  vale('a ficha oferece todas as etapas no "mudar etapa", menos a dela e Pagos (que pede o valor)', ['A Enviar', 'Preparando', 'Enviados', 'Saiu para Entrega', 'Retirar nos Correios', 'Requer Atenção', 'Frustrados', 'Roubos', 'Devolvido com Reverso', 'Retornado', 'Cancelado sem Custo'].every((x) => opts.includes('value="' + x + '"')) && !/value="Pagos"|value="Entregues"/.test(opts), opts.replace(/<[^>]+>/g, '|').slice(0, 120))

  // TAGS NA FICHA (03/11/2026): as marcadas a mostra, o "+ Tag" com o resto do catalogo
  const cat = [{ id: 'vip', nome: 'VIP', cor: '#f0f' }, { id: 'promessa', nome: 'Prometeu pagar', cor: '#0af' }]
  const hT = C.fichaHtml({ ...pedido, tags: [{ id: 'vip', nome: 'VIP', cor: '#f0f' }] }, { conversa: true, tags: cat })
  vale('tags: a marcada aparece ligada e a outra so no "+ Tag"', /class="fx-tag on" data-acao="tag" data-v="vip"/.test(hT) && /data-acao="tags-abre"/.test(hT) && /<div class="fx-tags-lista" hidden><button class="fx-tag" data-acao="tag" data-v="promessa"/.test(hT))
  vale('tags: sem catalogo e sem tag, nada aparece (nada de caixa vazia)', !/fx-tags/.test(C.fichaHtml({ ...pedido, tags: [] }, { conversa: true, tags: [] })))
  vale('tags: o nome da tag sai escapado', !/<img/.test(C.fichaHtml({ ...pedido, tags: [] }, { tags: [{ id: 'x', nome: '<img src=x>', cor: '#000' }] })))

  // O CALENDARIO DO MES (05/11/2026): a Agenda de retornos da dash no app. A mesma lista de cima,
  // com o mesmo relogio fixo (31/10/2026 15:00).
  const cal = C.calendario(lista, AGORA)
  const kDia = (d) => C.chaveDia(new Date(2026, 9, 31 + d).getTime())
  const noDia = (d) => (cal.porDia.get(kDia(d)) || []).map((e) => e.p.id + ':' + e.u).join(',')
  vale('calendario: cada retorno no dia dele com a urgencia (pago fica verde, no meio pela hora); hoje tem tambem quem esta chegando, por ultimo e na rua primeiro',
    noDia(-1) === 'ontem:atrasado' && noDia(0) === 'hoje_cedo:hoje,pago_hoje_marcado:pago,hoje_noite:hoje,na_rua:rua,enviado:rua' && noDia(1) === 'amanha:agendado,pago_amanha_marcado:pago' && noDia(-3) === 'retirada:atrasado',
    JSON.stringify([noDia(-1), noDia(0), noDia(1), noDia(-3)]))
  vale('calendario: pago com retorno passado fica verde (nunca atrasado); cancelado e pedido que nem saiu ficam fora',
    noDia(-2) === 'pago_com_retorno:pago' && noDia(-5) === '' && ![...cal.porDia.values()].flat().some((e) => e.p.id === 'a_enviar'), JSON.stringify([noDia(-2), noDia(-5)]))
  // Os numeros do cartao "Atender hoje" da dash: hoje e marcados contam o pago, atrasado nunca.
  vale('calendario: os numeros do resumo (hoje e marcados com o pago; atrasados sem; chegando)', cal.n.hoje === 3 && cal.n.atrasados === 2 && cal.n.agendados === 2 && cal.n.chegando === 2, JSON.stringify(cal.n))
  vale('calendario: o dia de hoje sai da hora da maquina', cal.hojeK === '2026-10-31')
  vale('retorno so com a data e meia-noite LOCAL (Date.parse leria UTC e cairia no dia anterior, 21h)', C.chaveDia(C.quandoAgend({ agend: '2026-11-06' })) === '2026-11-06' && C.hora(C.quandoAgend({ agend: '2026-11-06' })) === '00:00', C.chaveDia(C.quandoAgend({ agend: '2026-11-06' })))
  const g = C.diasDaGrade(2026, 10)   // novembro de 2026 comeca num domingo e acaba numa segunda
  vale('grade: novembro de 2026 vai do domingo 1 ao sabado 5/12, em 5 linhas', g.length === 35 && g[0].k === '2026-11-01' && !g[0].fora && g[34].k === '2026-12-05' && g[34].fora && g[0].dom && !g[1].dom, JSON.stringify([g.length, g[0].k, g[34].k]))
  const g2 = C.diasDaGrade(2026, 9)   // outubro de 2026 comeca numa quinta
  vale('grade: outubro de 2026 comeca no domingo 27/9 (de fora) e tem os 31 dias', g2[0].k === '2026-09-27' && g2[0].fora && g2.length === 35 && g2.filter((d) => !d.fora).length === 31, JSON.stringify([g2[0].k, g2.length]))
  const g3 = C.diasDaGrade(2026, 7)   // agosto de 2026 comeca num sabado: precisa de 6 linhas
  vale('grade: mes que comeca no sabado precisa de 6 linhas', g3.length === 42 && g3[6].k === '2026-08-01' && g3[41].k === '2026-09-05', JSON.stringify([g3.length, g3[6].k, g3[41].k]))
  vale('grade: fevereiro de 2026 (comeca no domingo, 28 dias) cabe em 4 linhas', C.diasDaGrade(2026, 1).length === 28)
  vale('grade: virada de ano (dezembro -> janeiro) nao quebra', C.diasDaGrade(2026, 11)[C.diasDaGrade(2026, 11).length - 1].k === '2027-01-02' && C.diasDaGrade(2027, 0)[0].k === '2026-12-27')
  vale('remarcar: o dia muda e a hora fica; retorno sem hora vai pras 9h', C.agendNoDia('2026-11-06T10:30', '2026-11-08') === '2026-11-08T10:30' && C.agendNoDia('2026-11-06', '2026-11-08') === '2026-11-08T09:00')
  vale('o rotulo do mes e em portugues, minusculo, como na dash', C.mesRotulo(2026, 10) === 'novembro de 2026' && C.mesRotulo(2027, 2) === 'março de 2027')
}

// ── O LINK DE ENTREGA (04/11/2026): a mensagem do vendedor leva "sellwave.com.br/entrega" e o
//    agente completa com o telefone do cliente, pro servidor abrir o WhatsApp do cobrador DONO do
//    pedido. A funcao DE VERDADE, tirada do fonte.
{
  const fonte = leia('ui/agente.js')
  const pedaco = fonte.slice(fonte.indexOf('function linkDeEntrega'), fonte.indexOf('window.__swLinkDeEntrega'))
  const mk = (tel) => new Function('telefoneDaConversa', pedaco + '; return linkDeEntrega')(() => tel)
  const msg = 'Segue o contato do rapaz que vai acompanhar sua entrega:\n\nhttps://sellwave.com.br/entrega'
  const f = mk({ digits: '5511999998888', isLid: false })
  const out = f(msg, '5511999998888@c.us')
  vale('entrega: o link ganha o telefone do cliente em base 36', out.endsWith('https://sellwave.com.br/entrega/' + Number('5511999998888').toString(36)), out.slice(-40))
  vale('entrega: o codigo volta pro telefone certo', parseInt(out.split('/entrega/')[1], 36) === 5511999998888)
  vale('entrega: o resto da mensagem nao muda', out.startsWith('Segue o contato do rapaz que vai acompanhar sua entrega:\n\n'))
  vale('entrega: conversa por LID manda o link como esta', mk({ digits: '123456789012345', isLid: true })(msg, 'x@lid') === msg)
  vale('entrega: mensagem sem o link nao muda', f('Oi, tudo bem?', 'x') === 'Oi, tudo bem?')
  vale('entrega: link que ja tem codigo nao ganha outro', f('https://sellwave.com.br/entrega/abc123', 'x') === 'https://sellwave.com.br/entrega/abc123')
  vale('entrega: o agente usa a funcao no envio de texto', /sendTextMessage\(chatId, linkDeEntrega\(item\.texto/.test(fonte))
  // O NOME NOVO (04/11/2026, pedido do Bruno: "da a entender que o cliente vai clicar pra acompanhar o pedido")
  const msg2 = 'Segue o contato:\n\nhttps://sellwave.com.br/acompanhar-pedido'
  const out2 = f(msg2, 'x')
  vale('acompanhar-pedido: o link ganha o telefone do cliente', out2.endsWith('https://sellwave.com.br/acompanhar-pedido/' + Number('5511999998888').toString(36)), out2.slice(-50))
  vale('acompanhar-pedido: com codigo nao ganha outro', f('https://sellwave.com.br/acompanhar-pedido/abc123', 'x') === 'https://sellwave.com.br/acompanhar-pedido/abc123')
  vale('acompanhar-pedido: conversa por LID manda como esta', mk({ digits: '123456789012345', isLid: true })(msg2, 'x@lid') === msg2)
}

// ── A BUSCA DO QUADRO DO COBRADOR (04/11/2026) ────────────────────────────────────────────────
// Audio do Haynan: "a gente bota tudo certinho e ele nao aparece (...) dai tenta puxar o numero
// dele e tambem nao da". Duas coisas quebravam aqui: telefone era comparado contra a string
// FORMATADA do pedido, e nome so casava se a pessoa digitasse o pedaco exato.
{
  const src = fs.readFileSync(new URL('./ui/cobranca.js', import.meta.url), 'utf8')
  const ajuda = src.match(new RegExp('const digitos = [^' + String.fromCharCode(92) + 'n]+'))[0]
    + '\n' + src.match(new RegExp('const semAcento = [^' + String.fromCharCode(92) + 'n]+'))[0]
  const casa = new Function(ajuda + '\n' + recorta(src, 'function casaBuscaCob(') + '\nreturn casaBuscaCob')()
  const maria = { nome: 'Maria de Jesus Alves Silva', cidade: 'Fortaleza', uf: 'CE', prod: 'Glico Six', atNome: 'Kevin', wa: '(85) 99281-9003' }
  const bene = { nome: 'Benedita Goncalves de Souza', cidade: 'Cuiaba', uf: 'MT', prod: 'Glico Six', atNome: 'Guilherme', wa: '(66) 99710-4039' }
  vale('busca: telefone com a mascara do cadastro casa com os digitos soltos', casa(bene, '997104039') && casa(bene, '99710-4039') && casa(bene, '(66) 99710-4039'))
  vale('busca: numero completo com DDI casa pelos 8 finais', casa(bene, '5566997104039') && casa(bene, '66 9710-4039'))
  vale('busca: telefone de outra pessoa nao casa', !casa(maria, '997104039'))
  vale('busca: dois nomes em qualquer ordem', casa(maria, 'maria silva') && casa(maria, 'silva maria'))
  vale('busca: acento e caixa nao atrapalham', casa(bene, 'GONCALVES') && casa(maria, 'maria de jesus'))
  vale('busca: palavra que nao existe derruba', !casa(maria, 'maria pereira'))
  vale('busca: nome + pedaco do telefone na mesma busca', casa(maria, 'maria 99281'))
  vale('busca: vazio mostra todo mundo', casa(maria, '') && casa(bene, '   '))
  vale('busca: letra faltando continua sem achar (nao e por aproximacao)', !casa(bene, 'bendita'))
}

// ── A TROCA DE COPIA ENTRE COMPUTADORES (05/11/2026) ──────────────────────────────────────────
// O Bryan usava o mesmo numero em dois computadores. Ao abrir no segundo, o app trazia a copia do
// primeiro e as conversas feitas no segundo sumiam da tela do WhatsApp, CALADO. Nao da pra juntar
// as duas copias; da pra avisar. Estas duas contas decidem se o aviso sai, e errar aqui e voltar
// ao caladinho (ou encher o vendedor de aviso falso todo dia).
{
  const fonte = leia('main.js')
  // A FOLGA SAI DO CODIGO, nao de uma copia aqui: mudar la e nao mudar aqui daria teste verde errado.
  const linhaFolga = fonte.split('\n').find((l) => l.startsWith('const FOLGA_NAO_SALVO_MS'))
  const naoSalvo = new Function(linhaFolga + '\n' + recorta(fonte, 'function trabalhoNaoSalvo(') + '\nreturn trabalhoNaoSalvo')()
  const FOLGA = Number(linhaFolga.split('=')[1])
  const agora = Date.now()
  vale('sem copia nesta maquina, nao avisa', naoSalvo(0, agora) === false)
  vale('copia que nunca foi salva na nuvem AVISA', naoSalvo(agora, 0) === true)
  vale('mexeu depois de salvar AVISA', naoSalvo(agora, agora - 3600000) === true)
  vale('salvou depois de mexer nao avisa', naoSalvo(agora - 3600000, agora) === false)
  vale('a gravacao que vem logo depois do envio nao vira aviso', naoSalvo(agora + FOLGA - 1000, agora) === false)
  vale('passou da folga, avisa', naoSalvo(agora + FOLGA + 1000, agora) === true)

  const quando = eval('(' + recorta(fonte, 'function quandoFoiSalva(') + ')')
  const seg = (d) => Math.floor(d.getTime() / 1000)
  const hoje = new Date(); hoje.setHours(9, 5, 0, 0)
  const ontem = new Date(hoje.getTime() - 86400000)
  const velho = new Date(hoje.getTime() - 5 * 86400000)
  vale('carimbo de hoje sai como hoje', quando(seg(hoje)) === 'hoje às 09:05', quando(seg(hoje)))
  vale('carimbo de ontem sai como ontem', quando(seg(ontem)) === 'ontem às 09:05', quando(seg(ontem)))
  vale('mais velho sai com a data', /^em \d\d\/\d\d às 09:05$/.test(quando(seg(velho))), quando(seg(velho)))
  vale('sem carimbo nao inventa hora', quando(0) === '' && quando(null) === '')
  vale('o carimbo e em SEGUNDOS, nao em milissegundos', quando(seg(hoje)) !== quando(hoje.getTime()))
}

// ── A ESPERA DE 10 MINUTOS DEPOIS DE CONECTAR (20/11/2026, pedido do Bruno). O (49) 98893-1194 foi
//    pareado no PC do Bruno as 17:47, aberto no do Guilherme as 17:50 e o funil saiu as 17:51: banido.
//    As funcoes de verdade (guardaLivre, esperaPareadoFaltaMs, mandaItem), com relogio de mentira.
{
  const fonte = leia('main.js')
  const pega = (ini) => fonte.split('\n').find((l) => l.startsWith(ini))
  const codigo = [pega('const PAREAMENTO_MIN_MS ='), pega('const livrePareado = new Map()'), pega('let esperaPareadoMs ='),
    recorta(fonte, 'function guardaLivre(nk, livre, espera)'), recorta(fonte, 'function esperaPareadoFaltaMs(nk)'),
    recorta(fonte, 'function avisoEsperaPareado(faltaMs)'), recorta(fonte, 'function notaPareamento(s, st)'),
    recorta(fonte, 'async function mandaItem(nk, chatId, item)')].join('\n')
  let agora = 1795207000000
  let desvio = 0            // o relogio do servidor menos o deste PC
  const abertos = new Map()
  const mandados = []
  const F = new Function('Date', 'agoraCerto', 'abertos', 'anota', 'viewAtiva', 'dataUriDe', 'naVezDoNumero', 'comTetoNode', 'tetoDoItem',
    'confereCaptura', 'CAPTURA_ESPERA_MS', 'colheConversa', 'setTimeout',
    codigo + '\nreturn { guardaLivre, esperaPareadoFaltaMs, notaPareamento, mandaItem, livrePareado }')(
    { now: () => agora }, () => agora + desvio, abertos, () => {}, () => null, async () => 'data:', async (nk, fn) => fn(),
    async (wc, nk, js) => { mandados.push(nk); return true }, () => 1000, () => {}, 1000, async () => {}, () => {})
  const NK = '4988931194'
  const view = { webContents: { isDestroyed: () => false } }

  // o PC do Guilherme: abriu a sessao que o Bruno pareou 4 min antes; o servidor diz ate quando
  const sG = { nk: NK, view }
  abertos.set(NK, sG)
  const livreS = Math.floor(agora / 1000) + 360
  F.guardaLivre(NK, livreS, 600)
  vale('o GET da proxy traz a hora: faltam 6 min', Math.round(F.esperaPareadoFaltaMs(NK) / 1000) === 360, String(F.esperaPareadoFaltaMs(NK)))
  let r = await F.mandaItem(NK, 'chat@c.us', { tipo: 'texto', texto: 'oi' })
  vale('o funil do Guilherme NAO sai (o caso do 1194)', r.ok === false && r.espera === true && !mandados.length, JSON.stringify(r))
  vale('e o aviso diz em quanto tempo libera', /funil e envios do painel liberam em 6 min/.test(r.erro), r.erro)
  desvio = 120000   // o PC dele esta 2 min atrasado: vale o relogio do servidor
  vale('a conta usa o relogio do servidor, nao o do PC', Math.round(F.esperaPareadoFaltaMs(NK) / 1000) === 240, String(F.esperaPareadoFaltaMs(NK)))
  desvio = 0
  agora += 361000
  r = await F.mandaItem(NK, 'chat@c.us', { tipo: 'texto', texto: 'oi' })
  vale('passados os 10 min, o funil sai', r.ok === true && mandados.length === 1, JSON.stringify(r))

  // o "pronto" de outro estado nao apaga; resposta sem espera apaga
  F.guardaLivre(NK, Math.floor(agora / 1000) + 100, 600)
  F.guardaLivre(NK, 0, 600)
  vale('servidor dizendo livre (0) solta o numero', F.esperaPareadoFaltaMs(NK) === 0)

  // o QR lido NESTE PC: segura na hora, sem esperar o servidor
  const sB = { nk: '1172518066', view }
  abertos.set(sB.nk, sB)
  F.notaPareamento(sB, 'qr'); F.notaPareamento(sB, 'pronto')
  vale('pareou aqui: segura os 10 min na hora', Math.round(F.esperaPareadoFaltaMs(sB.nk) / 1000) === 600, String(F.esperaPareadoFaltaMs(sB.nk)))
  r = await F.mandaItem(sB.nk, 'chat@c.us', { tipo: 'texto', texto: 'oi' })
  vale('e o envio volta recusado', r.ok === false && r.espera === true)
  F.guardaLivre(sB.nk, 0, 300)   // o servidor mudou a regra pra 5 min
  vale('quem manda nos minutos e o servidor', Math.round(F.esperaPareadoFaltaMs(sB.nk) / 1000) === 300, String(F.esperaPareadoFaltaMs(sB.nk)))
  F.guardaLivre(sB.nk, 0, 600)

  // reabriu conectado (sem QR): nada espera
  const sK = { nk: '1127335679', view }
  abertos.set(sK.nk, sK)
  F.notaPareamento(sK, 'pronto')
  r = await F.mandaItem(sK.nk, 'chat@c.us', { tipo: 'texto', texto: 'oi' })
  vale('numero que abriu ja conectado manda normal', r.ok === true && F.esperaPareadoFaltaMs(sK.nk) === 0)

  vale('a fila das automaticas pula o numero na espera', /AUTO_PRONTO_MS\n\s*&& esperaPareadoFaltaMs\(nk\) <= 0/.test(fonte))
  vale('o estado do painel leva os segundos que faltam', /e\.esperaPareado = Math\.ceil\(esperaPareadoFaltaMs\(nkAtual\) \/ 1000\)/.test(fonte))
  vale('o GET da proxy guarda a espera', /if \(d && d\.ok\) guardaLivre\(nk, d\.livre, d\.espera\)/.test(fonte))
  vale('o "pronto" reportado guarda a espera', /if \(st === 'pronto' && r\.ok\)[\s\S]{0,120}guardaLivre\(s\.nk, d\.livre, d\.espera\)/.test(fonte))
  const painel = leia('ui/painel-ui.js')
  vale('o painel recusa o clique antes de pôr na fila', /if \(Number\(at\.esperaPareado\) > 0\) \{[\s\S]{0,200}return\s*\}\s*const job = \{/.test(painel))
}

// ── A TELA BRANCA NA ABERTURA (24/11/2026, Bruno: "abro um dos numeros e ele fica com a tela branca
//    um tempao"). Medido: com o Service Worker do WhatsApp na particao, a pagina so comeca depois que
//    ele sobe (~10 s) e, se o site redireciona, fica presa minutos. Sem ele, 3 s. As funcoes de verdade
//    (tiraServiceWorker, recarregaSemSw) com uma sessao de mentira, e o lugar onde sao chamadas.
{
  const fonte = leia('main.js')
  const notas = []
  const pedidos = []
  let comportamento = 'ok'
  const sessaoFalsa = {
    fromPartition: (p) => ({
      clearStorageData: (o) => {
        pedidos.push({ p, storages: o && o.storages })
        if (comportamento === 'trava') return new Promise(() => {})
        if (comportamento === 'erro') return Promise.reject(new Error('disco ocupado'))
        return Promise.resolve()
      },
    }),
  }
  const monta = new Function('session', 'particaoDe', 'espera', 'anota',
    recorta(fonte, 'async function tiraServiceWorker(') + '\n' + recorta(fonte, 'function recarregaSemSw(') + '\nreturn { tiraServiceWorker, recarregaSemSw }')
  const F = monta(sessaoFalsa, (nk) => 'persist:sw-' + nk, () => Promise.resolve(), (t) => notas.push(t))

  await F.tiraServiceWorker('1127335679', 'abrir')
  vale('tira SO o Service Worker, da particao do numero',
    pedidos.length === 1 && pedidos[0].p === 'persist:sw-1127335679' && JSON.stringify(pedidos[0].storages) === '["serviceworkers"]',
    JSON.stringify(pedidos))
  vale('o CacheStorage fica (ha suspeita de deslogar quando ele sai)', !/cachestorage/.test(recorta(fonte, 'async function tiraServiceWorker(')))
  comportamento = 'trava'
  await F.tiraServiceWorker('1127335679', 'abrir')
  vale('se a limpeza travar, a abertura segue e o log conta', notas.some((t) => /passou de 3 s \(abrir\)/.test(t)), notas.join(' | '))
  comportamento = 'erro'
  let estourou = false
  try { await F.tiraServiceWorker('1127335679', 'vigia') } catch (_) { estourou = true }
  vale('se a limpeza der erro, nao derruba a abertura', !estourou && notas.some((t) => /nao tirei o service worker \(vigia\): disco ocupado/.test(t)), notas.join(' | '))

  comportamento = 'ok'
  const ordem = []
  const wcVivo = { isDestroyed: () => false, reload: () => ordem.push('reload') }
  sessaoFalsa.fromPartition = (p) => ({ clearStorageData: () => { ordem.push('limpa'); return Promise.resolve() } })
  await F.recarregaSemSw('1166632248', wcVivo, 'painel')
  vale('recarregar: primeiro tira, depois recarrega', ordem.join(',') === 'limpa,reload', ordem.join(','))
  const wcMorto = { isDestroyed: () => true, reload: () => ordem.push('reload-morto') }
  await F.recarregaSemSw('1166632248', wcMorto, 'painel')
  vale('pagina fechada no meio nao recarrega', !ordem.includes('reload-morto'))

  // ONDE: a abertura tira antes de criar a view (e depois do preflight do proxy), e TODA recarga de
  // pagina de numero passa pela limpeza. Recarga nova que esquecer cai aqui.
  const abre = recorta(fonte, 'async function abreDeVerdade(')
  const iTira = abre.indexOf("await tiraServiceWorker(nk, 'abrir')")
  vale('a abertura tira o Service Worker antes de criar a view', iTira > 0 && iTira < abre.indexOf('new WebContentsView('))
  vale('e depois de conferir o proxy', iTira > abre.indexOf('testaSaida('))
  const semComentario = fonte.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  const recargas = [...semComentario.matchAll(/\.reload\(\)/g)].map((m) => m.index)
  const soltas = recargas.filter((i) => {
    const antes = semComentario.slice(Math.max(0, i - 420), i)
    return !/tiraServiceWorker\(/.test(antes)
  }).map((i) => semComentario.slice(i - 80, i + 10).replace(/\s+/g, ' '))
  vale('toda recarga de numero passa pela limpeza (' + recargas.length + ' recargas)', recargas.length >= 3 && soltas.length === 0, soltas.join(' || '))
  vale('o log conta quanto cada abertura levou', /anota\('\[numero\] ' \+ nk \+ ' carregou em '/.test(abre))
}

console.log('')
if (falhas) { console.log(falhas + ' conta(s) erradas.'); process.exit(1) }
console.log('todas as contas conferem.')
