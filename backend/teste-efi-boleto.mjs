// BOLETO PELA EFI (10/12/2026). Roda o worker inteiro (bundle do wrangler) contra um D1 de mentira e uma Efi
// de mentira (fetch interceptado, nas rotas e no formato que a API Cobrancas responde) e prova:
//
//  1) a ficha pede o link: pedido da casa recebe sellwave.com.br/checkout/<codigo>; afiliado, sem CPF e pago nao;
//  2) abrir o link GERA o boleto (valor que falta, CPF, nome, vencimento, aviso com a chave) e manda pra ele;
//  3) abrir de novo usa o MESMO boleto (nada de boleto novo a cada clique);
//  4) entrou uma parcela por fora: o link gera outro boleto do que falta e CANCELA o anterior;
//  5) o aviso de pago quita o pedido: Pago com a data da Efi, card da PayLog vai pra Pago, five_orders PAID,
//     a ficha ganha a parcela de verdade (sem "fechou a conta");
//  6) o mesmo aviso de novo nao mexe em nada; chave errada na URL = 403;
//  7) boleto que paga so parte: Parcial, parcela da Efi, falta o resto; o cobrador anota a mesma parte depois
//     e ela NAO entra em dobro;
//  8) cancelado/vencido so muda o status do boleto no pedido;
//  9) o link do pedido ja pago mostra "ja esta pago" e nao gera nada;
// 10) a ficha do SellWave Web troca o link de boleto pelo da Efi;
// 11) CARTAO (meio=cartao): conta sem cartao liberado = sem link e com o motivo; liberado = link proprio (sem
//     exigir CPF), abrir gera o link de pagamento so no cartao, cartao em conferencia volta pra mesma pagina,
//     pago = Pago com forma Cartao, recusado gera outro link, cobranca antiga paga pergunta a Efi se foi cartao.
//
// Uso:
//   npx wrangler deploy --dry-run --outdir <dir>
//   node teste-efi-boleto.mjs <dir>/worker.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [bundle] = process.argv.slice(2);
if (!bundle) { console.error('uso: node teste-efi-boleto.mjs <bundle>/worker.js'); process.exit(2); }
const schema = JSON.parse(readFileSync(new URL('./teste-pedido-refeito-schema.json', import.meta.url), 'utf8'));
const sq = new DatabaseSync(':memory:');
for (const o of schema) { try { sq.exec(o.sql); } catch (_) {} }
const conv = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
function stmt(sql, args = []) {
  return {
    __sql: sql,
    bind: (...a) => stmt(sql, a.map(conv)),
    first: async (col) => { const r = sq.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null; },
    all: async () => ({ results: sq.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    run: async () => { const r = sq.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  };
}
const DB = {
  prepare: (sql) => stmt(sql),
  batch: async (l) => { const out = []; for (const s of (l || [])) out.push(/^\s*SELECT/i.test(String(s.__sql || '')) ? await s.all() : await s.run()); return out; },
  exec: async (s) => sq.exec(s),
};

// ── a Efi de mentira ──
const EFI = 'https://cobrancas.api.efipay.com.br';
const chamadas = [];
const cobrancas = {};
let prox = 45150100;
let notif = [];
let ccLiberado = false;
globalThis.fetch = async (u, init = {}) => {
  const url = String(u);
  if (!url.startsWith(EFI)) throw new Error('rede bloqueada no teste: ' + url.slice(0, 60));
  const path = url.slice(EFI.length);
  const m = String(init.method || 'GET').toUpperCase();
  const h = init.headers || {};
  chamadas.push(m + ' ' + path);
  const body = init.body ? JSON.parse(init.body) : null;
  const resp = (st, j) => new Response(JSON.stringify(j), { status: st, headers: { 'content-type': 'application/json' } });
  if (!h['user-agent']) return new Response('error code: 1010', { status: 403 });
  if (path === '/v1/authorize') return /^Basic /.test(h.authorization || '') ? resp(200, { access_token: 'tok-teste', expires_in: 600, token_type: 'Bearer' }) : resp(401, {});
  if (h.authorization !== 'Bearer tok-teste') return resp(401, {});
  if (path === '/v1/charge/one-step' && m === 'POST') {
    const c = body.payment.banking_billet.customer;
    if (!/\S+\s+\S+/.test(c.name || '')) return resp(400, { code: 3500034, error: 'validation_error', error_description: { property: '/payment/banking_billet/customer/name', message: 'x' } });
    const cid = ++prox;
    cobrancas[cid] = { status: 'waiting', total: body.items[0].value, custom_id: body.metadata.custom_id, body };
    return resp(200, { code: 200, data: { barcode: '23793.' + cid, pix: { qrcode: 'pix', qrcode_image: 'x' }, link: 'https://download.efi/' + cid, billet_link: 'https://visualizacao.efi/' + cid, pdf: { charge: 'https://download.efi/' + cid + '.pdf' }, expire_at: body.payment.banking_billet.expire_at, charge_id: cid, status: 'waiting', total: body.items[0].value, payment: 'banking_billet' } });
  }
  if (path.startsWith('/v1/installments') && m === 'GET') {
    if (!ccLiberado) return resp(500, { code: 3500006, error: 'greater_than_limit', error_description: 'O total fornecido é superior ao limite máximo por transação.' });
    return resp(200, { code: 200, data: { rate: 0, name: 'visa', installments: Array.from({ length: 12 }, (_, i) => ({ installment: i + 1, has_interest: i > 0, value: 100, currency: '1,00' })) } });
  }
  if (path === '/v1/charge/one-step/link' && m === 'POST') {
    if (body.customer) return resp(400, { code: 3500034, error: 'validation_error', error_description: { property: '/customer/name', message: 'Propriedade desconhecida (não está no schema).' } });
    if (!ccLiberado) return resp(500, { code: 3500006, error: 'greater_than_limit', error_description: 'x' });
    const cid = ++prox;
    cobrancas[cid] = { status: 'link', total: body.items[0].value, custom_id: body.metadata.custom_id, body, method: 'credit_card' };
    return resp(200, { code: 200, data: { charge_id: cid, status: 'link', total: body.items[0].value, custom_id: body.metadata.custom_id, payment_url: 'https://pagamento.efi/' + cid, payment_method: body.settings.payment_method, request_delivery_address: false, expire_at: body.settings.expire_at, created_at: '2026-12-10 12:00:00' } });
  }
  let mm = path.match(/^\/v1\/charge\/(\d+)\/cancel$/);
  if (mm && m === 'PUT') { if (cobrancas[mm[1]]) cobrancas[mm[1]].status = 'canceled'; return resp(200, { code: 200 }); }
  mm = path.match(/^\/v1\/notification\/(.+)$/);
  if (mm && m === 'GET') return resp(200, { code: 200, data: notif });
  mm = path.match(/^\/v1\/charge\/(\d+)$/);
  if (mm && m === 'GET') { const c = cobrancas[mm[1]]; return c ? resp(200, { code: 200, data: { charge_id: +mm[1], status: c.status, total: c.total, custom_id: c.custom_id, payment: { method: c.method || 'banking_billet' }, history: [{ message: 'x', created_at: '2026-12-10 10:00:00' }] } }) : resp(404, {}); }
  return resp(404, { error: 'rota' });
};
const _log = console.log;
console.log = () => {};
console.error = () => {};

let ok = 0;
const falhas = [];
const vale = (nome, certo, detalhe) => {
  if (certo) { ok += 1; _log('  OK      ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
  else { falhas.push(nome); _log('  FALHOU  ' + nome + (detalhe ? '  ->  ' + detalhe : '')); }
};

const agoraS = Math.floor(Date.now() / 1000);
for (const [id, nome, role] of [['dir', 'Diretor', 'diretor'], ['kev', 'Kevin Marques', 'atendente'], ['bry', 'Bryan Amorim', 'cobrador'], ['out', 'Outro Vendedor', 'atendente']]) {
  sq.prepare('INSERT INTO users (id,login,pwd_hash,name,abbr,role) VALUES (?,?,?,?,?,?)').run(id, id, 'x', nome, nome.slice(0, 2).toUpperCase(), role);
}
const TK = { dir: 'd'.repeat(64), bry: 'c'.repeat(64), kev: 'e'.repeat(64), out: 'f'.repeat(64) };
for (const k of Object.keys(TK)) sq.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(TK[k], k, agoraS + 86400);
try { sq.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)'); } catch (_) {}

const idMs = (dias) => String(Date.now() - dias * 86400000);
const A = idMs(5), B = idMs(6), C = idMs(7), D = idMs(8), E = idMs(9), F = idMs(10), G = idMs(11), H = idMs(12), I = idMs(13), J = idMs(14), K = idMs(15);
// CPFs validos de teste (os da documentacao da Efi e geradores comuns)
const estado = {
  leads: [
    { id: A, nome: 'Ana Paula Souza', cpf: '942.715.646-56', wa: '5531977770001', col: 'Cobrança', spg: 'Pendente', at: 'kev', cob: 'bry', vl: 497, trat: 'Glico Six - 4 Meses', five_id: 'PL-ORDA' },
    { id: B, nome: 'Bia Lima', cpf: '52998224725', wa: '31977770002', col: 'Cobrança', spg: 'Pendente', at: 'kev', cob: 'bry', vl: 497, trat: 'Glico Six - 4 Meses', five_id: 'PL-ORDB' },
    { id: C, nome: 'Caio Afiliado', cpf: '52998224725', col: 'Cobrança', spg: 'Pendente', at: 'kev', vl: 497, afl: 'afl_x' },
    { id: D, nome: 'Duda Sem Cpf', cpf: '', col: 'Cobrança', spg: 'Pendente', at: 'kev', vl: 497 },
    { id: E, nome: 'Edu Pago', cpf: '52998224725', col: 'Pago', spg: 'Pago', at: 'kev', vl: 497 },
    { id: F, nome: 'Fabi', cpf: '52998224725', col: 'Cobrança', spg: 'Pendente', at: 'kev', vl: 497 },
    { id: G, nome: 'Gil Santos', cpf: '52998224725', col: 'Cobrança', spg: 'Pendente', at: 'kev', vl: 497, trat: 'Glico Six - 4 Meses' },
    { id: H, nome: 'Hugo Cartao', cpf: '52998224725', col: 'Cobrança', spg: 'Pendente', at: 'kev', vl: 397 },
    { id: I, nome: 'Iris', cpf: '', col: 'Cobrança', spg: 'Pendente', at: 'kev', cob: 'bry', vl: 297, trat: 'Glico Six - 2 Meses', five_id: 'PL-ORDI' },
    { id: J, nome: 'Joana Recusa', cpf: '', col: 'Cobrança', spg: 'Pendente', at: 'kev', vl: 197 },
    { id: K, nome: 'Kaio Antigo', cpf: '', col: 'Cobrança', spg: 'Pendente', at: 'kev', vl: 147 },
  ],
};
sq.prepare('INSERT INTO dashboard_state (id,data,version) VALUES (1,?,1)').run(JSON.stringify(estado));
try { sq.prepare("INSERT INTO five_orders (order_id, created_at, updated_at) VALUES ('PL-ORDA', ?, ?)").run(agoraS, agoraS); } catch (e) { _log('five_orders: ' + e.message); }
try { sq.prepare("INSERT INTO five_orders (order_id, created_at, updated_at) VALUES ('PL-ORDI', ?, ?)").run(agoraS, agoraS); } catch (e) { _log('five_orders: ' + e.message); }

const fonte = readFileSync(bundle, 'utf8').replace(/^import\s*\{([^}]*)\}\s*from\s*['"]cloudflare:[^'"]+['"];?/gm,
  (m, nomes) => nomes.split(',').map((x) => x.trim()).filter(Boolean)
    .map((x) => { const [a, b] = x.split(/\s+as\s+/); return 'const ' + (b || a) + ' = class {};'; }).join(' '));
const copia = bundle.replace(/\.js$/, '') + '-teste-efi.mjs';
writeFileSync(copia, fonte);
const worker = (await import(pathToFileURL(copia).href)).default;
const env = { DB, ARQ_SEGREDO: 'segredo-de-teste', EFI_CLIENT_ID: 'Client_Id_teste', EFI_CLIENT_SECRET: 'Client_Secret_teste' };
const ctx = { waitUntil: (p) => { if (p && p.catch) p.catch(() => {}); } };
const req = async (tk, path, body, metodo, ct) => {
  const h = {};
  if (tk) h.authorization = 'Bearer ' + tk;
  if (body != null) h['content-type'] = ct || 'application/json';
  h['x-sw-maquina'] = 'm1'; h['x-sw-versao'] = '1.26.31';
  return worker.fetch(new Request('https://x' + path, { method: metodo || (body != null ? 'POST' : 'GET'), headers: h, body: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }), env, ctx);
};
const chama = async (tk, path, body) => { const r = await req(tk, path, body); let d = {}; try { d = await r.clone().json(); } catch (_) { d = {}; } return { st: r.status, d }; };
const ler = () => JSON.parse(sq.prepare('SELECT data FROM dashboard_state WHERE id=1').get().data);
const lead = (id) => (ler().leads || []).find((l) => String(l.id) === String(id));
const soma = (l) => (l.pagamentos || []).reduce((s, p) => s + (Number(p.valor) || 0), 0);
const notas = (l, re) => (l.hist || []).filter((h) => re.test(String(h.note || ''))).length;
const codigo = (link) => String(link || '').split('/checkout/')[1] || '';
const abre = async (link) => { const r = await req('', '/checkout/' + codigo(link)); return { st: r.status, loc: r.headers.get('location') || '', html: r.status === 200 ? await r.text() : '' }; };
const umOneStep = () => chamadas.filter((c) => c === 'POST /v1/charge/one-step').length;

_log('\n1) A FICHA PEDE O LINK\n');
let r = await chama(TK.bry, '/api/efi/link?id=' + A);
vale('pedido da casa: link curto da SellWave', r.st === 200 && r.d.on && /^https:\/\/sellwave\.com\.br\/checkout\/[A-Za-z0-9]{7}$/.test(r.d.link || ''), JSON.stringify(r.d));
const linkA = r.d.link;
vale('pedir de novo devolve o MESMO link', (await chama(TK.dir, '/api/efi/link?id=' + A)).d.link === linkA);
vale('nao gerou boleto so por abrir a ficha', umOneStep() === 0, String(umOneStep()));
r = await chama(TK.dir, '/api/efi/link?id=' + C);
vale('pedido de afiliado fica na Payt', r.st === 200 && !r.d.on && !r.d.link, JSON.stringify(r.d));
r = await chama(TK.dir, '/api/efi/link?id=' + D);
vale('sem CPF: sem link e com o motivo', r.d.on && !r.d.link && /CPF/.test(r.d.motivo || ''), JSON.stringify(r.d));
r = await chama(TK.dir, '/api/efi/link?id=' + E);
vale('pedido pago: sem link', !r.d.link && /pago/.test(r.d.motivo || ''), JSON.stringify(r.d));
r = await chama(TK.out, '/api/efi/link?id=' + A);
vale('vendedor de outro pedido nao pega o link', r.st === 403, String(r.st));
r = await chama('', '/api/efi/link?id=' + A);
vale('sem login nao pega', r.st === 401, String(r.st));

_log('\n2) ABRIR O LINK GERA O BOLETO\n');
let a = await abre(linkA);
let l = lead(A);
const cid1 = l.efi && l.efi.id;
vale('302 pra pagina do boleto da Efi', a.st === 302 && a.loc === 'https://visualizacao.efi/' + cid1, a.st + ' ' + a.loc);
vale('um boleto so', umOneStep() === 1, String(umOneStep()));
const corpo1 = cobrancas[cid1] && cobrancas[cid1].body;
vale('valor = o que falta (R$ 497)', corpo1 && corpo1.items[0].value === 49700, JSON.stringify(corpo1 && corpo1.items));
vale('CPF so com digitos e nome do cliente', corpo1 && corpo1.payment.banking_billet.customer.cpf === '94271564656' && corpo1.payment.banking_billet.customer.name === 'Ana Paula Souza', JSON.stringify(corpo1 && corpo1.payment.banking_billet.customer));
vale('telefone sem o 55', corpo1 && corpo1.payment.banking_billet.customer.phone_number === '31977770001');
vale('custom_id = id do pedido', corpo1 && corpo1.metadata.custom_id === A);
const chave = sq.prepare("SELECT value FROM app_config WHERE key='efi_wh_chave'").get();
vale('aviso com a chave criada', chave && corpo1.metadata.notification_url === 'https://axion-api.axion-dash.workers.dev/webhook/efi/' + chave.value, corpo1 && corpo1.metadata.notification_url);
const v3 = new Date(Date.now() - 3 * 3600000 + 3 * 86400000).toISOString().slice(0, 10);
vale('vence em 3 dias e aceita pagar 15 dias depois', corpo1 && corpo1.payment.banking_billet.expire_at === v3 && corpo1.payment.banking_billet.configurations.days_to_write_off === 15, JSON.stringify(corpo1 && corpo1.payment.banking_billet));
vale('o pedido guarda o boleto', l.efi && l.efi.st === 'waiting' && l.efi.valor === 497 && l.efi.url && l.efi.linha, JSON.stringify(l.efi));
vale('historico: boleto gerado', notas(l, /Boleto gerado na Efí: R\$ 497,00/) === 1);
vale('o pedido continua onde estava', l.col === 'Cobrança' && l.spg === 'Pendente', l.col + ' ' + l.spg);

_log('\n3) ABRIR DE NOVO\n');
a = await abre(linkA);
vale('mesmo boleto, sem gerar outro', a.st === 302 && a.loc.endsWith('/' + cid1) && umOneStep() === 1, a.loc + ' ' + umOneStep());

_log('\n4) PARCELA POR FORA: O LINK GERA O BOLETO DO QUE FALTA\n');
r = await chama(TK.bry, '/api/lead/' + A, { patch: { pagamento_add: { valor: 200, obs: 'pix' }, antes: { spg: 'Pendente', col: 'Cobrança' } } });
vale('cobrador anota R$ 200', r.st === 200 && r.d.ok, r.st + ' ' + JSON.stringify(r.d).slice(0, 80));
a = await abre(linkA);
l = lead(A);
const cid2 = l.efi && l.efi.id;
vale('boleto novo de R$ 297', cid2 && cid2 !== cid1 && cobrancas[cid2].total === 29700 && l.efi.valor === 297, JSON.stringify(l.efi));
vale('o anterior foi cancelado na Efi', cobrancas[cid1].status === 'canceled' && chamadas.includes('PUT /v1/charge/' + cid1 + '/cancel'));
vale('historico conta do cancelado', notas(l, /o anterior foi cancelado/) === 1);

_log('\n5) O AVISO DE PAGO QUITA O PEDIDO\n');
const wh = (n) => req('', '/webhook/efi/' + chave.value, 'notification=' + n, 'POST', 'application/x-www-form-urlencoded');
notif = [
  { id: 1, type: 'charge', custom_id: A, status: { current: 'new', previous: null }, identifiers: { charge_id: +cid2 }, created_at: '2026-12-10 11:00:00' },
  { id: 2, type: 'charge', custom_id: A, status: { current: 'waiting', previous: 'new' }, identifiers: { charge_id: +cid2 }, created_at: '2026-12-10 11:00:01' },
  { id: 3, type: 'charge', custom_id: A, status: { current: 'paid', previous: 'waiting' }, identifiers: { charge_id: +cid2 }, created_at: '2026-12-10 14:30:00', value: 29700, received_by_bank_at: '2026-12-10' },
];
let w = await wh('tok-pago-1');
l = lead(A);
vale('o aviso entra', w.status === 200, String(w.status));
vale('pedido Pago', l.spg === 'Pago' && l.pago_efi, l.spg);
vale('data do pagamento = a da Efi (14:30 de Brasilia)', l.pago_ts === Date.UTC(2026, 11, 10, 17, 30, 0) && l.pago_ts_fonte === 'plataforma', l.pago_ts + ' ' + l.pago_ts_fonte);
vale('card da PayLog que ja saiu vai pra Pago', l.col === 'Pago', l.col);
vale('ficha: R$ 200 anotado + R$ 297 da Efi, sem "fechou a conta"', (l.pagamentos || []).length === 2 && soma(l) === 497 && l.pagamentos.some((p) => p.who === 'efi' && p.efi === String(cid2)) && !l.pagamentos.some((p) => /fechou a conta/.test(p.obs || '')), JSON.stringify(l.pagamentos));
vale('boleto marcado como pago', l.efi.st === 'paid');
vale('forma de pagamento: Boleto', l.pgto === 'Boleto', l.pgto);
const fo = sq.prepare("SELECT charge_status, charge_method, charge_pago FROM five_orders WHERE order_id='PL-ORDA'").get();
vale('five_orders PAID', fo && fo.charge_status === 'PAID' && fo.charge_method === 'boleto' && Number(fo.charge_pago) === 297, JSON.stringify(fo));
vale('historico: pago pelo boleto', notas(l, /Pago pelo boleto da Efí/) === 1 && notas(l, /o card vai pra Pago/) === 1);

_log('\n6) O MESMO AVISO DE NOVO, E CHAVE ERRADA\n');
const histAntes = (lead(A).hist || []).length;
w = await wh('tok-pago-1');
l = lead(A);
vale('nao mexe em nada', w.status === 200 && (l.hist || []).length === histAntes && (l.pagamentos || []).length === 2, (l.hist || []).length + ' x ' + histAntes);
w = await req('', '/webhook/efi/' + 'a'.repeat(32), 'notification=x', 'POST', 'application/x-www-form-urlencoded');
vale('chave errada = 403', w.status === 403, String(w.status));
a = await abre(linkA);
vale('link do pedido pago: pagina "ja esta pago", sem boleto novo', a.st === 200 && /já está pago/.test(a.html) && umOneStep() === 2, a.st + ' ' + umOneStep());

_log('\n7) BOLETO QUE PAGA SO PARTE\n');
r = await chama(TK.bry, '/api/efi/link?id=' + B);
const linkB = r.d.link;
a = await abre(linkB);
l = lead(B);
const cidB = l.efi.id;
notif = [{ id: 1, type: 'charge', custom_id: B, status: { current: 'paid', previous: 'waiting' }, identifiers: { charge_id: +cidB }, created_at: '2026-12-10 15:00:00', value: 25000 }];
w = await wh('tok-parte');
l = lead(B);
vale('fica Parcial, na etapa dele', w.status === 200 && l.spg === 'Parcial' && l.col === 'Cobrança' && !l.pago_ts, l.spg + ' ' + l.col);
vale('parcela da Efi de R$ 250', (l.pagamentos || []).length === 1 && l.pagamentos[0].valor === 250 && l.pagamentos[0].who === 'efi', JSON.stringify(l.pagamentos));
vale('historico: falta R$ 247', notas(l, /pagamento parcial, falta R\$ 247,00/) === 1);
r = await chama(TK.bry, '/api/lead/' + B, { patch: { pagamento_add: { valor: 250, obs: 'boleto' }, antes: { spg: 'Parcial', col: 'Cobrança' } } });
l = lead(B);
vale('o cobrador anota a mesma parte e ela NAO entra em dobro', r.st === 200 && (l.pagamentos || []).length === 1 && soma(l) === 250 && l.pagamentos[0].anotada === 'bry', JSON.stringify(l.pagamentos));
a = await abre(linkB);
l = lead(B);
vale('o link agora gera o boleto do resto (R$ 247)', l.efi.id !== cidB && l.efi.valor === 247 && cobrancas[l.efi.id].total === 24700, JSON.stringify(l.efi));
vale('o boleto pago NAO e cancelado', cobrancas[cidB].status === 'waiting' && !chamadas.includes('PUT /v1/charge/' + cidB + '/cancel'));

_log('\n8) CANCELADO E VENCIDO\n');
const cidB2 = lead(B).efi.id;
notif = [{ id: 1, type: 'charge', custom_id: B, status: { current: 'expired', previous: 'waiting' }, identifiers: { charge_id: +cidB2 }, created_at: '2026-12-25 10:00:00' }];
w = await wh('tok-venceu');
l = lead(B);
vale('boleto vencido so muda o status', w.status === 200 && l.efi.st === 'expired' && l.spg === 'Parcial' && l.col === 'Cobrança', l.efi.st + ' ' + l.spg);
a = await abre(linkB);
l = lead(B);
vale('abrir depois de vencido gera outro', a.st === 302 && l.efi.id !== cidB2 && l.efi.st === 'waiting', JSON.stringify(l.efi));

_log('\n9) NOME SEM SOBRENOME\n');
r = await chama(TK.dir, '/api/efi/link?id=' + F);
vale('sem link e com o motivo', !r.d.link && /sobrenome/.test(r.d.motivo || ''), JSON.stringify(r.d));

_log('\n9b) VALOR ESCOLHIDO NA FICHA\n');
const semValor = (await chama(TK.dir, '/api/efi/link?id=' + G)).d.link;
r = await chama(TK.dir, '/api/efi/link?id=' + G + '&valor=200,00');
vale('R$ 200: link proprio, diferente do "o que falta"', r.d.link && r.d.link !== semValor && r.d.valor === 200, JSON.stringify(r.d));
const linkG200 = r.d.link;
vale('pedir de novo o mesmo valor devolve o mesmo link', (await chama(TK.dir, '/api/efi/link?id=' + G + '&valor=200')).d.link === linkG200);
r = await chama(TK.dir, '/api/efi/link?id=' + G + '&valor=600');
vale('acima do que falta: sem link e com o motivo', !r.d.link && /passa do que falta/.test(r.d.motivo || ''), JSON.stringify(r.d));
r = await chama(TK.dir, '/api/efi/link?id=' + G + '&valor=4');
vale('abaixo de R$ 5: sem link', !r.d.link && /R\$ 5,00/.test(r.d.motivo || ''), JSON.stringify(r.d));
r = await chama(TK.dir, '/api/efi/link?id=' + G + '&valor=497');
vale('valor igual ao que falta = o link de sempre', r.d.link === semValor, r.d.link + ' x ' + semValor);
a = await abre(linkG200);
l = lead(G);
vale('abrir gera o boleto de R$ 200', a.st === 302 && l.efi && l.efi.valor === 200 && cobrancas[l.efi.id].total === 20000, JSON.stringify(l.efi));
const cidG = l.efi.id;
a = await abre(linkG200);
vale('abrir de novo reaproveita', lead(G).efi.id === cidG);
a = await abre(semValor);
l = lead(G);
vale('o link do que falta gera o de R$ 497 e cancela o de R$ 200', l.efi.valor === 497 && cobrancas[cidG].status === 'canceled', JSON.stringify(l.efi));

_log('\n10) A FICHA DO SELLWAVE WEB\n');
r = await chama(TK.bry, '/api/swweb/cobranca/pedido?id=' + A);
const p0 = r.d && Array.isArray(r.d.pedidos) ? r.d.pedidos[0] : null;
vale('pedido pago: o link de boleto nao vira Efi', r.st === 200 && p0 && !(p0.links && /sellwave\.com\.br\/checkout/.test(p0.links.boleto || '')), r.st + ' ' + JSON.stringify(p0 && p0.links));
r = await chama(TK.bry, '/api/swweb/cobranca/pedido?id=' + lead(B).id);
const p1 = r.d && Array.isArray(r.d.pedidos) ? r.d.pedidos[0] : null;
vale('pedido em aberto: o boleto e o link da Efi', p1 && p1.links && p1.links.boleto === linkB, JSON.stringify(p1 && p1.links));

_log('\n11) CARTAO PELA EFI\n');
r = await chama(TK.dir, '/api/efi/link?id=' + G);
vale('sem meio = boleto (meio volta na resposta)', r.d.meio === 'boleto' && r.d.boleto !== undefined, JSON.stringify(r.d).slice(0, 120));
r = await chama(TK.dir, '/api/efi/link?id=' + H + '&meio=cartao');
vale('conta sem cartao liberado: sem link e com o motivo', r.st === 200 && r.d.on && r.d.meio === 'cartao' && !r.d.link && /não liberou o cartão/.test(r.d.motivo || ''), JSON.stringify(r.d));
ccLiberado = true;
r = await chama(TK.bry, '/api/efi/link?id=' + I + '&meio=cartao');
vale('liberado: link do cartao mesmo sem CPF, com as parcelas', r.d.meio === 'cartao' && /\/checkout\/[A-Za-z0-9]{7}$/.test(r.d.link || '') && r.d.parcelas === 12 && !r.d.motivo, JSON.stringify(r.d));
const linkI = r.d.link;
r = await chama(TK.bry, '/api/efi/link?id=' + I);
vale('o boleto do mesmo pedido continua pedindo CPF', !r.d.link && /CPF/.test(r.d.motivo || ''), JSON.stringify(r.d));
vale('pedir o cartao de novo devolve o mesmo link', (await chama(TK.dir, '/api/efi/link?id=' + I + '&meio=cartao')).d.link === linkI);
r = await chama(TK.dir, '/api/efi/link?id=' + C + '&meio=cartao');
vale('afiliado no cartao fica na Payt', !r.d.on && !r.d.link && r.d.meio === 'cartao', JSON.stringify(r.d));
const umLink = () => chamadas.filter((c) => c === 'POST /v1/charge/one-step/link').length;
a = await abre(linkI);
l = lead(I);
const ccI = l.efi_cc && l.efi_cc.id;
vale('abrir gera o link de pagamento e manda pra ele', a.st === 302 && a.loc === 'https://pagamento.efi/' + ccI && umLink() === 1, a.st + ' ' + a.loc);
const corpoI = cobrancas[ccI] && cobrancas[ccI].body;
vale('so cartao, R$ 297, custom_id e aviso', corpoI && corpoI.settings.payment_method === 'credit_card' && corpoI.items[0].value === 29700 && corpoI.metadata.custom_id === I && /\/webhook\/efi\//.test(corpoI.metadata.notification_url), JSON.stringify(corpoI));
vale('o pedido guarda o link do cartao (e nao mexe no boleto)', l.efi_cc && l.efi_cc.st === 'link' && l.efi_cc.valor === 297 && !l.efi, JSON.stringify(l.efi_cc));
vale('historico: link do cartao gerado', notas(l, /Link do cartão gerado na Efí: R\$ 297,00/) === 1);
a = await abre(linkI);
vale('abrir de novo usa o mesmo', a.loc.endsWith('/' + ccI) && umLink() === 1, a.loc + ' ' + umLink());
notif = [
  { id: 1, type: 'charge', custom_id: I, status: { current: 'waiting', previous: 'link' }, identifiers: { charge_id: +ccI }, created_at: '2026-12-10 12:05:00' },
  { id: 2, type: 'charge', custom_id: I, status: { current: 'approved', previous: 'waiting' }, identifiers: { charge_id: +ccI }, created_at: '2026-12-10 12:05:02' },
];
w = await wh('tok-cc-aprovado');
l = lead(I);
vale('aprovado: so o status, ainda nao e pago', w.status === 200 && l.efi_cc.st === 'approved' && l.spg === 'Pendente', l.efi_cc.st + ' ' + l.spg);
a = await abre(linkI);
vale('cartao em conferencia: o link volta pra mesma pagina', a.loc.endsWith('/' + ccI) && umLink() === 1, a.loc + ' ' + umLink());
notif = [{ id: 3, type: 'charge', custom_id: I, status: { current: 'paid', previous: 'approved' }, identifiers: { charge_id: +ccI }, created_at: '2026-12-10 12:06:00', value: 29700 }];
w = await wh('tok-cc-pago');
l = lead(I);
vale('pago no cartao: Pago, forma Cartao', w.status === 200 && l.spg === 'Pago' && l.pgto === 'Cartão' && l.pago_efi && l.efi_cc.st === 'paid', l.spg + ' ' + l.pgto);
vale('historico: pago no cartao pela Efi', notas(l, /Pago no cartão pela Efí \(R\$ 297,00\)/) === 1, JSON.stringify((l.hist || []).slice(-3)));
let foI = null; try { foI = sq.prepare("SELECT charge_status, charge_method, charge_plat FROM five_orders WHERE order_id='PL-ORDI'").get(); } catch (e) { foI = { erro: e.message }; }
vale('five_orders PAID no cartao, cobrado pela Efi', foI && foI.charge_status === 'PAID' && foI.charge_method === 'credit_card' && foI.charge_plat === 'efi', JSON.stringify(foI));
a = await abre(linkI);
vale('link do cartao de pedido pago: "ja esta pago"', a.st === 200 && /já está pago/.test(a.html) && umLink() === 1);

const linkJ = (await chama(TK.dir, '/api/efi/link?id=' + J + '&meio=cartao')).d.link;
await abre(linkJ);
const ccJ1 = lead(J).efi_cc.id;
notif = [{ id: 1, type: 'charge', custom_id: J, status: { current: 'unpaid', previous: 'waiting' }, identifiers: { charge_id: +ccJ1 }, created_at: '2026-12-10 13:00:00' }];
w = await wh('tok-cc-recusa');
l = lead(J);
vale('recusado: status e aviso no historico', l.efi_cc.st === 'unpaid' && notas(l, /cartão foi recusado/) === 1 && l.spg === 'Pendente', l.efi_cc.st);
a = await abre(linkJ);
l = lead(J);
vale('depois de recusado o link gera outro', l.efi_cc.id !== ccJ1 && l.efi_cc.st === 'link' && umLink() === 3, JSON.stringify(l.efi_cc) + ' ' + umLink());
vale('o recusado nao e cancelado de novo', !chamadas.includes('PUT /v1/charge/' + ccJ1 + '/cancel'));

cobrancas[99999] = { status: 'paid', total: 14700, custom_id: K, method: 'credit_card' };
notif = [{ id: 1, type: 'charge', custom_id: K, status: { current: 'paid', previous: 'approved' }, identifiers: { charge_id: 99999 }, created_at: '2026-12-10 14:00:00', value: 14700 }];
w = await wh('tok-cc-antigo');
l = lead(K);
vale('cobranca que o pedido nao guarda: a Efi diz que foi cartao', w.status === 200 && l.spg === 'Pago' && l.pgto === 'Cartão', l.spg + ' ' + l.pgto);

_log('\n' + ok + ' ok, ' + falhas.length + ' falha(s)' + (falhas.length ? ': ' + falhas.join(' | ') : ''));
process.exit(falhas.length ? 1 : 0);
