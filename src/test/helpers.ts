// Ayudantes compartidos por las pruebas: un fetch falso y la comprobación de errores de nube.
// No termina en .test.ts, así que no se ejecuta por sí solo.

import assert from 'node:assert/strict';
import { CloudError } from '../backends/openaiCompatible';

export interface FetchCall {
	url: string;
	init: RequestInit;
}

/** fetch falso: guarda cada llamada y responde con la función dada. */
export function fakeFetch(respond: (call: FetchCall) => Promise<Response>): { fn: typeof fetch; calls: FetchCall[] } {
	const calls: FetchCall[] = [];
	const fn = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const call = { url: String(url), init: init ?? {} };
		calls.push(call);
		return respond(call);
	};
	return { fn: fn as typeof fetch, calls };
}

/** fetch falso que nunca responde: solo termina cuando se aborta la petición. */
export function hangingFetch(): { fn: typeof fetch; calls: FetchCall[] } {
	return fakeFetch(({ init }) => new Promise<Response>((_resolve, reject) => {
		const signal = init.signal as AbortSignal;
		if (signal.aborted) {
			reject(signal.reason);
			return;
		}
		signal.addEventListener('abort', () => reject(signal.reason));
	}));
}

/** Respuesta JSON con el código y los encabezados dados. */
export function json(status: number, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers }));
}

/** Comprueba que la promesa falle con un CloudError del tipo dado y lo devuelve. */
export async function rejectsWith(promise: Promise<unknown>, kind: string): Promise<CloudError> {
	try {
		await promise;
	} catch (err) {
		assert.ok(err instanceof CloudError, `se esperaba CloudError y llegó ${String(err)}`);
		assert.equal(err.kind, kind);
		return err;
	}
	assert.fail('se esperaba un error');
}
