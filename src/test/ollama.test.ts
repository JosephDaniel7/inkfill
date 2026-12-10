// Pruebas del backend de Ollama, con un fetch falso: no se conectan a Ollama. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OllamaBackend } from '../backends/ollama';
import type { CompletionRequest } from '../backends/types';
import { json } from './helpers';

const request: CompletionRequest = { prefix: 'a();\n', suffix: '', languageId: 'typescript', maxTokens: 64, stop: [] };

test('marca la respuesta cortada por el máximo de tokens', async (t) => {
	t.mock.method(globalThis, 'fetch', () => json(200, { response: 'b();\nc(', done: true, done_reason: 'length' }));
	const result = await new OllamaBackend().complete(request, new AbortController().signal);
	assert.equal(result.truncated, true);
});

test('una respuesta terminada no se marca como cortada', async (t) => {
	t.mock.method(globalThis, 'fetch', () => json(200, { response: 'b();', done: true, done_reason: 'stop' }));
	const result = await new OllamaBackend().complete(request, new AbortController().signal);
	assert.equal(result.truncated, undefined);
});
