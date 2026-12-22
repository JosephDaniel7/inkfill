// Pruebas del inicio de sesión con OpenRouter. El servidor temporal es real, pero solo en este equipo; el navegador
// y OpenRouter son falsos: ninguna prueba sale a internet.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { LoginError, loginWithOpenRouter } from '../backends/openrouterLogin';
import type { LoginErrorKind, LoginOptions } from '../backends/openrouterLogin';
import { fakeFetch, hangingFetch, json } from './helpers';

/** Lo que hace el usuario en el navegador, a partir de la página de OpenRouter que se abrió. */
type Browser = (auth: URL, callback: URL, state: string) => unknown;

async function login(browser: Browser, over: Partial<LoginOptions> = {}): Promise<string> {
	let visited: Promise<unknown> = Promise.resolve();
	const done = loginWithOpenRouter({
		openBrowser: async (url) => {
			const auth = new URL(url);
			const callback = new URL(auth.searchParams.get('callback_url') ?? '');
			// Como el navegador real: vuelve más tarde, no mientras se abre la página.
			visited = new Promise((resolve) => setImmediate(resolve))
				.then(() => browser(auth, callback, auth.searchParams.get('state') ?? ''));
			return true;
		},
		externalUrl: async (url) => url,
		pages: { approved: 'aprobado', denied: 'negado' },
		signal: new AbortController().signal,
		fetchFn: fakeFetch(() => json(200, { key: 'fake-key' })).fn,
		...over,
	});
	try {
		return await done;
	} finally {
		// El inicio de sesión puede terminar antes de que el navegador acabe de leer la página.
		await visited;
	}
}

/** El navegador vuelve al servidor temporal. Usa 127.0.0.1, que es donde escucha, para no depender de cómo se resuelva localhost. */
function visit(callback: URL, params: Record<string, string> = {}, path = callback.pathname): Promise<Response> {
	return fetch(`http://127.0.0.1:${callback.port}${path}?${new URLSearchParams(params)}`);
}

const approve: Browser = (_auth, callback, state) => visit(callback, { code: 'codigo', state });

function isLoginError(kind: LoginErrorKind): (err: unknown) => boolean {
	return (err) => err instanceof LoginError && err.kind === kind;
}

test('hace el recorrido completo y devuelve la key', async () => {
	const { fn, calls } = fakeFetch(() => json(200, { key: 'fake-key' }));
	let opened: URL | undefined;
	let page: Response | undefined;
	const key = await login(async (auth, callback, state) => {
		opened = auth;
		page = await visit(callback, { code: 'codigo', state });
	}, { fetchFn: fn });
	assert.equal(key, 'fake-key');

	assert.equal(`${opened?.origin}${opened?.pathname}`, 'https://openrouter.ai/auth');
	const params = Object.fromEntries(opened?.searchParams ?? []);
	assert.match(params.callback_url, /^http:\/\/localhost:\d+\/callback$/);
	assert.equal(params.code_challenge_method, 'S256');
	assert.equal(params.key_label, 'Inkfill');
	assert.equal(params.limit, '1');

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/auth/keys');
	assert.equal(calls[0].init.redirect, 'manual');
	const body = JSON.parse(String(calls[0].init.body)) as Record<string, string>;
	assert.deepEqual(Object.keys(body).sort(), ['code', 'code_challenge_method', 'code_verifier']);
	assert.equal(body.code, 'codigo');
	// El verificador solo se envía al final: la página recibe su huella.
	assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), params.code_challenge);
	assert.equal(opened?.href.includes(body.code_verifier), false);

	assert.equal(await page?.text(), 'aprobado');
	assert.match(page?.headers.get('content-security-policy') ?? '', /^default-src 'none';/);
	assert.equal(page?.headers.get('cache-control'), 'no-store');
});

test('cada intento usa valores secretos distintos', async () => {
	const seen: string[] = [];
	const browser: Browser = (auth, callback, state) => {
		seen.push(state, auth.searchParams.get('code_challenge') ?? '');
		return approve(auth, callback, state);
	};
	await login(browser);
	await login(browser);
	assert.equal(new Set(seen).size, 4);
	assert.ok(seen.every((value) => value.length >= 43));
});

test('un código con el valor secreto equivocado se rechaza y no corta el inicio de sesión', async () => {
	const { fn, calls } = fakeFetch(() => json(200, { key: 'fake-key' }));
	const statuses: number[] = [];
	await login(async (_auth, callback, state) => {
		statuses.push((await visit(callback, { code: 'ajeno', state: 'otro' })).status);
		statuses.push((await visit(callback, { code: 'ajeno' })).status);
		statuses.push((await visit(callback, { code: 'ajeno', state }, '/otra')).status);
		statuses.push((await fetch(`http://127.0.0.1:${callback.port}/callback?code=ajeno&state=${state}`, { method: 'POST' })).status);
		statuses.push((await visit(callback, { code: 'bueno', state })).status);
	}, { fetchFn: fn });
	assert.deepEqual(statuses, [404, 404, 404, 404, 200]);
	assert.deepEqual(calls.map(({ init }) => (JSON.parse(String(init.body)) as { code: string }).code), ['bueno']);
});

test('si el usuario niega el permiso, lo dice', async () => {
	let page: Response | undefined;
	await assert.rejects(login(async (_auth, callback) => {
		page = await visit(callback);
	}), isLoginError('denied'));
	assert.equal(await page?.text(), 'negado');
});

test('al terminar, falle o no, el servidor temporal queda cerrado', async () => {
	let callback: URL | undefined;
	const remember = (then: Browser): Browser => (auth, url, state) => {
		callback = url;
		return then(auth, url, state);
	};
	const isClosed = (): Promise<void> => assert.rejects(visit(callback as URL), TypeError);
	await login(remember(approve));
	await isClosed();
	await assert.rejects(login(remember((_auth, url) => visit(url))), isLoginError('denied'));
	await isClosed();
	await assert.rejects(login(remember(() => {}), { timeoutMs: 50 }), isLoginError('timeout'));
	await isClosed();
});

test('si el usuario cancela, no es un error de inicio de sesión', async () => {
	const waiting = new AbortController();
	await assert.rejects(login(() => waiting.abort(), { signal: waiting.signal }), { name: 'AbortError' });
	const exchanging = new AbortController();
	const { fn, calls } = hangingFetch();
	const done = login(approve, { signal: exchanging.signal, fetchFn: fn });
	const timer = setInterval(() => {
		if (calls.length > 0) {
			exchanging.abort();
		}
	}, 5);
	await assert.rejects(done, { name: 'AbortError' });
	clearInterval(timer);
	await assert.rejects(login(approve, { signal: exchanging.signal }), { name: 'AbortError' });
});

test('si no se abre el navegador, no espera', async () => {
	await assert.rejects(login(() => {}, { openBrowser: async () => false }), isLoginError('browser'));
});

test('con VS Code en remoto usa la dirección que da VS Code, siempre con localhost', async () => {
	let returned = '';
	let port = '';
	await login(async (auth, _callback, state) => {
		returned = auth.searchParams.get('callback_url') ?? '';
		await fetch(`http://127.0.0.1:${port}/callback?code=c&state=${state}`);
	}, {
		externalUrl: async (url) => {
			port = new URL(url).port;
			return 'http://127.0.0.1:50000/callback';
		},
	});
	assert.equal(returned, 'http://localhost:50000/callback');
});

test('los fallos al pedir la key tienen su tipo, sin el código en el mensaje', async () => {
	const cases: [() => Promise<Response>, LoginErrorKind][] = [
		[() => json(403, { error: 'codigo' }), 'rejected'],
		[() => json(200, {}), 'rejected'],
		[() => json(200, null), 'rejected'],
		[() => json(200, { key: 'con espacios' }), 'rejected'],
		[() => Promise.resolve(new Response('no es JSON')), 'rejected'],
		[() => Promise.reject(new TypeError('sin red')), 'unreachable'],
	];
	for (const [answer, kind] of cases) {
		await assert.rejects(login(approve, { fetchFn: fakeFetch(answer).fn }), (err) =>
			isLoginError(kind)(err) && !(err as Error).message.includes('codigo'));
	}
});
