// O CARIMBO DO APP (swweb_visto, 17/12/2026): "este SellWave Web falou com o servidor agora". E o que deixa o Barbadinho
// dizer "seu app nao fala com o servidor desde as 10:31" (ver "O BARBADINHO RESOLVE" no worker.js).
// Roda a _swwebVistoMarca DE VERDADE contra um SQLite de verdade (node:sqlite), com o relogio na mao:
//   node teste-swweb-visto.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const src = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const i = src.indexOf('const SWWEB_VISTO_CADA_S'), j = src.indexOf('const SWWEB_USO_SEG');
if (i < 0 || j < 0) throw new Error('bloco do carimbo nao achado');
let agora = 1800000000000;
class D extends Date { constructor(...a) { if (!a.length) super(agora); else super(...a); } static now() { return agora; } }
const db = new DatabaseSync(':memory:');
const env = { DB: { prepare: (sql) => ({ _a: [], bind(...a) { this._a = a; return this; }, async run() { const r = db.prepare(sql).run(...this._a); return { meta: { changes: Number(r.changes) } }; } }) } };
const api = new Function('Date', src.slice(i, j) + '\n;return { _swwebVistoMarca, _swVistoMem };')(D);
const le = () => db.prepare('SELECT user_id, maquina, versao, ts, ini, antes FROM swweb_visto ORDER BY user_id').all().map((x) => ({ ...x }));
let ok = 0, ruim = 0;
const conf = (c, m) => { if (c) ok++; else ruim++; console.log((c ? '  ok   ' : '  RUIM ') + m); };
const T0 = Math.floor(agora / 1000);
await api._swwebVistoMarca(env, { id: 'u1' }, 'm1', '1.26.36');
conf(le().length === 1 && le()[0].ts === T0 && le()[0].ini === T0 && le()[0].antes === 0 && le()[0].versao === '1.26.36', 'a primeira batida cria a linha');
agora += 20000; await api._swwebVistoMarca(env, { id: 'u1' }, 'm1', '');
conf(le()[0].ts === T0, '20 s depois nao escreve (a lista e pedida de 20 em 20 s)');
agora += 80000; await api._swwebVistoMarca(env, { id: 'u1' }, 'm1', '');
conf(le()[0].ts === T0 + 100 && le()[0].ini === T0, '100 s depois anda o carimbo, o inicio fica');
agora += 29 * 60000; await api._swwebVistoMarca(env, { id: 'u1' }, 'm1', '');
conf(le()[0].ts === T0 + 100 + 1740 && le()[0].ini === T0 + 1840 && le()[0].antes === T0 + 100, 'voltou depois de 29 min: guarda ate quando tinha falado (antes) e desde quando voltou (ini)');
agora += 100000; await api._swwebVistoMarca(env, { id: 'vend1', _comoDe: 'dir1' }, 'm9', '');
conf(le().length === 2 && le()[0].user_id === 'dir1' && !le().some((x) => x.user_id === 'vend1'), 'no "ver como" o carimbo vai pra quem esta olhando, nao pra pessoa vista');
await api._swwebVistoMarca(env, { id: 'u2' }, '', '');
await api._swwebVistoMarca(env, null, 'm1', '');
conf(le().length === 2, 'sem maquina (a dash) ou sem usuario: nao carimba');
// outro isolate ja carimbou ha 10 s: a escrita nao muda nada e este tenta de novo em 30 s, nao em 90
api._swVistoMem.clear();
const antes = le().find((x) => x.user_id === 'u1').ts;
db.prepare('UPDATE swweb_visto SET ts = ? WHERE user_id = ?').run(Math.floor(agora / 1000) - 10, 'u1');
await api._swwebVistoMarca(env, { id: 'u1' }, 'm1', '');
conf(le().find((x) => x.user_id === 'u1').ts === Math.floor(agora / 1000) - 10, 'outro servidor carimbou ha 10 s: nao regrava');
agora += 35000; await api._swwebVistoMarca(env, { id: 'u1' }, 'm1', '');
conf(le().find((x) => x.user_id === 'u1').ts === Math.floor(agora / 1000) - 45, 'e 35 s depois ainda nao (so 45 s do ultimo)');
agora += 50000; await api._swwebVistoMarca(env, { id: 'u1' }, 'm1', '');
conf(le().find((x) => x.user_id === 'u1').ts === Math.floor(agora / 1000), 'aos 95 s do ultimo carimbo, grava');
// banco fora: nao estoura
const envRuim = { DB: { prepare: () => { throw new Error('D1 fora'); } } };
api._swVistoMem.clear();
let estourou = false; try { await api._swwebVistoMarca(envRuim, { id: 'u1' }, 'm1', ''); } catch (_) { estourou = true; }
conf(!estourou, 'banco fora do ar: o carimbo nao derruba a lista de numeros');
console.log('\n' + (ruim ? 'FALHOU' : 'OK') + ': ' + ok + ' de ' + (ok + ruim) + ' conferencias');
if (ruim) process.exit(1);
