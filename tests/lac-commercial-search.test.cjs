/* Scheda LAC 20261212: ricerca delle lenti commerciali (funzioni pure del modulo, nessuna pagina).
   I nomi sono quelli della copia interna del listino Commerciale nella pagina (COMMERCIALE_SNAPSHOT). */
const test = require('node:test'), assert = require('node:assert/strict');
const S = require('../lac-commercial-search.js');

const NAMES = ['MyDay MiSight 1 Day', '1 Day FUSION Astigma', 'Acuvue OASYS MAX 1 Day', 'Bausch + Lomb ULTRA One',
  'Gentle 59 Toric - lenti a contatto morbide mensili', 'Air Optix HydraGlyde Toric', 'DAILIES TOTAL 1 For Astigmatism',
  'Acuvue OASYS MAX 1 Day for astigmatism', 'Biofinity Multifocal Toric', 'Acuvue oasys', 'DAILIES TOTAL 1',
  'Xtensa RX Torica - lenti a contatto morbide mensili', 'Saphir RX Monthly - lenti a contatto morbide mensili',
  'QUEEN S Trilogy Color Mensile Torica', 'Proclear Compatible Toric', 'Miru 1 Month Toric', 'Biofinity XR Toric',
  'Biofinity Toric', '1 Day FUSION', '1 Day Oasys For astigmatism', '1 Day Acuvue Moist For Astigm.', '7 Days Fusion',
  'Acuvue oasys for Astigmatism', 'purevision multi-focal - lenti a contatto morbide mensili', 'Air Optix Colors',
  'Proclear Sphere Compatible', 'PUREVISION 2 HD FOR PRESBIOPIA - lenti a contatto morbide mensili', 'Clariti 1 Day'];
const LIST = S.prepare(NAMES.map((name, i) => ({value: 'commerciale_' + (i + 1), name, price: 'da ' + (10 + i) + ',00 €'})));
const names = (q) => S.match(LIST, q).map((x) => x.name);

test('voce del menu: nome e prezzo separati dal trattino lungo', () => {
  assert.deepEqual(S.splitOption('Acuvue oasys — da 27,44 €'), {name: 'Acuvue oasys', price: 'da 27,44 €'});
  assert.deepEqual(S.splitOption('Gentle 59 Toric - lenti a contatto morbide mensili — da 9,00 €'),
    {name: 'Gentle 59 Toric - lenti a contatto morbide mensili', price: 'da 9,00 €'});
  assert.deepEqual(S.splitOption('  Senza prezzo  '), {name: 'Senza prezzo', price: ''});
  assert.equal(S.prepare([{value: '', name: 'Nessun prodotto'}]).length, 0, 'la voce vuota non è una lente');
});

test('maiuscole, accenti e segni non contano', () => {
  assert.equal(S.fold('  Bausch + Lomb  ULTRA® One '), 'bausch lomb ultra one');
  assert.equal(S.fold('Lentì à Contatto'), 'lenti a contatto');
  assert.deepEqual(names('BAUSCH ultra'), ['Bausch + Lomb ULTRA One']);
  assert.deepEqual(names('b+l ultra'), ['Bausch + Lomb ULTRA One']);
});

test('più parole in qualsiasi ordine; i nomi più vicini a quanto scritto vengono prima', () => {
  assert.deepEqual(names('biofinity toric'), ['Biofinity Toric', 'Biofinity XR Toric', 'Biofinity Multifocal Toric']);
  assert.deepEqual(names('toric biof'), ['Biofinity Toric', 'Biofinity XR Toric', 'Biofinity Multifocal Toric']);
  assert.deepEqual(names('oasys').slice(0, 2), ['Acuvue oasys', 'Acuvue OASYS MAX 1 Day']);
  assert.deepEqual(names('oasys ast'), ['1 Day Oasys For astigmatism', 'Acuvue oasys for Astigmatism', 'Acuvue OASYS MAX 1 Day for astigmatism']);
  assert.equal(names('oasys').length, 5);
});

test('parti di parola e nomi scritti attaccati', () => {
  assert.deepEqual(names('clar'), ['Clariti 1 Day']);
  assert.ok(names('1day').includes('1 Day FUSION'), '«1day» trova «1 Day»');
  assert.ok(names('1day').includes('MyDay MiSight 1 Day'));
  assert.deepEqual(names('multifocal'), ['Biofinity Multifocal Toric', 'purevision multi-focal - lenti a contatto morbide mensili']);
});

test('parole italiane: torica, mensili, multifocale, astigmatismo, presbiopia', () => {
  const toric = names('torica');
  assert.deepEqual(toric.slice(0, 2), ['QUEEN S Trilogy Color Mensile Torica', 'Xtensa RX Torica - lenti a contatto morbide mensili'], 'la parola esatta prima');
  for (const n of ['Biofinity Toric', 'Miru 1 Month Toric', 'Air Optix HydraGlyde Toric']) assert.ok(toric.includes(n), n);
  assert.ok(names('mensile').includes('Miru 1 Month Toric'));
  assert.ok(names('mensili').includes('Saphir RX Monthly - lenti a contatto morbide mensili'));
  assert.deepEqual(names('multifocale biofinity'), ['Biofinity Multifocal Toric']);
  assert.ok(names('astigmatismo').includes('1 Day Acuvue Moist For Astigm.'));
  assert.ok(names('fusione').includes('7 Days Fusion'));
  assert.deepEqual(names('presbiopia'), ['PUREVISION 2 HD FOR PRESBIOPIA - lenti a contatto morbide mensili']);
  assert.deepEqual(names('colorata'), ['Air Optix Colors', 'QUEEN S Trilogy Color Mensile Torica']);
});

test('niente risultati per testo vuoto o lenti che non ci sono', () => {
  assert.deepEqual(names(''), []);
  assert.deepEqual(names('   '), []);
  assert.deepEqual(names('-+-'), []);
  assert.deepEqual(names('zzzz'), []);
  assert.deepEqual(names('biofinity zzzz'), []);
});

test('evidenzia nel nome originale le parti trovate', () => {
  assert.deepEqual(S.marks('Acuvue OASYS MAX 1 Day', 'oasys 1'), [[7, 12], [17, 18]]);
  assert.deepEqual(S.marks('Bausch + Lomb ULTRA One', 'lomb ultr'), [[9, 13], [14, 18]]);
  assert.deepEqual(S.marks('Xtensa RX Torica', 'torica'), [[10, 16]]);
  assert.deepEqual(S.marks('Biofinity Toric', 'torica'), [[10, 15]]);
  assert.deepEqual(S.marks('Clariti 1 Day', ''), []);
});
