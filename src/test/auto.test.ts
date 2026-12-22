// Pruebas del modo automático. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { shouldSuggest, waitForPause } from '../completion/auto';
import type { AutoContext } from '../completion/auto';

const READY: AutoContext = {
	mode: 'local', localOnly: false, trigger: 'auto', suggestOpen: false, restOfLine: '',
};

test('en Local sugiere solo al final de la línea', () => {
	assert.equal(shouldSuggest(READY), true);
});

test('en modo Nube no sugiere solo', () => {
	assert.equal(shouldSuggest({ ...READY, mode: 'cloud' }), false);
});

test('un proyecto en solo local sugiere solo aunque el modo sea Nube', () => {
	assert.equal(shouldSuggest({ ...READY, mode: 'cloud', localOnly: true }), true);
});

test('con el ajuste en manual no sugiere solo', () => {
	assert.equal(shouldSuggest({ ...READY, trigger: 'manual' }), false);
});

test('con la lista de autocompletado abierta no sugiere solo', () => {
	assert.equal(shouldSuggest({ ...READY, suggestOpen: true }), false);
});

test('los cierres y espacios a la derecha del cursor no impiden sugerir', () => {
	for (const restOfLine of [')', ');', '})', '"]', '\'', '`,', ' }', '  \t', '\r']) {
		assert.equal(shouldSuggest({ ...READY, restOfLine }), true, JSON.stringify(restOfLine));
	}
});

test('con código a la derecha del cursor no sugiere solo', () => {
	for (const restOfLine of ['b;', ') {', ' + 1', ', b)', '// nota']) {
		assert.equal(shouldSuggest({ ...READY, restOfLine }), false, JSON.stringify(restOfLine));
	}
});

test('la espera termina si nadie la cancela y no deja nada pendiente', async () => {
	const { signal } = new AbortController();
	assert.equal(await waitForPause(5, signal), true);
	assert.equal(getEventListeners(signal, 'abort').length, 0);
});

test('la espera se corta en cuanto se cancela', async () => {
	const controller = new AbortController();
	const started = performance.now();
	const waiting = waitForPause(10_000, controller.signal);
	controller.abort();
	assert.equal(await waiting, false);
	assert.ok(performance.now() - started < 1000);
});

test('si ya estaba cancelada, no espera', async () => {
	assert.equal(await waitForPause(10_000, AbortSignal.abort()), false);
});
