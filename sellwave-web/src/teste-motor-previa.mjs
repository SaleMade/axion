// O motor publicado NAO pode trocar o genMinimalLinkPreview do WhatsApp (03/12/2026). Rodar:
//   node src/teste-motor-previa.mjs                     confere a ferramenta motor-embrulha.js
//   node src/teste-motor-previa.mjs --no-ar             confere tambem o motor que esta no ar
// Por que: a caixa de texto do WhatsApp usa o retorno dessa funcao na hora de desenhar. O wa-js devolve uma
// promessa no lugar, `previa.data.isLoading` quebra e a conversa fica branca (colar um link bastava).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const ferramenta = path.join(aqui, '..', 'motor-embrulha.js')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'swmotor-'))
let ok = 0, ruim = 0
const confere = (nome, passou, extra) => { if (passou) ok++; else { ruim++; console.log('RUIM  ' + nome + (extra ? ': ' + extra : '')) } }

// Um wa-js de mentira com a MESMA escrita do de verdade: duas trocas coladas, a do AB prop e a da previa.
const enche = '/*' + 'x'.repeat(120000) + '*/'
const motorFalso = (troca) => enche + `
var l = { wrapModuleFunction: function (f, n) { var alvo = f.alvo; var velha = alvo[f.nome]; alvo[f.nome] = function () { return n.apply(null, [velha].concat([].slice.call(arguments))) } } };
var d = { getABPropConfigValue: { alvo: zap, nome: 'ab' }, genMinimalLinkPreview: { alvo: zap, nome: 'previa' }, genMinimalLinkPreviewOutra: { alvo: zap, nome: 'outra' } };
(0,l.wrapModuleFunction)(d.getABPropConfigValue,(e,...t)=>"link_preview_wait_time"===t[0]?7:e(...t)),${troca};
self.WPP={ok:1};`
const embrulha = (txt) => {
  const de = path.join(tmp, 'de.js'), para = path.join(tmp, 'para.js')
  fs.writeFileSync(de, txt); try { fs.unlinkSync(para) } catch { /* nao existia */ }
  const r = spawnSync(process.execPath, [ferramenta, de, para], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  return { codigo: r.status, saida: (r.stdout || '') + (r.stderr || ''), novo: fs.existsSync(para) ? fs.readFileSync(para, 'utf8') : '' }
}
// A pagina do WhatsApp que interessa: a funcao da previa e a conta que a caixa de texto faz ao desenhar.
const roda = (codigo) => {
  const zap = { ab: () => 3, outra: () => 1, previa: (o) => ({ url: o.link.url, data: { title: o.link.domain, isLoading: !!o.isLoading } }) }
  const mundo = { zap, location: { pathname: '/' }, setInterval, clearInterval }
  mundo.window = mundo; mundo.self = mundo
  vm.runInNewContext(codigo, mundo)
  const previa = zap.previa({ isLoading: true, link: { url: 'https://exemplo.com/checkout/x', domain: 'exemplo.com' } })
  let desenhou = true, erro = ''
  try { if (previa != null && previa.data.isLoading !== true) desenhou = true } catch (e) { desenhou = false; erro = e.message }
  return { desenhou, erro, previa, ab: zap.ab('link_preview_wait_time'), motor: !!(mundo.WPP && mundo.WPP.ok) }
}

const TROCA = '(0,l.wrapModuleFunction)(d.genMinimalLinkPreview,async(e,...t)=>{const[r]=t;return new Promise(async r=>{r(await e(...t))})})'

// 1. O problema existe no motor sem o conserto (senao este teste nao prova nada)
const antes = roda(motorFalso(TROCA))
confere('sem o conserto a caixa de texto quebra', !antes.desenhou && /isLoading/.test(antes.erro), antes.erro)

// 2. A ferramenta tira a troca, e so ela
const r = embrulha(motorFalso(TROCA))
confere('a ferramenta aceita o motor', r.codigo === 0, r.saida)
confere('diz que tirou uma troca', /1 troca\(s\) tirada\(s\)/.test(r.saida), r.saida)
const depois = r.novo ? roda(r.novo) : {}
confere('a caixa de texto desenha', depois.desenhou === true, depois.erro)
confere('a previa volta a ser a do WhatsApp', !!(depois.previa && depois.previa.data && depois.previa.data.title === 'exemplo.com'))
confere('a outra troca do motor continua valendo', depois.ab === 7, String(depois.ab))
confere('o motor sobe', depois.motor === true)

// 3. Motor novo, que ja nao troca: passa sem mexer
const semTroca = embrulha(motorFalso('void 0'))
confere('motor sem a troca passa', semTroca.codigo === 0 && /nada a tirar/.test(semTroca.saida), semTroca.saida)

// 4. A troca escrita de outro jeito: para, em vez de publicar a tela branca de volta
const outra = embrulha(motorFalso('l.wrapModuleFunction(d.genMinimalLinkPreview,async(e,...t)=>e(...t))'))
confere('troca desconhecida e recusada', outra.codigo === 1 && !outra.novo, outra.saida)

// 5. Nome parecido nao e confundido
const parecida = embrulha(motorFalso('(0,l.wrapModuleFunction)(d.genMinimalLinkPreviewOutra,(e,...t)=>2)'))
confere('funcao de nome parecido nao e tirada', !/1 troca/.test(parecida.saida), parecida.saida)

if (process.argv.includes('--no-ar')) {
  const txt = await (await fetch('https://axion-api.axion-dash.workers.dev/api/swweb/motor.js?v=' + Date.now())).text()
  confere('o motor do ar esta embrulhado', txt.includes('__swMotorEspera'))
  confere('o motor do ar nao troca a previa', !/wrapModuleFunction\)?\(\s*[\w$.]+genMinimalLinkPreview\b/.test(txt))
  confere('o motor do ar tem tamanho de motor', txt.length > 400000, String(txt.length))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(ok + ' ok, ' + ruim + ' ruim')
process.exit(ruim ? 1 : 0)
