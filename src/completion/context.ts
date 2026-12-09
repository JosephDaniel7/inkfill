// Ventana de contexto alrededor del cursor: respeta los ajustes inkfill.context.* y un tope de caracteres. Funciones puras: sin vscode.

/** Límites de los ajustes inkfill.context.*: deben coincidir con los de package.json. */
export const LINES_BEFORE = { default: 150, min: 10, max: 1000 };
export const LINES_AFTER = { default: 50, min: 0, max: 500 };
/** Tope interno de caracteres: cabe en num_ctx 4096 con margen y protege de archivos minificados. */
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
