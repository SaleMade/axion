// Interface do painel. Roda na PRÓPRIA janela, ao lado da página do WhatsApp.
//
// O DESENHO É O MESMO DO INBOX DA DASH (pedido do Bruno em 16/10: "quero que fique igualzinho,
// idêntico"). As cores, os raios e os tamanhos estão no painel.html, resolvidos em hex: o inbox
// vive dentro do `.wa-scope`, que troca o tema da SellWave pela paleta do WhatsApp Web escuro.
//
// Quem fala com o WhatsApp é o agente injetado (src/ui/agente.js). Este arquivo só pede, por IPC:
// "qual é o estado?" e "manda este item".

const $ = (id) => document.getElementById(id)
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

// CATÁLOGO DE TIPOS, a mesma paleta do inbox (KIND em chat.jsx). A cor é por TIPO, não por tema.
const TIPOS = {
  text: { cor: '#2563eb', rotulo: 'Mensagens', ic: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.5 8.5 0 0 1-4-1L3 21l2.1-4.9A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5Z"/>' },
  audio: { cor: '#13c273', rotulo: 'Áudios', ic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>' },
  video: { cor: '#8e17f0', rotulo: 'Vídeos', ic: '<path d="m23 7-7 5 7 5V7Z"/><rect x="1" y="5" width="15" height="14" rx="2"/>' },
  image: { cor: '#00bcf2', rotulo: 'Imagens', ic: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>' },
  document: { cor: '#f0810f', rotulo: 'Documentos', ic: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>' },
}
const svg = (d, cls) => '<svg' + (cls ? ' class="' + cls + '"' : '') + ' viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>'
const IC_PLAY = svg('<path d="m6 3 14 9-14 9V3Z"/>')
// O check miudo do selo "ja enviado" (o IC_CHECK grande nasce la embaixo e e pra botao).
const IC_CHECK_MINI = svg('<path d="M20 6 9 17l-5-5"/>')
const IC_GIRA = svg('<path d="M21 12a9 9 0 1 1-6.2-8.6"/>', 'girando')
const IC_ZAP = svg('<path d="M13 2 3 14h8l-1 8 10-12h-8l1-8Z"/>')
const IC_SETA = svg('<path d="m6 9 6 6 6-6"/>', 'seta')
const IC_ESTRELA = (cheia) => '<svg viewBox="0 0 24 24" fill="' + (cheia ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1L12 2Z"/></svg>'
// Dois quadradinhos: o copiar da previa das mensagens e o "copiar pra mim" do funil oficial.
const IC_COPIA = svg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>')

let roteiro = { messages: [], sequences: [], media: [], mediaBase: '' }
let aba = 'itens'
// A VERSAO DE COBRADOR (31/10/2026, ver "cobranca" la embaixo). Declarado AQUI EM CIMA porque o
// desenha() le estes tres e ordem de declaracao ja mordeu este arquivo (ver a fila, logo abaixo).
const C = window.SWCob
try { if (C) C.poeEstilo() } catch (_) { /* sem o estilo a ficha so sai sem cor */ }
let cobModo = false
let cob = { fone: '', carregando: false, pedidos: [], erro: '', sel: 0, prontos: [], em: 0 }
// a LISTA de clientes da aba Cobranca (14/11/2026, ver A LISTA DE CLIENTES DA ABA COBRANCA)
let cobL = { pedidos: [], eu: '', nums: [], sig: '', em: 0, carregando: false, erro: '' }
let cobVer = ''               // '' = automatico (ficha se a conversa tem pedido), 'lista' ou 'ficha'
let cobVerFone = ''           // em qual conversa ele escolheu: trocou de conversa, volta pro automatico
let cobListaNaTela = false
let cobListaNk = ''           // o numero pra quem a lista foi desenhada (trocou de numero, redesenha)
let cobPassa = { id: '', salvando: false, erro: '' }
let cobGen = 0                // muda quando a lista passa a ser de outra pessoa: leitura velha que chegar depois e jogada fora
// A ABA AUTOMACOES (11/11/2026, so na versao de cobrador; ver "automacoes" la embaixo). Aqui em cima
// pelo mesmo motivo: o desenha() le.
// `edita` = o texto aberto pra editar ({ id, campo, valor, original, erro, salvando }); `pode` = o
// servidor e o app sabem editar; `dir`/`de` = quem olha e a direcao, vendo a aba de um cobrador.
// `quem` = de quem a direcao escolheu ver, na propria aba ('' = o padrao do app, 'casa', ou o id de um
// cobrador); `casa` = a resposta e a da operacao inteira; `cobradores` = a lista do seletor.
let auto = { em: 0, carregando: false, erro: '', tipos: [], ultimos: [], numeros: 0, salvando: '', aberto: '', edita: null, pode: false, dir: false, de: null, varRot: {}, redesenha: false, quem: '', casa: false, cobradores: [] }
// QUEM ESTA NO APP E DA DIRECAO (13/11/2026): vem em todo estado da conversa. Com ela a aba Automacoes
// aparece fora da versao de cobrador, e o painel fica na tela mesmo sem numero aberto.
let souDir = false
let soFavs = false        // o mesmo filtro do inbox: estrela ao lado dos chips
let filtro = ''
let tipoFiltro = ''          // '' = todos
let favoritos = {}
let fechadas = {}            // seções recolhidas, por tipo
let aberto = ''              // prévia aberta: 'item:<id>' ou 'funil:<id>'
// CRIAR E ORGANIZAR (05/11/2026, ver a secao "criar e organizar" la embaixo). Declarado AQUI EM CIMA
// pelo mesmo motivo da fila: o desenha() le estes, e `let` nao sobe.
let ocultos = new Set()      // ids que ESTA pessoa escondeu (item ou funil)
let organiza = false         // modo organizar: olho, editar, apagar
let podeOrganizar = false    // o app novo (preload com salvaItem) e fora do "ver como"
let editor = null            // a tela de criar/editar aberta, ou null
let armadoApagar = ''        // o primeiro clique na lixeira: 'id', some em 5 s
let gruposOrdem = { itens: [], funis: [] }   // a ordem dos grupos que ESTA pessoa escolheu
let renomeando = null        // grupo com o nome aberto pra editar: { qual, de, valor }
let ultimoFone = ''
// QUEM ESTA DISPARANDO AGORA sai da FILA, nao de um global. Eram tres variaveis de modulo
// (`ocupado`, `alvoNkAtual`, `alvoNome`/`alvoFone`) e elas so faziam sentido enquanto o app inteiro
// rodava UM funil por vez. Com um consumidor por numero, "o disparo em andamento" nao existe mais
// no singular: existe um por numero.
// A FILA FICA DECLARADA AQUI EM CIMA, antes de qualquer funcao que a leia. Ela morava junto do
// consumidor, la embaixo, e as funcoes acima sao `const` - ou seja, nao sobem. Foi a terceira vez
// que ordem de declaracao mordeu este projeto; `node --check` nao pega, quem pega e abrir a tela.
let fila = []
const rodandoAgora = () => fila.filter((j) => j.rodando)
const rodandoNoNk = (nk) => fila.find((j) => j.rodando && String(j.nk || '') === String(nk || '')) || null
const ocupadoAqui = () => !!rodandoNoNk(estadoWa.nk)
// So carimba quando o disparo e de OUTRO numero. Com o vendedor parado no mesmo numero, dizer
// "para Fulano" em todo passo e ruido; com ele noutro numero, nao dizer e mentira.
const paraQuem = (job) => (job && job.nk && estadoWa.nk && job.nk !== estadoWa.nk && (job.nome || job.fone))
  ? ' para ' + (job.nome || formata(job.fone)) : ''
// O RODAPE E UM SO E OS DISPAROS SAO VARIOS. Quem escreve nele e o disparo do numero que esta NA
// TELA; os outros aparecem na pilha, que mostra um por linha. Sem esta regra, dois funis em
// paralelo brigam pela mesma linha de texto e o vendedor le o progresso de um achando que e do
// outro. ERRO e excecao: erro de qualquer numero aparece, com o nome de quem era, porque perder um
// funil calado e pior que uma linha fora de lugar.
const dizDoJob = (job, txt, pct, segura) => { if (!job.nk || !estadoWa.nk || job.nk === estadoWa.nk) rodape(txt, pct, segura) }
let estadoWa = { motor: false, autenticado: false, envia: false, chatId: '', phone: '', nome: '', eu: '', trocado: '' }
// O QUE ESTA SAINDO NOS NUMEROS ABERTOS (a "pilha de disparos" que o Bruno perguntou se ja existia;
// nao existia). Ela nasceu como LISTA de proposito, prevendo o dia em que o disparo fosse por
// numero - e esse dia chegou em 17/10/2026: agora da mesmo mais de um ao mesmo tempo, um por
// numero aberto, e cada linha e um funil diferente saindo por um chip diferente.


try { favoritos = JSON.parse(localStorage.getItem('sw_favs') || '{}') } catch { favoritos = {} }
const guardaFavs = () => { try { localStorage.setItem('sw_favs', JSON.stringify(favoritos)) } catch { /* sem armazenamento o favorito vale só nesta sessão */ } }

// ───────────────────────────────────────────────────────────── catálogo

// Junta mensagens e mídias num catálogo só, como a aba Itens do inbox.
function catalogo() {
  const saida = []
  // `sw` (05/11/2026): o item foi criado no painel por alguem da equipe (dono, se pode mexer, so
  // eu/todos). O oficial, que vem da dash, nao tem.
  for (const m of (roteiro.messages || [])) saida.push({ id: m.id, tipo: 'text', label: m.label || m.text || m.id, texto: m.text || '', grp: m.grp || '', sw: m.sw || null })
  for (const md of (roteiro.media || [])) {
    // SÓ O QUE O AGENTE SABE MANDAR. O catálogo do Sale Chat guarda tudo que não é mensagem no
    // mesmo lugar, inclusive cartão de contato, que não tem arquivo e não tem envio aqui: clicar
    // nele dava um erro técnico sem explicação. Melhor não aparecer.
    if (!TIPOS[md.kind] || !md.key) continue
    saida.push({ id: md.id, tipo: md.kind, label: md.label || md.id, caption: md.caption || '', key: md.key, mime: md.mime || '', grp: md.grp || '', sw: md.sw || null })
  }
  return saida
}

function visiveis() {
  let itens = catalogo()
  // ESCONDIDO SAI DA LISTA, NAO DO ROTEIRO: o funil que usa ele continua mandando. No modo organizar
  // ele aparece apagado, pra dar pra mostrar de novo.
  if (!organiza) itens = itens.filter((x) => !ocultos.has(x.id))
  if (soFavs) itens = itens.filter((x) => favoritos[x.id])
  if (tipoFiltro) itens = itens.filter((x) => x.tipo === tipoFiltro)
  if (filtro) itens = itens.filter((x) => (x.label + ' ' + (x.texto || '') + ' ' + (x.grp || '')).toLowerCase().includes(filtro))
  return itens
}

function porGrupo(lista, qual) {
  const ordem = [], g = {}
  for (const x of lista) { const k = x.grp || 'Geral'; if (!g[k]) { g[k] = []; ordem.push(k) } g[k].push(x) }
  if (qual) {
    const geral = ordemDosGrupos(qual)
    const pos = (k) => { const i = geral.indexOf(k); return i < 0 ? 9999 : i }
    ordem.sort((a, b) => pos(a) - pos(b))
  }
  return { ordem, g }
}

// A ORDEM DOS GRUPOS (05/11/2026). Sem ela, um item do vendedor no grupo "Follow" puxaria o Follow
// pro topo (o que ele cria vem antes do oficial na lista). A regra:
//   1. grupo SO do vendedor e ainda fora da ordem salva: em cima (acabou de criar, e o que ele usa)
//   2. a ordem que ele salvou ao mexer nas setas
//   3. o resto dos grupos oficiais, na ordem da dash
function ordemDosGrupos(qual) {
  const lista = qual === 'funis' ? (roteiro.sequences || []) : catalogo()
  // A ordem dos oficiais sai SO dos itens oficiais: o item do vendedor no "Follow" vem antes na
  // lista e, contado junto, puxaria o Follow pra frente dos outros.
  const ofi = [], meus = []
  for (const x of lista) { const k = x.grp || 'Geral'; if (!x.sw && !ofi.includes(k)) ofi.push(k) }
  for (const x of lista) { const k = x.grp || 'Geral'; if (x.sw && !ofi.includes(k) && !meus.includes(k)) meus.push(k) }
  const todos = meus.concat(ofi)
  const salva = (gruposOrdem[qual] || []).filter((k) => todos.includes(k))
  return meus.filter((k) => !salva.includes(k)).concat(salva, ofi.filter((k) => !salva.includes(k)))
}

// ENVIAR NAO DEPENDE MAIS DE ESTAR LIVRE. Com fila, clicar durante um disparo e o caminho normal:
// o segundo entra atras do primeiro. Antes isso deixava todos os botoes cinzas e parecia travado.
const podeEnviar = () => !!(estadoWa.envia && estadoWa.chatId)

// ───────────────────────────────────────────────────────────── desenho

// A PILHA SAI DA FILA, nao de uma leitura do processo principal. O painel e um so pra todos os
// numeros, entao a fila daqui JA E tudo que esta saindo - e ela muda na hora, sem esperar aviso.
// O desenho e o do PilhaEnvios do chat.jsx no modo integrado, que e o que ele ja le no inbox.
function desenhaSaindo() {
  if (!fila.length) return ''
  const rodando = fila.filter((j) => j.rodando).length
  const n = fila.length
  let h = '<div class="saindo">'
    + '<div class="cab">' + (rodando ? '<span class="roda"></span>' : '<span class="pt-fila"></span>')
    + '<span class="t">Enviando ' + (n > 1 ? 'funis' : 'funil') + ' · ' + n + '</span></div>'
    // NO MAXIMO TRES A VISTA, O RESTO ROLA AQUI DENTRO (21/10/2026, pedido do Bruno: "o funil fica
    // empilhando um em cima do outro, a fila vai ficando enorme e vai jogando todos os funis la pra
    // baixo"). A altura de tres linhas e medida no desenho (ver `ajustaPilha`), nao chutada no CSS.
    + '<div class="lista-env">'
  for (const j of fila) {
    const total = j.lista.length
    const passo = Math.max(1, Math.min(total, j.passo || 1))
    h += '<div class="item-env">'
      + (j.rodando ? '<span class="roda"></span>' : '<span class="pt-fila"></span>')
      + '<div class="txt">'
      + '<div class="l1"><span class="rot">Funil:</span> ' + esc(j.rotulo)
      + (j.nome || j.fone ? '<span class="para"> &rarr; ' + esc(j.nome || formata(j.fone)) + '</span>' : '') + '</div>'
      + '<div class="l2">' + (j.rodando
        ? 'Enviando passo ' + passo + ' de ' + total
        : 'Na fila · próximo: passo 1 de ' + total) + '</div>'
      + '</div>'
      // TIRAR DA FILA: no que esta rodando, para; no que espera, some sem enviar. Sem isto, mandar
      // um funil pro lead errado so se desfazia esperando ele sair inteiro.
      + '<button class="x" data-tirafila="' + j.id + '" title="' + (j.rodando ? 'Parar este' : 'Tirar da fila') + '">' + IC_X + '</button>'
      + '</div>'
  }
  return h + '</div></div>'
}

// A PILHA ROLA SEM PULAR. Todo `desenha()` troca o innerHTML inteiro (a cada passo que sai), entao
// sem guardar a posicao a rolagem voltava pro topo no meio do gesto do vendedor. `antes` e o
// scrollTop lido ANTES do desenho; aqui ele volta, e a altura vira a de exatamente tres linhas.
const PILHA_A_VISTA = 3
function pilhaRolada(corpo) {
  const le = corpo && corpo.querySelector('.saindo .lista-env')
  return le ? le.scrollTop : 0
}
function ajustaPilha(corpo, antes) {
  const le = corpo && corpo.querySelector('.saindo .lista-env')
  if (!le) return
  const its = le.querySelectorAll('.item-env')
  if (its.length > PILHA_A_VISTA) {
    le.style.maxHeight = Math.round(its[PILHA_A_VISTA].getBoundingClientRect().top - its[0].getBoundingClientRect().top) + 'px'
    le.classList.add('rola')
  } else {
    le.style.maxHeight = ''
    le.classList.remove('rola')
  }
  if (antes) le.scrollTop = antes
}

// O x da faixa existe nas duas abas que a desenham, entao o clique mora numa funcao so.
function ligaFaixa(corpo) {
  for (const b of corpo.querySelectorAll('[data-tirafila]')) {
    b.onclick = () => {
      const id = Number(b.dataset.tirafila)
      const j = fila.find((x) => x.id === id)
      if (!j) return
      if (j.rodando) {
        // SO ESTE. Era uma bandeirinha global: com dois funis em paralelo, clicar no X de um
        // pararia os dois, e o segundo morreria sem ninguem ter pedido.
        j.parar = true
        try { window.swp.parar(j.nk, true) } catch (_) { /* o laco para do mesmo jeito */ }
      } else {
        fila = fila.filter((x) => x.id !== id)
        desenha()
      }
    }
  }
}

function desenhaChips() {
  const el = $('chips')
  const linha = $('linha-chips')
  // Busca e chips são do catálogo de itens. Nas outras abas eles não filtram nada, e deixar a busca
  // ali faz o vendedor digitar nela achando que procura pedido.
  // OS DOIS BOTOES NOVOS (criar e organizar) valem pra Itens e Funis; o editor aberto esconde a
  // cabeca inteira, porque buscar ali nao faria nada.
  const nv = $('novo'), og = $('organizar')
  if (nv && og) {
    nv.hidden = !podeOrganizar || aba === 'pedidos' || aba === 'auto'
    og.hidden = !podeOrganizar || aba === 'pedidos' || aba === 'auto'
    og.classList.toggle('on', organiza)
    nv.title = aba === 'funis' ? 'Criar funil' : 'Criar item'
  }
  const bz = $('busca')
  if (bz) bz.placeholder = aba === 'funis' ? 'Buscar funil...' : 'Buscar item...'
  if (editor) { $('cabeca').style.display = 'none'; return }
  if (aba === 'funis' || aba === 'pedidos' || aba === 'auto') { linha.style.display = 'none'; $('cabeca').style.display = aba === 'funis' ? '' : 'none'; return }
  $('cabeca').style.display = ''
  linha.style.display = ''
  $('fav-filtro').classList.toggle('on', soFavs)
  $('fav-filtro').setAttribute('aria-pressed', String(soFavs))
  const usados = [...new Set(catalogo().map((x) => x.tipo))]
  let html = '<button class="chip' + (tipoFiltro ? '' : ' on') + '" data-t="" style="--kc:#54656f" title="Todos">'
    + svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>') + '</button>'
  for (const t of ['text', 'audio', 'video', 'image', 'document']) {
    if (!usados.includes(t)) continue
    const k = TIPOS[t]
    html += '<button class="chip' + (tipoFiltro === t ? ' on' : '') + '" data-t="' + t + '" style="--kc:' + k.cor + '" title="' + k.rotulo + '">' + svg(k.ic) + '</button>'
  }
  el.innerHTML = html
  for (const b of el.querySelectorAll('.chip')) b.onclick = () => { tipoFiltro = b.dataset.t; desenha() }
}

// QUEM ESTAVA SENDO DIGITADO ANTES DE REDESENHAR, pra devolver o cursor depois.
//
// O BUG QUE ISTO CONSERTA (17/10/2026, o Bruno digitando o CEP): "toda vez que eu digitava um
// digito, ele me cortava e nao me deixava digitar o proximo; eu tinha que clicar no campo de novo".
// Todo `desenha()` troca o innerHTML inteiro, e o elemento que tinha o foco deixa de existir - o
// cursor some e a tecla seguinte cai no vazio. Com o CEP isso era fatal: ele nunca chegava nos oito
// digitos, entao a busca nunca disparava, e o sintoma virava "nao puxa o endereco".
//
// Guardar e devolver aqui resolve pra TODO campo, e nao so pro CEP: qualquer coisa que redesenhe
// enquanto alguem digita (a UF completando, o CPF ficando valido, o pulso) passa por este mesmo
// ponto. Consertar so o CEP deixaria os outros esperando a proxima vez.
function guardaFoco() {
  try {
    const el = document.activeElement
    if (!el || !el.dataset || !el.dataset.k) return null
    return { k: el.dataset.k, ini: el.selectionStart, fim: el.selectionEnd }
  } catch (_) { return null }
}
function voltaFoco(f) {
  if (!f) return
  try {
    const el = document.querySelector('[data-k=' + f.k + ']')
    if (!el) return
    el.focus()
    if (f.ini != null) el.setSelectionRange(f.ini, f.fim == null ? f.ini : f.fim)
  } catch (_) { /* campo saiu da tela: nao ha pra onde voltar */ }
}

function desenha() {
  const _foco = guardaFoco()
  desenhaChips()
  const corpo = $('corpo')
  // O SELO CONTA SO O QUE ESTA SAINDO AGORA, nunca o tamanho do catalogo.
  //
  // Esta e a mesma regra do inbox, e ela foi escrita la depois de um erro igual: contar tudo fazia
  // "5 funis cadastrados" virar um 5 verde na aba, e o vendedor lia como 5 disparos acontecendo.
  // Aqui so roda um funil por vez (um painel por numero), entao o selo e 1 ou nada.
  // O SELO CONTA QUANTOS FUNIS ESTAO NA FILA, nao o tamanho do catalogo (a mesma regra do inbox,
  // escrita la depois do mesmo erro: "5 funis cadastrados" virava um 5 verde e o vendedor lia como
  // 5 disparos acontecendo). Agora pode ser mais de 1 de verdade, porque existe fila.
  const nFunis = fila.filter((j) => (roteiro.sequences || []).some((x) => x.id === j.marca)).length
  const selo = $('selo-funis')
  selo.hidden = !nFunis
  selo.textContent = String(nFunis)

  // O EDITOR ABERTO NAO E REDESENHADO POR FORA. O pulso, a fila e a releitura do roteiro chamam o
  // desenha() o tempo todo; refazer o editor a cada chamada pararia a previa do audio no meio e
  // apagaria o arquivo escolhido da tela. Quem redesenha o editor e ele mesmo (desenhaEditor).
  if (editor && (aba === 'itens' || aba === 'funis')) {
    if (corpo.dataset.ed !== '1') desenhaEditor()
    return
  }
  corpo.dataset.ed = ''

  if (aba === 'funis') {
    const rolada = pilhaRolada(corpo)
    corpo.innerHTML = desenhaSaindo() + barraOrganiza() + desenhaFunis() + linkOcultos('funis')
    ajustaPilha(corpo, rolada)
    ligaFunis(corpo)
    ligaFaixa(corpo)
    ligaOrganiza(corpo)
    voltaFoco(_foco)
    return
  }
  if (aba === 'auto') {
    // QUEM ESTA ESCREVENDO NAO E INTERROMPIDO (13/11/2026): o redesenho de fundo trocaria a caixa de
    // texto no meio de uma tecla (o acento do teclado brasileiro sao duas) e levaria o cursor embora.
    // O que a propria aba pede (abrir, salvar, cancelar) passa pelo `auto.redesenha`.
    const cx = corpo.querySelector('[data-area]')
    if (cx && auto.edita && document.activeElement === cx && !auto.redesenha) return
    auto.redesenha = false
    const rolo = corpo.scrollTop; corpo.innerHTML = desenhaAuto(); ligaAuto(corpo); corpo.scrollTop = rolo; return
  }
  if (aba === 'pedidos' && cobModo) {
    // A LISTA REDESENHADA (pulso, passar de numero) fica onde ele estava rolando
    const eraLista = cobListaNaTela, rolo = corpo.scrollTop
    corpo.innerHTML = desenhaCob(); ligaCob(corpo)
    if (eraLista && cobListaNaTela) corpo.scrollTop = rolo
    return
  }
  if (aba === 'pedidos') { corpo.innerHTML = desenhaPedidos(); ligaPedidos(corpo); voltaFoco(_foco); return }

  const itens = visiveis()
  if (!itens.length) {
    corpo.innerHTML = barraOrganiza() + '<div class="vazio">' + (soFavs
      ? 'Nenhum favorito ainda. Toque na estrela de um item.'
      : (filtro || tipoFiltro ? 'Nenhum item encontrado.' : (podeOrganizar ? 'Nada aqui ainda. Toque no + pra criar.' : 'Nada aqui. Cadastre na dash, em SellWave Web > Mensagens e funis.'))) + '</div>'
      + linkOcultos('itens')
    ligaOrganiza(corpo)
    return
  }

  // Duas camadas, como no inbox: seção por TIPO e, dentro dela, subgrupo pela divisória do roteiro.
  let html = barraOrganiza()
  for (const t of ['text', 'audio', 'video', 'image', 'document']) {
    const doTipo = itens.filter((x) => x.tipo === t)
    if (!doTipo.length) continue
    const k = TIPOS[t]
    const fechada = !!fechadas[t]
    html += '<button class="sec' + (fechada ? ' fechada' : '') + '" data-sec="' + t + '" style="--kc:' + k.cor + '">'
      + svg(k.ic) + '<span>' + k.rotulo + '</span><span class="n">' + doTipo.length + '</span>' + IC_SETA + '</button>'
    if (fechada) continue
    const { ordem, g } = porGrupo(doTipo, 'itens')
    const umSo = ordem.length === 1
    ordem.forEach((nome, i) => {
      // No organizar o cabecalho aparece ate com um grupo so: e ali que fica o renomear.
      if (!umSo || organiza) html += cabecaGrupo(nome, g[nome].length, k.cor, i, ordem, 'itens')
      for (const x of g[nome]) html += cartaoItem(x, k)
    })
  }
  corpo.innerHTML = html + linkOcultos('itens')
  voltaFoco(_foco)
  ligaItens(corpo)
  ligaOrganiza(corpo)
}

// FORMATAÇÃO DO WHATSAPP NO BALÃO. O inbox faz isso desde 16/09/2026, por pedido do Bruno: "texto
// que eu mando em negrito tem que aparecer em negrito aqui". Sem isto a prévia mostra os símbolos
// crus (*assim*), que é justamente o que ele mandou tirar de lá.
//
// Mesma regra do WhatsApp, pra não comer asterisco que não é marcação: o símbolo só vale colado no
// texto, o trecho não pode ser vazio e não pode atravessar linha. Escrito na mão, sem lookbehind.
const MARCAS = { '*': 'neg', _: 'ita', '~': 'ris' }
const podeAbrir = (t, i) => i === 0 || /[\s(]/.test(t[i - 1])
const podeFechar = (t, i) => i === t.length - 1 || /[\s.,!?:;)]/.test(t[i + 1])
function formatado(txt) {
  const t = String(txt == null ? '' : txt)
  let saida = ''
  let plano = ''
  const solta = () => { if (plano) { saida += esc(plano); plano = '' } }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (c === '`' && t.startsWith('```', i)) {
      const fim = t.indexOf('```', i + 3)
      const dentro = fim > i + 3 ? t.slice(i + 3, fim) : ''
      if (fim > i + 3 && dentro.indexOf('\n') < 0) {
        solta(); saida += '<span class="mono">' + esc(dentro) + '</span>'; i = fim + 2; continue
      }
    }
    const cls = MARCAS[c]
    if (cls && podeAbrir(t, i)) {
      let fim = -1
      for (let j = i + 2; j < t.length; j++) {
        if (t[j] === '\n') break
        if (t[j] !== c || t[j - 1] === ' ' || !podeFechar(t, j)) continue
        fim = j; break
      }
      const dentro = fim > 0 ? t.slice(i + 1, fim) : ''
      if (fim > 0 && dentro.trim()) {
        solta(); saida += '<span class="' + cls + '">' + formatado(dentro) + '</span>'; i = fim; continue
      }
    }
    plano += c
  }
  solta()
  return saida
}

// O ENDERECO DA MIDIA PRA PREVIA. O processo principal resolve `swmedia://arq/<chave>` buscando no
// mesmo lugar de onde o envio puxa (ver main.js). A pagina nao fala com a rede: ela so pede ao app.
const urlMidia = (chave) => 'swmedia://arq/' + encodeURIComponent(String(chave || ''))

// A PREVIA MOSTRA A MIDIA, NAO O ROTULO DELA (16/10/2026, pedido do Bruno: "quando eu cliquei no
// video deveria aparecer o video, parece apenas uma mensagem"). Antes, foto, video e documento
// viravam todos o mesmo balao de texto escrito "[imagem] Formula" - o vendedor nao tinha como
// conferir o que ia disparar antes de disparar, que e exatamente pra isso que a previa existe.
//
// O DOCUMENTO ABRE AQUI DENTRO (17/10/2026). A versao anterior mandava pro navegador do Windows e
// ele foi direto ao ponto: "fica apenas um link pra eu ver esse documento no navegador, mas eu
// gostaria de ver pelo proprio aplicativo". Mandar pra fora tambem tirava o foco da janela no meio
// do atendimento e abria num navegador logado com outra conta.
// Agora sao dois niveis, como na foto e no video: a PREVIA mostra o documento na propria coluna, e
// o clique abre GRANDE numa janela do app. O leitor e o do proprio Chromium (plugins: true no
// painel e na janela), sem biblioteca nova.
function corpoDaPrevia(x) {
  const legenda = String(x.caption || '').trim()
  // O COPIAR DA PREVIA (12/12/2026, pedido do Bruno): o vendedor copia a mensagem pra mudar um
  // detalhe antes de mandar (o nome do lead, por exemplo). So o icone, do lado do "agora". Midia
  // copia a legenda; sem texto nenhum (audio, documento sem legenda) o botao nem aparece.
  const temTexto = String(x.tipo === 'text' ? x.texto || '' : legenda).trim()
  const copiar = temTexto ? '<button class="prev-copia" data-copiamsg="' + esc(x.id) + '" title="Copiar mensagem">' + IC_COPIA + '</button>' : ''
  const rodape = '<span class="prev-rodape">' + copiar + '<span class="prev-hora">agora</span></span>'
  const cap = legenda ? '<div class="prev-cap">' + formatado(legenda) + '</div>' : ''
  if (x.tipo === 'image') {
    return '<div class="prev-balao midia"><img class="prev-img" src="' + esc(urlMidia(x.key)) + '" alt="' + esc(x.label) + '">' + cap + rodape + '</div>'
  }
  if (x.tipo === 'video') {
    return '<div class="prev-balao midia"><video class="prev-vid" src="' + esc(urlMidia(x.key)) + '" controls preload="metadata"></video>' + cap + rodape + '</div>'
  }
  if (x.tipo === 'audio') {
    return '<div class="prev-balao midia audio"><audio class="prev-aud" src="' + esc(urlMidia(x.key)) + '" controls preload="metadata"></audio>' + cap + rodape + '</div>'
  }
  if (x.tipo === 'document') {
    // O iframe mostra o documento; a faixa de cima abre grande. `tabindex=-1` e `pointer-events`
    // desligado no iframe pra o scroll da coluna nao ser engolido pelo visualizador de PDF - quem
    // quer ler de verdade clica e abre a janela.
    return '<div class="prev-balao midia doc">'
      + '<button class="prev-doc" data-abredoc="' + esc(x.key) + '" data-doctitulo="' + esc(x.label) + '" title="Abrir no aplicativo">'
      + svg(TIPOS.document.ic) + '<span>' + esc(x.label) + '</span>'
      + svg('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>')
      + '</button>'
      + '<div class="prev-pdf"><iframe src="' + esc(urlMidia(x.key)) + '#toolbar=0&navpanes=0" tabindex="-1" title="' + esc(x.label) + '"></iframe></div>'
      + cap + rodape + '</div>'
  }
  return '<div class="prev-balao">' + formatado(x.texto || '') + rodape + '</div>'
}

function cartaoItem(x, k) {
  const ab = aberto === 'item:' + x.id
  const fav = !!favoritos[x.id]
  let prev = ''
  if (ab) {
    prev = '<div class="prev"><div class="prev-bandeja">' + corpoDaPrevia(x) + '</div></div>'
  }
  const oculto = ocultos.has(x.id)
  // NO MODO ORGANIZAR a estrela e o play dao lugar ao olho (esconder pra mim), e no que eu posso
  // mexer, ao lapis e a lixeira.
  const botoes = organiza ? botoesOrganiza(x, 'item')
    : '<button class="estrela' + (fav ? ' on' : '') + '" data-fav="' + esc(x.id) + '" title="Favorito">' + IC_ESTRELA(fav) + '</button>'
      + '<button class="enviar" data-envia="' + esc(x.id) + '" title="Enviar"' + (podeEnviar() ? '' : ' disabled') + '>'
      + IC_PLAY + '</button>'
  return '<div class="item' + (organiza && oculto ? ' oculto' : '') + '" style="--kc:' + k.cor + '">'
    + '<div class="item-linha">'
    + '<span class="item-ic">' + svg(k.ic) + '</span>'
    + '<button class="item-lbl" data-abre="item:' + esc(x.id) + '">' + esc(x.label) + seloEscopo(x) + '</button>'
    + botoes
    + '</div>' + prev + '</div>'
}

// FUNIS QUE JA SAIRAM PRA ESTE LEAD (18/10/2026, pedido do Bruno).
//
// `funisFone` guarda DE QUEM e a lista. Sem isso, trocar de conversa deixaria as marcas do lead
// anterior na tela enquanto a leitura nova nao volta - e pra sempre, se ela falhar. A regra e: a
// lista so vale se o telefone dela for o telefone de agora.
let funisFeitos = {}        // { '<seq>': { por, ts } }
let funisFone = ''          // de quem e essa lista
let funisBuscando = ''      // telefone que esta sendo buscado agora
// O funil ARMADO pelo primeiro clique. Guarda o ID, nunca um booleano: com um booleano, armar a
// Etapa 1 e clicar na Etapa 3 dispararia a 3 de primeira, sem confirmacao. Some sozinho em 6 s.
let funilArmado = ''
let funilArmadoAte = 0

async function puxaFunisFeitos(fone) {
  const f = String(fone || '').replace(/\D/g, '')
  if (!f || f === funisBuscando) return
  funisBuscando = f
  let r = null
  try { r = await window.swp.funisFeitos(f) } catch (_) { r = null }
  funisBuscando = ''
  // A resposta pode voltar depois de ele ja ter trocado de conversa: so vale se ainda for a mesma.
  if (String(estadoWa.phone || '').replace(/\D/g, '') !== f) return
  if (!r || !r.ok) return                      // erro de rede nao apaga o que ja esta na tela
  const m = {}
  for (const x of (r.feitos || [])) if (x && x.seq) m[String(x.seq)] = { por: x.por || '', ts: Number(x.ts) || 0 }
  funisFeitos = m
  funisFone = f
  if (aba === 'funis') desenha()
}
// Marca na hora (a tela nao espera o servidor) e carimba no servidor em seguida.
function marcaFunilFeito(fone, seq) {
  const f = String(fone || '').replace(/\D/g, '')
  if (!f || !seq) return
  if (f === funisFone) { funisFeitos[String(seq)] = { por: '', ts: Math.floor(Date.now() / 1000) }; if (aba === 'funis') desenha() }
  try { window.swp.funilFeito(f, seq) } catch (_) { /* a proxima leitura pega */ }
}
// So marca o que e DESTE lead: a lista sem dono nao vale.
const funilJaFoi = (id) => !!(funisFeitos[String(id)] && funisFone
  && funisFone === String(estadoWa.phone || '').replace(/\D/g, ''))

function desenhaFunis() {
  let seqs = roteiro.sequences || []
  if (!organiza) seqs = seqs.filter((s) => !ocultos.has(s.id))
  if (filtro) seqs = seqs.filter((s) => (String(s.label || '') + ' ' + String(s.grp || '')).toLowerCase().includes(filtro))
  if (!seqs.length) return '<div class="vazio">' + (podeOrganizar ? 'Nenhum funil aqui. Toque no + pra criar.' : 'Nenhum funil ainda. Crie na dash, em SellWave Web > Mensagens e funis.') + '</div>'
  const { ordem, g } = porGrupo(seqs, 'funis')
  const umSo = ordem.length === 1
  let html = ''
  ordem.forEach((nome, i) => {
    if (!umSo || organiza) html += cabecaGrupo(nome, g[nome].length, '#8e17f0', i, ordem, 'funis')
    for (const s of g[nome]) {
      const ab = aberto === 'funil:' + s.id
      let prev = ''
      if (ab) {
        const passos = (s.items || [])
        prev = '<div class="funil-prev">' + (passos.length ? passos.map((p, j) => {
          const info = infoDoPasso(p.id || p)
          const k = TIPOS[info.tipo]
          // O QUE A PREVIA MOSTRA (05/11/2026): so o tempo que o VENDEDOR escolheu no funil dele. O
          // resto segue a regra do agente (10 s, mais depois de audio longo, 1 min antes da foto que
          // vem depois de audio), que a previa nao tem como saber - o rotulo antigo ("metade do
          // audio", "pausa 3s") ja estava errado desde 27/10 e confundia mais do que ajudava.
          const esp = (j > 0 && p && p.espera != null && p.espera !== '') ? rotuloEspera(p.espera) : ''
          return '<div class="passo" style="--kc:' + k.cor + '">'
            + '<span class="passo-ic">' + svg(k.ic) + '</span>'
            + '<span class="passo-n">' + (j + 1) + '</span>'
            + '<span class="passo-lbl">' + esc(info.label) + '</span>'
            + '<span class="passo-pausa' + (esp ? ' fixo' : '') + '">' + esp + '</span></div>'
        }).join('') : 'Funil sem passos.')
          + (s.stopOnReply ? '<div style="margin-top:4px;font-size:10px">Para se o lead responder.</div>' : '')
          + '</div>'
      }
      const jaFoi = funilJaFoi(s.id)
      const armado = funilArmado === s.id
      const fim = organiza ? botoesOrganiza(s, 'funil')
        : '<button class="enviar' + (armado ? ' armado' : '') + '" data-funil="' + esc(s.id) + '"'
          + ' title="' + (armado ? 'Clique de novo pra enviar de novo' : (jaFoi ? 'Já foi enviado pra este lead. Clique duas vezes pra repetir' : 'Disparar funil')) + '"'
          + (podeEnviar() ? '' : ' disabled') + '>'
          + IC_PLAY + '</button>'
      html += '<div class="funil' + (jaFoi ? ' feito' : '') + (organiza && ocultos.has(s.id) ? ' oculto' : '') + '">'
        + '<div class="funil-linha">'
        + '<span class="funil-ic">' + IC_ZAP + '</span>'
        + '<button class="funil-lbl" data-abre="funil:' + esc(s.id) + '">' + esc(s.label || s.id) + seloEscopo(s)
        + '<span class="passos">' + (s.items || []).length + ' passos</span>'
        + (jaFoi ? '<span class="funil-feito">' + IC_CHECK_MINI + 'já enviado</span>' : '')
        + '</button>'
        + fim
        + '</div>' + prev + '</div>'
    }
  })
  return html
}

// PAUSA EFETIVA DO PASSO: vale sim se estiver preenchido, senao delay. NUNCA soma.
//
// E a mesma conta do _pausaDoPasso do worker, e ela existe por reclamacao do Bruno em 18/08/2026:
// a tela tinha dois campos (espera e simula) e eles somavam, entao um passo de 10+10 ficava 20
// segundos parado. Aqui estava somando DE NOVO, por outro caminho: o painel dormia delay e o
// agente dormia mais sim por dentro do envio. Agora ha uma pausa so, e ela acontece com o
// "digitando..." ligado.
function pausaDoPasso(p) {
  const sim = Math.max(0, Number(p && p.sim) || 0)
  const del = Math.max(0, Number(p && p.delay) || 0)
  return sim > 0 ? sim : del
}

function infoDoPasso(id) {
  const m = (roteiro.messages || []).find((x) => x.id === id)
  if (m) return { tipo: 'text', label: m.label || m.text || id }
  const md = (roteiro.media || []).find((x) => x.id === id)
  if (md) return { tipo: TIPOS[md.kind] ? md.kind : 'document', label: md.label || id }
  return { tipo: 'text', label: String(id) }
}

function ligaItens(corpo) {
  for (const b of corpo.querySelectorAll('.sec')) b.onclick = () => { fechadas[b.dataset.sec] = !fechadas[b.dataset.sec]; desenha() }
  for (const b of corpo.querySelectorAll('[data-abre]')) b.onclick = () => { aberto = aberto === b.dataset.abre ? '' : b.dataset.abre; desenha() }
  for (const b of corpo.querySelectorAll('[data-fav]')) b.onclick = () => {
    const id = b.dataset.fav
    if (favoritos[id]) delete favoritos[id]; else favoritos[id] = 1
    guardaFavs(); desenha()
  }
  for (const b of corpo.querySelectorAll('[data-envia]')) b.onclick = () => disparaItem(b.dataset.envia)
  for (const b of corpo.querySelectorAll('[data-copiamsg]')) b.onclick = () => copiaDaPrevia(b)
  // O documento abre no programa do Windows, nao dentro do painel: PDF embutido pediria
  // visualizador e mais um furo na CSP, pra uma coisa que o vendedor olha uma vez.
  for (const b of corpo.querySelectorAll('[data-abredoc]')) {
    b.onclick = async () => {
      try {
        const r = await window.swp.abrirMidia(b.dataset.abredoc, b.dataset.doctitulo || 'Documento')
        // Se o leitor embutido falhar, o processo principal abre no navegador e avisa aqui: melhor
        // dizer que saiu do app do que o vendedor procurar a janela que nao existe.
        if (r && r.fora) rodape('abri no navegador: o leitor do app não deu conta deste arquivo')
      }
      catch (_) { rodape('não consegui abrir o arquivo', null, true) }
    }
  }
}
// O texto copiado sai do ROTEIRO, nao do balao: o balao tem a formatacao do WhatsApp desenhada
// (negrito sem os asteriscos), e o vendedor precisa colar com os simbolos pra sair igual.
function textoDaPrevia(id) {
  const m = achaMsg(id)
  if (m) return String(m.text || '')
  const md = achaMidia(id)
  return md ? String(md.caption || '') : ''
}
async function copiaDaPrevia(b) {
  const t = textoDaPrevia(b.dataset.copiamsg)
  if (!t.trim()) return
  let ok = false
  try { const r = await window.swp.copiar(t); ok = !!(r && r.ok) } catch (_) { ok = false }
  if (!ok) { try { await navigator.clipboard.writeText(t); ok = true } catch (_) { ok = false } }
  if (!ok) { rodape('não deu pra copiar'); return }
  rodape('mensagem copiada')
  // O check fica 1,5 s no lugar dos quadradinhos: e o unico sinal perto de onde ele clicou.
  b.classList.add('ok'); b.innerHTML = IC_CHECK_MINI
  setTimeout(() => { if (b.isConnected) { b.classList.remove('ok'); b.innerHTML = IC_COPIA } }, 1500)
}
function ligaFunis(corpo) {
  for (const b of corpo.querySelectorAll('[data-abre]')) b.onclick = () => { aberto = aberto === b.dataset.abre ? '' : b.dataset.abre; desenha() }
  for (const b of corpo.querySelectorAll('[data-funil]')) b.onclick = () => {
    const id = b.dataset.funil
    // DOIS CLIQUES SO PRA REPETIR (18/10/2026). Funil que nunca saiu pra este lead dispara no
    // primeiro clique, como sempre. O que ja saiu arma e espera a confirmacao, pra ninguem mandar a
    // mesma Etapa 1 duas vezes sem querer. A arma e por ID e vence em 6 s: com um booleano, armar a
    // Etapa 1 e clicar na Etapa 3 dispararia a 3 de primeira.
    if (funilJaFoi(id) && !(funilArmado === id && Date.now() < funilArmadoAte)) {
      funilArmado = id
      funilArmadoAte = Date.now() + 6000
      rodape('esse funil já foi enviado. Clique de novo pra repetir')
      desenha()
      setTimeout(() => { if (funilArmado === id && Date.now() >= funilArmadoAte) { funilArmado = ''; if (aba === 'funis') desenha() } }, 6200)
      return
    }
    funilArmado = ''
    disparaFunil(id)
  }
}

// AVISO QUE DURA. O pulso roda a cada 1,5 segundo e reescrevia o rodapé com "pronto": toda
// mensagem de erro sumia antes de o vendedor ler. Agora erro segura a linha por 10 segundos.
let avisoAte = 0
// Traduz o erro do navegador. ERR_PROXY_CONNECTION_FAILED não diz nada pra um vendedor.
// ───────────────────────────────────────────────────────────── pedidos
//
// A ABA PEDIDOS (16/10/2026, pedido do Bruno). O vendedor cadastra o pedido do cliente que está na
// conversa aberta, sem sair do WhatsApp.
//
// ONDE O PEDIDO VAI PARAR, e isto foi decidido pelo Bruno em 16/10 depois de a pergunta ir pra ele
// com as três saídas na mesa: o pedido daqui CAI EM ACEITAÇÕES, igualzinho ao Novo Pedido da dash.
// Quem cria o pedido na PayLog continua sendo o botão Aceitar. Não é burocracia: a API da PayLog não
// tem idempotência nem referência externa, então o anti-dobro por CPF é NOSSO (ver a memória
// aceitar-cria-pedido-paylog) e mandar direto daqui pularia ele, a conferência dupla e a trava
// aceite_trava. Pedido duplicado lá não tem desfazer barato.
//
// O OBJETO É O MESMO que o `buildOrder` do axion-produtor/src/lib/orders.js monta. Está portado aqui
// porque o painel roda com CSP fechada e sem empacotador, então não dá pra importar. É a mesma
// situação do `despacho-paylog.js`, que tem gêmeo no worker: MEXEU NUM, MEXE NO OUTRO. Campo com
// nome diferente faz o card entrar torto no meio dos outros e ninguém percebe até o Aceitar recusar.

const IC_SALVAR = svg('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>')
const IC_CHECK = svg('<path d="M20 6 9 17l-5-5"/>')
const IC_X = svg('<path d="M18 6 6 18M6 6l12 12"/>')
// A LIXEIRA da dash (o Trash2 do lucide), que e o desenho que ele reconhece: o X generico nao dizia
// que aquilo APAGA.
const IC_LIXO = svg('<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>')
const IC_RASC = svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>')
const IC_CLIPE = svg('<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.9-2.9l8.5-8.5"/>')
const IC_NOTA = svg('<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"/><path d="M14 2v6h6"/>')

// DOIS PASSOS, COMO NA DASH (16/10/2026, pedido do Bruno vendo a aba rodando). Primeiro o tipo de
// pagamento, nos dois cartoes verde e azul; depois o formulario. Na dash o formulario e tres
// COLUNAS; aqui a coluna e fina, entao viram tres blocos empilhados na mesma ordem e com os mesmos
// titulos: Dados do Cliente, Endereco, Tratamento e Anexo. Palavras dele: "eu gostaria de deixar o
// mais parecido possivel com o layout em que eles ja trabalham hoje".
const BLOCOS_PED = [
  {
    t: 'Dados do Cliente', bc: '#3b82f6',
    ic: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    linhas: [['cpf'], ['nome'], ['wa']],
  },
  {
    t: 'Endereço', bc: '#f59e0b',
    ic: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    // CIDADE SOBE PRO LADO DO BAIRRO e COMPLEMENTO DESCE pro espaco largo da linha da UF: o
    // complemento e o campo que mais recebe texto ("na esquina atras da igreja, perto do salao de
    // beleza") e a cidade e quase sempre uma palavra so.
    linhas: [['cep'], ['end', 'num'], ['bairro', 'cidade'], ['comp', 'uf']],
  },
  {
    t: 'Tratamento e Anexo', bc: '#00a884',
    ic: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    linhas: [['trat'], ['obs']],
  },
]
// AS MASCARAS SAO AS DA DASH (16/10/2026, pedido do Bruno: "conforme eu vou digitando, ele vai
// colocando na numeracao correta"). Gemeas do maskCPF/maskTel/maskCEP do axion-produtor/src/lib/
// orders.js - mexeu num, mexe no outro.
//
// Antes elas so entravam com o campo COMPLETO, porque mascarar no meio empurrava o cursor pro fim e
// a pessoa perdia a conta do que digitou. O conserto nao era adiar a mascara, era CONTAR OS DIGITOS
// antes do cursor e devolver ele pro mesmo lugar depois (ver `comMascara` logo abaixo). Com isso a
// mascara pode entrar a cada tecla, que e o que ele queria, e apagar no meio tambem funciona.
const mascCpf = (v) => dig(v).slice(0, 11)
  .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2')
const mascCep = (v) => dig(v).slice(0, 8).replace(/(\d{5})(\d)/, '$1-$2')
// CELULAR BRASILEIRO TEM 11 DIGITOS: DDD + 9 + 8. A mascara desenha o que existe; quem COBRA o 9 e
// a conferencia (telValido/telErro), que pinta o campo. Numero antigo de 8 digitos continua saindo
// certo - "(92) 8804-3235", nao "(92) 88043-235".
const mascTel = (v) => {
  let d = dig(v)
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2)
  d = d.slice(0, 11)
  if (d.length <= 2) return d.length ? '(' + d : d
  const ddd = d.slice(0, 2), resto = d.slice(2)
  const corte = resto.length > 8 ? 5 : 4
  if (resto.length <= corte) return '(' + ddd + ') ' + resto
  return '(' + ddd + ') ' + resto.slice(0, corte) + '-' + resto.slice(corte)
}
const telValido = (v) => { const d = dig(v); return d.length === 11 && d[2] === '9' && Number(d.slice(0, 2)) >= 11 }

// O 9 QUE FALTA DEPOIS DO DDD (17/10/2026, pedido do Bruno): "faltou um digito no numero do celular,
// esse digito que falta sempre e o 9, que vai depois do DDD; esses numeros que vem sem esse digito,
// eu gostaria que voce ja adicionasse essa correcaozinha".
//
// Celular brasileiro tem 11 digitos desde 2016, mas numero de 10 ainda chega: contato salvo ha anos,
// jid antigo do WhatsApp, planilha velha. Sem o 9 a transportadora nao entrega e a cobranca nao acha
// o cliente - e o vendedor descobre dias depois.
//
// SO EM CELULAR. Na numeracao antiga o assinante de celular comecava em 6, 7, 8 ou 9; 2 a 5 e
// telefone fixo, e enfiar um 9 num fixo INVENTA um numero que nao existe. Fixo passa intacto e a
// conferencia reclama, que e o certo: quem resolve e o vendedor, nao o chute.
const com9 = (v) => {
  let d = dig(v)
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2)
  if (d.length !== 10 || !'6789'.includes(d[2])) return v
  return mascTel(d.slice(0, 2) + '9' + d.slice(2))
}
const telErro = (v) => {
  const d = dig(v)
  if (!d.length) return ''
  if (d.length < 11) return 'Faltam ' + (11 - d.length) + (11 - d.length === 1 ? ' número' : ' números') + ': celular tem DDD + 9 + 8 dígitos'
  if (d[2] !== '9') return 'Falta o 9 depois do DDD'
  if (Number(d.slice(0, 2)) < 11) return 'DDD inválido'
  return ''
}

// A CAIXA QUE CRESCE. `height: auto` antes de ler o `scrollHeight`, senao ele devolve a altura
// atual e a caixa nunca DIMINUI quando o vendedor apaga texto. O teto esta no CSS (max-height), e
// passando dele a propria caixa rola.
function ajustaAltura(el) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}
function ajustaTodasAlturas(onde) {
  for (const el of (onde || document).querySelectorAll('textarea.cresce')) ajustaAltura(el)
}

// APLICA A MASCARA SEM PERDER O CURSOR. Conta quantos DIGITOS existiam antes do cursor, remonta o
// texto e recoloca o cursor depois da mesma quantidade de digitos. E por isso que da pra mascarar a
// cada tecla: contando digito, e nao caractere, pontuacao que entra ou sai no meio nao desloca nada.
function comMascara(el, fn) {
  const antes = String(el.value || '')
  const pos = el.selectionStart == null ? antes.length : el.selectionStart
  const digAntes = antes.slice(0, pos).replace(/\D/g, '').length
  const novo = fn(antes)
  if (novo === antes) return novo
  el.value = novo
  let i = 0, vistos = 0
  while (i < novo.length && vistos < digAntes) { if (/\d/.test(novo[i])) vistos += 1; i += 1 }
  try { el.setSelectionRange(i, i) } catch (_) { /* campo sem selecao, tudo bem */ }
  return novo
}

// ── PRAZO DE ENTREGA ────────────────────────────────────────────────────────────────────────
// Gemeo do axion-produtor/src/lib/prazo-entrega.js. Numero por UF, da tabela da transportadora.
const DIAS_UF = {
  AC: 8, AL: 5, AP: 8, AM: 11, BA: 5, CE: 7, DF: 5, ES: 3, GO: 4,
  MA: 6, MT: 5, MS: 4, MG: 3, PA: 6, PB: 6, PR: 4, PE: 7, PI: 5,
  RJ: 4, RN: 6, RS: 4, RO: 7, RR: 11, SC: 4, SP: 3, SE: 6, TO: 5,
}
const TRANSPORTES = [
  { id: 'five', nome: 'Transportadora', desc: 'entrega no endereço', oficial: true },
  { id: 'correios', nome: 'Correios', desc: 'entrega no endereço', oficial: false },
  { id: 'correios_retirada', nome: 'Correios · retirada', desc: 'cliente busca na agência', oficial: false },
]
const TRANSPORTE_PADRAO = 'five'
const CEP_UF = [[0, 'SP'], [1, 'SP'], [2, 'RJ'], [3, 'MG'], [4, 'BA'], [5, 'PE'], [6, 'CE'], [7, 'DF'], [8, 'PR'], [9, 'RS']]
const ufDoEndereco = (uf, cep) => {
  const u = String(uf || '').toUpperCase().trim()
  if (DIAS_UF[u]) return u
  // O PRIMEIRO DIGITO SO VALE COM O CEP INTEIRO. Com o CEP pela metade ele chutava um estado a cada
  // tecla - o Bruno digitou "2" e a tela prometeu "4 dias uteis, estimativa pra RJ". Prazo errado
  // aqui vira prazo errado prometido ao cliente no WhatsApp.
  const d = dig(cep)
  if (d.length !== 8) return null
  const par = CEP_UF.find(([n]) => n === Number(d[0]))
  return par ? par[1] : null
}
const somaUteis = (dias) => {
  const d = new Date()
  let faltam = dias
  while (faltam > 0) { d.setDate(d.getDate() + 1); const s = d.getDay(); if (s !== 0 && s !== 6) faltam -= 1 }
  return d
}
function previsaoEntrega(uf, cep, transporte) {
  const u = ufDoEndereco(uf, cep)
  if (!u) return null
  const t = TRANSPORTES.find((x) => x.id === (transporte || TRANSPORTE_PADRAO)) || TRANSPORTES[0]
  const base = DIAS_UF[u]
  const dias = t.id === 'correios_retirada' ? base + 1 : t.id === 'correios' ? base + 2 : base
  const d = somaUteis(dias)
  return { uf: u, dias, ate: dd2(d.getDate()) + '/' + dd2(d.getMonth() + 1), oficial: t.oficial, transporte: t }
}
const dd2 = (n) => String(n).padStart(2, '0')

// CEARA: A TRANSPORTADORA NAO ATENDE O ESTADO. Gemea da dash (novo-pedido.jsx, o efeito da linha
// 236 e o bloco da 639), regra do Bruno de 14/10/2026.
//
// La o padrao e Correios NO ENDERECO e o botao Transportadora fica travado; os dois Correios valem.
// Quem JA escolheu retirada nao e mexido - a regra antiga prendia o Ceara em retirada e atropelava a
// escolha que o vendedor tinha acabado de fazer.
const semTransportadoraCE = (uf) => String(uf || '').trim().toUpperCase() === 'CE'
const transpEfetivoDe = (uf, transp) => {
  const ce = semTransportadoraCE(uf)
  const atual = String(transp || '').trim() || (ce ? 'correios' : TRANSPORTE_PADRAO)
  return (ce && atual === 'five') ? 'correios' : atual
}
const transpEfetivo = () => transpEfetivoDe(ped.uf, ped.transp)

// `m` = a mascara que entra a cada tecla. `trava` = campo que a busca de CEP preenche e bloqueia
// quando ela traz o valor (o cadeado aparece no rotulo, igual a dash).
const CAMPOS_PED = {
  cpf: { r: 'CPF', req: true, ph: '000.000.000-00', m: mascCpf, num: true },
  nome: { r: 'Nome', req: true, ph: 'Nome do cliente' },
  wa: { r: 'WhatsApp', req: true, ph: '(00) 90000-0000', m: mascTel, num: true },
  cep: { r: 'CEP', req: true, ph: '00000-000', m: mascCep, num: true },
  end: { r: 'Rua', req: true, ph: 'Rua', trava: true },
  num: { r: 'Número', req: true, ph: 'Nº' },
  bairro: { r: 'Bairro', req: true, ph: 'Bairro', trava: true },
  // CAIXA QUE CRESCE enquanto ele digita, ate um teto: "conforme o meu vendedor vai digitando
  // bastante coisa, esse quadrado vai ficando um pouquinho maior verticalmente, pra que ele veja
  // todo o complemento que esta adicionando". Uma linha quando esta vazio, pra nao roubar espaco
  // do formulario de quem nao usa o campo.
  comp: { r: 'Complemento', ph: 'Ponto de referência, bloco, apto...', area: true, cresce: true },
  cidade: { r: 'Cidade', req: true, ph: 'Cidade', trava: true },
  uf: { r: 'UF', req: true, ph: 'UF', max: 2, trava: true },
  obs: { r: 'Observações (opcional)', area: true, ph: 'Ex: Vai pagar dia 5, desconto de R$50...' },
}
const PARES = { end: 'num', bairro: 'cidade', comp: 'uf' }
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']

let ped = {}             // o que está digitado agora
let pedTipo = ''         // '' = ainda escolhendo | 'entrega' | 'antecipado'
let rascunhos = []
let rascId = ''          // vazio = ainda nao existe no servidor; o id vem de la no 1o save
let pedErros = []        // só preenche depois de tentar cadastrar
let pedSalvando = ''     // 'rascunho' | 'cadastro' | 'anexo'
let pedFeito = ''        // mensagem verde depois de cadastrar
let ofertas = []         // o catálogo de tratamentos, do servidor
let ofertasEstado = ''   // '' | 'carregando' | 'ok' | 'erro'
let anexos = []          // comprovantes já no R2: { nome, url, mime }
// NOME DO ARQUIVO QUE ESTA SUBINDO AGORA. Na dash a linha do arquivo aparece no instante em que ele
// e escolhido; aqui ela so aparecia DEPOIS da subida, e durante o envio a lista ficava vazia - o
// unico sinal era um botao escrito "enviando...", sem nome, sem tamanho e sem como cancelar.
let subindo = ''
// A BUSCA DE CEP, e as duas guardas que a dash aprendeu na pratica (06/10/2026):
//  1. RESPOSTA ATRASADA NAO MANDA. O vendedor digita um CEP, ve que errou e digita outro antes do
//     primeiro responder; sem guarda, a resposta do CEP VELHO sobrescreve o endereco do novo e o
//     pacote sai pro lugar errado, com a tela mostrando o CEP certo e o endereco errado.
//  2. TRAVA SO O QUE VEIO. Campo que a base nao tem fica livre pra digitar - o CEP geral de cidade
//     costuma trazer bairro e cidade sem a rua.
let cepEmVoo = ''        // qual CEP esta valendo agora
let cepBuscando = false
let cepRuim = false      // todas as bases disseram que nao existe
// BUSCA QUE NAO RESPONDEU e coisa DIFERENTE de CEP que nao existe, e as duas davam na mesma (nada):
// sem internet, sem proxy ou com as tres bases fora do ar, o campo girava e depois voltava pro normal
// sem dizer nada - o vendedor esperava um endereco que nunca vinha em vez de digitar na mao. Agora a
// tela AVISA e oferece "tentar de novo".
let cepFalhou = false
// E "AS BASES NAO TEM ESTE ENDERECO" e uma TERCEIRA coisa, que nao e erro de ninguem: CEP terminado
// em 000 e o CEP geral da cidade e nenhuma das tres bases tem endereco pra ele (medido em 17/10).
// Mandar "tentar de novo" aqui seria mentir - tentar mil vezes da no mesmo. O recado certo e: digite
// na mao. Dizer "CEP invalido" seria pior ainda: o CEP existe, e o pedido ia parar por nada.
let cepSemBase = false
let cepTravados = {}     // { end: true, bairro: true, ... } - veio da busca, nao se digita
// VENDA FUTURA: so no pagamento na entrega, igual a dash.
let vendaFutura = false
let dataFutura = ''      // 'AAAA-MM-DD'
let calAberto = false
let calMes = ''          // 'AAAA-MM' que o calendario esta mostrando
// DE QUEM E O PEDIDO: congelado no instante em que o formulario abriu, e NAO muda mais.
//
// Regra do Bruno em 16/10: "caso eu esteja na metade do processo de criar aquele pedido para aquele
// lead e eu clico em outra conversa, aquele pedido ainda assim vai ser criado pelo antigo, porque eu
// estava na conversa na qual eu iniciei o processo".
//
// E o MESMO padrao que o disparo de funil ja usa (ver o `alvo` dentro do `roda`), e aqui a
// consequencia de errar e pior: funil errado manda mensagem pra pessoa errada; pedido errado cria
// PEDIDO no nome da pessoa errada, e isso vira comissao, despacho e cobranca. Depois que o
// formulario abre, nada neste arquivo pode voltar a ler `estadoWa` pra saber de quem e o pedido.
let pedLead = null       // { chatId, phone, nome }

const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '')

// CPF de verdade, com os dois dígitos. A mesma conta do despacho-paylog.js: CPF errado só aparece
// quando a PayLog recusa, e aí o pedido já está na fila do Bruno.
function cpfValido(v) {
  const c = dig(v)
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false
  let s = 0
  for (let i = 0; i < 9; i++) s += Number(c[i]) * (10 - i)
  let d = (s * 10) % 11
  if (d === 10) d = 0
  if (d !== Number(c[9])) return false
  s = 0
  for (let i = 0; i < 10; i++) s += Number(c[i]) * (11 - i)
  d = (s * 10) % 11
  if (d === 10) d = 0
  return d === Number(c[10])
}

const emDinheiro = (n) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// O TRATAMENTO E COMPARADO PELO `key`, NUNCA PELO ROTULO. "GlicoSix - 4 Meses" e "Glico Six - 4
// Meses" sao a MESMA oferta (a Five renomeou e mudou so o espaco) e casar por nome duplica o kit.
const ofertaDe = (k) => ofertas.find((o) => String(o.key) === String(k)) || null

// DO MAIS BARATO PRO MAIS CARO, a ordem da dash. Sem isto a mesma lista aparecia em ordem diferente
// nas duas telas, e o vendedor que decorou a posicao na dash clicava no vizinho aqui.
const ofertasEmOrdem = () => [...ofertas].sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0))

// O ENDERECO SO E OBRIGATORIO NO PAGAMENTO NA ENTREGA, a mesma regra da dash
// (novo-pedido.jsx:380-381, onde as duas travas sao `if (tipo === 'entrega' && ...)`).
// O arquivo ja fazia esse escopo pro comprovante e deixou o endereco de fora por engano.
const DO_ENDERECO = ['cep', 'end', 'num', 'bairro', 'comp', 'cidade', 'uf']

function confere(f) {
  const faltam = []
  const soEntrega = pedTipo === 'entrega'
  for (const [k, c] of Object.entries(CAMPOS_PED)) {
    if (!soEntrega && DO_ENDERECO.includes(k)) continue
    if (c.req && !String(f[k] || '').trim()) faltam.push(c.r)
  }
  if (!ofertaDe(f.tratKey)) faltam.push('Tratamento')
  // VALOR ZERO PARA AQUI, igual a dash (novo-pedido.jsx:383). Acontece de verdade: o worker monta a
  // lista com `price: Number(...) || 0`, e kit cadastrado sem preco vem com zero. Sem esta linha o
  // pedido entrava como R$ 0,00 e so aparecia na conferencia do Bruno, ou pior, no financeiro.
  else if (!(Number((ofertaDe(f.tratKey) || {}).price) > 0)) faltam.push('Defina o valor do pedido')
  if (String(f.cpf || '').trim() && dig(f.cpf).length < 11) faltam.push('CPF incompleto, precisa dos 11 dígitos')
  else if (String(f.cpf || '').trim() && !cpfValido(f.cpf)) faltam.push('CPF inválido, confira os números')
  // O CELULAR PRECISA DO 9, e e aqui que isso para - nao no Aceitar, com o cliente esperando. Foi
  // assim que um pedido entrou sem o 9 em 19/08/2026.
  if (String(f.wa || '').trim() && !telValido(f.wa)) faltam.push(telErro(f.wa) || 'WhatsApp precisa de DDD + 9 + 8 dígitos')
  if (cepRuim && soEntrega) faltam.push('CEP não encontrado, corrija antes de continuar')
  if (vendaFutura && !dataFutura) faltam.push('Escolha a data da venda futura')
  if (String(f.uf || '').trim() && !UFS.includes(String(f.uf).toUpperCase())) faltam.push('UF inválida')
  if (String(f.cep || '').trim() && dig(f.cep).length !== 8) faltam.push('CEP precisa de 8 dígitos')
  // AS MESMAS DUAS REGRAS DO ACEITAR (problemasPaylog no despacho-paylog.js). Sem elas, o vendedor
  // fechava a venda, cadastrava, lia "Pedido cadastrado" e o pedido so era recusado DEPOIS, no
  // Aceitar do Bruno, com o cliente ja esperando. Barrar aqui custa 10 segundos de digitacao;
  // barrar la custa um pedido parado na fila e um vendedor que nao sabe que parou.
  //
  // Nome: a PayLog exige nome e sobrenome. "Maria" sozinho e recusado.
  const _nome = String(f.nome || '').trim().replace(/\s+/g, ' ')
  if (_nome && _nome.split(' ').filter((x) => x.length > 1).length < 2) faltam.push('Nome e sobrenome do cliente')
  // Telefone: 10 ou 11 digitos depois de tirar o 55. Numero cortado passava daqui direto.
  let _tel = dig(f.wa)
  if (_tel.length >= 12 && _tel.startsWith('55')) _tel = _tel.slice(2)
  // SO SE O telErro ACIMA NAO FALOU NADA: os dois cobram a mesma coisa, e o quadro listava duas
  // linhas pro mesmo telefone. A dash lista uma (novo-pedido.jsx:406). Esta continua existindo
  // porque e a regra do Aceitar (problemasPaylog), que aceita 10 digitos - e o dia que o telValido
  // mudar, ela segue barrando o que a PayLog recusa.
  if (String(f.wa || '').trim() && !telErro(f.wa) && (_tel.length < 10 || _tel.length > 11)) faltam.push('WhatsApp incompleto (DDD + número)')
  // COMPROVANTE SO E OBRIGATORIO NO PAGAMENTO NA ENTREGA, a mesma regra da dash (novo-pedido.jsx):
  // no antecipado o dinheiro ja entrou e nao ha o que comprovar.
  if (pedTipo === 'entrega' && !anexos.length) faltam.push('Comprovante (imagem, vídeo ou áudio)')
  return faltam
}

const p2 = (x) => String(x).padStart(2, '0')
const ddmm = () => { const d = new Date(); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) }
const hhmm = () => { const d = new Date(); return p2(d.getHours()) + ':' + p2(d.getMinutes()) }
const NL = String.fromCharCode(10)

// A MENSAGEM QUE O CLIENTE RECEBE fica gravada no pedido, no campo `raw`. O Cadastro de Pedidos da
// dash mostra esse campo como "mensagem enviada ao lead", e pedido nascido sem ele aparece em branco
// lá (já aconteceu, e o Bruno viu). Texto igual ao textoDadosEnvio do orders.js.
function textoPedido(o) {
  const rua = [o.end, o.num].filter(Boolean).join(', ')
  const cidUf = [o.cidade, (o.uf || '').toUpperCase()].filter(Boolean).join(' / ')
  return [
    '⭐ Pedido Concluído! ⭐', '',
    '👤 Nome: ' + (o.nome || ''),
    '📍CPF: ' + mascCpf(o.cpf),
    '📍Rua : ' + rua,
    '📍Bairro: ' + (o.bairro || ''),
    '📍Cidade e Estado: ' + cidUf,
    '📍Complemento: ' + (o.comp || ''),
    '📍CEP: ' + mascCep(o.cep || ''),
    // mascTel, NAO formata: o `formata` tira qualquer 55 do inicio, entao cliente de DDD 55 (Santa
    // Maria, Uruguaiana, Bage) recebia o telefone sem formato nenhum - e o mesmo texto fica gravado
    // no lead.raw, que a dash mostra como "a mensagem enviada ao lead". O mascTel so tira o 55
    // quando ele e DDI (12 digitos ou mais), que e a regra do maskTel da dash.
    '📲 : ' + mascTel(o.wa || ''), '',
    'Tratamento Referente: ' + (o.trat || o.prod || ''),
    'Valor do Pedido: R$ ' + emDinheiro(o.vl),
    'Forma de Pagamento após a Entrega',
    'Prazo de entrega de 10 a 12 dias úteis.', '',
    'Assim que o produto chegar a Equipe vai entrar em contato para enviar o meio de pagamento.',
    'Importante: Seu pedido será despachado em 10 minutos.',
  ].join(NL)
}

// O TERMO, igual ao textoTermo do orders.js. Vai ANTES do pedido concluído: o cliente confirma e
// só então o vendedor manda o resto.
function textoTermo(o) {
  // O NOSSO NOME COMO PADRAO, igual ao orders.js:444. O motivo esta no comentario de la: em
  // 21/09/2026 um vendedor copiou o termo com o produto antigo e o Bruno mandou fixar o nosso. Sem
  // o padrao, termo copiado antes de escolher o tratamento dizia "a compra do produto," e pronto.
  const produto = String(o.prod || '').trim() || 'Glico Six'
  return [
    'Declaração de Confirmação de Compra',
    'Eu, ' + (o.nome || 'o cliente') + ', portador do CPF n ' + mascCpf(o.cpf) + ', confirmo a compra do produto '
      + produto + ', comprometendo-me a realizar o pagamento no ato do recebimento, conforme as condições acordadas.',
    '', 'Advertência',
    'Em caso de inadimplemento, estou ciente de que será aplicada uma multa de 10% sobre o valor do produto, juros de 1% ao mês, correção monetária com base no IGPM-FGV, e honorários advocatícios no percentual de 20% sobre o montante devido.',
    '', 'Data: ' + ddmm() + '/' + new Date().getFullYear(),
    // A PERGUNTA E A ULTIMA LINHA, com os asteriscos do negrito do WhatsApp. Pedido do Bruno em
    // 16/09/2026 (esta no orders.js:454-457): "ele precisa enxergar isso facil". Faltava aqui, e o
    // vendedor que cadastrava pelo app mandava o termo sem pedir confirmacao nenhuma.
    '', 'Você confirma os termos acima e o envio, *SIM* ou *NÃO*?',
  ].join(NL)
}

// O ID DO PEDIDO NASCE UMA VEZ E SOBREVIVE A TENTATIVA QUE FALHOU (16/10/2026, auditoria).
//
// O `montaPedido` sorteava `Date.now()` a cada chamada, entao cada clique em Cadastrar criava um id
// NOVO - e o anti-duplicata do servidor casa por id. Com a rede engasgando (4G, 52x do Cloudflare,
// ou o tempo limite de 30s estourando numa gravacao que JA tinha sido feita), o vendedor via "nao
// deu pra falar com a dash" com o formulario intacto, clicava de novo e o resultado eram DOIS cards
// do mesmo pedido - dois pedidos na PayLog, duas cobrancas, dois frascos despachados.
// Agora o id e o mesmo enquanto o formulario for o mesmo: a segunda tentativa cai no `ja: true` do
// servidor e o vendedor le "Esse pedido ja estava cadastrado".
let pedIdFixo = 0
function montaPedido(f) {
  const id = pedIdFixo || Date.now()
  const of = ofertaDe(f.tratKey) || {}
  const o = {
    id, external_id: 'MAN-' + id, orig: 'Manual',
    // MASCARADO, como a dash grava (buildOrder le o formulario, e o formulario da dash guarda
    // mascarado). Aqui ia com `dig()`, e o pedido do app saia diferente de todos os outros na fila:
    // Aceitacoes mostra `l.cep` direto ("CEP: 88501000") e o modal do CRM mostra os tres crus,
    // inclusive nos botoes de copiar. Quem le a fila nao tem como saber que aquele veio do app.
    nome: String(f.nome || '').trim(), cpf: mascCpf(f.cpf), wa: mascTel(f.wa), email: '',
    // O COMPLEMENTO VAI NUMA LINHA SO. A caixa cresce na tela, mas quebra de linha gravada no
    // pedido vira etiqueta torta na transportadora e buraco no texto de envio.
    cep: mascCep(f.cep), end: String(f.end || '').trim(), num: String(f.num || '').trim(),
    comp: String(f.comp || '').replace(/\s+/g, ' ').trim(),
    bairro: String(f.bairro || '').trim(), cidade: String(f.cidade || '').trim(), uf: String(f.uf || '').toUpperCase().trim(),
    // PRODUTO E VALOR SAEM DO CATALOGO, nunca do que foi digitado. Preço à mão diverge do catálogo
    // e contamina receita, comissão e margem sem ninguém ver de onde veio (decisão de 14/08/2026).
    prod: String(of.prod || of.label || '').trim(), trat: String(of.label || '').trim(), vl: Number(of.price) || 0,
    // VAZIO fica VAZIO: sem taxa no pedido, a dash usa a do vendedor.
    com_pct: '',
    pgto: '', spg: 'Pendente',
    // TRANSPORTE E PRAZO: a escolha muda o prazo que o vendedor prometeu ao cliente, entao ela nao
    // pode se perder no caminho. Vazio = transportadora, que e o padrao da casa.
    // A EFETIVA, nao a que esta no campo: pedido pro Ceara em que o vendedor nunca encostou nos
    // botoes tinha `transp` vazio, e vazio quer dizer "transportadora" - a tela mostrava Correios e
    // o pedido saia como Transportadora, num estado que ela nao atende. Vazio continua querendo
    // dizer padrao, pra nao mudar o significado do campo em pedido nenhum.
    transp: (() => { const t = transpEfetivoDe(f.uf, f.transp); return t === TRANSPORTE_PADRAO ? '' : t })(),
    mod: pedTipo === 'antecipado' ? 'antecipado' : 'entrega',
    // O DONO É DECIDIDO NO SERVIDOR, pelo login (handlePedidoNovo carimba o `at`). Mandar daqui
    // deixaria o painel escolhendo de quem é a venda.
    col: 'A Enviar', obs: String(f.obs || '').trim(),
    // VENDA FUTURA vira a etiqueta E o agendamento: e o `agend` que diz a cobranca quando voltar.
    // Sem ele o pedido entra na fila de hoje e o cliente e cobrado antes do combinado.
    tags: (pedTipo === 'entrega' && vendaFutura && dataFutura) ? ['venda-futura'] : [],
    fu: null,
    agend: (pedTipo === 'entrega' && vendaFutura && dataFutura) ? dataFutura + 'T12:00' : '',
    track: '', link: '',
    data: ddmm(),
    hist: [{ from: '—', to: 'A Enviar', who: 'Sellwave Web', time: ddmm() + ' ' + hhmm() }],
    comments: [],
    five_status: 'pendente_despacho',
    comprovante_url: (anexos[0] && anexos[0].url) || '',
    comprovante_mime: (anexos[0] && anexos[0].mime) || '',
    // O NOME VAI JUNTO: ele existe aqui do lado e era descartado na montagem. O modal do CRM mostra
    // o nome em cima de cada anexo quando o pedido tem mais de um (projects-kanban.jsx), e e o que
    // deixa separar o print do termo do video do comprovante.
    comprovantes: anexos.map((a) => ({ url: a.url, mime: a.mime, nome: a.nome })),
  }
  o.raw = textoPedido(o)
  return o
}

// ─── catálogo e rascunhos ───

async function pegaOfertas() {
  if (ofertasEstado === 'carregando') return
  ofertasEstado = 'carregando'
  try {
    const r = await window.swp.tratamentos()
    ofertas = (r && r.ok && Array.isArray(r.offers)) ? r.offers : []
    ofertasEstado = ofertas.length ? 'ok' : 'erro'
  } catch (_) { ofertas = []; ofertasEstado = 'erro' }
  if (aba === 'pedidos') desenha()
}

let ultimaListaRasc = 0
async function pegaRascunhos() {
  if (window.__swFoto) return          // o exemplo da foto já traz a lista que ela quer retratar
  try {
    const r = await window.swp.rascunhos('')
    // SERVIDOR FORA NAO APAGA A LISTA DA TELA (18/10/2026). Era
    // `rascunhos = (r && r.ok && ...) ? r.rascunhos : []`, entao um 401, um 500 ou a dash fora do ar
    // zeravam a lista e o selo da aba. Na tela isso e IDENTICO a "voce nao tem rascunho nenhum", e
    // foi assim que um rascunho que EXISTE no servidor passou a nao existir pro vendedor.
    // So troca a lista quando a resposta e boa; no erro, fica o que ja estava.
    if (r && r.ok && Array.isArray(r.rascunhos)) rascunhos = r.rascunhos
  } catch (_) { /* servidor fora: a aba ainda cadastra, só não lista rascunho */ }
  const selo = $('selo-pedidos')
  if (selo) { selo.hidden = !rascunhos.length; selo.textContent = String(rascunhos.length) }
}

const rotuloRasc = (r) => {
  const d = (r && r.dados) || {}
  return String(d.nome || '').trim() || formata(r && r.phone) || 'rascunho sem nome'
}
const detalheRasc = (r) => {
  const d = (r && r.dados) || {}
  const of = d.tratKey ? ofertaDe(d.tratKey) : null
  return [of && of.label, d.cidade].filter(Boolean).join(' · ') || 'nada preenchido ainda'
}

// ─── desenho ───

function desenhaPedidos() {
  // A LISTA DE RASCUNHO SAI ANTES DE QUALQUER RECUSA (18/10/2026).
  //
  // Os dois `return` abaixo (conversa de grupo e "sem conversa aberta") devolviam SO o aviso, e e
  // exatamente nesse estado que o vendedor vai procurar o rascunho: trocar de numero abre o
  // WhatsApp na LISTA de conversas, e numero pedindo QR nem lista tem, entao `estadoWa.phone` e ''.
  // MEDIDO EM 18/10: o Bruno gravou TRES rascunhos as 17:30 (estao em swweb_rascunho, com nome, CPF
  // e endereco), clicou em outros numeros e a aba Pedidos escreveu "Abra a conversa do cliente",
  // sem lista nenhuma. Palavras dele: "nao gerou rascunho". Gerou: a tela e que nao mostrava.
  const rasc = rascunhos.length ? '<div class="form" style="margin-top:12px">' + listaRascunhos() + '</div>' : ''

  // Formulario ABERTO nao e do que esta na tela, e do lead congelado: abrir o grupo da equipe no
  // meio de um pedido nao pode engolir o que ele ja digitou.
  if (estadoWa.grupo && !pedTipo) return '<div class="vazio">Conversa de grupo.<br>O cadastro de pedido é por cliente.</div>' + rasc

  let h = ''
  if (pedFeito) h += '<div class="form"><div class="aviso bom">' + esc(pedFeito) + '</div></div>'

  // PASSO 1: o tipo de pagamento, antes de qualquer campo.
  if (!pedTipo) {
    if (!estadoWa.phone) return h + '<div class="vazio">Abra a conversa do cliente.<br>O pedido nasce com o número dela.</div>' + rasc
    h += '<div class="tipo">'
      + '<button class="tipo-cx ent" data-tipo="entrega">'
      + '<span class="ic">' + svg('<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M14 9h4l4 4v4a1 1 0 0 1-1 1h-2"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>') + '</span>'
      + '<span><span class="t1">Pagamento na Entrega</span><span class="t2">Cliente paga ao receber o produto</span></span>'
      + '</button>'
      + '<button class="tipo-cx ant" data-tipo="antecipado">'
      + '<span class="ic">' + svg('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>') + '</span>'
      + '<span><span class="t1">Pagamento Antecipado</span><span class="t2">Cliente paga antes do envio</span></span>'
      + '</button>'
      + '</div>'
    return h + rasc
  }

  // PASSO 2: o formulário.
  h += '<div class="form">'
  if (pedErros.length) {
    // O TITULO DA CAIXA TEM QUE DIZER A VERDADE (16/10/2026, auditoria). Era sempre "Falta
    // preencher:", inclusive pra erro de rede e pra a trava de dono - o vendedor lia "Falta
    // preencher: nao deu pra falar com a dash" e ia cacar campo vazio em vez de tentar de novo.
    // Pior na trava mais importante do app ("Este pedido e de Fulano"), que vira um pedido de
    // confirmacao e nao um campo faltando.
    const _soCampos = pedErros.every((x) => !/n[aã]o deu|servidor|dash|rede|internet|Este pedido é de|PayLog/i.test(String(x)))
    h += '<div class="aviso ruim">' + (_soCampos ? 'Falta preencher:' : 'Confira antes de cadastrar:') + '<ul>'
      + pedErros.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>'
  }
  h += '<div style="display:flex;align-items:center;gap:8px;margin-bottom:9px">'
    + '<span class="selo-tipo ' + (pedTipo === 'entrega' ? 'ent' : 'ant') + '">'
    + (pedTipo === 'entrega' ? 'Pagamento na entrega' : 'Pagamento antecipado') + '</span>'
    + '<button class="bt sec" id="pd-voltar" style="height:26px;padding:0 9px;font-size:11px;margin-left:auto">Trocar</button>'
    + '</div>'
  // DE QUEM E O PEDIDO, sempre a vista. Com a conversa trocada na tela, esta linha e a unica coisa
  // que diz que o formulario continua sendo do cliente de antes - e e o que evita o vendedor
  // cadastrar achando que e do que esta vendo agora.
  if (pedLead) {
    const trocou = (estadoWa.phone || '') && (estadoWa.phone || '') !== pedLead.phone
    const agora = estadoWa.nome || formata(estadoWa.phone || '') || 'o cliente de agora'
    h += '<div class="dono-ped' + (trocou ? ' trocou' : '') + '">'
      + '<div class="l">'
      + svg('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>')
      + '<span class="q">' + esc(pedLead.nome || formata(pedLead.phone) || 'cliente') + '</span>'
      + (trocou ? '<span class="a">a conversa mudou</span>' : '')
      + '</div>'
      // O BOTAO SO EXISTE QUANDO HA PRA ONDE IR. Fora da troca ele seria um jeito de zerar o
      // formulario sem querer.
      + (trocou
        ? '<button class="bt-troca" id="pd-troca"' + (pedSalvando ? ' disabled' : '') + '>'
          + svg('<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>')
          + '<span>Trocar para ' + esc(agora) + '</span></button>'
        : '')
      + '</div>'
  }

  for (const b of BLOCOS_PED) {
    // O TITULO MUDA COM O TIPO, como na dash (novo-pedido.jsx:678): no antecipado nao ha anexo
    // nenhum, entao prometer "e Anexo" no titulo era prometer um campo que nem aparece.
    const tit = (b.t === 'Tratamento e Anexo' && pedTipo !== 'entrega') ? 'Tratamento' : b.t
    h += '<div class="bloco" style="--bc:' + b.bc + '"><h3>' + svg(b.ic) + esc(tit) + '</h3>'
    for (const linha of b.linhas) {
      if (linha[0] === 'trat') { h += campoTratamento(); continue }
      const par = PARES[linha[0]]
      h += '<div class="cx' + (par ? ' par' : '') + (par === 'uf' ? ' uf' : '') + '">'
        + campoPed(linha[0]) + (par ? campoPed(par) : '') + '</div>'
    }
    if (b.t === 'Dados do Cliente') h += blocoVendaFutura()
    if (b.t === 'Endereço') h += blocoPrazo()
    if (b.t === 'Tratamento e Anexo' && pedTipo === 'entrega') h += campoAnexo()
    h += '</div>'
  }

  // SO O CADASTRAR ESPERA O ANEXO. Copiar envio, Copiar termo e Rascunho nao dependem dele - e e
  // exatamente enquanto o video de 9 MB sobe que o vendedor manda o termo pro cliente. Na dash os
  // dois Copiar nao olham o upload e o Cadastrar olha so o proprio envio (novo-pedido.jsx:743-752).
  const trabalhando = !!pedSalvando
  const noCadastro = pedSalvando === 'cadastro' || pedSalvando === 'rascunho'
  h += '<div class="acoes" style="grid-template-columns:1fr 1fr">'
    + '<button class="bt sec" id="pd-copia-dados"' + (noCadastro ? ' disabled' : '') + '>Copiar envio</button>'
    + '<button class="bt sec" id="pd-copia-termo"' + (noCadastro ? ' disabled' : '') + '>Copiar termo</button>'
    + '</div>'
  h += '<div class="acoes">'
    + '<button class="bt sec" id="pd-rasc"' + (noCadastro ? ' disabled' : '') + '>'
    + (pedSalvando === 'rascunho' ? IC_GIRA : IC_SALVAR) + 'Rascunho</button>'
    + '<button class="bt pri" id="pd-ok"' + (trabalhando ? ' disabled' : '') + '>'
    + (pedSalvando === 'cadastro' ? IC_GIRA : IC_CHECK)
    + (pedSalvando === 'anexo' ? 'Enviando anexo' : 'Cadastrar Pedido') + '</button>'
    + '</div>'
  h += '<div style="margin-top:8px;font-size:10.5px;line-height:14px;color:var(--apagado)">'
    + 'O pedido entra em Aceitações, como o da dash. Quem envia pra PayLog é o Aceitar.</div>'

  if (rascunhos.length) h += '<div style="margin-top:12px">' + listaRascunhos() + '</div>'
  return h + '</div>'
}

function listaRascunhos() {
  let h = '<div class="grp primeiro"><span>Rascunhos</span><span class="n" style="--ac:' + TIPOS.text.cor + '">' + rascunhos.length + '</span></div>'
  for (const r of rascunhos) {
    h += '<div class="rasc">'
      + '<span class="ic">' + IC_RASC + '</span>'
      + '<button class="txt" data-abre="' + esc(r.id) + '">'
      + '<div class="t1">' + esc(rotuloRasc(r)) + '</div>'
      + '<div class="t2">' + esc(detalheRasc(r)) + '</div>'
      + '</button>'
      + '<button class="segue" data-abre="' + esc(r.id) + '">' + IC_RASC + '<span>Continuar</span></button>'
      + '<button class="lixo" data-apaga="' + esc(r.id) + '" title="Apagar rascunho">' + IC_LIXO + '</button>'
      + '</div>'
  }
  return h
}

// O CADEADO NO ROTULO significa "isto veio da busca do CEP". Igual a dash: o campo fica travado
// enquanto o CEP for o mesmo, e solta sozinho quando ele muda - assim ninguem corrige a rua na mao
// e ve a correcao sumir na proxima tecla do CEP.
const IC_AVISO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 8.5v4M12 16.5h.01"/><circle cx="12" cy="12" r="9"/></svg>'
const IC_CADEADO = '<svg class="cad" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'

function campoPed(k) {
  const c = CAMPOS_PED[k]
  if (!c) return ''
  const bruto = String(ped[k] == null ? '' : ped[k])
  // ERRO DE FORMATO, nao so campo vazio: CPF que nao fecha os dois digitos e telefone sem o 9
  // pintam o campo na hora, em vez de so na recusa do Aceitar.
  let erro = pedErros.length && c.req && !bruto.trim()
  if (!erro && bruto.trim()) {
    if (k === 'cpf' && dig(bruto).length === 11 && !cpfValido(bruto)) erro = true
    if (k === 'wa' && dig(bruto).length >= 11 && !telValido(bruto)) erro = true
    if (k === 'uf' && bruto.length === 2 && !UFS.includes(bruto.toUpperCase())) erro = true
  }
  if (k === 'cep' && cepRuim) erro = true
  const travado = !!(c.trava && cepTravados[k])
  const v = esc(bruto)
  const dentro = c.area
    ? '<textarea data-k="' + k + '"' + (c.cresce ? ' class="cresce" rows="1"' : '') + ' placeholder="' + esc(c.ph || '') + '" spellcheck="false">' + v + '</textarea>'
    : '<input data-k="' + k + '" value="' + v + '" placeholder="' + esc(c.ph || '') + '"'
      + (c.max ? ' maxlength="' + c.max + '"' : '')
      + (c.num ? ' inputmode="numeric"' : '')
      + (travado ? ' readonly' : '') + ' spellcheck="false" />'
  // O sinal do CEP fica DENTRO do campo, a direita: girando enquanto busca, check quando achou.
  const sinal = k !== 'cep' ? ''
    : cepBuscando ? '<span class="cep-sinal gira">' + IC_GIRA + '</span>'
      : (cepFalhou || cepSemBase) ? '<span class="cep-sinal aviso">' + IC_AVISO + '</span>'
        : (dig(bruto).length === 8 && !cepRuim && Object.keys(cepTravados).length) ? '<span class="cep-sinal ok">' + IC_CHECK + '</span>'
          : ''
  // A DICA DIZ O MOTIVO NA HORA, igual a dash: o campo ja ficava vermelho no 11o digito do CPF e na
  // segunda letra da UF, mas a frase que explica so saia no quadro vermelho depois do Cadastrar.
  // Campo vermelho sem motivo faz o vendedor conferir o numero certo tres vezes.
  const dica = k === 'wa' && telErro(bruto) ? '<span class="dica-campo">' + esc(telErro(bruto)) + '</span>'
    : k === 'cpf' && dig(bruto).length === 11 && !cpfValido(bruto) ? '<span class="dica-campo">CPF inválido, confira os números</span>'
      : k === 'uf' && bruto.trim().length === 2 && !UFS.includes(bruto.trim().toUpperCase()) ? '<span class="dica-campo">UF inválida</span>'
    : k === 'cep' && cepRuim ? '<span class="dica-campo">CEP não encontrado, confira os números · <button class="cep-again" id="pd-cepagain">tentar de novo</button></span>'
      : k === 'cep' && cepFalhou ? '<span class="dica-campo aviso">Não deu pra consultar o CEP agora. Digite o endereço na mão ou <button class="cep-again" id="pd-cepagain">tentar de novo</button></span>'
        : k === 'cep' && cepSemBase ? '<span class="dica-campo aviso">As bases não têm o endereço deste CEP. Digite rua, bairro e cidade na mão.</span>'
        // ACHOU MAS NAO TROUXE A RUA: e o CEP geral da cidade, e a dash diz isso em ambar
        // (novo-pedido.jsx:616-618). Aqui o CEP ganhava visto verde com a rua em branco, e o
        // vendedor concluia que o app quebrou em vez de digitar a rua, que e o que falta.
        : k === 'cep' && !cepRuim && !cepFalhou && Object.keys(cepTravados).length && !cepTravados.end
          ? '<span class="dica-campo aviso">CEP geral da cidade, complete a rua'
            + (cepTravados.bairro ? '' : ' e o bairro') + '</span>'
          : ''
  return '<div class="' + (erro ? 'erro' : '') + (sinal ? ' com-sinal' : '') + '">'
    + '<label>' + esc(c.r) + (travado ? IC_CADEADO : '') + '</label>'
    + dentro + sinal + dica + '</div>'
}

// ── VENDA FUTURA, so no pagamento na entrega (igual a dash) ─────────────────────────────────
// O cliente combina de pagar num dia la na frente. A data vira o `agend` do pedido, que e o que a
// cobranca usa pra saber quando voltar - sem ela, o pedido entra na fila de hoje.
function blocoVendaFutura() {
  if (pedTipo !== 'entrega') return ''
  let h = '<div class="vf' + (vendaFutura ? ' on' : '') + '">'
    + '<button class="vf-topo" id="pd-vf">'
    + '<span class="cxk' + (vendaFutura ? ' on' : '') + '">' + (vendaFutura ? IC_CHECK : '') + '</span>'
    + svg('<path d="M8 2v4M16 2v4M3 10h18"/><rect x="3" y="4" width="18" height="18" rx="2"/>')
    + '<span>Venda Futura</span></button>'
  if (vendaFutura) {
    h += '<label class="vf-lbl">Data prevista do pagamento (máx 20 dias)</label>'
      + '<button class="vf-data' + (pedErros.length && !dataFutura ? ' erro' : '') + '" id="pd-cal">'
      + svg('<path d="M8 2v4M16 2v4M3 10h18"/><rect x="3" y="4" width="18" height="18" rx="2"/>')
      + '<span>' + (dataFutura ? esc(dataFutura.split('-').reverse().join('/')) : 'Escolher data') + '</span></button>'
    if (calAberto) h += calendario()
  }
  return h + '</div>'
}

// CALENDARIO PROPRIO, pelo mesmo motivo do seletor de tratamento: o <input type=date> do Windows
// abre um calendario desenhado pelo SISTEMA, branco, que ignora o tema da pagina - num painel
// escuro vira uma mancha. A janela util e de hoje ate 20 dias, que e a regra da dash.
const DIAS_SEM = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const iso = (d) => d.getFullYear() + '-' + dd2(d.getMonth() + 1) + '-' + dd2(d.getDate())
function calendario() {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const limite = new Date(hoje); limite.setDate(limite.getDate() + 20)
  const ref = calMes ? new Date(Number(calMes.slice(0, 4)), Number(calMes.slice(5, 7)) - 1, 1) : new Date(hoje.getFullYear(), hoje.getMonth(), 1)
  const primeiro = new Date(ref.getFullYear(), ref.getMonth(), 1)
  const ultimo = new Date(ref.getFullYear(), ref.getMonth() + 1, 0)
  const podeVoltar = ref > new Date(hoje.getFullYear(), hoje.getMonth(), 1)
  const podeIr = new Date(ref.getFullYear(), ref.getMonth() + 1, 1) <= limite
  let h = '<div class="cal">'
    + '<div class="cal-topo">'
    + '<button class="cal-nav" id="cal-ant"' + (podeVoltar ? '' : ' disabled') + '>' + svg('<path d="m15 18-6-6 6-6"/>') + '</button>'
    + '<span>' + MESES[ref.getMonth()] + ' ' + ref.getFullYear() + '</span>'
    + '<button class="cal-nav" id="cal-prox"' + (podeIr ? '' : ' disabled') + '>' + svg('<path d="m9 18 6-6-6-6"/>') + '</button>'
    + '</div><div class="cal-grade">'
  for (const d of DIAS_SEM) h += '<span class="cal-ds">' + d + '</span>'
  for (let i = 0; i < primeiro.getDay(); i++) h += '<span></span>'
  for (let dia = 1; dia <= ultimo.getDate(); dia++) {
    const d = new Date(ref.getFullYear(), ref.getMonth(), dia)
    const k = iso(d)
    const fora = d < hoje || d > limite
    h += '<button class="cal-dia' + (k === dataFutura ? ' on' : '') + '" data-dia="' + k + '"' + (fora ? ' disabled' : '') + '>' + dia + '</button>'
  }
  return h + '</div></div>'
}

// ── O PRAZO E O JEITO DE MANDAR ─────────────────────────────────────────────────────────────
// A escolha MUDA O PRAZO que o vendedor promete ao cliente na hora, por isso ela mora colada na
// previsao e nao escondida num seletor. `transp` vazio = transportadora, que e o padrao da casa.
function blocoPrazo() {
  const ce = semTransportadoraCE(ped.uf)
  const efetivo = transpEfetivo()
  const p = previsaoEntrega(ped.uf, ped.cep, efetivo)
  if (!p) return ''
  let h = '<div class="prazo"><div class="prazo-l">'
    + svg('<path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.3a4 4 0 0 0-1.2-2.8L19 9h-5v8h2"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>')
    + '<span>Chega em <b>' + p.dias + (p.dias === 1 ? ' dia útil' : ' dias úteis') + '</b></span></div>'
    + '<div class="prazo-s">até ' + esc(p.ate) + ', se postar hoje · estimativa pra ' + esc(p.uf) + '</div>'
    + '<div class="prazo-ops">'
  for (const t of TRANSPORTES) {
    const on = efetivo === t.id
    const travado = ce && t.id === 'five'
    h += '<button class="prazo-op' + (on ? ' on' : '') + (travado ? ' travado' : '') + '" data-transp="' + t.id + '"'
      + (travado ? ' disabled' : '')
      + ' title="' + esc(travado ? 'Ceará: a transportadora não atende o estado' : t.desc) + '">' + esc(t.nome) + '</button>'
  }
  h += '</div>'
  if (ce) h += '<div class="prazo-ce">No Ceará a transportadora não atende: vai pelos Correios, no endereço ou retirada na agência.</div>'
  return h + '</div>'
}

// SO TRATAMENTO CADASTRADO, sem digitar livre, e o total e leitura. O vendedor nao escolhe preco.
// REDESENHAR A CADA TECLA SERIA PERDER O CURSOR. So redesenha quando o que apareceria MUDA: o
// campo acabou de ficar valido ou invalido, ou a UF completou e o prazo pode aparecer.
function desenhaSePreciso(k, v) {
  if (k === 'uf') { if (String(v).length === 2 || String(v).length === 0) desenha(); return }
  const d = dig(v)
  if (k === 'cpf' && (d.length === 11 || d.length === 10)) desenha()
  if (k === 'wa' && (d.length === 11 || d.length === 10)) desenha()
}

function mesVizinho(passo) {
  const hoje = new Date()
  const base = calMes ? new Date(Number(calMes.slice(0, 4)), Number(calMes.slice(5, 7)) - 1, 1) : new Date(hoje.getFullYear(), hoje.getMonth(), 1)
  base.setMonth(base.getMonth() + passo)
  return base.getFullYear() + '-' + dd2(base.getMonth() + 1)
}

// MEXEU NO CEP: solta as travas e apaga o que a busca anterior tinha preenchido. Sem isso o
// endereco do CEP velho fica na tela embaixo do CEP novo e o pacote sai pro lugar errado.
//
// E TECLA QUE NAO MUDA O CEP NAO REFAZ NADA: com os 8 digitos ja preenchidos, qualquer tecla a mais
// passa pela mascara sem mudar o valor, e sem esta guarda o endereco era limpo e preenchido de novo
// a cada tecla, piscando na cara de quem esta digitando.
let cepUltimo = ''
function mudouCep(valor) {
  const n = dig(valor)
  if (n === cepUltimo) return
  cepUltimo = n
  cepEmVoo = ''
  const tinhaErro = cepRuim || cepFalhou || cepSemBase
  const tinhaTrava = Object.keys(cepTravados).length > 0
  cepRuim = false
  cepFalhou = false
  cepSemBase = false
  for (const k of Object.keys(cepTravados)) if (cepTravados[k]) ped[k] = ''
  cepTravados = {}
  if (n.length === 8) { buscaCepNoApp(n); return }
  // SO REDESENHA QUANDO ALGO NA TELA MUDA: o endereco travado que precisa sumir, ou o vermelho do
  // CEP errado que precisa sair. Digitar o segundo digito de um CEP nao muda nada visivel, e
  // redesenhar a toa era o que tirava o cursor do campo a cada tecla.
  if (tinhaTrava || tinhaErro) desenha()
}

async function buscaCepNoApp(n) {
  cepEmVoo = n
  cepBuscando = true
  desenha()
  let r = null
  try { r = await window.swp.cep(n) } catch (_) { r = null }
  // RESPOSTA ATRASADA NAO MANDA: o vendedor ja pode ter digitado outro CEP. Mas a RODINHA para de
  // girar: se ninguem mais esta buscando, o campo nao pode ficar carregando pra sempre - era o que
  // acontecia quando ele digitava os 8, via que errou e apagava antes de a resposta chegar.
  if (cepEmVoo !== n) {
    if (!cepEmVoo && cepBuscando) { cepBuscando = false; desenha() }
    return
  }
  cepBuscando = false
  cepRuim = !!(r && r.invalido)
  // NEM ACHOU NEM DISSE QUE NAO EXISTE = a consulta falhou (sem internet, bases fora, tempo
  // esgotado). Nao travar nada e avisar e o certo: o vendedor digita o endereco na mao e segue.
  const respondeu = !!(r && r.ok !== false && (r.respondeu || r.achou || r.invalido))
  cepFalhou = !cepRuim && !respondeu
  cepSemBase = !cepRuim && respondeu && !(r && r.achou)
  if (r && r.achou && r.dados) {
    const d = r.dados
    for (const [k, v] of [['end', d.end], ['bairro', d.bairro], ['cidade', d.cidade], ['uf', d.uf]]) {
      if (v) { ped[k] = v; cepTravados[k] = true }
    }
  }
  desenha()
  // O PROXIMO CAMPO E O NUMERO: o cursor vai pra la sozinho, como na Five e na dash. Sem isso o
  // vendedor cacava o campo com o mouse em todo pedido.
  if (r && r.achou) {
    setTimeout(() => {
      // SEM `select()`: a dash so foca (novo-pedido.jsx:341). Selecionar o conteudo fazia a tecla
      // seguinte APAGAR o numero que o vendedor tinha adiantado antes da busca responder.
      try { const el = document.querySelector('[data-k=num]'); if (el) el.focus() }
      catch (_) { /* sem foco, tudo bem */ }
    }, 40)
  }
}

// Zera a busca de CEP junto com o formulario: trava velha num endereco novo e o jeito de mandar o
// pacote pro lugar errado.
function zeraCep() { cepEmVoo = ''; cepUltimo = ''; cepBuscando = false; cepRuim = false; cepFalhou = false; cepSemBase = false; cepTravados = {} }

function campoTratamento() {
  const erro = pedErros.length && !ofertaDe(ped.tratKey) ? ' erro' : ''
  const of = ofertaDe(ped.tratKey)
  let dentro
  if (ofertasEstado === 'ok') {
    dentro = listaPropria('trat', of ? of.label : '', 'Selecione',
      ofertasEmOrdem().map((o) => ({ v: o.key, r: o.label, p: 'R$ ' + emDinheiro(o.price), on: String(ped.tratKey || '') === String(o.key) })))
  } else if (ofertasEstado === 'erro') {
    dentro = listaPropria('trat', '', 'não deu pra buscar', [], true)
      + '<button class="bt sec" id="pd-retrat" style="height:28px;margin-top:6px;font-size:11px;width:100%">Tentar de novo</button>'
  } else {
    dentro = listaPropria('trat', '', 'carregando tratamentos...', [], true)
  }
  return '<div class="' + (erro ? 'erro' : '') + '"><label>Tratamento *</label>' + dentro + '</div>'
    + '<div class="total' + (of ? '' : ' vazio') + '"><span class="r">Total</span>'
    + '<span class="v">' + (of ? 'R$ ' + emDinheiro(of.price) : 'escolha o tratamento') + '</span></div>'
}

// LISTA PROPRIA NO LUGAR DO <select> (16/10: "os select ficam BRANCOS e so dao pra ler passando o
// mouse"). O <option> nativo no Windows e desenhado pelo SISTEMA e ignora o tema da pagina: o fundo
// sai branco por mais CSS que se escreva, e num painel escuro vira uma mancha ilegivel. A unica
// saida e nao usar select.
function listaPropria(id, valor, vazio, ops, travada = false) {
  let h = '<div class="sel" data-sel="' + id + '">'
    + '<button type="button" class="lista-bt" data-abrelista="' + id + '"' + (travada ? ' disabled' : '') + '>'
    + '<span class="v' + (valor ? '' : ' vazio') + '">' + esc(valor || vazio) + '</span>'
    + svg('<path d="m6 9 6 6 6-6"/>') + '</button>'
  if (!travada) {
    h += '<div class="lista-op">'
      + ops.map((o) => '<button type="button" class="' + (o.on ? 'on' : '') + '" data-op="' + id + '" data-v="' + esc(o.v) + '">'
        + esc(o.r) + (o.p ? '<span class="p">' + esc(o.p) + '</span>' : '') + '</button>').join('')
      + '</div>'
  }
  return h + '</div>'
}

function campoAnexo() {
  const obrig = pedTipo === 'entrega'
  const falta = pedErros.length && obrig && !anexos.length
  let h = '<div class="cx" style="margin-top:8px"><label' + (falta ? ' style="color:#ffb3bf"' : '') + '>'
    + 'Comprovante (imagem, vídeo ou áudio)' + (obrig ? ' *' : '') + '</label>'
  for (const a of anexos) {
    h += '<div class="anexo tem" style="margin-bottom:6px">' + IC_CHECK
      + '<span class="nm">' + esc(a.nome) + '</span>'
      + '<button class="x" data-tiraanexo="' + esc(a.url) + '" title="Tirar">' + IC_X + '</button></div>'
  }
  if (subindo) {
    h += '<div class="anexo subindo" style="margin-bottom:6px">' + IC_GIRA
      + '<span class="nm">' + esc(subindo) + '</span>'
      + '<span class="st">enviando</span></div>'
  }
  h += '<button class="anexo' + (falta ? '' : '') + '" id="pd-anexar"' + (pedSalvando ? ' disabled' : '') + '>'
    + (pedSalvando === 'anexo' ? IC_GIRA : IC_CLIPE)
    + '<span class="nm">' + (pedSalvando === 'anexo' ? 'enviando...' : (anexos.length ? 'Adicionar outro' : 'Clique para adicionar')) + '</span></button>'
    + '<input type="file" id="pd-arquivo" accept="image/*,video/*,audio/*" multiple hidden />'
  return h + '</div>'
}

// CTRL+V EM QUALQUER LUGAR, igual a dash (novo-pedido.jsx:305-317, que registra no DOCUMENTO).
//
// REGISTRADO UMA VEZ, FORA DO ligaPedidos: aquele roda a cada `desenha()`, e o ouvinte morava no
// #corpo - que perde o foco em todo clique de botao, e cujo innerHTML e trocado inteiro a cada
// redesenho. Resultado: o Ctrl+V so colava se o cursor estivesse dentro de um campo de texto.
//
// A GUARDA E O ESTADO, nao o elemento: so cola quando a aba de pedidos esta aberta com um pedido em
// edicao. Fora disso, Ctrl+V volta a ser Ctrl+V.
document.addEventListener('paste', (e) => {
  if (aba !== 'pedidos' || !pedTipo) return
  try {
    const itens = [...((e.clipboardData && e.clipboardData.items) || [])]
    const imgs = itens.filter((x) => x && x.kind === 'file' && /^image\//.test(x.type || ''))
      .map((x) => x.getAsFile()).filter(Boolean)
    if (!imgs.length) return                // texto colado segue normal
    e.preventDefault()
    // DIZ O QUE ENTROU, nao o que foi tentado: a mensagem saia sempre, inclusive quando o arquivo
    // era descartado por ter outra subida em andamento ou quando o upload falhava.
    subirAnexos(imgs, true).then((n) => {
      if (!n) return                        // o erro aparece no aviso vermelho, com o motivo
      rodape(n > 1 ? n + ' imagens coladas' : 'print colado no comprovante')
    })
  } catch (_) { /* colagem estranha: deixa o padrao */ }
})

function ligaPedidos(corpo) {
  for (const b of corpo.querySelectorAll('[data-tipo]')) {
    b.onclick = () => {
      pedTipo = b.dataset.tipo
      pedLead = { chatId: estadoWa.chatId || '', phone: estadoWa.phone || '', nome: '' }
      pedErros = []; pedFeito = ''
      preenchePed()
      guardaNascimento()
      if (!ofertas.length) pegaOfertas()
      desenha()
    }
  }
  for (const el of corpo.querySelectorAll('[data-k]')) {
    el.oninput = () => {
      const k = el.dataset.k
      const c = CAMPOS_PED[k] || {}
      // A MASCARA ENTRA A CADA TECLA e o cursor fica onde estava (ver `comMascara`). Antes ela so
      // entrava com o campo completo, porque empurrava o cursor pro fim.
      let v = c.m ? comMascara(el, c.m) : el.value
      if (k === 'uf') { v = v.toUpperCase(); el.value = v }
      const antes = ped[k]
      ped[k] = v
      rascunhoDepois()
      if (k === 'cep') { mudouCep(v); return }
      // UF na mao tambem mexe no prazo, e o telefone e o CPF pintam o campo enquanto digita.
      if (k === 'uf' || k === 'wa' || k === 'cpf') { if (String(antes || '') !== v) desenhaSePreciso(k, v) }
      if (c.cresce) ajustaAltura(el)
      if (k === 'tratKey') desenha()      // o Total acompanha
    }
    if (el.tagName === 'SELECT') el.onchange = el.oninput
    // ENTER NO COMPLEMENTO NAO QUEBRA LINHA. Ele e caixa de texto so pra CRESCER; quebra de linha
    // no meio de um endereco vira etiqueta torta na transportadora e some do texto de envio.
    if (el.dataset.k === 'comp') {
      el.onkeydown = (ev) => { if (ev.key === 'Enter') ev.preventDefault() }
    }
    // SAIU DO CAMPO DO WHATSAPP: completa o 9 que falta. Nao da pra fazer isso a cada tecla - 10
    // digitos e um estado NORMAL de quem esta digitando um numero de 11, e um 9 entrando no meio
    // empurraria o que ele acabou de digitar.
    if (el.dataset.k === 'wa') {
      el.onblur = () => {
        const antes = String(ped.wa || '')
        const depois = com9(antes)
        if (depois === antes) return
        ped.wa = depois
        el.value = depois
        rodape('completei o 9 que faltava no celular')
        desenha()
      }
    }
  }
  // A caixa que cresce nasce do tamanho do que ja tem dentro: o `desenha()` troca o innerHTML e
  // sem isto o complemento de tres linhas voltava espremido em uma, com o resto escondido.
  ajustaTodasAlturas(corpo)

  // OS CLIQUES DOS BLOCOS NOVOS.
  for (const b of corpo.querySelectorAll('[data-transp]')) {
    b.onclick = () => { if (b.disabled) return; ped.transp = b.dataset.transp; rascunhoDepois(); desenha() }
  }
  const vf = corpo.querySelector('#pd-vf')
  if (vf) vf.onclick = () => { vendaFutura = !vendaFutura; if (!vendaFutura) { dataFutura = ''; calAberto = false }; desenha() }
  const cal = corpo.querySelector('#pd-cal')
  if (cal) cal.onclick = () => { calAberto = !calAberto; desenha() }
  const calA = corpo.querySelector('#cal-ant')
  if (calA) calA.onclick = () => { calMes = mesVizinho(-1); desenha() }
  const calP = corpo.querySelector('#cal-prox')
  if (calP) calP.onclick = () => { calMes = mesVizinho(1); desenha() }
  for (const d of corpo.querySelectorAll('[data-dia]')) {
    d.onclick = () => { dataFutura = d.dataset.dia; calAberto = false; desenha() }
  }
  for (const b of corpo.querySelectorAll('[data-abre]')) {
    b.onclick = () => {
      const r = rascunhos.find((x) => String(x.id) === String(b.dataset.abre))
      if (!r) return
      ped = { ...(r.dados || {}) }
      // O ID DO PEDIDO VOLTA COM O RASCUNHO, em vez de nascer de novo. Era `pedIdFixo = 0` aqui, e
      // isso transformava toda reabertura numa tentativa NOVA pro servidor: a segunda tentativa do
      // MESMO pedido criava o segundo card. Zerar so no cadastro que deu certo (ou na troca de
      // cliente, que ai e outro pedido mesmo) e o que a dash faz.
      pedIdFixo = Number(ped.__pedId) || 0
      // O QUE O RASCUNHO GUARDOU VOLTA JUNTO: sem isto, reabrir um rascunho de venda futura perdia
      // a data e o pedido entrava na fila de hoje.
      zeraCep()
      // E AS TRAVAS DO CEP VOLTAM COM CADEADO, como na dash (que nao mexe no `doCep` ao reabrir).
      // O `cepUltimo` volta junto pra uma tecla a mais no campo do CEP nao refazer a busca inteira.
      cepTravados = (ped.__cepTrava && typeof ped.__cepTrava === 'object') ? { ...ped.__cepTrava } : {}
      cepUltimo = dig(ped.cep)
      vendaFutura = !!ped.__vf
      dataFutura = String(ped.__vfData || '')
      delete ped.__vf; delete ped.__vfData; delete ped.__pedId; delete ped.__cepTrava
      pedTipo = String(ped.__tipo || 'entrega')
      anexos = Array.isArray(ped.__anexos) ? ped.__anexos : []
      // O DONO VOLTA COM ELE. Rascunho reaberto numa conversa diferente continua sendo do cliente
      // de origem - senao o congelamento valeria so ate a primeira interrupcao.
      // Aqui o nome vem do que o VENDEDOR digitou no rascunho, nao do titulo da conversa: esse e
      // o unico nome em que da pra confiar, e e o que o pedido vai levar.
      pedLead = ped.__lead || { chatId: '', phone: r.phone || '', nome: String(ped.nome || '') }
      delete ped.__tipo; delete ped.__anexos; delete ped.__lead
      guardaNascimento()
      rascId = String(r.id || '')
      pedErros = []; pedFeito = ''
      if (!ofertas.length) pegaOfertas()
      desenha()
    }
  }
  for (const b of corpo.querySelectorAll('[data-apaga]')) {
    b.onclick = async () => {
      const id = b.dataset.apaga
      // SOME DA TELA NA HORA. O cartao e so a leitura de uma lista que o servidor guarda: tirar
      // daqui e mandar apagar depois da o mesmo resultado e devolve o clique na hora.
      const antes = rascunhos
      rascunhos = rascunhos.filter((x) => String(x.id) !== String(id))
      if (String(rascId) === String(id)) rascId = ''
      desenha()
      let ok = false
      try { const r = await window.swp.rascunhoApagar(id); ok = !!(r && r.ok !== false) } catch (_) { ok = false }
      if (!ok) {
        // SE O SERVIDOR RECUSOU, O CARTAO VOLTA. Sumir da tela e continuar no servidor seria o
        // vendedor achar que apagou e o rascunho reaparecer no proximo pulso, sem explicacao.
        rascunhos = antes
        pedErros = ['Não deu pra apagar o rascunho agora. Ele continua aí.']
        desenha()
        return
      }
      pegaRascunhos().then(() => { if (aba === 'pedidos') desenha() })
    }
  }
  for (const b of corpo.querySelectorAll('[data-tiraanexo]')) {
    b.onclick = () => { anexos = anexos.filter((a) => a.url !== b.dataset.tiraanexo); desenha() }
  }
  for (const b of corpo.querySelectorAll('[data-tirafila]')) {
    b.onclick = () => {
      const id = Number(b.dataset.tirafila)
      const j = fila.find((x) => x.id === id)
      if (!j) return
      if (j.rodando) {
        // SO ESTE. Era uma bandeirinha global: com dois funis em paralelo, clicar no X de um
        // pararia os dois, e o segundo morreria sem ninguem ter pedido.
        j.parar = true
        try { window.swp.parar(j.nk, true) } catch (_) { /* o laco para do mesmo jeito */ }
      } else {
        fila = fila.filter((x) => x.id !== id)
        desenha()
      }
    }
  }
  for (const b of corpo.querySelectorAll('[data-abrelista]')) {
    b.onclick = (ev) => {
      ev.stopPropagation()
      const cx = b.closest('.sel')
      const abrindo = !cx.classList.contains('aberta')
      for (const o of corpo.querySelectorAll('.sel')) o.classList.remove('aberta')
      if (abrindo) cx.classList.add('aberta')
    }
  }
  for (const b of corpo.querySelectorAll('[data-op]')) {
    b.onclick = (ev) => {
      ev.stopPropagation()
      if (b.dataset.op === 'trat') { ped.tratKey = b.dataset.v; rascunhoDepois() }
      desenha()
    }
  }
  // Clicar FORA fecha. Sem isto a lista fica aberta por cima dos campos de baixo e o vendedor tem
  // que clicar no proprio botao de novo pra enxergar o que esta embaixo.
  corpo.onclick = () => { for (const o of corpo.querySelectorAll('.sel.aberta')) o.classList.remove('aberta') }

  const liga = (id, fn) => { const e = $(id); if (e) e.onclick = fn }
  // VOLTAR guarda o que estava pela metade antes de sair. E o caminho que ele descreveu pra
  // comecar um pedido novo: "clico em Voltar (...) aquele vai ficar salvo como rascunho".
  liga('pd-voltar', async () => {
    await rascunhoSozinho()
    pedTipo = ''; pedLead = null; ped = {}; anexos = []; rascId = ''; pedErros = []; pedIdFixo = 0; zeraCep(); vendaFutura = false; dataFutura = ''; calAberto = false
    preenchePed()
    guardaNascimento()
    desenha()
  })
  liga('pd-troca', trocaDeLead)
  liga('pd-rasc', salvaRascunho)
  liga('pd-ok', cadastraPedido)
  liga('pd-retrat', () => { ofertasEstado = ''; pegaOfertas(); desenha() })
  // TENTAR DE NOVO A BUSCA DE CEP. Botao que so existe quando a consulta falhou: internet que caiu
  // por dois segundos nao pode obrigar o vendedor a reapagar e redigitar os oito digitos.
  liga('pd-cepagain', () => {
    const n = dig(ped.cep)
    if (n.length !== 8) return
    cepFalhou = false
    cepSemBase = false
    cepRuim = false
    buscaCepNoApp(n)
  })
  // UM CLIQUE COLA O PRINT; sem print na area de transferencia, abre a pasta. DOIS CLIQUES abrem a
  // pasta sempre - e a saida pra quem quer escolher o arquivo mesmo tendo print copiado.
  const btAnexo = $('pd-anexar')
  if (btAnexo) {
    let tempo = null
    btAnexo.onclick = () => {
      if (tempo) return                       // o segundo clique do duplo nao faz nada sozinho
      tempo = setTimeout(() => { tempo = null; colarPrint(true) }, 230)
    }
    btAnexo.ondblclick = () => {
      if (tempo) { clearTimeout(tempo); tempo = null }
      const i = $('pd-arquivo'); if (i) i.click()
    }
  }
  liga('pd-copia-dados', () => copia(textoPedido(montaPedido(ped)), 'Dados de envio copiados'))
  liga('pd-copia-termo', () => copia(textoTermo(montaPedido(ped)), 'Termo copiado'))
  const inp = $('pd-arquivo')
  if (inp) inp.onchange = () => subirAnexos([...(inp.files || [])])
}

function copia(txt, aviso) {
  try { navigator.clipboard.writeText(txt); rodape(aviso) }
  catch (_) { rodape('não deu pra copiar') }
}

// O ARQUIVO SOBE NA HORA DE ANEXAR, não no clique de cadastrar. É a mesma escolha da dash, e o
// motivo está na memória: vídeo de 3 a 9 MB em 60% dos pedidos, e subir só no fim deixa o vendedor
// olhando "Salvando..." parado achando que travou.
// SOBE BYTES CRUS. O print da area de transferencia nao e um File - ele vem do processo principal
// como bytes -, entao o caminho do upload precisa aceitar os dois.
// A FILA DOS ANEXOS. Quem chega no meio de outra subida ESPERA a vez, em vez de voltar calado.
//
// O BUG QUE ISTO CONSERTA: as duas funcoes de subir comecavam com `if (pedSalvando) return`, e o
// caso real e comum - o vendedor anexa o video do comprovante e, enquanto ele sobe, da Ctrl+V pra
// colar o print do termo. O print era DESCARTADO em silencio e o rodape dizia "print colado no
// comprovante", porque a mensagem saia do `.then` sem olhar o resultado. Ele nao tinha como saber:
// a conferencia passa, porque ja existe um anexo. O pedido ia sem o print.
// O NOME DO PRINT, gemeo do nomeDePrint do copiar.js da dash. O Chrome chama TODO print colado de
// "image.png", e o caminho do clique mandava "print.png" fixo: dois prints no mesmo pedido ficavam
// com o mesmo nome e nao dava pra separar o do termo do da confirmacao no modal do CRM.
function nomeDePrint(mime) {
  const ext = String(mime || 'image/png').split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg')
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return 'print-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate())
    + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.' + ext
}

let filaAnexo = Promise.resolve()
function naFila(fn) {
  const minha = filaAnexo.then(fn, fn)
  filaAnexo = minha.then(() => {}, () => {})
  return minha
}

// SOBE BYTES CRUS. O print da area de transferencia nao e um File - ele vem do processo principal
// como bytes -, entao o caminho do upload precisa aceitar os dois.
function subirBytes(nome, mime, bytes) {
  return naFila(async () => {
    if (pedSalvando && pedSalvando !== 'anexo') return false
    subindo = nome
    pedSalvando = 'anexo'; desenha()
    let bom = false
    try {
      const r = await window.swp.comprovante(nome, mime, bytes, '')
      if (r && r.ok && r.url) { anexos.push({ nome, url: r.url, mime: r.mime || mime }); bom = true }
      else pedErros = [humano((r && r.erro) || 'não deu pra subir o anexo')]
    } catch (e) { pedErros = [humano((e && e.message) || 'não deu pra subir o anexo')] }
    subindo = ''
    pedSalvando = ''; desenha()
    return bom
  })
}

// COLAR O PRINT (17/10/2026, pedido do Bruno): "toda vez que a pessoa da um clique, ele ja cola o
// print que estava na area de transferencia; caso clique duas vezes, abre a pastinha".
//
// Depois que o cliente aceita o termo o vendedor da um print, e ele fica na area de transferencia.
// Anexar sem salvar arquivo no PC e o caminho mais curto. Na dash isso e o Ctrl+V, que tambem
// funciona aqui - os dois caminhos existem porque sao duas maos diferentes fazendo a mesma coisa.
//
// CLIQUE SEM PRINT ABRE A PASTA, em vez de nao fazer nada: botao que as vezes nao responde e pior
// que botao que faz sempre a mesma coisa.
async function colarPrint(semPrintAbrePasta) {
  let r = null
  try { r = await window.swp.colaPrint() } catch (_) { r = null }
  if (r && r.ok && r.bytes) {
    const ok = await subirBytes(nomeDePrint(r.mime || 'image/png'), r.mime || 'image/png', r.bytes)
    rodape(ok ? 'print colado no comprovante' : 'não deu pra colar o print')
    return true
  }
  if (semPrintAbrePasta) { const i = $('pd-arquivo'); if (i) i.click() }
  return false
}

// `renomeia` = o arquivo veio de um Ctrl+V e precisa de nome com data e hora (ver nomeDePrint).
function subirAnexos(arquivos, renomeia) {
  if (!arquivos.length) return Promise.resolve(0)
  return naFila(async () => {
    if (pedSalvando && pedSalvando !== 'anexo') return 0
    let entraram = 0
    pedSalvando = 'anexo'; desenha()
    for (const f of arquivos) {
      const nome = renomeia ? nomeDePrint(f.type) : (f.name || 'comprovante')
      subindo = nome; desenha()
      try {
        const bytes = new Uint8Array(await f.arrayBuffer())
        const r = await window.swp.comprovante(nome, f.type || '', bytes, '')
        if (r && r.ok && r.url) { anexos.push({ nome, url: r.url, mime: r.mime || f.type || '' }); entraram += 1 }
        else pedErros = [humano((r && r.erro) || 'não deu pra subir o anexo')]
      } catch (e) { pedErros = [humano((e && e.message) || 'não deu pra subir o anexo')] }
    }
    subindo = ''
    pedSalvando = ''; desenha()
    return entraram
  })
}

// GRAVA SOZINHO AO SAIR (16/10, pedido dele: "rascunho gravado sozinho ao trocar de aba ou de
// conversa"). Nao avisa nada na tela: aviso a cada troca de conversa seria pior que o problema.
// So grava se houver algo ALEM do que entrou sozinho - nome e telefone vem preenchidos da conversa,
// entao rascunho com so os dois e um rascunho vazio, e encheria a lista de lixo.
// COMO ELE NASCEU, pra saber se o vendedor mexeu em alguma coisa.
//
// A primeira versao disto era uma LISTA DE EXCECAO ("ignore nome e wa porque entram sozinhos da
// conversa"). Lista de excecao envelhece: no dia em que o preenchimento automatico crescer - cidade
// pelo DDD, por exemplo - alguem esquece de somar o campo novo e volta a gravar rascunho vazio, e
// o defeito aparece semanas depois como lixo na lista do vendedor.
//
// Guardando a FOTO do formulario no instante em que ele nasceu, o criterio deixa de ser "quais
// campos nao contam" e passa a ser a pergunta que de fato interessa: mudou alguma coisa? O
// preenchimento automatico pode crescer a vontade, porque o que ele escrever entra na foto junto.
//
// A foto e tirada DEPOIS do preenchimento automatico, e compara o valor ja aparado: mascara de CPF
// e de CEP so rodam quando a pessoa digita, mas comparar texto cru deixaria uma diferenca de espaco
// virar "mexeu".
let trocandoLead = false
let nasceuAssim = ''
const fotoDoForm = () => JSON.stringify(Object.keys(ped).sort().map((k) => k + '=' + String(ped[k] == null ? '' : ped[k]).trim()))
// O nascimento tambem zera a confirmacao da troca: formulario novo, medo novo.
const guardaNascimento = () => { nasceuAssim = fotoDoForm(); confirmouOutro = false }
function temConteudo() { return fotoDoForm() !== nasceuAssim || anexos.length > 0 }
// DEVOLVE A GRAVACAO EM VOO EM VEZ DE DESISTIR (16/10/2026). Antes, `gravandoSozinho` fazia a
// funcao VOLTAR NA HORA sem gravar nada se ja houvesse uma salvando. Pro pulso tanto faz, mas o
// botao de trocar de cliente faz `await rascunhoSozinho()` e limpa a tela logo depois: cair nesse
// desistir silencioso jogaria fora o que o vendedor digitou. Agora quem chega no meio ESPERA.
// GRAVA SOZINHO 1,5s DEPOIS DA ULTIMA TECLA. Antes so gravava nas SAIDAS (trocar de aba, de
// conversa, de cliente ou de tipo) e no botao Rascunho, e isso deixava de fora justamente o caso em
// que o rascunho serve pra algo: o app fechar, o Windows reiniciar ou a tela recarregar no meio do
// cadastro. O que ele digitou nos ultimos minutos simplesmente nao existia.
//
// 1,5s e nao a cada tecla: o `rascunhoSozinho` fala com o servidor, e ele digita rapido. A trava de
// concorrencia e o critario de conteudo ja estao lá dentro, entao isto nao cria rascunho vazio nem
// duas gravacoes empilhadas.
let marcaRasc = null
function rascunhoDepois() {
  if (marcaRasc) clearTimeout(marcaRasc)
  marcaRasc = setTimeout(() => { marcaRasc = null; rascunhoSozinho() }, 1500)
}

let gravandoAgora = null
function rascunhoSozinho() {
  if (gravandoAgora) return gravandoAgora
  if (pedSalvando || !pedTipo || !temConteudo()) return Promise.resolve(false)
  gravandoAgora = (async () => {
    try {
      const dados = { ...ped, __tipo: pedTipo, __anexos: anexos, __lead: pedLead, __vf: vendaFutura, __vfData: dataFutura, __pedId: pedIdFixo, __cepTrava: cepTravados }
      // O id vai como esta: vazio significa "ainda nao existe", e quem cunha e o servidor.
      const r = await window.swp.rascunhoSalvar(rascId || '', (pedLead && pedLead.phone) || '', dados)
      if (r && r.ok && r.id) rascId = String(r.id)
      pegaRascunhos().then(() => { if (aba === 'pedidos') desenha() })
      return !!(r && r.ok)
    } catch (_) { return false }   // fica na tela do mesmo jeito; a proxima saida tenta de novo
    finally { gravandoAgora = null }
  })()
  return gravandoAgora
}

async function salvaRascunho() {
  if (pedSalvando) return
  pedSalvando = 'rascunho'; pedFeito = ''; desenha()
  try {
    // O tipo e os anexos viajam DENTRO do rascunho: sem eles, reabrir cairia no passo do tipo com os
    // campos preenchidos e o comprovante perdido.
    const dados = { ...ped, __tipo: pedTipo, __anexos: anexos, __lead: pedLead, __vf: vendaFutura, __vfData: dataFutura, __pedId: pedIdFixo, __cepTrava: cepTravados }
    const r = await window.swp.rascunhoSalvar(rascId || '', (pedLead && pedLead.phone) || estadoWa.phone || '', dados)
    // RECUSA DO SERVIDOR TAMBEM E ERRO. O `catch` so pega exceção; um `ok:false` passava calado e o
    // vendedor clicava em Rascunho sem ver confirmação NEM erro. Foi assim que o rascunho ficou
    // quebrado sem ninguém perceber.
    if (r && r.ok) { rascId = String(r.id || rascId); pedFeito = 'Rascunho guardado.' }
    else pedErros = [humano((r && r.erro) || 'não deu pra guardar o rascunho')]
    // A LISTA SE REFAZ POR TRAS. Esperar a listagem aqui era uma segunda ida ao servidor com a tela
    // parada, e o que ele sentiu foi justamente isso: "na hora de criar um rascunho ele e um
    // pouquinho lento". O aviso verde ja sai no `finally`.
    pegaRascunhos().then(() => { if (aba === 'pedidos') desenha() })
  } catch (_) {
    pedErros = ['Não deu pra guardar o rascunho agora. O que você digitou continua na tela.']
  } finally { pedSalvando = ''; desenha() }
}

// CADASTRAR COM A CONVERSA TROCADA PEDE CONFIRMACAO (16/10/2026). O que ele pediu foi destaque
// "pra que o meu vendedor nao confunda e acabe subindo um pedido pra um cliente que ja saiu". A
// faixa ambar e o botao de trocar avisam; esta trava e a ultima, e ela custa um clique so no caso
// em que o pedido REALMENTE e do cliente de antes (que e legitimo e acontece o tempo todo).
let confirmouOutro = false
async function cadastraPedido() {
  if (pedSalvando) return
  // O 9 ENTRA ANTES DA CONFERENCIA, nunca depois. Recusar o cadastro com "faltam 1 numero" quando da
  // pra consertar sozinho e mandar o vendedor digitar o que a gente ja sabe: celular brasileiro tem
  // o 9 depois do DDD. Este e o ponto que GARANTE a correcao - o `onblur` do campo e so o atalho pra
  // ele ver na hora, e a tela nem sempre perde o foco antes do clique em Cadastrar.
  //
  // FIXO NAO E MEXIDO (ver `com9`) e continua recusado, que e o certo: telefone de casa nao recebe
  // WhatsApp, e inventar um 9 ali criaria um numero que nao existe.
  const wa9 = com9(ped.wa)
  if (wa9 !== String(ped.wa || '')) { ped.wa = wa9; rodape('completei o 9 que faltava no celular') }
  const faltam = confere(ped)
  if (faltam.length) { pedErros = faltam; pedFeito = ''; desenha(); return }
  const outro = pedLead && estadoWa.phone && estadoWa.phone !== pedLead.phone
  if (outro && !confirmouOutro) {
    confirmouOutro = true
    pedErros = ['Este pedido é de ' + (pedLead.nome || formata(pedLead.phone) || 'outro cliente')
      + ', não de quem está na tela. Clique em Cadastrar de novo para confirmar, ou use o botão de trocar.']
    pedFeito = ''
    desenha()
    return
  }
  // O id so nasce AQUI, no primeiro clique: assim ele nao fica preso a um formulario que o
  // vendedor ainda esta montando, e a segunda tentativa reusa o mesmo.
  if (!pedIdFixo) pedIdFixo = Date.now()
  pedSalvando = 'cadastro'; pedErros = []; pedFeito = ''; desenha()
  try {
    const r = await window.swp.pedidoNovo(montaPedido(ped))
    if (r && r.ok) {
      // `ja` = o servidor reconheceu que este pedido já tinha entrado. Dizer "cadastrado" de novo
      // faria o vendedor achar que criou dois.
      pedFeito = r.ja ? 'Esse pedido já estava cadastrado.' : 'Pedido cadastrado. Está em Aceitações.'
      if (rascId) { try { await window.swp.rascunhoApagar(rascId) } catch (_) { /* some sozinho depois */ } }
      // O DONO TAMBEM ZERA (16/10/2026, achado numa revisao adversarial). Sem `pedLead = null`, ele
      // continuava apontando pro cliente que ACABOU de ser cadastrado, e o `preenchePed()` logo
      // abaixo reenchia `wa` e `nome` com os dados DELE. O vendedor ia pro cliente seguinte,
      // escolhia o tipo de pagamento (o que troca o pedLead pro novo) e o formulario seguia com o
      // TELEFONE E O NOME DO ANTERIOR - sem aviso nenhum, porque o "a conversa mudou" compara com o
      // pedLead, que ja era o novo. Era exatamente o que ele descreveu temer: "subir um pedido pra
      // um cliente que ja saiu". `preenchePed` so escreve em campo vazio, entao o `ped = {}` sozinho
      // nao resolvia: o dono tinha que cair junto.
      ped = {}; rascId = ''; anexos = []; pedTipo = ''; pedLead = null; pedIdFixo = 0; zeraCep(); vendaFutura = false; dataFutura = ''; calAberto = false
      preenchePed()
      guardaNascimento()
      await pegaRascunhos()
    } else {
      pedErros = [humano((r && r.erro) || 'não deu pra cadastrar')]
    }
  } catch (e) {
    pedErros = [humano((e && e.message) || 'não deu pra falar com a dash')]
  } finally { pedSalvando = ''; desenha() }
}

// O TITULO DA CONVERSA NAO E NOME DE CLIENTE, e por isso ele nao preenche mais nada (16/10/2026).
//
// Aqui morava o `nomeDeVerdade`, que tentava separar nome de lixo. A historia de um dia:
//   1. o campo NOME vinha com o TELEFONE, porque pra quem nao esta na agenda o titulo da conversa
//      E o telefone. Filtrei o que parecia telefone.
//   2. veio "clique para mostrar os dados do contato", que e a propria interface do WhatsApp. Tem
//      letra, e portugues legitimo, e passou pelos dois filtros.
// O agente tem um bloqueio parecido do lado dele (NAO_E_NOME, PRESENCA) e tambem nao pegou essa.
//
// E uma lista de bloqueio correndo atras do texto de uma interface que muda quando quiserem. A
// decisao do Bruno fecha isso pela raiz: o campo nasce VAZIO e o vendedor digita. Campo vazio custa
// uma digitacao; campo com lixo custa o nome errado na etiqueta, na cobranca e na nota - e so
// aparece quando o produto ja saiu.
// O que já se sabe do cliente entra sozinho: o número vem da conversa aberta e o nome vem do que o
// WhatsApp mostra. É a prévia dos dados do cliente que o Bruno pediu.
let fonePreenchido = ''
// TROCAR O PEDIDO PRO CLIENTE DA CONVERSA DE AGORA (16/10/2026, pedido do Bruno).
//
// O congelamento do dono continua valendo e e ele que protege o pedido; o que faltava era a SAIDA
// pra quando a troca foi de proposito. Palavras dele: "eu gostaria que tivesse um botaozinho ali,
// tipo Trocar para novo cliente, pra atualizar, e isso ficasse um pouco mais destacado, pra que o
// meu vendedor nao confunda e acabe subindo um pedido pra um cliente que ja saiu".
//
// TRES CUIDADOS, nesta ordem:
// 1. O que ja foi digitado pro cliente ANTIGO vira rascunho DELE antes de qualquer coisa. O botao
//    nao pode ser um jeito de perder dez minutos de digitacao por um clique.
// 2. O alvo e lido NA HORA (window.swp.estado()), nao do ultimo pulso de 1,5s - a mesma correcao
//    que a fila de disparos levou hoje, e pela mesma razao: ele clica no lead e age em seguida.
// 3. O formulario nasce LIMPO pro novo cliente, guardando so o tipo de pagamento. CPF, endereco,
//    tratamento e valor sao daquela pessoa; levar junto seria trocar um pedido errado por outro.
async function trocaDeLead() {
  if (pedSalvando || trocandoLead) return
  trocandoLead = true
  try {
    const tinha = temConteudo()
    // Grava com o pedLead ANTIGO ainda de pe: e o dono certo do que esta na tela agora.
    if (tinha) await rascunhoSozinho()
    let e = null
    try { e = await window.swp.estado() } catch (_) { /* vale o ultimo pulso */ }
    const at = (e && e.chatId) ? e : estadoWa
    if (e) estadoWa = e
    if (!at.phone) { rodape('abra a conversa do cliente primeiro'); return }
    pedLead = { chatId: at.chatId || '', phone: at.phone || '', nome: '' }
    ped = {}; anexos = []; rascId = ''; pedErros = []; pedIdFixo = 0; zeraCep(); vendaFutura = false; dataFutura = ''; calAberto = false
    preenchePed()
    guardaNascimento()
    pedFeito = tinha ? 'O pedido anterior ficou guardado em rascunho.' : ''
    await pegaRascunhos()
    desenha()
  } finally { trocandoLead = false }
}

// O TELEFONE QUE O APP PREENCHEU SOZINHO (ver dentro do preenchePed). Guardado pra dar pra saber
// se o que esta no campo foi escolha do vendedor ou so o automatico de um cliente que ja saiu.
let pedWaAuto = ''
function preenchePed() {
  const de = pedLead || estadoWa
  const fone = de.phone || ''
  if (!fone) return
  // O 9 ENTRA AQUI, na origem: o numero vem do WhatsApp, que e justamente onde ele chega faltando.
  const auto = com9(formata(fone))
  // E O NUMERO SEGUE O DONO. Antes era `if (!ped.wa)`, ou seja so escrevia em campo vazio: trocando
  // de conversa com o formulario fechado e abrindo o pedido do cliente NOVO, o campo vinha com o
  // telefone do cliente ANTERIOR, com o nome certo na linha de cima. O pedido entrava em Aceitacoes
  // com o contato de outra pessoa: cobranca ligando pro cliente errado, casamento venda x lead no
  // lead errado, etiqueta com telefone de terceiro. E o vendedor confiava, porque foi o app que
  // preencheu.
  //
  // SO SOBRESCREVE O QUE ELE MESMO ESCREVEU: se o vendedor digitou o numero na mao (porque o cliente
  // pediu pra mandar pra outro telefone, que acontece), aquilo fica.
  if (!ped.wa || ped.wa === pedWaAuto) { ped.wa = auto; pedWaAuto = auto }
  // O CAMPO NOME NASCE VAZIO, SEMPRE (16/10/2026, decisao do Bruno: "deixa o nome em branco, deixa
  // apenas o numero ali aparecendo").
  //
  // O que a gente tinha pra preencher era o TITULO DA CONVERSA do WhatsApp, e ele nao e o nome do
  // cliente: pra quem nao esta na agenda ele e o telefone, e quando a tela esta num estado
  // intermediario ele e a propria interface ("clique para mostrar os dados do contato"). Eu tentei
  // filtrar - primeiro o que parecia telefone, depois o que nao tinha letra - e o segundo caso
  // passou pelos dois, porque e uma frase legitima em portugues.
  //
  // Nenhum filtro resolve isso, porque a fonte nao sabe responder a pergunta: o titulo da conversa
  // NAO E um campo de nome. Campo vazio custa o vendedor digitar o nome; campo com lixo custa o
  // pedido sair com o nome errado na etiqueta, na cobranca e na nota - e so aparece la na frente.
}

function humano(txt) {
  const t = String(txt || '')
  if (/ERR_PROXY|ERR_TUNNEL|NO_SUPPORTED_PROXIES/i.test(t)) return 'o proxy deste número não respondeu'
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|fetch failed|Failed to fetch/i.test(t)) return 'sem internet'
  if (/demorou demais/i.test(t)) return t
  if (/não baixei a mídia|midia/i.test(t)) return 'não consegui baixar o arquivo'
  if (/motor/i.test(t)) return 'o WhatsApp ainda não está pronto'
  return t
}

function rodape(txt, pct, segura) {
  if (!segura && Date.now() < avisoAte) return
  if (segura) avisoAte = Date.now() + 10000
  $('rod').textContent = txt
  const barra = $('barra')
  barra.style.display = pct == null ? 'none' : 'block'
  if (pct != null) barra.firstChild.style.width = Math.round(pct * 100) + '%'
}

// ───────────────────────────────────────────────────────────── disparo

const achaMsg = (id) => (roteiro.messages || []).find((m) => m.id === id)
const achaMidia = (id) => (roteiro.media || []).find((m) => m.id === id)

// `pausa` e em SEGUNDOS e ja vem resolvida (uma so). Clique avulso nao tem passo, entao usa um
// valor curto de cortesia: 2 s digitando no texto, 3 s gravando no audio.
function itemParaEnvio(id, pausa) {
  const m = achaMsg(id)
  if (m) return { tipo: 'texto', texto: m.text || '', pausa: pausa == null ? 2 : pausa }
  const md = achaMidia(id)
  if (md) return { tipo: 'midia', kind: md.kind, url: roteiro.mediaBase + md.key, caption: md.caption || '', label: md.label || '', pausa: pausa == null ? (md.kind === 'audio' ? 3 : 0) : pausa }
  return null
}

function disparaItem(id) {
  const it = itemParaEnvio(id)
  if (!it) { rodape('não achei esse item no roteiro'); return }
  enfileira([it], id, it.label || 'item avulso')
}

function disparaFunil(id) {
  const s = (roteiro.sequences || []).find((x) => x.id === id)
  if (!s) return
  const lista = []
  for (const p of (s.items || [])) {
    const it = itemParaEnvio(p.id || p, pausaDoPasso(p))
    // O TEMPO QUE O VENDEDOR ESCOLHEU no funil dele (05/11/2026). So vai quando foi escolhido: sem
    // ele o agente segue a regra de sempre, que e o que os funis oficiais usam.
    if (it && p && typeof p === 'object' && p.espera != null && p.espera !== '') it.espera = Math.max(0, Math.min(120, Number(p.espera) || 0))
    if (it) lista.push(it)
  }
  if (!lista.length) { rodape('funil sem passos'); return }
  enfileira(lista, id, s.label || s.nome || 'funil')
}

// A FILA DE DISPAROS (16/10/2026, pedido do Bruno). Antes, disparar um funil TRAVAVA o painel: o
// `ocupado` recusava qualquer outro clique ate o primeiro acabar. Palavras dele: "vamos supor que
// eu dispare o funil da etapa 1 para tres leads diferentes, quero que seja mandado em formato de
// pilha, para cada um daqueles clientes, UM DE CADA VEZ, respeitando o tempo de cada um dos
// disparos. E o que esta funcionando hoje dentro do inbox, e e exatamente o que eu quero aqui".
//
// E ELE FOI EXPLICITO que um por vez e o certo, nao uma limitacao a remover: "nao atrapalha, e
// inclusive o certo". Entao NAO e pra rodar funis em paralelo - e pra ENFILEIRAR. Isso simplifica
// tudo: nada de `roda` reentrante, nada de trava por numero. Uma fila, um consumidor.
//
// Cada job carrega o alvo CONGELADO do clique. Trocar de conversa pra disparar o proximo nao mexe
// no que ja esta na fila: quem entrou pro Fulano continua indo pro Fulano.
let jobSeq = 0
// O RESPIRO ENTRE UM FUNIL E O PROXIMO, no mesmo numero. Eram 10 s (26/10); viraram 15 s em
// 27/10, numero dele: "uns 15 segundos entre funis".
// ELE PRECISA SER MAIOR QUE A JANELA_FUNIL do agente (8 s), que e como o agente sabe que um item e
// comeco de funil e por isso sai na hora. Encurtar isto pra menos de 8 s faria o primeiro item do
// funil seguinte voltar a esperar.
const ENTRE_FUNIS_MS = 15000

// O BOTAO DO CATALOGO NAO MOSTRA MAIS RODINHA (16/10/2026, segunda rodada da fila). Ele mostrava
// enquanto aquele funil estivesse na fila, e o Bruno leu isso como proibicao: "voce bloqueou os
// funis pra mim disparar pra outro, entao eu nao consegui disparar pra outros leads e deixar na
// fila do empilhamento". O botao NUNCA esteve desabilitado - medido, o clique enfileirava -, mas
// trocar o play por uma rodinha tira justamente o sinal de "da pra clicar", e ninguem clica num
// botao que parece ocupado.
//
// E E ASSIM NO INBOX, que e o padrao que ele mandou seguir: no chat.jsx o item do menu de funil
// nunca desabilita nem gira; quem mostra o que esta saindo e a PilhaEnvios, e o aviso do clique vai
// pro toast. Rodinha e informacao de PILHA, nao de botao.

// O ALVO E LIDO NA HORA DO CLIQUE, NAO DO ULTIMO PULSO. Isto e correcao de bug de verdade, nao
// enfeite: o painel so relia a conversa aberta a cada 1,5s, e o Bruno trabalha clicando no lead e
// disparando em seguida. MEDIDO no teste do painel: clicando 120ms depois de trocar de conversa, os
// tres disparos saiam congelados no lead ANTERIOR - o funil inteiro ia pra quem nao pediu, com o
// nome certo na pilha mentindo que era o novo. Uma ida ao processo principal custa milissegundos.
//
// No inbox isso nao existe porque o alvo vem da LINHA clicada (`c.phone` no dispararFunil), nunca
// de um "lead ativo" guardado. Aqui a conversa e a que esta na tela, entao o jeito de ter a mesma
// garantia e perguntar na hora.
async function enfileira(lista, marca, rotulo) {
  // A SENHA DA FILA E TIRADA AGORA, antes de qualquer espera. Ele foi claro sobre a ordem: "se eu
  // disparar pro lead 1, pro lead 2, pro lead 3, a sequencia vai ser lead 1, lead 2, lead 3". Como
  // a leitura do alvo abaixo e assincrona, dois cliques rapidos poderiam voltar trocados e a fila
  // sairia na ordem das RESPOSTAS, nao na dos cliques. O numero resolve isso: quem clicou primeiro
  // entra primeiro, independente de quem responder antes.
  const id = ++jobSeq
  let e = null
  try { e = await window.swp.estado() } catch (_) { /* cai no cache abaixo */ }
  // Sem resposta, vale o ultimo pulso: melhor enfileirar com o que se sabe do que recusar o clique.
  const at = (e && e.chatId) ? e : estadoWa
  if (e) estadoWa = e
  if (!at.chatId) { rodape('abra uma conversa primeiro'); return }
  if (!at.envia) { rodape('o motor do WhatsApp não está pronto'); return }
  // NUMERO CONECTADO HA POUCO SO RECEBE (20/11/2026, pedido do Bruno: 10 min depois de ler o QR, ver
  // livrePareado no main.js). Recusa aqui pra o funil nem entrar na fila.
  if (Number(at.esperaPareado) > 0) {
    rodape('número conectado há pouco: funil e envios do painel liberam em ' + Math.max(1, Math.ceil(Number(at.esperaPareado) / 60)) + ' min', null, true)
    return
  }
  const job = {
    id,
    marca,
    rotulo: rotulo || 'funil',
    lista,
    alvo: at.chatId,
    nk: at.nk || '',
    nome: at.nome || '',
    fone: at.phone || '',
    passo: 0,
    rodando: false,
  }
  // Entra na posicao da senha. Nunca na frente de quem ja esta saindo: `fila[0]` rodando e o que a
  // pilha mostra como "enviando agora" e o que o consumidor esta esperando terminar.
  const i = fila.findIndex((j) => !j.rodando && j.id > id)
  if (i < 0) fila.push(job)
  else fila.splice(i, 0, job)
  // O AVISO E O DO INBOX, palavra por palavra do avisoDisparo do chat.jsx. O comentario de la diz
  // por que ele existe: "o vendedor precisa saber que a mensagem NAO saiu ainda, senao ele clica de
  // novo achando que falhou". Aqui ele vale dobrado, porque foi exatamente o que aconteceu.
  //
  // `avisoAte` zerado de proposito: um erro de 10s de outro lead nao pode engolir a confirmacao de
  // um clique que o vendedor acabou de dar.
  avisoAte = 0
  const pos = fila.findIndex((j) => j.id === id) + 1
  if (pos > 1) rodape('Na fila · ' + (pos > 2 ? pos + 'º da pilha' : 'sai quando o atual terminar'))
  desenha()
  consome()
}

const consumindoNk = new Set()

function consome() {
  // UM CONSUMIDOR POR NUMERO. Acorda um pra cada numero que tem trabalho e ainda nao tem quem
  // consuma. Dois numeros disparam ao mesmo tempo; dois disparos do MESMO numero nunca, senao as
  // mensagens de dois funis se intercalam na mesma conversa.
  for (const job of fila) {
    const nk = String(job.nk || '')
    if (consumindoNk.has(nk)) continue
    consumindoNk.add(nk)
    consomeNk(nk)
  }
}

async function consomeNk(nk) {
  try {
    for (;;) {
      // SEMPRE O PRIMEIRO DAQUELE NUMERO: a fila esta ordenada por senha, entao isto preserva a
      // ordem dos cliques dentro do numero, que e a regra dele.
      const job = fila.find((j) => String(j.nk || '') === nk && !j.rodando)
      if (!job) break
      job.rodando = true
      job.parar = false
      desenha()
      // JOB QUE ESTOURA NAO PODE FICAR NA FILA. Sem este try, um erro inesperado dentro do rodaJob
      // deixaria o job marcado como `rodando` pra sempre: linha presa na pilha com a rodinha
      // girando, e o numero travado porque o consumidor morreu antes de tirar ele dali.
      try { await rodaJob(job) }
      catch (e) { rodape('o funil parou: ' + humano((e && e.message) || e), null, true) }
      // SAI DA FILA DEPOIS DE RODAR, nunca antes: enquanto ele esta `rodando`, a pilha mostra ele
      // como o que esta saindo agora. Tirar antes faria sumir da tela no meio do envio.
      fila = fila.filter((j) => j.id !== job.id)
      desenha()
      // RESPIRO ENTRE FUNIS (26/10/2026, regra do Bruno: "sempre que eu terminar de mandar um funil
      // completo para um lead e for enviar outro, ou tiver outro funil na fila, eu quero que espere
      // ali pelo menos 10 segundos"). Isto nunca existiu, nem aqui nem no inbox: os dois emendavam
      // um job no outro, e enfileirar 5-6 leads virava um fluxo continuo de mensagens no mesmo chip.
      // SO ENTRE JOBS DO MESMO NUMERO, que e onde a fila existe. Numeros diferentes continuam
      // saindo ao mesmo tempo, um consumidor por numero (a regra de 17/10, que nao muda).
      if (fila.some((j) => String(j.nk || '') === nk && !j.rodando)) {
        rodape('respiro de ' + Math.round(ENTRE_FUNIS_MS / 1000) + 's antes do próximo funil')
        await new Promise((r) => setTimeout(r, ENTRE_FUNIS_MS))
      }
    }
  } finally {
    // SOLTA O NUMERO MESMO SE O JOB ESTOUROU. Sem o finally, um erro inesperado deixaria o numero
    // marcado como ocupado pra sempre e nenhum funil dele sairia mais, sem erro na tela.
    consumindoNk.delete(nk)
    if (!fila.length) {
      setTimeout(() => { if (!fila.length) rodape(estadoWa.autenticado ? 'pronto' : 'leia o QR no celular') }, 2500)
    }
  }
}

async function rodaJob(job) {
  const lista = job.lista
  // A hibernacao por memoria nao pode fechar quem esta disparando no meio do funil. O mesmo aviso
  // carimba o que esta saindo, pra quem olhar o processo principal ver nome e passo e nao o padrao.
  const avisa = (passo) => {
    try { window.swp.disparo(job.nk, true, { funil: job.rotulo, passo, total: lista.length, alvo: job.fone, inicio: Date.now() }) }
    catch (_) { /* o disparo continua */ }
  }
  avisa(0)
  // Zera a bandeirinha de parar da pagina: um Parar do job anterior cancelaria o primeiro item
  // deste sem ninguem entender por que.
  try { window.swp.parar(job.nk, false) } catch (_) { /* ok */ }
  mostraParar()

  for (let i = 0; i < lista.length; i++) {
    if (job.parar) { dizDoJob(job, 'parado no item ' + (i + 1) + ' de ' + lista.length, null, true); break }
    const it = lista[i]
    const de = lista.length > 1 ? ' ' + (i + 1) + ' de ' + lista.length : ''
    job.passo = i + 1
    avisa(i + 1)
    desenha()
    const pct = lista.length > 1 ? (i + 1) / lista.length : null
    // A PAUSA NAO ACONTECE AQUI. Ela vive DENTRO da pagina, grudada no envio, porque la e uma
    // cadeia so: indicador, espera e envio na mesma promessa, do jeito que o sc-panel faz ha meses.
    // Esperar dos dois lados SOMA - passo de 8s vira 16s -, e essa soma ja voltou tres vezes por
    // caminhos diferentes. Ha um teste cronometrando o primeiro envio por causa disso.
    const pausa = Math.min(120, Math.max(0, Number(it.espera != null ? it.espera : it.pausa) || 0))
    if (pausa > 0) dizDoJob(job, ((it.kind === 'audio') ? 'gravando' : 'digitando') + de + paraQuem(job), pct)
    else dizDoJob(job, (lista.length > 1 ? 'enviando' + de : 'enviando') + paraQuem(job) + (lista.length > 1 ? '' : '...'), pct)
    const r = await window.swp.manda(job.nk, job.alvo, it)
    if (!r || !r.ok) {
      try { window.swp.disparo(job.nk, false) } catch (_) { /* ok */ }
      mostraParar()
      const feitos = i
      // O ERRO FICA NA TELA e a fila SEGUE. Parar a fila inteira porque um lead deu erro faria o
      // vendedor perder os outros disparos que ele ja tinha mandado enfileirar.
      // ERRO APARECE SEMPRE, venha de qual numero vier, com o nome de quem era: funil que morre
      // calado num numero que nao esta na tela e venda perdida sem ninguem saber.
      rodape((lista.length > 1
        ? 'parou no item ' + (i + 1) + ' de ' + lista.length + (feitos ? ', os ' + feitos + ' primeiros já foram' : '')
        : 'não enviou') + (job.nome ? ' para ' + job.nome : '') + ': ' + humano((r && r.erro) || 'sem resposta'), null, true)
      return
    }
    // A MARCA SAI NO PRIMEIRO ITEM QUE REALMENTE FOI, nunca no clique (18/10/2026). Marcar no clique
    // deixaria apagado um funil que morreu no primeiro passo (numero caiu, proxy fora, midia que o
    // R2 nao entregou) sem UMA mensagem ter chegado no lead, e ai o vendedor olharia a lista, leria
    // "ja enviado" e seguiria pro proximo sem ter mandado nada. Com um passo entregue, o lead
    // recebeu de verdade e a etapa andou.
    // `job.fone` e o alvo CONGELADO do clique: trocar de conversa no meio do funil nao marca o
    // lead errado.
    if (i === 0 && job.marca) marcaFunilFeito(job.fone, job.marca)
  }
  try { window.swp.disparo(job.nk, false) } catch (_) { /* ok */ }
  mostraParar()
  if (!job.parar) dizDoJob(job, 'enviado' + (job.nome || job.fone ? ' para ' + (job.nome || formata(job.fone)) : ''))
}

// O LINK "PARAR" E DO NUMERO QUE ESTA NA TELA. Ele era um so pro app inteiro porque so havia um
// disparo por vez; com varios, parar o funil de um numero olhando para outro seria parar o errado.
// Entao ele aparece quando o numero da tela tem funil de mais de um item rodando, e some fora disso.
function mostraParar() {
  const j = rodandoNoNk(estadoWa.nk)
  const el = $('parar')
  if (el) el.style.display = (j && j.lista && j.lista.length > 1) ? 'inline' : 'none'
}

// O PARAR AGORA TEM DOIS LADOS: a bandeirinha que a espera DENTRO da pagina confere a cada 400ms,
// e o laco daqui, que decide se vai pro proximo item. Sem o primeiro, clicar Parar no meio de uma
// pausa de 60s so teria efeito quando ela acabasse.
$('parar').onclick = () => {
  const j = rodandoNoNk(estadoWa.nk)
  if (!j) return
  j.parar = true
  try { window.swp.parar(j.nk || estadoWa.nk || '', true) } catch (_) { /* o laco para do mesmo jeito */ }
}
$('fechar').onclick = () => window.swp.fechar()
$('recarregar').onclick = () => { rodape('recarregando...'); window.swp.recarregar() }
$('esconder').onclick = () => window.swp.esconder()

// ───────────────────────────────────────────────────────────── lead

const formata = (d) => {
  const x = String(d || '').replace(/^55/, '')
  if (x.length === 11) return '(' + x.slice(0, 2) + ') ' + x.slice(2, 7) + '-' + x.slice(7)
  if (x.length === 10) return '(' + x.slice(0, 2) + ') ' + x.slice(2, 6) + '-' + x.slice(6)
  return String(d || '')
}

// O BLOCO DO CLIENTE NÃO TEM BOTÃO DE PEDIDO (16/10/2026). Nasceu com um, e o Bruno mandou tirar
// no mesmo dia: "gostaria que não tivesse esse botãozinho de Pedido, que o pedido só fosse feito na
// hora que clicar na área de Pedidos". Uma porta por função; a aba já é a porta.
const botaoCadastro = () => ''

// Troca pra uma aba de fora dela (o clique no botão do lead). Mexe no mesmo lugar que o clique na
// aba mexeria, pra as duas entradas não divergirem.
function vaiPara(nome) {
  if (aba === 'pedidos' && nome !== 'pedidos') rascunhoSozinho()
  // Trocar de aba fecha o editor e o modo organizar: os dois sao da aba em que nasceram.
  if (nome !== aba) { fechaEditor(); organiza = false; renomeando = null }
  aba = nome
  for (const o of document.querySelectorAll('.aba')) o.classList.toggle('on', o.dataset.aba === nome)
  aberto = ''
  desenha()
  if (nome === 'auto') puxaAuto()
}

async function atualizaLead() {
  const fone = estadoWa.phone
  if (!fone) {
    // GRUPO NAO E "NENHUMA CONVERSA". Com o grupo da equipe aberto, o painel escrevia "Abra uma
    // conversa" com uma conversa na tela e todo botao cinza: a leitura natural e que o painel
    // quebrou, nao que existe uma regra. A regra continua: disparo nao vai pra grupo.
    const chave = estadoWa.semNumero ? 'semnumero' : estadoWa.grupo ? 'grupo' : ''
    if (ultimoFone !== chave) {
      ultimoFone = chave
      $('lead').innerHTML = estadoWa.semNumero
        ? '<div class="nm">Nenhum número aberto</div><div class="ln">escolha um na lista pra atender</div>'
        : estadoWa.grupo
          ? '<div class="nm">Conversa de grupo</div><div class="ln">o painel não dispara em grupo</div>'
          : '<div class="nm">Abra uma conversa</div><div class="ln">o painel segue quem está na tela</div>'
    }
    return
  }
  if (fone === ultimoFone) return
  ultimoFone = fone
  const cabecalho = esc(estadoWa.nome || formata(fone))
  $('lead').innerHTML = '<div class="nm">' + cabecalho + '</div><div class="ln">procurando na dash...</div>' + botaoCadastro()
  ligaBotaoCadastro()
  // LID NAO RESOLVIDO: os digitos nao sao telefone nenhum. Procurar lead com eles sempre devolve
  // vazio, e a tela diria "sem pedido na dash" pra um cliente que pode ter tres pedidos.
  if (estadoWa.lid) {
    $('lead').innerHTML = '<div class="nm">' + cabecalho + '</div>'
      + '<div class="ln">conversa sem número visível, não dá pra procurar o pedido</div>'
    return
  }
  const d = await window.swp.lead(fone)
  if (estadoWa.phone !== fone) return    // trocou de conversa no meio da busca
  // NAO FALEI COM A DASH e diferente de NAO ACHEI. Dizer "sem pedido" quando a dash caiu faz o
  // vendedor atender como lead novo um cliente que tem tres pedidos. E solta o `ultimoFone` pra
  // tentar de novo no proximo pulso, senao a linha mente ate ele trocar de conversa e voltar.
  if (d && d.ok === false) {
    ultimoFone = ''
    $('lead').innerHTML = '<div class="nm">' + cabecalho + '</div><div class="ln">' + esc(formata(fone))
      + ' · ' + esc(humano(d.erro || 'não deu pra falar com a dash')) + '</div>' + botaoCadastro()
    ligaBotaoCadastro()
    return
  }
  if (!d || !d.achou) {
    $('lead').innerHTML = '<div class="nm">' + cabecalho + '</div><div class="ln">' + esc(formata(fone)) + ' · sem pedido na dash</div>' + botaoCadastro()
    ligaBotaoCadastro()
    return
  }
  const linha = [d.produto, d.cidade ? d.cidade + '/' + d.uf : ''].filter(Boolean).join(' · ')
  $('lead').innerHTML = '<div class="nm">' + esc(d.nome || cabecalho) + '</div>'
    + '<div class="ln">' + esc(linha || formata(fone)) + '</div>'
    + (d.etapa ? '<span class="tag">' + esc(d.etapa) + (d.pedidos > 1 ? ' · ' + d.pedidos + ' pedidos' : '') + '</span>' : '')
    + botaoCadastro()
  ligaBotaoCadastro()
}

function ligaBotaoCadastro() { /* o bloco do lead não tem mais botão; ver botaoCadastro */ }

// ───────────────────────────────────────────────────────────── cobranca
//
// A VERSAO DE COBRADOR (31/10/2026). No app do cobrador a aba Pedidos nao cadastra pedido (quem
// cadastra e o vendedor): ela mostra a FICHA DE COBRANCA do cliente da conversa aberta, a mesma do
// quadro (cob-comum.js), com o que ele faz durante a conversa: marcar o retorno, marcar pago com o
// valor, mudar a etapa, anotar o combinado e MANDAR NA CONVERSA o link de pagamento e o rastreio
// (pela mesma fila dos funis: "digitando..." e um envio por vez, como o inbox).
// O roteiro tambem e outro: o servidor manda o de cobranca pro cobrador (/api/swweb/roteiro).
// "Digitando" inclui o calendario aberto, o botao armado e o comentario escrito (fichaOcupada, 05/11/2026).
const digitandoNaFicha = () => {
  if (C && C.fichaOcupada) { const fx = document.querySelector('#corpo .fx'); return !!(fx && C.fichaOcupada(fx)) }
  const a = document.activeElement; return !!(a && a.closest && a.closest('.fx') && a.matches('input, textarea, select'))
}
function aplicaModo(v) {
  cobModo = !!v
  const rot = document.querySelector('.aba[data-aba="pedidos"] .aba-rot')
  if (rot) rot.textContent = cobModo ? 'Cobrança' : 'Pedidos'
  const selo = $('selo-pedidos')
  if (selo && cobModo) selo.hidden = true
  // A ABA AUTOMACOES so existe na versao de cobrador; saindo do modo com ela aberta, volta pros itens.
  mostraAbaAuto()
  const saiuDaAuto = !cobModo && !souDir && aba === 'auto'
  auto.edita = null
  auto.quem = ''              // o "ver como" mudou: a aba volta pro padrao (o cobrador visto, ou a casa)
  cob = { fone: '', carregando: false, pedidos: [], erro: '', sel: 0, prontos: cob.prontos || [], em: 0 }
  // a lista de clientes e de outra pessoa agora (ou de ninguem): rele do zero
  cobGen++
  cobL = { pedidos: [], eu: '', nums: [], sig: '', em: 0, carregando: false, erro: '' }
  cobVer = ''; cobPassa = { id: '', salvando: false, erro: '' }
  // O ROTEIRO E OUTRO (de venda pra cobranca, ou de volta): rele na hora em vez de esperar o vazio.
  roteiro = { messages: [], sequences: [], media: [], mediaBase: '' }
  assinaturaRoteiro = ''        // a lista foi zerada: a proxima leitura TEM que redesenhar
  fechaEditor(); organiza = false
  pegaRoteiro()
  // Entrando no modo, a ficha e o que ele mais usa durante a conversa: abre nela, venha de que aba vier.
  // A DIRECAO QUE ESTAVA NA ABA AUTOMACOES fica nela (entrou ou saiu do "ver como"): so rele de quem e.
  if (souDir && aba === 'auto') { desenha(); puxaAuto() }
  else if (cobModo) vaiPara('pedidos')
  else if (saiuDaAuto) vaiPara('itens')
  else desenha()
}
function mostraAbaAuto() { const a = $('aba-auto'); if (a) a.hidden = !(cobModo || souDir) }
try { if (window.swp.aoMudarModo) window.swp.aoMudarModo((v) => { if (v !== cobModo) aplicaModo(v); else { pegaRoteiro(); cobL.em = 0 } }) } catch (_) { /* painel velho sem o evento: o pulso pega */ }
// `semGuarda` (05/11/2026): a releitura pedida pela PROPRIA ficha depois de gravar redesenha sempre,
// como o quadro faz; so a releitura de fundo (30 s, troca de conversa) respeita o que ele esta fazendo.
async function puxaCob(fone, forca, semGuarda) {
  const f = String(fone || '').replace(/\D/g, '')
  if (!forca) cob = { ...cob, fone: f, pedidos: [], erro: '', sel: 0 }
  cob.carregando = !!f
  cob.em = Date.now()
  if (aba === 'pedidos' && !forca) desenha()
  if (!f) return
  let r = null
  try { r = await window.swp.cobPedido(f) } catch (_) { r = null }
  if (cob.fone !== f) return               // trocou de conversa no meio
  cob.carregando = false
  if (!r || r.ok === false) { if (!forca) cob.erro = humano((r && r.erro) || 'não deu pra falar com a dash') }
  else {
    cob.erro = ''
    cob.pedidos = Array.isArray(r.pedidos) ? r.pedidos : []
    if (Array.isArray(r.prontos)) cob.prontos = r.prontos
    cob.podeProntos = !!r.podeProntos   // o lapis das frases prontas (17/11/2026)
    if (Array.isArray(r.tags)) cob.tags = r.tags
    if (cob.sel >= cob.pedidos.length) cob.sel = 0
  }
  if (aba === 'pedidos' && (semGuarda || !digitandoNaFicha())) desenha()
}
// ───────────────────────────────────────────────────────────── automacoes
//
// A ABA AUTOMACOES DO COBRADOR (11/11/2026). Pedido do Bruno: "uma aba de automacoes dentro do
// SellWave Web (...) eles vao poder ligar e desligar". As mensagens automaticas da cobranca (boas-
// vindas, codigo de rastreio, saiu pra entrega, entregue, retirada, nao pagou...) sao decididas pelo
// servidor e mandadas por este app; aqui o cobrador ve o que cada uma faz, o texto que vai, quantas
// sairam hoje pelos numeros dele, e liga ou desliga AS DELE. O que a direcao desligou na dash aparece
// como "Desligada pela direção" (o interruptor dele continua valendo pra quando ela religar).
const AUTO_EX = { saudacao: 'Bom dia', nome: 'Maria da Silva', primeiro: 'Maria', valor: '497,00', codigo: 'AP123456789BR', link: 'link do rastreio', link_pag: 'link de pagamento', endereco: 'endereço do pedido', quando: 'hoje' }
const autoExemplo = (t) => String(t || '').replace(/\{([a-z_]+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(AUTO_EX, k) ? AUTO_EX[k] : m))
const AUTO_ST = { enviado: ['Enviada', 'ok'], pulado: ['Não precisou', ''], falhou: ['Não saiu', 'ruim'], parcial: ['Saiu em parte', 'ruim'], pego: ['Enviando', ''] }
const autoHora = (s) => {
  if (!s) return ''
  const d = new Date(Number(s) * 1000), p = (n) => String(n).padStart(2, '0')
  const hoje = new Date()
  const mesmoDia = d.getDate() === hoje.getDate() && d.getMonth() === hoje.getMonth() && d.getFullYear() === hoje.getFullYear()
  return (mesmoDia ? '' : p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ') + p(d.getHours()) + ':' + p(d.getMinutes())
}
function recebeAuto(r) {
  auto.tipos = Array.isArray(r.tipos) ? r.tipos : []
  auto.ultimos = Array.isArray(r.ultimos) ? r.ultimos : []
  auto.numeros = Number(r.numeros) || 0
  auto.erro = ''
  // EDITAR O TEXTO (13/11/2026): so com servidor e app que sabem. A direcao no "ver como" chega com
  // `dir` e `de` (o cobrador que ela esta vendo); trocou de pessoa, o texto aberto nao e mais o dela.
  const deAntes = auto.de && auto.de.id
  auto.pode = !!r.edita && !!window.swp.autoTexto
  auto.dir = !!r.dir
  auto.de = (r.de && typeof r.de === 'object') ? { id: String(r.de.id || ''), nome: String(r.de.nome || '') } : null
  auto.varRot = (r.varRot && typeof r.varRot === 'object') ? r.varRot : {}
  auto.casa = !!r.casa
  auto.cobradores = (Array.isArray(r.cobradores) ? r.cobradores : []).filter((c) => c && c.id).map((c) => ({ id: String(c.id), nome: String(c.nome || c.id) }))
  if (auto.edita && (!auto.pode || (auto.de && auto.de.id) !== deAntes || !autoTextoDe(auto.edita.id, auto.edita.campo))) auto.edita = null
}
// ── EDITAR A MENSAGEM (13/11/2026). Pedido do Bruno: "eu quero que tanto eu quanto os meus cobradores
// tenham autonomia para poder editar essas mensagens e arrumar alguma coisazinha ou outra". O cobrador
// salva a versao DELE (so vale no que sai pelos numeros dele); a direcao, vendo a aba de um cobrador,
// escolhe "Salvar pra todos" (o texto da casa) ou so pra ele. Na caixa o texto aparece como e gravado,
// com as palavras entre chaves; os botoes embaixo colocam cada uma no lugar do cursor.
const autoTextoDe = (id, campo) => { const t = auto.tipos.find((x) => x.id === id); return (t && Array.isArray(t.textos) && t.textos.find((y) => y.campo === campo)) || null }
const autoMudou = () => !!(auto.edita && String(auto.edita.valor) !== String(auto.edita.original))
const autoRedesenha = () => { auto.redesenha = true; if (aba === 'auto') desenha(); else auto.redesenha = false }
const autoArea = () => document.querySelector('#corpo [data-area]')
function autoAltura(el) { if (!el) return; el.style.height = 'auto'; el.style.height = (el.scrollHeight + 2) + 'px' }
const autoPreso = () => { rodape('Salve ou cancele a mensagem que você está editando.', null, true) }
function abreAutoTexto(id, campo) {
  if (auto.edita && autoMudou() && !(auto.edita.id === id && auto.edita.campo === campo)) { autoPreso(); return }
  const x = autoTextoDe(id, campo)
  if (!x || !auto.pode) return
  auto.edita = { id, campo, valor: String(x.texto || ''), original: String(x.texto || ''), erro: '', salvando: '' }
  autoRedesenha()
  const area = autoArea()
  if (area) { area.focus({ preventScroll: true }); const n = area.value.length; try { area.setSelectionRange(n, n) } catch (_) { /* sem cursor no fim, fica onde o navegador pos */ } }
}
function fechaAutoTexto() { if (auto.edita && auto.edita.salvando) return; auto.edita = null; autoRedesenha() }
function poeAutoVar(v) {
  const area = autoArea(), e = auto.edita
  if (!area || !e || e.salvando) return
  const a = area.selectionStart == null ? area.value.length : area.selectionStart
  const b = area.selectionEnd == null ? a : area.selectionEnd
  area.focus({ preventScroll: true })
  area.setRangeText('{' + v + '}', a, b, 'end')
  e.valor = area.value
  autoAltura(area)
}
// `modo`: 'um' = a versao da pessoa · 'todos' = o texto da casa (so a direcao) · 'padrao' = apaga a
// versao da pessoa e volta ao da casa.
async function salvaAutoTexto(modo) {
  const e = auto.edita
  if (!e || e.salvando) return
  const area = autoArea()
  if (area) e.valor = area.value
  if (modo !== 'padrao' && !String(e.valor).trim()) { e.erro = 'Escreva a mensagem. Pra ela não sair, desligue a automação.'; autoRedesenha(); return }
  e.salvando = modo
  e.erro = ''
  autoRedesenha()
  let r = null
  try { r = await window.swp.autoTexto(e.campo, String(e.valor), { todos: modo === 'todos', padrao: modo === 'padrao', quem: auto.quem }) } catch (_) { r = null }
  if (auto.edita !== e) return               // saiu do modo cobranca no meio
  e.salvando = ''
  auto.em = Date.now()
  if (r && r.ok) {
    auto.edita = null
    recebeAuto(r)
    rodape(modo === 'padrao' ? 'Voltou ao texto padrão' : modo === 'todos' ? 'Texto salvo pra todos' : 'Texto salvo', null, true)
  } else e.erro = humano((r && (r.erro || r.error)) || 'Não deu pra salvar.')
  autoRedesenha()
}
function desenhaAutoTexto(t, x, n) {
  const e = auto.edita
  const editando = !!(e && e.id === t.id && e.campo === x.campo)
  const quem = (auto.dir && auto.de && auto.de.nome) ? auto.de.nome : ''
  let h = '<div class="au-tx' + (editando ? ' ed' : '') + '"><div class="au-tx-topo">'
    + (n > 1 ? '<span class="au-rot">' + esc(x.rot) + '</span>' : '')
    + (x.proprio ? '<span class="au-meu">' + (quem ? 'Texto de ' + esc(quem) : 'Seu texto') + '</span>' : '')
    // NA CASA o texto e o de todos; quem mudou o dele aparece aqui (e "Salvar pra todos" apaga o dele)
    + (auto.casa && Array.isArray(x.outros) && x.outros.length ? '<span class="au-meu" title="' + esc(x.outros.join(', ')) + '">' + esc(x.outros.join(', ')) + (x.outros.length > 1 ? ' usam' : ' usa') + ' outro texto</span>' : '')
    + (auto.pode && x.campo && !editando ? '<button class="au-ed" data-tipo="' + esc(t.id) + '" data-ed="' + esc(x.campo) + '">' + IC_LAPIS + 'Editar</button>' : '')
    + '</div>'
  if (!editando) return h + '<div class="au-bolha">' + esc(autoExemplo(x.texto)) + '</div></div>'
  const dis = e.salvando ? ' disabled' : ''
  const gira = (m) => (e.salvando === m ? IC_GIRA : '')
  const vars = Array.isArray(x.vars) ? x.vars : []
  h += '<textarea class="au-area" data-area maxlength="2000" aria-label="' + esc(x.rot) + '"' + (e.salvando ? ' readonly' : '') + '>' + esc(e.valor) + '</textarea>'
  if (vars.length) {
    h += '<div class="au-vars"><span class="au-vars-rot">Colocar</span>'
      + vars.map((v) => '<button class="au-var" data-var="' + esc(v) + '" title="{' + esc(v) + '}"' + dis + '>' + esc(auto.varRot[v] || '{' + v + '}') + '</button>').join('') + '</div>'
  }
  if (e.erro) h += '<div class="au-erro">' + esc(e.erro) + '</div>'
  const cancela = '<button class="' + (quem ? 'au-lk' : 'bt sec') + '" data-cancela' + dis + '>Cancelar</button>'
  const volta = x.proprio ? '<button class="au-lk" data-salva="padrao"' + dis + '>' + gira('padrao') + 'Voltar ao padrão</button>' : ''
  if (quem) {
    h += '<div class="au-acoes dois"><button class="bt pri" data-salva="todos"' + dis + '>' + gira('todos') + 'Salvar pra todos</button>'
      + '<button class="bt sec" data-salva="um"' + dis + '>' + gira('um') + 'Só para ' + esc(quem) + '</button></div>'
      + '<div class="au-pe">' + volta + cancela + '</div>'
  } else if (auto.casa) {
    h += '<div class="au-acoes"><button class="bt pri" data-salva="todos"' + dis + '>' + gira('todos') + 'Salvar pra todos</button>' + cancela + '</div>'
  } else {
    h += '<div class="au-acoes"><button class="bt pri" data-salva="um"' + dis + '>' + gira('um') + 'Salvar</button>' + cancela + '</div>'
      + (volta ? '<div class="au-pe">' + volta + '</div>' : '')
  }
  return h + '</div>'
}
async function puxaAuto(calado) {
  if (!window.swp.autoConfig || auto.carregando) return
  auto.carregando = true
  if (!calado && aba === 'auto') desenha()
  let r = null
  const de = auto.quem
  try { r = await window.swp.autoConfig(de) } catch (_) { r = null }
  auto.carregando = false
  // A DIRECAO TROCOU DE PESSOA NO MEIO: esta resposta e de quem ela ja nao esta vendo. Rele.
  if (de !== auto.quem) { puxaAuto(calado); return }
  auto.em = Date.now()
  if (r && r.ok) recebeAuto(r)
  else auto.erro = humano((r && (r.erro || r.error)) || 'não deu pra falar com a dash')
  if (aba === 'auto') desenha()
}
// A DIRECAO ESCOLHE DE QUEM E A ABA (13/11/2026, rodada 2): "Todos" = a operacao inteira, ou um
// cobrador. Era pelo "ver como" dos Ajustes, e o Bruno: "olha que dificuldade".
function escolheAutoQuem(q) {
  if (auto.edita && autoMudou()) { autoPreso(); return }
  if (auto.salvando || (auto.edita && auto.edita.salvando)) return
  auto.quem = String(q || '')
  auto.edita = null
  auto.aberto = ''
  auto.tipos = []; auto.ultimos = []; auto.erro = ''; auto.em = 0     // a lista de antes era de outra pessoa
  autoRedesenha()
  puxaAuto()
}
async function trocaAuto(id) {
  const t = auto.tipos.find((x) => x.id === id)
  if (!t || auto.salvando) return
  const novo = !t.meu
  t.meu = novo               // muda na hora; volta se a dash recusar
  auto.salvando = id
  desenha()
  let r = null
  try { r = await window.swp.autoLiga(id, novo, auto.quem) } catch (_) { r = null }
  auto.salvando = ''
  auto.em = Date.now()
  // SEGURA O RECADO (13/11/2026): o pulso do painel reescreve o rodape a cada 1,5 s, e a recusa da
  // dash sumia antes de dar tempo de ler (o teste pegava isso uma vez em duas).
  if (r && r.ok) { recebeAuto(r); rodape(t.nome + (novo ? ': ligada' : ': desligada') + (auto.casa ? ' pra todos' : ''), null, true) }
  else { t.meu = !novo; rodape(humano((r && (r.erro || r.error)) || 'não deu pra salvar'), null, true) }
  if (aba === 'auto') desenha()
}
function desenhaAuto() {
  const vazio = (x) => '<div class="vazio">' + esc(x) + '</div>'
  if (!window.swp.autoConfig) return vazio('Atualize o app pra ver as automações.')
  // O SELETOR DA DIRECAO (13/11/2026, rodada 2): Todos = a operacao inteira; ou um cobrador. Fica na
  // tela enquanto a lista da pessoa escolhida carrega, pra ela poder trocar de novo.
  const sel = auto.quem || (auto.casa ? 'casa' : (auto.de && auto.de.id) || '')
  const quemBt = (id, nome) => '<button class="au-q' + (sel === id ? ' on' : '') + '" data-quem="' + esc(id) + '" aria-pressed="' + (sel === id ? 'true' : 'false') + '">' + esc(nome) + '</button>'
  const seletor = (auto.dir && auto.cobradores.length) ? '<div class="au-quem">' + quemBt('casa', 'Todos') + auto.cobradores.map((c) => quemBt(c.id, c.nome)).join('') + '</div>' : ''
  if (!auto.tipos.length) return (seletor ? '<div class="au">' + seletor + '</div>' : '') + vazio(auto.carregando || !auto.em ? 'Carregando' : (auto.erro || 'Nenhuma automação por aqui.'))
  let h = '<div class="au">' + seletor
  const nomeDe = (auto.dir && auto.de && auto.de.nome) ? auto.de.nome : ''
  // 12/11/2026: o envio espera o cobrador ficar livre (cobradorOcupado no main). Dito aqui pra ele nao
  // achar que travou quando a mensagem demora a sair no meio do atendimento.
  h += '<div class="au-nota">As mensagens saem quando ' + (auto.dir ? 'o cobrador' : 'você') + ' está livre: fora de ligação e sem responder ninguém há 1 minuto e meio.</div>'
  if (!auto.numeros) {
    h += '<div class="au-aviso">' + (auto.casa ? 'Nenhum cobrador tem número de cobrança. Ponha um no nome dele, na Contingência.'
      : nomeDe ? 'Nenhum número de cobrança no nome de ' + esc(nomeDe) + '.'
        : 'Nenhum número de cobrança no seu nome. As mensagens saem pelo número do cobrador aberto neste computador.') + '</div>'
  }
  for (const t of auto.tipos) {
    const txs = Array.isArray(t.textos) ? t.textos : []
    h += '<div class="au-it' + (t.direcao && t.meu ? '' : ' off') + '">'
      + '<div class="au-topo"><button class="au-sw' + (t.meu ? ' on' : '') + '" role="switch" aria-checked="' + (t.meu ? 'true' : 'false') + '" aria-label="' + esc(t.nome) + '" data-au="' + esc(t.id) + '" title="' + (t.meu ? 'Desligar' : 'Ligar') + '"' + (auto.salvando ? ' disabled' : '') + '></button>'
      + '<span class="au-nome">' + esc(t.nome) + '</span>'
      + (t.hoje ? '<span class="au-hoje">' + Number(t.hoje) + ' hoje</span>' : '') + '</div>'
      + '<div class="au-dica">' + esc(t.dica) + '</div>'
      + (t.direcao ? '' : '<div class="au-dir">Desligada pela direção</div>')
      + (auto.casa && Array.isArray(t.desligou) && t.desligou.length ? '<div class="au-dir">' + esc(t.desligou.join(', ')) + (t.desligou.length > 1 ? ' desligaram' : ' desligou') + ' no app</div>' : '')
      + (txs.length ? '<button class="au-ver' + (auto.aberto === t.id ? ' on' : '') + '" data-ver="' + esc(t.id) + '">Ver mensagem' + IC_SETA + '</button>' : '')
    if (auto.aberto === t.id && txs.length) h += '<div class="au-txt">' + txs.map((x) => desenhaAutoTexto(t, x, txs.length)).join('') + '</div>'
    h += '</div>'
  }
  if (auto.ultimos.length) {
    h += '<div class="au-sec">Últimos envios</div>'
    for (const u of auto.ultimos) {
      const t = auto.tipos.find((x) => x.id === u.id)
      const st = AUTO_ST[u.status] || ['', '']
      // DUAS LINHAS (13/11/2026): numa so, nome de cliente comprido escondia qual mensagem foi e quem mandou
      h += '<div class="au-ult" title="' + esc(u.motivo || '') + '"><span class="q"><b>' + esc(u.nome || 'Cliente') + '</b><i>' + esc(t ? t.nome : 'Mensagem') + (u.quem ? ' · ' + esc(u.quem) : '') + '</i></span>'
        + (st[0] ? '<span class="s ' + st[1] + '">' + st[0] + '</span>' : '') + '<span class="t">' + autoHora(u.ts) + '</span></div>'
    }
  }
  return h + '</div>'
}
function ligaAuto(corpo) {
  for (const b of corpo.querySelectorAll('[data-quem]')) b.onclick = () => { if (b.dataset.quem !== (auto.quem || (auto.casa ? 'casa' : (auto.de && auto.de.id) || ''))) escolheAutoQuem(b.dataset.quem) }
  for (const b of corpo.querySelectorAll('[data-au]')) b.onclick = () => trocaAuto(b.dataset.au)
  for (const b of corpo.querySelectorAll('[data-ver]')) {
    b.onclick = () => {
      // fechar o cartao (ou abrir outro) com um texto mexido e nao salvo perderia o que ele escreveu
      if (auto.edita && autoMudou()) { autoPreso(); return }
      auto.edita = null
      auto.aberto = auto.aberto === b.dataset.ver ? '' : b.dataset.ver
      desenha()
    }
  }
  for (const b of corpo.querySelectorAll('[data-ed]')) b.onclick = () => abreAutoTexto(b.dataset.tipo, b.dataset.ed)
  for (const b of corpo.querySelectorAll('[data-salva]')) b.onclick = () => salvaAutoTexto(b.dataset.salva)
  for (const b of corpo.querySelectorAll('[data-cancela]')) b.onclick = () => fechaAutoTexto()
  for (const b of corpo.querySelectorAll('[data-var]')) {
    b.onmousedown = (ev) => ev.preventDefault()      // o clique nao tira o cursor da caixa
    b.onclick = () => poeAutoVar(b.dataset.var)
  }
  const area = corpo.querySelector('[data-area]')
  if (area) {
    autoAltura(area)
    area.oninput = () => {
      if (auto.edita) {
        auto.edita.valor = area.value
        if (auto.edita.erro) { auto.edita.erro = ''; const e = corpo.querySelector('.au-erro'); if (e) e.remove() }
      }
      autoAltura(area)
    }
    area.onkeydown = (ev) => { if (ev.key === 'Escape' && !autoMudou()) { ev.preventDefault(); fechaAutoTexto() } }
  }
}

function desenhaCob() {
  const vazio = (t) => '<div class="vazio">' + esc(t) + '</div>'
  if (!C) return vazio('Atualize o app pra ver a ficha de cobrança.')
  // TROCOU DE CONVERSA: volta pro automatico (a ficha, se ela tiver pedido) e fecha a pergunta aberta
  const fone = String(estadoWa.phone || '').replace(/\D/g, '')
  if (cobVerFone !== fone) { cobVerFone = fone; cobVer = ''; if (!cobPassa.salvando) cobPassa = { id: '', salvando: false, erro: '' } }
  const comPedido = !!fone && !estadoWa.lid && !estadoWa.grupo
  if (comPedido && cob.carregando && !cob.pedidos.length) { cobListaNaTela = false; return vazio('Procurando o pedido na dash...') }
  const temFicha = comPedido && cob.pedidos.length > 0
  // A LISTA (14/11/2026, ver A LISTA DE CLIENTES DA ABA COBRANCA): sem pedido na conversa aberta (ou sem
  // conversa) ela vem sozinha; com pedido, a ficha vem primeiro e "Todos os clientes" troca.
  const seletor = temFicha && window.swp.cobLista
    ? '<div class="cl-ver"><button data-cobver="ficha" class="' + (cobVer !== 'lista' ? 'on' : '') + '">Este cliente</button>'
      + '<button data-cobver="lista" class="' + (cobVer === 'lista' ? 'on' : '') + '">Todos os clientes</button></div>'
    : ''
  if (!temFicha || cobVer === 'lista') {
    if (!window.swp.cobLista) {
      cobListaNaTela = false
      if (!fone) return vazio(estadoWa.grupo ? 'Conversa de grupo não tem pedido.' : 'Abra a conversa de um cliente pra ver o pedido dele.')
      if (estadoWa.lid) return vazio('Esta conversa não mostra o telefone, então não dá pra achar o pedido.')
      if (cob.erro) return vazio('Não deu pra falar com a dash: ' + cob.erro)
      return vazio('Nenhum pedido desse telefone na dash.')
    }
    let nota = ''
    if (!temFicha) {
      if (estadoWa.grupo) nota = 'Conversa de grupo não tem pedido.'
      else if (estadoWa.lid) nota = 'Esta conversa não mostra o telefone, então não dá pra achar o pedido.'
      else if (fone && cob.erro) nota = 'Não deu pra falar com a dash: ' + cob.erro
      else if (fone) nota = 'Nenhum pedido desse telefone na dash.'
    }
    cobListaNaTela = true
    return seletor + (nota ? '<div class="cl-nota">' + esc(nota) + '</div>' : '') + desenhaListaCob()
  }
  cobListaNaTela = false
  const p = cob.pedidos[cob.sel] || cob.pedidos[0]
  let h = seletor
  // CLIENTE COM MAIS DE UM PEDIDO: escolhe qual (o mais novo vem primeiro).
  if (cob.pedidos.length > 1) {
    h += '<div class="cob-outros">' + cob.pedidos.map((x, i) => '<button data-sel="' + i + '" class="' + (i === cob.sel ? 'on' : '') + '">'
      + esc([x.data, C.brl(x.valor), C.colDef(x.col).lbl].filter(Boolean).join(' · ')) + '</button>').join('') + '</div>'
  }
  h += '<div class="cob-ficha-p">' + C.fichaHtml(p, { enviar: true, prontos: cob.prontos, podeProntos: cob.podeProntos, tags: cob.tags }) + '</div>'
  return h
}
function ligaCob(corpo) {
  for (const b of corpo.querySelectorAll('[data-cobver]')) {
    b.onclick = () => {
      if (b.dataset.cobver === (cobVer === 'lista' ? 'lista' : 'ficha')) return
      cobVer = b.dataset.cobver
      if (cobVer === 'lista') puxaListaCob(false)
      desenha(); corpo.scrollTop = 0
    }
  }
  if (cobListaNaTela) { ligaListaCob(corpo); return }
  for (const b of corpo.querySelectorAll('.cob-outros [data-sel]')) b.onclick = () => { cob.sel = Number(b.dataset.sel) || 0; desenha() }
  const p = cob.pedidos[cob.sel] || cob.pedidos[0]
  if (!p || !C) return
  C.ligaFicha(corpo, p, {
    salva: (id, patch) => window.swp.cobSalva(id, patch),
    copiar: (t) => window.swp.copiar(t),
    abrirLink: (u) => window.swp.abrirLink(u),
    curto: (u, id) => window.swp.cobCurto(u, id),
    // MANDA NA CONVERSA pela fila dos funis: o alvo e congelado no clique, igual a qualquer item.
    enviar: async (texto) => {
      if (!estadoWa.chatId) return { ok: false, erro: 'Abra a conversa do cliente primeiro.' }
      if (!estadoWa.envia) return { ok: false, erro: 'O WhatsApp ainda não está pronto pra mandar.' }
      await enfileira([{ tipo: 'texto', texto: String(texto || ''), pausa: 1 }], 'cob-link', 'link pro cliente')
      return { ok: true }
    },
    // o print do pagamento e do comentario, e as frases prontas (17/11/2026)
    sobe: (id, arq) => window.swp.cobSobe(id, arq),
    colaPrint: () => window.swp.colaPrint(),
    prontos: (lista) => window.swp.cobProntos(lista),
    recarrega: async () => { await puxaCob(cob.fone, true, true) },
  }, { prontos: cob.prontos, podeProntos: cob.podeProntos, cargo: souDir ? 'diretor' : '' })   // quem grava: o pop-up da saida de Pagos diz outra coisa pra direcao (03/12/2026)
}

// ── A LISTA DE CLIENTES DA ABA COBRANCA (14/11/2026) ─────────────────────────────────────────────
// Pedido do Bruno, pelo Bryan (dois numeros): "quando ele troca de numero de cobranca para outro, ele nao
// visualiza nenhuma das cobrancas (...) gostaria que aparecessem ali os leads, mesmo que sejam de outro
// numero, porem com um pouco mais apagado, indicando que aquele lead e de outro numero (...) apenas para a
// gente ter ali uma nocao". E "uma opcao (...) bem discreta para ele trocar o lead de um numero para outro,
// porem com aviso de que o lead ja chamou no outro numero (...) caso o lead nunca tenha chamado, ele so
// troca normalmente".
// E a AGENDA do quadro (C.agenda, a mesma ordem: quem escreveu, atrasados, sem retorno, hoje, chegando,
// proximos), so os dele (o "so os meus" do quadro). O servidor diz de qual numero e cada cliente (`numCli`,
// a mesma regra do link de acompanhar) e em quais ele ja escreveu (`falou`). Com mais de um numero, o
// cliente do OUTRO vem apagado, com o final daquele numero; as setas passam ele pra este. Ja conversou no
// outro: pergunta antes, dizendo o que muda. Clicar no nome abre a conversa dele, no numero dele.
const IC_TROCA = svg('<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>')
const fimNum = (n8) => String(n8 || '').slice(-4)
async function puxaListaCob(forca) {
  if (!window.swp.cobLista || cobL.carregando) return
  if (!forca && cobL.sig && Date.now() - cobL.em < 60000) return
  const gen = cobGen
  cobL.carregando = true
  cobL.em = Date.now()
  let r = null
  try { r = await window.swp.cobLista(cobL.sig) } catch (_) { r = null }
  if (gen !== cobGen) return
  cobL.carregando = false
  if (!r || r.ok === false) cobL.erro = humano((r && r.erro) || 'não deu pra falar com a dash')
  else {
    cobL.erro = ''
    if (!r.igual) {
      cobL.pedidos = Array.isArray(r.pedidos) ? r.pedidos : []
      cobL.eu = String(r.eu || '')
      cobL.nums = (Array.isArray(r.nums) ? r.nums : []).filter((x) => x && x.n8).map((x) => ({ n8: String(x.n8), num: String(x.num || '') }))
      cobL.sig = String(r.sig || '')
    }
  }
  if (aba === 'pedidos' && cobModo && cobListaNaTela) desenha()
}
function desenhaListaCob() {
  const vazio = (t) => '<div class="vazio">' + esc(t) + '</div>'
  cobListaNk = String(estadoWa.nk || '')
  if (!cobL.sig) {
    if (!cobL.carregando && !cobL.erro) setTimeout(() => puxaListaCob(true), 0)
    return vazio(cobL.erro ? 'Não deu pra falar com a dash: ' + cobL.erro : 'Carregando seus clientes...')
  }
  const aqui = cobListaNk.slice(-8)
  const n8s = cobL.nums.map((x) => x.n8)
  // SO COM MAIS DE UM NUMERO E COM UM DELES NA TELA ha o que apagar e o que passar
  const multi = n8s.length > 1 && n8s.includes(aqui)
  const meus = cobL.pedidos.filter((p) => !p.cob || p.cob === cobL.eu || Number(p.contato) > 0)
  const ag = C.agenda(meus)
  const outro = (p) => multi && !!p.numCli && p.numCli !== aqui
  // dentro de cada grupo, os deste numero (e os que ainda nao chamaram) primeiro; a ordem da agenda segue
  const ordena = (l) => l.filter((p) => !outro(p)).concat(l.filter(outro))
  const grupos = [
    ['Entraram em contato', '#24c278', ag.contato, 'contato'], ['Atrasados', '#ef4444', ag.atrasados, ''], ['Sem retorno', '#f59e0b', ag.semRetorno, ''],
    ['Hoje', '#3b82f6', ag.hoje, ''], ['Chegando', '#818cf8', ag.chegando, 'chegando'], ['Próximos', '#0ea5e9', ag.proximos, ''],
  ].filter((g) => g[2].length)
  if (!grupos.length) return vazio('Nenhum cliente na sua fila de cobrança.')
  let h = '<div class="cl">'
  if (multi) {
    const nOutro = grupos.flatMap((g) => g[2]).filter(outro).length
    if (nOutro) h += '<div class="cl-topo">' + nOutro + (nOutro > 1 ? ' clientes são' : ' cliente é') + ' de outro número e aparece' + (nOutro > 1 ? 'm' : '') + ' mais apagado' + (nOutro > 1 ? 's' : '') + '.</div>'
  }
  for (const [rot, cor, lista, tipo] of grupos) {
    h += '<div class="cl-sec" style="--c:' + cor + '"><i></i><b>' + esc(rot) + '</b><span>' + lista.length + '</span></div>'
    for (const p of ordena(lista)) h += linhaCli(p, tipo, multi, aqui, outro(p))
  }
  return h + '</div>'
}
function linhaCli(p, tipo, multi, aqui, deOutro) {
  const ag = C.quandoAgend(p)
  // sem retorno marcado: a etapa (Retirar nos Correios importa) ou, na Cobranca, quando foi entregue
  const etapa = p.col === 'Entregues' && p.entrega && p.entrega.data ? String(p.entrega.label || 'Entregue em') + ' ' + String(p.entrega.data).slice(0, 5) : C.colDef(p.col).lbl
  const quando = tipo === 'contato' ? 'escreveu ' + C.haQuanto(Number(p.contato))
    : tipo === 'chegando' ? C.colDef(p.col).lbl
      : (!isNaN(ag) ? 'retorno ' + C.quandoTxt(ag).toLowerCase() : etapa)
  const valor = !p.pago && Number(p.saldo) > 0 ? Number(p.saldo) : Number(p.valor)
  const nOutro = deOutro ? (cobL.nums.find((x) => x.n8 === p.numCli) || {}).num || p.numCli : ''
  // as setas: cliente do outro numero, ou que ainda nao chamou ninguem (vai sem pergunta)
  const passa = multi && p.numCli !== aqui
  const armado = cobPassa.id === String(p.id)
  let h = '<div class="cl-it' + (deOutro ? ' outro' : '') + (armado ? ' armado' : '') + '">'
    + '<button class="cl-abre" data-cl="' + esc(p.id) + '" title="' + esc(deOutro ? 'Conversa no número ' + nOutro + '. Clique pra abrir.' : 'Abrir a conversa') + '">'
    + '<b>' + esc(p.nome) + '</b><span class="cl-l2">' + esc(C.brl(valor) + ' · ' + quando) + '</span></button>'
    + (deOutro ? '<span class="cl-no" title="' + esc('Este cliente é do número ' + nOutro) + '">' + esc(fimNum(p.numCli)) + '</span>' : '')
    + (passa ? '<button class="cl-passa" data-passa="' + esc(p.id) + '" title="Passar pra este número"' + (cobPassa.salvando ? ' disabled' : '') + '>'
      + (armado && cobPassa.salvando ? IC_GIRA : IC_TROCA) + '</button>' : '')
    + '</div>'
  // A PERGUNTA, so pra quem ja escreveu noutro numero dele
  if (armado && !cobPassa.salvando && (cobPassa.pergunta || cobPassa.erro)) {
    const ondeFalou = (p.falou || []).filter((n8) => n8 !== aqui).map(fimNum)
    h += '<div class="cl-pergunta">'
      + (cobPassa.pergunta ? esc('Ele já conversou no número final ' + ondeFalou.join(' e ') + '. Passando, mande a primeira mensagem por este número: as mensagens automáticas dele só mudam pra cá depois disso.') : '')
      + (cobPassa.erro ? '<div class="cl-erro">' + esc(cobPassa.erro) + '</div>' : '')
      + '<div class="cl-bts"><button class="bt pri" data-passa-sim="' + esc(p.id) + '">Passar</button><button class="bt sec" data-passa-nao="1">Cancelar</button></div></div>'
  }
  return h
}
function ligaListaCob(corpo) {
  for (const b of corpo.querySelectorAll('[data-cl]')) b.onclick = () => abreCli(b.dataset.cl)
  for (const b of corpo.querySelectorAll('[data-passa]')) b.onclick = (ev) => { ev.stopPropagation(); passaCli(b.dataset.passa, false) }
  for (const b of corpo.querySelectorAll('[data-passa-sim]')) b.onclick = () => passaCli(b.dataset.passaSim, true)
  for (const b of corpo.querySelectorAll('[data-passa-nao]')) b.onclick = () => { cobPassa = { id: '', salvando: false, erro: '' }; desenha() }
}
async function abreCli(id) {
  const p = cobL.pedidos.find((x) => String(x.id) === String(id))
  if (!p || !window.swp.cobAbre) return
  const n = p.numCli ? (cobL.nums.find((x) => x.n8 === p.numCli) || {}).num || '' : ''
  let r = null
  try { r = await window.swp.cobAbre(p.wa, n) } catch (_) { r = null }
  if (!r || !r.ok) rodape(humano((r && r.erro) || 'não consegui abrir essa conversa agora'), 0, true)
  else if (r.aviso) rodape(r.aviso, 0, true)
  else if (r.fechado) rodape('Abrindo o número ' + (r.numero || '') + '. A conversa abre quando ele ficar pronto.', 0, true)
}
// `certo` = ele ja respondeu a pergunta (ou nao havia o que perguntar)
async function passaCli(id, certo) {
  const p = cobL.pedidos.find((x) => String(x.id) === String(id))
  const nk = String(estadoWa.nk || '')
  if (!p || !nk || cobPassa.salvando || !window.swp.cobNumero) return
  const aqui = nk.slice(-8)
  const falouNoutro = (p.falou || []).some((n8) => n8 !== aqui)
  if (falouNoutro && !certo) {
    // segundo clique nas setas fecha a pergunta
    cobPassa = cobPassa.id === String(id) && cobPassa.pergunta ? { id: '', salvando: false, erro: '' } : { id: String(id), salvando: false, erro: '', pergunta: true }
    desenha(); return
  }
  cobPassa = { id: String(id), salvando: true, erro: '', pergunta: falouNoutro }
  desenha()
  let r = null
  try { r = await window.swp.cobNumero(p.wa, nk) } catch (_) { r = null }
  if (r && r.ok) {
    p.numCli = String(r.n8 || aqui)
    cobPassa = { id: '', salvando: false, erro: '' }
    cobL.em = 0                     // a proxima volta do pulso rele do servidor
    rodape(String(p.nome || 'O cliente').split(' ')[0] + ' passou pra este número', 0, true)
  } else {
    cobPassa = { id: String(id), salvando: false, erro: humano((r && r.erro) || 'não deu pra passar agora'), pergunta: falouNoutro }
  }
  desenha()
}

// ───────────────────────────────────────────────────────────── criar e organizar
//
// PEDIDO DO BRUNO (05/11/2026): "eu gostaria que os meus vendedores pudessem personalizar a parte de
// disparos da maneira que eles acharem melhor": criar mensagem, audio, video e foto, configurar o
// tempo de espera, esconder o que so se usa dentro de funil, e escolher se o que criou aparece "so
// para eles ou para todos os outros vendedores". E a regra de desenho: "nada cheio de texto, nada
// cheio de regras, com varios icones, intuitivo como ja e hoje".
//
// COMO FICOU:
//   +        (ao lado da busca) cria. Em Itens abre os quatro tipos; em Funis abre o funil novo.
//   lapis    liga o modo ORGANIZAR: cada linha ganha o olho (esconder so pra mim) e, no que a pessoa
//            pode mexer, o lapis e a lixeira. Funil oficial ganha "copiar" (vira um funil meu).
//   funil    passos em ordem, e ENTRE dois passos o relogio com o tempo daquele passo: padrao (a
//            regra de sempre), na hora, 5 s, 10 s, 30 s, 1 min, 2 min.
// Quem guarda e o servidor (POST /api/swweb/item, /item/apagar, /ocultar), fora do estado da dash.
// Item escondido sai da LISTA, nao do roteiro: o funil que usa ele continua mandando.

const IC_MAIS = svg('<path d="M12 5v14M5 12h14"/>')
const IC_LAPIS = svg('<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>')
const IC_OLHO = svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>')
const IC_OLHO_OFF = svg('<path d="m2 2 20 20"/><path d="M6.7 6.7C3.9 8.4 2 12 2 12s3.6 7 10 7c1.9 0 3.6-.6 5-1.5"/><path d="M10.6 5.1c.5-.1.9-.1 1.4-.1 6.4 0 10 7 10 7s-.7 1.4-2 2.9"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/>')
const IC_EU = svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>')
const IC_TODOS = svg('<circle cx="9" cy="8" r="4"/><path d="M1 21a8 8 0 0 1 16 0"/><path d="M16 4.1a4 4 0 0 1 0 7.8"/><path d="M23 21a8 8 0 0 0-5-7.4"/>')
const IC_VOLTA = svg('<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>')
const IC_RELOGIO = svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')
const IC_CIMA = svg('<path d="m18 15-6-6-6 6"/>')
const IC_BAIXO = svg('<path d="m6 9 6 6 6-6"/>')
const IC_SOBE = svg('<path d="M12 16V4"/><path d="m6 10 6-6 6 6"/><path d="M4 20h16"/>')
const IC_PARA = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
const IC_DENOVO = svg('<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>')
const IC_LISTA = svg('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>')
const IC_PASTA = svg('<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>')

// O TETO E O DO ENVIO, NAO O DA SUBIDA. A rota do servidor aceita 60 MB, mas o app recusa mandar
// acima de 32 MB (TETO_MIDIA no main.js): um video de 45 MB subia, salvava e morria no disparo.
const MIDIA_MAX = 32 * 1024 * 1024
const MIDIA_MAX_MB = 32
const NOMES_TIPO = { text: 'mensagem', audio: 'áudio', video: 'vídeo', image: 'foto', document: 'documento' }
const TITULO_NOVO = { text: 'Nova mensagem', audio: 'Novo áudio', video: 'Novo vídeo', image: 'Nova foto', document: 'Novo documento' }
// DOCUMENTO E SO PDF (05/11/2026). E o que o leitor do app mostra na previa e o que abre igual em
// qualquer celular; Word ou planilha chegaria no lead como arquivo que ele talvez nem abra.
const ACEITA = { audio: 'audio/*', video: 'video/mp4,video/quicktime,video/webm', image: 'image/jpeg,image/png', document: 'application/pdf,.pdf' }
const ehPdf = (f) => !!f && (String(f.type || '').toLowerCase() === 'application/pdf' || (!f.type && /\.pdf$/i.test(String(f.name || ''))))
const ESPERAS = [{ v: null, t: 'Padrão' }, { v: 0, t: 'Na hora' }, { v: 5, t: '5 s' }, { v: 10, t: '10 s' }, { v: 30, t: '30 s' }, { v: 60, t: '1 min' }, { v: 120, t: '2 min' }]

function rotuloEspera(v) {
  if (v === null || v === undefined || v === '') return 'padrão'
  const s = Math.max(0, Math.round(Number(v) || 0))
  if (!s) return 'na hora'
  if (s < 60) return s + ' s'
  const m = Math.floor(s / 60), r = s % 60
  return m + ' min' + (r ? ' ' + r + ' s' : '')
}
const mmss = (seg) => { const s = Math.max(0, Math.floor(seg)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') }
const tamMB = (b) => Math.max(1, Math.round((Number(b) || 0) / 1048576))

// O "todos veem" aparece no que EU criei e mostrei pra equipe. O que veio de colega ja esta no grupo
// "Da equipe", e o que e so meu ja esta em "Meus itens": selo ali seria repetir.
function seloEscopo(x) {
  if (!x || !x.sw || !x.sw.meu || x.sw.escopo !== 'todos') return ''
  return '<span class="esc" title="Todos da equipe veem">' + IC_TODOS + '</span>'
}

function botoesOrganiza(x, tipo) {
  const id = esc(x.id)
  const oc = ocultos.has(x.id)
  let h = ''
  if (tipo === 'funil' && !(x.sw && x.sw.pode)) h += '<button class="bt-mini" data-copia="' + id + '" title="Copiar pra mim">' + IC_COPIA + '</button>'
  if (x.sw && x.sw.pode) {
    h += '<button class="bt-mini" data-edita="' + tipo + ':' + id + '" title="Editar">' + IC_LAPIS + '</button>'
    const arm = armadoApagar === x.id
    h += '<button class="bt-mini lixo' + (arm ? ' armado' : '') + '" data-apaga="' + id + '" title="' + (arm ? 'Clique de novo pra apagar' : 'Apagar') + '">' + (arm ? 'Apagar?' : IC_LIXO) + '</button>'
  }
  h += '<button class="bt-mini olho' + (oc ? ' off' : '') + '" data-olho="' + id + '" title="' + (oc ? 'Mostrar de novo' : 'Esconder da minha lista') + '">' + (oc ? IC_OLHO_OFF : IC_OLHO) + '</button>'
  return h
}

function barraOrganiza() {
  if (!organiza) return ''
  return '<div class="org-barra">' + IC_OLHO_OFF + '<span>Esconda o que você não usa</span>'
    + '<button class="pronto" data-org="pronto">Pronto</button></div>'
}

// Quantos desta aba estao escondidos. Sem este aviso, quem escondeu por engano nao acha mais.
function linkOcultos(qual) {
  if (organiza || !podeOrganizar || !ocultos.size) return ''
  const ids = qual === 'funis' ? (roteiro.sequences || []).map((s) => s.id) : catalogo().map((x) => x.id)
  const n = ids.filter((id) => ocultos.has(id)).length
  if (!n) return ''
  return '<button class="ocultos-link" data-org="abre">' + IC_OLHO_OFF + n + (n > 1 ? ' escondidos' : ' escondido') + '</button>'
}

// ── os grupos ──────────────────────────────────────────────────────────────────────────────────
// O CABECALHO DO GRUPO. No organizar ganha as setas (a ordem e so pra mim, vale ate pro oficial) e,
// no grupo que e todo meu, o lapis de renomear.
const podeGrupos = () => podeOrganizar && typeof window.swp.grupoOrdem === 'function'
function grupoEhMeu(nome, qual) {
  const lista = (qual === 'funis' ? (roteiro.sequences || []) : catalogo()).filter((x) => (x.grp || 'Geral') === nome)
  return !!lista.length && lista.every((x) => x.sw && x.sw.pode)
}
function cabecaGrupo(nome, n, cor, i, ordem, qual) {
  const cab = '<div class="grp' + (i === 0 ? ' primeiro' : '') + (organiza ? ' org' : '') + '" style="--ac:' + cor + '">'
  if (renomeando && renomeando.qual === qual && renomeando.de === nome) {
    return cab + '<input class="grp-nome" data-k="grp-nome" maxlength="40" spellcheck="false" value="' + esc(renomeando.valor) + '">'
      + '<button class="bt-mini ok" data-grpok="1" title="Salvar">' + IC_CHECK + '</button>'
      + '<button class="bt-mini" data-grpx="1" title="Cancelar">' + IC_X + '</button></div>'
  }
  let h = cab + '<span>' + esc(nome) + '</span><span class="n">' + n + '</span>'
  if (organiza && podeGrupos()) {
    const at = (k, v) => ' data-' + k + '="' + esc(v) + '"'
    h += '<span class="grp-ops">'
    if (grupoEhMeu(nome, qual) && typeof window.swp.grupoRenomear === 'function') {
      h += '<button class="bt-mini" data-grpren="' + esc(nome) + '" data-grpq="' + qual + '" title="Renomear">' + IC_LAPIS + '</button>'
    }
    h += '<button class="bt-mini" data-grpmove="sobe"' + at('grp', nome) + at('viz', ordem[i - 1] || '') + ' data-grpq="' + qual + '" title="Subir"' + (i === 0 ? ' disabled' : '') + '>' + IC_CIMA + '</button>'
      + '<button class="bt-mini" data-grpmove="desce"' + at('grp', nome) + at('viz', ordem[i + 1] || '') + ' data-grpq="' + qual + '" title="Descer"' + (i === ordem.length - 1 ? ' disabled' : '') + '>' + IC_BAIXO + '</button>'
      + '</span>'
  }
  return h + '</div>'
}
// Subir troca com o grupo de cima DESTA secao; a ordem salva e a de todos os grupos da aba.
async function moveGrupo(qual, nome, viz, sobe) {
  if (!nome || !viz) return
  const sem = ordemDosGrupos(qual).filter((k) => k !== nome)
  const j = sem.indexOf(viz)
  if (j < 0) return
  sem.splice(sobe ? j : j + 1, 0, nome)
  const antes = gruposOrdem[qual] || []
  gruposOrdem = Object.assign({}, gruposOrdem, { [qual]: sem })
  desenha()
  let r = null
  try { r = await window.swp.grupoOrdem(qual, sem) } catch (_) { r = null }
  if (!r || !r.ok) {
    gruposOrdem = Object.assign({}, gruposOrdem, { [qual]: antes })
    desenha()
    rodape('não mudou a ordem: ' + humano((r && r.erro) || 'sem resposta'), null, true)
  }
}
async function salvaNomeGrupo() {
  const rn = renomeando
  if (!rn || rn.salvando) return
  const para = String(rn.valor || '').replace(/\s+/g, ' ').trim()
  if (!para || para === rn.de) { renomeando = null; desenha(); return }
  rn.salvando = true
  let r = null
  try { r = await window.swp.grupoRenomear(rn.qual, rn.de, para) } catch (_) { r = null }
  renomeando = null
  if (!r || !r.ok) { desenha(); rodape('não renomeou: ' + humano((r && r.erro) || 'sem resposta'), null, true); return }
  await pegaRoteiro(true)
  desenha()
  rodape('grupo renomeado', null, true)
}
function ligaGrupos(corpo) {
  for (const b of corpo.querySelectorAll('[data-grpmove]')) b.onclick = () => moveGrupo(b.dataset.grpq, b.dataset.grp, b.dataset.viz, b.dataset.grpmove === 'sobe')
  for (const b of corpo.querySelectorAll('[data-grpren]')) b.onclick = () => {
    renomeando = { qual: b.dataset.grpq, de: b.dataset.grpren, valor: b.dataset.grpren }
    desenha()
    const i = corpo.querySelector('[data-k="grp-nome"]')
    if (i) { i.focus(); i.select() }
  }
  const inp = corpo.querySelector('[data-k="grp-nome"]')
  if (inp) {
    inp.oninput = () => { if (renomeando) renomeando.valor = inp.value }
    inp.onkeydown = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); salvaNomeGrupo() }
      else if (ev.key === 'Escape') { renomeando = null; desenha() }
    }
  }
  for (const b of corpo.querySelectorAll('[data-grpok]')) b.onclick = () => salvaNomeGrupo()
  for (const b of corpo.querySelectorAll('[data-grpx]')) b.onclick = () => { renomeando = null; desenha() }
}

function ligaOrganiza(corpo) {
  ligaGrupos(corpo)
  for (const b of corpo.querySelectorAll('[data-org]')) b.onclick = () => { organiza = b.dataset.org === 'abre'; armadoApagar = ''; renomeando = null; desenha() }
  for (const b of corpo.querySelectorAll('[data-olho]')) b.onclick = () => alternaOculto(b.dataset.olho)
  for (const b of corpo.querySelectorAll('[data-edita]')) b.onclick = () => {
    const [tipo, id] = String(b.dataset.edita).split(/:(.+)/)
    if (tipo === 'funil') abreFunil((roteiro.sequences || []).find((s) => s.id === id), false)
    else abreItem(catalogo().find((x) => x.id === id))
  }
  for (const b of corpo.querySelectorAll('[data-copia]')) b.onclick = () => abreFunil((roteiro.sequences || []).find((s) => s.id === b.dataset.copia), true)
  for (const b of corpo.querySelectorAll('[data-apaga]')) b.onclick = () => armaOuApaga(b.dataset.apaga, () => desenha())
}

async function alternaOculto(id) {
  const vai = !ocultos.has(id)
  if (vai) ocultos.add(id); else ocultos.delete(id)
  desenha()
  let r = null
  try { r = await window.swp.ocultar(id, vai) } catch (_) { r = null }
  if (!r || !r.ok) {
    if (vai) ocultos.delete(id); else ocultos.add(id)
    desenha()
    rodape('não deu pra ' + (vai ? 'esconder' : 'mostrar') + ': ' + humano((r && r.erro) || 'sem resposta'), null, true)
  }
}

// APAGAR E COM DOIS CLIQUES, como o funil que ja foi: o primeiro arma (fica vermelho, "Apagar?"),
// o segundo apaga. Some sozinho em 5 s. Sem janela de confirmacao, que e mais texto pra ler.
let armadoAte = 0
async function armaOuApaga(id, redesenha) {
  if (armadoApagar !== id || Date.now() > armadoAte) {
    armadoApagar = id
    armadoAte = Date.now() + 5000
    redesenha()
    setTimeout(() => { if (armadoApagar === id && Date.now() >= armadoAte) { armadoApagar = ''; redesenha() } }, 5200)
    return false
  }
  armadoApagar = ''
  let r = null
  try { r = await window.swp.apagaItem(id) } catch (_) { r = null }
  if (!r || !r.ok) { rodape('não apagou: ' + humano((r && r.erro) || 'sem resposta'), null, true); redesenha(); return false }
  ocultos.delete(id)
  if (editor && editor.id === id) fechaEditor()
  await pegaRoteiro(true)
  desenha()
  rodape('apagado', null, true)
  return true
}

// ── o editor ───────────────────────────────────────────────────────────────────────────────────
function fechaEditor() {
  const e = editor
  editor = null
  armadoApagar = ''
  if (!e) return
  try { if (e._rec && e._rec.state !== 'inactive') e._rec.stop() } catch (_) { /* ok */ }
  try { if (e._stream) e._stream.getTracks().forEach((t) => t.stop()) } catch (_) { /* ok */ }
  try { clearInterval(e._relogio) } catch (_) { /* ok */ }
  try { if (e.arq && e.arq.url) URL.revokeObjectURL(e.arq.url) } catch (_) { /* ok */ }
  const corpo = $('corpo')
  if (corpo) corpo.dataset.ed = ''
}

function abreNovo() {
  fechaEditor()
  organiza = false
  if (aba === 'funis') { abreFunil(null, false); return }
  editor = { tela: 'novo' }
  desenhaEditor()
}
function abreItem(x) {
  fechaEditor()
  editor = x
    ? { tela: 'item', tipo: x.tipo, id: x.id, label: x.label || '', text: x.texto || '', caption: x.caption || '', key: x.key || '', mime: x.mime || '', escopo: (x.sw && x.sw.escopo) || 'eu', pode: !!(x.sw && x.sw.pode), arq: null, erro: '', grp: (x.sw && x.sw.grp) || '' }
    : null
  desenhaEditor()
}
function novoItem(tipo) {
  editor = { tela: 'item', tipo, id: '', label: '', text: '', caption: '', key: '', mime: '', escopo: 'eu', pode: false, arq: null, erro: '', grp: '' }
  desenhaEditor()
}
function abreFunil(s, copia) {
  fechaEditor()
  organiza = false
  const passos = s ? (s.items || []).map((p) => {
    const id = String((p && p.id) || p || '')
    const e = p && typeof p === 'object' ? p.espera : null
    return { id, espera: (e === null || e === undefined || e === '') ? null : Number(e) }
  }).filter((p) => p.id) : []
  editor = {
    tela: 'funil',
    id: s && !copia ? s.id : '',
    label: s ? (copia ? ('Cópia de ' + (s.label || '')).slice(0, 80) : (s.label || '')) : '',
    passos,
    escopo: s && !copia ? ((s.sw && s.sw.escopo) || 'eu') : 'eu',
    pode: !!(s && !copia && s.sw && s.sw.pode),
    grp: s && !copia ? ((s.sw && s.sw.grp) || '') : '',
    espAberta: -1, escolhendo: false, buscaPasso: '', erro: '',
  }
  desenhaEditor()
}

function desenhaEditor() {
  const corpo = $('corpo')
  if (!editor) { if (corpo) corpo.dataset.ed = ''; desenha(); return }
  const _foco = guardaFoco()
  desenhaChips()
  corpo.dataset.ed = '1'
  const e = editor
  corpo.innerHTML = e.tela === 'novo' ? edNovo()
    : e.tela === 'funil' ? (e.escolhendo ? edEscolhe() : edFunil())
      : edItem()
  ligaEditor(corpo)
  voltaFoco(_foco)
}

const topoEd = (titulo, cor, ic) => '<div class="ed-topo"><button class="ed-volta" data-ed="volta" title="Voltar">' + IC_VOLTA + '</button>'
  + (ic ? '<span class="ic" style="--kc:' + cor + '">' + ic + '</span>' : '') + '<b>' + esc(titulo) + '</b></div>'

function edNovo() {
  let h = '<div class="ed">' + topoEd('Criar', '', '') + '<div class="ed-tipos">'
  // O quinto (documento) ocupa a linha inteira, deitado: cinco quadrados em duas colunas deixariam
  // um sozinho com um buraco do lado.
  for (const t of ['text', 'audio', 'video', 'image', 'document']) {
    const k = TIPOS[t]
    const nome = { text: 'Mensagem', audio: 'Áudio', video: 'Vídeo', image: 'Foto', document: 'Documento' }[t]
    h += '<button class="ed-tipo' + (t === 'document' ? ' largo' : '') + '" data-novo="' + t + '" style="--kc:' + k.cor + '"><span class="ic">' + svg(k.ic) + '</span>' + nome + '</button>'
  }
  return h + '</div></div>'
}

// EM QUAL GRUPO O ITEM ENTRA (05/11/2026): os grupos que ja existem na aba (os oficiais e os dele),
// mais o "Novo". Vazio (`e.grp = ''`) e o grupo de sempre, "Meus itens"/"Meus funis".
const grupoPadrao = (qual) => (qual === 'funis' ? 'Meus funis' : 'Meus itens')
function escolheGrupo(e, qual) {
  const padrao = grupoPadrao(qual)
  const nomes = [padrao].concat(ordemDosGrupos(qual).filter((k) => k !== padrao && k !== 'Da equipe'))
  if (e.grp && !nomes.includes(e.grp)) nomes.push(e.grp)   // o novo, ainda nao salvo
  let h = '<div class="ed-sec">' + IC_PASTA + 'Grupo</div><div class="ed-grupos">'
  for (const k of nomes) {
    const on = !e.criandoGrp && (k === padrao ? !e.grp : k === e.grp)
    h += '<button class="ed-grp' + (on ? ' on' : '') + '" data-grpesc="' + esc(k === padrao ? '' : k) + '">' + esc(k) + '</button>'
  }
  if (e.criandoGrp) {
    h += '<span class="ed-grp-novo"><input data-k="ed-grupo" maxlength="40" placeholder="Nome do grupo" spellcheck="false" value="' + esc(e.grpNovo || '') + '">'
      + '<button class="bt-mini ok" data-grpnovo="ok" title="Criar">' + IC_CHECK + '</button></span>'
  } else {
    h += '<button class="ed-grp mais" data-grpnovo="abre">' + IC_MAIS + 'Novo</button>'
  }
  return h + '</div>'
}
// O nome digitado no "Novo" vira o grupo do item. Se ja existe um com o mesmo nome (sem olhar
// maiuscula), usa o que existe, pra nao nascer "Follow" e "follow" lado a lado.
function confirmaGrupoNovo(e, qual) {
  const nome = String(e.grpNovo || '').replace(/\s+/g, ' ').trim().slice(0, 40)
  e.criandoGrp = false
  e.grpNovo = ''
  if (!nome) return
  const igual = ordemDosGrupos(qual).find((k) => k.toLowerCase() === nome.toLowerCase())
  const final = igual || nome
  e.grp = ['meus itens', 'meus funis', 'da equipe'].includes(final.toLowerCase()) ? '' : final
}

function quemVe(e) {
  return '<div class="ed-sec">' + IC_OLHO + 'Quem vê</div><div class="ed-quem">'
    + '<button data-quem="eu" class="' + (e.escopo !== 'todos' ? 'on' : '') + '">' + IC_EU + 'Só eu</button>'
    + '<button data-quem="todos" class="' + (e.escopo === 'todos' ? 'on' : '') + '">' + IC_TODOS + 'Todos</button></div>'
}
function rodapeEd(e) {
  return (e.erro ? '<div class="aviso ruim" style="margin-top:10px">' + esc(e.erro) + '</div>' : '')
    + '<div class="acoes' + (e.id && e.pode ? '' : ' um') + '">'
    + (e.id && e.pode ? '<button class="bt sec lixo' + (armadoApagar === e.id ? ' armado' : '') + '" data-ed="apaga" title="Apagar">' + IC_LIXO + (armadoApagar === e.id ? 'Apagar?' : '') + '</button>' : '')
    + '<button class="bt pri" data-ed="salva"' + (e.salvando || e.gravando ? ' disabled' : '') + '>' + (e.salvando ? IC_GIRA + 'Salvando...' : IC_CHECK + 'Salvar') + '</button></div>'
}

function edItem() {
  const e = editor
  const k = TIPOS[e.tipo] || TIPOS.text
  const titulo = e.id ? 'Editar ' + (NOMES_TIPO[e.tipo] || 'item') : (TITULO_NOVO[e.tipo] || 'Novo item')
  let h = '<div class="ed" style="--kc:' + k.cor + '">' + topoEd(titulo, k.cor, svg(k.ic)) + '<div class="form">'
    + '<div class="cx"><label>Nome</label><input data-k="ed-nome" maxlength="80" placeholder="' + ({ text: 'Ex.: Boas-vindas', audio: 'Ex.: Explicação do produto', video: 'Ex.: Depoimento', image: 'Ex.: Tabela de preços', document: 'Ex.: Bula do produto' }[e.tipo] || '') + '" value="' + esc(e.label) + '"></div>'
  const fonte = e.arq ? e.arq.url : (e.key ? urlMidia(e.key) : '')
  if (e.tipo === 'document') {
    // O CARTAO DO ARQUIVO, sem leitor embutido: o vendedor ja sabe o que escolheu, e a previa grande
    // continua na lista (clique no item). O salvo abre na janela do app, igual a previa.
    if (e.arq || e.key) {
      const nome = e.arq ? (e.arq.nome || 'documento.pdf') : 'PDF salvo'
      const info = e.arq ? ('PDF · ' + tamMB(e.arq.tam) + ' MB') : 'toque pra abrir'
      h += '<' + (e.arq ? 'div' : 'button data-ed="abredoc" title="Abrir"') + ' class="ed-doc"><span class="ic">' + svg(TIPOS.document.ic) + '</span>'
        + '<span class="t"><b>' + esc(nome) + '</b><span>' + info + '</span></span></' + (e.arq ? 'div' : 'button') + '>'
        + '<div class="grav-ops" style="margin-top:7px"><button class="grav-op" data-ed="escolhe">' + IC_SOBE + 'Trocar</button></div>'
    } else {
      h += '<button class="ed-arq" data-ed="escolhe">' + IC_SOBE + 'Escolher PDF<span class="s">até ' + MIDIA_MAX_MB + ' MB</span></button>'
    }
    h += '<div class="cx" style="margin-top:9px"><label>Legenda</label><input data-k="ed-legenda" maxlength="1024" placeholder="opcional" value="' + esc(e.caption) + '"></div>'
  } else if (e.tipo === 'text') {
    h += '<div class="cx"><label>Mensagem</label><textarea class="msg" data-k="ed-texto" maxlength="4096" placeholder="Escreva a mensagem">' + esc(e.text) + '</textarea></div>'
  } else if (e.tipo === 'audio') {
    h += '<div class="grav">'
    if (e.gravando) {
      h += '<button class="grav-bt gravando" data-ed="para" title="Parar">' + IC_PARA + '</button>'
        + '<span class="grav-t">' + mmss((Date.now() - (e._ini || Date.now())) / 1000) + '</span>'
    } else if (fonte) {
      h += '<audio controls preload="metadata" src="' + esc(fonte) + '"></audio>'
        + '<div class="grav-ops"><button class="grav-op" data-ed="grava">' + svg(TIPOS.audio.ic) + 'Gravar de novo</button>'
        + '<button class="grav-op" data-ed="escolhe">' + IC_SOBE + 'Trocar arquivo</button></div>'
    } else {
      h += '<button class="grav-bt" data-ed="grava" title="Gravar">' + svg(TIPOS.audio.ic) + '</button>'
        + '<span class="grav-t apagado">Toque pra gravar</span>'
        + '<div class="grav-ops"><button class="grav-op" data-ed="escolhe">' + IC_SOBE + 'Escolher arquivo</button></div>'
    }
    h += '</div>'
  } else {
    if (fonte) {
      h += '<div class="ed-midia">' + (e.tipo === 'image'
        ? '<img src="' + esc(fonte) + '" alt="">'
        : '<video src="' + esc(fonte) + '" controls preload="metadata"></video>') + '</div>'
        + '<div class="grav-ops" style="margin-top:7px"><button class="grav-op" data-ed="escolhe">' + IC_SOBE + 'Trocar</button></div>'
    } else {
      h += '<button class="ed-arq" data-ed="escolhe">' + IC_SOBE + (e.tipo === 'image' ? 'Escolher foto' : 'Escolher vídeo')
        + '<span class="s">até ' + MIDIA_MAX_MB + ' MB</span></button>'
    }
    h += '<div class="cx" style="margin-top:9px"><label>Legenda</label><input data-k="ed-legenda" maxlength="1024" placeholder="opcional" value="' + esc(e.caption) + '"></div>'
  }
  h += '</div>'
  if (e.tipo !== 'text') h += '<input type="file" data-ed="arquivo" accept="' + (ACEITA[e.tipo] || '') + '" hidden>'
  return h + escolheGrupo(e, 'itens') + quemVe(e) + rodapeEd(e) + '</div>'
}

function infoPasso(id) {
  const m = achaMsg(id)
  if (m) return { tipo: 'text', label: m.label || m.text || id, ok: true }
  const md = achaMidia(id)
  if (md && TIPOS[md.kind]) return { tipo: md.kind, label: md.label || id, ok: true }
  return { tipo: 'text', label: 'item apagado', ok: false }
}

function edFunil() {
  const e = editor
  let h = '<div class="ed" style="--kc:#ad46ff">' + topoEd(e.id ? 'Editar funil' : 'Novo funil', '#ad46ff', IC_ZAP)
    + '<div class="form"><div class="cx"><label>Nome</label><input data-k="ed-nome" maxlength="80" placeholder="Ex.: Fechamento rápido" value="' + esc(e.label) + '"></div></div>'
    + '<div class="ed-sec">' + IC_LISTA + 'Passos</div>'
  e.passos.forEach((p, i) => {
    if (i > 0) {
      const fixo = p.espera !== null && p.espera !== undefined
      h += '<div class="ed-espera"><button class="esp-bt' + (fixo ? ' fixo' : '') + '" data-esp="' + i + '" title="Quanto espera antes deste passo">'
        + IC_RELOGIO + rotuloEspera(p.espera) + '</button>'
      if (e.espAberta === i) {
        h += '<div class="esp-ops">' + ESPERAS.map((o) => {
          const on = (o.v === null && !fixo) || (o.v !== null && fixo && Number(p.espera) === o.v)
          return '<button class="esp-op' + (on ? ' on' : '') + '" data-espv="' + i + ':' + (o.v === null ? '' : o.v) + '">' + o.t + '</button>'
        }).join('') + '</div>'
      }
      h += '</div>'
    }
    const inf = infoPasso(p.id)
    const k = TIPOS[inf.tipo] || TIPOS.text
    h += '<div class="ed-passo' + (inf.ok ? '' : ' sumiu') + '" style="--kc:' + k.cor + '">'
      + '<span class="n">' + (i + 1) + '</span><span class="ic">' + svg(k.ic) + '</span>'
      + '<span class="l">' + esc(inf.label) + '</span>'
      + '<button class="bt-mini" data-sobe="' + i + '" title="Subir"' + (i === 0 ? ' disabled' : '') + '>' + IC_CIMA + '</button>'
      + '<button class="bt-mini" data-desce="' + i + '" title="Descer"' + (i === e.passos.length - 1 ? ' disabled' : '') + '>' + IC_BAIXO + '</button>'
      + '<button class="bt-mini lixo" data-tira="' + i + '" title="Tirar">' + IC_X + '</button></div>'
  })
  h += '<button class="ed-add" data-ed="escolher">' + IC_MAIS + 'Adicionar passo</button>'
  return h + escolheGrupo(e, 'funis') + quemVe(e) + rodapeEd(e) + '</div>'
}

// A LISTA PRA ESCOLHER O PASSO mostra TUDO, inclusive o escondido: esconder e justamente pra o que
// "a gente so utiliza no funil".
function edEscolhe() {
  const e = editor
  const q = String(e.buscaPasso || '').toLowerCase().trim()
  let itens = catalogo()
  if (q) itens = itens.filter((x) => (x.label + ' ' + (x.texto || '') + ' ' + (x.grp || '')).toLowerCase().includes(q))
  let h = '<div class="ed">' + topoEd('Escolha o passo', '#ad46ff', IC_MAIS)
    + '<div class="busca" style="margin-bottom:10px">' + svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>')
    + '<input data-k="ed-busca" placeholder="Buscar item..." spellcheck="false" value="' + esc(e.buscaPasso || '') + '"></div>'
  if (!itens.length) return h + '<div class="vazio">Nenhum item encontrado.</div></div>'
  for (const t of ['text', 'audio', 'video', 'image', 'document']) {
    const doTipo = itens.filter((x) => x.tipo === t)
    if (!doTipo.length) continue
    const k = TIPOS[t]
    h += '<div class="sec" style="--kc:' + k.cor + '">' + svg(k.ic) + '<span>' + k.rotulo + '</span><span class="n">' + doTipo.length + '</span></div>'
    for (const x of doTipo) {
      h += '<div class="item" style="--kc:' + k.cor + '"><div class="item-linha">'
        + '<span class="item-ic">' + svg(k.ic) + '</span>'
        + '<button class="item-lbl" data-poe="' + esc(x.id) + '">' + esc(x.label) + '</button>'
        + '<button class="enviar" data-poe="' + esc(x.id) + '" title="Colocar no funil">' + IC_MAIS + '</button>'
        + '</div></div>'
    }
  }
  return h + '</div>'
}

function poeArquivo(e, blob, mime, nome) {
  try { if (e.arq && e.arq.url) URL.revokeObjectURL(e.arq.url) } catch (_) { /* ok */ }
  e.arq = { blob, mime: String(mime || blob.type || ''), url: URL.createObjectURL(blob), nome: nome || '', tam: blob.size }
  // Sem nome ainda, o nome do arquivo serve de comeco (sem a extensao).
  if (!e.label && nome && nome !== 'gravação') e.label = String(nome).replace(/\.[A-Za-z0-9]{2,5}$/, '').slice(0, 80)
}

async function comecaGravar() {
  const e = editor
  if (!e || e.gravando) return
  e.erro = ''
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    e.erro = 'Este computador não deixa gravar aqui. Escolha um arquivo.'
    desenhaEditor(); return
  }
  let stream = null
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch (_) { stream = null }
  if (!stream) { e.erro = 'O microfone não abriu. Confira se ele está ligado e liberado.'; if (editor === e) desenhaEditor(); return }
  if (editor !== e) { stream.getTracks().forEach((t) => t.stop()); return }
  const tipo = MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : ''
  let rec = null
  try { rec = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined) } catch (_) { rec = null }
  if (!rec) { stream.getTracks().forEach((t) => t.stop()); e.erro = 'Não deu pra gravar. Escolha um arquivo.'; desenhaEditor(); return }
  const pedacos = []
  rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) pedacos.push(ev.data) }
  rec.onstop = () => {
    try { stream.getTracks().forEach((t) => t.stop()) } catch (_) { /* ok */ }
    clearInterval(e._relogio)
    e.gravando = false
    e._rec = null; e._stream = null
    if (editor !== e) return
    const blob = new Blob(pedacos, { type: String(rec.mimeType || 'audio/webm').split(';')[0] })
    if (blob.size) poeArquivo(e, blob, blob.type, 'gravação')
    desenhaEditor()
  }
  e._rec = rec; e._stream = stream; e._ini = Date.now(); e.gravando = true
  rec.start(250)
  desenhaEditor()
  // O RELOGIO MUDA SO O NUMERO, sem redesenhar a tela. Teto de 10 minutos: audio maior que isso no
  // WhatsApp nao e mensagem, e palestra.
  e._relogio = setInterval(() => {
    if (editor !== e || !e.gravando) { clearInterval(e._relogio); return }
    const el = document.querySelector('.grav-t')
    if (el) el.textContent = mmss((Date.now() - e._ini) / 1000)
    if (Date.now() - e._ini > 600000) paraGravar()
  }, 250)
}
function paraGravar() {
  const e = editor
  try { if (e && e._rec && e._rec.state !== 'inactive') e._rec.stop() } catch (_) { /* ok */ }
}

function ligaEditor(corpo) {
  const e = editor
  if (!e) return
  const um = (sel, fn) => { const el = corpo.querySelector(sel); if (el) fn(el) }
  for (const b of corpo.querySelectorAll('[data-ed="volta"]')) b.onclick = () => {
    if (e.tela === 'funil' && e.escolhendo) { e.escolhendo = false; desenhaEditor(); return }
    // Item novo volta pra escolha do tipo (o vendedor pode ter tocado no errado); o resto, pra lista.
    if (e.tela === 'item' && !e.id) { fechaEditor(); editor = { tela: 'novo' }; desenhaEditor(); return }
    fechaEditor(); desenha()
  }
  for (const b of corpo.querySelectorAll('[data-novo]')) b.onclick = () => novoItem(b.dataset.novo)
  um('[data-k="ed-nome"]', (i) => { i.oninput = () => { e.label = i.value } })
  um('[data-k="ed-texto"]', (i) => { i.oninput = () => { e.text = i.value } })
  um('[data-k="ed-legenda"]', (i) => { i.oninput = () => { e.caption = i.value } })
  um('[data-k="ed-busca"]', (i) => { i.oninput = () => { e.buscaPasso = i.value; desenhaEditor() } })
  for (const b of corpo.querySelectorAll('[data-quem]')) b.onclick = () => { e.escopo = b.dataset.quem === 'todos' ? 'todos' : 'eu'; desenhaEditor() }
  // o grupo
  const qualEd = e.tela === 'funil' ? 'funis' : 'itens'
  for (const b of corpo.querySelectorAll('[data-grpesc]')) b.onclick = () => { e.grp = b.dataset.grpesc || ''; e.criandoGrp = false; e.grpNovo = ''; desenhaEditor() }
  for (const b of corpo.querySelectorAll('[data-grpnovo]')) b.onclick = () => {
    if (b.dataset.grpnovo === 'abre') {
      e.criandoGrp = true; e.grpNovo = ''; desenhaEditor()
      const i = corpo.querySelector('[data-k="ed-grupo"]'); if (i) i.focus()
    } else { confirmaGrupoNovo(e, qualEd); desenhaEditor() }
  }
  um('[data-k="ed-grupo"]', (i) => {
    i.oninput = () => { e.grpNovo = i.value }
    i.onkeydown = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); confirmaGrupoNovo(e, qualEd); desenhaEditor() }
      else if (ev.key === 'Escape') { e.criandoGrp = false; e.grpNovo = ''; desenhaEditor() }
    }
  })
  for (const b of corpo.querySelectorAll('[data-ed="grava"]')) b.onclick = () => comecaGravar()
  for (const b of corpo.querySelectorAll('[data-ed="para"]')) b.onclick = () => paraGravar()
  const arq = corpo.querySelector('[data-ed="arquivo"]')
  for (const b of corpo.querySelectorAll('[data-ed="escolhe"]')) b.onclick = () => { if (arq) arq.click() }
  if (arq) arq.onchange = () => {
    const f = arq.files && arq.files[0]
    if (!f) return
    e.erro = ''
    if (f.size > MIDIA_MAX) e.erro = 'Arquivo de ' + tamMB(f.size) + ' MB. O limite é ' + MIDIA_MAX_MB + ' MB.'
    else if (e.tipo === 'image' && !/^image\/(jpeg|png)$/.test(f.type)) e.erro = 'Use foto JPG ou PNG.'
    else if (e.tipo === 'video' && !/^video\//.test(f.type)) e.erro = 'Esse arquivo não é vídeo.'
    else if (e.tipo === 'audio' && !/^audio\//.test(f.type)) e.erro = 'Esse arquivo não é áudio.'
    else if (e.tipo === 'document' && !ehPdf(f)) e.erro = 'Use um arquivo PDF.'
    else poeArquivo(e, f, e.tipo === 'document' ? 'application/pdf' : f.type, f.name)
    desenhaEditor()
  }
  for (const b of corpo.querySelectorAll('[data-ed="abredoc"]')) b.onclick = async () => {
    try { await window.swp.abrirMidia(e.key, e.label || 'Documento') } catch (_) { rodape('não consegui abrir o arquivo', null, true) }
  }
  for (const b of corpo.querySelectorAll('[data-ed="salva"]')) b.onclick = () => salvaEditor()
  for (const b of corpo.querySelectorAll('[data-ed="apaga"]')) b.onclick = () => armaOuApaga(e.id, () => { if (editor === e) desenhaEditor() })
  // funil
  for (const b of corpo.querySelectorAll('[data-ed="escolher"]')) b.onclick = () => { e.escolhendo = true; e.buscaPasso = ''; e.espAberta = -1; desenhaEditor() }
  for (const b of corpo.querySelectorAll('[data-poe]')) b.onclick = () => {
    e.passos.push({ id: b.dataset.poe, espera: null })
    e.escolhendo = false
    e.erro = ''
    desenhaEditor()
  }
  for (const b of corpo.querySelectorAll('[data-esp]')) b.onclick = () => { const i = Number(b.dataset.esp); e.espAberta = e.espAberta === i ? -1 : i; desenhaEditor() }
  for (const b of corpo.querySelectorAll('[data-espv]')) b.onclick = () => {
    const [i, v] = String(b.dataset.espv).split(':')
    const p = e.passos[Number(i)]
    if (p) p.espera = v === '' ? null : Number(v)
    e.espAberta = -1
    desenhaEditor()
  }
  const troca = (a, b2) => { const t = e.passos[a]; e.passos[a] = e.passos[b2]; e.passos[b2] = t; e.espAberta = -1; desenhaEditor() }
  for (const b of corpo.querySelectorAll('[data-sobe]')) b.onclick = () => { const i = Number(b.dataset.sobe); if (i > 0) troca(i, i - 1) }
  for (const b of corpo.querySelectorAll('[data-desce]')) b.onclick = () => { const i = Number(b.dataset.desce); if (i < e.passos.length - 1) troca(i, i + 1) }
  for (const b of corpo.querySelectorAll('[data-tira]')) b.onclick = () => { e.passos.splice(Number(b.dataset.tira), 1); e.espAberta = -1; desenhaEditor() }
}

async function salvaEditor() {
  const e = editor
  if (!e || e.salvando || e.gravando) return
  e.erro = ''
  // Nome de grupo digitado e nao confirmado vale: ninguem lembra de tocar no visto antes de salvar.
  if (e.criandoGrp) confirmaGrupoNovo(e, e.tela === 'funil' ? 'funis' : 'itens')
  if (e.tela === 'funil') {
    if (!String(e.label || '').trim()) e.erro = 'Dê um nome pro funil.'
    else if (!e.passos.length) e.erro = 'Coloque pelo menos um passo.'
  } else if (e.tipo === 'text') {
    if (!String(e.text || '').trim()) e.erro = 'Escreva a mensagem.'
  } else if (!e.arq && !e.key) {
    e.erro = e.tipo === 'audio' ? 'Grave ou escolha um áudio.' : 'Escolha o arquivo.'
  }
  if (e.erro) { desenhaEditor(); return }
  e.salvando = true
  desenhaEditor()
  try {
    let key = e.key || ''
    let mime = e.mime || ''
    if (e.tela === 'item' && e.arq) {
      let blob = e.arq.blob
      let tipoArq = e.arq.mime || blob.type || ''
      // AUDIO VAI EM OGG/OPUS, o formato da nota de voz e o de todo audio do roteiro (ver audio-ogg.js).
      if (e.tipo === 'audio' && window.SWOgg) {
        rodape('preparando o áudio...')
        let ogg = null
        try { ogg = await window.SWOgg.paraOgg(blob) } catch (_) { ogg = null }
        if (ogg) { blob = ogg; tipoArq = 'audio/ogg' }
      }
      if (blob.size > MIDIA_MAX) throw new Error('Arquivo de ' + tamMB(blob.size) + ' MB. O limite é ' + MIDIA_MAX_MB + ' MB.')
      rodape('subindo o arquivo...')
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const up = await window.swp.sobeMidia(tipoArq || 'application/octet-stream', bytes)
      if (!up || !up.ok || !up.key) throw new Error((up && up.erro) || 'não deu pra subir o arquivo')
      key = up.key
      mime = up.mime || tipoArq
    }
    const dados = e.tela === 'funil'
      ? { tipo: 'funil', escopo: e.escopo, label: String(e.label || '').trim(), passos: e.passos.map((p) => ({ id: p.id, espera: p.espera === undefined ? null : p.espera })), grp: e.grp || '' }
      : { tipo: e.tipo, escopo: e.escopo, label: String(e.label || '').trim(), text: e.text || '', key, mime, caption: e.caption || '', grp: e.grp || '' }
    if (e.id) dados.id = e.id
    rodape('salvando...')
    const r = await window.swp.salvaItem(dados)
    if (!r || !r.ok) throw new Error((r && r.erro) || 'não deu pra salvar')
    const eraFunil = e.tela === 'funil'
    if (editor === e) fechaEditor()
    await pegaRoteiro(true)
    desenha()
    rodape(eraFunil ? 'funil salvo' : 'salvo', null, true)
  } catch (err) {
    e.salvando = false
    e.erro = humano(String((err && err.message) || err))
    if (editor === e) desenhaEditor()
    rodape('não salvou', null, true)
  }
}

try {
  $('novo').onclick = () => { if (podeOrganizar) abreNovo() }
  $('organizar').onclick = () => { if (!podeOrganizar) return; fechaEditor(); organiza = !organiza; armadoApagar = ''; renomeando = null; desenha() }
} catch (_) { /* painel.html velho, sem os dois botoes */ }

// ───────────────────────────────────────────────────────────── ciclo

// A CONVERSA ABERTA CONTA COMO LIDA NA DASH (19/10/2026, item 5 da lista do Bruno).
//
// O vendedor le a mensagem aqui dentro e a dash nunca ficava sabendo, porque o app nao chamava
// /api/wa/chat/read em lugar nenhum: o `unread` so crescia. Medido em producao antes do conserto:
// 3.487 conversas pendentes, 10.037 nao lidas somadas, a pior com 245.
//
// DUAS CAUTELAS, e as duas tem motivo:
// 1) So marca depois que a conversa fica de pe por um pulso. Passar o olho pela lista abre varias
//    conversas por segundo; marcar todas apagaria o aviso de quem AINDA precisa de resposta, que e
//    justamente a informacao que o filtro existe pra dar.
// 2) Reforça de 60 em 60 s enquanto a mesma conversa segue aberta, porque mensagem nova chegando na
//    conversa ABERTA volta a somar no contador e o vendedor esta lendo ela na hora.
// Grupo fica de fora: o contador da dash e por cliente, e o grupo da equipe nao e atendimento.
let lidaFone = ''
let lidaDesde = 0
let lidaEm = 0
function marcaLida() {
  const f = String(estadoWa.phone || '').replace(/\D/g, '')
  if (!f || estadoWa.grupo || !estadoWa.autenticado) { lidaFone = ''; return }
  const agora = Date.now()
  // conversa nova na tela: so anota a hora, pra confirmar no pulso seguinte que ela ficou
  if (f !== lidaFone) { lidaFone = f; lidaDesde = agora; lidaEm = 0; return }
  if (agora - lidaDesde < 1400) return
  if (lidaEm && agora - lidaEm < 60000) return
  lidaEm = agora
  try { window.swp.marcarLida(f) } catch (_) { /* a dash fica com o contador velho; nada quebra aqui */ }
}

let podiaEnviar = false
let ultimaTentativa = 0
async function pulso() {
  // MODO FOTO: nao rele nada (16/10/2026). O foto.js injeta um estado de exemplo pra retratar o
  // painel cheio, e o pulso de 1,5s trocava ele pelo estado real antes da foto sair. O apelido
  // __swPulso ja existia pra parar o intervalo, mas parar o intervalo nao basta: a aba Pedidos
  // tambem redesenha na troca de conversa e a pilha redesenha quando o processo principal avisa.
  if (window.__swFoto) return
  const e = await window.swp.estado()
  if (e) estadoWa = e
  // O pontinho verde so acende com o WhatsApp PAREADO. Antes acendia na tela do QR, porque so
  // olhava se a biblioteca tinha carregado.
  // SEM NUMERO ABERTO (o painel da direcao): o pontinho fica cinza e os botoes do numero somem.
  $('pt').className = 'pt' + (estadoWa.semNumero ? ' nada' : estadoWa.autenticado ? '' : ' off')
  $('meu').textContent = estadoWa.eu ? formata(estadoWa.eu) : ''
  document.body.classList.toggle('sem-numero', !!estadoWa.semNumero)
  if (!!estadoWa.direcao !== souDir) {
    souDir = !!estadoWa.direcao
    mostraAbaAuto()
    if (!souDir && !cobModo && aba === 'auto') vaiPara('itens')
  }
  marcaLida()

  // NÚMERO TROCADO: o QR deste slot foi lido por outro aparelho. Grita, porque dali pra frente a
  // dash e o app discordam do que está acontecendo.
  const av = $('trocado')
  if (estadoWa.trocado) {
    av.textContent = 'Atenção: este slot está pareado com ' + formata(estadoWa.trocado) + '. Desconecte e leia o QR com o aparelho certo.'
    av.style.display = 'block'
  } else { av.style.display = 'none' }

  // OCUPADO E DO NUMERO DA TELA, nao do app: com um consumidor por numero, o painel pode estar
  // livre aqui e disparando em dois outros numeros ao mesmo tempo.
  // (O editor aberto tambem segura o rodape: e ali que ele diz "salvando..." e o erro de salvar.)
  if (!ocupadoAqui() && !(editor && editor.salvando)) rodape(estadoWa.semNumero ? 'nenhum número aberto' : estadoWa.autenticado ? 'pronto' : (estadoWa.motor ? 'leia o QR no celular' : 'carregando o WhatsApp'))
  // FUNIL NOUTRO NUMERO. Sem esta linha, trocar de numero no meio do funil deixava todos os botoes
  // cinzas sem nenhuma explicacao: o vendedor le como painel travado.
  const noutros = rodandoAgora().filter((j) => j.nk && estadoWa.nk && j.nk !== estadoWa.nk)
  if (noutros.length) $('rod').title = noutros.length > 1
    ? 'Tem funil rodando em outros ' + noutros.length + ' números'
    : 'O funil está rodando em outro número'
  mostraParar()
  // Só redesenha quando o botão de enviar muda de estado: redesenhar a cada pulso apagaria a
  // seleção de texto e piscaria a lista.
  const agora = podeEnviar()
  // REDESENHAR COM A ABA PEDIDOS ABERTA APAGA O QUE O VENDEDOR ESTÁ DIGITANDO. O formulário guarda
  // o valor em `ped` a cada tecla, mas o redesenho recria os campos e leva junto o cursor e a
  // seleção. Como ali não existe botão de enviar pra habilitar, não há nada a redesenhar mesmo.
  if (agora !== podiaEnviar) { podiaEnviar = agora; if (aba !== 'pedidos' && !editor) desenha() }
  // TROCOU DE CONVERSA. Com o formulario ABERTO, o pedido continua sendo do lead congelado e nada
  // aqui o toca: o que acontece e que o rascunho e gravado sozinho, pra o trabalho nao se perder se
  // ele nao voltar. Sem formulario aberto, a previa do proximo pedido acompanha a conversa.
  if (estadoWa.phone !== fonePreenchido) {
    fonePreenchido = estadoWa.phone || ''
    // Trocou de lead: as marcas do anterior saem da tela NA HORA e a lista nova e buscada. Deixar a
    // antiga aparecendo enquanto a leitura volta faria o vendedor achar que ja mandou o funil.
    funisFeitos = {}; funisFone = ''; funilArmado = ''
    if (fonePreenchido) puxaFunisFeitos(fonePreenchido)
    if (pedTipo) { rascunhoSozinho() } else { preenchePed() }
    if (aba === 'pedidos') desenha()
  }
  // O MODO COBRANCA (31/10/2026): vem em todo estado da conversa. Mudou, troca a aba e o roteiro.
  if (!!estadoWa.cobranca !== cobModo) aplicaModo(!!estadoWa.cobranca)
  if (cobModo) {
    const f = String(estadoWa.phone || '').replace(/\D/g, '')
    if (f !== cob.fone) puxaCob(f, false)
    else if (f && aba === 'pedidos' && Date.now() - cob.em > 30000 && !digitandoNaFicha()) puxaCob(f, true)
    if (aba === 'pedidos' && cobListaNaTela) {
      if (String(estadoWa.nk || '') !== cobListaNk) desenha()
      if (Date.now() - cobL.em > 60000) puxaListaCob(true)
    }
  }
  // a aba Automacoes aberta se atualiza de 30 em 30 s (o "hoje" e os ultimos envios andam sozinhos)
  if ((cobModo || souDir) && aba === 'auto' && Date.now() - auto.em > 30000 && !auto.carregando && !auto.salvando && !auto.edita) puxaAuto(true)
  // Roteiro vazio: tenta de novo de vez em quando (o login pode ter acontecido depois do boot).
  if (roteiroVazio() && Date.now() - ultimaTentativa > 15000) { ultimaTentativa = Date.now(); pegaRoteiro() }
  // E DE MINUTO EM MINUTO MESMO CHEIO (05/11/2026): o item que um colega criou "pra todos", ou o que
  // esta pessoa criou noutra janela destacada, aparece sem fechar o app. A copia vem do processo
  // principal (que rele do servidor de 2 em 2 min), e so redesenha se mudou alguma coisa.
  else if (!editor && Date.now() - ultimaTentativa > 60000) { ultimaTentativa = Date.now(); pegaRoteiro() }
  // A LISTA DE RASCUNHO TAMBEM SE ATUALIZA SOZINHA (18/10/2026, de 20 em 20 s). Ate aqui ela era
  // lida UMA vez, no boot do modulo, e cada janela destacada tem o proprio painel: rascunho gravado
  // numa janela nao aparecia na outra, e painel que subiu antes do login ficava com a lista vazia
  // pra sempre. So redesenha se a aba estiver aberta e a lista tiver MUDADO, pra nao piscar nem
  // apagar o que ele esta digitando.
  if (Date.now() - ultimaListaRasc > 20000) {
    ultimaListaRasc = Date.now()
    const antes = rascunhos.map((x) => String(x.id) + ':' + String(x.mexido || '')).join(',')
    await pegaRascunhos()
    const depois = rascunhos.map((x) => String(x.id) + ':' + String(x.mexido || '')).join(',')
    if (antes !== depois && aba === 'pedidos' && !pedTipo) desenha()
  }
  await atualizaLead()
}

for (const b of document.querySelectorAll('.aba')) b.onclick = () => vaiPara(b.dataset.aba)
$('busca').oninput = (e) => { filtro = String(e.target.value || '').toLowerCase().trim(); desenha() }
$('fav-filtro').onclick = () => { soFavs = !soFavs; desenha() }

// O PAINEL CARREGA ANTES DO LOGIN. A janela dele sobe junto com o app, e nessa hora pode nao
// haver token ainda: o roteiro volta vazio e, sem tentar de novo, o vendedor ficaria com Respostas
// e Funis em branco pra sempre, mesmo depois de entrar. Por isso insiste enquanto estiver vazio.
let buscandoRoteiro = false
let assinaturaRoteiro = ''
async function pegaRoteiro(forcar) {
  if (buscandoRoteiro && !forcar) return
  buscandoRoteiro = true
  try {
    const r = await window.swp.roteiro(!!forcar)
    if (r && r.ok) {
      roteiro = { messages: r.messages || [], sequences: r.sequences || [], media: r.media || [], mediaBase: r.mediaBase || '' }
      ocultos = new Set(Array.isArray(r.ocultos) ? r.ocultos.map(String) : [])
      const go = (r.grupos && typeof r.grupos === 'object') ? r.grupos : {}
      gruposOrdem = { itens: Array.isArray(go.itens) ? go.itens.map(String) : [], funis: Array.isArray(go.funis) ? go.funis.map(String) : [] }
      // SO O APP NOVO CRIA E ESCONDE: o preload precisa ter as quatro funcoes, e no "ver como" da
      // direcao (organiza: false) a tela e so de leitura.
      podeOrganizar = r.organiza !== false && typeof window.swp.salvaItem === 'function'
        && typeof window.swp.ocultar === 'function' && typeof window.swp.sobeMidia === 'function'
      if (!podeOrganizar) { organiza = false; editor = null }
      // A RELEITURA DE MINUTO EM MINUTO so redesenha se algo mudou: redesenhar a toa fecha a previa
      // de audio que o vendedor esta ouvindo.
      const sig = JSON.stringify([r.messages, r.sequences, r.media, r.ocultos, gruposOrdem, podeOrganizar])
      // Com um nome de grupo aberto pra editar, a releitura nao redesenha (levaria o que ele digitou).
      if (sig !== assinaturaRoteiro && !renomeando) { assinaturaRoteiro = sig; desenha() }
    }
  } catch (_) { /* tenta de novo no próximo pulso */ } finally { buscandoRoteiro = false }
}
const roteiroVazio = () => !(roteiro.messages || []).length && !(roteiro.sequences || []).length && !(roteiro.media || []).length
pegaRoteiro().then(desenha)
// Os rascunhos entram no selo da aba sem o vendedor precisar abrir ela. Falha em silencio: sem
// rascunho a aba continua cadastrando normalmente.
pegaRascunhos().then(() => { if (aba === 'pedidos') desenha() })
// O processo principal AVISA quando um disparo comeca ou termina, entao a tela nao precisa ficar
// perguntando. A leitura de boot existe pro caso de o painel abrir com um funil ja rodando.


// O apelido existe pro MODO FOTO congelar a tela: sem isso o pulso sobrescreve o exemplo
// 1,5 s depois e a foto sai sempre com o estado vazio.
window.__swPulso = setInterval(pulso, 1500)
pulso()
