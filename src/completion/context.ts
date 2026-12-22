// Ventana de contexto alrededor del cursor: respeta los ajustes inkfill.context.*, un tope de caracteres y, en Local,
// lo que cabe en el modelo. Funciones puras: sin vscode.

/** Límites de los ajustes inkfill.context.*: deben coincidir con los de package.json. */
export const LINES_BEFORE = { default: 150, min: 10, max: 1000 };
export const LINES_AFTER = { default: 50, min: 0, max: 500 };
/** Tope interno de caracteres: protege de archivos minificados y, con código normal, cabe en el modelo local con margen. */
export const MAX_PREFIX_CHARS = 6000;
export const MAX_SUFFIX_CHARS = 2000;

/** Ajusta un valor de la configuración a su rango; si no es un número válido, usa el valor por defecto. */
export function clampSetting(value: unknown, limits: { default: number; min: number; max: number }): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return limits.default;
	}
	return Math.min(limits.max, Math.max(limits.min, Math.floor(value)));
}

/** Primera y última línea de la ventana: linesBefore líneas antes del cursor y linesAfter después. */
export function lineWindow(
	cursorLine: number,
	lineCount: number,
	linesBefore: number,
	linesAfter: number,
): { startLine: number; endLine: number } {
	return {
		startLine: Math.max(0, cursorLine - linesBefore),
		endLine: Math.min(lineCount - 1, cursorLine + linesAfter),
	};
}

/** Recorta el prefijo por el principio (lo lejano al cursor) y, si puede, empieza en una línea completa. */
export function clampPrefix(prefix: string, maxChars: number): string {
	if (prefix.length <= maxChars) {
		return prefix;
	}
	const cut = prefix.slice(prefix.length - maxChars);
	const firstBreak = cut.indexOf('\n');
	const rest = cut.slice(firstBreak + 1);
	return firstBreak === -1 || rest === '' ? cut : rest;
}

/** Recorta el sufijo por el final (lo lejano al cursor) y, si puede, termina en una línea completa. */
export function clampSuffix(suffix: string, maxChars: number): string {
	if (suffix.length <= maxChars) {
		return suffix;
	}
	const cut = suffix.slice(0, maxChars);
	const lastBreak = cut.lastIndexOf('\n');
	return lastBreak <= 0 ? cut : cut.slice(0, lastBreak);
}

/** Una palabra más larga que esto no es una palabra, sino datos (base64, hexadecimal), y gasta más. */
const LONG_WORD = 40;

/** Tokens que gasta más o menos un carácter en Qwen2.5-Coder, medido con código, prosa y datos. */
function tokensOf(code: number, wordLength: number): number {
	if (code > 127) {
		return 0.7;
	}
	const char = String.fromCharCode(code);
	if (/\d/.test(char)) {
		return 1;
	}
	if (/[A-Za-z]/.test(char)) {
		return wordLength > LONG_WORD ? 0.75 : 0.25;
	}
	return /\s/.test(char) ? 0.1 : 0.6;
}

/** Cuántos caracteres caben en `maxTokens` empezando por un extremo, y cuántos tokens gastan. */
function measure(text: string, from: 'start' | 'end', maxTokens = Infinity): { chars: number; tokens: number } {
	let tokens = 0;
	let wordLength = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(from === 'start' ? i : text.length - 1 - i);
		wordLength = /\w/.test(String.fromCharCode(code)) ? wordLength + 1 : 0;
		const next = tokens + tokensOf(code, wordLength);
		if (next > maxTokens) {
			return { chars: i, tokens };
		}
		tokens = next;
	}
	return { chars: text.length, tokens };
}

/** El código que recibe un modelo local: fragmentos de otros archivos, antes y después del cursor. */
export interface LocalContext {
	otherFiles: string;
	prefix: string;
	suffix: string;
}

/**
 * Recorta el contexto para que quepa en `maxTokens`. El código normal cabe siempre; las tablas de números o el
 * chino, no, y entonces Ollama lo cortaría por la mitad sin avisar. Primero se quitan fragmentos de otros archivos,
 * empezando por los menos relacionados, y después lo más lejano al cursor; el código de después se queda como mucho
 * con la cuarta parte.
 */
export function fitContext({ otherFiles, prefix, suffix }: LocalContext, maxTokens: number): LocalContext {
	const size = measure(prefix, 'end').tokens + measure(suffix, 'start').tokens;
	if (size <= maxTokens) {
		// Cada fragmento termina en una línea vacía y el más relacionado es el último.
		const fragments = otherFiles.split(/(?<=\n\n)/);
		while (size + measure(fragments.join(''), 'end').tokens > maxTokens) {
			fragments.shift();
		}
		return { otherFiles: fragments.join(''), prefix, suffix };
	}
	const after = clampSuffix(suffix, measure(suffix, 'start', maxTokens / 4).chars);
	const room = maxTokens - measure(after, 'start').tokens;
	return { otherFiles: '', prefix: clampPrefix(prefix, measure(prefix, 'end', room).chars), suffix: after };
}
