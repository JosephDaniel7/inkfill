// Dirección de Ollama (ajuste inkfill.local.endpoint): la valida y dice si es este equipo u otro, porque de
// eso depende qué código se le puede enviar. Funciones puras: sin vscode y sin red.

export interface Endpoint {
	/** Dirección base, sin barra al final. */
	url: string;
	/** Nombre o IP del equipo, sin el puerto. */
	host: string;
	/** Es otro equipo: el código que se le envía sale de este. */
	remote: boolean;
	/** Usa https: el código viaja cifrado. */
	encrypted: boolean;
}

/** Puerto de Ollama si la dirección no lo dice. */
const DEFAULT_PORT = '11434';

export const DEFAULT_ENDPOINT: Endpoint = {
	url: `http://localhost:${DEFAULT_PORT}`, host: 'localhost', remote: false, encrypted: false,
};

/**
 * Lee la dirección del ajuste; vacía es la de por defecto. Admite que falte "http://", como en
 * "192.168.1.20:11434". Devuelve undefined si no es válida o si lleva usuario y contraseña, que no deben
 * guardarse en los ajustes.
 */
export function parseEndpoint(value: unknown): Endpoint | undefined {
	const text = typeof value === 'string' ? value.trim() : value ?? '';
	if (text === '') {
		return DEFAULT_ENDPOINT;
	}
	if (typeof text !== 'string') {
		return undefined;
	}
	const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
	let url: URL;
	try {
		url = new URL(hasScheme ? text : `http://${text}`);
	} catch {
		return undefined;
	}
	const { protocol, username, password, search, hash, hostname } = url;
	if ((protocol !== 'http:' && protocol !== 'https:') || [username, password, search, hash].some((part) => part !== '')) {
		return undefined;
	}
	if (!hasScheme && !/^[^/]*:\d+(\/|$)/.test(text)) {
		url.port = DEFAULT_PORT;
	}
	return {
		url: url.origin + url.pathname.replace(/\/+$/, ''),
		host: hostname,
		remote: !isThisComputer(hostname),
		encrypted: protocol === 'https:',
	};
}

/** Direcciones que nunca salen del equipo. `URL` ya las normaliza: "127.1" llega como "127.0.0.1". */
function isThisComputer(hostname: string): boolean {
	return hostname === 'localhost' || hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(hostname);
}
