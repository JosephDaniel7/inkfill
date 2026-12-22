// Pruebas de la caché de sugerencias. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ENTRIES, PREFIX_TAIL_CHARS, SuggestionCache } from '../completion/cache';
import type { CacheQuery } from '../completion/cache';

const PLACE: CacheQuery = { model: 'rapido', prefix: 'function sum(a, b) {\n  ', suffix: '\n}' };

/** El mismo sitio después de teclear `typed`. */
function after(typed: string): CacheQuery {
	return { ...PLACE, prefix: PLACE.prefix + typed };
}

/** Caché con una sola sugerencia, pedida en PLACE. */
function cacheWith(text: string): SuggestionCache {
	const cache = new SuggestionCache();
	cache.set(PLACE, text);
	return cache;
}

test('en el mismo sitio devuelve la sugerencia guardada', () => {
	assert.equal(cacheWith('return a + b;').get(PLACE), 'return a + b;');
});

test('al teclear el principio de la sugerencia devuelve lo que falta', () => {
	const cache = cacheWith('return a + b;');
	assert.equal(cache.get(after('r')), 'eturn a + b;');
	assert.equal(cache.get(after('ret')), 'urn a + b;');
	assert.equal(cache.get(after('return a + b')), ';');
});

test('también sirve al teclear una sugerencia de varias líneas', () => {
	const cache = cacheWith('const c = a + b;\n  return c;');
	assert.equal(cache.get(after('const c = a + b;\n  ')), 'return c;');
});

test('si se teclea otra cosa, no hay sugerencia', () => {
	assert.equal(cacheWith('return a + b;').get(after('res')), undefined);
});

test('si ya se tecleó entera, no hay sugerencia', () => {
	assert.equal(cacheWith('return a + b;').get(after('return a + b;')), undefined);
});

test('si se borra más allá de donde se pidió, no hay sugerencia', () => {
	assert.equal(cacheWith('return a + b;').get({ ...PLACE, prefix: PLACE.prefix.slice(0, -1) }), undefined);
});

test('no se mezclan modelos ni sitios distintos', () => {
	const cache = cacheWith('return a + b;');
	assert.equal(cache.get({ ...PLACE, model: 'calidad' }), undefined);
	assert.equal(cache.get({ ...PLACE, suffix: '\n});' }), undefined);
	assert.equal(cache.get({ ...PLACE, prefix: `const x = 1;\n${PLACE.prefix}` }), undefined);
});

test('en un archivo largo solo compara el final del prefijo', () => {
	const near = 'x'.repeat(PREFIX_TAIL_CHARS);
	const cache = new SuggestionCache();
	cache.set({ ...PLACE, prefix: `inicio${near}` }, 'return a + b;');
	assert.equal(cache.get({ ...PLACE, prefix: `otro inicio${near}ret` }), 'urn a + b;');
	assert.equal(cache.get({ ...PLACE, prefix: `inicio${near.slice(1)}yret` }), undefined);
});

test('entre dos posibles gana la que se pidió más cerca del cursor', () => {
	const cache = new SuggestionCache();
	cache.set(after('ret'), 'urn b + a;');
	cache.set(PLACE, 'return a + b;');
	assert.equal(cache.get(after('retu')), 'rn b + a;');
});

test('una sugerencia nueva reemplaza a la del mismo sitio', () => {
	const cache = cacheWith('return a + b;');
	cache.set(PLACE, 'return b + a;');
	assert.equal(cache.get(PLACE), 'return b + a;');
});

test('una sugerencia vacía no se guarda ni borra la que había', () => {
	const cache = cacheWith('return a + b;');
	cache.set(PLACE, '');
	assert.equal(cache.get(PLACE), 'return a + b;');
});

test('al pasarse del límite sale la que lleva más tiempo sin usarse', () => {
	const at = (n: number): CacheQuery => ({ ...PLACE, prefix: `sitio ${n}: ` });
	const cache = new SuggestionCache();
	for (let n = 0; n < MAX_ENTRIES; n++) {
		cache.set(at(n), `texto ${n}`);
	}
	assert.equal(cache.get(at(0)), 'texto 0'); // La 0 se acaba de usar: ahora la más antigua es la 1.
	cache.set(at(MAX_ENTRIES), 'nueva');
	assert.equal(cache.get(at(1)), undefined);
	assert.equal(cache.get(at(0)), 'texto 0');
	assert.equal(cache.get(at(MAX_ENTRIES)), 'nueva');
});

test('vaciarla olvida todo', () => {
	const cache = cacheWith('return a + b;');
	cache.clear();
	assert.equal(cache.get(PLACE), undefined);
});
