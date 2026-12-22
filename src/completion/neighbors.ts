// Contexto de otros archivos abiertos, solo para el modelo local: elige los fragmentos que más tienen que ver
// con el código del cursor y los escribe como comentarios, para ponerlos delante del archivo. Funciones puras: sin vscode.

/** Tope de caracteres de los fragmentos ya escritos: junto con el código del cursor, cabe en el contexto del modelo. */
export const MAX_OTHER_CHARS = 3000;
/**
 * Un fragmento termina en la primera línea en blanco a partir del mínimo, o al llegar al máximo. Son cortos para que
 * quepan más definiciones: basta con el principio de una función para saber cómo se llama y qué recibe.
 */
const MIN_CHUNK_LINES = 6;
const MAX_CHUNK_LINES = 8;
/** Caracteres alrededor del cursor en los que se buscan nombres. */
const NEAR_BEFORE = 1500;
const NEAR_AFTER = 500;
/** Un fragmento que define un nombre dice mucho más que uno que solo lo usa. */
const DEFINITION_WEIGHT = 20;

/** Palabras de los propios lenguajes: que dos archivos las compartan no dice nada. */
const KEYWORDS = new Set(`
	abstract and any async await bool boolean break case catch char class const constructor continue def default delete
	double elif else end enum except export extends false final finally float for foreach from func function get if impl
	implements import int interface let long match module mut namespace new nil none None not null number object package
	pass private protected pub public raise readonly return self set static string String struct super switch this throw
	throws trait true True False try type typeof undefined unknown using val var void when while with yield
`.trim().split(/\s+/));

/** Un archivo abierto en otra pestaña. */
export interface OpenFile {
	/** Ruta dentro del proyecto. */
	path: string;
	text: string;
}

/** Líneas que se puede mover el cursor sin que se elijan otros fragmentos. */
const STABLE_LINES = 5;

/**
 * Recuerda el último texto elegido mientras se escribe en el mismo sitio. Si cambiara con cada tecla, el modelo
 * tendría que volver a leerlo todo: va delante del código, y Ollama solo reutiliza el principio que no cambió.
 */
export class StableText {
	private last: { key: string; line: number; text: string } | undefined;

	/** `key` identifica el archivo y lo que hay abierto; `choose` solo se llama si hay que elegir de nuevo. */
	get(key: string, line: number, choose: () => string): string {
		if (this.last?.key !== key || Math.abs(line - this.last.line) > STABLE_LINES) {
			this.last = { key, line, text: choose() };
		}
		return this.last.text;
	}
}

interface Fragment {
	path: string;
	lines: string[];
	/** Nombres que aparecen y, de ellos, los que se definen aquí. */
	names: Set<string>;
	defined: Set<string>;
}

/** Lenguajes que se pueden mezclar: comparten código y forma de escribir los comentarios. */
const FAMILIES: Readonly<Record<string, string>> = {
	javascript: 'js', javascriptreact: 'js', typescript: 'js', typescriptreact: 'js', c: 'c', cpp: 'c',
};

/** Cómo empieza un comentario de línea. En los lenguajes que no están aquí no se añaden fragmentos. */
const COMMENT: Readonly<Record<string, string>> = {
	...Object.fromEntries([
		'javascript', 'javascriptreact', 'typescript', 'typescriptreact', 'c', 'cpp', 'csharp', 'java', 'go', 'rust',
		'kotlin', 'swift', 'dart', 'scala', 'php', 'groovy', 'fsharp',
	].map((language) => [language, '//'])),
	...Object.fromEntries(['python', 'ruby', 'shellscript', 'perl', 'r', 'julia', 'elixir', 'powershell'].map((language) => [language, '#'])),
	lua: '--', sql: '--', haskell: '--',
};

/** Sabe escribir fragmentos en ese lenguaje. */
export function supportsLanguage(languageId: string): boolean {
	return COMMENT[languageId] !== undefined;
}

/** Los archivos de un lenguaje sirven de contexto para los del otro. */
export function sameFamily(a: string, b: string): boolean {
	return (FAMILIES[a] ?? a) === (FAMILIES[b] ?? b);
}

/**
 * Escribe los fragmentos de otros archivos que más nombres comparten con el código del cursor, como comentarios.
 * El más relacionado queda al final, junto al código. Devuelve un texto vacío si ninguno tiene que ver.
 */
export function describeOtherFiles(
	prefix: string,
	suffix: string,
	languageId: string,
	files: readonly OpenFile[],
	maxChars: number = MAX_OTHER_CHARS,
): string {
	const comment = COMMENT[languageId];
	if (comment === undefined) {
		return '';
	}
	const fragments = files.flatMap(({ path, text }) => split(path, text));
	const near = namesIn(prefix.slice(-NEAR_BEFORE) + suffix.slice(0, NEAR_AFTER));
	const picked: string[] = [];
	let size = 0;
	for (const fragment of rank(fragments, near)) {
		const text = [`File: ${fragment.path}`, ...fragment.lines].map((line) => `${comment} ${line}`.trimEnd()).join('\n') + '\n\n';
		if (size + text.length <= maxChars) {
			picked.unshift(text);
			size += text.length;
		}
	}
	return picked.join('');
}

/** Ordena los fragmentos por los nombres que comparten con `near`; deja fuera los que no comparten ninguno que diga algo. */
function rank(fragments: Fragment[], near: Set<string>): Fragment[] {
	// Un nombre que sale en muchos fragmentos ("const", "return") no dice nada; uno raro, mucho.
	const seenIn = new Map<string, number>();
	for (const name of fragments.flatMap(({ names }) => [...names])) {
		seenIn.set(name, (seenIn.get(name) ?? 0) + 1);
	}
	const score = ({ names, defined, lines }: Fragment): number => {
		let sum = 0;
		for (const name of names) {
			if (near.has(name)) {
				sum += Math.log(fragments.length / (seenIn.get(name) ?? 1)) * (defined.has(name) ? DEFINITION_WEIGHT : 1);
			}
		}
		// Sin esto ganarían siempre los fragmentos más largos.
		return sum / Math.sqrt(lines.length);
	};
	return fragments
		.map((fragment) => ({ fragment, value: score(fragment) }))
		.filter(({ value }) => value > 0)
		.sort((a, b) => b.value - a.value)
		.map(({ fragment }) => fragment);
}

/** Divide un archivo en fragmentos, sin las líneas de importación: repiten nombres sin decir qué son. */
function split(path: string, text: string): Fragment[] {
	const fragments: Fragment[] = [];
	let lines: string[] = [];
	const close = (): void => {
		if (lines.some((line) => line.trim() !== '')) {
			const code = lines.join('\n').trimEnd();
			fragments.push({ path, lines: code.split('\n'), names: namesIn(code), defined: definedIn(code) });
		}
		lines = [];
	};
	for (const line of text.split(/\r?\n/)) {
		if (/^\s*(import\b|from\s+\S+\s+import\b|export\s.*\bfrom\s+['"]|\}\s*from\s+['"]|#\s*include\b|using\s+[\w.]+;)/.test(line)) {
			continue;
		}
		if (line.trim() === '') {
			if (lines.length >= MIN_CHUNK_LINES) {
				close();
				continue;
			}
			if (lines.length === 0) {
				continue;
			}
		}
		lines.push(line);
		if (lines.length >= MAX_CHUNK_LINES) {
			close();
		}
	}
	close();
	return fragments;
}

/** Nombres de tres letras o más, sin las palabras del lenguaje. */
function namesIn(code: string): Set<string> {
	return new Set((code.match(/[A-Za-z_$][\w$]{2,}/g) ?? []).filter((name) => !KEYWORDS.has(name)));
}

/** Nombres que se definen, por la palabra que llevan delante en los lenguajes más comunes. */
function definedIn(code: string): Set<string> {
	const pattern = /\b(?:function|class|interface|type|enum|const|let|var|def|fn|func|struct|trait|record|object|module)\s+([A-Za-z_$][\w$]{2,})/g;
	return new Set([...code.matchAll(pattern)].map((match) => match[1]));
}
