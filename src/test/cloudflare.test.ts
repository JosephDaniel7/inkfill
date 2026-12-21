// Pruebas del backend de Cloudflare. Usan un fetch falso: ninguna se conecta a la red.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	CAPACITY_RETRY_MS, CLOUDFLARE_MODEL, CloudflareBackend, isAccountId, nextUtcMidnight,
} from '../backends/cloudflare';
import type { CompletionRequest } from '../backends/types';
import { fakeFetch, json, rejectsWith } from './helpers';

const REQUEST: CompletionRequest = {
	prefix: 'function sumar(a, b) {\n  ',
	suffix: '\n}',
	languageId: 'typescript',
	maxTokens: 64,
	stop: ['\n}'],
};
/** ID inventado, con el formato de uno real. */
const ACCOUNT_ID = '0123456789abcdef0123456789abcdef';
const OK_BODY = { model: CLOUDFLARE_MODEL, choices: [{ message: { content: 'return a + b;' } }] };

function makeBackend(fetchFn: typeof fetch, accountId: string | undefined, key: string | undefined) {
	return new CloudflareBackend({ getApiKey: async () => key, getAccountId: async () => accountId, fetchFn });
}

function run(fetchFn: typeof fetch) {
	return makeBackend(fetchFn, ACCOUNT_ID, 'fake-key').complete(REQUEST, new AbortController().signal);
}

/** Error con el formato de la API de Cloudflare. */
function failWith(status: number, code: number, message: string): typeof fetch {
	return fakeFetch(() => json(status, { success: false, errors: [{ code, message }] })).fn;
}

test('la URL lleva el ID de cuenta y el token va solo en el encabezado', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	assert.deepEqual(await run(fake.fn), { text: 'return a + b;', model: CLOUDFLARE_MODEL });
	const { url, init } = fake.calls[0];
	assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/v1/chat/completions`);
	assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer fake-key');
	assert.equal(String(init.body).includes('fake-key'), false);
});

test('apaga el razonamiento y pide fallar al instante si no hay capacidad', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	await run(fake.fn);
	const body = JSON.parse(String(fake.calls[0].init.body));
	assert.equal(body.model, CLOUDFLARE_MODEL);
	assert.equal(body.max_tokens, 64);
	assert.deepEqual(body.stop, ['\n}']);
	assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
	assert.deepEqual(body.options, { rejectIfBusy: true });
});

test('el ID de cuenta son 32 caracteres hexadecimales', () => {
	assert.equal(isAccountId(ACCOUNT_ID), true);
	assert.equal(isAccountId(ACCOUNT_ID.toUpperCase()), true);
	for (const value of ['', 'abc', `${ACCOUNT_ID}0`, `${ACCOUNT_ID}\n`, `../${ACCOUNT_ID.slice(3)}`, 'z'.repeat(32)]) {
		assert.equal(isAccountId(value), false, JSON.stringify(value));
	}
});

test('sin un ID de cuenta válido no se conecta', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	for (const accountId of [undefined, 'abc', '../../otra/ruta']) {
		const backend = makeBackend(fake.fn, accountId, 'fake-key');
		await rejectsWith(backend.complete(REQUEST, new AbortController().signal), 'no-key');
		assert.equal(await backend.isAvailable(), false);
	}
	assert.equal(fake.calls.length, 0);
});

test('está disponible solo con el token y el ID de cuenta', async () => {
	const { fn } = fakeFetch(() => json(200, OK_BODY));
	assert.equal(await makeBackend(fn, ACCOUNT_ID, 'fake-key').isAvailable(), true);
	assert.equal(await makeBackend(fn, ACCOUNT_ID, undefined).isAvailable(), false);
});

test('la cuota diaria se renueva a la medianoche UTC', () => {
	assert.equal(nextUtcMidnight(Date.UTC(2026, 11, 21, 21, 30)), Date.UTC(2026, 11, 22));
	assert.equal(nextUtcMidnight(Date.UTC(2026, 11, 31, 23, 59)), Date.UTC(2027, 0, 1));
	assert.equal(nextUtcMidnight(Date.UTC(2026, 11, 22)), Date.UTC(2026, 11, 23));
});

test('con la cuota diaria agotada, espera hasta que se renueva', async () => {
	const message = 'You have used up your daily free allocation of 10,000 neurons.';
	const before = nextUtcMidnight(Date.now());
	// Con el código interno y, si no viene, por el mensaje.
	for (const fetchFn of [failWith(429, 3036, message), failWith(429, 429, message)]) {
		const err = await rejectsWith(run(fetchFn), 'rate-limited');
		assert.ok(err.retryAt === before || err.retryAt === nextUtcMidnight(Date.now()));
	}
});

test('si el modelo está saturado, la pausa es corta', async () => {
	const before = Date.now();
	const err = await rejectsWith(run(failWith(429, 3040, 'Capacity temporarily exceeded, please try again.')), 'rate-limited');
	assert.ok(err.retryAt !== undefined);
	assert.ok(err.retryAt >= before + CAPACITY_RETRY_MS && err.retryAt <= Date.now() + CAPACITY_RETRY_MS);
});

test('un token sin permiso y una cuenta que no existe piden revisar las credenciales', async () => {
	await rejectsWith(run(failWith(401, 10000, 'Authentication error')), 'unauthorized');
	await rejectsWith(run(failWith(403, 10000, 'Authentication error')), 'unauthorized');
	await rejectsWith(run(failWith(404, 7003, 'Could not route')), 'unauthorized');
});

test('un modelo que exige plan de pago es un error de permisos', async () => {
	await rejectsWith(run(failWith(403, 5035, 'This model requires a Workers Paid plan.')), 'forbidden');
});

test('el mensaje de error no muestra el ID de cuenta', async () => {
	const message = `Could not route to /client/v4/accounts/${ACCOUNT_ID}/ai, perhaps your object identifier is invalid?`;
	const err = await rejectsWith(run(failWith(404, 7003, message)), 'unauthorized');
	assert.equal(err.message, 'HTTP 404: Could not route to /client/v4/accounts/<id>/ai, perhaps your object identifier is invalid?');
});
