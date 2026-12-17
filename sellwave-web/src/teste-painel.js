// TESTE DO PAINEL do Sellwave Web (aba Pedidos e pilha de disparos).
//
// Abre o painel.html DE VERDADE num Electron sem janela, com um preload falso no lugar do processo
// principal, clica, digita e confere o que saiu. Nao e teste de funcao: e a tela.
//
// POR QUE ISTO EXISTE: ja houve versao deste projeto em que uma funcao chamava a si mesma e NENHUM
// dialogo abria, com a tela em branco e nada no console. Conferir que "o arquivo tem a funcao" nao
// pega isso; abrir a tela e clicar pega.
//
// Roda:
//   npm run teste-painel
// (ou, na mao: env -u ELECTRON_RUN_AS_NODE npx electron src/teste-painel.js)

// ELECTRON_RUN_AS_NODE LIGADO = o binario vira Node puro, `require('electron')` devolve so um
// caminho e `app` vem undefined. O erro que sai disso nao explica nada.
if (process.env.ELECTRON_RUN_AS_NODE) {
  console.log('ELECTRON_RUN_AS_NODE esta ligado: este teste precisa do Electron de verdade.')
  console.log('Rode assim:  env -u ELECTRON_RUN_AS_NODE npx electron src/teste-painel.js')
  process.exit(2)
}

const { app, BrowserWindow, session } = require('electron')
const path = require('path')

// PASTA DE DADOS SEPARADA. O app fixa a pasta em %APPDATA%/sellwave-web, que e onde moram as
// sessoes pareadas de verdade; sem trocar aqui, o teste escreve dentro delas e ainda esbarra na
// trava de instancia unica quando o app esta aberto. Mesma guarda que o SW_SMOKE usa.
app.setPath('userData', path.join(app.getPath('appData'), 'sellwave-web-teste'))

const PROJ = path.join(__dirname, '..')
const PRELOAD = path.join(__dirname, 'teste-painel-preload.js')

let ok = 0
const falhas = []
const conta = (nome, certo, detalhe) => {
  if (certo) { ok += 1; console.log('  ok    ' + nome) }
  else { falhas.push(nome); console.log('  ERRO  ' + nome + (detalhe ? '   -> ' + detalhe : '')) }
}

let ponto = 'antes do whenReady'
// O TETO SUBIU PRA 120s EM 26/10/2026: o teste do respiro entre funis espera 14 segundos de
// relogio de proposito (ele CRONOMETRA a pausa de 10s, nao le o codigo). Sem subir o teto, o
// suite inteiro morria no meio e os testes seguintes nem rodavam.
// E PRA 180s EM 31/10/2026: a versao de cobrador ganhou dois blocos (painel e casca) e o suite ja
// passava de 105s sem eles.
// 240 s desde 20/11/2026: o bloco da espera depois de conectar soma uns 6 s, e o teste ja beirava os 180.
setTimeout(() => { console.log('ESTOUROU O TEMPO (240s). Ultimo ponto: ' + ponto); app.exit(1) }, 240000)
process.on('unhandledRejection', (e) => { console.log('PROMESSA SOLTA em ' + ponto + ': ' + (e && e.message)); app.exit(1) })

app.whenReady().then(async () => {
  // O ESQUEMA swmedia PRECISA DE DONO AQUI, mesmo que devolva 404.
  //
  // O QUE ACONTECIA (17/10/2026, achado pela sessao e0): o teste carrega o painel.html numa janela
  // escondida na sessao PADRAO, e o app de verdade registra o `swmedia://` na `persist:sw-painel`.
  // Sem dono na padrao, a previa de documento - que e um `<iframe src="swmedia://...">`, ou seja uma
  // NAVEGACAO, nao um carregamento de imagem - era entregue pro Windows, e o Windows abria o dialogo
  // "Obter um aplicativo para abrir este 'swmedia' link" NA TELA DO BRUNO, com a janela do teste
  // escondida. Img, video e audio falham calados; o iframe e o unico que escapa pro sistema.
  //
  // 404 e de proposito: o teste da previa de documento confere papel e tinta no elemento (ver
  // teste-midia, que roda na particao de verdade). Aqui so e preciso que o esquema tenha dono.
  session.defaultSession.protocol.handle('swmedia', () => new Response('', { status: 404 }))

  const win = new BrowserWindow({
    show: false, width: 300, height: 1000,
    webPreferences: { preload: PRELOAD, sandbox: false, contextIsolation: true },
  })
  const erros = []
  win.webContents.on('console-message', (ev) => {
    if (ev && (ev.level === 'error' || ev.level === 'warning')) erros.push(String(ev.message || ''))
  })
  win.webContents.on('did-fail-load', (_e, cod, desc) => console.log('[!] nao carregou: ' + cod + ' ' + desc))

  ponto = 'loadFile'
  await win.loadFile(path.join(PROJ, 'src/ui/painel.html'))
  ponto = 'pos-load'

  const js = (c) => win.webContents.executeJavaScript(c, true)
  const espera = (ms) => new Promise((r) => setTimeout(r, ms))
  const set = (k, v) => js('(() => { const e = document.querySelector("[data-k=' + k + ']");'
    + ' e.value = ' + JSON.stringify(v) + '; e.dispatchEvent(new Event("input")); })()')
  const clica = (sel) => js('(() => { const e = document.querySelector(' + JSON.stringify(sel) + '); if (e) e.click(); return !!e })()')

  console.log('TESTE DO PAINEL\n')
  await espera(2200)                      // o pulso de 1,5s preenche lead e estado

  // ── a aba ──────────────────────────────────────────────────────────────────────────────────
  const abas = await js('[...document.querySelectorAll(".aba")].map(b => b.dataset.aba).join(",")')
  conta('as tres abas existem', abas === 'itens,funis,pedidos,auto', abas)
  conta('a aba Automacoes fica escondida fora da versao de cobrador', await js('document.getElementById("aba-auto").hidden === true && getComputedStyle(document.getElementById("aba-auto")).display === "none"'))

  // ══ A PREVIA MOSTRA A MIDIA, NAO O ROTULO DELA ════════════════════════════════════════════
  //
  // Achado do Bruno em 16/10: clicar num video, numa foto ou num documento abria sempre o MESMO
  // balao de texto, escrito "[imagem] Formula". A previa existe pra ele conferir o que vai
  // disparar ANTES de disparar; mostrando so o rotulo, ela nao servia pra nada.
  //
  // A midia vem por `swmedia://`, um esquema que o processo principal resolve (ver main.js). O
  // teste confere o ENDERECO e o ELEMENTO, que e o que a pagina controla - buscar o arquivo de
  // verdade e trabalho do processo principal e nao roda aqui.
  const previa = async (id) => {
    await clica('[data-abre="item:' + id + '"]')
    await espera(220)
    return js('(() => { const b = document.querySelector(".prev-balao"); if (!b) return null;'
      + ' const m = b.querySelector("img,video,audio");'
      + ' return { classe: b.className, tag: m ? m.tagName.toLowerCase() : "",'
      + ' src: m ? m.getAttribute("src") : "", controles: m ? m.hasAttribute("controls") : false,'
      + ' doc: !!b.querySelector("[data-abredoc]"), docTxt: (b.querySelector("[data-abredoc] span")||{}).textContent || "",'
      + ' cap: (b.querySelector(".prev-cap")||{}).textContent || "", txt: b.textContent } })()')
  }

  const pImg = await previa('i1')
  conta('a previa da imagem desenha um <img>', pImg && pImg.tag === 'img', JSON.stringify(pImg))
  conta('apontando pro esquema que o app resolve', pImg && pImg.src === 'swmedia://arq/m%2Faaa111.png', pImg && pImg.src)
  conta('e a legenda vem junto, embaixo da imagem', pImg && /olha a formula/.test(pImg.cap), pImg && pImg.cap)
  conta('e NAO escreve mais "[imagem] ..." no lugar da foto', pImg && !/\[imagem\]/.test(pImg.txt), pImg && pImg.txt.slice(0, 60))

  const pVid = await previa('v1')
  conta('a previa do video desenha um <video>', pVid && pVid.tag === 'video', JSON.stringify(pVid))
  conta('com controles, pra ele dar play e arrastar', pVid && pVid.controles === true)
  conta('no endereco do esquema proprio', pVid && pVid.src === 'swmedia://arq/m%2Fbbb222.mp4', pVid && pVid.src)

  const pAud = await previa('a1')
  conta('o audio continua tocavel', pAud && pAud.tag === 'audio' && pAud.controles === true, JSON.stringify(pAud))

  // O DOCUMENTO NAO ABRE DENTRO DO PAINEL de proposito: PDF embutido pediria visualizador e mais um
  // furo na CSP. Ele mostra o nome e abre no programa do Windows.
  const pDoc = await previa('d1')
  conta('o documento mostra o nome num botao', pDoc && pDoc.doc === true && /Certificado Anvisa/.test(pDoc.docTxt), JSON.stringify(pDoc))
  await js('(() => { const b = document.querySelector("[data-abredoc]"); if (b) b.click() })()')
  await espera(220)
  const abriu = await js('JSON.stringify((window.__ver()).filter(c => c.nome === "abrirMidia").map(c => c.args[0]))')
  conta('e clicar nele manda o app abrir o arquivo', /ddd444\.pdf/.test(abriu), abriu)

  // O COPIAR DA PREVIA (12/12/2026, pedido do Bruno): os quadradinhos do lado do "agora" copiam o
  // texto do ROTEIRO (com os simbolos do WhatsApp), a legenda na midia, e somem onde nao ha texto.
  const copias = () => js('JSON.stringify((window.__ver()).filter(c => c.nome === "copiar").map(c => c.args[0]))')
  const pTxt = await previa('m1')
  const rod = await js('(() => { const r = document.querySelector(".prev-balao .prev-rodape"); if (!r) return null; const b = r.querySelector(".prev-copia"), h = r.querySelector(".prev-hora"); if (!b || !h) return null; const rb = b.getBoundingClientRect(), rh = h.getBoundingClientRect(); return { ao_lado: rb.right <= rh.left + 1 && Math.abs((rb.top + rb.bottom) / 2 - (rh.top + rh.bottom) / 2) < 4, tam: Math.round(rb.width), svg: !!b.querySelector("svg"), txt: b.textContent.trim() } })()')
  conta('a previa da mensagem tem o copiar do lado do "agora"', pTxt && /agora/.test(pTxt.txt) && rod && rod.ao_lado && rod.svg && rod.txt === '' && rod.tam <= 20, JSON.stringify(rod))
  await js('document.querySelector(".prev-balao .prev-copia").click()')
  await espera(150)
  const c1 = await copias()
  conta('e clicar nele copia a mensagem do roteiro', /"Bom dia!"/.test(c1), c1)
  conta('o icone vira check depois de copiar', await js('!!document.querySelector(".prev-copia.ok")'))
  await previa('i1')
  await js('document.querySelector(".prev-balao .prev-copia").click()')
  await espera(150)
  const c2 = await copias()
  conta('na foto ele copia a legenda', /"olha a formula"/.test(c2), c2)
  await previa('a1')
  conta('no audio sem legenda o copiar nem aparece', await js('!!document.querySelector(".prev-balao") && !document.querySelector(".prev-copia")'))

  // A CSP TEM QUE DEIXAR, E SO ELE. Se alguem apertar a politica de novo, a midia volta a nao
  // aparecer - e o sintoma (balao de texto no lugar da foto) nao parece um problema de CSP.
  const csp = await js('(document.querySelector("meta[http-equiv=\'Content-Security-Policy\']")||{}).content || ""')
  conta('a CSP aceita swmedia em img e media', /img-src[^;]*swmedia:/.test(csp) && /media-src[^;]*swmedia:/.test(csp), csp)
  conta('e continua sem deixar a pagina falar com a rede',
    /default-src 'none'/.test(csp) && !/connect-src/.test(csp) && !/https?:/.test(csp), csp)

  await clica('[data-abre="item:d1"]')   // fecha a previa antes de seguir
  await espera(200)

  const selo = await js('({ escondido: $("selo-pedidos").hidden, txt: $("selo-pedidos").textContent })')
  conta('o selo conta os rascunhos do servidor', selo.escondido === false && selo.txt === '1', JSON.stringify(selo))

  // O BOTAO DE PEDIDO NAO EXISTE MAIS no bloco do cliente (ele mandou tirar em 16/10).
  const semBotao = await js('!document.getElementById("lead-cad")')
  conta('o bloco do cliente NAO tem botao de pedido', semBotao)

  // ── passo 1: tipo de pagamento ─────────────────────────────────────────────────────────────
  await clica('[data-aba=pedidos]')
  await espera(250)
  const tipos = await js('[...document.querySelectorAll("[data-tipo]")].map(b => b.dataset.tipo + ":" + b.querySelector(".t1").textContent).join(" | ")')
  conta('abre escolhendo o tipo de pagamento, como na dash',
    /entrega:Pagamento na Entrega/.test(tipos) && /antecipado:Pagamento Antecipado/.test(tipos), tipos)
  const semCampo = await js('document.querySelectorAll("#corpo [data-k]").length')
  conta('nenhum campo aparece antes de escolher o tipo', semCampo === 0, String(semCampo))
  const cartao = await js('(() => { const c = document.querySelector(".tipo-cx"); const t1 = c.querySelector(".t1").getBoundingClientRect(); const t2 = c.querySelector(".t2").getBoundingClientRect(); return { h: Math.round(c.getBoundingClientRect().height), abaixo: t2.top >= t1.bottom } })()')
  conta('o subtitulo fica EMBAIXO do titulo', cartao.abaixo === true, JSON.stringify(cartao))
  conta('os cartoes sao grandes', cartao.h >= 110, String(cartao.h))

  // ── passo 2: o formulario em blocos ────────────────────────────────────────────────────────
  await clica('[data-tipo=entrega]')
  await espera(400)
  const blocos = await js('[...document.querySelectorAll("#corpo .bloco h3")].map(h => h.textContent.trim()).join(" | ")')
  conta('os tres blocos, na ordem da dash',
    blocos === 'Dados do Cliente | Endereço | Tratamento e Anexo', blocos)
  const cores = await js('[...document.querySelectorAll("#corpo .bloco")].map(b => b.style.getPropertyValue("--bc")).join(",")')
  conta('cada bloco tem a sua cor, nao cinza', cores === '#3b82f6,#f59e0b,#00a884', cores)
  const sub = await js('(() => { const c = document.querySelector(".dono-ped"); return c ? c.textContent.trim() : "" })()')
  conta('o formulario diz de quem e o pedido', /99598-3293/.test(sub), sub)

  const campos = await js('[...document.querySelectorAll("#corpo [data-k]")].map(e => e.dataset.k).join(",")')
  const ESPERADOS = ['cpf', 'nome', 'wa', 'cep', 'end', 'num', 'bairro', 'comp', 'cidade', 'uf', 'obs']
  conta('todos os campos desenharam', ESPERADOS.every((k) => campos.split(',').includes(k)), campos)

  const pre = await js('({ wa: document.querySelector("[data-k=wa]").value, nome: document.querySelector("[data-k=nome]").value })')
  conta('o numero da conversa entra sozinho', pre.wa === '(19) 99598-3293', pre.wa)
  // O CAMPO NOME NASCE VAZIO, E ISSO E A REGRA (16/10/2026, decisao do Bruno). O que a gente tinha
  // pra preencher era o TITULO DA CONVERSA, que nao e nome: pra quem nao esta na agenda ele e o
  // telefone, e num estado intermediario e a propria interface ("clique para mostrar os dados do
  // contato"). Os dois casos chegaram no pedido dele. Vazio custa uma digitacao; lixo custa o nome
  // errado na etiqueta e na cobranca.
  conta('o campo nome nasce VAZIO, nunca com o titulo da conversa', pre.nome === '', JSON.stringify(pre.nome))
  // E o vendedor digita, que e o fluxo de verdade daqui pra frente.
  await js('(() => { const e = document.querySelector("[data-k=nome]"); e.value = "Cliente de Teste"; e.dispatchEvent(new Event("input")) })()')

  // ── tratamento vem de LISTA, nunca digitado ────────────────────────────────────────────────
  const opts = await js('[...document.querySelectorAll("[data-op=trat]")].map(o => o.textContent).join(" | ")')
  conta('o tratamento vem do catalogo, com preco', /Produto A - 3 MesesR\$ 397,00/.test(opts.replace(/\s+/g, '')) || /Produto A - 3 Meses/.test(opts), opts)
  // NENHUM <select> na tela: o option nativo do Windows ignora o tema e sai branco.
  const nenhumSelect = await js('document.querySelectorAll("#corpo select").length')
  conta('nao usa <select>, que no Windows sai branco', nenhumSelect === 0, String(nenhumSelect))

  await clica('[data-op=trat][data-v=k3]')
  await espera(300)
  const total = await js('(document.querySelector(".total .v")||{}).textContent || ""')
  conta('o total acompanha o tratamento escolhido', /397,00/.test(total), total)

  // ══ PARIDADE COM O NOVO PEDIDO DA DASH (16/10/2026) ═══════════════════════════════════════
  //
  // Pedido dele: "todas as funcionalidades que a gente tem hoje na area de novo pedido da dash
  // funcionem la no aplicativo tambem, porque nao esta funcionando corretamente". Eram quatro
  // coisas: mascara enquanto digita, busca de CEP preenchendo o endereco, prazo de entrega com as
  // tres formas de mandar, e venda futura com calendario.

  // ── MASCARA A CADA TECLA, nao so com o campo completo ──────────────────────────────────────
  const digitando = async (k, texto) => {
    await js('(() => { const e = document.querySelector("[data-k=" + ' + JSON.stringify(JSON.stringify(k)) + ' + "]"); e.value = ""; })()')
    const saida = []
    for (const c of texto) {
      await js('(() => { const e = document.querySelector("[data-k=' + k + ']"); e.value = e.value + ' + JSON.stringify(c) + '; e.dispatchEvent(new Event("input")); })()')
      saida.push(await js('document.querySelector("[data-k=' + k + ']").value'))
    }
    return saida
  }
  const cpfPassos = await digitando('cpf', '52998224725')
  conta('o CPF vai se formatando enquanto digita',
    cpfPassos[2] === '529' && cpfPassos[3] === '529.9' && cpfPassos[8] === '529.982.247' && cpfPassos[10] === '529.982.247-25',
    JSON.stringify([cpfPassos[2], cpfPassos[3], cpfPassos[8], cpfPassos[10]]))
  const telPassos = await digitando('wa', '19995983293')
  // OS PASSOS SAO OS DA DASH, conferidos contra o maskTel dela digito a digito. O corte muda com o
  // tamanho de proposito: com 8 digitos depois do DDD ele desenha "(19) 9959-8329", que e como um
  // numero ANTIGO sem o 9 tem que aparecer; so no nono digito vira "(19) 99598-3293".
  conta('o WhatsApp tambem, com DDD e o 9',
    telPassos[1] === '(19' && telPassos[6] === '(19) 9959-8' && telPassos[10] === '(19) 99598-3293',
    JSON.stringify([telPassos[1], telPassos[6], telPassos[10]]))
  // APAGAR NO MEIO nao pode embaralhar: e o caso que fazia a mascara ser adiada ate o fim.
  // APAGAR NO MEIO nao pode embaralhar. Com 10 digitos o desenho volta pro corte de 8 (de novo:
  // igual a dash), entao o esperado e "(19) 9959-8329" e NAO o texto cru que ficou no campo.
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.value = "(19) 99598-329"; e.dispatchEvent(new Event("input")); })()')
  conta('apagar um digito nao embaralha o resto',
    (await js('document.querySelector("[data-k=wa]").value')) === '(19) 9959-8329',
    await js('document.querySelector("[data-k=wa]").value'))

  // TELEFONE SEM O 9 avisa na hora, em vez de so na recusa do Aceitar.
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.value = "1933334444"; e.dispatchEvent(new Event("input")); })()')
  await espera(200)
  const semNove = await js('({ dica: (document.querySelector(".dica-campo")||{}).textContent || "" })')
  conta('celular sem o 9 avisa no proprio campo', /9 depois do DDD|Faltam/.test(semNove.dica), JSON.stringify(semNove))
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.value = "19995983293"; e.dispatchEvent(new Event("input")); })()')
  await espera(150)

  // ── O CURSOR NAO PODE SAIR DO CAMPO ────────────────────────────────────────────────────────
  //
  // O BUG QUE ISTO PRENDE (17/10/2026): "toda vez que eu digitava um digito, ele me cortava e nao
  // me deixava digitar o proximo; eu tinha que clicar no campo de novo". Todo desenha() troca o
  // innerHTML inteiro e mata o elemento que tinha o foco. No CEP isso era fatal: ele nunca chegava
  // nos oito digitos, entao a busca nunca disparava - e o sintoma que ele viu foi "nao puxa o
  // endereco", que e o DEPOIS do defeito, nao o defeito.
  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = ""; e.dispatchEvent(new Event("input")); e.focus(); })()')
  await espera(150)
  const focoPorDigito = []
  for (const c of '88504411') {
    await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = e.value + ' + JSON.stringify(c) + '; e.dispatchEvent(new Event("input")); })()')
    await espera(90)
    focoPorDigito.push(await js('((document.activeElement||{}).dataset||{}).k || "-"'))
  }
  // Os SETE primeiros ficam no CEP; o OITAVO leva o cursor pro numero de proposito, porque a busca
  // disparou e o numero e o proximo campo que sobra pra ele digitar (igual a dash e a Five).
  conta('o cursor fica no CEP a cada digito, sem precisar clicar de novo',
    focoPorDigito.slice(0, 7).every((k) => k === 'cep'), JSON.stringify(focoPorDigito))
  conta('e so no oitavo ele vai pro numero, porque a busca ja preencheu o resto',
    focoPorDigito[7] === 'num', JSON.stringify(focoPorDigito))
  await espera(500)
  const depoisDeDigitar = await js('(document.querySelector("[data-k=end]")||{}).value || ""')
  conta('e por isso a busca dispara e preenche o endereco', depoisDeDigitar === 'Rua Curitiba', depoisDeDigitar)

  // CEP PELA METADE NAO CHUTA ESTADO: ele digitou "2" e a tela prometia "estimativa pra RJ".
  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = "2"; e.dispatchEvent(new Event("input")); })()')
  await espera(300)
  conta('com o CEP pela metade, o prazo nao aparece chutando estado',
    (await js('!document.querySelector(".prazo")')) === true,
    await js('(document.querySelector(".prazo")||{}).textContent || "(sem prazo)"'))

  // ── A BUSCA DE CEP ─────────────────────────────────────────────────────────────────────────
  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = "88504411"; e.dispatchEvent(new Event("input")); })()')
  await espera(500)
  const dep = await js('(() => { const v = (k) => (document.querySelector("[data-k=" + k + "]")||{}).value || "";'
    + ' const tr = (k) => { const e = document.querySelector("[data-k=" + k + "]"); return !!(e && e.hasAttribute("readonly")) };'
    + ' return { end: v("end"), bairro: v("bairro"), cidade: v("cidade"), uf: v("uf"), cep: v("cep"),'
    + ' travou: tr("end") && tr("bairro") && tr("cidade") && tr("uf"), numLivre: !tr("num"),'
    + ' foco: (document.activeElement||{}).dataset ? (document.activeElement.dataset.k || "") : "",'
    + ' cadeados: document.querySelectorAll(".form label .cad").length } })()')
  conta('o CEP de 8 digitos preenche rua, bairro, cidade e UF',
    dep.end === 'Rua Curitiba' && dep.bairro === 'Santa Helena' && dep.cidade === 'Lages' && dep.uf === 'SC', JSON.stringify(dep))
  conta('e mascara o proprio CEP', dep.cep === '88504-411', dep.cep)
  conta('o que veio da busca fica travado, com cadeado', dep.travou === true && dep.cadeados >= 4, JSON.stringify(dep))
  conta('o numero continua livre, que e o que falta digitar', dep.numLivre === true)
  conta('e o cursor vai pro numero sozinho', dep.foco === 'num', dep.foco)

  // ── ONDE CADA CAMPO DO ENDERECO FICA ────────────────────────────────────
  //
  // Pedido do Bruno em 17/10/2026, depois de usar: "geralmente o pessoal coloca um complemento
  // grande, por exemplo: na esquina atras da igreja, perto do salao de beleza. E um complemento
  // grande e aquele espacinho e muito pequeno. No lugar do complemento coloca a cidade, e no lugar
  // da cidade o complemento". O complemento estava na metade de uma linha dividida e a cidade no
  // espaco largo: os dois trocados, porque a cidade quase sempre e uma palavra so.
  const ordemEnd = await js('[...document.querySelectorAll(".bloco [data-k]")].map(e => e.dataset.k).join(",")')
  conta('o complemento desce pro espaco largo e a cidade sobe pro lado do bairro',
    /cep,end,num,bairro,cidade,comp,uf/.test(ordemEnd), ordemEnd)
  const larguras = await js('(() => { const w = (k) => Math.round(document.querySelector("[data-k=" + k + "]").getBoundingClientRect().width);'
    + ' return { comp: w("comp"), cidade: w("cidade"), uf: w("uf") } })()')
  conta('e o complemento fica mais largo que a cidade, que e o ponto do pedido',
    larguras.comp > larguras.cidade && larguras.uf < larguras.cidade, JSON.stringify(larguras))

  // A CAIXA DO COMPLEMENTO CRESCE COM O TEXTO e volta a encolher quando ele apaga.
  const alturas = await js('(() => { const e = document.querySelector("[data-k=comp]");'
    + ' const h = () => Math.round(e.getBoundingClientRect().height);'
    + ' const vazia = h();'
    + ' e.value = "Na esquina atras da igreja matriz, perto do salao de beleza da dona Cida, portao verde"; e.dispatchEvent(new Event("input"));'
    + ' const cheia = h();'
    + ' e.value = "Ap 12"; e.dispatchEvent(new Event("input"));'
    + ' const curta = h();'
    + ' return { vazia, cheia, curta, eTextarea: e.tagName === "TEXTAREA" } })()')
  conta('o complemento e caixa de texto, nao campo de uma linha', alturas.eTextarea === true, JSON.stringify(alturas))
  conta('ela cresce conforme ele digita', alturas.cheia > alturas.vazia + 8, JSON.stringify(alturas))
  conta('e volta a encolher quando ele apaga', alturas.curta <= alturas.vazia + 2, JSON.stringify(alturas))

  // ENTER NAO QUEBRA LINHA: endereco com quebra vira etiqueta torta na transportadora.
  const semQuebra = await js('(() => { const e = document.querySelector("[data-k=comp]");'
    + ' const ev = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });'
    + ' const foiBarrado = !e.dispatchEvent(ev); return foiBarrado })()')
  conta('Enter no complemento nao quebra linha', semQuebra === true, String(semQuebra))

  // ── O PRAZO E AS TRES FORMAS DE MANDAR ─────────────────────────────────────────────────────
  const prazo = await js('(() => { const p = document.querySelector(".prazo"); if (!p) return null;'
    + ' return { txt: p.textContent.replace(/\\s+/g, " ").trim(),'
    + ' ops: [...p.querySelectorAll("[data-transp]")].map(b => b.dataset.transp).join(","),'
    + ' on: (p.querySelector("[data-transp].on")||{}).dataset.transp } })()')
  conta('aparece o prazo de entrega pra UF do endereco', prazo && /Chega em 4 dias úteis/.test(prazo.txt), prazo && prazo.txt)
  conta('com as tres formas de mandar', prazo && prazo.ops === 'five,correios,correios_retirada', prazo && prazo.ops)
  conta('e a transportadora vem marcada por padrao', prazo && prazo.on === 'five', prazo && prazo.on)
  // Correios no endereco sao 2 dias a mais; a retirada, 1. Trocar MUDA o prazo que ele promete.
  await clica('[data-transp=correios]')
  await espera(250)
  const prazo2 = await js('(document.querySelector(".prazo")||{}).textContent || ""')
  conta('trocar pra Correios muda o prazo na hora', /Chega em 6 dias úteis/.test(prazo2.replace(/\s+/g, ' ')), prazo2.replace(/\s+/g, ' ').slice(0, 60))
  await clica('[data-transp=five]')
  await espera(200)

  // CEP QUE NAO EXISTE avisa e nao deixa cadastrar.
  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = "12345678"; e.dispatchEvent(new Event("input")); })()')
  await espera(450)
  const ruim = await js('({ dica: (document.querySelector(".dica-campo")||{}).textContent || "",'
    + ' limpou: (document.querySelector("[data-k=end]")||{}).value || "" })')
  conta('CEP que nenhuma base acha avisa no campo', /não encontrado/.test(ruim.dica), JSON.stringify(ruim))
  conta('e o endereco do CEP anterior e apagado, nao fica embaixo do CEP novo', ruim.limpou === '', JSON.stringify(ruim))
  // CEP QUE AS BASES NAO TEM ENDERECO: tem que dizer OUTRA coisa. CEP terminado em 000 e o geral da
  // cidade e NENHUMA das tres bases tem endereco pra ele (medido em 17/10/2026), entao isto acontece
  // todo dia: chamar de invalido pararia o pedido por nada, e oferecer "tentar de novo" seria mentir.
  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = "01000000"; e.dispatchEvent(new Event("input")); })()')
  await espera(450)
  const semBase = await js('({ dica: (document.querySelector(".dica-campo")||{}).textContent || "",'
    + ' aviso: !!document.querySelector(".cep-sinal.aviso"), again: !!document.querySelector("#pd-cepagain"),'
    + ' travou: !!(document.querySelector("[data-k=end]")||{}).hasAttribute && document.querySelector("[data-k=end]").hasAttribute("readonly") })')
  conta('CEP sem endereco nas bases manda digitar na mao', /bases não têm o endereço/.test(semBase.dica), JSON.stringify(semBase))
  conta('com aviso ambar, nao com vermelho de erro', semBase.aviso === true, JSON.stringify(semBase))
  conta('sem oferecer "tentar de novo", que nao resolveria', semBase.again === false, JSON.stringify(semBase))
  conta('e sem travar campo nenhum: ele precisa digitar os quatro', semBase.travou === false, JSON.stringify(semBase))

  // CONSULTA QUE NAO RESPONDEU: a terceira situacao, e a unica em que "tentar de novo" faz sentido.
  //
  // O BUG QUE ISTO PRENDE (17/10/2026): a busca saia por `net.fetch`, que usa a sessao padrao do
  // Electron - e a sessao padrao deste app esta num buraco negro de proxy de proposito. As tres
  // bases morriam em ERR_PROXY, e a tela nao dizia NADA: o Bruno digitava os oito digitos e ficava
  // olhando um campo girando. Ver tambem o teste-cep, que roda o codigo de verdade contra as bases.
  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = "99000000"; e.dispatchEvent(new Event("input")); })()')
  await espera(450)
  const falhou = await js('({ dica: (document.querySelector(".dica-campo")||{}).textContent || "",'
    + ' aviso: !!document.querySelector(".cep-sinal.aviso"), again: !!document.querySelector("#pd-cepagain"),'
    + ' girando: !!document.querySelector(".cep-sinal.gira") })')
  conta('consulta que nao respondeu AVISA, em vez de girar pra sempre',
    /Não deu pra consultar/.test(falhou.dica) && falhou.girando === false, JSON.stringify(falhou))
  conta('e oferece tentar de novo', falhou.again === true, JSON.stringify(falhou))
  await clica('#pd-cepagain')
  await espera(400)
  const tentou = await js('(window.__ver()).filter(c => c.nome === "cep" && String(c.args[0]).replace(/\\D/g,"") === "99000000").length')
  conta('o tentar de novo consulta de novo, sem redigitar o CEP', tentou >= 2, String(tentou))

  // ── A REGRA DO CEARA ─────────────────────────────────────────────────
  // A TRANSPORTADORA NAO ATENDE O CEARA (regra do Bruno de 14/10/2026, ja na dash). Lembrete dele em
  // 17/10: "pedidos para o Ceara tem uma regrinha, eu nao vou falar aqui, mas tem uma regra la que
  // voce tem que ver". La o padrao e Correios no endereco e o botao da transportadora fica travado.
  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = "60175045"; e.dispatchEvent(new Event("input")); })()')
  await espera(500)
  const ce = await js('(() => { const p = document.querySelector(".prazo"); if (!p) return null;'
    + ' const b = (id) => p.querySelector("[data-transp=" + id + "]");'
    + ' return { uf: (document.querySelector("[data-k=uf]")||{}).value || "",'
    + ' on: (p.querySelector("[data-transp].on")||{}).dataset.transp || "",'
    + ' fiveTravada: !!(b("five") && b("five").disabled && b("five").classList.contains("travado")),'
    + ' correiosLivre: !!(b("correios") && !b("correios").disabled),'
    + ' retiradaLivre: !!(b("correios_retirada") && !b("correios_retirada").disabled),'
    + ' nota: (p.querySelector(".prazo-ce")||{}).textContent || "",'
    + ' txt: p.textContent.replace(/\\s+/g, " ").trim() } })()')
  conta('CEP do Ceara preenche UF=CE', ce && ce.uf === 'CE', JSON.stringify(ce))
  conta('no Ceara a transportadora fica travada e riscada', ce && ce.fiveTravada === true, JSON.stringify(ce))
  conta('e o padrao passa a ser Correios no endereco', ce && ce.on === 'correios', JSON.stringify(ce))
  conta('os dois Correios continuam valendo', ce && ce.correiosLivre && ce.retiradaLivre, JSON.stringify(ce))
  conta('e a tela explica por que', ce && /transportadora não atende/.test(ce.nota), ce && ce.nota)
  // 7 dias da tabela + 2 dos Correios no endereco = 9. Se o prazo mostrasse 7, estaria usando a
  // transportadora travada pra calcular e prometendo ao cliente um prazo que ninguem vai cumprir.
  conta('o prazo do Ceara e calculado pelos Correios, nao pela transportadora travada',
    ce && /Chega em 9 dias úteis/.test(ce.txt), ce && ce.txt.slice(0, 70))
  // CLICAR NA TRAVADA NAO FAZ NADA: botao desabilitado que ainda muda o estado e pior que botao
  // nenhum, porque a tela passa a mostrar uma coisa e o pedido sai com outra.
  await js('(() => { const b = document.querySelector("[data-transp=five]"); if (b) b.click() })()')
  await espera(250)
  const aindaCorreios = await js('(document.querySelector("[data-transp].on")||{}).dataset.transp || ""')
  conta('clicar na transportadora travada nao muda nada', aindaCorreios === 'correios', aindaCorreios)

  await js('(() => { const e = document.querySelector("[data-k=cep]"); e.value = "88504411"; e.dispatchEvent(new Event("input")); })()')
  await espera(450)
  const foraCE = await js('(() => { const b = document.querySelector("[data-transp=five]");'
    + ' return { uf: (document.querySelector("[data-k=uf]")||{}).value || "", livre: !!(b && !b.disabled),'
    + ' nota: !!document.querySelector(".prazo-ce") } })()')
  conta('fora do Ceara a transportadora volta a valer', foraCE.uf === 'SC' && foraCE.livre === true && foraCE.nota === false, JSON.stringify(foraCE))

  // ── O 9 QUE FALTA DEPOIS DO DDD ──────────────────────────────────────
  // Pedido do Bruno em 17/10/2026: "faltou um digito no numero do celular, esse digito que falta
  // sempre e o 9, que vai depois do DDD; esses numeros que vem sem esse digito, eu gostaria que voce
  // ja adicionasse essa correcaozinha". Numero de 10 digitos ainda chega de contato antigo e de jid
  // velho do WhatsApp; sem o 9 a transportadora nao entrega e a cobranca nao acha o cliente.
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.value = "1999598329"; e.dispatchEvent(new Event("input")); })()')
  await espera(250)
  const antesBlur = await js('({ v: (document.querySelector("[data-k=wa]")||{}).value || "",'
    + ' dica: (document.querySelector(".dica-campo")||{}).textContent || "" })')
  conta('enquanto digita, 10 digitos NAO ganham o 9 (empurraria o que ele esta digitando)',
    antesBlur.v === '(19) 9959-8329', JSON.stringify(antesBlur))
  // SAIU DO CAMPO: o 9 entra. O EVENTO AQUI E DISPARADO NA MAO, de proposito, e isto e uma limitacao
  // do teste que vale escrita: em janela com `show: false` o Chromium muda o `activeElement` quando
  // se chama `focus()`/`blur()` mas NAO dispara os eventos de foco (medido em 17/10/2026 - o handler
  // existia, o foco saia, e o `blur` nunca chegava). Mostrar a janela so pra isso abriria uma janela
  // na tela do Bruno no meio do teste, que e justamente o que a gente acabou de parar de fazer.
  //
  // Entao este trecho prova o HANDLER, e a garantia de verdade esta na hora de cadastrar (logo
  // abaixo, no pedido que vai pro servidor), que o teste clica de verdade.
  const temHandler = await js('typeof (document.querySelector("[data-k=wa]")||{}).onblur === "function"')
  conta('o campo do WhatsApp tem o conserto do 9 ligado na saida', temHandler === true, String(temHandler))
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.dispatchEvent(new FocusEvent("blur")) })()')
  await espera(300)
  const depoisBlur = await js('({ v: (document.querySelector("[data-k=wa]")||{}).value || "",'
    + ' erro: !!document.querySelector(".form .erro [data-k=wa]") })')
  conta('ao sair do campo, o 9 entra depois do DDD', depoisBlur.v === '(19) 99959-8329', JSON.stringify(depoisBlur))
  conta('e o campo para de reclamar', depoisBlur.erro === false, JSON.stringify(depoisBlur))

  // TELEFONE FIXO NAO GANHA 9: 2 a 5 no inicio do assinante e fixo, e enfiar um 9 ali INVENTA um
  // numero que nao existe. O certo e o campo reclamar e o vendedor resolver.
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.value = "1932415566"; e.dispatchEvent(new Event("input")); e.focus(); e.blur() })()')
  await espera(300)
  const fixo = await js('(document.querySelector("[data-k=wa]")||{}).value || ""')
  conta('telefone fixo nao ganha 9 inventado', fixo === '(19) 3241-5566', fixo)
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.value = "19995983293"; e.dispatchEvent(new Event("input")); })()')
  await espera(250)

  // ── VENDA FUTURA ───────────────────────────────────────────────────────────────────────────
  await clica('#pd-vf')
  await espera(220)
  await clica('#pd-cal')
  await espera(220)
  const cal = await js('(() => { const c = document.querySelector(".cal"); if (!c) return null;'
    + ' const dias = [...c.querySelectorAll("[data-dia]")];'
    + ' return { n: dias.length, livres: dias.filter(d => !d.disabled).length,'
    + ' primeiroLivre: (dias.find(d => !d.disabled)||{}).dataset.dia || "" } })()')
  conta('a venda futura abre um calendario proprio, no tema do painel', !!cal && cal.n > 27, JSON.stringify(cal))
  // A JANELA E DE 20 DIAS, a regra da dash: o resto do mes fica apagado.
  conta('e so deixa escolher dentro da janela de 20 dias', cal && cal.livres > 0 && cal.livres <= 21, JSON.stringify(cal))
  await js('(() => { const d = [...document.querySelectorAll("[data-dia]")].find(x => !x.disabled); if (d) d.click() })()')
  await espera(250)
  const escolhido = await js('({ txt: (document.querySelector(".vf-data")||{}).textContent || "", fechou: !document.querySelector(".cal") })')
  conta('escolher o dia fecha o calendario e mostra a data', /\d\d\/\d\d\/\d{4}/.test(escolhido.txt) && escolhido.fechou === true, JSON.stringify(escolhido))

  // ── a conferencia do app tem que ser a MESMA do Aceitar ────────────────────────────────────
  // Nome de uma palavra e telefone cortado passavam daqui e so eram recusados DEPOIS, no Aceitar do
  // Bruno, com o cliente ja esperando - e o vendedor nem ficava sabendo que o pedido parou.
  await js('(() => { const s = (k,v) => { const e = document.querySelector("[data-k="+k+"]"); e.value = v; e.dispatchEvent(new Event("input")) };'
    + ' s("nome","Maria"); })()')
  await clica('#pd-ok')
  await espera(250)
  const soUmNome = await js('({ txt: (document.querySelector(".aviso.ruim")||{}).textContent || "", mandou: (window.__ver()).filter(c => c.nome === "pedidoNovo").length })')
  conta('nome de uma palavra so e barrado AQUI, nao no Aceitar',
    /sobrenome/i.test(soUmNome.txt) && soUmNome.mandou === 0, JSON.stringify(soUmNome))

  await js('(() => { const s = (k,v) => { const e = document.querySelector("[data-k="+k+"]"); e.value = v; e.dispatchEvent(new Event("input")) };'
    + ' s("nome","Cliente de Teste"); s("wa","(19) 9959"); })()')
  await clica('#pd-ok')
  await espera(250)
  const telCurto = await js('({ txt: (document.querySelector(".aviso.ruim")||{}).textContent || "", mandou: (window.__ver()).filter(c => c.nome === "pedidoNovo").length })')
  // UM MOTIVO SO PRO MESMO TELEFONE (17/10/2026). O quadro listava duas linhas pro mesmo problema -
  // "Faltam 5 numeros: celular tem DDD + 9 + 8 digitos" e "WhatsApp incompleto (DDD + numero)" - e a
  // dash lista uma. A segunda continua no codigo, pro caso de o telValido afrouxar, mas so fala
  // quando a primeira nao falou.
  conta('telefone incompleto tambem e barrado aqui',
    /Faltam 5 n/i.test(telCurto.txt) && telCurto.mandou === 0, JSON.stringify(telCurto))
  conta('e com um motivo so, nao dois pro mesmo telefone',
    !/WhatsApp incompleto/i.test(telCurto.txt), JSON.stringify(telCurto.txt))
  // ENTRA COM 10 DIGITOS DE PROPOSITO: daqui pra frente o teste cadastra de verdade, e e no clique
  // em Cadastrar que o 9 tem que entrar sozinho em vez de o pedido ser recusado. E o caso do Bruno:
  // o numero vem do WhatsApp sem o 9 e ele nao tem por que digitar o que a gente sabe.
  await js('(() => { const e = document.querySelector("[data-k=wa]"); e.value = "1999598329"; e.dispatchEvent(new Event("input")) })()')

  // ── cadastrar sem comprovante, no COD, e barrado ───────────────────────────────────────────
  await js('(() => { const s = (k,v) => { const e = document.querySelector("[data-k="+k+"]"); e.value = v; e.dispatchEvent(new Event("input")) };'
    + ' s("cpf","52998224725"); s("cep","13000000"); s("end","Rua A"); s("num","10");'
    + ' s("bairro","Centro"); s("cidade","Campinas"); s("uf","sp"); })()')
  await clica('#pd-ok')
  await espera(300)
  const semAnexo = await js('({ txt: (document.querySelector(".aviso.ruim")||{}).textContent || "", mandou: (window.__ver()).filter(c => c.nome === "pedidoNovo").length })')
  conta('pagamento na entrega SEM comprovante nao vai pro servidor',
    /Comprovante/.test(semAnexo.txt) && semAnexo.mandou === 0, JSON.stringify(semAnexo))

  // ── anexa e cadastra ───────────────────────────────────────────────────────────────────────
  await js('(() => { const i = document.getElementById("pd-arquivo");'
    + ' const f = new File([new Uint8Array([1,2,3])], "print.jpg", { type: "image/jpeg" });'
    + ' const dt = new DataTransfer(); dt.items.add(f); i.files = dt.files;'
    + ' i.dispatchEvent(new Event("change")); })()')
  await espera(700)
  const temAnexo = await js('({ n: document.querySelectorAll(".anexo.tem").length, nome: (document.querySelector(".anexo.tem .nm")||{}).textContent || "" })')
  conta('o anexo sobe na hora e aparece na lista', temAnexo.n === 1 && /print\.jpg/.test(temAnexo.nome), JSON.stringify(temAnexo))

  // ── a rede cai no meio do cadastro: a segunda tentativa tem que ser O MESMO pedido ─────────
  // O anti-duplicata do servidor casa por `id`. Com o id sorteado a cada clique, o vendedor que
  // tentava de novo depois de um erro de rede criava DOIS cards - dois pedidos na PayLog, duas
  // cobrancas, dois frascos despachados, e nenhum aviso.
  await js('window.__falhaPedido(1)')
  await clica('#pd-ok')
  await espera(400)
  const caiu = await js('({ txt: (document.querySelector(".aviso.ruim")||{}).textContent || "" })')
  conta('erro de rede aparece na tela sem dizer que falta campo',
    /dash|rede|internet/i.test(caiu.txt) && !/Falta preencher/.test(caiu.txt), JSON.stringify(caiu))

  // ── COLAR O PRINT ──────────────────────────────────────────────────────────────────────────
  // "Toda vez que a pessoa da um clique, ele ja cola o print que estava na area de transferencia;
  // caso clique duas vezes, abre a pastinha." Um clique = colar; dois = escolher arquivo.
  const antesAnexos = await js('document.querySelectorAll(".anexo.tem").length')
  await clica('#pd-anexar')
  await espera(700)
  const colou = await js('({ n: document.querySelectorAll(".anexo.tem").length,'
    + ' pediu: (window.__ver()).filter(c => c.nome === "colaPrint").length,'
    + ' nomes: [...document.querySelectorAll(".anexo.tem .nm")].map(e => e.textContent).join(",") })')
  conta('um clique no comprovante cola o print da area de transferencia',
    colou.pediu >= 1 && colou.n === antesAnexos + 1
    // NOME COM DATA E HORA, igual ao nomeDePrint da dash: o Chrome chama todo print de "image.png" e
    // o caminho do clique mandava "print.png" fixo, entao dois prints no mesmo pedido ficavam
    // indistinguiveis no modal do CRM.
    && /print-\d{8}-\d{6}\.png/.test(colou.nomes), JSON.stringify(colou))
  // O print COLADO fica: dois comprovantes no mesmo pedido e caso normal, e tirar um deles aqui
  // tiraria os dois - o stub devolve a MESMA url pra todo upload, e o botao de tirar casa por url.

  await clica('#pd-ok')
  await espera(500)
  const lista = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "pedidoNovo").map(c => c.args[0]))'))
  conta('a tentativa que falhou e a seguinte sao o MESMO pedido',
    lista.length === 2 && lista[0].id === lista[1].id && lista[0].external_id === lista[1].external_id,
    JSON.stringify(lista.map((x) => x && x.id)))
  lista.splice(0, 1)   // daqui pra baixo o que vale e o envio que DEU certo
  conta('com tudo certo, o pedido vai pro servidor', lista.length === 1, String(lista.length))
  const o = lista[0] || {}
  conta('o objeto tem o formato do Novo Pedido da dash',
    o.orig === 'Manual' && /^MAN-/.test(String(o.external_id || '')) && o.col === 'A Enviar' && o.spg === 'Pendente',
    JSON.stringify({ orig: o.orig, ext: o.external_id, col: o.col, spg: o.spg }))
  conta('o tipo de pagamento vira o `mod`', o.mod === 'entrega', String(o.mod))
  // O PRECO SAI DO CATALOGO: e a regra que o campo livre de ontem quebrava.
  conta('produto e valor saem do CATALOGO, nao do que foi digitado',
    o.vl === 397 && o.trat === 'Produto A - 3 Meses', JSON.stringify({ vl: o.vl, trat: o.trat }))
  // MASCARADO, como a dash grava (17/10/2026). Ia com digitos crus, e o pedido do app aparecia
  // diferente de todos os outros na fila do Bruno: "CEP: 88501000" em Aceitacoes e CPF, telefone e
  // CEP crus no modal do CRM, inclusive nos botoes de copiar daquela tela.
  conta('CPF, telefone e CEP vao MASCARADOS, igual aos da dash',
    o.cpf === '529.982.247-25' && /^\(\d\d\) \d{5}-\d{4}$/.test(String(o.wa || '')) && o.cep === '13000-000',
    o.cpf + ' / ' + o.wa + ' / ' + o.cep)
  // E ESTA E A GARANTIA DO 9: o formulario entrou com 10 digitos (1999598329) e o pedido saiu com 11.
  // Sem isso o pedido era RECUSADO na conferencia e o vendedor tinha que digitar o 9 na mao - ou pior,
  // passava sem o 9 e a transportadora nao entregava.
  conta('o 9 que faltava entra no pedido que vai pro servidor', o.wa === '(19) 99959-8329', String(o.wa))
  conta('a UF vai em maiuscula', o.uf === 'SP', o.uf)
  // DOIS comprovantes: o arquivo escolhido e o print colado logo acima. Levar os dois e o certo -
  // o pedido pode ter mais de um, e o `comprovante_url` continua apontando pro primeiro, que e o
  // que as telas antigas leem.
  conta('o comprovante vai junto', /^https?:/.test(String(o.comprovante_url || '')) && (o.comprovantes || []).length === 2,
    String(o.comprovante_url) + ' · ' + (o.comprovantes || []).length)
  conta('a mensagem do cliente fica gravada no pedido', /Pedido Conclu/.test(String(o.raw || '')) && /397,00/.test(String(o.raw || '')), String(o.raw || '').slice(0, 40))
  conta('o painel NAO decide de quem e a venda', o.at === undefined, String(o.at))
  conta('a comissao nasce vazia, nao inventada', o.com_pct === '', JSON.stringify(o.com_pct))

  const depois = await js('({ bom: !!document.querySelector(".aviso.bom"), tipo: document.querySelectorAll("[data-tipo]").length })')
  conta('depois de cadastrar avisa e volta pro inicio', depois.bom === true && depois.tipo === 2, JSON.stringify(depois))

  // ── antecipado NAO exige comprovante ───────────────────────────────────────────────────────
  await clica('[data-tipo=antecipado]')
  await espera(350)
  await js('(() => { const s = (k,v) => { const e = document.querySelector("[data-k="+k+"]"); e.value = v; e.dispatchEvent(new Event("input")) };'
    + ' s("nome","Cliente de Teste");'
    + ' s("cpf","52998224725"); s("cep","13000000"); s("end","Rua A"); s("num","10");'
    + ' s("bairro","Centro"); s("cidade","Campinas"); s("uf","SP"); })()')
  await espera(200)
  await clica('[data-op=trat][data-v=k3]')
  await espera(300)
  await clica('#pd-ok')
  await espera(500)
  const nAnt = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "pedidoNovo").map(c => c.args[0].mod))'))
  // Pelo ULTIMO, nao pelo indice: a lista inclui a tentativa que a rede derrubou la em cima, e
  // contar posicao faz esta conferencia quebrar toda vez que alguem acrescenta um envio antes.
  conta('pagamento antecipado passa sem comprovante',
    nAnt[nAnt.length - 1] === 'antecipado' && nAnt.filter((x) => x === 'antecipado').length === 1, JSON.stringify(nAnt))

  // -- PEDIDO PRO CEARA SAI PELOS CORREIOS, nao "no padrao da casa" -------------------------
  //
  // O FURO QUE ISTO FECHA: `transp` vazio quer dizer "transportadora", e o vendedor que nunca
  // encosta nos botoes deixa o campo vazio. No Ceara a tela MOSTRAVA Correios (porque o padrao de la
  // e Correios) e o pedido saia vazio, ou seja, lido como Transportadora - num estado que ela nao
  // atende. Tela dizendo uma coisa e pedido dizendo outra e o jeito de descobrir dias depois.
  await clica('[data-tipo=antecipado]')
  await espera(350)
  await js('(() => { const s = (k,v) => { const e = document.querySelector("[data-k="+k+"]"); e.value = v; e.dispatchEvent(new Event("input")) };'
    + ' s("nome","Cliente do Ceara"); s("cpf","52998224725"); s("cep","60175045"); s("num","10"); })()')
  await espera(600)
  await clica('[data-op=trat][data-v=k3]')
  await espera(300)
  const antesCE = await js('(() => { const b = document.querySelector("[data-transp=five]");'
    + ' return { uf: (document.querySelector("[data-k=uf]")||{}).value || "", travada: !!(b && b.disabled) } })()')
  conta('o CEP do Ceara chega pelo caminho de verdade e trava a transportadora',
    antesCE.uf === 'CE' && antesCE.travada === true, JSON.stringify(antesCE))
  await clica('#pd-ok')
  await espera(600)
  const ceEnv = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "pedidoNovo").map(c => c.args[0]).slice(-1))'))[0] || {}
  conta('pedido pro Ceara vai gravado como correios, sem o vendedor clicar em nada',
    ceEnv.transp === 'correios' && ceEnv.uf === 'CE', JSON.stringify({ uf: ceEnv.uf, transp: ceEnv.transp, nome: ceEnv.nome }))

  // ── O RASCUNHO GRAVA SOZINHO ENQUANTO ELE DIGITA ───────────────────────────────────────────
  //
  // Antes o rascunho so era gravado nas SAIDAS (trocar de aba, de conversa, de cliente ou de tipo) e
  // no botao Rascunho. Isso deixava de fora o unico caso em que o rascunho existe pra servir: o app
  // fechar, o Windows reiniciar ou a tela recarregar no meio do cadastro. A dash grava 1s depois da
  // ultima tecla; aqui e 1,5s, porque cada gravacao fala com o servidor.
  await clica('[data-tipo=entrega]')
  await espera(350)
  const antesSozinho = Number(await js('(window.__ver()).filter(c => c.nome === "rascunhoSalvar").length'))
  await js('(() => { const e = document.querySelector("[data-k=nome]"); e.value = "Cliente Que Digita"; e.dispatchEvent(new Event("input")) })()')
  await espera(600)
  const noMeio = Number(await js('(window.__ver()).filter(c => c.nome === "rascunhoSalvar").length'))
  conta('nao grava a cada tecla (600ms depois ainda nao gravou)', noMeio === antesSozinho, antesSozinho + ' -> ' + noMeio)
  await espera(1600)
  const depoisSozinho = Number(await js('(window.__ver()).filter(c => c.nome === "rascunhoSalvar").length'))
  conta('mas grava sozinho 1,5s depois da ultima tecla, sem ele sair de lugar nenhum',
    depoisSozinho === antesSozinho + 1, antesSozinho + ' -> ' + depoisSozinho)
  await clica('#pd-voltar')
  await espera(400)

  // ── ABRIR E SAIR SEM MEXER NAO CRIA RASCUNHO ───────────────────────────────────────────────
  // O nome e o telefone entram sozinhos da conversa. Se eles contassem como "conteudo", toda
  // passada pela aba viraria um rascunho vazio na lista do vendedor.
  const antesVazio = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "rascunhoSalvar").length)'))
  await clica('[data-tipo=entrega]')
  await espera(300)
  await clica('[data-aba=itens]')
  await espera(400)
  const depoisVazio = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "rascunhoSalvar").length)'))
  conta('abrir e sair sem digitar nada NAO cria rascunho', depoisVazio === antesVazio, antesVazio + ' -> ' + depoisVazio)
  await clica('[data-aba=pedidos]')
  await espera(300)

  // ── O CARTAO DO RASCUNHO, E A VELOCIDADE DE APAGAR ───────────────────────
  //
  // Pedido do Bruno em 17/10/2026: "gostaria que eles ficassem um pouco mais parecidos com os
  // rascunhos da area de cadastro de pedidos. Eles tem ali uma lixeirinha vermelha e um botaozinho
  // liso escrito Continuar. A unica coisa que eu gostei dessas coisas novas e o icone de canetinha
  // em amarelo, que ficou bem legal, e com o numero ou o nome da pessoa".
  const cartaoRasc = await js('(() => { const c = document.querySelector(".rasc"); if (!c) return null;'
    + ' const lixo = c.querySelector(".lixo"); const segue = c.querySelector(".segue");'
    + ' const ic = c.querySelector(".ic");'
    + ' return { temSegue: !!segue, txtSegue: segue ? segue.textContent.trim() : "",'
    + ' corLixo: lixo ? getComputedStyle(lixo).color : "", corIc: ic ? getComputedStyle(ic).color : "",'
    + ' t1: (c.querySelector(".t1")||{}).textContent || "" } })()')
  conta('o rascunho ganha o botao liso "Continuar", como na dash',
    !!cartaoRasc && cartaoRasc.temSegue && /Continuar/.test(cartaoRasc.txtSegue), JSON.stringify(cartao))
  // VERMELHO DE VERDADE, nao cinza: era um X apagado que nao dizia que aquilo apaga.
  conta('e a lixeira e vermelha', !!cartaoRasc && /^rgb\(240, 80, 106\)/.test(cartaoRasc.corLixo), cartaoRasc && cartaoRasc.corLixo)
  // O QUE ELE DISSE QUE GOSTOU FICA: a caneta ambar e o nome ou numero na primeira linha.
  conta('a canetinha ambar continua', !!cartaoRasc && /^rgb\(255, 185, 0\)/.test(cartaoRasc.corIc), cartaoRasc && cartaoRasc.corIc)
  conta('e o nome ou numero continua na primeira linha', !!cartaoRasc && cartaoRasc.t1.trim().length > 0, cartaoRasc && cartaoRasc.t1)
  // E TUDO ISSO TEM QUE CABER NO PAINEL, que e estreito (300 e poucos pixels). Icone, duas linhas
  // de texto, botao e lixeira numa faixa so: se passar, o que sai e a lixeira, que e justo o que
  // ele pediu pra ter.
  const coube = await js('(() => { const c = document.querySelector(".rasc"); if (!c) return null;'
    + ' const r = c.getBoundingClientRect(); const l = c.querySelector(".lixo").getBoundingClientRect();'
    + ' return { larg: Math.round(r.width), fimLixo: Math.round(l.right), dentro: l.right <= r.right + 1,'
    + ' umaFaixa: Math.round(r.height) < 60 } })()')
  conta('o cartao inteiro cabe na largura do painel, com a lixeira dentro',
    !!coube && coube.dentro && coube.umaFaixa, JSON.stringify(coube))

  // APAGAR NAO ESPERA O SERVIDOR. Ele sentiu e estava certo: antes era uma gravacao E uma listagem
  // inteira, as duas com a tela parada. Com o duble demorando 700ms, o cartao tem que sumir ANTES.
  await js('window.__demoraApagar(700); "ok"')
  const antesApagar = await js('document.querySelectorAll(".rasc").length')
  await js('(() => { const b = document.querySelector(".rasc .lixo"); if (b) b.click() })()')
  await espera(150)
  const logoApos = await js('document.querySelectorAll(".rasc").length')
  conta('o cartao some na hora do clique, sem esperar o servidor',
    logoApos === antesApagar - 1, antesApagar + ' -> ' + logoApos + ' em 150ms')
  await espera(900)

  // MAS SE O SERVIDOR RECUSAR, O CARTAO VOLTA. Sumir da tela e continuar no servidor seria ele
  // achar que apagou e o rascunho reaparecer sozinho no proximo pulso, sem explicacao.
  await js('window.__demoraApagar(0); window.__falhaApagar(1); "ok"')
  await js('(() => { pegaRascunhos() })()').catch(() => {})
  await espera(400)
  const temDeNovo = await js('document.querySelectorAll(".rasc").length')
  if (temDeNovo > 0) {
    await js('(() => { const b = document.querySelector(".rasc .lixo"); if (b) b.click() })()')
    await espera(500)
    const voltou = await js('({ n: document.querySelectorAll(".rasc").length,'
      + ' aviso: (document.querySelector(".aviso.ruim")||{}).textContent || "" })')
    conta('servidor recusando o apagar devolve o cartao e avisa',
      voltou.n === temDeNovo && /continua a/i.test(voltou.aviso), JSON.stringify(voltou))
  } else {
    conta('servidor recusando o apagar devolve o cartao e avisa', false, 'nao sobrou rascunho pra testar')
  }
  await js('window.__falhaApagar(0); "ok"')

  // ── O LEAD FICA CONGELADO quando a conversa muda no meio ───────────────────────────────────
  await clica('[data-tipo=entrega]')
  await espera(350)
  await js('(() => { const s = (k,v) => { const e = document.querySelector("[data-k="+k+"]"); e.value = v; e.dispatchEvent(new Event("input")) }; s("cidade","Campinas") })()')
  // o pulso troca a conversa por baixo, como quando o vendedor clica noutro chat
  await js('(() => { window.__trocaConversa("5511988887777", "Outro Cliente") })()')
  await espera(2200)
  const congelado = await js('({ dono: (document.querySelector(".dono-ped .q")||{}).textContent || "", aviso: !!document.querySelector(".dono-ped .a"), wa: (document.querySelector("[data-k=wa]")||{}).value || "" })')
  conta('trocar de conversa NAO muda o dono do pedido', /99598-3293/.test(congelado.dono), JSON.stringify(congelado))
  conta('e avisa que a conversa mudou', congelado.aviso === true, JSON.stringify(congelado))
  conta('o telefone do formulario continua o de origem', congelado.wa === '(19) 99598-3293', congelado.wa)
  const rascSozinho = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "rascunhoSalvar").length)'))
  conta('e grava rascunho sozinho ao trocar de conversa', rascSozinho >= 1, String(rascSozinho))

  // ── O BOTAO DE TROCAR DE CLIENTE (16/10/2026) ───────────────────────────────────────────────
  // O congelamento protege o pedido, mas avisar sem dar saida deixa o vendedor parado. Pedido do
  // Bruno: "um botaozinho ali, tipo Trocar para novo cliente, e isso ficasse um pouco mais
  // destacado, pra que o meu vendedor nao confunda e acabe subindo um pedido pra um cliente que ja
  // saiu".
  const aviso = await js('(() => { const b = document.getElementById("pd-troca"); const bl = document.querySelector(".dono-ped");'
    + ' return { botao: !!b, texto: b ? b.textContent.trim() : "", destaque: !!(bl && bl.classList.contains("trocou")) } })()')
  conta('a conversa trocada ganha botao de trocar de cliente',
    aviso.botao === true && /Outro Cliente/.test(aviso.texto), JSON.stringify(aviso))
  conta('e o bloco inteiro se destaca, nao so um rotulo de canto', aviso.destaque === true, JSON.stringify(aviso))

  // DAQUI PRA BAIXO, SO OS SAVES DESTE TRECHO. A conferencia do id (logo abaixo) olhava o log
  // INTEIRO e exigia "o primeiro sem id, todos os seguintes com id" - e isso so era verdade por
  // acidente do roteiro. Comecar um rascunho NOVO zera o id de proposito (e o que o Trocar, o
  // Voltar e o cadastro que deu certo fazem), entao um id vazio no meio do log e comportamento
  // certo, nao defeito. Quando a gravacao automatica entrou, o log ganhou um save a mais e a
  // conferencia acusou um bug que nao existia.
  const rascAntesTroca = Number(await js('(window.__ver()).filter(c => c.nome === "rascunhoSalvar").length'))
  await clica('#pd-troca')
  await espera(700)
  const dps = await js('({ dono: (document.querySelector(".dono-ped .q")||{}).textContent || "",'
    + ' aviso: !!document.querySelector(".dono-ped .a"), botao: !!document.getElementById("pd-troca"),'
    + ' wa: (document.querySelector("[data-k=wa]")||{}).value || "",'
    + ' cidade: (document.querySelector("[data-k=cidade]")||{}).value || "",'
    + ' msg: (document.querySelector(".aviso.bom")||{}).textContent || "" })')
  conta('depois de trocar, o pedido e do cliente novo', /98888-7777/.test(dps.dono), JSON.stringify(dps))
  conta('o aviso e o botao somem, porque nao ha mais o que trocar',
    dps.aviso === false && dps.botao === false, JSON.stringify(dps))
  conta('o telefone passa a ser o do cliente novo', dps.wa === '(11) 98888-7777', dps.wa)
  // ISTO E O QUE EVITA O PEDIDO ERRADO: endereco, CPF e tratamento sao daquela pessoa. Levar junto
  // seria trocar um pedido errado por outro.
  conta('os campos do cliente anterior NAO vao junto', dps.cidade === '', dps.cidade)
  conta('e avisa que o anterior virou rascunho', /rascunho/i.test(dps.msg), dps.msg)
  const chamR = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "rascunhoSalvar").map(c => [String(c.args[0] || ""), String(c.args[1] || "")]))'))
  const ultR = chamR[chamR.length - 1] || []
  conta('o rascunho guardado e do cliente ANTERIOR, nao do novo',
    String(ultR[1] || '') === '5519995983293', JSON.stringify(ultR[1]))
  // O PAINEL TEM QUE GUARDAR O ID QUE O SERVIDOR DEVOLVEU. Sem isso, cada gravacao manda id vazio
  // de novo e nasce UMA LINHA NOVA por troca de conversa - a lista de rascunhos do vendedor vira
  // lixo. O defeito irmao deste (o worker recusando id vazio) ficou escondido por semanas porque o
  // preload falso respondia ok pra tudo.
  // A CONFERENCIA E "EXISTE REUSO", nao uma sequencia fixa de ids.
  //
  // A versao antiga exigia "o primeiro sem id, todos os seguintes com id", e isso era verdade por
  // acidente do roteiro: comecar um rascunho NOVO zera o id de proposito (e o que o Trocar, o Voltar
  // e o cadastro que deu certo fazem), entao id vazio no meio do log e comportamento CERTO. Quando a
  // gravacao automatica entrou, o log ganhou um save e a conferencia acusou um bug que nao existia -
  // e escopar no trecho do Trocar tambem nao servia, porque ali o save e do rascunho ANTIGO, que ja
  // tinha id. O que importa e o defeito de verdade: o painel guarda o id que o servidor devolveu e
  // manda ele na gravacao seguinte do MESMO rascunho, em vez de abrir uma linha nova a cada vez.
  const primeiroSemId = (chamR[0] || [])[0] === ''
  const reusou = chamR.some((c, i) => i > 0 && c[0] && chamR[i - 1][0] === '' && chamR[i - 1][1] === c[1])
  conta('o 1o save vai sem id, e a gravacao seguinte do mesmo rascunho reusa o que o servidor deu',
    primeiroSemId && reusou, JSON.stringify(chamR.map((c) => c[0])))
  // E NINGUEM INVENTA ID: todo id que sai do painel e um que o servidor devolveu (o duble cunha
  // 99000N). Id inventado era o outro lado do mesmo defeito - o worker recusava e o rascunho sumia.
  const idsInventados = chamR.filter((c) => c[0] && !/^99000\d+$/.test(c[0])).map((c) => c[0])
  conta('e nenhum id sai do painel sem ter vindo do servidor', idsInventados.length === 0, JSON.stringify(idsInventados))

  // ── CADASTRAR COM A CONVERSA TROCADA PEDE CONFIRMACAO ──────────────────────────
  // A faixa ambar e o botao avisam; esta e a ultima trava, e e o que ele pediu em palavras: "pra
  // que o meu vendedor nao confunda e acabe subindo um pedido pra um cliente que ja saiu".
  await js('(() => { const s = (k,v) => { const e = document.querySelector("[data-k="+k+"]"); if (!e) return;'
    + ' e.value = v; e.dispatchEvent(new Event("input")) };'
    + ' s("nome","Outro Cliente");'
    + ' s("cpf","52998224725"); s("cep","13000000"); s("end","Rua A"); s("num","10");'
    + ' s("bairro","Centro"); s("cidade","Campinas"); s("uf","sp"); })()')
  await js('(() => { const o = [...document.querySelectorAll("[data-op=trat]")].find(e => /3 Meses/.test(e.textContent)); if (o) o.click() })()')
  await espera(300)
  await js('(() => { const i = document.getElementById("pd-arquivo");'
    + ' const f = new File([new Uint8Array([1,2,3])], "print2.jpg", { type: "image/jpeg" });'
    + ' const dt = new DataTransfer(); dt.items.add(f); i.files = dt.files;'
    + ' i.dispatchEvent(new Event("change")); })()')
  await espera(700)
  const antesConf = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "pedidoNovo").length)'))
  // a conversa muda DEPOIS do formulario pronto, que e o caso perigoso
  await js('(() => { window.__trocaConversa("5521970001111", "Cliente Que Chegou Agora") })()')
  await espera(2000)
  await clica('#pd-ok')
  await espera(400)
  const conf1 = await js('({ txt: (document.querySelector(".aviso.ruim")||{}).textContent || "",'
    + ' n: (window.__ver()).filter(c => c.nome === "pedidoNovo").length })')
  conta('com a conversa trocada, o primeiro Cadastrar NAO manda',
    conf1.n === antesConf, JSON.stringify(conf1.n) + ' vs ' + antesConf)
  // O DONO AQUI JA E O CLIENTE NOVO: a troca de lead aconteceu la em cima, entao o pedido e do
  // 8888-7777 e a tela esta em outra conversa. E o telefone que identifica, nao o nome - o titulo
  // da conversa deixou de ser usado como nome em 16/10.
  conta('e o aviso diz de QUEM e o pedido', /98888-7777/.test(conf1.txt), conf1.txt.slice(0, 120))
  await clica('#pd-ok')
  await espera(600)
  const conf2 = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "pedidoNovo").map(c => c.args[0].wa))'))
  conta('o segundo clique confirma e manda', conf2.length === antesConf + 1, String(conf2.length))
  // O `wa` vai MASCARADO e sem o 55 (montaPedido usa mascTel), entao o que se confere e que e o
  // numero do dono congelado e NAO o da conversa que estava na tela na hora do clique.
  const ultWa = String(conf2[conf2.length - 1] || '')
  conta('e o pedido sai com o telefone do dono CONGELADO, nao o da tela',
    ultWa === '(11) 98888-7777' && !/2197000/.test(ultWa), ultWa)

  await clica('#pd-voltar')
  await espera(300)

  // ── rascunho guarda o que esta pela metade ─────────────────────────────────────────────────
  await clica('[data-tipo=entrega]')
  await espera(300)
  await set('nome', 'So o nome por enquanto')
  await clica('#pd-rasc')
  await espera(400)
  // O ULTIMO, nao o unico: o rascunho agora tambem e gravado SOZINHO ao trocar de conversa e ao
  // clicar em Voltar, entao a lista tem varios e o que interessa e o que acabou de sair.
  const rl = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "rascunhoSalvar").map(c => c.args))'))
  const ult = rl[rl.length - 1] || []
  conta('o rascunho guarda mesmo faltando campo obrigatorio',
    !!(ult[2] && ult[2].nome === 'So o nome por enquanto'), JSON.stringify(ult).slice(0, 140))
  conta('o rascunho guarda o TIPO junto, senao reabrir perde o passo', ult[2] && ult[2].__tipo === 'entrega', String(ult[2] && ult[2].__tipo))
  conta('o rascunho guarda de quem e o pedido', !!(ult[2] && ult[2].__lead && ult[2].__lead.phone), JSON.stringify(ult[2] && ult[2].__lead))

  // ── A FILA: varios disparos para leads diferentes, um atras do outro ──────────────────────
  await clica('[data-aba=funis]')
  await espera(250)
  await clica('[data-funil=s1]')
  await espera(250)
  // O BOTAO NAO PODE VIRAR RODINHA ENQUANTO AQUELE FUNIL ESTA NA FILA (16/10/2026). Ele nunca
  // esteve desabilitado, mas a rodinha fez o Bruno entender que estava proibido de disparar pro
  // proximo lead - "voce bloqueou os funis pra mim disparar pra outro". No inbox o item do menu de
  // funil nunca gira nem desabilita; quem mostra o que esta saindo e a pilha.
  const bt = await js('(() => { const b = document.querySelector("[data-funil=s1]");'
    + ' return { desabilitado: b.disabled, girando: !!b.querySelector(".girando") } })()')
  conta('com um funil na fila, o botao continua convidando a disparar',
    bt.desabilitado === false && bt.girando === false, JSON.stringify(bt))

  // TROCA DE CONVERSA E DISPARA NA HORA, sem esperar o pulso de 1,5s - que e como ele trabalha:
  // clica no lead e dispara em seguida. Antes, o alvo vinha do ultimo pulso, entao o funil inteiro
  // saia pro lead ANTERIOR com o nome do novo na pilha. 150ms e menos de um decimo do pulso.
  await js('(() => { window.__trocaConversa("5562961529830", "Segundo Cliente") })()')
  await espera(150)
  await clica('[data-funil=s1]')
  await espera(300)
  const pil = await js('({ cab: (document.querySelector(".saindo .cab .t")||{}).textContent || "", linhas: document.querySelectorAll(".saindo .item-env").length, l1: [...document.querySelectorAll(".saindo .l1")].map(e => e.textContent.trim()), l2: [...document.querySelectorAll(".saindo .l2")].map(e => e.textContent.trim()), rodando: document.querySelectorAll(".saindo .item-env .roda").length, esperando: document.querySelectorAll(".saindo .item-env .pt-fila").length })')
  conta('o segundo disparo ENTRA NA FILA em vez de ser recusado', pil.linhas === 2, JSON.stringify(pil.linhas))
  conta('o cabecalho conta os dois, no plural certo', /Enviando funis · 2/.test(pil.cab), pil.cab)
  conta('o alvo e o da conversa DO CLIQUE, nao a do ultimo pulso',
    (pil.l1[0] || '') !== (pil.l1[1] || '') && /Segundo Cliente/.test(pil.l1[1] || ''), JSON.stringify(pil.l1))
  conta('um roda e o outro espera a vez', pil.rodando === 1 && pil.esperando === 1, JSON.stringify(pil))
  conta('quem espera diz que esta na fila', /Na fila/.test(pil.l2[1] || ''), JSON.stringify(pil.l2))
  const seloFunis = await js('({ txt: $("selo-funis").textContent, escondido: $("selo-funis").hidden })')
  conta('o selo da aba conta os funis da fila', seloFunis.txt === '2' && seloFunis.escondido === false, JSON.stringify(seloFunis))

  // TERCEIRO LEAD, de novo na hora. Tres e o numero que ele deu no pedido: "disparo pro lead 1, pro
  // lead 2, pro lead 3, e a sequencia que chega e lead 1, lead 2, lead 3".
  await js('(() => { window.__trocaConversa("5511988887777", "Terceiro Cliente") })()')
  await espera(150)
  // O RODAPE E LIDO NO MESMO TURNO DO CLIQUE, e isto nao e detalhe de estilo.
  //
  // O aviso "Na fila" e escrito UMA VEZ, dentro do proprio clique (painel-ui.js, o `if (pos > 1)
  // rodape(...)`), e o laco de disparo sobrescreve o rodape com "digitando 2 de 2" no instante
  // seguinte. Ler 300ms depois e apostar numa corrida: falhava em uma de cada tres rodadas, e
  // alargar a espera piorou. Clicar e ler na mesma expressao e deterministico, porque o `rodape`
  // roda sincrono dentro do handler.
  const rodFila = await js('(() => { const b = document.querySelector("[data-funil=s1]");'
    + ' if (!b) return "(sem botao)"; b.click();'
    + ' return (document.getElementById("rod")||{}).textContent || "" })()')
  conta('o rodape diz a posicao na fila, como o inbox', /Na fila/.test(rodFila), rodFila)
  await espera(300)
  const tres = await js('({ linhas: document.querySelectorAll(".saindo .item-env").length,'
    + ' l1: [...document.querySelectorAll(".saindo .l1")].map(e => e.textContent.trim()),'
    + ' rod: (document.getElementById("rod")||{}).textContent || "" })')
  conta('o terceiro tambem entra, a fila nao tem teto de dois', tres.linhas === 3, JSON.stringify(tres.linhas))
  // Os tres sao leads DIFERENTES, cada um na posicao do seu clique. O primeiro e quem estava aberto
  // quando o teste chegou aqui (os testes de pedido ja tinham trocado de conversa), entao o que se
  // confere e a ORDEM: segundo clique na posicao 2, terceiro na 3, e nenhum repetido.
  conta('a ordem da pilha e a ordem dos cliques',
    /Segundo Cliente/.test(tres.l1[1] || '') && /Terceiro Cliente/.test(tres.l1[2] || '')
    && new Set(tres.l1).size === 3, JSON.stringify(tres.l1))
  // O aviso e o mesmo do inbox (avisoDisparo do chat.jsx): sem ele o vendedor clica de novo
  // achando que falhou, que foi exatamente o que aconteceu aqui.
  //
  // ESPERA O RODAPE EM VEZ DE FOTOGRAFAR UM INSTANTE. O rodape alterna entre o estado do envio que
  // esta correndo ("digitando 2 de 2") e o da fila, e ler uma vez no meio de um envio de 1,2s dava
  // falha intermitente - teste que falha as vezes vira teste que ninguem olha.
  // A ORDEM AQUI IMPORTA, e e por isso que estas duas conferencias foram reescritas em 17/10/2026:
  // A FILA ANDA SOZINHA ENQUANTO O TESTE ROLA. Cada envio do duble demora 1,2s de proposito, entao
  // tudo que o teste gasta esperando come a fila que ele ia conferir depois. A versao antiga
  // esperava ate 3s pelo rodape e SO DEPOIS tentava tirar alguem da fila - quando chegava la, nem
  // sempre havia dois pra tirar. Falhou em uma de cada tres rodadas, e alargar a espera piorou
  // (duas de tres), porque o problema nunca foi a janela: era gastar tempo antes de medir.
  //
  // Agora: tira da fila PRIMEIRO, agora que a gente sabe que ela tem tres, e conta RELATIVO.
  const tirou = await js('(() => { const bs = document.querySelectorAll(".saindo .item-env [data-tirafila]");'
    + ' if (bs.length < 2) return { erro: "menos de 2 na fila" };'
    + ' const antes = document.querySelectorAll(".saindo .item-env").length;'
    + ' bs[bs.length - 1].click();'
    + ' return { antes, depois: document.querySelectorAll(".saindo .item-env").length } })()')
  conta('da pra tirar da fila quem ainda nao saiu',
    !!tirou && tirou.depois === tirou.antes - 1, JSON.stringify(tirou))

  // ── A PILHA MOSTRA NO MAXIMO TRES E ROLA POR DENTRO (21/10/2026) ──────────────────────────
  // Pedido do Bruno: "deixasse ele com no maximo tres aparecendo; quando tiver mais, fica rolavel
  // dentro daquela janelinha, e nao atrapalha na hora que eles vao mandar os funis deles".
  // Os jobs sao de mentira e ja `rodando`, num numero sem consumidor: ninguem tenta envia-los.
  const pilhaRola = await js('(() => { fila = Array.from({ length: 7 }, (_, i) => ({ id: 900000 + i, marca: "s1", rotulo: "Funil " + (i + 1), lista: [1, 2], alvo: "x", nk: "99999999", nome: "Lead " + (i + 1), fone: "", passo: 1, rodando: true }));'
    + ' desenha(); const le = document.querySelector(".saindo .lista-env"); const its = le ? [...le.querySelectorAll(".item-env")] : [];'
    + ' const funis = document.querySelector("[data-funil=s1]");'
    + ' return { tem: !!le, n: its.length, alto: le ? le.clientHeight : 0, total: le ? le.scrollHeight : 0,'
    + ' tres: its.length >= 4 ? Math.round(its[3].getBoundingClientRect().top - its[0].getBoundingClientRect().top) : 0,'
    + ' rola: le ? getComputedStyle(le).overflowY : "", cab: (document.querySelector(".saindo .cab .t") || {}).textContent || "",'
    + ' funisTop: funis ? Math.round(funis.getBoundingClientRect().top) : -1, pilhaBaixo: Math.round(document.querySelector(".saindo").getBoundingClientRect().bottom) } })()')
  conta('com 7 na fila, a pilha mostra 3 linhas e o resto rola dentro dela',
    pilhaRola.tem && pilhaRola.n === 7 && pilhaRola.tres > 0 && Math.abs(pilhaRola.alto - pilhaRola.tres) <= 2
    && pilhaRola.total > pilhaRola.alto + 40 && /auto|scroll/.test(pilhaRola.rola), JSON.stringify(pilhaRola))
  conta('o cabecalho continua contando todos', /Enviando funis · 7/.test(pilhaRola.cab), pilhaRola.cab)
  conta('e a lista de funis comeca logo abaixo das tres, nao la embaixo', pilhaRola.funisTop > 0 && pilhaRola.funisTop - pilhaRola.pilhaBaixo < 60, JSON.stringify({ funisTop: pilhaRola.funisTop, pilhaBaixo: pilhaRola.pilhaBaixo }))
  const posRola = await js('(() => { const le = document.querySelector(".saindo .lista-env"); le.scrollTop = 60; desenha();'
    + ' const l2 = document.querySelector(".saindo .lista-env"); return l2 ? l2.scrollTop : -1 })()')
  conta('rolar a pilha e a tela redesenhar nao joga de volta pro topo', posRola >= 55, String(posRola))
  const doisNaFila = await js('(() => { fila = fila.slice(0, 2); desenha(); const le = document.querySelector(".saindo .lista-env");'
    + ' return { alto: le.clientHeight, total: le.scrollHeight, max: le.style.maxHeight } })()')
  conta('com 2 na fila, a pilha fica do tamanho natural, sem rolagem', doisNaFila.total <= doisNaFila.alto + 1 && !doisNaFila.max, JSON.stringify(doisNaFila))
  await js('(() => { fila = []; desenha(); "ok" })()')



  // ══ DOIS NUMEROS DISPARAM AO MESMO TEMPO ════════════════════════════
  //
  // A PERGUNTA DO BRUNO, 17/10/2026: "vou imaginar que estou disparando funis num numero, troco pra
  // outro e mando um funil pra outro lead. Quero saber se vao ser disparados simultaneamente. O
  // correto e que sim: cada WhatsApp tem a sua lista de disparos e a sua individualidade."
  //
  // NAO ERAM. Era uma fila com UM consumidor pro app inteiro, entao o funil do numero B so comecava
  // depois que TODOS os de A terminassem. O envio em si sempre esteve certo (cada job carrega o nk
  // e o main.js roteia pra view daquele numero); o defeito era a espera.
  //
  // COMO ESTE TESTE PROVA: o duble do `manda` demora 1,2s DE PROPOSITO e carimba a hora de cada
  // chamada. Com fila unica, o primeiro `manda` do numero B so apareceria depois do ultimo de A.
  // Com fila por numero, os dois primeiros saem quase juntos. A conferencia e na DISTANCIA entre
  // eles, nao em "aconteceu": contar chamada nao distingue paralelo de rapido.
  await js('(() => { fila = []; window.__ver().length = 0; "ok" })()').catch(() => {})
  await espera(200)
  // numero A, dois leads
  await js('(() => { window.__trocaConversa("5511911111111", "Lead A1", "11111111") })()')
  await espera(200)
  await clica('[data-funil=s1]')
  await espera(120)
  // numero B, outro WhatsApp: o vendedor trocou de numero na coluna da esquerda
  await js('(() => { window.__trocaConversa("5511922222222", "Lead B1", "22222222") })()')
  await espera(200)
  await clica('[data-funil=s1]')
  await espera(900)

  const paralelo = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "manda").map(c => ({ nk: String(c.args[0] || ""), t: c.t })))'))
  const pA = paralelo.find((x) => x.nk === '11111111')
  const pB = paralelo.find((x) => x.nk === '22222222')
  conta('os dois numeros comecam a disparar, nao so o primeiro',
    !!pA && !!pB, JSON.stringify(paralelo.map((x) => x.nk)))
  // 1,2s e a duracao de UM envio do duble. Se o B esperasse o A, a distancia seria >= 1200ms.
  const dist = (pA && pB) ? Math.abs(pB.t - pA.t) : -1
  conta('e o segundo nao espera o primeiro terminar (distancia bem menor que um envio)',
    dist >= 0 && dist < 900, dist + 'ms entre o 1o envio de cada numero')

  // E OS DOIS APARECEM NA PILHA AO MESMO TEMPO, cada um com o seu nome: a pilha nasceu como lista
  // justamente prevendo este dia, e agora ela mostra mesmo mais de um rodando.
  const pilhaDupla = await js('(() => { const l = [...document.querySelectorAll(".saindo .item-env")];'
    + ' return { linhas: l.length, rodando: document.querySelectorAll(".saindo .item-env .roda").length } })()')
  conta('a pilha mostra os dois rodando ao mesmo tempo',
    pilhaDupla.rodando >= 2, JSON.stringify(pilhaDupla))

  // DENTRO DO MESMO NUMERO CONTINUA UM POR VEZ. Dois funis a mesma conversa em paralelo
  // intercalariam as mensagens no meio do atendimento, que e pior que esperar.
  await js('(() => { fila = []; window.__ver().length = 0; "ok" })()').catch(() => {})
  await espera(1400)
  await js('(() => { window.__trocaConversa("5511933333333", "Lead C1", "33333333") })()')
  await espera(200)
  await clica('[data-funil=s1]')
  await espera(100)
  await js('(() => { window.__trocaConversa("5511944444444", "Lead C2", "33333333") })()')
  await espera(200)
  await clica('[data-funil=s1]')
  await espera(500)
  const mesmoNk = await js('(() => ({ rodando: document.querySelectorAll(".saindo .item-env .roda").length,'
    + ' esperando: document.querySelectorAll(".saindo .item-env .pt-fila").length }))()')
  conta('dois disparos do MESMO numero continuam um por vez, nunca intercalados',
    mesmoNk.rodando === 1 && mesmoNk.esperando >= 1, JSON.stringify(mesmoNk))

  // ══ E ENTRE UM FUNIL E O PROXIMO TEM 10 SEGUNDOS DE RESPIRO ═════════════════════
  //
  // Regra do Bruno, 26/10/2026: "sempre que eu terminar de mandar um funil completo para um lead e
  // for enviar outro, ou tiver outro funil na fila, eu quero que espere ali pelo menos 10 segundos".
  // Isto nunca existiu, nem aqui nem no inbox: os dois emendavam um job no outro, e foi assim que o
  // socio dele botou 5-6 leads na fila e viu "mandando quase sem delay nenhum".
  //
  // MEDE O TEMPO, nao o desenho do codigo: o duble do `manda` carimba a hora de cada chamada, entao
  // a distancia entre o ULTIMO envio do primeiro funil e o PRIMEIRO do segundo e a resposta. O
  // funil do stub tem 2 passos de 1,2s, entao o segundo job so pode comecar ~16s depois.
  await espera(20000);
  const seq = JSON.parse(await js('JSON.stringify((window.__ver()).filter(c => c.nome === "manda").map(c => ({ alvo: String((c.args[1] || "")).slice(0, 13), t: c.t })))'));
  const doC1 = seq.filter((x) => x.alvo.indexOf('5511933333333') === 0);
  const doC2 = seq.filter((x) => x.alvo.indexOf('5511944444444') === 0);
  conta('os dois funis sairam inteiros', doC1.length === 2 && doC2.length === 2,
    JSON.stringify(seq.map((x) => x.alvo)));
  const respiro = (doC1.length && doC2.length) ? (doC2[0].t - doC1[doC1.length - 1].t) : -1;
  // 16s = os 15s do respiro (ENTRE_FUNIS_MS, que virou 15s em 27/10 a pedido dele: "uns 15
  // segundos entre funis") + o 1,2s que o ultimo envio do primeiro funil ainda levou pra voltar.
  // O valor sai do PROPRIO painel-ui.js: mudar la muda o que o teste cobra, em vez de mentir.
  const entreFunis = Number((require('node:fs').readFileSync(require('node:path').join(__dirname, 'ui', 'painel-ui.js'), 'utf8').match(/const ENTRE_FUNIS_MS = (\d+)/) || [])[1])
  conta('e o segundo so comeca os ' + Math.round(entreFunis / 1000) + 's de respiro depois que o primeiro acabou',
    respiro >= entreFunis + 1000, respiro + 'ms entre o fim de um funil e o inicio do outro (respiro=' + entreFunis + 'ms)')

  // PARAR UM NAO PARA O OUTRO. A bandeirinha era global: clicar no X de um funil derrubava o outro
  // sem ninguem ter pedido.
  await js('(() => { fila = []; window.__ver().length = 0; "ok" })()').catch(() => {})
  await espera(1400)
  await js('(() => { window.__trocaConversa("5511955555555", "Lead D", "55555555") })()')
  await espera(200)
  await clica('[data-funil=s1]')
  await espera(120)
  await js('(() => { window.__trocaConversa("5511966666666", "Lead E", "66666666") })()')
  await espera(200)
  await clica('[data-funil=s1]')
  await espera(400)
  const antesParar = await js('document.querySelectorAll(".saindo .item-env .roda").length')
  await js('(() => { const b = document.querySelector(".saindo .item-env [data-tirafila]"); if (b) b.click() })()')
  await espera(300)
  const depoisParar = await js('(() => ({ rodando: document.querySelectorAll(".saindo .item-env .roda").length,'
    + ' parou: (window.__ver()).filter(c => c.nome === "parar" && c.args[1] === true).map(c => String(c.args[0])) }))()')
  conta('parar o funil de um numero nao para o do outro',
    antesParar >= 2 && depoisParar.parou.length === 1, JSON.stringify({ antesParar, ...depoisParar }))
  await js('(() => { fila = []; "ok" })()').catch(() => {})
  await espera(1400)
  await js('(() => { window.__trocaConversa("5519995983293", "Cliente de Teste", "95983293") })()')
  await espera(300)

  // ══ NUMERO CONECTADO HA POUCO SO RECEBE (20/11/2026, pedido do Bruno: 10 min depois de ler o QR) ══
  // O (49) 98893-1194 foi pareado no PC do Bruno as 17:47 e o funil saiu do PC do Guilherme as 17:51:
  // banido. Com o numero na espera, o clique no funil e no item NAO entra na fila e o rodape diz
  // quanto falta; acabou a espera, volta ao normal.
  ponto = 'espera depois de conectar'
  await js('(() => { window.__trocaConversa("5511977776666", "Recem pareado", "88931194") })()')
  await js('window.__poeEspera(420)')
  await espera(1700)
  const mandaRecem = () => js('(window.__ver()).filter(c => c.nome === "manda" && String(c.args[1] || "").indexOf("5511977776666") === 0).length')
  await clica('[data-aba=funis]')
  await espera(300)
  await clica('[data-funil=s1]')
  await espera(900)
  const rodEspera = await js('document.getElementById("rod").textContent')
  conta('na espera, o funil nao entra na fila', (await mandaRecem()) === 0 && !(await js('document.querySelector(".saindo") ? document.querySelector(".saindo").textContent : ""')).includes('Recem pareado'))
  conta('e o rodape diz quanto falta', /conectado há pouco: funil e envios do painel liberam em 7 min/.test(rodEspera), rodEspera)
  await js('window.__poeEspera(0)')
  await espera(1700)
  await clica('[data-funil=s1]')
  await espera(1600)
  conta('acabou a espera: o funil sai', (await mandaRecem()) >= 1, String(await mandaRecem()))
  await js('(() => { fila = []; "ok" })()').catch(() => {})
  await espera(1400)
  await js('(() => { window.__trocaConversa("5519995983293", "Cliente de Teste", "95983293") })()')
  await espera(300)

  // ── o X de fechar o numero fica aparente ───────────────────────────────────────────────────
  const x = await js('(() => { const e = document.getElementById("fechar"); const s = getComputedStyle(e);'
    + ' return { classe: e.className, borda: s.borderTopWidth, cor: s.color } })()')
  conta('o X de fechar numero se destaca dos outros icones',
    /sair/.test(x.classe) && x.borda !== '0px', JSON.stringify(x))

  // ══ "JA LI ESTA CONVERSA" ═══════════════════════════════════════════════════════════════════
  //
  // O vendedor le a mensagem AQUI DENTRO, no WhatsApp de verdade, e a dash nunca ficava sabendo: o
  // app nao chamava /api/wa/chat/read em lugar nenhum do projeto e o `wa_chats.unread` so crescia.
  // Medido em producao em 19/10/2026, antes deste conserto: 3.487 conversas com nao lida pendente,
  // 10.037 somadas, a pior com 245 e 400 paradas assim ha mais de um mes.
  //
  // O QUE ESTES TESTES PROVAM E O QUANDO, NAO O SE. Marcar cedo demais e pior que nao marcar:
  // passar o olho pela lista abre varias conversas por segundo, e marcar todas apagaria o aviso de
  // quem AINDA espera resposta, que e justamente a informacao que o filtro existe pra dar.
  ponto = 'ja li esta conversa'
  const lidas = () => js('(window.__ver()).filter(c => c.nome === "marcarLida").map(c => String(c.args[0]))')

  // PASSAR O OLHO NAO E LER. Tres conversas, cada uma menos de um pulso na tela: e o que acontece
  // quando o vendedor desce a lista procurando alguem. Nenhuma das tres pode ser marcada.
  // (Medir "ainda nao marcou" por relogio nao funciona aqui: o pulso e de 1,5 s e uma janela curta
  // as vezes ja contem dois. O que importa nao e o cronometro, e o comportamento.)
  await js('window.__trocaConversa("5511900000001", "Passando A")')
  await espera(320)
  await js('window.__trocaConversa("5511900000002", "Passando B")')
  await espera(320)
  await js('window.__trocaConversa("5511900000003", "Passando C")')
  await espera(320)
  await js('window.__trocaConversa("5511988887777", "Ze da Silva")')
  await espera(3200)
  const vistas = await lidas()
  conta('conversa so passada de olho NAO conta como lida',
    !vistas.some((f) => f.indexOf('551190000000') === 0), JSON.stringify(vistas))

  conta('mas a que ficou aberta, marca', vistas.includes('5511988887777'), JSON.stringify(vistas))

  const quantas = (await lidas()).length
  await espera(3200)
  conta('e NAO fica remarcando a cada pulso', (await lidas()).length === quantas, 'eram ' + quantas)

  await js('window.__grupo(true); window.__trocaConversa("120363000000000000", "Equipe")')
  await espera(3200)
  const comGrupo = await lidas()
  conta('grupo NAO e marcado como lido', !comGrupo.some((f) => f.indexOf('1203630000') === 0), JSON.stringify(comGrupo))
  await js('window.__grupo(false)')

  await js('window.__autenticado(false); window.__trocaConversa("5511955554444", "Sem pareamento")')
  await espera(3200)
  conta('numero desconectado NAO marca nada', !(await lidas()).includes('5511955554444'), JSON.stringify(await lidas()))

  await js('window.__autenticado(true)')
  await espera(3400)
  conta('pareado de novo, a conversa na tela volta a ser marcada', (await lidas()).includes('5511955554444'), JSON.stringify(await lidas()))

  await js('window.__trocaConversa("5519995983293", "Cliente de Teste", "95983293")')
  await espera(300)

  // ══ A VERSAO DE COBRADOR NO PAINEL (31/10/2026) ═════════════════════════════════════════════
  // No app do cobrador a aba Pedidos nao cadastra pedido: vira a FICHA DE COBRANCA do cliente da
  // conversa, e o link de pagamento sai NA CONVERSA pela mesma fila dos funis.
  ponto = 'cobranca painel'
  await js('window.__poeCobranca(true)')
  await espera(1900)
  const pc1 = await js('(() => ({ rot: (document.querySelector(".aba[data-aba=pedidos] .aba-rot") || {}).textContent,'
    + ' aba: (document.querySelector(".aba.on") || {}).dataset ? document.querySelector(".aba.on").dataset.aba : "",'
    + ' ficha: !!document.querySelector("#corpo .fx"), nome: (document.querySelector("#corpo .fx-nome b") || {}).textContent,'
    + ' cad: !!document.querySelector("#corpo [data-k=nome]"),'
    + ' pediu: (window.__ver()).filter(c => c.nome === "cobPedido").map(c => String(c.args[0])) }))()')
  conta('cobranca: a aba Pedidos vira Cobranca e abre sozinha', pc1.rot === 'Cobrança' && pc1.aba === 'pedidos', JSON.stringify(pc1))
  conta('cobranca: mostra a ficha do cliente da conversa, nao o cadastro', pc1.ficha && !pc1.cad && pc1.nome === 'Cliente de Teste', JSON.stringify(pc1))
  conta('cobranca: a ficha e buscada pelo telefone da conversa', pc1.pediu.includes('5519995983293'), JSON.stringify(pc1.pediu))
  const mandasAntes = await js('(window.__ver()).filter(c => c.nome === "manda").length')
  await clica('#corpo [data-acao=enviar][data-k=pix]')
  await espera(3200)
  const pc2 = await js('(() => { const v = window.__ver(); return { curto: v.filter(c => c.nome === "cobCurto").length,'
    + ' mandas: v.filter(c => c.nome === "manda").slice(' + mandasAntes + ').map(c => String((c.args[2] || {}).texto || "")) } })()')
  conta('cobranca: "Enviar" o Pix manda o link curto NA CONVERSA, pela fila', pc2.curto >= 1 && pc2.mandas.some((t) => /Pix: https:\/\/sw\.li\/abc$/.test(t)), JSON.stringify(pc2))
  await js('document.querySelector("#corpo .fx").__marca = 1')
  await clica('#corpo [data-acao=agend]')
  await espera(400)
  const pc3 = await js('(() => { const s = (window.__ver()).filter(c => c.nome === "cobSalva"); const u = s[s.length - 1]; return u ? u.args : null })()')
  conta('cobranca: o atalho de retorno grava o agend no pedido', !!pc3 && pc3[0] === '7001' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(String(pc3[1] && pc3[1].agend)), JSON.stringify(pc3))
  // A FICHA DO PAINEL REDESENHA DEPOIS DE GRAVAR (05/11/2026, revisao): a releitura que a propria
  // gravacao pede nao e segurada pelo "esta no meio de algo" (so a de fundo e). O no .fx tem que ser
  // OUTRO (a marca some) e o cabecalho mostrar o retorno que acabou de entrar.
  const pcR = await js('({ nova: !document.querySelector("#corpo .fx").__marca, cab: (document.querySelector("#corpo [data-sec=retorno] .fx-quando") || {}).textContent || "" })')
  conta('painel: depois de gravar o retorno a ficha redesenha com o retorno novo no cabecalho', pcR.nova && /^Amanhã 09:00$/.test(pcR.cab), JSON.stringify(pcR))
  // comentario: salva, limpa o campo e aparece na lista (o segundo clique nao duplica)
  await js('(() => { document.querySelector("#corpo .fx").__marca = 1; const t = document.querySelector("#corpo .fx-com"); t.value = "combinou sexta"; document.querySelector("#corpo [data-acao=comentar]").click() })()')
  await espera(500)
  const pcC = await js('({ nova: !document.querySelector("#corpo .fx").__marca, campo: document.querySelector("#corpo .fx-com").value, lista: [...document.querySelectorAll("#corpo .fx-com-item p")].map(x => x.textContent) })')
  conta('painel: salvar o comentario limpa o campo e a ficha redesenha com ele na lista', pcC.nova && pcC.campo === '' && pcC.lista.join('|') === 'combinou sexta', JSON.stringify(pcC))
  // O PAINEL DE PAGAMENTO COM ICONES (17/11/2026): "Uma parte" abre o painel vazio, com o proximo
  // pagamento; o confirmar grava parcela + retorno + anotacao numa vez e a ficha volta com a barra.
  await js('(() => { document.querySelector("#corpo .fx").__marca = 1; document.querySelector("#corpo [data-acao=pg-modo][data-v=parte]").click() })()')
  await espera(120)
  const pcA = await js('(() => { const s = document.querySelector("#corpo [data-sec=pagamento]"); return { aberto: !s.querySelector(".fx-pg").hidden, campo: s.querySelector(".fx-pg-valor").value, prox: !s.querySelector("[data-linha=prox]").hidden, on: s.querySelector("[data-acao=pg-modo][data-v=parte]").classList.contains("on"), hoje: (s.querySelector("[data-acao=pg-quando].on") || {}).textContent, ocupada: window.SWCob.fichaOcupada(document.querySelector("#corpo .fx")) } })()')
  conta('painel: "Uma parte" abre o painel com o campo vazio, o "Pagou em" em Hoje e a linha do proximo (a ficha fica ocupada)', pcA.aberto && pcA.campo === '' && pcA.prox && pcA.on && pcA.hoje === 'Hoje' && pcA.ocupada === true, JSON.stringify(pcA))
  await js('(() => { const i = document.querySelector("#corpo .fx-pg-valor"); i.value = "100"; i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelectorAll("#corpo [data-acao=pg-prox]")[1].click() })()')
  await espera(120)
  const pcB = await js('(() => { const s = document.querySelector("#corpo [data-sec=pagamento]"); return { bt: s.querySelector("[data-acao=pg-confirma]").textContent.replace(/\u00a0/g, " "), dica: s.querySelector(".fx-pg-dica").textContent.replace(/\u00a0/g, " "), prox: (s.querySelector("[data-acao=pg-prox].on") || {}).textContent } })()')
  conta('painel: digitado 100, o botao diz "Registrar parte · R$ 100,00", a dica diz o que fica faltando e o 7 dias fica marcado', pcB.bt === 'Registrar parte · R$ 100,00' && pcB.dica === 'Fica faltando R$ 297,00.' && pcB.prox === '7 dias', JSON.stringify(pcB))
  await js('document.querySelector("#corpo [data-acao=pg-confirma]").click()')
  await espera(600)
  const pcP = await js('(() => { const s = document.querySelector("#corpo [data-sec=pagamento]"); const u = (window.__ver()).filter(c => c.nome === "cobSalva").pop(); return { nova: !document.querySelector("#corpo .fx").__marca, txt: s.textContent.replace(/\u00a0/g, " "), patch: u && u.args[1], tile: (s.querySelector("[data-acao=pg-modo][data-v=tudo]") || {}).textContent, ocupada: window.SWCob.fichaOcupada(document.querySelector("#corpo .fx")), com: (document.querySelector("#corpo .fx-com-item p") || {}).textContent } })()')
  const hojeIso = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') })()
  conta('painel: confirmada a parte, grava parcela com o dia de hoje + proximo (retorno as 9h) + anotacao, e a ficha volta com a barra e o "Quitou"',
    pcP.nova && pcP.patch && pcP.patch.pagamento_add && pcP.patch.pagamento_add.valor === 100 && pcP.patch.pagamento_add.quando === hojeIso && /T09:00$/.test(String(pcP.patch.agend))
    && pcP.patch.comment_add && /^Pagou R\$\s100,00 em \d\d\/\d\d\. Falta R\$\s297,00, próximo pagamento \d\d\/\d\d\.$/.test(pcP.patch.comment_add.tx) && !('who' in pcP.patch.comment_add)
    && /R\$ 100,00 de R\$ 397,00falta R\$ 297,00/.test(pcP.txt) && pcP.tile === 'Quitou' && pcP.ocupada === false && /^Pagou R\$/.test(String(pcP.com || '').replace(/\u00a0/g, ' ')), JSON.stringify(pcP).slice(0, 400))
  // quitou: o campo ja vem com o que falta; valor diferente avisa (nao bloqueia) e o botao diz o TOTAL
  await js('(() => { document.querySelector("#corpo [data-acao=pg-modo][data-v=tudo]").click(); })()')
  await espera(120)
  const pcV = await js('document.querySelector("#corpo .fx-pg-valor").value')
  // DESCONTO OU PARTE? (06/12/2026): menos do que falta pergunta, o Confirmar fica parado ate escolher; Desconto
  // destrava com o mesmo valor; "Só uma parte" vira Uma parte com o mesmo valor. Nada grava aqui.
  const nAntesD = (await js('(window.__ver()).filter(c => c.nome === "cobSalva").length'))
  await js('(() => { const i = document.querySelector("#corpo .fx-pg-valor"); i.value = "250"; i.dispatchEvent(new Event("input", { bubbles: true })) })()')
  await espera(100)
  const pcD1 = await js('(() => { const s = document.querySelector("#corpo [data-sec=pagamento]"); const bt = s.querySelector("[data-acao=pg-confirma]"); const dz = s.querySelector(".fx-pg-desc"); return { vis: !dz.hidden, bt: bt.textContent, dis: bt.disabled, ems: [...dz.querySelectorAll("em")].map(e => e.textContent.replace(/\\u00a0/g, " ")), dica: s.querySelector(".fx-pg-dica").textContent } })()')
  await js('document.querySelector("#corpo [data-acao=pg-desc][data-v=desconto]").click()')
  await espera(100)
  const pcD2 = await js('(() => { const s = document.querySelector("#corpo [data-sec=pagamento]"); const bt = s.querySelector("[data-acao=pg-confirma]"); return { bt: bt.textContent.replace(/\\u00a0/g, " "), dis: bt.disabled, on: s.querySelector("[data-acao=pg-desc][data-v=desconto]").classList.contains("on") } })()')
  await js('document.querySelector("#corpo [data-acao=pg-desc][data-v=parte]").click()')
  await espera(100)
  const pcD3 = await js('(() => { const s = document.querySelector("#corpo [data-sec=pagamento]"); const bt = s.querySelector("[data-acao=pg-confirma]"); return { bt: bt.textContent.replace(/\\u00a0/g, " "), dis: bt.disabled, tile: (s.querySelector("[data-acao=pg-modo].on") || {}).dataset && s.querySelector("[data-acao=pg-modo].on").dataset.v, valor: s.querySelector(".fx-pg-valor").value, prox: s.querySelector("[data-linha=prox]").hidden, vis: !s.querySelector(".fx-pg-desc").hidden } })()')
  const nDepoisD = await js('(window.__ver()).filter(c => c.nome === "cobSalva").length')
  conta('painel: "Quitou" com menos do que falta pergunta desconto ou parte (Confirmar parado), Desconto destrava com o mesmo valor e "Só uma parte" vira Uma parte, sem gravar',
    pcD1.vis && pcD1.dis && pcD1.bt === 'Desconto ou parte?' && pcD1.ems[0] === 'de R$ 47,00' && pcD1.ems[1] === 'faltam R$ 47,00' && pcD1.dica === ''
    && !pcD2.dis && pcD2.on && pcD2.bt === 'Confirmar pago · R$ 250,00'
    && !pcD3.dis && pcD3.tile === 'parte' && pcD3.valor === '250' && pcD3.prox === false && !pcD3.vis && /^Registrar parte · R\$\s250,00$/.test(pcD3.bt)
    && nDepoisD === nAntesD, JSON.stringify({ pcD1, pcD2, pcD3, nAntesD, nDepoisD }))
  await js('document.querySelector("#corpo [data-acao=pg-modo][data-v=tudo]").click()')
  await espera(100)
  await js('(() => { const i = document.querySelector("#corpo .fx-pg-valor"); i.value = "350"; i.dispatchEvent(new Event("input", { bubbles: true })) })()')
  await espera(120)
  const pcT = await js('(() => { const s = document.querySelector("#corpo [data-sec=pagamento]"); return { bt: s.querySelector("[data-acao=pg-confirma]").textContent.replace(/\u00a0/g, " "), dica: s.querySelector(".fx-pg-dica").textContent.replace(/\u00a0/g, " "), prox: s.querySelector("[data-linha=prox]").hidden } })()')
  conta('painel: "Quitou" vem com o que falta (297), e 350 avisa "A mais" com o botao dizendo o total (100 + 350 = 450), sem a linha do proximo',
    pcV === '297,00' && pcT.bt === 'Confirmar pago · R$ 350,00' && pcT.dica === 'A mais R$ 53,00.' && pcT.prox === true, JSON.stringify({ pcV, pcT }))
  await js('(() => { document.querySelector("#corpo .fx").__marca = 1; document.querySelector("#corpo [data-acao=pg-confirma]").click() })()')
  await espera(600)
  const pcQ = await js('(() => { const u = (window.__ver()).filter(c => c.nome === "cobSalva").pop(); return { nova: !document.querySelector("#corpo .fx").__marca, patch: u && u.args[1], pago: !!document.querySelector("#corpo .fx-pago"), txt: (document.querySelector("#corpo [data-sec=pagamento]") || {}).textContent.replace(/\u00a0/g, " ") } })()')
  conta('painel: confirmado, fecha com parcela do resto + valor_neg no total (100 + 350 = 450) e a ficha redesenha como paga',
    pcQ.nova && pcQ.patch && pcQ.patch.pagamento_add && pcQ.patch.pagamento_add.valor === 350 && pcQ.patch.spg === 'Pago' && pcQ.patch.valor_neg === 450 && pcQ.patch.col === 'Pagos' && pcQ.patch.antes.spg === 'Parcial' && pcQ.pago && /Recebido R\$ 450,00/.test(pcQ.txt), JSON.stringify(pcQ))
  // ══ A LISTA DE CLIENTES NA ABA COBRANCA (14/11/2026) ══ o cobrador com dois numeros via a aba vazia
  // no numero que nao era o da conversa dos clientes ("Nenhum pedido desse telefone na dash"). Agora a
  // agenda dele aparece ali, com os clientes do OUTRO numero mais apagados, e as setas passam o cliente
  // pra este numero (perguntando antes se ele ja conversou no outro).
  ponto = 'lista cobranca'
  const lc = (c) => js('(() => { const it = [...document.querySelectorAll("#corpo .cl-it")]; const nome = (e) => e.querySelector(".cl-abre b").textContent; ' + c + ' })()')
  await js('window.__semPedido(true); window.__trocaConversa("5531988887777", "Eni", "95983293")')
  await espera(2200)
  const l1 = await lc('return { nota: (document.querySelector("#corpo .cl-nota") || {}).textContent || "", seletor: !!document.querySelector("#corpo .cl-ver"),'
    + ' secs: [...document.querySelectorAll("#corpo .cl-sec")].map(e => e.querySelector("b").textContent + ":" + e.querySelector("span").textContent),'
    + ' nomes: it.map(e => nome(e).split(" ")[0] + (e.classList.contains("outro") ? "*" : "")), no: [...document.querySelectorAll("#corpo .cl-no")].map(e => e.textContent),'
    + ' passa: it.filter(e => e.querySelector("[data-passa]")).map(e => nome(e).split(" ")[0]), topo: (document.querySelector("#corpo .cl-topo") || {}).textContent || "",'
    + ' l2: it.map(e => e.querySelector(".cl-l2").textContent), pediu: (window.__ver()).filter(c => c.nome === "cobLista").length }')
  conta('lista: conversa sem pedido mostra a agenda do cobrador, com a frase de antes em cima', /Nenhum pedido desse telefone na dash/.test(l1.nota) && !l1.seletor && l1.pediu >= 1, JSON.stringify(l1))
  conta('lista: na ordem da agenda, so os dele (nem de outro cobrador nem pago)', l1.secs.join('|') === 'Entraram em contato:1|Atrasados:1|Sem retorno:2|Chegando:1', JSON.stringify(l1.secs))
  conta('lista: os clientes do OUTRO numero vem apagados, com o final do numero, e depois dos deste', l1.nomes.join('|') === 'Dani*|Ana|Bia*|Gabriela*|Caio' && l1.no.join('|') === '5679|5679|5679', JSON.stringify(l1))
  conta('lista: o topo diz quantos sao do outro numero', /^3 clientes são de outro número/.test(l1.topo), l1.topo)
  conta('lista: as setas aparecem no do outro numero e em quem ainda nao chamou, nunca no deste', l1.passa.join('|') === 'Dani|Bia|Gabriela|Caio', JSON.stringify(l1.passa))
  conta('lista: a segunda linha diz o valor e o que importa (escreveu, retorno, etapa)', /^R\$\s497,00 · escreveu há 3\d min$/.test(l1.l2[0].replace(/\u00a0/g, ' ')) && /^R\$\s497,00 · retorno ontem 09:00$/.test(l1.l2[1].replace(/\u00a0/g, ' ')) && /^R\$\s497,00 · Entregue em 12\/11$/.test(l1.l2[2].replace(/\u00a0/g, ' ')) && /^R\$\s497,00 · Cobrança$/.test(l1.l2[3].replace(/\u00a0/g, ' ')) && /R\$\s397,00 · Enviado$/.test(l1.l2[4].replace(/\u00a0/g, ' ')), JSON.stringify(l1.l2))
  const lw = await js('(() => { const c = document.getElementById("corpo"), lim = c.getBoundingClientRect().right; let pior = 0; for (const e of c.querySelectorAll(".cl-it, .cl-abre, .cl-no, .cl-passa, .cl-sec, .cl-topo")) { const r = e.getBoundingClientRect(); if (r.width && r.right - lim > pior) pior = r.right - lim } const g = [...c.querySelectorAll(".cl-abre b")].find(b => /Gabriela/.test(b.textContent)); return { sobra: c.scrollWidth - c.clientWidth, pior: Math.round(pior), corta: g.scrollWidth > g.clientWidth, estilo: getComputedStyle(g).textOverflow } })()')
  conta('lista: nada passa da largura do painel e o nome comprido termina em reticencias', lw.sobra <= 0 && lw.pior <= 0 && lw.corta && lw.estilo === 'ellipsis', JSON.stringify(lw))
  // quem nunca chamou: passa direto, sem pergunta
  const nNum0 = await js('(window.__ver()).filter(c => c.nome === "cobNumero").length')
  await lc('it.find(e => /Caio/.test(nome(e))).querySelector("[data-passa]").click(); return 1')
  await espera(500)
  const l2 = await lc('const v = (window.__ver()).filter(c => c.nome === "cobNumero"); const caio = it.find(e => /Caio/.test(nome(e))); return { chamou: v.slice(' + nNum0 + ').map(c => c.args.join(">")), pergunta: !!document.querySelector("#corpo .cl-pergunta"), setas: !!caio.querySelector("[data-passa]"), rod: document.getElementById("rod").textContent }')
  conta('lista: quem nunca chamou passa na hora, sem pergunta, pra este numero', l2.chamou.join('|') === '19900008003>95983293' && !l2.pergunta && !l2.setas && /Caio passou pra este número/.test(l2.rod), JSON.stringify(l2))
  // quem ja conversou no outro: pergunta, e Cancelar nao grava
  await lc('it.find(e => /Bia/.test(nome(e))).querySelector("[data-passa]").click(); return 1')
  await espera(200)
  const l3 = await lc('const q = document.querySelector("#corpo .cl-pergunta"); return { txt: q ? q.textContent : "", depoisDe: q ? q.previousElementSibling.querySelector(".cl-abre b").textContent : "", grav: (window.__ver()).filter(c => c.nome === "cobNumero").length }')
  conta('lista: quem ja conversou no outro numero ganha a pergunta embaixo dele, com o final do numero, e nada e gravado ainda', /^Ele já conversou no número final 5679\. Passando, mande a primeira mensagem por este número/.test(l3.txt) && l3.depoisDe === 'Bia Do Outro' && l3.grav === nNum0 + 1, JSON.stringify(l3))
  await clica('#corpo [data-passa-nao]')
  await espera(150)
  const l4 = await js('({ q: !!document.querySelector("#corpo .cl-pergunta"), grav: (window.__ver()).filter(c => c.nome === "cobNumero").length })')
  conta('lista: Cancelar fecha a pergunta sem gravar', !l4.q && l4.grav === nNum0 + 1, JSON.stringify(l4))
  await lc('it.find(e => /Bia/.test(nome(e))).querySelector("[data-passa]").click(); return 1')
  await espera(150)
  await clica('#corpo [data-passa-sim]')
  await espera(500)
  const l5 = await lc('const bia = it.find(e => /Bia/.test(nome(e))); return { outro: bia.classList.contains("outro"), setas: !!bia.querySelector("[data-passa]"), q: !!document.querySelector("#corpo .cl-pergunta"), ult: (window.__ver()).filter(c => c.nome === "cobNumero").pop().args.join(">") }')
  conta('lista: "Passar" grava e ela deixa de ser apagada', !l5.outro && !l5.setas && !l5.q && l5.ult === '19900008002>95983293', JSON.stringify(l5))
  // a dash recusa: o motivo aparece na pergunta e ela continua apagada
  await js('window.__falhaNumero(1)')
  await lc('it.find(e => /Gabriela/.test(nome(e))).querySelector("[data-passa]").click(); return 1')
  await espera(150)
  await clica('#corpo [data-passa-sim]')
  await espera(500)
  const l6 = await lc('const g = it.find(e => /Gabriela/.test(nome(e))); return { outro: g.classList.contains("outro"), erro: (document.querySelector("#corpo .cl-erro") || {}).textContent || "", txt: (document.querySelector("#corpo .cl-pergunta") || {}).textContent || "" }')
  conta('lista: a dash recusou: o motivo aparece embaixo dela e ela continua apagada', l6.outro && /Esse número não é seu/.test(l6.erro) && /final 5679\./.test(l6.txt), JSON.stringify(l6))
  await clica('#corpo [data-passa-nao]')
  await espera(150)
  // clicar no nome abre a conversa, no numero do cliente
  await lc('it.find(e => /Ana/.test(nome(e))).querySelector(".cl-abre").click(); return 1')
  await lc('it.find(e => /Dani/.test(nome(e))).querySelector(".cl-abre").click(); return 1')
  await espera(200)
  const l7 = await js('(window.__ver()).filter(c => c.nome === "cobAbre").map(c => c.args.join(">"))')
  conta('lista: clicar no nome abre a conversa no numero do cliente (o deste e o do outro)', l7.slice(-2).join('|') === '19900008001>(19) 99598-3293|19900008004>(11) 92733-5679', JSON.stringify(l7))
  // trocou de numero: quem fica apagado e o outro lado
  await js('window.__trocaConversa("5531988887777", "Eni", "1127335679")')
  await espera(1900)
  const l8 = await lc('return it.map(e => nome(e).split(" ")[0] + (e.classList.contains("outro") ? "*" : ""))')
  conta('lista: no outro numero, apagados passam a ser os do primeiro', l8.join('|') === 'Dani|Ana*|Gabriela|Bia*|Caio*', JSON.stringify(l8))
  // conversa COM pedido: a ficha vem primeiro, e "Todos os clientes" troca
  await js('window.__semPedido(false); window.__trocaConversa("5519995983293", "Cliente de Teste", "95983293")')
  await espera(2200)
  const l9 = await js('({ ficha: !!document.querySelector("#corpo .fx"), lista: !!document.querySelector("#corpo .cl"), bts: [...document.querySelectorAll("#corpo .cl-ver button")].map(b => b.textContent + (b.classList.contains("on") ? "*" : "")) })')
  conta('lista: conversa com pedido abre a ficha, com o seletor Este cliente / Todos os clientes', l9.ficha && !l9.lista && l9.bts.join('|') === 'Este cliente*|Todos os clientes', JSON.stringify(l9))
  await clica('#corpo [data-cobver=lista]')
  await espera(300)
  const l10 = await js('({ ficha: !!document.querySelector("#corpo .fx"), itens: document.querySelectorAll("#corpo .cl-it").length, nota: !!document.querySelector("#corpo .cl-nota"), bts: [...document.querySelectorAll("#corpo .cl-ver button")].map(b => b.textContent + (b.classList.contains("on") ? "*" : "")) })')
  conta('lista: "Todos os clientes" troca pra lista, sem a frase de "nenhum pedido"', !l10.ficha && l10.itens === 5 && !l10.nota && l10.bts.join('|') === 'Este cliente|Todos os clientes*', JSON.stringify(l10))
  await clica('#corpo [data-cobver=ficha]')
  await espera(300)
  conta('lista: "Este cliente" volta pra ficha', await js('!!document.querySelector("#corpo .fx") && !document.querySelector("#corpo .cl")'))
  await clica('#corpo [data-cobver=lista]')
  await espera(200)
  await js('window.__trocaConversa("5519995983293", "Cliente de Teste", "95983293"); window.__trocaConversa("5511900001111", "Outro", "95983293")')
  await espera(1900)
  await js('window.__trocaConversa("5519995983293", "Cliente de Teste", "95983293")')
  await espera(1900)
  conta('lista: trocou de conversa, volta pro automatico (a ficha de quem tem pedido)', await js('!!document.querySelector("#corpo .fx") && !document.querySelector("#corpo .cl")'))

  // ══ A ABA AUTOMACOES (11/11/2026) ══ so na versao de cobrador: lista, interruptor, texto e envios
  ponto = 'automacoes painel'
  const au0 = await js('({ visivel: !document.getElementById("aba-auto").hidden && getComputedStyle(document.getElementById("aba-auto")).display !== "none", rot: document.getElementById("aba-auto").textContent.trim() })')
  conta('automacoes: no modo cobranca a aba aparece, com o nome', au0.visivel && au0.rot === 'Automações', JSON.stringify(au0))
  await clica('#aba-auto')
  await espera(400)
  const au1 = await js('(() => ({ aba: document.querySelector(".aba.on").dataset.aba, cabeca: getComputedStyle(document.getElementById("cabeca")).display,'
    + ' itens: [...document.querySelectorAll("#corpo .au-it")].map(e => e.querySelector(".au-nome").textContent + ":" + e.querySelector(".au-sw").getAttribute("aria-checked") + ":" + (e.classList.contains("off") ? "off" : "on")),'
    + ' hoje: [...document.querySelectorAll("#corpo .au-hoje")].map(e => e.textContent), dir: [...document.querySelectorAll("#corpo .au-dir")].map(e => e.textContent),'
    + ' ult: [...document.querySelectorAll("#corpo .au-ult")].map(e => e.textContent), pediu: (window.__ver()).filter(c => c.nome === "autoConfig").length }))()')
  conta('automacoes: abre a aba, sem a busca dos itens, e pede a lista', au1.aba === 'auto' && au1.cabeca === 'none' && au1.pediu >= 1, JSON.stringify(au1))
  conta('automacoes: um cartao por automacao, com o interruptor de cada uma', au1.itens.join('|') === 'Boas-vindas:true:on|Retirar nos Correios:true:on|Pagou:true:off', au1.itens.join('|'))
  conta('automacoes: mostra o que saiu hoje e o que a direcao desligou', au1.hoje.join('|') === '2 hoje' && au1.dir.join('|') === 'Desligada pela direção', JSON.stringify([au1.hoje, au1.dir]))
  conta('automacoes: lista os ultimos envios com o cliente, a automacao e a situacao', au1.ult.length === 1 && /Maria das DoresBoas-vindas/.test(au1.ult[0]) && /Enviada/.test(au1.ult[0]), JSON.stringify(au1.ult))
  await clica('#corpo [data-ver=ret]')
  await espera(150)
  const au2 = await js('[...document.querySelectorAll("#corpo .au-bolha")].map(e => e.textContent)')
  conta('automacoes: "Ver mensagem" abre o texto em balao, com exemplo no lugar da variavel', au2.length === 1 && au2[0] === 'Oi Maria, código AP123456789BR', JSON.stringify(au2))
  await clica('#corpo [data-au=ret]')
  await espera(400)
  const au3 = await js('(() => ({ sw: document.querySelector("#corpo [data-au=ret]").getAttribute("aria-checked"), off: document.querySelector("#corpo [data-au=ret]").closest(".au-it").classList.contains("off"),'
    + ' chamou: (window.__ver()).filter(c => c.nome === "autoLiga").map(c => c.args.join(":")), rod: document.getElementById("rod").textContent, aberto: document.querySelectorAll("#corpo .au-bolha").length }))()')
  conta('automacoes: desligar grava so a dele e o cartao fica desligado', au3.sw === 'false' && au3.off && au3.chamou.join('|') === 'ret:false', JSON.stringify(au3))
  conta('automacoes: o rodape confirma e a mensagem aberta continua aberta', /Retirar nos Correios: desligada/.test(au3.rod) && au3.aberto === 1, JSON.stringify(au3))
  await clica('#corpo [data-au=ret]')
  await espera(400)
  conta('automacoes: ligar de novo volta ao verde', await js('document.querySelector("#corpo [data-au=ret]").getAttribute("aria-checked") === "true" && (window.__ver()).filter(c => c.nome === "autoLiga").pop().args.join(":") === "ret:true"'))
  await clica('#corpo [data-au=pag]')
  await espera(400)
  const au4 = await js('({ sw: document.querySelector("#corpo [data-au=pag]").getAttribute("aria-checked"), rod: document.getElementById("rod").textContent })')
  conta('automacoes: a dash recusou, o interruptor volta e o rodape diz por que', au4.sw === 'true' && /500/.test(au4.rod), JSON.stringify(au4))

  // ══ A ABA CABE NO PAINEL (13/11/2026) ══ o Bruno: "as mensagens nao cabem naquela area lateral
  // direita, eu sempre tenho que usar a barrinha la embaixo para scrollar horizontalmente". Era a
  // linha dos ultimos envios com nome comprido alargando a coluna inteira; o teste antigo so tinha
  // "Maria das Dores" e nunca viu. Mede com nome de cliente de verdade, cartao por cartao: a rolagem
  // do corpo e a borda direita de cada caixa (o <b> do nome passa da borda de proposito, cortado pela
  // linha com reticencias, entao nao entra na conta).
  ponto = 'automacoes largura'
  const recarregaAuto = async () => { await clica('.aba[data-aba=pedidos]'); await espera(120); await clica('#aba-auto'); await espera(450) }
  const largura = () => js('(() => { const c = document.getElementById("corpo"); const lim = c.getBoundingClientRect().right; let pior = 0, quem = "";'
    + ' for (const e of c.querySelectorAll(".au-nota, .au-it, .au-topo, .au-dica, .au-txt, .au-tx, .au-bolha, .au-ult, .au-ult .s, .au-ult .t")) { const b = e.getBoundingClientRect(); if (b.width && b.right - lim > pior) { pior = b.right - lim; quem = String(e.className || e.tagName) } }'
    + ' return { sobra: c.scrollWidth - c.clientWidth, pior: Math.round(pior), quem } })()')
  await js('window.__poeAuto({ longo: true })')
  await recarregaAuto()
  const lg0 = await js('[...document.querySelectorAll("#corpo .au-ult")].length')
  const lg = []
  for (const id of ['', 'rec', 'ret', 'pag']) {
    if (id) { await clica('#corpo [data-ver=' + id + ']'); await espera(120) }
    lg.push({ id, ...(await largura()) })
    if (id) { await clica('#corpo [data-ver=' + id + ']'); await espera(80) }
  }
  conta('automacoes: com nome comprido nos ultimos envios, nada passa da largura do painel (fechada e com cada mensagem aberta)',
    lg0 === 3 && lg.every((x) => x.sobra <= 0 && x.pior <= 0), JSON.stringify(lg))
  const lgNome = await js('(() => { const q = document.querySelectorAll("#corpo .au-ult .q b")[1]; return { corta: q.scrollWidth > q.clientWidth, estilo: getComputedStyle(q).textOverflow, embaixo: document.querySelectorAll("#corpo .au-ult .q i")[1].textContent } })()')
  conta('automacoes: o nome comprido e cortado com reticencias, e a mensagem que saiu fica inteira na linha de baixo', lgNome.corta && lgNome.estilo === 'ellipsis' && lgNome.embaixo === 'Retirar nos Correios', JSON.stringify(lgNome))

  // ══ EDITAR A MENSAGEM (13/11/2026) ══ "eu quero que tanto eu quanto os meus cobradores tenham
  // autonomia para poder editar essas mensagens". O cobrador salva a versao dele.
  ponto = 'automacoes editar'
  const textoCalls = () => js('(window.__ver()).filter(c => c.nome === "autoTexto").map(c => c.args)')
  const escreve = (v) => js('(() => { const e = document.querySelector("#corpo [data-area]"); e.focus(); e.value = ' + JSON.stringify(v) + '; e.setSelectionRange(e.value.length, e.value.length); e.dispatchEvent(new Event("input")); })()')
  await clica('#corpo [data-ver=rec]')
  await espera(150)
  const ed0 = await js('(() => ({ lapis: [...document.querySelectorAll("#corpo [data-ed]")].map(b => b.dataset.tipo + ":" + b.dataset.ed + ":" + b.textContent.trim()),'
    + ' rot: [...document.querySelectorAll("#corpo .au-tx .au-rot")].map(e => e.textContent), bolhas: [...document.querySelectorAll("#corpo .au-bolha")].map(e => e.textContent), caixa: !!document.querySelector("#corpo [data-area]") }))()')
  conta('editar: cada texto da automacao aberta tem o seu Editar, com o balao de exemplo como antes',
    ed0.lapis.join('|') === 'rec:saudacao:Editar|rec:apresenta:Editar' && ed0.rot.join('|') === 'Saudação|Apresentação' && ed0.bolhas.join('|') === 'Bom dia Maria da Silva|Aqui quem fala é o Elias.' && !ed0.caixa, JSON.stringify(ed0))
  await clica('#corpo [data-ed=saudacao]')
  await espera(150)
  const ed1 = await js('(() => { const a = document.querySelector("#corpo [data-area]"); const c = document.getElementById("corpo"); return { valor: a && a.value, foco: document.activeElement === a,'
    + ' vars: [...document.querySelectorAll("#corpo [data-var]")].map(b => b.dataset.var + "=" + b.textContent), bolhas: [...document.querySelectorAll("#corpo .au-bolha")].map(e => e.textContent),'
    + ' botoes: [...document.querySelectorAll("#corpo .au-acoes button, #corpo .au-pe button")].map(b => b.textContent.trim()), lapis: document.querySelectorAll("#corpo [data-ed]").length,'
    + ' cabe: a.getBoundingClientRect().right <= c.getBoundingClientRect().right && c.scrollWidth <= c.clientWidth && a.scrollWidth <= a.clientWidth } })()')
  conta('editar: o lapis troca o balao pela caixa com o texto como e gravado, ja com o cursor nela', ed1.valor === '{saudacao} {nome}' && ed1.foco && ed1.bolhas.join('|') === 'Aqui quem fala é o Elias.' && ed1.lapis === 1, JSON.stringify(ed1))
  conta('editar: embaixo, o que da pra colocar (com nome de gente) e Salvar / Cancelar', ed1.vars.join('|') === 'saudacao=Bom dia / Boa tarde|primeiro=Primeiro nome|nome=Nome completo' && ed1.botoes.join('|') === 'Salvar|Cancelar', JSON.stringify([ed1.vars, ed1.botoes]))
  conta('editar: a caixa cabe na coluna e nao rola pro lado', ed1.cabe, JSON.stringify(ed1))
  await escreve('{saudacao}, ')
  await clica('#corpo [data-var=primeiro]')
  const ed2 = await js('(() => { const a = document.querySelector("#corpo [data-area]"); return { valor: a.value, foco: document.activeElement === a, cursor: a.selectionStart } })()')
  conta('editar: o botao coloca a palavra onde esta o cursor e a caixa continua com o foco', ed2.valor === '{saudacao}, {primeiro}' && ed2.foco && ed2.cursor === ed2.valor.length, JSON.stringify(ed2))
  // o redesenho de fundo (o pulso do painel) nao troca a caixa de quem esta escrevendo
  await js('(() => { const a = document.querySelector("#corpo [data-area]"); a.__mesma = 1; a.setSelectionRange(3, 3); desenha() })()')
  const ed3 = await js('(() => { const a = document.querySelector("#corpo [data-area]"); return { mesma: a.__mesma === 1, valor: a.value, foco: document.activeElement === a, cursor: a.selectionStart } })()')
  conta('editar: o painel se redesenhando por baixo nao troca a caixa nem leva o cursor de quem esta escrevendo', ed3.mesma && ed3.valor === '{saudacao}, {primeiro}' && ed3.foco && ed3.cursor === 3, JSON.stringify(ed3))
  // com texto mexido, abrir outro lapis ou fechar o cartao nao joga fora o que ele escreveu
  await clica('#corpo [data-ed=apresenta]')
  await espera(120)
  const ed4 = await js('({ valor: document.querySelector("#corpo [data-area]").value, rod: document.getElementById("rod").textContent, caixas: document.querySelectorAll("#corpo [data-area]").length })')
  await clica('#corpo [data-ver=rec]')
  await espera(120)
  const ed5 = await js('({ caixa: (document.querySelector("#corpo [data-area]") || {}).value, aberto: document.querySelectorAll("#corpo .au-txt").length })')
  conta('editar: com texto mexido, o outro lapis e o "Ver mensagem" nao fecham a caixa e o rodape pede pra salvar ou cancelar',
    ed4.valor === '{saudacao}, {primeiro}' && ed4.caixas === 1 && /Salve ou cancele/.test(ed4.rod) && ed5.caixa === '{saudacao}, {primeiro}' && ed5.aberto === 1, JSON.stringify([ed4, ed5]))
  // o servidor recusa: a frase dele aparece e o texto fica na caixa
  await escreve('Oi {Nome}')
  await clica('#corpo [data-salva=um]')
  await espera(350)
  const ed6 = await js('({ erro: (document.querySelector("#corpo .au-erro") || {}).textContent, valor: (document.querySelector("#corpo [data-area]") || {}).value, travado: !!document.querySelector("#corpo [data-area][readonly]") })')
  conta('editar: palavra entre chaves que a mensagem nao conhece, a tela mostra a frase do servidor e o texto continua na caixa', /não sabe preencher \{Nome\}/.test(ed6.erro || '') && ed6.valor === 'Oi {Nome}' && !ed6.travado, JSON.stringify(ed6))
  await escreve('   ')
  const antesSemTexto = (await textoCalls()).length
  await clica('#corpo [data-salva=um]')
  await espera(150)
  const ed7 = await js('({ erro: (document.querySelector("#corpo .au-erro") || {}).textContent })')
  conta('editar: texto vazio nem vai pro servidor (pra nao sair, desliga)', /desligue a automação/.test(ed7.erro || '') && (await textoCalls()).length === antesSemTexto, JSON.stringify(ed7))
  await escreve('{saudacao}, {primeiro}!')
  conta('editar: voltar a escrever apaga o aviso', await js('!document.querySelector("#corpo .au-erro")'))
  await clica('#corpo [data-salva=um]')
  await espera(40)
  const ed8 = await js('({ travado: !!document.querySelector("#corpo [data-area][readonly]"), dis: [...document.querySelectorAll("#corpo .au-acoes button")].every(b => b.disabled) })')
  conta('editar: enquanto salva, a caixa e os botoes ficam travados', ed8.travado && ed8.dis, JSON.stringify(ed8))
  await espera(400)
  const ed9 = await js('(() => ({ caixa: !!document.querySelector("#corpo [data-area]"), bolhas: [...document.querySelectorAll("#corpo .au-bolha")].map(e => e.textContent), selo: [...document.querySelectorAll("#corpo .au-meu")].map(e => e.textContent), rod: document.getElementById("rod").textContent }))()')
  const ch9 = (await textoCalls()).pop()
  conta('editar: salvou, manda so o campo e o texto (a versao dele) e o balao volta com o texto novo e o selo "Seu texto"',
    JSON.stringify(ch9) === JSON.stringify(['saudacao', '{saudacao}, {primeiro}!', { todos: false, padrao: false }]) && !ed9.caixa && ed9.bolhas.join('|') === 'Bom dia, Maria!|Aqui quem fala é o Elias.' && ed9.selo.join('|') === 'Seu texto' && /Texto salvo/.test(ed9.rod), JSON.stringify([ch9, ed9]))
  // cancelar nao grava
  await clica('#corpo [data-ed=apresenta]')
  await espera(120)
  await escreve('Texto que eu desisti')
  const antesCanc = (await textoCalls()).length
  await clica('#corpo [data-cancela]')
  await espera(120)
  const ed10 = await js('({ caixa: !!document.querySelector("#corpo [data-area]"), bolhas: [...document.querySelectorAll("#corpo .au-bolha")].map(e => e.textContent) })')
  conta('editar: Cancelar fecha sem gravar nada', !ed10.caixa && ed10.bolhas[1] === 'Aqui quem fala é o Elias.' && (await textoCalls()).length === antesCanc, JSON.stringify(ed10))
  // voltar ao padrao so aparece no texto que e dele
  await clica('#corpo [data-ed=apresenta]')
  await espera(120)
  const semVolta = await js('!document.querySelector("#corpo [data-salva=padrao]")')
  await js('document.querySelector("#corpo [data-area]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
  await espera(120)
  const escFechou = await js('!document.querySelector("#corpo [data-area]")')
  await clica('#corpo [data-ed=saudacao]')
  await espera(120)
  const comVolta = await js('(document.querySelector("#corpo [data-salva=padrao]") || {}).textContent')
  conta('editar: "Voltar ao padrão" so existe no texto que ele mudou, e o Esc fecha a caixa sem mudanca', semVolta && escFechou && comVolta === 'Voltar ao padrão', JSON.stringify([semVolta, escFechou, comVolta]))
  await clica('#corpo [data-salva=padrao]')
  await espera(450)
  const ed11 = await js('(() => ({ bolhas: [...document.querySelectorAll("#corpo .au-bolha")].map(e => e.textContent), selo: document.querySelectorAll("#corpo .au-meu").length, rod: document.getElementById("rod").textContent }))()')
  const ch11 = (await textoCalls()).pop()
  conta('editar: voltar ao padrao apaga a versao dele e o balao mostra o texto da casa', ch11[0] === 'saudacao' && ch11[2].padrao === true && ch11[2].todos === false && ed11.bolhas[0] === 'Bom dia Maria da Silva' && ed11.selo === 0 && /Voltou ao texto padrão/.test(ed11.rod), JSON.stringify([ch11, ed11]))
  // automacao de um texto so: sem o rotulo repetindo o nome do cartao, com o lapis
  await clica('#corpo [data-ver=ret]')
  await espera(150)
  const ed12 = await js('({ rot: document.querySelectorAll("#corpo .au-tx .au-rot").length, lapis: [...document.querySelectorAll("#corpo [data-ed]")].map(b => b.dataset.ed) })')
  conta('editar: automacao de um texto so nao repete o nome no rotulo e tem o lapis', ed12.rot === 0 && ed12.lapis.join('|') === 'ret1', JSON.stringify(ed12))

  // ══ A DIRECAO, VENDO A ABA DE UM COBRADOR ══ escolhe: pra todos (o texto da casa) ou so pra ele
  ponto = 'automacoes editar direcao'
  await js('window.__poeAuto({ dir: true })')
  await recarregaAuto()
  await clica('#corpo [data-ver=pag]')
  await espera(150)
  await clica('#corpo [data-ed=pagou]')
  await espera(150)
  const dr1 = await js('(() => { const c = document.getElementById("corpo"); return { botoes: [...document.querySelectorAll("#corpo .au-acoes button, #corpo .au-pe button")].map(b => b.textContent.trim()), cabe: c.scrollWidth <= c.clientWidth && [...document.querySelectorAll("#corpo .au-acoes button")].every(b => b.getBoundingClientRect().right <= c.getBoundingClientRect().right) } })()')
  conta('direcao: a caixa oferece "Salvar pra todos" e "Só para Haynan", cabendo na coluna', dr1.botoes.join('|') === 'Salvar pra todos|Só para Haynan|Cancelar' && dr1.cabe, JSON.stringify(dr1))
  await escreve('Valeu, {primeiro}!')
  await clica('#corpo [data-salva=um]')
  await espera(450)
  const dr2 = await js('({ selo: [...document.querySelectorAll("#corpo .au-meu")].map(e => e.textContent), bolha: (document.querySelector("#corpo .au-bolha") || {}).textContent })')
  const chD2 = (await textoCalls()).pop()
  conta('direcao: "Só para Haynan" grava a versao dele e o selo diz de quem e o texto', chD2[0] === 'pagou' && chD2[2].todos === false && dr2.selo.join('|') === 'Texto de Haynan' && dr2.bolha === 'Valeu, Maria!', JSON.stringify([chD2, dr2]))
  await clica('#corpo [data-ed=pagou]')
  await espera(150)
  await escreve('Pagamento recebido, {primeiro}. Obrigado!')
  await clica('#corpo [data-salva=todos]')
  await espera(450)
  const dr3 = await js('({ selo: document.querySelectorAll("#corpo .au-meu").length, bolha: (document.querySelector("#corpo .au-bolha") || {}).textContent, rod: document.getElementById("rod").textContent })')
  const chD3 = (await textoCalls()).pop()
  conta('direcao: "Salvar pra todos" troca o texto da casa, o selo some e o rodape confirma', chD3[0] === 'pagou' && chD3[2].todos === true && chD3[2].padrao === false && dr3.selo === 0 && dr3.bolha === 'Pagamento recebido, Maria. Obrigado!' && /Texto salvo pra todos/.test(dr3.rod), JSON.stringify([chD3, dr3]))

  // ══ SERVIDOR QUE AINDA NAO SABE EDITAR ══ a aba fica como era: so o balao
  await js('window.__poeAuto({ dir: false, velho: true })')
  await recarregaAuto()
  await clica('#corpo [data-ver=rec]')
  await espera(150)
  const vl = await js('({ lapis: document.querySelectorAll("#corpo [data-ed]").length, bolhas: document.querySelectorAll("#corpo .au-bolha").length, rot: [...document.querySelectorAll("#corpo .au-tx .au-rot")].map(e => e.textContent) })')
  conta('editar: com servidor antigo a aba fica como era, sem lapis', vl.lapis === 0 && vl.bolhas === 2 && vl.rot.join('|') === 'Saudação|Apresentação', JSON.stringify(vl))
  await js('window.__poeAuto({ velho: false, longo: false })')
  await js('window.__poeCobranca(false)')
  await espera(1900)
  const au5 = await js('({ escondida: document.getElementById("aba-auto").hidden, aba: document.querySelector(".aba.on").dataset.aba, cartoes: document.querySelectorAll("#corpo .au-it").length })')
  conta('automacoes: saindo do modo cobranca a aba some e o painel volta pros itens', au5.escondida && au5.aba === 'itens' && au5.cartoes === 0, JSON.stringify(au5))
  const pc4 = await js('(document.querySelector(".aba[data-aba=pedidos] .aba-rot") || {}).textContent')
  conta('fora do modo cobranca a aba volta a ser Pedidos', pc4 === 'Pedidos', pc4)

  // ══ A DIRECAO CHEGA NA ABA SEM "VER COMO" E SEM NUMERO (13/11/2026, rodada 2) ══ o Bruno: "para
  // mim, como diretor, esta quase impossivel (...) tenho que ver como um dos meus cobradores, clicar em
  // um dos numeros. Ai sim eu vou ter ali a area de automacoes". Fora da versao de cobrador, a aba da
  // direcao e a da CASA, com o seletor Todos / cobrador na propria aba.
  ponto = 'automacoes direcao casa'
  await js('window.__poeDirecao(true)')
  await espera(1900)
  const dc0 = await js('({ visivel: !document.getElementById("aba-auto").hidden && getComputedStyle(document.getElementById("aba-auto")).display !== "none", pedidos: document.querySelector(".aba[data-aba=pedidos] .aba-rot").textContent })')
  conta('direcao: a aba Automacoes aparece fora da versao de cobrador (e a aba do lado continua Pedidos)', dc0.visivel && dc0.pedidos === 'Pedidos', JSON.stringify(dc0))
  await clica('#aba-auto')
  await espera(450)
  const casaVe = () => js('(() => ({ quem: [...document.querySelectorAll("#corpo [data-quem]")].map(b => b.textContent + ":" + b.getAttribute("aria-pressed")),'
    + ' itens: [...document.querySelectorAll("#corpo .au-it")].map(e => e.querySelector(".au-nome").textContent + ":" + e.querySelector(".au-sw").getAttribute("aria-checked") + ":" + (e.classList.contains("off") ? "off" : "on")),'
    + ' hoje: [...document.querySelectorAll("#corpo .au-hoje")].map(e => e.textContent), avisos: [...document.querySelectorAll("#corpo .au-dir")].map(e => e.textContent),'
    + ' nota: (document.querySelector("#corpo .au-nota") || {}).textContent, ult: [...document.querySelectorAll("#corpo .au-ult .q")].map(e => e.querySelector("b").textContent + " > " + e.querySelector("i").textContent),'
    + ' pediu: (window.__ver()).filter(c => c.nome === "autoConfig").map(c => c.quem).slice(-1)[0], sobra: document.getElementById("corpo").scrollWidth - document.getElementById("corpo").clientWidth }))()')
  const dc1 = await casaVe()
  conta('direcao: a aba abre na CASA, com o seletor (Todos marcado) e um botao por cobrador', dc1.quem.join('|') === 'Todos:true|Haynan:false|Bryan:false' && dc1.pediu === '', JSON.stringify(dc1))
  conta('direcao: o interruptor e o da operacao (Pagou desligada pra todos) e ninguem aparece como "desligada pela direcao"',
    dc1.itens.join('|') === 'Boas-vindas:true:on|Retirar nos Correios:true:on|Pagou:false:off' && !dc1.avisos.some((a) => /pela direção/.test(a)), JSON.stringify([dc1.itens, dc1.avisos]))
  conta('direcao: diz quem desligou a dele, soma o que saiu por todos e a frase fala do cobrador', dc1.avisos.join('|') === 'Bryan desligou no app' && dc1.hoje.join('|') === '5 hoje|1 hoje' && /quando o cobrador está livre/.test(dc1.nota), JSON.stringify([dc1.avisos, dc1.hoje, dc1.nota]))
  conta('direcao: os ultimos envios sao de todos, com quem mandou, e nada passa da largura', dc1.ult.join('|') === 'Maria das Dores > Boas-vindas · Haynan|Jose Carlos > Pagou · Bryan' && dc1.sobra <= 0, JSON.stringify([dc1.ult, dc1.sobra]))
  // o interruptor da casa
  await clica('#corpo [data-au=pag]')
  await espera(400)
  const dc2 = await js('(() => ({ sw: document.querySelector("#corpo [data-au=pag]").getAttribute("aria-checked"), ch: (window.__ver()).filter(c => c.nome === "autoLiga").map(c => c.args.join(":") + "@" + c.quem).pop(), rod: document.getElementById("rod").textContent }))()')
  conta('direcao: ligar na casa liga PRA TODOS (sem nome de cobrador no pedido) e o rodape diz', dc2.sw === 'true' && dc2.ch === 'pag:true@' && /Pagou: ligada pra todos/.test(dc2.rod), JSON.stringify(dc2))
  // o texto da casa: quem usa outro texto aparece, e o botao e "Salvar pra todos"
  await clica('#corpo [data-ver=pag]')
  await espera(150)
  const dc3 = await js('({ selo: [...document.querySelectorAll("#corpo .au-meu")].map(e => e.textContent), bolha: (document.querySelector("#corpo .au-bolha") || {}).textContent })')
  conta('direcao: na casa o texto e o de todos, e a tela diz quem usa outro', dc3.selo.join('|') === 'Bryan usa outro texto' && dc3.bolha === 'Pagamento recebido, Maria. Obrigado!', JSON.stringify(dc3))
  await clica('#corpo [data-ed=pagou]')
  await espera(150)
  const dc4 = await js('[...document.querySelectorAll("#corpo .au-acoes button, #corpo .au-pe button")].map(b => b.textContent.trim())')
  conta('direcao: editando na casa, o botao e "Salvar pra todos" e Cancelar', dc4.join('|') === 'Salvar pra todos|Cancelar', JSON.stringify(dc4))
  await escreve('Recebemos, {primeiro}!')
  await clica('#corpo [data-salva=todos]')
  await espera(450)
  const dc5 = await js('(() => ({ selo: document.querySelectorAll("#corpo .au-meu").length, bolha: (document.querySelector("#corpo .au-bolha") || {}).textContent, rod: document.getElementById("rod").textContent, ch: (window.__ver()).filter(c => c.nome === "autoTexto").map(c => [c.args[0], c.args[1], c.args[2].todos, c.quem].join("|")).pop() }))()')
  conta('direcao: salvou pra todos, o texto da casa muda e o texto proprio do cobrador sai', dc5.ch === 'pagou|Recebemos, {primeiro}!|true|' && dc5.selo === 0 && dc5.bolha === 'Recebemos, Maria!' && /Texto salvo pra todos/.test(dc5.rod), JSON.stringify(dc5))
  // escolhe um cobrador na propria aba, sem "ver como"
  await clica('#corpo [data-quem=bc]')
  await espera(40)
  const dc6a = await js('({ quem: [...document.querySelectorAll("#corpo [data-quem]")].map(b => b.textContent + ":" + b.getAttribute("aria-pressed")), carregando: /Carregando/.test(document.getElementById("corpo").textContent) })')
  await espera(450)
  const dc6 = await casaVe()
  conta('direcao: clicou no cobrador, o seletor marca ele na hora (com "Carregando") e pede a aba DELE', dc6a.quem.join('|') === 'Todos:false|Haynan:false|Bryan:true' && dc6a.carregando && dc6.pediu === 'bc', JSON.stringify([dc6a, dc6.pediu]))
  conta('direcao: a aba do cobrador mostra o interruptor dele (Retirar desligada por ele) e so os envios dele', dc6.itens.join('|') === 'Boas-vindas:true:on|Retirar nos Correios:false:off|Pagou:true:on' && dc6.ult.join('|') === 'Jose Carlos > Pagou' && dc6.avisos.length === 0, JSON.stringify(dc6))
  await clica('#corpo [data-au=ret]')
  await espera(400)
  const dc7 = await js('(window.__ver()).filter(c => c.nome === "autoLiga").map(c => c.args.join(":") + "@" + c.quem).pop()')
  conta('direcao: o interruptor na aba do cobrador mexe so no dele', dc7 === 'ret:true@bc', dc7)
  await clica('#corpo [data-ver=ret]')
  await espera(150)
  await clica('#corpo [data-ed=ret1]')
  await espera(150)
  const dc8 = await js('[...document.querySelectorAll("#corpo .au-acoes button, #corpo .au-pe button")].map(b => b.textContent.trim())')
  conta('direcao: editando na aba do cobrador, escolhe "Salvar pra todos" ou "Só para Bryan"', dc8.join('|') === 'Salvar pra todos|Só para Bryan|Cancelar', JSON.stringify(dc8))
  await escreve('Oi {primeiro}, passa na agência hoje?')
  // texto mexido: trocar de pessoa nao joga fora o que ela escreveu
  await clica('#corpo [data-quem=hc]')
  await espera(200)
  const dc9 = await js('({ caixa: (document.querySelector("#corpo [data-area]") || {}).value, rod: document.getElementById("rod").textContent, quem: [...document.querySelectorAll("#corpo [data-quem]")].find(b => b.getAttribute("aria-pressed") === "true").textContent })')
  conta('direcao: com texto mexido, trocar de pessoa no seletor nao fecha a caixa', dc9.caixa === 'Oi {primeiro}, passa na agência hoje?' && /Salve ou cancele/.test(dc9.rod) && dc9.quem === 'Bryan', JSON.stringify(dc9))
  await clica('#corpo [data-salva=um]')
  await espera(450)
  const dc10 = await js('(() => ({ selo: [...document.querySelectorAll("#corpo .au-meu")].map(e => e.textContent), ch: (window.__ver()).filter(c => c.nome === "autoTexto").map(c => [c.args[0], c.args[2].todos, c.quem].join("|")).pop() }))()')
  conta('direcao: "Só para Bryan" grava a versao dele, com o nome dele no pedido', dc10.ch === 'ret1|false|bc' && dc10.selo.join('|') === 'Texto de Bryan', JSON.stringify(dc10))
  await clica('#corpo [data-quem=casa]')
  await espera(500)
  const dc11 = await casaVe()
  conta('direcao: voltando pra Todos, a casa aparece de novo', dc11.quem.join('|') === 'Todos:true|Haynan:false|Bryan:false' && dc11.pediu === 'casa' && dc11.itens.join('|') === 'Boas-vindas:true:on|Retirar nos Correios:true:on|Pagou:true:on', JSON.stringify(dc11))

  // ══ O PAINEL SEM NUMERO ABERTO ══ so a direcao ve: ele diz que nao tem numero, em vez de "carregando"
  ponto = 'painel sem numero'
  // (o "Texto salvo" de agora ha pouco fica 10 s seguro no rodape; solta pra ver o recado do estado)
  await js('avisoAte = 0; window.__poeSemNumero(true)')
  await espera(1900)
  const sn = await js('(() => ({ lead: document.getElementById("lead").textContent, rod: document.getElementById("rod").textContent, pt: document.getElementById("pt").className,'
    + ' fechar: getComputedStyle(document.getElementById("fechar")).display, recarregar: getComputedStyle(document.getElementById("recarregar")).display, esconder: getComputedStyle(document.getElementById("esconder")).display,'
    + ' aba: document.querySelector(".aba.on").dataset.aba, cartoes: document.querySelectorAll("#corpo .au-it").length, auto: !document.getElementById("aba-auto").hidden }))()')
  conta('sem numero: o painel diz "Nenhum número aberto" (no topo e no rodape) e o pontinho fica neutro', /Nenhum número aberto/.test(sn.lead) && sn.rod === 'nenhum número aberto' && /nada/.test(sn.pt), JSON.stringify(sn))
  conta('sem numero: fechar e recarregar somem (nao ha numero), esconder o painel continua', sn.fechar === 'none' && sn.recarregar === 'none' && sn.esconder !== 'none', JSON.stringify(sn))
  conta('sem numero: a aba Automacoes continua aberta e cheia', sn.aba === 'auto' && sn.cartoes === 3 && sn.auto, JSON.stringify(sn))
  await js('window.__poeSemNumero(false)')
  await espera(1900)
  const sn2 = await js('({ fechar: getComputedStyle(document.getElementById("fechar")).display, rod: document.getElementById("rod").textContent, pt: document.getElementById("pt").className })')
  conta('abriu um numero: os botoes do numero voltam', sn2.fechar !== 'none' && !/nada/.test(sn2.pt), JSON.stringify(sn2))
  // a direcao entra no "ver como" de um cobrador com a aba aberta: fica nela, agora na aba dele
  await js('window.__poeAuto({ dir: true }); window.__poeCobranca(true)')
  await espera(1900)
  const vc = await js('({ aba: document.querySelector(".aba.on").dataset.aba, cartoes: document.querySelectorAll("#corpo .au-it").length })')
  conta('direcao: entrando no "ver como" de um cobrador com a aba aberta, continua na aba (nao e jogada pra ficha)', vc.aba === 'auto' && vc.cartoes === 3, JSON.stringify(vc))
  await js('window.__poeAuto({ dir: false }); window.__poeCobranca(false)')
  await espera(1900)
  // deixou de ser direcao (saiu da conta, entrou um vendedor): a aba some e o painel volta pros itens
  await js('window.__poeDirecao(false)')
  await espera(1900)
  const dcF = await js('({ escondida: document.getElementById("aba-auto").hidden, aba: document.querySelector(".aba.on").dataset.aba })')
  conta('quem nao e direcao nem cobrador nao ve a aba (e o painel volta pros itens)', dcF.escondida && dcF.aba === 'itens', JSON.stringify(dcF))
  await js('(() => { const b = document.querySelector(".aba[data-aba=itens]"); if (b) b.click() })()')
  await espera(200)

  conta('nenhum erro de javascript na tela', erros.length === 0, erros.join(' | ').slice(0, 200))

  // ══ A CASCA (barra lateral): encolher e voltar ═════════════════════════════════════════════
  ponto = 'casca'
  const w2 = new BrowserWindow({
    show: false, width: 1200, height: 900,
    webPreferences: { preload: path.join(__dirname, 'teste-casca-preload.js'), sandbox: false, contextIsolation: true },
  })
  const erros2 = []
  w2.webContents.on('console-message', (ev) => {
    if (ev && (ev.level === 'error' || ev.level === 'warning')) erros2.push(String(ev.message || ''))
  })
  await w2.loadFile(path.join(PROJ, 'src/ui/index.html'))
  const js2 = (c) => w2.webContents.executeJavaScript(c, true)
  await espera(1200)

  const temBt = await js2('!!document.getElementById("encolhe") && !!document.getElementById("fresta")')
  conta('a casca tem o botao de encolher e a abinha de voltar', temBt)

  // ── AQUECIMENTO tem area propria, e o interruptor so existe pra quem pode receber ──────────
  const sec = await js2('(() => ({'
    + ' cabecalhos: [...document.querySelectorAll(".vend span:first-child")].map(e => e.textContent.trim()),'
    + ' aquecCor: (() => { const h = document.querySelector(".vend.aquec"); return h ? getComputedStyle(h).color : "" })(),'
    + ' aquecQtd: (document.querySelector(".vend.aquec .qtd")||{}).textContent || "",'
    + ' chaves: document.querySelectorAll(".num .sw").length,'
    + ' selos: document.querySelectorAll(".num .sw-off").length }))()')
  conta('o aquecimento ganha cabecalho proprio', sec.cabecalhos.includes('Aquecimento'), JSON.stringify(sec.cabecalhos))
  conta('na cor do aquecimento, nao na cinza dos vendedores', sec.aquecCor === 'rgb(245, 158, 11)', sec.aquecCor)
  conta('e diz quantos leads chegaram hoje', /10 leads/.test(sec.aquecQtd), sec.aquecQtd)
  // 3 em uso + 1 em aquecimento = 4 interruptores; o "Em analise" fica com o selo
  // 3 em uso + 1 em aquecimento = 4 interruptores; "Em analise" e "Restrito" ficam com o selo
  // +2 selos: os dois de "Disponiveis" tambem nao recebem lead ate alguem marcar Em uso.
  conta('interruptor so pra quem pode receber', sec.chaves === 5 && sec.selos === 4, JSON.stringify(sec))

  // ── A PRATELEIRA "DISPONIVEIS" (24/10/2026, pedido do Bruno) ──────────────────────────────────
  // "preciso conectar esses numeros para que, ai sim, eu atribua a um dos meus vendedores".
  const pra = await js2('(() => { const h = [...document.querySelectorAll(".vend")];'
    + ' const d = document.querySelector(".vend.disp");'
    + ' return { titulos: h.map(e => e.querySelector("span").textContent.trim()),'
    + '   ultimo: (() => { const p = h.filter(e => !e.classList.contains("conectar")); return p.length ? p[p.length - 1].classList.contains("disp") : false })(),'
    + '   cor: d ? getComputedStyle(d).color : "", qtd: d ? d.querySelector(".qtd").textContent : "",'
    + '   cq: (() => { const c = document.querySelector(".vend.conectar"); return c ? { tit: c.querySelector("span").textContent.trim(), qtd: c.querySelector(".qtd").textContent,'
    + '     depois: !!(d && (d.compareDocumentPosition(c) & 4)), mesmoBloco: !!(d && c.closest(".bloco-vend") === d.closest(".bloco-vend")) } : null })(),'
    + '   semFoto: d ? !d.querySelector(".av") : false } })()')
  conta('os numeros sem dono ganham o grupo "Disponiveis"', pra.titulos.includes('Disponíveis'), JSON.stringify(pra.titulos))
  conta('no FIM da barra, mesmo tendo chegado primeiro na lista', pra.ultimo, JSON.stringify(pra.titulos))
  conta('no verde da coluna da Contingencia', pra.cor === 'rgb(16, 185, 129)', pra.cor)
  conta('sem foto: a prateleira nao e de ninguem', pra.semFoto)
  // PARTIDA EM DUAS (16/12/2026, pedido do Bruno: "essa divisoria ali de numeros que estao conectando
  // e numeros que, de fato, estao disponiveis para mim passar para outra pessoa").
  conta('o cabecalho conta os PRONTOS (conectados), nao "recebendo/total"', pra.qtd === '1 pronto', pra.qtd)
  conta('e logo abaixo, no mesmo bloco verde, a reparticao "A conectar" com a contagem',
    !!(pra.cq && pra.cq.tit === 'A conectar' && pra.cq.qtd === '1' && pra.cq.depois && pra.cq.mesmoBloco), JSON.stringify(pra.cq))

  // A LINHA DA PRATELEIRA DIZ MENOS (24/10/2026): "esses numeros nao precisam estar na contagem de
  // recebimento de leads (...) nao precisam ter aquele numero ao lado esquerdo ali, 1 e 2 (...)
  // preciso apenas saber se eles estao conectados ou nao". O 8709 do stub carrega as sobras de
  // quando teve dono (fila pos 1, 13/70): se a tela voltar a le-las, isto acusa.
  // (A reparticao "A conectar" e um cabecalho no meio das linhas da prateleira: pula ela e segue.)
  const lin = await js2('(() => { const h = document.querySelector(".vend.disp"); const out = [];'
    + ' let e = h ? h.nextElementSibling : null;'
    + ' while (e && (e.classList.contains("num") || e.classList.contains("conectar"))) { if (e.classList.contains("conectar")) { e = e.nextElementSibling; continue } out.push({ pos: !!e.querySelector(".pos"),'
    + '   ponto: !!e.querySelector(".sinal"), cnt: (e.querySelector(".cnt") || {}).textContent || "",'
    + '   titulo: e.getAttribute("title") || "" }); e = e.nextElementSibling } return out })()')
  // ── O LIMITE DE LEADS SE EDITA AQUI DENTRO (28/10/2026, pedido do Bruno) ──────────────────────
  // "eu gostaria que fosse possivel mexer dentro do SellWave Web, clicando ali no limite (...) e
  // tambem que os meus vendedores conseguissem fazer a edicao do limite".
  const ed = await js2('(() => { const out = {};'
    + ' for (const e of document.querySelectorAll(".num")) {'
    + '   const f = String(e.dataset.numero || "").replace(/\\D/g, "").slice(-4);'
    + '   const c = e.querySelector(".cnt");'
    + '   out[f] = { edita: !!(c && c.classList.contains("edita")), txt: c ? c.textContent : "" } }'
    + ' return out })()')
  conta('o contador do numero em fila abre o limite', !!(ed['3293'] && ed['3293'].edita), JSON.stringify(ed['3293']))
  conta('inclusive o que ja bateu o teto (e onde ele mais vai querer mexer)',
    !!(ed['2248'] && ed['2248'].edita), JSON.stringify(ed['2248']))
  // Quem aquece tem o teto da RAMPA: clicar ali nao mudaria nada e o servidor recusa. A dash mostra
  // o campo travado nesses pelo mesmo motivo.
  conta('quem AQUECE nao abre: o teto dele e da rampa, nao deste campo',
    !!(ed['8551'] && !ed['8551'].edita && ed['5566'] && !ed['5566'].edita), JSON.stringify([ed['8551'], ed['5566']]))
  // A prateleira nao esta em roleta nenhuma e o lim_dia dela e sobra de quando teve dono.
  conta('e a prateleira "Disponiveis" tambem nao', !!(ed['8709'] && !ed['8709'].edita), JSON.stringify(ed['8709']))
  // Numero em modo roleta (sem fila) nao tem teto pra mexer.
  conta('numero fora do modo limite tambem nao abre', !!(ed['0653'] && !ed['0653'].edita), JSON.stringify(ed['0653']))

  // A JANELINHA: o que ela mostra e o que ela manda. DOIS cliques, nao um (30/10/2026): o clique
  // solto no contador passou a abrir o NUMERO, porque o Bruno errava a mira nele querendo entrar.
  await js2('(() => { const c = document.querySelector(\'.num[data-numero="5519995983293"] .cnt.edita\');'
    + ' c.click(); c.click() })()')
  await espera(250)
  const jan = await js2('(() => { const c = document.getElementById("modal-corpo");'
    + ' return { aberta: document.getElementById("modal").classList.contains("on"),'
    + '   titulo: (c.querySelector(".lim-topo b") || {}).textContent || "",'
    + '   sub: (c.querySelector(".lim-topo > div > span") || {}).textContent || "",'
    + '   hoje: (c.querySelector(".lim-hoje") || {}).textContent || "",'
    + '   valor: (c.querySelector("#lim-valor") || {}).value || "",'
    + '   atalhos: [...c.querySelectorAll(".lim-atalhos button")].map(b => b.textContent),'
    + '   sel: [...c.querySelectorAll(".lim-atalhos button.sel")].map(b => b.textContent) } })()')
  conta('a janelinha abre no duplo clique', jan.aberta && /Limite de leads por dia/.test(jan.titulo), JSON.stringify(jan))
  conta('com o numero e a posicao na fila', /99598-3293/.test(jan.sub) && /2º na fila/.test(jan.sub), jan.sub)
  conta('e o placar de hoje, como na dash', /32/.test(jan.hoje) && /de 70/.test(jan.hoje), jan.hoje)
  conta('o campo ja vem com o teto de agora', jan.valor === '70', jan.valor)
  // O PEDIDO DO BRUNO: 30, 50, 70 e 100, no lugar de 50, 70, 100 e 150.
  conta('os atalhos sao 30, 50, 70 e 100', jan.atalhos.join(',') === '30,50,70,100', JSON.stringify(jan.atalhos))
  conta('e o 70 vem marcado, porque e o teto atual', jan.sel.join(',') === '70', JSON.stringify(jan.sel))

  const mais = await js2('(() => { document.getElementById("lim-mais").click();'
    + ' return document.getElementById("lim-valor").value })()')
  conta('o mais anda de 5 em 5', mais === '75', mais)
  const teto = await js2('(() => { const c = document.getElementById("lim-valor"); c.value = "480";'
    + ' c.dispatchEvent(new Event("input")); document.getElementById("lim-mais").click();'
    + ' return document.getElementById("lim-valor").value })()')
  conta('e nao passa de 100, que e o maximo que ele pediu', teto === '100', teto)
  const at30 = await js2('(() => { document.querySelector(\'.lim-atalhos button[data-at="30"]\').click();'
    + ' return { v: document.getElementById("lim-valor").value,'
    + '   sel: [...document.querySelectorAll(".lim-atalhos button.sel")].map(b => b.textContent).join(",") } })()')
  conta('clicar no atalho de 30 poe 30 e marca ele', at30.v === '30' && at30.sel === '30', JSON.stringify(at30))

  await js2('document.getElementById("lim-ok").click()')
  await espera(450)
  const depLim = await js2('(() => ({ pedidos: window.__ver().filter(c => c.nome === "limite"),'
    + ' aberta: document.getElementById("modal").classList.contains("on"),'
    + ' cnt: (document.querySelector(\'.num[data-numero="5519995983293"] .cnt\') || {}).textContent || "" }))()')
  conta('salvar manda o numero e o valor pro main', depLim.pedidos.length === 1
    && depLim.pedidos[0].args[0] === '1995983293' && depLim.pedidos[0].args[1] === 30, JSON.stringify(depLim.pedidos))
  conta('e a janelinha fecha', !depLim.aberta, String(depLim.aberta))
  // O VALOR NOVO VALE NA HORA, sem esperar a releitura. A lista rele de tempos em tempos e a leitura
  // que saiu ANTES do salvamento chega DEPOIS dele com o valor velho: sem o otimista, o numero
  // "voltaria sozinho" pro teto antigo, e isso se le como clique que nao pegou.
  conta('e a linha ja mostra o teto novo, sem esperar a releitura', /32\/30/.test(depLim.cnt), depLim.cnt)

  // O ERRO DO SERVIDOR FICA NA JANELA. Ele recusa por motivo (numero que nao e seu, aquecimento) e
  // a pessoa precisa LER o motivo: fechar sem dizer nada se le como clique que nao pegou.
  await js2('(() => { const c = document.querySelector(\'.num[data-numero="5511966632248"] .cnt.edita\');'
    + ' c.click(); c.click() })()')
  await espera(200)
  await js2('document.getElementById("lim-ok").click()')
  await espera(450)
  const erroLim = await js2('(() => { const e = document.getElementById("lim-erro");'
    + ' return { visivel: !!(e && !e.hidden), txt: e ? e.textContent : "",'
    + '   aberta: document.getElementById("modal").classList.contains("on"),'
    + '   botao: (document.getElementById("lim-ok") || {}).textContent || "" } })()')
  conta('servidor recusou: a janela NAO fecha e mostra o motivo',
    erroLim.aberta && erroLim.visivel && /não é seu/.test(erroLim.txt), JSON.stringify(erroLim))
  conta('e o botao volta a dizer Salvar, pra ele poder tentar de novo', erroLim.botao === 'Salvar', erroLim.botao)
  const naoMudou = await js2('(document.querySelector(\'.num[data-numero="5511966632248"] .cnt\') || {}).textContent || ""')
  conta('e o teto recusado NAO entra na linha', /70\/70/.test(naoMudou), naoMudou)
  await js2('document.getElementById("modal").classList.remove("on")')
  // DESFAZ O OTIMISTA antes de seguir. O teto que este bloco salvou vale 30 s na tela, e os testes
  // seguintes (a barra encolhida, por exemplo) conferem o contador do stub: sem limpar aqui, eles
  // falhariam por causa DESTE teste, que e o jeito mais caro de uma suite mentir.
  await js2('limites.clear(); desenhaLista()')
  await espera(150)

  // A REGRA DOS 50 DO VENDEDOR (15/12/2026, pedido do Bruno depois de um numero em "sem limite"
  // receber 109 leads num dia). QUEM DECIDE E O SERVIDOR, pelos campos do numero (lim_sem, lim_max,
  // lim_regra, a mesma conta da rota /api/chip/limite): a janela so deixa de oferecer o que ele vai
  // recusar. Oferecer o 100 e o "Sem limite" pra tomar erro depois parece defeito do app.
  const abreLim = async () => {
    await js2('(() => { const c = document.querySelector(\'.num[data-numero="5519995983293"] .cnt.edita\'); c.click(); c.click() })()')
    await espera(250)
    return js2('(() => { const c = document.getElementById("modal-corpo");'
      + ' return { aberta: document.getElementById("modal").classList.contains("on"),'
      + '   zero: !!document.getElementById("lim-zero"),'
      + '   travados: [...c.querySelectorAll(".lim-atalhos button")].filter(b => b.disabled).map(b => b.textContent),'
      + '   regra: (c.querySelector(".lim-regra") || {}).textContent || "",'
      + '   valor: (c.querySelector("#lim-valor") || {}).value || "" } })()')
  }
  await js2('window.__poeLimRegra({ lim_sem: false, lim_max: 70, lim_regra: "Acima de 50 só no dia em que dois números seus chegarem a 50 leads. Hoje: 1 de 2." })')
  await js2('recarregaEstado()')
  await espera(200)
  const vend = await abreLim()
  conta('vendedor: a janela NAO oferece "Sem limite"', vend.aberta && !vend.zero, JSON.stringify(vend))
  conta('o 100 vem travado (acima do que o servidor aceita hoje) e o 70, que e o teto de agora, nao',
    vend.travados.join(',') === '100', JSON.stringify(vend.travados))
  conta('e a regra aparece com quantos numeros ja chegaram a 50', /dois números/.test(vend.regra) && /1 de 2/.test(vend.regra), vend.regra)
  const vMais = await js2('(() => { document.getElementById("lim-mais").click(); return document.getElementById("lim-valor").value })()')
  conta('o mais nao passa do maximo dele (70), so baixa', vMais === '70', vMais)
  const v100 = await js2('(() => { document.querySelector(\'.lim-atalhos button[data-at="100"]\').click(); return document.getElementById("lim-valor").value })()')
  conta('e clicar no 100 travado nao faz nada', v100 === '70', v100)
  await js2('document.getElementById("modal").classList.remove("on")')
  await js2('window.__poeLimRegra({ lim_sem: false, lim_max: 100, lim_regra: "Hoje dois números seus chegaram a 50 leads: dá pra passar de 50 até a meia-noite." })')
  await js2('recarregaEstado()')
  await espera(200)
  const lib = await abreLim()
  conta('com os dois numeros cheios: nada travado, ate 100', lib.aberta && lib.travados.length === 0, JSON.stringify(lib))
  conta('a regra diz que vale ate a meia-noite, e o "Sem limite" continua fora', /meia-noite/.test(lib.regra) && !lib.zero, JSON.stringify(lib))
  await js2('document.getElementById("modal").classList.remove("on")')
  await js2('window.__poeLimRegra(null)')
  await js2('recarregaEstado()')
  await espera(200)

  // UM CLIQUE SO ABRE O NUMERO, NAO O LIMITE (30/10/2026, pedido do Bruno: "as vezes eu clico no
  // numero pra entrar e acabo clicando errado nesse botaozinho; aparece a tela de limite e eu nao
  // queria ter aberto ela"). A pilula tem 10px de altura e fica no caminho de quem so quer entrar
  // no numero: errar a mira nela e o caso comum, mudar o teto e o caso raro.
  //
  // DUAS CONFERENCIAS, e as duas precisam existir: que a janelinha NAO abre (o incomodo dele) e
  // que o numero ABRE (sem isto, "nao abre a janelinha" passaria com o clique nao fazendo nada,
  // que e um conserto pior que o problema).
  await js2('document.querySelector(\'.num[data-numero="5519995983293"] .cnt.edita\').click()')
  await espera(120)
  const umSo = await js2('(() => ({ aberta: document.getElementById("modal").classList.contains("on"),'
    + ' palco: (document.querySelector("#palco .abrir h2") || {}).textContent || "" }))()')
  conta('um clique so NAO abre a janelinha do limite', !umSo.aberta, JSON.stringify(umSo))
  await espera(300)
  const umDep = await js2('(() => ({ aberta: document.getElementById("modal").classList.contains("on"),'
    + ' palco: (document.querySelector("#palco .abrir h2") || {}).textContent || "" }))()')
  conta('ele abre o NUMERO, igual ao clique no resto da linha',
    /99598-3293/.test(umDep.palco) && !umDep.aberta, JSON.stringify(umDep))
  // Volta pra tela de antes: o teste seguinte le a lista e o palco.
  await js2('telaVazia(); desenhaLista()')
  await espera(120)

  conta('a prateleira tem as duas linhas', lin.length === 2, JSON.stringify(lin))
  conta('sem a bolinha de POSICAO: eles nao estao em fila nenhuma', lin.every(x => !x.pos && x.ponto), JSON.stringify(lin))
  conta('e sem contador de lead: nenhum "x/y" na linha', lin.every(x => !x.cnt.includes('/')), JSON.stringify(lin.map(x => x.cnt)))
  conta('no lugar dele, so se esta conectado ou nao',
    lin.map(x => x.cnt).join('|') === 'conectado|falta conectar', JSON.stringify(lin.map(x => x.cnt)))
  conta('e o passe de mouse nao fala de fila, fala de dono', lin.every(x => /sem dono ainda/.test(x.titulo)), JSON.stringify(lin.map(x => x.titulo)))

  // ── A FOTO DO VENDEDOR E O PLACAR DE HOJE (23/10/2026, pedido do Bruno) ───────────────────────
  // `.disp` fora junto com `.aquec`: nenhum dos dois e cabecalho de vendedor, e so vendedor tem foto.
  const avs = () => js2('(() => { const h = [...document.querySelectorAll(".vend")].filter(e => !e.classList.contains("aquec") && !e.classList.contains("disp") && !e.classList.contains("conectar"));'
    + ' return h.map(e => { const a = e.querySelector(".av"); const cs = a ? getComputedStyle(a) : null;'
    + '   return { nome: e.querySelector("span").textContent.trim(), img: a && a.querySelector("img") ? a.querySelector("img").src.slice(0, 14) : "",'
    + '     ini: a ? a.getAttribute("data-ini") || "" : "", larg: a ? Math.round(a.getBoundingClientRect().width) : 0, raio: cs ? cs.borderRadius : "",'
    + '     antesDoNome: !!(a && e.querySelector("span").firstChild === a) } }) })()')
  let cab = await avs()
  conta('cada cabecalho de vendedor tem a bolinha antes do nome', cab.length === 2 && cab.every(c => c.antesDoNome && c.larg === 20), JSON.stringify(cab))
  conta('redonda', cab.every(c => c.raio === '50%'), JSON.stringify(cab.map(c => c.raio)))
  conta('o texto do cabecalho continua sendo so o nome (a sigla nao vira texto)', cab.map(c => c.nome).join(',') === 'Guilherme,Heynan Dantas', JSON.stringify(cab.map(c => c.nome)))
  conta('antes de a foto chegar, a sigla na cor da pessoa', cab[0] && cab[0].img === '' && cab[0].ini === 'GS' && cab[1].ini === 'HD', JSON.stringify(cab))
  let eq = await js2('(() => { const b = document.querySelector(".lista .equipe"); if (!b) return null;'
    + ' return { tit: b.querySelector(".eq-tit").textContent, primeiro: b === document.querySelector(".lista").firstElementChild,'
    + '   itens: [...b.querySelectorAll(".eq")].map(e => ({ n: e.querySelector(".eq-n").textContent, q: e.querySelector("b").textContent, eu: e.classList.contains("eu"),'
    + '     img: !!e.querySelector(".av img"), ini: (e.querySelector(".av") || {}).getAttribute ? e.querySelector(".av").getAttribute("data-ini") : "", larg: Math.round(e.querySelector(".av").getBoundingClientRect().width) })) } })()')
  conta('o placar de hoje aparece no topo da lista', eq && eq.primeiro && eq.tit === 'Leads de hoje', JSON.stringify(eq))
  conta('com o primeiro nome e o total de cada vendedor', eq && eq.itens.map(i => i.n + '=' + i.q).join(',') === 'Guilherme=112,Heynan=0', JSON.stringify(eq && eq.itens))
  conta('quem esta logado fica marcado', eq && eq.itens.filter(i => i.eu).map(i => i.n).join(',') === 'Heynan', JSON.stringify(eq && eq.itens))
  conta('e a bolinha do placar e maior que a do cabecalho', eq && eq.itens.every(i => i.larg === 28), JSON.stringify(eq && eq.itens))
  await js2('window.__fotosChegaram()')
  await espera(300)
  cab = await avs()
  conta('a foto chegou: a barra redesenha sozinha e mostra a foto', cab[0] && cab[0].img === 'data:image/png' && cab[0].ini === '', JSON.stringify(cab[0]))
  conta('quem nao tem foto continua com a sigla', cab[1] && cab[1].img === '' && cab[1].ini === 'HD', JSON.stringify(cab[1]))
  eq = await js2('[...document.querySelectorAll(".lista .equipe .eq")].map(e => !!e.querySelector(".av img"))')
  conta('e no placar tambem', JSON.stringify(eq) === '[true,false]', JSON.stringify(eq))
  await js2('(() => { const i = document.querySelector(".busca input"); i.value = "2248"; i.dispatchEvent(new Event("input")) })()')
  await espera(200)
  conta('buscando um numero, o placar sai da frente', await js2('!document.querySelector(".lista .equipe")'))
  await js2('(() => { const i = document.querySelector(".busca input"); i.value = ""; i.dispatchEvent(new Event("input")) })()')
  await espera(200)

  // ── O CRM DO ATENDIMENTO (23/10/2026, pedido do Bruno: "o mesmo CRM do inbox, sempre la embaixo") ──
  await espera(400)
  const fx = await js2('(() => { const c = document.getElementById("crm"); const r = c.getBoundingClientRect();'
    + ' return { visivel: !c.hidden && r.height > 0, x: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), baixo: Math.round(window.innerHeight - r.bottom),'
    + '   aberto: c.classList.contains("on"), mini: [...document.querySelectorAll("#crm-mini span")].map(s => s.title + ":" + s.querySelector("strong").textContent),'
    + '   marca: document.getElementById("crm-marca").textContent.trim() } })()')
  conta('a faixa do CRM aparece no pe da area do WhatsApp (x e largura que o main mandou)', fx.visivel && fx.x === 268 && fx.w === 640 && fx.h === 34 && fx.baixo === 0 && !fx.aberto, JSON.stringify(fx))
  conta('com a contagem das seis etapas (o total do periodo, nao so o que veio na tela)',
    fx.mini.join('|') === 'Lead Novo:2|Em Atendimento:1.234|Qualificado:1|Aguardando dados:0|Fechou:1|Perdido:0', JSON.stringify(fx.mini))
  const rotulos = await js2('(() => { const m = document.getElementById("crm-mini"); return { cabe: m.scrollWidth <= m.clientWidth + 1, nomes: [...m.querySelectorAll("em")].map(e => e.style.display === "none" ? "" : e.textContent) } })()')
  conta('area estreita: os nomes encolhem (ou somem) em vez de cortar no meio', rotulos.cabe, JSON.stringify(rotulos))
  conta('e diz que a marcacao foi conferida', /Tudo marcado/.test(fx.marca), fx.marca)
  // rolar o mouse pra baixo em cima da faixa abre
  await js2('document.getElementById("crm-faixa").dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true }))')
  await espera(400)
  let q = await js2('(() => { const c = document.getElementById("crm"); const r = c.getBoundingClientRect();'
    + ' return { aberto: c.classList.contains("on"), topo: c.offsetTop, h: c.offsetHeight,'
    + '   cols: [...document.querySelectorAll(".crm-col")].map(x => x.dataset.etapa + ":" + x.querySelectorAll(".crm-card").length + ":" + x.querySelector(".crm-col-cab span").textContent),'
    + '   pe: (document.querySelector(".crm-col[data-etapa=atendimento] .crm-pe") || {}).textContent || "",'
    + '   pedidoBt: document.querySelectorAll(".crm-col[data-etapa=fechou] .ped").length,'
    + '   nl: (document.querySelector(".crm-card[data-fone=\'5516982508480\'] .nl") || {}).textContent || "",'
    + '   semNome: (document.querySelector(".crm-card[data-fone=\'554598094898\'] .nm b") || {}).textContent || "",'
    + '   audio: (document.querySelector(".crm-card[data-fone=\'5516982508480\'] .ul") || {}).textContent || "" } })()')
  conta('rolar o mouse pra baixo na faixa abre o quadro na area inteira', q.aberto && q.topo === 0 && q.h > 500, JSON.stringify(q))
  conta('e avisa o main (que tira o WhatsApp da frente)', JSON.stringify((await js2('window.__ver()')).filter((c) => c.nome === 'crmAbrir').map((c) => c.args[0])) === '[true]')
  conta('as seis colunas, na ordem da dash, com cada card na sua etapa',
    q.cols.join(',') === 'novo:2:2,atendimento:1:1.234,qualificado:1:1,sem_resposta:0:0,fechou:1:1,perdido:0:0', JSON.stringify(q.cols))
  conta('etapa maior que o limite diz quantos estao na tela', /Mostrando os 1 mais recentes de 1\.234/.test(q.pe), q.pe)
  conta('o card de Fechou tem o Ver Pedido Concluido', q.pedidoBt === 1, String(q.pedidoBt))
  conta('nao lidas, telefone no lugar do nome que falta e "Audio" no lugar de [ptt]', q.nl === '2' && q.semNome === '(45) 9809-4898' && q.audio === 'Áudio', JSON.stringify(q))
  // ARRASTAR PRA OUTRA ETAPA: move na hora e grava
  const arrasta = (fone, etapa) => js2('(() => { const c = document.querySelector(".crm-card[data-fone=\'' + fone + '\']"); const col = document.querySelector(".crm-col[data-etapa=\'' + etapa + '\']");'
    + ' const dt = new DataTransfer(); c.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));'
    + ' col.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));'
    + ' col.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt })); return "ok" })()')
  await arrasta('558481093434', 'qualificado')
  await espera(60)
  q = await js2('[...document.querySelectorAll(".crm-col[data-etapa=qualificado] .crm-card")].map(x => x.dataset.fone)')
  conta('arrastou pra Qualificado: o card muda de coluna na hora', q.includes('558481093434'), JSON.stringify(q))
  await espera(300)
  conta('e grava a etapa nova na dash', JSON.stringify((await js2('window.__ver()')).filter((c) => c.nome === 'crmEtapa').map((c) => c.args)) === '[["558481093434","qualificado"]]')
  await arrasta('554598094898', 'perdido')
  await espera(400)
  q = await js2('({ novo: [...document.querySelectorAll(".crm-col[data-etapa=novo] .crm-card")].map(x => x.dataset.fone), aviso: document.getElementById("crm-aviso").hidden ? "" : document.getElementById("crm-aviso").textContent })')
  conta('a dash recusou: o card volta pra onde estava e diz o motivo', q.novo.includes('554598094898') && /Sem acesso a essa conversa/.test(q.aviso), JSON.stringify(q))
  // VER PEDIDO CONCLUIDO
  await js2('document.querySelector(".crm-col[data-etapa=fechou] .ped").click()')
  await espera(200)
  q = await js2('({ aberto: !document.getElementById("crm-pedido").hidden, txt: document.getElementById("crm-pedido-corpo").textContent, pediu: (window.__ver()).filter(c => c.nome === "crmPedido").map(c => c.args[0]), conversa: (window.__ver()).filter(c => c.nome === "crmConversa").length })')
  conta('Ver Pedido Concluido mostra o texto do pedido', q.aberto && /Nome: Maria do Carmo/.test(q.txt) && /R\$\s?297/.test(q.txt) && JSON.stringify(q.pediu) === '["5511950238615"]', JSON.stringify(q))
  conta('e o clique no botao nao abre a conversa por baixo', q.conversa === 0, String(q.conversa))
  await js2('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
  await espera(100)
  q = await js2('({ pedido: document.getElementById("crm-pedido").hidden, crm: document.getElementById("crm").classList.contains("on") })')
  conta('o primeiro Esc fecha o pedido e deixa o quadro aberto', q.pedido === true && q.crm === true, JSON.stringify(q))
  // TROCAR O PERIODO rele o quadro daquele periodo
  await js2('document.querySelector("#crm-per button[data-p=\'hoje\']").click()')
  await espera(300)
  q = (await js2('window.__ver()')).filter((c) => c.nome === 'crmDados').map((c) => c.args)
  const primeiraHoje = q.find((x) => x[0] === 'hoje')
  conta('Hoje pede o quadro de hoje, sem a assinatura do periodo anterior', !!primeiraHoje && primeiraHoje[1] === '', JSON.stringify(q.slice(-2)))
  // CLICAR NO CARD abre a conversa: numero aberto aqui fecha o quadro; numero fechado abre pela lista
  await js2('document.querySelector(".crm-card[data-fone=\'5516982508480\']").click()')
  await espera(250)
  q = await js2('({ crm: document.getElementById("crm").classList.contains("on"), pediu: (window.__ver()).filter(c => c.nome === "crmConversa").map(c => c.args) })')
  conta('clicar no card pede a conversa daquele telefone, no numero em que ele chegou', JSON.stringify(q.pediu) === '[["5516982508480","ax_atendente_vra3lh_92503977"]]', JSON.stringify(q.pediu))
  conta('e o quadro sai da frente', q.crm === false, JSON.stringify(q))
  await js2('window.__swCrm.abre()')
  await espera(300)
  const abrirAntes = (await js2('window.__ver()')).filter((c) => c.nome === 'abrir').length
  await js2('document.querySelector(".crm-card[data-fone=\'554598094898\']").click()')
  await espera(400)
  q = await js2('({ crm: document.getElementById("crm").classList.contains("on"), abrirBt: !!document.getElementById("ab-abrir"), palco: document.getElementById("palco").textContent.replace(/\s+/g, " ").slice(0, 80) })')
  conta('numero fechado: a casca mostra a tela de abrir dele, a mesma do clique na lista', q.crm === false && q.abrirBt && /97700-1122/.test(q.palco), JSON.stringify(q))
  conta('(e nao abre sozinho por cima da trava de "em uso")', (await js2('window.__ver()')).filter((c) => c.nome === 'abrir').length === abrirAntes)
  // O MAIN FECHOU (clique num numero da lista): a tela acompanha
  await js2('(() => { window.__swCrm.abre(); return "ok" })()')
  await espera(200)
  await js2('window.__avisaCasca("sw:area", { x: 56, width: 900, faixa: 34, aberto: false })')
  await espera(100)
  q = await js2('(() => { const c = document.getElementById("crm"); const r = c.getBoundingClientRect(); return { aberto: c.classList.contains("on"), x: Math.round(r.left), w: Math.round(r.width) } })()')
  conta('o main fechou e mudou a area (barra encolhida): a faixa acompanha', q.aberto === false && q.x === 56 && q.w === 900, JSON.stringify(q))
  await js2('window.__avisaCasca("sw:area", { x: 268, width: 640, faixa: 34, aberto: false })')
  await js2('window.__avisaCasca("sw:marcacao", { prontos: 2, em: Date.now(), faltavam: 3, numeros: 2 })')
  await espera(150)
  q = await js2('document.getElementById("crm-marca").textContent.trim()')
  conta('a colheita achou mensagem faltando: a faixa diz quantas marcou', /Marcou agora 3 mensagens que faltavam/.test(q), q)
  conta('e o quadro rele na hora (o lead ja esta na dash)', (await js2('window.__ver()')).filter((c) => c.nome === 'crmDados').slice(-1)[0].args[1] === '')
  await js2('window.__avisaCasca("sw:marcacao", { prontos: 0, em: 0, faltavam: 0, numeros: 0 })')
  await espera(100)
  conta('sem numero conectado a faixa nao promete marcacao nenhuma', (await js2('document.getElementById("crm-marca").textContent.trim()')) === '')

  // ── O TELEFONE INTEIRO, COPIAR E CHAMAR POR OUTRO NUMERO (24/10/2026, pedido do Bruno: o numero
  // de origem foi banido e o CRM "comia" o telefone do lead) ─────────────────────────────────────
  await js2('window.__swCrm.abre()')
  await espera(300)
  let ot = await js2('(() => { const b = document.querySelector(".crm-card[data-fone=\'5516982508480\'] .fone"); const r = b.getBoundingClientRect(); const p = b.closest(".crm-card").getBoundingClientRect(); return { txt: b.textContent.trim(), cabe: r.right <= p.right - 4 && b.scrollWidth <= b.clientWidth + 1, larg: Math.round(p.width) } })()')
  conta('o telefone aparece inteiro e formatado, sem cortar', ot.txt === '(16) 98250-8480' && ot.cabe, JSON.stringify(ot))
  await js2('document.querySelector(".crm-card[data-fone=\'5516982508480\'] .fone").click()')
  await espera(150)
  ot = await js2('({ copiou: (window.__ver()).filter(c => c.nome === "copiar").map(c => c.args[0]), conversa: (window.__ver()).filter(c => c.nome === "crmConversa").length, aberto: document.getElementById("crm").classList.contains("on"), txt: document.querySelector(".crm-card[data-fone=\'5516982508480\'] .fone").textContent.trim() })')
  const conversasAntes = ot.conversa
  conta('clicar no telefone copia ele com o +55 (e nao abre a conversa)', JSON.stringify(ot.copiou) === '["+5516982508480"]' && ot.aberto && /Copiado/.test(ot.txt), JSON.stringify(ot))
  await js2('document.querySelector(".crm-card[data-fone=\'5516982508480\'] .outro").click()')
  await espera(150)
  ot = await js2('(() => { const m = document.getElementById("crm-menu"); return { aberto: !m.hidden, tit: m.querySelector(".tit").textContent, nums: [...m.querySelectorAll("button[data-nk]")].map(b => b.dataset.nk), copia: !!m.querySelector("button[data-copiar]") } })()')
  conta('"Outro numero" lista os numeros abertos aqui e o copiar', ot.aberto && /Chamar Zélia Souza por/.test(ot.tit) && JSON.stringify(ot.nums) === '["1574060653"]' && ot.copia, JSON.stringify(ot))
  await js2('document.querySelector("#crm-menu button[data-nk]").click()')
  await espera(200)
  ot = (await js2('window.__ver()')).filter((c) => c.nome === 'crmConversa').map((c) => c.args)
  conta('escolher o numero abre a conversa daquele lead nele', JSON.stringify(ot[ot.length - 1]) === '["5516982508480","ax_atendente_vra3lh_92503977","1574060653"]' && ot.length === conversasAntes + 1, JSON.stringify(ot.slice(-1)))
  // numero de origem banido: o clique no card ja oferece os outros
  await js2('window.__swCrm.abre()')
  await espera(300)
  await js2('document.querySelector(".crm-card[data-fone=\'558481093434\']").click()')
  await espera(250)
  ot = await js2('(() => { const m = document.getElementById("crm-menu"); return { aberto: !m.hidden, tit: m.querySelector(".tit") ? m.querySelector(".tit").textContent : "", crm: document.getElementById("crm").classList.contains("on") } })()')
  conta('numero de origem banido: o clique no card mostra o porque e os numeros pra chamar', ot.aberto && /foi banido/.test(ot.tit) && ot.crm, JSON.stringify(ot))
  await js2('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
  await espera(80)
  ot = await js2('({ menu: document.getElementById("crm-menu").hidden, crm: document.getElementById("crm").classList.contains("on") })')
  conta('o Esc fecha o menu primeiro e deixa o quadro aberto', ot.menu === true && ot.crm === true, JSON.stringify(ot))
  // numero de origem RESTRITO e fechado aqui: o menu oferece abrir nele mesmo assim
  await js2('window.__swCrm.abre()')
  await espera(300)
  await js2('document.querySelector(".crm-card[data-fone=\'553398306226\']").click()')
  await espera(250)
  ot = await js2('(() => { const m = document.getElementById("crm-menu"); const b = m.querySelector("button[data-origem]"); return { aberto: !m.hidden, tit: (m.querySelector(".tit") || {}).textContent || "", origem: b ? b.textContent : "" } })()')
  conta('numero de origem restrito: o menu diz o porque e oferece abrir nele mesmo assim', ot.aberto && /está restrito/.test(ot.tit) && /Abrir no número de origem/.test(ot.origem) && /99598-3293/.test(ot.origem), JSON.stringify(ot))
  await js2('document.querySelector("#crm-menu button[data-origem]").click()')
  await espera(200)
  ot = (await js2('window.__ver()')).filter((c) => c.nome === 'crmConversa').map((c) => c.args)
  conta('e escolher isso abre no de origem, sem perguntar de novo', JSON.stringify(ot[ot.length - 1]) === '["553398306226","ax_atendente_vra3lh_95983293","",true]', JSON.stringify(ot.slice(-1)))
  await js2('window.__swCrm.fecha()')
  await espera(150)
  await js2('window.__swCrm.fecha()')
  await espera(150)
  // O SERVIDOR VENCE O CAMPO CRU: numero com em_uso true e apto false NAO ganha interruptor. Sem
  // esta conferencia, trocar o ternario por um OU devolveria o interruptor pra numero restrito, e
  // isso e mentira de tela no lado perigoso - o vendedor acharia que esta recebendo e nao esta.
  const reprovado = await js2('(() => { const l = [...document.querySelectorAll(".num")].find(e => /77003344|7700-3344/.test(e.textContent.replace(/\D/g, "")) || /7700-3344/.test(e.textContent));'
    + ' return l ? { temChave: !!l.querySelector(".sw"), temSelo: !!l.querySelector(".sw-off") } : null })()')
  conta('servidor reprovou vence o em_uso parado no campo',
    reprovado && reprovado.temChave === false && reprovado.temSelo === true, JSON.stringify(reprovado))

  // ── O INTERRUPTOR (19/10/2026, pedido do Bruno: "clico pra ligar e ele nao liga, fica pensando e
  // depois desliga sozinho"). Tres cores como na Chegada de leads, a chave desenha o INTERRUPTOR (nao
  // o "recebe agora"), vira na hora e nao desvira com leitura velha; recusa volta e diz por que.
  const chaveDe = (nk) => js2('(() => { const b = document.querySelector(".num .sw[data-nk=\'' + nk + '\']"); const l = b && b.closest(".num");'
    + ' return b ? { cls: b.className, aria: b.getAttribute("aria-checked"), tit: b.title, rot: l ? l.textContent : "" } : null })()')
  // ── NAO LIDAS DO NUMERO QUE NAO ESTA NA TELA (20/10/2026) ─────────────────────────────────
  const nl = await js2('(() => { const l = [...document.querySelectorAll(".num")].find(e => /97406-0653/.test(e.textContent)); const b = l && l.querySelector(".nl"); return b ? { txt: b.textContent, tit: b.title } : null })()')
  conta('numero aberto fora da tela mostra quantas conversas esperam', nl && nl.txt === '3' && /3 conversas/.test(nl.tit), JSON.stringify(nl))
  const nlFechado = await js2('[...document.querySelectorAll(".num")].filter(e => !/97406-0653/.test(e.textContent) && e.querySelector(".nl")).length')
  conta('e numero fechado nao mostra contador nenhum', nlFechado === 0, String(nlFechado))

  let ch = await chaveDe('1166632248')
  conta('ligado e no limite do dia: chave LARANJA', ch && /\bpausa\b/.test(ch.cls) && !/\bon\b/.test(ch.cls) && /meia-noite/.test(ch.tit), JSON.stringify(ch))
  ch = await chaveDe('1995983293')
  conta('ligado e recebendo: chave VERDE', ch && /\bon\b/.test(ch.cls) && !/\bpausa\b/.test(ch.cls), JSON.stringify(ch))
  ch = await chaveDe('1574060653')
  conta('ligado sem app aberto: a chave fica LIGADA e o rotulo diz o porque', ch && /\bon\b/.test(ch.cls) && ch.aria === 'true' && /sem app aberto/.test(ch.rot) && /nenhum computador/.test(ch.tit), JSON.stringify(ch))
  await js2('document.querySelector(".num .sw[data-nk=\'1574060653\']").click()')
  await espera(60)
  ch = await chaveDe('1574060653')
  conta('o clique vira a chave NA HORA (antes da dash responder) e ela pulsa', ch && !/\bon\b/.test(ch.cls) && /\bocupado\b/.test(ch.cls) && ch.aria === 'false', JSON.stringify(ch))
  await espera(700)
  ch = await chaveDe('1574060653')
  const pediuChave = (await js2('window.__ver()')).filter((c) => c.nome === 'roleta').map((c) => c.args)
  conta('mandou desligar o numero certo', JSON.stringify(pediuChave[pediuChave.length - 1]) === JSON.stringify(['1574060653', false]), JSON.stringify(pediuChave))
  conta('e depois da resposta continua desligada, mesmo a releitura trazendo o estado de antes', ch && !/\bon\b/.test(ch.cls) && !/\bocupado\b/.test(ch.cls) && ch.aria === 'false', JSON.stringify(ch))
  await js2('recarregaEstado()')
  await espera(150)
  ch = await chaveDe('1574060653')
  conta('nem a sincronia de 20 s desvira o clique', ch && ch.aria === 'false', JSON.stringify(ch))
  await js2('document.querySelector(".num .sw[data-nk=\'1577005566\']").click()')
  await espera(700)
  ch = await chaveDe('1577005566')
  conta('a dash recusou: a chave volta pro que era e diz o motivo', ch && ch.aria === 'true' && /\berro\b/.test(ch.cls) && /recusado no teste/.test(ch.tit), JSON.stringify(ch))


  // ── FECHAR NO COMPUTADOR DE QUEM ESTA COM O NUMERO (24/10/2026, pedido do Bruno: "eu sou o
  // responsavel por reconectar o WhatsApp, entao eu tenho que ter essa autonomia") ──────────────
  await js2('window.__poeUso("5515977001122", { nome: "Guilherme", meu: false })')
  await js2('recarregaEstado()')
  await espera(200)
  await js2('telaAbrir("1577001122")')
  await espera(150)
  let fz = await js2('(() => { const b = document.getElementById("ab-forcar"); return b ? { txt: b.textContent.trim(), emUso: !!document.querySelector(".abrir .principal[disabled]") } : null })()')
  conta('a direcao ve "Fechar no computador de Guilherme" embaixo do Em uso', fz && fz.txt === 'Fechar no computador de Guilherme' && fz.emUso, JSON.stringify(fz))
  await js2('document.getElementById("ab-forcar").click()')
  await espera(100)
  fz = await js2('({ txt: document.getElementById("ab-forcar").textContent.trim(), pediu: (window.__ver()).filter(c => c.nome === "usoForcar").length })')
  conta('o primeiro clique so arma (pede o segundo)', /Clique de novo pra fechar no computador de Guilherme/.test(fz.txt) && fz.pediu === 0, JSON.stringify(fz))
  await js2('document.getElementById("ab-forcar").click()')
  await espera(250)
  fz = await js2('({ pediu: (window.__ver()).filter(c => c.nome === "usoForcar").map(c => c.args[0]), tela: document.getElementById("palco").textContent.replace(/\\s+/g, " ") })')
  conta('o segundo clique manda fechar aquele numero', JSON.stringify(fz.pediu) === '["1577001122"]', JSON.stringify(fz.pediu))
  conta('e a tela conta o tempo ate abrir aqui', /Fechando no computador de Guilherme/.test(fz.tela) && /abre aqui em 5\d s/.test(fz.tela), fz.tela.slice(0, 160))
  await js2('recarregaEstado()')
  await espera(200)
  await js2('telaAbrir("1577001122")')
  fz = await js2('({ tela: document.getElementById("palco").textContent, abrirBt: !!document.getElementById("ab-abrir") })')
  conta('a releitura nao troca a contagem por "Abrir WhatsApp" (o app de la ainda nao soltou)', /Fechando no computador/.test(fz.tela) && !fz.abrirBt, JSON.stringify(fz).slice(0, 160))
  const abrirAntesF = (await js2('window.__ver()')).filter((c) => c.nome === 'abrir').length
  await js2('forcados.set("1577001122", Date.now() - 56000)')
  await espera(1300)
  const abriuF = (await js2('window.__ver()')).filter((c) => c.nome === 'abrir').map((c) => c.args[0])
  conta('passado o tempo, abre aqui sozinho', abriuF.length === abrirAntesF + 1 && abriuF[abriuF.length - 1] === '5515977001122', JSON.stringify(abriuF))
  await js2('window.__poeUso("5515977001122", { nome: "Guilherme", meu: false }); estado.direcao = false; telaAbrir("1577001122")')
  await espera(100)
  conta('vendedor (sem ser direcao) nao ve o botao', await js2('!document.getElementById("ab-forcar")'))
  await js2('window.__poeUso("5515977001122", null); recarregaEstado()')
  await espera(300)
  const largaAntes = await js2('document.querySelector("aside").getBoundingClientRect().width')
  conta('a barra comeca larga', Math.round(largaAntes) === 268, String(largaAntes))

  await js2('document.getElementById("encolhe").click()')
  await espera(600)
  // A LARGURA TEM TRANSICAO (.14s), e janela escondida anima devagar quando a maquina esta ocupada:
  // uma rodada em tres media 268 com a classe ja posta. Espera assentar ate 3 s antes de medir.
  for (let k = 0; k < 15 && Math.round(await js2('document.querySelector("aside").getBoundingClientRect().width')) !== 56; k++) await espera(200)
  const fina = await js2('({ larg: Math.round(document.querySelector("aside").getBoundingClientRect().width), classe: document.body.className, pediu: (window.__ver()).filter(c => c.nome === "barra").map(c => c.args[0]) })')
  conta('clicar encolhe a barra pra 56px', fina.larg === 56, JSON.stringify(fina))
  conta('e avisa o processo principal, que e quem move a view', JSON.stringify(fina.pediu) === '[true]', JSON.stringify(fina.pediu))

  // A ORDEM ESPERADA SAI DO PROPRIO STUB, com a mesma regra da tela: agrupa por vendedor (na ordem
  // em que aparecem), dentro do grupo quem esta na roleta sobe, e o aquecimento de TODOS vai pro
  // fim, depois da barrinha. Escrever a lista a mao quebrava a cada numero novo, e o erro parecia
  // regressao quando era so contagem.
  const esperado = await js2('(() => { const ns = window.__stub().numeros;'
    + ' const aq = (n) => n.aquecendo === true || n.aquec != null || String(n.st || "") === "aquecimento";'
    + ' const donos = []; for (const n of ns) if (!donos.includes(n.dono)) donos.push(n.dono);'
    // A PRATELEIRA VAI PRO FIM, aqui tambem: numero sem dono (dono vazio) nao e lista de trabalho de
    // ninguem. Na barra fina nao ha cabecalho nenhum, entao o que separa e so a ordem.
    + ' const iD = donos.indexOf(""); if (iD >= 0) { donos.splice(iD, 1); donos.push("") }'
    + ' const porDono = (f) => donos.flatMap(d => ns.filter(n => n.dono === d && f(n))'
    + '   .sort((a, b) => { const pa = Number(a.fila && a.fila.pos) || 0, pb = Number(b.fila && b.fila.pos) || 0;'
    + '     if (pa && pb) return pa - pb; if (pa || pb) return pa ? -1 : 1; return (b.roleta ? 1 : 0) - (a.roleta ? 1 : 0) }));'
    + ' const q = [...porDono(n => !aq(n)), ...porDono(aq)];'
    + ' return { n: ns.length, digitos: q.map(x => x.numero.slice(-4)).join(","),'
    + ' naAquec: porDono(aq).map(x => x.numero.slice(-4)).join(",") } })()')
  const dentro = await js2('({ fino: document.querySelectorAll(".fino").length, d: [...document.querySelectorAll(".fino .d")].map(e => e.textContent).join(","), c: [...document.querySelectorAll(".fino .c")].map(e => e.textContent).join(","), vend: document.querySelectorAll(".vend").length, busca: getComputedStyle(document.querySelector(".busca")).display })')
  conta('encolhida, mostra um numero por linha', dentro.fino === esperado.n, dentro.fino + ' de ' + esperado.n)
  conta('mostra os 4 ultimos digitos', dentro.d === esperado.digitos, dentro.d + '   esperado ' + esperado.digitos)
  // O '3/5' do 8551 PROVA que o teto sai da rampa: o `lim_dia` dele no stub e zero.
  // Os dois VAZIOS antes do aquecimento sao os de "Disponiveis": sem dono nao ha teto nem lead pra
  // contar, e em 56px nao cabe palavra. O estado inteiro deles fica no passe de mouse.
  // Os dois vazios DEPOIS do 32/70 (09/12/2026) sao o Em analise e o Restrito: fora da fila nao tem
  // contador (era "0"), so o ponto na cor da tag. Ver o bloco FORA DA FILA mais abaixo.
  conta('mostra o contador do dia', dentro.c === '70/70,32/70,,,0/70,,,3/5,7/20', dentro.c)
  conta('esconde a busca e o cabecalho de vendedor', dentro.vend === 0 && dentro.busca === 'none', JSON.stringify(dentro))
  conta('e o placar de hoje (em 56px nao cabe)', await js2('!document.querySelector(".equipe")'))

  const destFino = await js2('(() => { const r = [...document.querySelectorAll(".fino")].map(e => e.className);'
    + ' return { total: r.length, n: r.filter(c => /recebendo/.test(c)).length,'
    + ' qual: [...document.querySelectorAll(".fino.recebendo .d")].map(e => e.textContent).join(",") } })()')
  // DOIS destacados, e esta certo: o estabelecido da vez e o em aquecimento, que recebe em
  // paralelo (entra na FRENTE da fila com teto pequeno). Se um dia so um aparecer aqui, ou o
  // aquecimento saiu da roleta ou a fila voltou a ser serial entre os dois, e os dois sao bug.
  conta('encolhida, o destaque de "recebendo agora" tambem aparece', destFino.n === 2 && destFino.qual === '3293,8551', JSON.stringify(destFino))

  // ── A BARRINHA LARANJA DA BARRA ENCOLHIDA ─────────────────────────────────────────────────
  // Encolhida nao ha cabecalho nenhum, entao sem a barrinha o numero em aquecimento fica igual
  // aos de venda: "nao sei qual deles esta em aquecimento ou qual e o numero de vendas normal".
  // Conferir que ela EXISTE nao basta - tem que estar na posicao certa, senao ela separa o
  // lugar errado e mente com mais confianca do que separacao nenhuma.
  const risco = await js2('(() => { const r = document.querySelector(".risco-aq"); if (!r) return null;'
    + ' const itens = [...document.querySelector(".lista").children];'
    + ' const i = itens.indexOf(r);'
    + ' const dig = (e) => (e.querySelector(".d") || {}).textContent || "";'
    + ' return { i, antes: itens.slice(0, i).map(dig).join(","), depois: itens.slice(i + 1).map(dig).join(","),'
    + ' cor: getComputedStyle(r).borderTopColor, fogo: !!r.querySelector("svg") } })()')
  conta('encolhida, uma barrinha separa o aquecimento', !!risco && risco.fogo === true, JSON.stringify(risco))
  conta('e ela fica na divisa certa: tudo que aquece embaixo dela',
    risco && risco.depois === esperado.naAquec, JSON.stringify(risco) + '   esperado embaixo: ' + esperado.naAquec)
  conta('na cor do aquecimento', risco && /245, 158, 11/.test(risco.cor), risco && risco.cor)

  await js2('document.getElementById("encolhe").click()')
  // 1,2 s e nao 600 ms: a largura volta numa transicao, e com a maquina ocupada (o teste roda com
  // outros Electron abertos) ela passou dos 600 ms em 19/10 e o teste mediu a barra no meio do caminho.
  await espera(1200)
  // O DESTAQUE na barra larga, que e onde ele olha no dia a dia. So UM dos tres: os outros estao
  // no limite e desligado. Destacar todos os ligados nao diria nada.
  const dest = await js2('(() => { const r = [...document.querySelectorAll(".num")].map(e => e.className);'
    + ' return { total: r.length, n: r.filter(c => /recebendo/.test(c)).length,'
    + ' qual: [...document.querySelectorAll(".num.recebendo .fone")].map(e => e.textContent.trim()).join(",") } })()')
  conta('so quem esta na vez fica destacado', dest.total === esperado.n && dest.n === 2, JSON.stringify(dest))
  conta('e sao o estabelecido da vez e o em aquecimento', /99598-3293/.test(dest.qual) && /97406-8551/.test(dest.qual), dest.qual)

  // ── O DIA DO AQUECIMENTO NA LINHA, com o foguinho ─────────────────────────────────────────
  // Com rampa, "aquecendo" sozinho cobre um numero que recebe 5 e um que recebe 50. O dia e o
  // que diz qual dos dois. Tem que estar ANTES do icone do WhatsApp, que foi onde ele pediu.
  const selo8551 = await js2('(() => { const l = [...document.querySelectorAll(".num")].find(e => /97406-8551/.test(e.textContent));'
    + ' if (!l) return null; const aq = l.querySelector(".sub .aq"); const sub = [...l.querySelectorAll(".sub > *")].map(e => e.className.split(" ")[0]);'
    + ' return { txt: aq ? aq.textContent.trim() : "", fogo: !!(aq && aq.querySelector("svg")), ordem: sub.join(","),'
    + ' cor: aq ? getComputedStyle(aq).color : "" } })()')
  conta('o numero em aquecimento mostra o dia na linha', selo8551 && selo8551.txt === 'dia 3', JSON.stringify(selo8551))
  conta('com o foguinho, e a esquerda do icone do WhatsApp',
    selo8551 && selo8551.fogo === true && /^aq,zap/.test(selo8551.ordem), JSON.stringify(selo8551))
  conta('na cor do aquecimento', selo8551 && selo8551.cor === 'rgb(245, 158, 11)', selo8551 && selo8551.cor)
  // A RAMPA DO PASSE DE MOUSE VEM DO SERVIDOR (15/11/2026): a tabela mudou e o texto fixo no app
  // ficou mentindo. Com `aquec.regra` o texto e o do servidor; sem ela, nenhum numero (nunca o velho).
  const dicas = await js2('(() => { const d = (re) => { const l = [...document.querySelectorAll(".num")].find(e => re.test(e.textContent));'
    + ' const a = l && l.querySelector(".sub .aq"); return a ? a.getAttribute("title") : null };'
    + ' return { com: d(/97406-8551/), sem: d(/97700-5566|7700-5566/) } })()')
  conta('a rampa do passe de mouse e a que o servidor manda',
    dicas && dicas.com === 'Dia 3 do aquecimento. O teto de leads sobe conforme os dias passam: 5 até o dia 10, 10 até o 20, 15 até o 30 e 50 do dia 31 em diante.', JSON.stringify(dicas))
  conta('e sem a regra do servidor nao escreve numero nenhum (nem a rampa velha)',
    dicas && dicas.sem === 'Dia 8 do aquecimento. O teto de leads sobe conforme os dias passam.' && !/35|16 em diante/.test(dicas.sem), JSON.stringify(dicas))
  // E o contador do mesmo numero sai da RAMPA: o lim_dia dele e zero.
  const cnt8551 = await js2('(() => { const l = [...document.querySelectorAll(".num")].find(e => /97406-8551/.test(e.textContent));'
    + ' const c = l && l.querySelector(".cnt"); return c ? c.textContent.replace(/\s+/g, " ").trim() : "" })()')
  conta('e o contador dele vem do teto da rampa, nao do campo do chip', /^3\/5/.test(cnt8551), cnt8551)
  // ── AQUECENDO QUE JA PEGOU A COTA DESTA HORA ──────────────────────────────────────────────
  // Sem a fila carimbada pelo worker, este numero escrevia "recebendo" em verde e com o contorno
  // de "recebendo agora" nas horas em que o worker tinha segurado ele - e a Chegada de leads, no
  // mesmo instante, dizia o contrario. Duas telas discordando sobre quem recebe lead.
  // E o rotulo NAO pode ser "no limite": a cota da rampa volta na hora seguinte, nao a meia-noite.
  const naCota = await js2('(() => { const l = [...document.querySelectorAll(".num")].find(e => /97700-5566|7700-5566/.test(e.textContent));'
    + ' if (!l) return null; const c = l.querySelector(".cnt");'
    + ' return { destacado: /recebendo/.test(l.className), txt: c ? c.textContent.replace(/\\s+/g, " ").trim() : "",'
    + ' dica: l.getAttribute("title") || "" } })()')
  conta('aquecendo que pegou a cota da hora NAO fica destacado', naCota && naCota.destacado === false, JSON.stringify(naCota))
  conta('e o contador dele diz "no ritmo", nao "no limite"',
    naCota && /7\/20/.test(naCota.txt) && /no ritmo/.test(naCota.txt) && !/no limite/.test(naCota.txt), JSON.stringify(naCota))
  conta('e o passe de mouse explica que volta daqui a pouco',
    naCota && /daqui a pouco/.test(naCota.dica) && !/meia-noite/.test(naCota.dica), naCota && naCota.dica)

  // O numero que NAO aquece nao pode ganhar o selo - senao o sinal perde o sentido.
  const semSelo = await js2('[...document.querySelectorAll(".num")].filter(e => e.querySelector(".sub .aq")).length')
  conta('e so o que aquece ganha o selo', semSelo === 2, String(semSelo))

  const voltou = await js2('({ larg: Math.round(document.querySelector("aside").getBoundingClientRect().width), vend: document.querySelectorAll(".vend").length })')
  // 5 cabecalhos: Guilherme, Aquecimento, Heynan, a prateleira "Disponiveis" e a reparticao "A conectar".
  conta('clicar de novo devolve a barra larga', voltou.larg === 268 && voltou.vend === 5, JSON.stringify(voltou))

  // ── O AQUECIMENTO PAUSADO PELA RESTRICAO (08/12/2026) ─────────────────────────────────────
  // Pedido do Bruno: o numero que aquecia e caiu (Restrito) CONTINUA na area Aquecimento, "com um
  // simbolzinho restrito ou com o WhatsApp amarelo", e o dia fica parado. Antes ele subia pra lista de
  // cima e parecia outro numero.
  await js2('(async () => { window.__poePausado(true); await recarregaEstado(); desenhaLista(); return 1 })()')
  await espera(300)
  const pz = await js2('(() => { const l = [...document.querySelectorAll(".num")].find(e => /97700-7788|7700-7788/.test(e.textContent)); if (!l) return null;'
    + ' let h = l.previousElementSibling; while (h && !h.classList.contains("vend")) h = h.previousElementSibling;'
    + ' const z = l.querySelector(".sub .zap"), aq = l.querySelector(".sub .aq"), c = l.querySelector(".cnt");'
    + ' return { cab: h ? h.textContent : "", zap: z ? getComputedStyle(z).color : "", zapTit: z ? z.title : "", aq: aq ? aq.textContent : "", parado: !!(aq && aq.classList.contains("parado")),'
    + ' cnt: c ? c.textContent.trim() : "", cntCor: c ? getComputedStyle(c).color : "", sw: !!l.querySelector(".sw"), off: !!l.querySelector(".sw-off"), dica: l.title } })()')
  conta('o pausado pela restricao fica na area Aquecimento', pz && /^Aquecimento/.test(pz.cab), JSON.stringify(pz))
  conta('com o WhatsApp amarelo (a cor da tag Restrito)', pz && pz.zap === 'rgb(236, 247, 85)' && /^Restrito\./.test(pz.zapTit), JSON.stringify(pz && { zap: pz.zap, t: pz.zapTit }))
  conta('e o dia guardado aparece, parado', pz && pz.aq === 'dia 8' && pz.parado, JSON.stringify(pz && { aq: pz.aq, parado: pz.parado }))
  conta('no lugar do contador, a palavra restrito na mesma cor', pz && pz.cnt === 'restrito' && pz.cntCor === 'rgb(236, 247, 85)', JSON.stringify(pz && { cnt: pz.cnt, cor: pz.cntCor }))
  conta('sem interruptor: ele nao recebe lead', pz && !pz.sw && pz.off, JSON.stringify(pz && { sw: pz.sw, off: pz.off }))
  conta('e o passe de mouse diz que continua do dia 8', pz && /pausado no dia 8/.test(pz.dica), pz && pz.dica)
  const cabs = await js2('document.querySelectorAll(".vend").length')
  conta('e nao nasce cabecalho novo (continuam 5, com o "A conectar" da prateleira)', cabs === 5, String(cabs))
  // Encolhida: embaixo da barrinha do aquecimento, os quatro digitos amarelos e sem contador.
  await js2('document.getElementById("encolhe").click()')
  for (let k = 0; k < 15 && Math.round(await js2('document.querySelector("aside").getBoundingClientRect().width')) !== 56; k++) await espera(200)
  const pzf = await js2('(() => { const itens = [...document.querySelector(".lista").children]; const i = itens.indexOf(document.querySelector(".risco-aq"));'
    + ' const f = itens.find(e => e.dataset && e.dataset.nk === "1577007788"); if (!f) return null;'
    + ' return { depois: i >= 0 && itens.indexOf(f) > i, cor: getComputedStyle(f.querySelector(".d")).color, c: f.querySelector(".c").textContent } })()')
  conta('encolhida, o pausado fica embaixo da barrinha do aquecimento, amarelo e sem contador', pzf && pzf.depois && pzf.cor === 'rgb(236, 247, 85)' && pzf.c === '', JSON.stringify(pzf))
  await js2('document.getElementById("encolhe").click()')
  for (let k = 0; k < 15 && Math.round(await js2('document.querySelector("aside").getBoundingClientRect().width')) !== 268; k++) await espera(200)

  // ── O NUMERO SELECIONADO NAO SE CONFUNDE COM O LIGADO (08/12/2026) ────────────────────────
  // "as vezes eu acabo confundindo com o numero que de fato esta ligado". O ligado e verde; a selecao
  // e branca: contorno claro, barra branca e o numero em negrito, ligado ou nao.
  const estilo = (seletor) => '(() => { const e = ' + seletor + '; if (!e) return null; const c = getComputedStyle(e);'
    + ' return { bg: c.backgroundColor, sh: c.boxShadow, barra: getComputedStyle(e, "::before").backgroundColor, peso: getComputedStyle(e.querySelector(".fone")).fontWeight } })()'
  await js2('ativo = numKey("5519995983293"); desenhaLista(); 1')
  const selLig = await js2(estilo('document.querySelector(".num.ativo")'))
  const ligSo = await js2(estilo('[...document.querySelectorAll(".num.recebendo")].find(e => !e.classList.contains("ativo"))'))
  conta('selecionado e ligado: contorno BRANCO e barra branca, nao o verde do ligado',
    selLig && /rgba\(232, 236, 243, 0\.85\)/.test(selLig.sh) && selLig.barra === 'rgb(255, 255, 255)' && selLig.peso === '700', JSON.stringify(selLig))
  conta('o ligado que nao esta selecionado continua com o contorno verde e a barra verde',
    ligSo && /rgba\(36, 194, 120/.test(ligSo.sh) && ligSo.barra === 'rgb(36, 194, 120)' && ligSo.peso !== '700', JSON.stringify(ligSo))
  await js2('ativo = numKey("5515977001122"); desenhaLista(); 1')
  const selDesl = await js2(estilo('document.querySelector(".num.ativo")'))
  const comum = await js2(estilo('[...document.querySelectorAll(".num")].find(e => !e.classList.contains("ativo") && !e.classList.contains("recebendo"))'))
  conta('selecionado desligado: fundo claro e contorno branco, bem diferente de uma linha comum',
    selDesl && /rgba\(232, 236, 243, 0\.85\)/.test(selDesl.sh) && selDesl.bg === 'rgba(255, 255, 255, 0.13)' && comum && comum.bg !== selDesl.bg && !/232, 236, 243/.test(comum.sh),
    JSON.stringify({ selDesl, comum }))
  await js2('(async () => { ativo = ""; window.__poePausado(false); await recarregaEstado(); desenhaLista(); return 1 })()')
  await espera(200)

  // ── FORA DA FILA (09/12/2026) ──────────────────────────────────────────────────────────────
  // Print do Bruno: os numeros 4 e 5 do Guilherme estavam Restritos e continuavam no meio da fila,
  // "deveriam ficar abaixo do numero que ta em sexta posicao. Em vez do numero ali 4 e 5, deveria ta
  // uma bolinha amarela". O stub manda o Restrito PRIMEIRO e com a posicao 1, como o worker antigo.
  await js2('(async () => { window.__poeFora(true); await recarregaEstado(); desenhaLista(); return 1 })()')
  await espera(300)
  const fq = await js2('(() => { const itens = [...document.querySelector(".lista").querySelectorAll(".vend, .num")];'
    + ' const iAq = itens.findIndex(e => e.classList.contains("aquec"));'
    + ' const ix = (re) => itens.findIndex(e => e.classList.contains("num") && re.test(e.textContent));'
    + ' const l = itens[ix(/97700-9900/)]; const p = l && l.querySelector(".pos"); const c = l && l.querySelector(".cnt");'
    + ' const em = itens[ix(/97700-1122/)]; const pe = em && em.querySelector(".pos");'
    + ' return { iFora: ix(/97700-9900/), iRec: ix(/99598-3293/), iTopo: ix(/96663-2248/), iAq,'
    + ' fora: !!(p && p.classList.contains("fora")), txt: p ? p.textContent : null,'
    + ' ponto: p ? getComputedStyle(p, "::after").backgroundColor : "", cnt: c ? c.textContent.trim() : "", cntCor: c ? getComputedStyle(c).color : "",'
    + ' dica: l ? l.title : "", sw: !!(l && l.querySelector(".sw")), emAnalise: !!(pe && pe.classList.contains("fora")),'
    + ' posicoes: itens.filter(e => e.classList.contains("num")).map(e => { const q = e.querySelector(".pos"); return q ? q.textContent : "" }) } })()')
  conta('o Restrito desce pro fim do bloco, depois de quem recebe (mesmo vindo primeiro e com posicao 1)',
    fq && fq.iFora > fq.iRec && fq.iFora > fq.iTopo && fq.iFora < fq.iAq, JSON.stringify(fq && { f: fq.iFora, r: fq.iRec, t: fq.iTopo, aq: fq.iAq }))
  conta('no lugar do numero da posicao, a bolinha amarela (cor da tag)', fq && fq.fora && fq.txt === '' && fq.ponto === 'rgb(236, 247, 85)', JSON.stringify(fq && { fora: fq.fora, txt: fq.txt, ponto: fq.ponto }))
  conta('quem recebe continua com a posicao: 1 e 2', fq && fq.posicoes[0] === '1' && fq.posicoes[1] === '2', JSON.stringify(fq && fq.posicoes))
  conta('no lugar de "0/35 desligado", a palavra restrito na cor da tag', fq && fq.cnt === 'restrito' && fq.cntCor === 'rgb(236, 247, 85)', JSON.stringify(fq && { cnt: fq.cnt, cor: fq.cntCor }))
  conta('o passe de mouse diz que esta fora da fila e quando volta', fq && /fora da fila/.test(fq.dica) && /Em Uso/.test(fq.dica), fq && fq.dica)
  conta('e continua sem interruptor', fq && !fq.sw, JSON.stringify(fq && fq.sw))
  conta('o Em analise do mesmo bloco ganha a mesma bolinha', fq && fq.emAnalise, JSON.stringify(fq && fq.emAnalise))
  // Encolhida: o Restrito vem depois dos numeros que recebem, antes da barrinha do aquecimento, com o ponto e sem contador.
  await js2('document.getElementById("encolhe").click()')
  for (let k = 0; k < 15 && Math.round(await js2('document.querySelector("aside").getBoundingClientRect().width')) !== 56; k++) await espera(200)
  const ff = await js2('(() => { const itens = [...document.querySelector(".lista").children]; const i = (nk) => itens.findIndex(e => e.dataset && e.dataset.nk === nk);'
    + ' const f = itens[i("1577009900")]; return { fora: i("1577009900"), rec: i("1995983293"), aq: itens.indexOf(document.querySelector(".risco-aq")),'
    + ' ponto: !!(f && f.querySelector(".pos.fora")), c: f ? f.querySelector(".c").textContent : null } })()')
  conta('encolhida, o Restrito fica embaixo de quem recebe, com o ponto e sem contador',
    ff && ff.fora > ff.rec && (ff.aq < 0 || ff.fora < ff.aq) && ff.ponto && ff.c === '', JSON.stringify(ff))
  await js2('document.getElementById("encolhe").click()')
  for (let k = 0; k < 15 && Math.round(await js2('document.querySelector("aside").getBoundingClientRect().width')) !== 268; k++) await espera(200)
  await js2('(async () => { window.__poeFora(false); await recarregaEstado(); desenhaLista(); return 1 })()')
  await espera(200)

  // A ABINHA so aparece com o painel escondido, e e o unico caminho de volta fora de Ajustes.
  const escondida = await js2('getComputedStyle(document.getElementById("fresta")).display')
  conta('com o painel ligado, a abinha nao aparece', escondida === 'none', escondida)
  await js2('window.__painelOff()')
  await js2('(async () => { await recarregaEstado() })()')
  await espera(500)
  const aparece = await js2('({ d: getComputedStyle(document.getElementById("fresta")).display, w: Math.round(document.getElementById("fresta").getBoundingClientRect().width) })')
  conta('com o painel escondido, a abinha aparece na fresta', aparece.d === 'flex' && aparece.w === 22, JSON.stringify(aparece))
  await js2('document.getElementById("fresta").click()')
  await espera(400)
  const pediu = JSON.parse(await js2('JSON.stringify((window.__ver()).filter(c => c.nome === "painel").map(c => c.args[0]))'))
  conta('clicar na abinha manda mostrar o painel de novo', JSON.stringify(pediu) === '[true]', JSON.stringify(pediu))

  // ══ OS AJUSTES E O SAIR ═══════════════════════════════════
  //
  // "Por que diabo tem um botao de sair aqui bem grande? Eu cliquei sem querer e acabei saindo.
  // Gostaria que voce deixasse ele dentro da parte de ajustes. Tambem, com duplo clique, tem que
  // clicar duas vezes para poder realmente confirmar que eu quero sair." (Bruno, 17/10/2026)
  const rodapeCasca = await js2('(() => ({ botoes: [...document.querySelectorAll(".rodape button")].map(b => b.id),'
    + ' temSair: !!document.getElementById("sair") }))()')
  // 19/10/2026: o rodape ganhou o "Atualizar" (pedido do Bruno); o Sair continua fora dele.
  conta('o Sair nao esta mais no rodape da barra, onde ele clicava sem querer (la so Atualizar e Ajustes)',
    rodapeCasca.temSair === false && rodapeCasca.botoes.join(',') === 'atualizar,ajustes', JSON.stringify(rodapeCasca))
  // O ATUALIZAR (19/10/2026, pedido do Bruno: "pra ver se algum numero novo chegou"): busca na dash e redesenha
  const antesAt = await js2('window.__ver().length')
  await js2('(() => { document.getElementById("atualizar").click() })()')
  await espera(500)
  const depoisAt = await js2('window.__ver().slice(' + antesAt + ').map((c) => c.nome)')
  const btAt = await js2('(() => { const b = document.getElementById("atualizar"); return { desligado: b.disabled, girando: b.classList.contains("girando"), texto: b.textContent.trim() } })()')
  conta('o Atualizar busca a lista na dash e redesenha, e volta a ficar clicavel',
    depoisAt.includes('numeros') && depoisAt.lastIndexOf('estado') > depoisAt.indexOf('numeros') && !btAt.desligado && !btAt.girando && btAt.texto === 'Atualizar',
    JSON.stringify({ depoisAt, btAt }))
  // O ESTADO GRANDE DO NUMERO (19/10/2026, pedido do Bruno): frase curta, cor e a linha do que fazer
  const estadoDe = (st, aberto) => js2('(() => { const n = estado.numeros[0]; const nk = numKey(n.numero); n.conn = ' + (st ? '{ st: "' + st + '" }' : 'null')
    + '; estado.abertos = ' + (aberto ? '[nk]' : '[]') + '; telaAbrir(nk); const e = document.querySelector(".abrir .estado"); const d = document.querySelector(".abrir .estado-det");'
    + ' return { txt: e ? e.textContent.trim() : null, cls: e ? e.className : "", det: d ? d.textContent.trim() : "" } })()')
  const eOk = await estadoDe('pronto', true), eFe = await estadoDe('pronto', false), eQr = await estadoDe('qr', false)
  const eCa = await estadoDe('caiu', false), eBa = await estadoDe('bloqueado', false), eNa = await estadoDe('', false)
  conta('estado: aberto e pronto = "Conectado" verde', eOk.txt === 'Conectado' && /\bok\b/.test(eOk.cls) && /recebendo/.test(eOk.det), JSON.stringify(eOk))
  conta('estado: fechado com o ultimo pronto = "Fechado, mas conectado"', eFe.txt === 'Fechado, mas conectado' && /\bfechado\b/.test(eFe.cls), JSON.stringify(eFe))
  conta('estado: QR = "Desconectado" amarelo, com o que fazer', eQr.txt === 'Desconectado' && /\balerta\b/.test(eQr.cls) && /QR/.test(eQr.det), JSON.stringify(eQr))
  conta('estado: caiu = "Caiu" vermelho', eCa.txt === 'Caiu' && /\bruim\b/.test(eCa.cls), JSON.stringify(eCa))
  conta('estado: bloqueado = "Banido" vermelho', eBa.txt === 'Banido' && /\bruim\b/.test(eBa.cls), JSON.stringify(eBa))
  conta('estado: sem leitura = "Sem informacao", nunca "Conectado"', eNa.txt === 'Sem informação' && !/\bok\b/.test(eNa.cls), JSON.stringify(eNa))
  await js2('(async () => { await recarregaEstado(); telaVazia(); return 1 })()')

  await js2('(() => { document.getElementById("ajustes").click() })()')
  await espera(350)
  const aj = await js2('(() => { const c = document.getElementById("modal-corpo");'
    + ' return { aberto: !!document.querySelector(".fundo-modal.on"),'
    + ' secoes: [...c.querySelectorAll(".aj-sec")].map(e => e.textContent.trim()),'
    + ' itens: c.querySelectorAll(".aj-item").length,'
    + ' comIcone: [...c.querySelectorAll(".aj-item .ic svg")].length,'
    + ' temSair: !!document.getElementById("t-sair"), temFechar: !!document.getElementById("t-fechar"),'
    + ' temAjustes: c.textContent.indexOf("Ajustes") >= 0 } })()')
  conta('a janelinha abre e o Sair mora dentro dela', aj.aberto === true && aj.temSair === true, JSON.stringify(aj))
  // AGRUPAR POR ONDE A COISA MORA e o unico corte verdadeiro desta tela: o que vale pra equipe
  // (servidor), o que e so desta maquina, e o que e da conta dele.
  conta('os ajustes vem em secoes, nao numa lista cinza de linhas iguais',
    aj.secoes.length === 3 && /opera/i.test(aj.secoes[0]) && /computador/i.test(aj.secoes[1]) && /conta/i.test(aj.secoes[2]),
    JSON.stringify(aj.secoes))
  // "Colocar alguns icones, pra que a gente bata o olho e ja entenda."
  conta('e cada linha tem icone', aj.comIcone === aj.itens && aj.itens >= 5, aj.comIcone + ' icones em ' + aj.itens + ' linhas')

  // A REGRA DE PROXY NAO TEM INTERRUPTOR (17/10/2026). Palavras do Bruno: "eu quero que todos os
  // numeros, por padrao, exijam proxy e, sim, por padrao, todos eles tem que ter o IP do Brasil.
  // NAO TEM COMO DESATIVAR ISSO AQUI."
  //
  // ESTE TESTE SUBSTITUI o que media os dois interruptores (`sw1`/`sw2`) ligando e desligando. Ele
  // mede DUAS coisas que o teste antigo nao podia medir, porque antes havia o que clicar:
  //   1) a linha continua na tela, dizendo a regra, com um selo fixo onde era a chave - regra que
  //      ninguem enuncia vira surpresa no dia em que ela barra alguem;
  //   2) NAO EXISTE NADA PRA CLICAR ali. E esta e a parte que importa: um `role="switch"` que
  //      sobrasse por descuido seria um jeito escondido de desligar a regra, e `node --check` nao
  //      pega isso.
  const regra = await js2('(() => { const c = document.getElementById("modal-corpo");'
    + ' const itens = [...c.querySelectorAll(".aj-item")];'
    + ' const i = itens.find(x => /obrigat/i.test(x.textContent));'
    + ' const sec = [...c.querySelectorAll(".aj-sec")].find(x => /opera/i.test(x.textContent));'
    + ' const bloco = []; let n = sec && sec.nextElementSibling;'
    + ' while (n && n.classList.contains("aj-item")) { bloco.push(n); n = n.nextElementSibling }'
    + ' return { achou: !!i, classe: i ? i.className : "",'
    + ' cor: i ? getComputedStyle(i.querySelector(".ic")).color : "",'
    + ' selo: i ? (i.querySelector(".aj-fixo") || {}).textContent || "" : "",'
    + ' linhasDaOperacao: bloco.length,'
    // O MAIS E MENOS do teto de numeros abertos (31/10/2026) moram nesta secao e nao sao chave: so
    // eles ficam de fora da conta. Qualquer outro botao aqui seria um jeito escondido de mexer na regra.
    + ' chavesNaOperacao: bloco.reduce((t, x) => t + x.querySelectorAll(".sw, [role=switch]").length'
    + ' + [...x.querySelectorAll("button")].filter(b => !b.closest(".aj-num")).length, 0),'
    + ' temSw1: !!document.getElementById("sw1"), temSw2: !!document.getElementById("sw2") } })()')
  conta('a regra de proxy esta escrita na tela, em verde',
    regra.achou === true && /\bon\b/.test(regra.classe) && /^rgb\(36, 194, 120\)/.test(regra.cor),
    JSON.stringify(regra))
  conta('com um selo fixo no lugar da chave, nao um controle',
    /sempre/i.test(regra.selo), JSON.stringify({ selo: regra.selo }))
  conta('e NAO existe jeito de desligar: zero chave na secao da operacao',
    regra.chavesNaOperacao === 0 && regra.temSw1 === false && regra.temSw2 === false,
    JSON.stringify({ chaves: regra.chavesNaOperacao, sw1: regra.temSw1, sw2: regra.temSw2 }))
  // A SEGUNDA LINHA DIZ ONDE SE ESCOLHE A PROXY. Sem ela, a tela proibe e nao ensina: a pessoa le
  // "sem proxy nao abre" e nao tem nenhuma pista de onde resolver.
  conta('e a secao diz onde se escolhe a proxy (e, desde 31/10, quantos numeros ficam abertos)',
    regra.linhasDaOperacao === 3 && /Contingência > Proxies/.test(await js2(
      '(() => { const c = document.getElementById("modal-corpo"); return c.textContent })()')),
    JSON.stringify({ linhas: regra.linhasDaOperacao }))

  // O CANO TAMBEM MORREU, e nao so o botao: `window.sw.trava` era o que mandava desligar no
  // servidor. Ponte aberta sem tela nenhuma usando ela e um jeito escondido de desligar a regra.
  const semCano = await js2('(() => ({ trava: typeof (window.sw || {}).trava }))()')
  conta('e a ponte sw.trava nao existe mais no preload', semCano.trava === 'undefined', JSON.stringify(semCano))

  // O CARTAO TEM TETO E A LISTA ROLA. Sem isso a versao da direcao, que e a mais alta, passaria da
  // janela e o Fechar ficaria fora da tela justo quando ele mais precisa dele.
  const altura = await js2('(() => { const c = document.getElementById("modal-corpo");'
    + ' const l = c.querySelector(".aj-lista"); const s = getComputedStyle(c);'
    + ' return { max: s.maxHeight, rola: getComputedStyle(l).overflowY,'
    + ' cabe: c.getBoundingClientRect().height <= window.innerHeight } })()')
  conta('a janelinha tem teto de altura e a lista rola por dentro',
    altura.max !== 'none' && altura.rola === 'auto' && altura.cabe === true, JSON.stringify(altura))

  // ══ NUMEROS ABERTOS AO MESMO TEMPO E DA OPERACAO (31/10/2026) ═════════════════════════
  //
  // "O meu vendedor falou que ele nao consegue abrir mais de 7 instancias ao mesmo tempo, sendo que
  // eu coloquei ali o numero de abertas ao mesmo tempo para pelo menos 8" (Bruno). O ajuste era SO
  // DAQUELE computador: o 8 dele valia no PC dele. Agora a direcao muda e vale pra equipe inteira.
  const tetoDir = await js2('(() => { const c = document.getElementById("modal-corpo");'
    + ' const sec = [...c.querySelectorAll(".aj-sec")];'
    + ' const op = sec.find(x => /opera/i.test(x.textContent)), pc = sec.find(x => /computador/i.test(x.textContent));'
    + ' const blocoDe = (s) => { const b = []; let n = s && s.nextElementSibling;'
    + ' while (n && n.classList.contains("aj-item")) { b.push(n); n = n.nextElementSibling } return b };'
    + ' const it = document.getElementById("aj-teto");'
    + ' return { naOperacao: !!it && blocoDe(op).includes(it), noPc: blocoDe(pc).some(x => /abertos ao mesmo tempo/i.test(x.textContent)),'
    + ' texto: it ? it.textContent : "", valor: (document.getElementById("teto") || {}).value } })()')
  conta('na direcao, "Numeros abertos ao mesmo tempo" mora na secao DA OPERACAO, nao na do computador',
    tetoDir.naOperacao === true && tetoDir.noPc === false, JSON.stringify(tetoDir))
  conta('e a linha diz que vale em todos os computadores', /todos os computadores/.test(tetoDir.texto), tetoDir.texto)
  const antesTeto = Number(tetoDir.valor)
  await js2('(() => { document.getElementById("teto-mais").click() })()')
  await espera(250)
  const depoisMais = await js2('(() => ({ v: document.getElementById("teto").value,'
    + ' ch: (window.__ver()).filter(c => c.nome === "teto").map(c => c.args[0]) }))()')
  conta('o mais pede o proximo numero e o campo mostra o que ficou gravado',
    Number(depoisMais.v) === antesTeto + 1 && depoisMais.ch[depoisMais.ch.length - 1] === antesTeto + 1, JSON.stringify(depoisMais))
  // A DASH NAO GRAVOU (o duble recusa o 13): o campo nao pode ficar mostrando um teto que os outros
  // computadores nao tem.
  await js2('(() => { const c = document.getElementById("teto"); c.value = "13"; c.dispatchEvent(new Event("change")) })()')
  await espera(250)
  const recusou = await js2('(() => { const it = document.getElementById("aj-teto");'
    + ' return { v: document.getElementById("teto").value, cls: it.className, txt: it.textContent } })()')
  conta('recusado: o campo volta pro que vale e a linha diz que nao salvou',
    Number(recusou.v) === antesTeto + 1 && /alerta/.test(recusou.cls) && /Não salvou/.test(recusou.txt), JSON.stringify(recusou))
  // O VENDEDOR VE O NUMERO QUE VALE, sem botao: controle que nao muda nada e pior que nenhum.
  await js2('(async () => { window.__poeDirecao(false); fechaModal(); await recarregaEstado(); document.getElementById("ajustes").click() })()')
  await espera(350)
  const tetoVend = await js2('(() => { const c = document.getElementById("modal-corpo");'
    + ' const it = [...c.querySelectorAll(".aj-item")].find(x => /abertos ao mesmo tempo/i.test(x.textContent));'
    + ' return { achou: !!it, controles: it ? it.querySelectorAll("button, input").length : -1,'
    + ' fixo: ((it && it.querySelector(".aj-fixo")) || {}).textContent || "",'
    + ' secoes: [...c.querySelectorAll(".aj-sec")].map(e => e.textContent.trim()), proxy: /obrigat/i.test(c.textContent) } })()')
  conta('no vendedor o numero aparece sem botao, com o valor da direcao',
    tetoVend.achou === true && tetoVend.controles === 0 && Number(tetoVend.fixo) === antesTeto + 1, JSON.stringify(tetoVend))
  conta('numa secao que diz que quem define e a direcao (e sem a linha de proxy, que e so dela)',
    /dire/i.test(tetoVend.secoes[0] || '') && tetoVend.proxy === false, JSON.stringify(tetoVend.secoes))
  await js2('(async () => { window.__poeDirecao(true); fechaModal(); await recarregaEstado(); document.getElementById("ajustes").click() })()')
  await espera(350)

  // UM CLIQUE NAO SAI. Este e o pedido em palavras, e e o que o rodape nao tinha.
  const saidasAntes = Number(await js2('(window.__ver()).filter(c => c.nome === "sair").length'))
  await js2('(() => { document.getElementById("t-sair").click() })()')
  await espera(300)
  const armado = await js2('(() => { const b = document.getElementById("t-sair");'
    + ' return { classe: b ? b.className : "", txt: b ? b.textContent : "",'
    + ' temConta: !!document.querySelector(".aj-conta"),'
    + ' saiu: (window.__ver()).filter(c => c.nome === "sair").length } })()')
  conta('o primeiro clique no Sair NAO sai da conta, so arma',
    armado.saiu === saidasAntes && /armado/.test(armado.classe), JSON.stringify({ classe: armado.classe, saiu: armado.saiu }))
  conta('e a tela diz que esta esperando o segundo clique',
    /Clique de novo/.test(armado.txt) && armado.temConta === true, armado.txt.replace(/\s+/g, ' ').slice(0, 70))

  // E SAIR DA JANELINHA DESARMA. Senao o botao ficaria armado esperando o segundo clique na
  // proxima visita, e esse segundo clique seria o PRIMEIRO dela: um clique so pra sair de novo.
  await js2('(() => { fechaModal(); document.getElementById("ajustes").click() })()')
  await espera(350)
  const desarmou = await js2('(() => { const b = document.getElementById("t-sair");'
    + ' return { classe: b ? b.className : "", txt: b ? b.textContent : "" } })()')
  conta('fechar a janelinha desarma o Sair', !/armado/.test(desarmou.classe) && /Sair da conta/.test(desarmou.txt),
    desarmou.txt.replace(/\s+/g, ' ').slice(0, 60))

  // DOIS CLIQUES SAEM, e a tela de entrar aparece com as views escondidas: o WhatsApp do numero
  // aberto fica POR CIMA da casca, e telaLogin nao escondia nada - o vendedor saia da conta e
  // continuava vendo a conversa, achando que o clique nao pegou.
  await js2('(() => { document.getElementById("t-sair").click() })()')
  await espera(250)
  await js2('(() => { document.getElementById("t-sair").click() })()')
  await espera(500)
  const saiu = await js2('(() => ({ saiu: (window.__ver()).filter(c => c.nome === "sair").length,'
    + ' escondeu: (window.__ver()).filter(c => c.nome === "esconder").length,'
    + ' modalAberto: !!document.querySelector(".fundo-modal.on"),'
    + ' login: (document.getElementById("palco") || {}).textContent || "" }))()')
  conta('o segundo clique sai de verdade', saiu.saiu === saidasAntes + 1, JSON.stringify(saiu.saiu))
  conta('a janelinha fecha sem trazer o WhatsApp de volta por cima', saiu.modalAberto === false, String(saiu.modalAberto))
  conta('e a tela de entrar aparece com as views escondidas',
    /Entrar/.test(saiu.login) && saiu.escondeu >= 1, saiu.login.replace(/\s+/g, ' ').slice(0, 50))

  // ══ O BOTAO DA SETINHA, que abre o numero em JANELA PROPRIA ════════════════════════════
  //
  // "Alem do botao de abrir o WhatsApp, tivesse um botaozinho do lado, com a setinha mirando para a
  // parte superior direita, destacadinho tambem, mais ou menos do mesmo tamanho, quadrado e
  // verdinho. Ele vai abrir esse WhatsApp em uma janela diferente." (Bruno, 17/10/2026)
  await js2('(() => { fechaModal(); telaAbrir("1574060653") })()')
  await espera(350)
  const btSeta = await js2('(() => { const a = document.getElementById("ab-abrir"); const q = document.getElementById("ab-destacar");'
    + ' if (!a || !q) return { falta: !a ? "abrir" : "destacar" };'
    + ' const ra = a.getBoundingClientRect(), rq = q.getBoundingClientRect();'
    + ' const s = getComputedStyle(q);'
    + ' return { ha: Math.round(ra.height), hq: Math.round(rq.height), wq: Math.round(rq.width),'
    + ' alturaIgual: Math.abs(ra.height - rq.height) <= 2, quadrado: Math.abs(rq.width - rq.height) <= 2,'
    + ' verde: s.backgroundColor, lado: Math.round(rq.left - ra.right),'
    + ' temSeta: !!q.querySelector("svg") } })()')
  conta('o botao da setinha existe do lado do Abrir WhatsApp',
    !btSeta.falta && btSeta.lado >= 0 && btSeta.lado <= 16, JSON.stringify(btSeta))
  conta('e e quadrado, verde e da mesma altura do vizinho',
    btSeta.quadrado === true && btSeta.alturaIgual === true && /^rgb\(36, 194, 120\)/.test(btSeta.verde || ''), JSON.stringify(btSeta))
  conta('com a setinha dentro', btSeta.temSeta === true, String(btSeta.temSeta))

  const destacou = await js2('(async () => { document.getElementById("ab-destacar").click();'
    + ' await new Promise(r => setTimeout(r, 400));'
    + ' return (window.__ver()).filter(c => c.nome === "destacar").map(c => String(c.args[1] || "")) })()')
  conta('clicar nele manda destacar aquele numero', destacou.includes('1574060653'), JSON.stringify(destacou))

  // ══ A VERSAO DE COBRADOR NA CASCA (31/10/2026) ══════════════════════════════════════════════
  // "o CRM dele vai ser literalmente o nosso Kanban" e "uma visualizacao de agenda: quais ele deve
  // cobrar, quais sao os atrasados e os que vao chegar mais a frente".
  ponto = 'cobranca casca'
  await js2('(async () => { fechaModal(); window.__poeCobranca(true); await recarregaEstado(); telaVazia() })()')
  await espera(1400)   // o vigia de 1 s do quadro mostra a faixa
  const cb1 = await js2('(() => ({ cob: !document.getElementById("cob").hidden, crm: !document.getElementById("crm").hidden,'
    + ' selo: !document.getElementById("modo-cob").hidden, chaves: document.querySelectorAll(".lista .sw").length,'
    + ' contadores: document.querySelectorAll(".lista .cnt").length, grupo: (document.querySelector(".lista .vend .qtd") || {}).textContent || "",'
    + ' mini: document.getElementById("cob-mini").textContent, abreAgenda: !!document.getElementById("abre-agenda") }))()')
  conta('cobranca: a faixa de baixo e a da cobranca, nao o CRM do atendimento', cb1.cob && !cb1.crm, JSON.stringify(cb1))
  conta('cobranca: o topo diz que e a versao de cobranca', cb1.selo === true)
  conta('cobranca: numero do cobrador sem interruptor e sem contador de lead', cb1.chaves === 0 && cb1.contadores === 0, JSON.stringify(cb1))
  conta('cobranca: o grupo conta os conectados, nao "recebendo"', /1\/2 conectados/.test(cb1.grupo), cb1.grupo)
  // A CHAVE DO NUMERO DE COBRANCA (30/11/2026): com 2+ numeros Em uso (`cob_rodizio`) cada um ganha a
  // chave do cliente novo. Sem o campo (worker antigo) a linha fica sem chave: e o teste de cima.
  const cbK = await js2('(() => { estado.numeros.forEach((n, i) => { n.cob_rodizio = 2; n.ligado = i === 0; n.cob_recebe = i === 0 }); desenhaLista();'
    + ' return [...document.querySelectorAll(".lista .num")].map(l => { const s = l.querySelector(".sw");'
    + ' return { tem: !!s, on: !!(s && s.classList.contains("on")), rec: l.classList.contains("recebendo"), dica: s ? s.title : "", frase: l.title } }) })()')
  conta('cobranca com dois numeros Em uso: cada um ganha a chave do cliente novo', cbK.length === 2 && cbK.every((x) => x.tem), JSON.stringify(cbK))
  conta('o ligado fica verde e destacado; o desligado diz que os novos vao pro ligado', cbK[0].on && cbK[0].rec && !cbK[1].on && !cbK[1].rec && /número ligado/.test(cbK[1].dica), JSON.stringify(cbK))
  conta('e a frase da linha diz quem recebe cliente novo', /recebe cliente novo/.test(cbK[0].frase) && /não recebe cliente novo/.test(cbK[1].frase), cbK.map((x) => x.frase).join(' | '))
  const cbK2 = await js2('(() => { estado.numeros.forEach(n => { n.ligado = false; n.cob_recebe = true }); desenhaLista();'
    + ' return [...document.querySelectorAll(".lista .num .sw")].map(s => s.title) })()')
  conta('todos desligados: a chave explica que os dois dividem os novos, como antes', cbK2.length === 2 && cbK2.every((t) => /Todos desligados/.test(t)), JSON.stringify(cbK2))
  const cbK3 = await js2('(async () => { document.querySelectorAll(".lista .num .sw")[1].click(); await new Promise(r => setTimeout(r, 60));'
    + ' const s = document.querySelectorAll(".lista .num .sw")[1]; const na = { on: s.classList.contains("on"), ocupado: s.classList.contains("ocupado") };'
    + ' await new Promise(r => setTimeout(r, 500)); return { na, chamou: (window.__ver()).filter(c => c.nome === "roleta").pop() } })()')
  conta('clicar liga na hora (travada enquanto grava) e manda ligar aquele numero', cbK3.na.on && cbK3.na.ocupado && cbK3.chamou && /77776666$/.test(String(cbK3.chamou.args[0])) && cbK3.chamou.args[1] === true, JSON.stringify(cbK3))
  await espera(300)
  const cbK4 = await js2('(() => { estado.numeros.forEach((n, i) => { n.cob_rodizio = i === 0 ? 1 : 0; n.ligado = false; n.cob_recebe = i === 0; n.status = i === 0 ? "Em uso" : "Disponível" }); desenhaLista();'
    + ' return [...document.querySelectorAll(".lista .num")].map(l => ({ sw: (l.querySelector(".sw") || {}).title || "", selo: (l.querySelector(".sw-off") || {}).title || "", rec: l.classList.contains("recebendo") })) })()')
  conta('um so Em uso: tem a chave e a dica diz que ele recebe de qualquer jeito; o que nao esta Em uso mostra o selo com o porque',
    /Único número Em uso/.test(cbK4[0].sw) && cbK4[0].rec && !cbK4[1].sw && /Em uso na Contingência/.test(cbK4[1].selo) && /Disponível/.test(cbK4[1].selo) && !cbK4[1].rec, JSON.stringify(cbK4))
  await js2('(async () => { await recarregaEstado(); desenhaLista() })()')
  conta('cobranca: a faixa conta so os dele (atrasado, hoje, sem retorno, chegando) e o recebido hoje',
    /Atrasados1/.test(cb1.mini) && /Hoje1/.test(cb1.mini) && /Sem retorno1/.test(cb1.mini) && /Chegando1/.test(cb1.mini) && /297,00/.test(cb1.mini), cb1.mini)
  conta('cobranca: a tela vazia oferece abrir a agenda', cb1.abreAgenda === true)

  await js2('document.getElementById("abre-agenda").click()')
  await espera(450)
  const colsCob = () => js2('(() => ({ on: document.getElementById("cob").classList.contains("on"),'
    + ' cols: [...document.querySelectorAll("#cob-corpo .crm-col")].map(c => ({ col: c.dataset.col, n: (c.querySelector(".crm-col-cab span") || {}).textContent,'
    + ' nomes: [...c.querySelectorAll(".cob-card .cob-l1 b")].map(b => b.textContent) })) }))()')
  const cb2 = await colsCob()
  const col = (r, id) => (r.cols.find((c) => c.col === id) || { nomes: [] }).nomes.join(',')
  conta('cobranca: o quadro abre na agenda, tirando o WhatsApp da frente', cb2.on && (await js2('(window.__ver()).some(c => c.nome === "crmAbrir" && c.args[0] === true)')), JSON.stringify(cb2.cols.map((c) => c.col)))
  conta('agenda: Atrasados, Hoje e Proximos nos lugares certos', col(cb2, 'atrasados') === 'Ana Atrasada' && col(cb2, 'hoje') === 'Bia Hoje' && col(cb2, 'proximos') === 'Caio Amanha', JSON.stringify(cb2.cols))
  conta('agenda: Sem retorno tem o Davi e NAO o Gil, que e de outro cobrador', col(cb2, 'sem') === 'Davi Sem Data', col(cb2, 'sem'))
  conta('agenda: Chegando tem quem saiu pra entrega', col(cb2, 'chegando') === 'Eva Chegando', col(cb2, 'chegando'))
  // A ORDEM QUE O BRUNO PEDIU EM 03/11: a fila do dia, do que ja passou pro que vem mais pra frente.
  // E "ENTRARAM EM CONTATO" NA FRENTE DE TUDO (03/11): e cliente esperando resposta agora.
  conta('agenda: colunas na ordem Entraram em contato, Atrasados, Sem retorno, Hoje, Chegando, Proximos', cb2.cols.map((c) => c.col).join('|') === 'contato|atrasados|sem|hoje|chegando|proximos', cb2.cols.map((c) => c.col).join('|'))
  const miniOrdem = await js2('[...document.querySelectorAll("#cob-mini em")].map(e => e.textContent).join("|")')
  conta('a faixa de baixo segue a mesma ordem', miniOrdem === 'Contato|Atrasados|Sem retorno|Hoje|Chegando|Recebido hoje', miniOrdem)
  conta('contato: quem escreveu sai de Proximos e vai pra primeira coluna, mesmo sendo de outro cobrador', col(cb2, 'contato') === 'Ivo Escreveu' && col(cb2, 'proximos') === 'Caio Amanha', JSON.stringify({ c: col(cb2, 'contato'), p: col(cb2, 'proximos') }))
  conta('contato: o card diz ha quanto tempo o cliente escreveu', /escreveu há 5 min/.test(await js2('(document.querySelector(".crm-col[data-col=contato] .cob-q") || {}).textContent')))
  const divisoria = await js2('[...document.querySelectorAll(".crm-col[data-col=proximos] .cob-dia-n")].map(d => d.textContent).join("|")')
  conta('proximos: a divisoria do dia diz quantos pedidos', /^Amanhã · \d\d\/\d\d1 pedido$/.test(divisoria), divisoria)
  conta('proximos: o card so diz a hora (o dia esta na divisoria)', /^\d\d:\d\d$/.test(await js2('(document.querySelector(".crm-col[data-col=proximos] .cob-q") || {}).textContent')))
  // O QUADRO PISCAVA (03/11): o vigia de 1 s lia a foto do estado, que ainda dizia "fechado", e
  // fechava o quadro logo depois do clique. A foto aqui continua dizendo fechado de proposito.
  await espera(1300)
  const cbFica = await js2('({ on: document.getElementById("cob").classList.contains("on"), foto: estado.crm && estado.crm.aberto })')
  conta('cobranca: o quadro continua aberto depois do vigia (nao abre e fecha)', cbFica.on === true && cbFica.foto === false, JSON.stringify(cbFica))
  await js2('(() => { const c = document.getElementById("cob-meus"); c.checked = false; c.dispatchEvent(new Event("change")) })()')
  await espera(150)
  conta('agenda: sem o "so os meus", o pedido do outro cobrador aparece', /Gil De Outro/.test(col(await colsCob(), 'sem')))
  await js2('(() => { const c = document.getElementById("cob-meus"); c.checked = true; c.dispatchEvent(new Event("change")) })()')

  await js2('document.querySelector("#cob-abas [data-a=kanban]").click()')
  await espera(200)
  const cb3 = await colsCob()
  conta('kanban: as colunas da dash, na ordem, mais a perda', cb3.cols.map((c) => c.col).join('|') === 'A Enviar|Preparando|Enviados|Saiu para Entrega|Entregues|Retirar nos Correios|Requer Atenção|Parcial|Pagos|perda', cb3.cols.map((c) => c.col).join('|'))
  conta('kanban: Cobranca com os tres dele, mais o Ivo que escreveu pra ele, e Pagos com o Fabio', col(cb3, 'Entregues').split(',').sort().join(',') === 'Ana Atrasada,Bia Hoje,Davi Sem Data,Ivo Escreveu' && col(cb3, 'Pagos') === 'Fabio Pago', JSON.stringify(cb3.cols))
  conta('kanban: a perda fica recolhida, so com a contagem', (cb3.cols.find((c) => c.col === 'perda') || {}).n === '1')

  await js2('document.querySelector(".cob-card[data-id=\'9001\'] .cob-l1").click()')
  await espera(350)
  const cb4 = await js2('(() => ({ aberta: !document.getElementById("cob-ficha").hidden, txt: document.getElementById("cob-ficha-corpo").textContent,'
    + ' pix: !!document.querySelector("#cob-ficha [data-acao=copiar-link][data-k=pix]"), enviar: !!document.querySelector("#cob-ficha [data-acao=enviar]"),'
    + ' conversa: !!document.querySelector("#cob-ficha [data-acao=conversa]") }))()')
  conta('ficha: clicar no card abre a ficha com o comentario e os links', cb4.aberta && /cliente pediu pra ligar depois/.test(cb4.txt) && cb4.pix, JSON.stringify(cb4).slice(0, 160))
  conta('ficha no quadro: abre a conversa, mas nao "envia" (nao ha conversa na tela)', cb4.conversa && !cb4.enviar, JSON.stringify(cb4).slice(-80))
  const secs = await js2('[...document.querySelectorAll("#cob-ficha .fx-caixa")].map(x => x.dataset.sec + ":" + getComputedStyle(x).borderTopStyle + ":" + (getComputedStyle(x).backgroundColor !== "rgba(0, 0, 0, 0)")).join("|")')
  conta('ficha: Entrega, Retorno e Pagamento em caixas separadas, com borda e fundo', secs === 'entrega:solid:true|retorno:solid:true|pagamento:solid:true', secs)
  const salvas = () => js2('(window.__ver()).filter(c => c.nome === "cobSalva").map(c => c.args)')
  const nSalvas0 = (await salvas()).length
  // O PAINEL DE PAGAMENTO (17/11/2026): o cartao "Pagou tudo" abre com o valor do pedido; nada grava
  // antes do Confirmar, que vai numa chamada so com o dia (pago_quando) e o "antes".
  await js2('document.querySelector("#cob-ficha [data-acao=pg-modo][data-v=tudo]").click()')
  await espera(150)
  const armou = await js2('(() => { const s = document.querySelector("#cob-ficha [data-sec=pagamento]"); return s.querySelector(".fx-pg-valor").value + " | " + s.querySelector("[data-acao=pg-confirma]").textContent })()')
  conta('ficha: "Pagou tudo" abre o painel com o valor e o botao diz quanto, antes de gravar', /^297,00 \| Confirmar pago · R\$\s297,00$/.test(armou) && (await salvas()).length === nSalvas0, armou)
  await js2('document.querySelector("#cob-ficha [data-acao=pg-confirma]").click()')
  await espera(450)
  const pg = (await salvas()).slice(nSalvas0)
  const hojeIso2 = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') })()
  conta('ficha: confirmado, grava pago + valor + Pagos + o dia numa chamada so, com o "antes"',
    pg.length === 1 && pg[0][0] === '9001' && pg[0][1].spg === 'Pago' && pg[0][1].valor_neg === 297 && pg[0][1].col === 'Pagos' && pg[0][1].pago_quando === hojeIso2 && pg[0][1].antes && pg[0][1].antes.col === 'Cobrança' && !pg[0][1].comment_add, JSON.stringify(pg))
  await js2('(() => { const t = document.querySelector("#cob-ficha .fx-com"); t.value = "prometeu pagar sexta"; document.querySelector("#cob-ficha [data-acao=comentar]").click() })()')
  await espera(450)
  const cm = (await salvas()).pop()
  conta('ficha: o comentario vai sem "who" (o servidor carimba quem esta logado)', cm && cm[1].comment_add && cm[1].comment_add.tx === 'prometeu pagar sexta' && !('who' in cm[1].comment_add), JSON.stringify(cm))
  await js2('document.querySelector("#cob-ficha [data-acao=copiar-link][data-k=pix]").click()')
  await espera(250)
  conta('ficha: copiar o Pix copia o link curto', await js2('(window.__ver()).some(c => c.nome === "copiar" && c.args[0] === "https://sw.li/abc")'))

  // ══ RETORNO POR DIA, O CALENDARIO DA FICHA E O PAGAMENTO PARCIAL (05/11/2026) ═══════════════
  // "nenhum lead retorna daqui a 1 hora (...) a partir de 1 dia, 2 dias, 7 dias, 10 dias"; "esse
  // calendario esta muito feio (...) deixa no design padrao da nossa dash"; "o botao de pagamento
  // parcial"; "aquele textinho 'valor recebido' pode remover". A ficha aberta e a da Ana (9001).
  ponto = 'ficha retorno e parcial'
  const atalhos = await js2('[...document.querySelectorAll("#cob-ficha [data-sec=retorno] [data-acao=agend]:not([data-v=\'\'])")].map(b => b.textContent).join("|")')
  conta('ficha: os atalhos de retorno sao por dia (nada de "daqui 1 h")', atalhos === 'Amanhã|2 dias|3 dias|7 dias|10 dias|15 dias', atalhos)
  conta('ficha: o campo nativo de data sumiu; entra o "Outro dia" com o calendario fechado', await js2('!document.querySelector("#cob-ficha input[type=datetime-local]") && !!document.querySelector("#cob-ficha [data-acao=cal-abre]") && document.querySelector("#cob-ficha .fx-cal").hidden === true'))
  await js2('document.querySelector("#cob-ficha [data-acao=cal-abre]").click()')
  await espera(120)
  const hojeK2 = await js2('window.SWCob.chaveDia(Date.now())')
  const amanhaK2 = await js2('window.SWCob.chaveDia(Date.now() + 86400000)')
  const calA = await js2('(() => { const c = document.querySelector("#cob-ficha .fx-cal"); const q = (s) => c.querySelector(s); const d = (e) => (e ? e.dataset.v : ""); return { aberto: !c.hidden, hoje: d(q(".fx-cal-d.hoje")), sel: d(q(".fx-cal-d.sel")), hora: (q(".fx-cal-h.sel") || {}).textContent, passados: c.querySelectorAll(".fx-cal-d:disabled").length, sem: [...c.querySelectorAll(".fx-cal-sem span")].map(s => s.textContent).join(""), verde: getComputedStyle(q(".fx-cal-d.sel")).backgroundColor, largura: c.getBoundingClientRect().width, cabe: c.scrollWidth <= c.clientWidth + 1 } })()')
  // O esperado sai da GRADE DE VERDADE (diasDaGrade do mes de amanha), nao de uma heuristica: no dia 1
  // que cai num domingo nao ha dia passado na grade, e hoje so aparece se o mes de amanha o mostra.
  const gradeEsp = await js2('(() => { const k = "' + amanhaK2 + '", h = "' + hojeK2 + '"; const g = window.SWCob.diasDaGrade(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1); return { passados: g.filter(c => c.k < h).length, temHoje: g.some(c => c.k === h) } })()')
  conta('calendario da ficha: abre no mes de amanha, amanha escolhido as 9h, hoje marcado, dias passados desabilitados, D S T Q Q S S',
    calA.aberto && calA.sel === amanhaK2 && calA.hora === '09h' && calA.sem === 'DSTQQSS' && calA.hoje === (gradeEsp.temHoje ? hojeK2 : '') && calA.passados === gradeEsp.passados, JSON.stringify({ calA, gradeEsp }))
  conta('calendario da ficha: o dia escolhido fica no verde da dash e a grade cabe na ficha', calA.verde === 'rgb(36, 194, 120)' && calA.cabe && calA.largura > 300, JSON.stringify({ verde: calA.verde, cabe: calA.cabe, largura: calA.largura }))
  const depois2K = await js2('window.SWCob.chaveDia(Date.now() + 2 * 86400000)')
  await js2('(() => { const c = document.querySelector("#cob-ficha .fx-cal"); if (!c.querySelector(".fx-cal-d[data-v=\'' + depois2K + '\']")) c.querySelector("[data-acao=cal-mes][data-v=\'1\']").click() })()')
  await espera(60)
  await js2('document.querySelector("#cob-ficha .fx-cal .fx-cal-d[data-v=\'' + depois2K + '\']").click()')
  await espera(60)
  await js2('document.querySelector("#cob-ficha .fx-cal [data-acao=cal-hora][data-v=\'14\']").click()')
  await espera(60)
  await js2('document.querySelector("#cob-ficha .fx-cal [data-acao=cal-min][data-v=\'30\']").click()')
  await espera(60)
  const escCal = await js2('({ pe: document.querySelector("#cob-ficha .fx-cal-escolhido").textContent, sel: document.querySelector("#cob-ficha .fx-cal-d.sel").dataset.v, hora: document.querySelector("#cob-ficha .fx-cal [data-acao=cal-hora].sel").dataset.v, min: document.querySelector("#cob-ficha .fx-cal [data-acao=cal-min].sel").dataset.v })')
  conta('calendario da ficha: clicar no dia, na hora e no minuto marca os tres e o pe diz quando', escCal.sel === depois2K && escCal.hora === '14' && escCal.min === '30' && / às 14:30$/.test(escCal.pe), JSON.stringify(escCal))
  const nSalvasCal = (await salvas()).length
  await js2('document.querySelector("#cob-ficha [data-acao=cal-marca]").click()')
  await espera(450)
  const gravouCal = (await salvas()).slice(nSalvasCal)
  conta('calendario da ficha: "Marcar" grava o agend com o dia, a hora e o minuto escolhidos', gravouCal.length === 1 && gravouCal[0][0] === '9001' && gravouCal[0][1].agend === depois2K + 'T14:30', JSON.stringify(gravouCal))
  conta('ficha: depois de gravar, a ficha redesenha com o calendario fechado', await js2('document.querySelector("#cob-ficha .fx-cal").hidden === true'))
  // A RELEITURA DE FUNDO NAO FECHA O CALENDARIO: outro cobrador mexeu no quadro no meio da escolha
  // do dia. A ficha so redesenha por cima quando ele nao esta no meio de nada (fichaOcupada).
  await js2('document.querySelector("#cob-ficha [data-acao=cal-abre]").click()')
  await espera(100)
  await js2('document.querySelector("#cob-ficha .fx-cal [data-acao=cal-mes][data-v=\'1\']").click()')
  await espera(60)
  const mesAntes = await js2('document.querySelector("#cob-ficha .fx-cal-nav b").textContent')
  await js2('window.__poeCobPedidos([{ id: "9199", nome: "Zeca Novo", wa: "11911119199", col: "Entregues", colBruta: "Cobrança" }]); window.__swCob.busca()')
  await espera(600)
  const calDepois = await js2('({ aberto: !document.querySelector("#cob-ficha .fx-cal").hidden, mes: document.querySelector("#cob-ficha .fx-cal-nav b").textContent, zeca: !!document.querySelector(".cob-card[data-id=\'9199\']") })')
  conta('calendario da ficha: a releitura de fundo (o quadro mudou) redesenha o quadro mas nao fecha o calendario nem perde o mes', calDepois.aberto && calDepois.mes === mesAntes && calDepois.zeca, JSON.stringify({ mesAntes, calDepois }))
  await js2('document.querySelector("#cob-ficha [data-acao=cal-abre]").click(); document.querySelector("#cob-ficha .fx").__marca = 1; window.__poeCobPedidos([]); window.__swCob.busca()')
  await espera(600)
  conta('calendario da ficha: fechado, a releitura de fundo volta a redesenhar a ficha (o no .fx e outro)', await js2('document.querySelector("#cob-ficha .fx-cal").hidden === true && !document.querySelector(".cob-card[data-id=\'9199\']") && !document.querySelector("#cob-ficha .fx").__marca'))
  // O "TIRAR" (o pedido 9001 tem retorno): grava agend vazio.
  const nTirar = (await salvas()).length
  await js2('document.querySelector("#cob-ficha [data-sec=retorno] [data-acao=agend][data-v=\'\']").click()')
  await espera(450)
  const tirouRet = (await salvas()).slice(nTirar)
  conta('ficha: "Tirar" grava o retorno vazio', tirouRet.length === 1 && tirouRet[0][0] === '9001' && tirouRet[0][1].agend === '', JSON.stringify(tirouRet))
  // "O PEDIDO MUDOU" (409): a ficha avisa UMA frase (sem ponto duplo) e rele o pedido sozinha.
  await js2('window.__swCob.abreFicha("9002")')
  await espera(400)
  const nLe409 = await js2('(window.__ver()).filter(c => c.nome === "cobPedido" && String(c.args[0]) === "9002").length')
  await js2('document.querySelector("#cob-ficha .fx").__marca = 1; document.querySelector("#cob-ficha [data-sec=retorno] [data-acao=agend]:not([data-v=\'\'])").click()')
  await espera(600)
  const m409 = await js2('({ msg: document.querySelector("#cob-ficha .fx-msg").textContent, releu: (window.__ver()).filter(c => c.nome === "cobPedido" && String(c.args[0]) === "9002").length, nova: !document.querySelector("#cob-ficha .fx").__marca })')
  // (a releitura pedida pela ficha zera a assinatura do quadro, e a busca que vem junto rele a ficha de novo: 1 ou 2 leituras)
  conta('ficha: a dash recusou com "o pedido mudou": uma frase so, e a ficha rele o pedido sozinha', m409.msg === 'Não salvou: O pedido mudou desde que você abriu. Recarregue e tente de novo.' && m409.releu >= nLe409 + 1 && m409.nova, JSON.stringify(m409))
  await js2('window.__swCob.abreFicha("9001")')
  await espera(400)
  // o pagamento parcial, pelo painel com icones (17/11/2026)
  conta('ficha: sem o rotulo "Valor recebido"; os dois cartoes (Pagou tudo, Uma parte) lado a lado e o painel fechado',
    await js2('(() => { const s = document.querySelector("#cob-ficha [data-sec=pagamento]"); const a = s.querySelector("[data-acao=pg-modo][data-v=tudo]"), b = s.querySelector("[data-acao=pg-modo][data-v=parte]"); return !/Valor recebido/.test(s.textContent) && !!a && !!b && s.querySelector(".fx-pg").hidden && Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) < 2 })()'))
  const nP0 = (await salvas()).length
  await js2('(() => { document.querySelector("#cob-ficha [data-acao=pg-modo][data-v=parte]").click(); const i = document.querySelector("#cob-ficha .fx-pg-valor"); i.value = "297,00"; i.dispatchEvent(new Event("input", { bubbles: true })) })()')
  await espera(100)
  const quita = await js2('(() => { const s = document.querySelector("#cob-ficha [data-sec=pagamento]"); return s.querySelector(".fx-pg-dica").textContent + " | " + s.querySelector("[data-acao=pg-confirma]").textContent + " | " + s.querySelector("[data-linha=prox]").hidden })()')
  conta('parcial: valor que quita o pedido vira quitacao (avisa, o botao diz Confirmar pago e some o proximo), sem gravar', /^Esse valor quita o pedido\. \| Confirmar pago · R\$\s297,00 \| true$/.test(quita) && (await salvas()).length === nP0, quita)
  await js2('(() => { const i = document.querySelector("#cob-ficha .fx-pg-valor"); i.value = "100"; i.dispatchEvent(new Event("input", { bubbles: true })) })()')
  await espera(100)
  const armouP = await js2('document.querySelector("#cob-ficha [data-acao=pg-confirma]").textContent')
  conta('parcial: com 100 o botao diz "Registrar parte", sem gravar', /^Registrar parte · R\$\s100,00$/.test(armouP) && (await salvas()).length === nP0, armouP)
  await js2('document.querySelector("#cob-ficha [data-acao=pg-confirma]").click()')
  await espera(450)
  const gp = (await salvas()).slice(nP0)
  conta('parcial: confirmado, grava pagamento_add {valor, quando} e a anotacao, com o "antes" e sem spg nem coluna (o pedido fica na fila)',
    gp.length === 1 && gp[0][0] === '9001' && gp[0][1].pagamento_add && gp[0][1].pagamento_add.valor === 100 && gp[0][1].pagamento_add.quando === hojeIso2 && !('spg' in gp[0][1]) && !('col' in gp[0][1]) && !('valor_neg' in gp[0][1]) && !('agend' in gp[0][1])
      && gp[0][1].comment_add && /^Pagou R\$\s100,00 em/.test(gp[0][1].comment_add.tx) && gp[0][1].antes && gp[0][1].antes.col === 'Cobrança', JSON.stringify(gp))
  // a ficha de quem ja pagou uma parte (o 9004 vem do servidor com saldo 347 e uma parcela de 150)
  await js2('window.__swCob.abreFicha("9004")')
  await espera(400)
  const fp = await js2('(() => { const s = document.querySelector("#cob-ficha [data-sec=pagamento]"); return { txt: s.textContent.replace(/\u00a0/g, " "), parc: [...s.querySelectorAll(".fx-parcelas span")].map(x => x.title.replace(/\u00a0/g, " ")).join("|"), tile: s.querySelector("[data-acao=pg-modo][data-v=tudo]").textContent } })()')
  conta('ficha com parcela: a barra diz o que ja entrou e o que falta, a parcela mostra quem registrou e o cartao vira "Quitou"',
    /R\$ 150,00 de R\$ 497,00falta R\$ 347,00/.test(fp.txt) && /03\/11\/2026 · R\$ 150,00 · Haynan/.test(fp.parc) && fp.tile === 'Quitou', JSON.stringify(fp))
  const nQ0 = (await salvas()).length
  await js2('document.querySelector("#cob-ficha [data-acao=pg-modo][data-v=tudo]").click()')
  await espera(100)
  const armouQ = await js2('(() => { const s = document.querySelector("#cob-ficha [data-sec=pagamento]"); return s.querySelector(".fx-pg-valor").value + " | " + s.querySelector("[data-acao=pg-confirma]").textContent.replace(/\u00a0/g, " ") })()')
  await js2('document.querySelector("#cob-ficha [data-acao=pg-confirma]").click()')
  await espera(450)
  const gq = (await salvas()).slice(nQ0)
  conta('ficha com parcela: "Quitou" vem com o resto, confirma, registra ele como parcela e fecha com o total (150 + 347 = 497)',
    armouQ === '347,00 | Confirmar pago · R$ 347,00' && gq.length === 1 && gq[0][0] === '9004' && gq[0][1].pagamento_add && gq[0][1].pagamento_add.valor === 347 && gq[0][1].spg === 'Pago' && gq[0][1].valor_neg === 497 && gq[0][1].col === 'Pagos' && gq[0][1].antes.spg === 'Parcial', JSON.stringify({ armouQ, gq }))
  ponto = 'cobranca conversa'

  await js2('window.__swCob.fechaFicha(); document.querySelector(".cob-card[data-id=\'9004\'] .cob-zap").click()')
  await espera(300)
  const mn = await js2('(() => { const m = document.getElementById("cob-menu"); return { visivel: !m.hidden, nums: [...m.querySelectorAll("button[data-num]")].map(b => b.dataset.num) } })()')
  conta('conversa: sem numero conectado, oferece a lista dele pra escolher (contingencia)', mn.visivel && mn.nums.join() === '5511988887777,5511977776666', JSON.stringify(mn))
  await js2('document.querySelector("#cob-menu button[data-num=\'5511977776666\']").click()')
  await espera(300)
  const cv = await js2('(() => ({ ultima: (window.__ver()).filter(c => c.nome === "cobConversa").pop(), on: document.getElementById("cob").classList.contains("on") }))()')
  conta('conversa: o numero escolhido abre a conversa do cliente e o quadro sai da frente', cv.ultima && cv.ultima.args[0] === '11911110004' && cv.ultima.args[1] === '5511977776666' && !cv.on, JSON.stringify(cv))
  // E NAO VOLTA SOZINHO: uma foto do estado tirada com o quadro aberto reabria ele em cima da
  // conversa que acabou de abrir.
  await js2('estado.crm = Object.assign({}, estado.crm, { aberto: true })')
  await espera(1300)
  conta('conversa: o quadro nao reabre por cima da conversa', !(await js2('document.getElementById("cob").classList.contains("on")')))
  await js2('estado.crm = Object.assign({}, estado.crm, { aberto: false })')

  await js2('window.__swCob.abre("kanban")')
  await espera(300)
  const nS1 = (await salvas()).length
  await js2('window.__swCob.move("9004", "Pagos")')
  await espera(300)
  conta('kanban: arrastar pra Pagos NAO grava calado, abre a ficha pra confirmar o valor', (await salvas()).length === nS1 && (await js2('window.__swCob.estado().fichaId')) === '9004')
  // O COBRADOR LEVA PRA QUALQUER ETAPA (03/12/2026, pedido do Bruno), igual ao worker e a dash: fora de
  // Pagos e de Roubos vai direto, sem pergunta.
  await js2('window.__swCob.move("9004", "Enviados")')
  await espera(300)
  const mvE = (await salvas()).slice(nS1)
  conta('kanban: etapa de entrega grava direto, sem pop-up', mvE.length === 1 && mvE[0][1].col === 'Enviados' && !(await js2('!!document.querySelector(".fx-pop")')), JSON.stringify(mvE))
  await js2('window.__swCob.move("9004", "Frustrados")')
  await espera(300)
  const mv = (await salvas()).slice(nS1 + 1)
  conta('kanban: arrastar pra uma frustracao grava a coluna com o "antes"', mv.length === 1 && mv[0][1].col === 'Frustrados' && !!mv[0][1].antes && 'spg' in mv[0][1].antes, JSON.stringify(mv))
  // SAIR DE PAGOS (03/12/2026): o pop-up antes, e so grava no "Mover e avisar". Esc cancela so o pop-up.
  const nP = (await salvas()).length
  js2('window.__swCob.move("9006", "Entregues")').catch(() => {})
  await espera(250)
  const pp = await js2('(() => { const e = document.querySelector(".fx-pop"); return e ? { t: e.querySelector("#fx-pop-t").textContent, x: e.textContent, foco: document.activeElement && document.activeElement.textContent } : null })()')
  conta('kanban: tirar de Pagos abre o pop-up que diz que a direcao vai ser avisada, sem gravar', !!pp && pp.t === 'A direção vai ser avisada' && /Fabio Pago/.test(pp.x) && /deixa de contar/.test(pp.x) && pp.foco === 'Mover e avisar' && (await salvas()).length === nP, JSON.stringify(pp))
  await js2('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))')
  await espera(200)
  conta('kanban: Esc fecha so o pop-up, o quadro continua aberto e nada muda', !(await js2('!!document.querySelector(".fx-pop")')) && (await js2('document.getElementById("cob").classList.contains("on")')) && (await salvas()).length === nP)
  js2('window.__swCob.move("9006", "Entregues")').catch(() => {})
  await espera(250)
  await js2('document.querySelector(".fx-pop [data-sim]").click()')
  await espera(350)
  const mvP = (await salvas()).slice(nP)
  conta('kanban: "Mover e avisar" grava a etapa com o pagamento desfeito', mvP.length === 1 && mvP[0][0] === '9006' && mvP[0][1].col === 'Entregues' && mvP[0][1].spg === 'Pendente' && mvP[0][1].antes.spg === 'Pago', JSON.stringify(mvP))
  await js2('window.__swCob.move("9002", "Frustrados")')
  await espera(400)
  const volta = await js2('(() => ({ aviso: document.getElementById("cob-aviso").textContent, onde: [...document.querySelectorAll("#cob-corpo .crm-col")].find(c => c.querySelector(".cob-card[data-id=\'9002\']"))?.dataset.col }))()')
  conta('kanban: a dash recusou, o card volta e a tela diz por que', volta.onde === 'Entregues' && /Não salvou/.test(volta.aviso), JSON.stringify(volta))

  // ══ O CALENDARIO DO MES (05/11/2026) ═══════════════════════════════════════════════════════
  // "um terceiro [quadro], mais ou menos essa visualizacao [a Agenda de retornos da dash], pra eles
  // saberem que dia do mes tem retorno, quais sao os pedidos, e ter uma nocao".
  ponto = 'cobranca calendario'
  await js2('document.querySelector("#cob-abas [data-a=cal]").click()')
  await espera(300)
  const hojeK = await js2('window.SWCob.chaveDia(Date.now())')
  const amanhaK = await js2('window.SWCob.chaveDia(Date.now() + 86400000)')
  const cal1 = await js2('(() => { const g = document.querySelector("#cob-corpo .cob-cal-grade"); const hoje = g && g.querySelector(".cob-cal-dia.hoje"); return {'
    + ' aba: window.__swCob.estado().aba, semana: [...document.querySelectorAll("#cob-corpo .cob-cal-sem span")].map(s => s.textContent).join(" "),'
    + ' celulas: g ? g.querySelectorAll(".cob-cal-dia").length : 0, hojeK: hoje && hoje.dataset.dia, sel: !!hoje && hoje.classList.contains("sel"),'
    + ' hojeEvs: hoje ? [...hoje.querySelectorAll(".cob-cal-ev")].map(e => e.querySelector("span").textContent + (e.classList.contains("rua") ? "(rua)" : "") + (e.getAttribute("draggable") === "true" ? "*" : "")) : [],'
    + ' titulo: (document.querySelector("#cob-corpo .cob-cal-nav h4") || {}).textContent, esperado: window.SWCob.mesRotulo(new Date().getFullYear(), new Date().getMonth()),'
    + ' resumo: document.getElementById("cob-resumo").textContent,'
    + ' lado: (document.querySelector("#cob-corpo .crm-col[data-col=dia] .crm-col-cab b") || {}).textContent,'
    + ' grupos: [...document.querySelectorAll("#cob-corpo .crm-col[data-col=dia] .cob-dia-n b")].map(b => b.textContent),'
    + ' nomes: [...document.querySelectorAll("#cob-corpo .crm-col[data-col=dia] .cob-card .cob-l1 b")].map(b => b.textContent) } })()')
  conta('calendario: a terceira aba abre o mes de hoje, com as sete colunas da semana', cal1.aba === 'cal' && cal1.semana === 'dom. seg. ter. qua. qui. sex. sáb.' && cal1.celulas % 7 === 0 && cal1.celulas >= 28 && cal1.titulo === cal1.esperado, JSON.stringify(cal1).slice(0, 220))
  conta('calendario: o dia de hoje esta marcado e e o escolhido ao abrir', cal1.hojeK === hojeK && cal1.sel === true, JSON.stringify({ h: cal1.hojeK, k: hojeK, sel: cal1.sel }))
  conta('calendario: hoje tem o retorno da Bia (arrastavel) e a Eva chegando (bolinha, sem arrastar)', cal1.hojeEvs.join('|') === 'Bia Hoje*|Eva Chegando(rua)', cal1.hojeEvs.join('|'))
  conta('calendario: a lista do lado e a de hoje, com Atrasados, Marcados pra hoje e Chegando', /^Hoje · /.test(cal1.lado) && cal1.grupos.join('|') === 'Atrasados|Marcados pra hoje|Chegando' && cal1.nomes.join('|') === 'Ana Atrasada|Bia Hoje|Eva Chegando', JSON.stringify({ l: cal1.lado, g: cal1.grupos, n: cal1.nomes }))
  conta('calendario: o resumo conta hoje, atrasados, chegando e marcados pra frente', /1 pra atender hoje/.test(cal1.resumo) && /1 atrasados/.test(cal1.resumo) && /1 chegando/.test(cal1.resumo) && /2 marcados pra frente/.test(cal1.resumo), cal1.resumo)
  // O retorno de amanha pode cair no mes seguinte (fora da grade): ai o teste vira a pagina.
  const achaCaio = () => js2('(() => { const e = document.querySelector("#cob-corpo .cob-cal-ev[data-id=\'9003\']"); if (!e) return null; return { dia: e.closest(".cob-cal-dia").dataset.dia, hora: e.querySelector("b").textContent, cor: e.style.getPropertyValue("--c") } })()')
  let caio = await achaCaio()
  if (!caio) { await js2('document.querySelector("#cob-corpo [data-cal=prox]").click()'); await espera(250); caio = await achaCaio() }
  conta('calendario: o retorno de amanha esta no dia de amanha, com a hora e a cor de marcado', !!caio && caio.dia === amanhaK && /^\d\d:\d\d$/.test(caio.hora) && caio.cor === '#0ea5e9', JSON.stringify(caio))
  await js2('document.querySelector("#cob-corpo .cob-cal-ev[data-id=\'9003\']").click()')
  await espera(400)
  const calF = await js2('({ ficha: !document.getElementById("cob-ficha").hidden, id: window.__swCob.estado().fichaId, dia: window.__swCob.estado().calDia, lado: (document.querySelector("#cob-corpo .crm-col[data-col=dia] .crm-col-cab b") || {}).textContent, n: document.querySelectorAll("#cob-corpo .crm-col[data-col=dia] .cob-card").length })')
  conta('calendario: clicar no retorno abre a ficha e a lista do lado vira a daquele dia', calF.ficha && calF.id === '9003' && calF.dia === amanhaK && /^Amanhã · /.test(calF.lado) && calF.n === 2, JSON.stringify(calF))
  await js2('window.__swCob.fechaFicha()')
  const nS2 = (await salvas()).length
  const depoisK = await js2('window.SWCob.chaveDia(Date.now() + 2 * 86400000)')
  // ARRASTAR DE VERDADE (dragstart, dragover, drop, como no CRM): chamar moveDia direto nao passa
  // pelos tres ouvintes. O drop sintetico nao obedece a trava do navegador, entao o helper devolve
  // tambem se o dragover foi aceito (defaultPrevented): e isso que faz o Chromium disparar o drop.
  const arrastaDia = (id, k) => js2('(() => { const e = document.querySelector("#cob-corpo .cob-cal-ev[data-id=\'' + id + '\']"); const cel = document.querySelector("#cob-corpo .cob-cal-dia[data-dia=\'' + k + '\']"); if (!e || !cel) return { erro: "sem o retorno ou sem a celula na grade" };'
    + ' const dt = new DataTransfer(); e.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt })); const pegou = e.classList.contains("arrastando");'
    + ' const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }); cel.dispatchEvent(over); const aceitou = over.defaultPrevented; const alvo = cel.classList.contains("alvo");'
    + ' cel.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt })); e.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt })); return { pegou, aceitou, alvo } })()')
  const ad = await arrastaDia('9003', depoisK)
  // dia de destino fora da grade (virada de mes): vai pelo caminho direto, que o drop chama no fim
  if (ad && ad.erro) await js2('window.__swCob.moveDia("9003", "' + depoisK + '")')
  await espera(400)
  const mvd = (await salvas()).slice(nS2)
  // A HORA E A QUE O RETORNO MOSTRAVA (caio.hora vem do fixture), nao um numero fixo.
  conta('calendario: arrastar o retorno pra outro dia (dragstart, dragover, drop) remarca na MESMA hora',
    !!ad && (ad.erro ? true : (ad.pegou && ad.aceitou && ad.alvo)) && mvd.length === 1 && mvd[0][0] === '9003' && mvd[0][1].agend === depoisK + 'T' + caio.hora && Object.keys(mvd[0][1]).join() === 'agend', JSON.stringify({ ad, mvd }))
  // (a releitura depois de gravar traz o servidor de mentira de volta: o Caio volta pra amanha)
  await js2('window.__swCob.moveDia("9003", "' + amanhaK + '")')
  await espera(200)
  conta('calendario: soltar no dia em que ja esta nao grava nada', (await salvas()).length === nS2 + 1 && (await js2('window.__swCob.estado().calDia')) === depoisK)
  // O MES CHEIO: tres retornos a mais hoje. A celula mostra dois e "mais +N"; a lista do lado, todos.
  // Os tres no ULTIMO minuto do dia: a Bia e min(23:59, agora + 2 min), entao ela vem antes por
  // hora ou, no empate das 23:59, por nome. Com hora fixa menor, a ordem dependia da hora da rodada.
  await js2('window.__poeCobPedidos([' + [1, 2, 3].map((i) => '{ id: "910' + i + '", nome: "Xavier ' + i + '", wa: "1191111010' + i + '", col: "Entregues", colBruta: "Cobrança", agend: "' + hojeK + 'T23:59" }').join(',') + '])')
  await js2('document.querySelector("#cob-corpo [data-cal=hoje]").click(); window.__swCob.busca()')
  await espera(400)
  const cheio = await js2('(() => { const h = document.querySelector("#cob-corpo .cob-cal-dia.hoje"); return { evs: h ? [...h.querySelectorAll(".cob-cal-ev span")].map(s => s.textContent) : [], mais: (h && h.querySelector(".cob-cal-mais") || {}).textContent, sel: !!h && h.classList.contains("sel"), lado: document.querySelectorAll("#cob-corpo .crm-col[data-col=dia] .cob-card").length, titulo: (document.querySelector("#cob-corpo .cob-cal-nav h4") || {}).textContent } })()')
  conta('calendario: "Hoje" volta pro mes de agora; o dia cheio mostra dois e "mais +N", e a lista do lado mostra todos', cheio.titulo === cal1.esperado && cheio.sel && cheio.evs.join('|') === 'Bia Hoje|Xavier 1' && cheio.mais === 'mais +3' && cheio.lado === 6, JSON.stringify(cheio))
  await js2('document.querySelector("#cob-corpo [data-cal=ant]").click()')
  await espera(200)
  // (no comeco do mes, hoje aparece na grade do mes anterior como dia DE FORA, apagado: nao conta)
  const mesAnt = await js2('(() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return { t: (document.querySelector("#cob-corpo .cob-cal-nav h4") || {}).textContent, e: window.SWCob.mesRotulo(d.getFullYear(), d.getMonth()), hoje: !!document.querySelector("#cob-corpo .cob-cal-dia.hoje:not(.fora)") } })()')
  conta('calendario: a seta volta um mes (e o dia de hoje nao e dia desse mes)', mesAnt.t === mesAnt.e && !mesAnt.hoje, JSON.stringify(mesAnt))
  await js2('window.__poeCobPedidos([]); document.querySelector("#cob-corpo [data-cal=hoje]").click(); window.__swCob.busca()')
  await espera(400)
  conta('calendario: tirados os pedidos a mais, hoje volta a ter dois', (await js2('document.querySelectorAll("#cob-corpo .cob-cal-dia.hoje .cob-cal-ev").length')) === 2)
  // QUEM ESTA CHEGANDO NAO SE ARRASTA (nao e compromisso): o dragstart nem pega
  const ad2 = await arrastaDia('9005', hojeK)
  conta('calendario: a bolinha de quem esta chegando nao se arrasta', !!ad2 && !ad2.erro && !ad2.pegou && !ad2.aceitou, JSON.stringify(ad2))
  // A DASH RECUSOU (o preload recusa o 9002): o retorno volta pro dia e a lista do lado volta junto
  const nS3 = (await salvas()).length
  await js2('window.__swCob.moveDia("9002", "' + depoisK + '")')
  await espera(500)
  const rec = await js2('(() => { const e = document.querySelector("#cob-corpo .cob-cal-ev[data-id=\'9002\']"); const cel = e && e.closest(".cob-cal-dia"); return { dia: cel ? cel.dataset.dia : null, calDia: window.__swCob.estado().calDia, aviso: document.getElementById("cob-aviso").textContent, lado: (document.querySelector("#cob-corpo .crm-col[data-col=dia] .crm-col-cab b") || {}).textContent } })()')
  conta('calendario: a dash recusou, o retorno volta pro dia de hoje e a lista do lado tambem', (await salvas()).length === nS3 + 1 && rec.dia === hojeK && rec.calDia === '' && /Não remarcou/.test(rec.aviso) && /^Hoje · /.test(rec.lado), JSON.stringify(rec))
  await js2('document.querySelector("#cob-abas [data-a=agenda]").click()')
  await espera(150)

  await js2('(async () => { await window.__swCob.fecha(); janelaAjustes() })()')
  await espera(200)
  const quemAj = await js2('(document.querySelector("#modal-corpo .quem") || {}).textContent')
  conta('ajustes: diz que quem esta no app e cobrador', /cobrador/.test(quemAj || ''), quemAj)
  await js2('fechaModal()')
  await js2('(async () => { window.__poeCobranca(false); await recarregaEstado(); telaVazia() })()')
  await espera(1400)
  const fim = await js2('(() => ({ cob: !document.getElementById("cob").hidden, crm: !document.getElementById("crm").hidden, selo: !document.getElementById("modo-cob").hidden }))()')
  conta('fora do modo cobranca volta o CRM do atendimento', !fim.cob && fim.crm && !fim.selo, JSON.stringify(fim))
  await js2('janelaAjustes()')
  await espera(150)
  const verComo = await js2('[...document.querySelectorAll("#como .ops button")].map(b => b.textContent)')
  conta('ajustes da direcao: o "ver como" oferece o cobrador, mesmo sem numero', verComo.some((t) => /Haynan \(cobrador\)/.test(t)), JSON.stringify(verComo))
  await js2('fechaModal()')

  conta('nenhum erro de javascript na casca', erros2.length === 0, erros2.join(' | ').slice(0, 200))
  w2.destroy()

  console.log('\n  ' + ok + ' de ' + (ok + falhas.length) + ' conferencias passaram')
  if (falhas.length) console.log('  falharam: ' + falhas.join(', '))
  win.destroy()
  app.exit(falhas.length ? 1 : 0)
})
