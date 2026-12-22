// Inicio de sesión con OpenRouter (OAuth PKCE): el usuario aprueba en el navegador e Inkfill recibe una key, sin
// que nadie la copie. Documentación: https://openrouter.ai/docs/guides/overview/auth/oauth
//
// El navegador vuelve a un servidor temporal que solo escucha en este equipo. Lo que llega ahí es un código de un
// solo uso, que no sirve sin el verificador: ese no sale de aquí hasta cambiarlo por la key. Sin dependencias. No importa vscode.

import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OPENROUTER_BASE_URL } from './openrouter';

const AUTH_URL = 'https://openrouter.ai/auth';
const CALLBACK_PATH = '/callback';
/** Límite de gasto que se propone para la key, en dólares. Los modelos gratuitos no lo gastan, y el usuario puede cambiarlo. */
export const SPENDING_LIMIT_USD = 1;
/** Tiempo para aprobar en el navegador; al pasar, el servidor se cierra. */
const LOGIN_TIMEOUT_MS = 5 * 60_000;
/** Tiempo máximo para cambiar el código por la key. */
const EXCHANGE_TIMEOUT_MS = 15_000;

export type LoginErrorKind =
	| 'browser' // no se abrió el navegador
	| 'timeout' // no se aprobó a tiempo
	| 'denied' // el usuario no dio permiso
	| 'rejected' // OpenRouter no aceptó el código o no devolvió una key
	| 'unreachable'; // sin conexión con OpenRouter

/** Error con tipo. El mensaje nunca incluye el código ni la key. */
export class LoginError extends Error {
	readonly kind: LoginErrorKind;

	constructor(kind: LoginErrorKind, message: string) {
		super(message);
		this.name = 'LoginError';
		this.kind = kind;
	}
}

export interface LoginPages {
	approved: string;
	denied: string;
}

export interface LoginOptions {
	/** Abre una página en el navegador; false si el usuario no quiso. */
	openBrowser: (url: string) => PromiseLike<boolean>;
	/** Dirección con la que el navegador llega al servidor temporal: con VS Code en remoto puede ser otra. */
	externalUrl: (url: string) => PromiseLike<string>;
	/** Páginas HTML que ve el usuario al volver, según si aprobó el acceso. */
	pages: LoginPages;
	/** Se aborta si el usuario cancela o si se cierra la extensión. */
	signal: AbortSignal;
	timeoutMs?: number;
	fetchFn?: typeof fetch;
}

/** Hace todo el recorrido y devuelve la key. La cancelación se propaga tal cual; lo demás falla con un LoginError. */
export async function loginWithOpenRouter(options: LoginOptions): Promise<string> {
	const { openBrowser, externalUrl, pages, timeoutMs = LOGIN_TIMEOUT_MS, fetchFn = fetch } = options;
	options.signal.throwIfAborted();
	const timeout = AbortSignal.timeout(timeoutMs);
	const verifier = randomBytes(32).toString('base64url');
	const state = randomBytes(32).toString('base64url');
	const server = await waitForCode(state, pages, AbortSignal.any([options.signal, timeout]));
	let code: string;
	try {
		const callback = await externalUrl(`http://localhost:${server.port}${CALLBACK_PATH}`);
		const url = new URL(AUTH_URL);
		url.search = new URLSearchParams({
			// OpenRouter documenta "localhost", no "127.0.0.1", que es lo que VS Code puede devolver en remoto.
			callback_url: callback.replace('://127.0.0.1:', '://localhost:'),
			code_challenge: createHash('sha256').update(verifier).digest('base64url'),
			code_challenge_method: 'S256',
			key_label: 'Inkfill',
			limit: String(SPENDING_LIMIT_USD),
			state,
		}).toString();
		if (!(await openBrowser(url.toString()))) {
			throw new LoginError('browser', 'The browser was not opened');
		}
		code = await server.code;
	} catch (err) {
		if (!options.signal.aborted && timeout.aborted) {
			throw new LoginError('timeout', `Not approved in ${timeoutMs} ms`);
		}
		throw err;
	} finally {
		server.close();
	}
	return exchange(code, verifier, options.signal, fetchFn);
}

/** POST /api/v1/auth/keys: cambia el código por la key. Solo envía el código y su verificador. */
async function exchange(code: string, verifier: string, signal: AbortSignal, fetchFn: typeof fetch): Promise<string> {
	let res: Response;
	try {
		res = await fetchFn(`${OPENROUTER_BASE_URL}/auth/keys`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
			signal: AbortSignal.any([signal, AbortSignal.timeout(EXCHANGE_TIMEOUT_MS)]),
			redirect: 'manual',
		});
	} catch (err) {
		if (signal.aborted) {
			throw err;
		}
		throw new LoginError('unreachable', 'Cannot connect to openrouter');
	}
	if (!res.ok) {
		throw new LoginError('rejected', `HTTP ${res.status}`);
	}
	const body = (await res.json().catch(() => undefined)) as { key?: unknown } | null | undefined;
	// La key viaja después en un encabezado HTTP: solo caracteres visibles de ASCII.
	if (typeof body?.key !== 'string' || !/^[\x21-\x7e]+$/.test(body.key)) {
		throw new LoginError('rejected', 'The response has no key');
	}
	return body.key;
}

/** Abre el servidor temporal, solo para este equipo, y espera a que el navegador vuelva con el código. */
async function waitForCode(
	state: string,
	pages: LoginPages,
	signal: AbortSignal,
): Promise<{ port: number; code: Promise<string>; close: () => void }> {
	const server = createServer();
	const code = new Promise<string>((resolve, reject) => {
		signal.addEventListener('abort', () => reject(signal.reason), { once: true });
		server.on('request', (req, res) => {
			const params = req.method === 'GET' ? callbackParams(req.url) : undefined;
			const received = params?.get('code') ?? undefined;
			if (params === undefined || (received !== undefined && params.get('state') !== state)) {
				// Otra página o programa que probó este puerto: se ignora y se sigue esperando.
				reply(res, 404, '');
				return;
			}
			reply(res, 200, received === undefined ? pages.denied : pages.approved);
			if (received === undefined) {
				// Al negar el permiso, OpenRouter vuelve sin el código y sin el valor secreto.
				reject(new LoginError('denied', 'Access was not approved'));
			} else {
				resolve(received);
			}
		});
	});
	// Si falla antes de que alguien lo espere, el error no debe quedar sin atender.
	code.catch(() => {});
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolve);
	});
	return {
		port: (server.address() as AddressInfo).port,
		code,
		close: () => {
			server.close();
			server.closeIdleConnections();
		},
	};
}

/** Los datos con los que vuelve el navegador; undefined si no es la dirección de vuelta. */
function callbackParams(url: string | undefined): URLSearchParams | undefined {
	const [path, query] = (url ?? '').split('?', 2);
	return path === CALLBACK_PATH ? new URLSearchParams(query) : undefined;
}

/** Responde sin permitir que la página ejecute código, cargue algo de fuera ni se guarde: la dirección lleva el código. */
function reply(res: ServerResponse, status: number, html: string): void {
	res.writeHead(status, {
		'Content-Type': 'text/html; charset=utf-8',
		'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
		'Referrer-Policy': 'no-referrer',
		'Cache-Control': 'no-store',
		Connection: 'close',
	}).end(html);
}
