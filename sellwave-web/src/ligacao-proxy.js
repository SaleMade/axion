// LIGACAO PELA PROXY (20/11/2026, pedido do Bruno: "fora da proxy eu acho que esta dando muito
// banimento (...) vamos fazer esses testes"). Ate aqui o AUDIO da ligacao saia pela internet da casa de
// quem liga (ver o bloco 5 do main.js): 214 ligacoes de um vendedor em 7 numeros em 7 dias, todas
// amarrando os numeros dele no mesmo IP de casa.
//
// O Chromium nao manda UDP por proxy nenhum, mas a Decodo aceita UDP pelo SOCKS5 (UDP ASSOCIATE, na
// mesma porta e com o mesmo usuario da proxy HTTP). A ponte, provada no prototipo de 05/11/2026
// (prototipos/ligacao-pela-proxy, so com dois Electron conversando):
//   pagina do WhatsApp --TCP 127.0.0.1--> este TURN --UDP pelo SOCKS5 da proxy--> relay do WhatsApp
// e do outro lado so aparece o IP da proxy. A pagina e forcada a so usar este TURN (`relay`) pelo
// codigo que `codigoDaPagina` devolve, injetado no inicio do documento, e a view fica com a politica
// 'disable_non_proxied_udp': se o TURN falhar, a ligacao falha em vez de sair pela internet de casa.
//
// Preco medido: a entrada da Decodo fica em Los Angeles, ~360 ms de ida e volta no UDP.
//
// AINDA EM TESTE: so liga com SW_LIGACAO_PROXY=1 (ver main.js). Falta uma ligacao de verdade com o Bruno.
//
// criaTurn({ proxy: {host, porta, usuario, senha}, log }) -> { porta, usuario, senha, fecha() }
'use strict'
const net = require('net')
const dgram = require('dgram')
const dns = require('dns').promises
const crypto = require('crypto')

const COOKIE = 0x2112a442
const REALM = 'sellwave'
const A = { MAPPED: 0x0001, USERNAME: 0x0006, MI: 0x0008, ERRO: 0x0009, CANAL: 0x000c, VIDA: 0x000d,
  PEER: 0x0012, DATA: 0x0013, REALM: 0x0014, NONCE: 0x0015, RELAYED: 0x0016, XMAPPED: 0x0020, FP: 0x8028 }

// ── STUN: montar e ler ────────────────────────────────────────────────────────────────────
function tipoDe(metodo, classe) { // classe: 0 pedido, 1 indicacao, 2 sucesso, 3 erro
  return (metodo & 0x000f) | ((metodo & 0x0070) << 1) | ((metodo & 0x0f80) << 2) | ((classe & 1) << 4) | ((classe & 2) << 7)
}
function leMsg(b) {
  const tipo = b.readUInt16BE(0)
  const metodo = (tipo & 0x000f) | ((tipo & 0x00e0) >> 1) | ((tipo & 0x3e00) >> 2)
  const classe = ((tipo >> 4) & 1) | ((tipo >> 7) & 2)
  const attrs = []
  let o = 20
  const fim = 20 + b.readUInt16BE(2)
  while (o + 4 <= fim) {
    const t = b.readUInt16BE(o), l = b.readUInt16BE(o + 2)
    attrs.push({ t, v: b.subarray(o + 4, o + 4 + l), pos: o })
    o += 4 + l + ((4 - (l % 4)) % 4)
  }
  return { metodo, classe, tid: b.subarray(8, 20), attrs, bruto: b.subarray(0, fim), get: (t) => (attrs.find((a) => a.t === t) || {}).v }
}
function attr(t, v) {
  const pad = (4 - (v.length % 4)) % 4
  const h = Buffer.alloc(4); h.writeUInt16BE(t, 0); h.writeUInt16BE(v.length, 2)
  return Buffer.concat([h, v, Buffer.alloc(pad)])
}
function xorEnd(ip, porta) {
  const v = Buffer.alloc(8); v[1] = 1; v.writeUInt16BE(porta ^ 0x2112, 2)
  ip.split('.').forEach((x, i) => (v[4 + i] = Number(x) ^ [0x21, 0x12, 0xa4, 0x42][i]))
  return v
}
function leXorEnd(v) {
  if (!v || v[1] !== 1) return null // so IPv4: a saida da proxy e IPv4
  return { ip: [0, 1, 2, 3].map((i) => v[4 + i] ^ [0x21, 0x12, 0xa4, 0x42][i]).join('.'), porta: v.readUInt16BE(2) ^ 0x2112 }
}
function monta(tipo, tid, partes, chave) {
  let corpo = Buffer.concat(partes)
  const cab = Buffer.alloc(20); cab.writeUInt16BE(tipo, 0); cab.writeUInt32BE(COOKIE, 4); tid.copy(cab, 8)
  if (chave) {
    cab.writeUInt16BE(corpo.length + 24, 2)
    const mi = crypto.createHmac('sha1', chave).update(Buffer.concat([cab, corpo])).digest()
    corpo = Buffer.concat([corpo, attr(A.MI, mi)])
  }
  cab.writeUInt16BE(corpo.length, 2)
  return Buffer.concat([cab, corpo])
}
function confereMI(m, chave) {
  const a = m.attrs.find((x) => x.t === A.MI)
  if (!a) return false
  const ate = Buffer.from(m.bruto.subarray(0, a.pos))
  ate.writeUInt16BE(a.pos - 20 + 24, 2)
  const esperado = crypto.createHmac('sha1', chave).update(ate).digest()
  return a.v.length === 20 && crypto.timingSafeEqual(a.v, esperado)
}
function erro(cod, txt) {
  const v = Buffer.concat([Buffer.from([0, 0, Math.floor(cod / 100), cod % 100]), Buffer.from(txt)])
  return attr(A.ERRO, v)
}

// ── SOCKS5 UDP ASSOCIATE pela proxy ───────────────────────────────────────────────────────
function lerAte(sock, n, ms) {
  return new Promise((ok, falha) => {
    let buf = Buffer.alloc(0)
    const t = setTimeout(() => { sock.off('data', on); falha(new Error('proxy nao respondeu')) }, ms)
    const on = (d) => { buf = Buffer.concat([buf, d]); if (buf.length >= n) { clearTimeout(t); sock.off('data', on); ok(buf) } }
    sock.on('data', on)
  })
}
async function associa(px) {
  const tcp = net.connect(px.porta, px.host)
  tcp.setKeepAlive(true, 15000)
  await new Promise((ok, falha) => { tcp.once('connect', ok); tcp.once('error', falha) })
  tcp.on('error', () => tcp.destroy())
  tcp.write(Buffer.from([5, 1, 2]))
  let r = await lerAte(tcp, 2, 8000)
  if (r[1] !== 2) throw new Error('proxy nao aceita usuario e senha no SOCKS5')
  const u = Buffer.from(px.usuario), s = Buffer.from(px.senha)
  tcp.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([s.length]), s]))
  r = await lerAte(tcp, 2, 8000)
  if (r[1] !== 0) throw new Error('proxy recusou a senha')
  tcp.write(Buffer.from([5, 3, 0, 1, 0, 0, 0, 0, 0, 0]))
  r = await lerAte(tcp, 10, 8000)
  if (r[1] !== 0) throw new Error('proxy recusou UDP (codigo ' + r[1] + ')')
  let ip = r.subarray(4, 8).join('.')
  const porta = r.readUInt16BE(8)
  if (ip === '0.0.0.0') ip = (await dns.lookup(px.host, { family: 4 })).address
  const udp = dgram.createSocket('udp4')
  udp.on('error', () => {})
  await new Promise((ok) => udp.bind(0, ok))
  return {
    tcp, udp,
    manda(destIp, destPorta, dados) {
      const cab = Buffer.alloc(10); cab[3] = 1
      destIp.split('.').forEach((x, i) => (cab[4 + i] = Number(x))); cab.writeUInt16BE(destPorta, 8)
      udp.send(Buffer.concat([cab, dados]), porta, ip)
    },
    // devolve { ip, porta, dados } ou null se nao for IPv4
    abre(m) {
      if (m.length < 10 || m[3] !== 1) return null
      return { ip: m.subarray(4, 8).join('.'), porta: m.readUInt16BE(8), dados: m.subarray(10) }
    },
    fecha() { try { udp.close() } catch (_) {} try { tcp.destroy() } catch (_) {} },
  }
}

// Descobre o endereco publico (IP da proxy : porta) que o mundo enxerga por esse UDP.
async function enderecoPublico(as) {
  const ip = (await dns.lookup('stun.l.google.com', { family: 4 })).address
  const tid = crypto.randomBytes(12)
  const pedido = monta(tipoDe(1, 0), tid, [])
  // UDP PERDE PACOTE: um pedido so, sem reenvio, falhava em 9 das 20 proxies no primeiro teste
  // (20/11/2026). Reenvia a cada 600 ms ate 6 s, como o proprio STUN manda fazer.
  return new Promise((ok, falha) => {
    let reenvio = null
    const t = setTimeout(() => { clearInterval(reenvio); as.udp.off('message', on); falha(new Error('STUN pela proxy nao respondeu')) }, 6000)
    const on = (m) => {
      const p = as.abre(m)
      if (!p || p.dados.length < 20 || !p.dados.subarray(8, 20).equals(tid)) return
      clearTimeout(t); clearInterval(reenvio); as.udp.off('message', on)
      const e = leXorEnd(leMsg(p.dados).get(A.XMAPPED))
      e ? ok(e) : falha(new Error('STUN sem endereco'))
    }
    as.udp.on('message', on)
    as.manda(ip, 19302, pedido)
    reenvio = setInterval(() => as.manda(ip, 19302, pedido), 600)
  })
}

// Endereco de rede interna nao tem o que fazer na proxy, e mandar pra ele faz a Decodo derrubar o UDP inteiro.
function privado(ip) {
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224
}

// ── O servidor ────────────────────────────────────────────────────────────────────────────
function criaTurn({ proxy, log = () => {} }) {
  const usuario = 'sw' + crypto.randomBytes(6).toString('hex')
  const senha = crypto.randomBytes(18).toString('base64')
  const chave = crypto.createHash('md5').update(usuario + ':' + REALM + ':' + senha).digest()
  const conexoes = new Set()

  const srv = net.createServer((sock) => {
    conexoes.add(sock)
    const cont = { entrou: 0, send: 0, canal: 0 }
    log('conexao TCP nova de ' + sock.remotePort)
    sock.on('close', () => log('conexao ' + sock.remotePort + ' fechou: send=' + cont.send + ' canal=' + cont.canal + ' entrou=' + cont.entrou))
    sock.setNoDelay(true)
    const nonce = crypto.randomBytes(16).toString('hex')
    let alocando = null, respAloc = null // pedido de Allocate em andamento (o Chromium reenvia) e a resposta guardada
    let aloc = null // { as, publico, canais: Map(num -> 'ip:porta'), porCanal: Map('ip:porta' -> num) }
    let buf = Buffer.alloc(0)
    const envia = (b) => {
      if (sock.destroyed) return
      const pad = (4 - (b.length % 4)) % 4
      sock.write(pad ? Buffer.concat([b, Buffer.alloc(pad)]) : b)
    }
    const fecha = () => { if (aloc) aloc.as.fecha(); aloc = null; conexoes.delete(sock) }
    sock.on('close', fecha)
    sock.on('error', () => sock.destroy())

    function doPeer(p) {
      if (!aloc) return
      cont.entrou++; if (cont.entrou <= 3) log('chegou da proxy de ' + p.ip + ':' + p.porta + ' (' + p.dados.length + ' bytes)')
      const k = p.ip + ':' + p.porta
      const canal = aloc.porCanal.get(k)
      if (canal) {
        const h = Buffer.alloc(4); h.writeUInt16BE(canal, 0); h.writeUInt16BE(p.dados.length, 2)
        envia(Buffer.concat([h, p.dados]))
      } else {
        envia(monta(tipoDe(7, 1), crypto.randomBytes(12), [attr(A.PEER, xorEnd(p.ip, p.porta)), attr(A.DATA, p.dados)]))
      }
    }

    async function pedido(m) {
      log('pedido metodo ' + m.metodo + (m.get(A.PEER) ? ' peer ' + JSON.stringify(leXorEnd(m.get(A.PEER))) : ''))
      const resp = (classe, partes, comChave = true) => envia(monta(tipoDe(m.metodo, classe), m.tid, partes, comChave ? chave : null))
      if (m.metodo === 1) return resp(2, [attr(A.XMAPPED, xorEnd('127.0.0.1', sock.remotePort))], false)
      // Todo o resto exige a credencial longa (usuario, realm, nonce, integridade)
      if (!m.get(A.MI) || !m.get(A.USERNAME)) {
        return resp(3, [erro(401, 'Unauthorized'), attr(A.REALM, Buffer.from(REALM)), attr(A.NONCE, Buffer.from(nonce))], false)
      }
      if (String(m.get(A.USERNAME)) !== usuario || !confereMI(m, chave)) {
        return resp(3, [erro(401, 'Unauthorized'), attr(A.REALM, Buffer.from(REALM)), attr(A.NONCE, Buffer.from(nonce))], false)
      }
      if (m.metodo === 3) { // Allocate
        const tid = m.tid.toString('hex')
        if (alocando === tid) return // reenvio do mesmo pedido enquanto a proxy responde
        if (aloc) return respAloc && respAloc.tid === tid ? envia(respAloc.b) : resp(3, [erro(437, 'Allocation Mismatch')])
        alocando = tid
        try {
          const as = await associa(proxy)
          const publico = await enderecoPublico(as)
          aloc = { as, publico, canais: new Map(), porCanal: new Map() }
          as.udp.on('message', (b) => { const p = as.abre(b); if (p) doPeer(p) })
          as.tcp.on('close', () => { log('proxy fechou o UDP; fim da alocacao'); sock.destroy() })
          log('alocado: o relay sai por ' + publico.ip + ':' + publico.porta)
          respAloc = { tid, b: monta(tipoDe(3, 2), m.tid, [attr(A.RELAYED, xorEnd(publico.ip, publico.porta)), attr(A.XMAPPED, xorEnd('127.0.0.1', sock.remotePort)), attr(A.VIDA, Buffer.from([0, 0, 2, 0x58]))], chave) }
          return envia(respAloc.b)
        } catch (e) {
          log('alocacao falhou: ' + e.message)
          return resp(3, [erro(508, 'Insufficient Capacity')])
        } finally { alocando = null }
      }
      if (!aloc) return resp(3, [erro(437, 'Allocation Mismatch')])
      if (m.metodo === 4) { // Refresh
        const vida = m.get(A.VIDA)
        if (vida && vida.readUInt32BE(0) === 0) { resp(2, [attr(A.VIDA, Buffer.alloc(4))]); aloc.as.fecha(); aloc = null; return }
        return resp(2, [attr(A.VIDA, Buffer.from([0, 0, 2, 0x58]))])
      }
      if (m.metodo === 8) { // CreatePermission
        const peers = m.attrs.filter((a) => a.t === A.PEER).map((a) => leXorEnd(a.v))
        if (!peers.every(Boolean)) return resp(3, [erro(443, 'Peer Address Family Mismatch')])
        if (peers.some((p) => privado(p.ip))) return resp(3, [erro(403, 'Forbidden')])
        return resp(2, [])
      }
      if (m.metodo === 9) { // ChannelBind
        const num = m.get(A.CANAL) && m.get(A.CANAL).readUInt16BE(0)
        const p = leXorEnd(m.get(A.PEER))
        if (!num || !p || num < 0x4000 || num > 0x7fff) return resp(3, [erro(400, 'Bad Request')])
        if (privado(p.ip)) return resp(3, [erro(403, 'Forbidden')])
        const k = p.ip + ':' + p.porta
        aloc.canais.set(num, k); aloc.porCanal.set(k, num)
        return resp(2, [])
      }
      return resp(3, [erro(400, 'Bad Request')])
    }

    function indicacao(m) {
      if (m.metodo !== 6 || !aloc) return // so Send
      const p = leXorEnd(m.get(A.PEER)), d = m.get(A.DATA)
      cont.send++; if (cont.send <= 3) log('Send pra ' + JSON.stringify(p) + ' ' + (d && d.length) + ' bytes')
      if (p && d && !privado(p.ip)) aloc.as.manda(p.ip, p.porta, d)
    }

    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      for (;;) {
        if (buf.length < 4) return
        const c = buf[0]
        if (c >= 0x40 && c <= 0x7f) { // ChannelData (no TCP vem com enchimento ate multiplo de 4)
          const len = buf.readUInt16BE(2), tot = 4 + len + ((4 - (len % 4)) % 4)
          if (buf.length < tot) return
          const num = buf.readUInt16BE(0), dados = buf.subarray(4, 4 + len)
          buf = buf.subarray(tot)
          const k = aloc && aloc.canais.get(num)
          cont.canal++
          if (k) { const [ip, porta] = k.split(':'); aloc.as.manda(ip, Number(porta), dados) }
          continue
        }
        if (buf.length < 20) return
        const tot = 20 + buf.readUInt16BE(2)
        if (buf.length < tot) return
        const msg = Buffer.from(buf.subarray(0, tot)); buf = buf.subarray(tot)
        if (msg.readUInt32BE(4) !== COOKIE) { sock.destroy(); return }
        const m = leMsg(msg)
        if (m.classe === 0) pedido(m).catch((e) => log('erro no pedido: ' + e.message))
        else if (m.classe === 1) indicacao(m)
      }
    })
  })

  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({
    porta: srv.address().port, usuario, senha,
    fecha() { for (const s of conexoes) s.destroy(); srv.close() },
  })))
}


// O CODIGO QUE VAI PRO MUNDO PRINCIPAL DA PAGINA, antes dos scripts do WhatsApp. Troca o
// RTCPeerConnection por um que so usa o TURN local, e conta no console (prefixo [sw-lig]) o que o
// WhatsApp pediu, os candidatos de cada lado e o estado da conexao: e por esse registro que o teste
// com o Bruno diz se o audio montou e por qual IP.
function codigoDaPagina(t) {
  const T = { urls: ['turn:127.0.0.1:' + t.porta + '?transport=tcp'], username: t.usuario, credential: t.senha }
  return '(' + function (T) {
    if (window.__swLig || !window.RTCPeerConnection) return
    var Orig = window.RTCPeerConnection
    var n = 0
    var log = function (t) { try { console.log('[sw-lig] ' + t) } catch (_) {} }
    var resumo = function (c) { var p = String(c || '').replace(/^a=/, '').split(' '); return (p[7] || '?') + ' ' + (p[2] || '') + ' ' + (p[4] || '') + ':' + (p[5] || '') }
    var pediu = function (cfg) {
      try {
        return JSON.stringify({ politica: cfg && cfg.iceTransportPolicy, servidores: ((cfg && cfg.iceServers) || []).map(function (s) { return [].concat(s.urls || s.url || []).join(',') }) })
      } catch (_) { return '?' }
    }
    var troca = function (cfg) {
      var c = {}
      for (var k in (cfg || {})) c[k] = cfg[k]
      c.iceServers = [T]
      c.iceTransportPolicy = 'relay'
      return c
    }
    function PC(cfg, extra) {
      var id = ++n
      log('pc' + id + ' criado; o WhatsApp pediu ' + pediu(cfg))
      var pc = extra === undefined ? new Orig(troca(cfg)) : new Orig(troca(cfg), extra)
      pc.addEventListener('icecandidate', function (e) { if (e.candidate && e.candidate.candidate) log('pc' + id + ' local ' + resumo(e.candidate.candidate)) })
      pc.addEventListener('icecandidateerror', function (e) { log('pc' + id + ' erro de candidato ' + e.errorCode + ' ' + (e.errorText || '') + ' ' + (e.url || '')) })
      pc.addEventListener('iceconnectionstatechange', function () { log('pc' + id + ' ice ' + pc.iceConnectionState) })
      pc.addEventListener('connectionstatechange', function () { log('pc' + id + ' conexao ' + pc.connectionState) })
      var sr = pc.setRemoteDescription
      pc.setRemoteDescription = function (d) {
        try {
          var l = String((d && d.sdp) || '').split(/\r?\n/).filter(function (x) { return x.indexOf('a=candidate') === 0 })
          log('pc' + id + ' descricao remota ' + (d && d.type) + ': ' + (l.length ? l.map(resumo).join(' | ') : 'sem candidato'))
        } catch (_) {}
        return sr.apply(pc, arguments)
      }
      var ac = pc.addIceCandidate
      pc.addIceCandidate = function (c) {
        try { if (c && c.candidate) log('pc' + id + ' remoto ' + resumo(c.candidate)) } catch (_) {}
        return ac.apply(pc, arguments)
      }
      var sc = pc.setConfiguration
      if (sc) pc.setConfiguration = function (cfg) { log('pc' + id + ' setConfiguration ' + pediu(cfg)); return sc.call(pc, troca(cfg)) }
      // A cada 5 s enquanto conectado: pacotes de audio que entraram e sairam e o par escolhido.
      var vez = setInterval(function () {
        if (pc.connectionState === 'closed') { clearInterval(vez); return }
        if (pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') return
        pc.getStats().then(function (s) {
          var ent = 0, sai = 0, par = null, c = {}
          s.forEach(function (r) {
            if (r.type === 'inbound-rtp') ent += r.packetsReceived || 0
            if (r.type === 'outbound-rtp') sai += r.packetsSent || 0
            if (r.type === 'local-candidate' || r.type === 'remote-candidate') c[r.id] = r
          })
          s.forEach(function (r) { if (r.type === 'transport' && r.selectedCandidatePairId) par = s.get(r.selectedCandidatePairId) })
          var l = par && c[par.localCandidateId], rr = par && c[par.remoteCandidateId]
          log('pc' + id + ' audio entrou ' + ent + ' saiu ' + sai + (par ? ' par ' + (l && l.candidateType) + ' ' + (l && l.address) + ' -> ' + (rr && rr.address) + ':' + (rr && rr.port) + ' rtt ' + par.currentRoundTripTime : ''))
        }).catch(function () {})
      }, 5000)
      return pc
    }
    PC.prototype = Orig.prototype
    try { Object.setPrototypeOf(PC, Orig) } catch (_) {}
    try { Object.defineProperty(PC, 'name', { value: 'RTCPeerConnection' }) } catch (_) {}
    window.RTCPeerConnection = PC
    if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = PC
    window.__swLig = true
    log('pronto: a ligacao so sai pelo TURN local ' + T.urls[0])
  }.toString() + ')(' + JSON.stringify(T) + ')'
}

module.exports = { criaTurn, codigoDaPagina, associa, enderecoPublico }
