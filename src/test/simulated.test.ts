// Pruebas del envoltorio que simula fallos. Usan un backend falso: ninguna se conecta a la red.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SimulatedFailureBackend } from '../backends/simulated';
import type { Backend, CompletionRequest } from '../backends/types';

const REQUEST: CompletionRequest = { prefix: 'a', suffix: 'b', languageId: 'typescript', maxTokens: 64, stop: [] };

/** Backend de nube falso que cuenta las llamadas. */
function fakeCloud(): Backend & { calls: number } {
	const backend = {
		id: 'cloud',
		kind: 'cloud' as const,
		calls: 0,
		isAvailable: async () => true,
		complete: async () => {
			backend.calls++;
			return { text: 'x', model: 'cloud-model' };
		},
	};
	return backend;
}

test('sin fallo pendiente, responde el backend real', async () => {
	const simulated = new SimulatedFailureBackend(fakeCloud());
	assert.deepEqual(await simulated.complete(REQUEST, new AbortController().signal), { text: 'x', model: 'cloud-model' });
	assert.equal(simulated.kind, 'cloud');
});

test('el fallo simulado ocurre una sola vez y sin llamar al backend real', async () => {
	const inner = fakeCloud();
	const simulated = new SimulatedFailureBackend(inner);
	simulated.failNext(new Error('simulated'));
	await assert.rejects(simulated.complete(REQUEST, new AbortController().signal), /simulated/);
	assert.equal(inner.calls, 0);
	await simulated.complete(REQUEST, new AbortController().signal);
	assert.equal(inner.calls, 1);
});
