// Post-procesado básico de la respuesta del modelo (PLAN.md §5.2). Función pura: sin vscode.
// Se comparte con el modo nube (F2), donde los modelos de chat a veces envuelven el código en bloques.

/** Línea que abre o cierra un bloque de código: tres comillas invertidas, con o sin sangría. */
const FENCE = /^\s*```/;

/**
 * Limpia la sugerencia antes de mostrarla. Devuelve '' si no queda nada útil.
 * @param completion texto que devolvió el modelo
 * @param suffix código después del cursor
 * @param languageId lenguaje del documento; en Markdown los bloques de código son contenido
 */
export function postprocess(completion: string, suffix: string, languageId: string): string {
	let text = languageId === 'markdown' ? completion : extractCodeBlock(completion);
	text = cutAtDoubleBlankLine(text).trimEnd();
	text = removeSuffixOverlap(text, suffix).trimEnd();
	return text.trim() === '' ? '' : text;
}

/** Si hay un bloque de código, se queda solo con su contenido (sin el texto de antes ni de después). */
function extractCodeBlock(text: string): string {
	const lines = text.split('\n');
	const start = lines.findIndex((line) => FENCE.test(line));
	if (start === -1) {
		return text;
	}
	const end = lines.findIndex((line, i) => i > start && FENCE.test(line));
	return lines.slice(start + 1, end === -1 ? undefined : end).join('\n');
}

/** Corta en la primera doble línea vacía. La primera "línea" es el resto de la del cursor: no cuenta. */
function cutAtDoubleBlankLine(text: string): string {
	const lines = text.split('\n');
	for (let i = 1; i < lines.length - 1; i++) {
		if (lines[i].trim() === '' && lines[i + 1].trim() === '') {
			return lines.slice(0, i).join('\n');
		}
	}
	return text;
}

/** Quita del final lo que repite el inicio del sufijo: el resto de la línea del cursor o la línea siguiente. */
function removeSuffixOverlap(text: string, suffix: string): string {
	const suffixLines = suffix.split('\n');
	// Resto de la línea del cursor: "a, b);" antes de ");" queda en "a, b".
	// Solo si la parte repetida tiene algún signo, para no recortar identificadores por coincidencia.
	const rest = suffixLines[0].trim();
	for (let k = rest.length; k > 0; k--) {
		const overlap = rest.slice(0, k);
		if (/[^\w\s]/.test(overlap) && text.endsWith(overlap)) {
			return text.slice(0, -k);
		}
	}
	// Línea siguiente no vacía, con su sangría exacta: "return a + b;\n}" antes de "\n}" queda en "return a + b;".
	const next = suffixLines.slice(1).map((line) => line.trimEnd()).find((line) => line !== '');
	const lastBreak = text.lastIndexOf('\n');
	if (next !== undefined && lastBreak !== -1 && text.slice(lastBreak + 1) === next) {
		return text.slice(0, lastBreak);
	}
	return text;
}
