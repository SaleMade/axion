// Ponte da CASCA (barra lateral) com o processo principal.
// A casca nunca fala com a rede direto: tudo passa por aqui.

const { contextBridge, ipcRenderer } = require('electron')

const chamar = (canal, dados) => ipcRenderer.invoke(canal, dados || {})

contextBridge.exposeInMainWorld('sw', {
  estado: () => chamar('sw:estado'),
  entrar: (login, senha) => chamar('sw:entrar', { login, senha }),
  sair: () => chamar('sw:sair'),
  numeros: () => chamar('sw:numeros'),
  abrir: (numero) => chamar('sw:abrir', { numero }),
  mostrar: (nk) => chamar('sw:mostrar', { nk }),
  // `{ painel: true }` = a tela que vem agora convive com o painel (a direcao ve ele sem numero aberto)
  esconder: (o) => chamar('sw:esconder', o),
  soltaPainel: () => chamar('sw:solta-painel'),
  fechar: (nk) => chamar('sw:fechar', { nk }),
  // O numero em JANELA PROPRIA (17/10/2026): destacar tira da janela principal, devolver traz.
  destacar: (numero, nk) => chamar('sw:destacar', { numero, nk }),
  devolver: (nk) => chamar('sw:devolver', { nk }),
  recarregar: (nk) => chamar('sw:recarregar', { nk }),
  // todos de uma vez, pro motor de conversa novo passar a valer sem fechar o app (27/10/2026)
  recarregarTodos: () => chamar('sw:recarregar-todos'),
  testarProxy: (nk) => chamar('sw:proxy-testar', { nk }),
  roleta: (nk, on) => chamar('sw:roleta', { nk, on }),
  // o teto de leads do dia daquele numero; 0 = sem limite (28/10/2026)
  limite: (nk, lim) => chamar('sw:limite', { nk, lim }),
  painel: (ligado) => chamar('swp:painel', { ligado }),
  teto: (maxAbertos) => chamar('sw:teto', { maxAbertos }),
  abrirLog: () => chamar('sw:abrirLog'),
  abrirInstalador: () => chamar('sw:abrirInstalador'),
  salvarProxy: (d) => chamar('sw:proxy-salvar', d),
  verComo: (id) => chamar('sw:como', { id }),
  soltarUso: (nk) => chamar('sw:uso-soltar', { nk }),
  // so a direcao: fecha o numero no computador de quem esta com ele (24/10/2026)
  usoForcar: (nk) => chamar('sw:uso-forcar', { nk }),
  barra: (encolhida) => chamar('sw:barra', { encolhida }),
  // O CRM DO ATENDIMENTO (23/10/2026): abrir/fechar o quadro, ler, mover de etapa, abrir a conversa
  // do card e ver o Pedido Concluido. Tudo vai pela dash, com o login de quem esta no app.
  crmAbrir: (aberto) => chamar('sw:crm-abrir', { aberto }),
  crmDados: (periodo, sig) => chamar('sw:crm-dados', { periodo, sig }),
  crmEtapa: (fone, etapa) => chamar('sw:crm-etapa', { fone, etapa }),
  crmConversa: (fone, instancia, nk, origem) => chamar('sw:crm-conversa', { fone, instancia, nk, origem }),
  copiar: (texto) => chamar('sw:copiar', { texto }),
  crmPedido: (fone) => chamar('sw:crm-pedido', { fone }),
  // A COBRANCA (31/10/2026): o quadro e a agenda do cobrador, a ficha do pedido, gravar pela rota da
  // dash, o link curto, abrir link no navegador, chamar o cliente por um dos numeros e o lembrete.
  cobDados: (sig) => chamar('sw:cob-dados', { sig }),
  cobPulso: () => chamar('sw:cob-pulso', {}),
  cobPedido: (id) => chamar('sw:cob-pedido', { id }),
  cobSalva: (id, patch) => chamar('sw:cob-salva', { id, patch }),
  cobCurto: (url, id) => chamar('sw:cob-curto', { url, id }),
  abrirLink: (url) => chamar('sw:abrir-link', { url }),
  cobConversa: (fone, nk) => chamar('sw:cob-conversa', { fone, nk }),
  cobLembrete: (d) => chamar('sw:cob-lembrete', d),
  // O PRINT (do pagamento ou do comentario) sobe pela dash e volta o link; colar le a area de
  // transferencia; as frases prontas gravam a lista (17/11/2026).
  cobSobe: (id, arq) => chamar('sw:cob-sobe', { id, arq }),
  cobColaPrint: () => chamar('sw:cob-cola-print', {}),
  cobProntos: (lista) => chamar('sw:cob-prontos', { lista }),

  // avisos vindos do processo principal
  ao: (canal, fn) => {
    const permitidos = ['sw:aberto', 'sw:fechado', 'sw:ativo', 'sw:erro', 'sw:status', 'sw:saida', 'sw:hibernou', 'sw:fila', 'sw:semMotor', 'sw:versao', 'sw:atualizacao', 'sw:agente', 'sw:destacado', 'sw:devolvido', 'sw:conexao', 'sw:nuvem', 'sw:saindo', 'sw:aviso', 'sw:fotos', 'sw:area', 'sw:marcacao', 'sw:modo', 'sw:cob-abrir', 'sw:abre-numero']
    if (!permitidos.includes(canal)) return () => {}
    const envelope = (_e, dados) => fn(dados)
    ipcRenderer.on(canal, envelope)
    return () => ipcRenderer.removeListener(canal, envelope)
  },
})
