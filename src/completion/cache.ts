// Caché de sugerencias, solo en memoria. Evita pedir otra vez lo que ya se generó: al volver
// al mismo sitio o mientras el usuario teclea justo lo que dice la sugerencia. Sin vscode.

/** Sugerencias guardadas como máximo; al pasarse, sale la que lleva más tiempo sin usarse (LRU). */
export const MAX_ENTRIES = 100;

/**
 * Caracteres antes del cursor que se comparan. No se compara el prefijo entero porque, en archivos largos,
 * su principio se mueve al escribir. A cambio, un cambio más lejano que esto no invalida la sugerencia.
 */
export const PREFIX_TAIL_CHARS = 1000;

/** Dónde se pidió la sugerencia y con qué modelo. */
export interface CacheQuery {
	model: string;
	/** Código antes del cursor. */
	prefix: string;
	/** Código después del cursor. */
	suffix: string;
}

interface Entry {
	model: string;
	prefixTail: string;
	suffix: string;
	text: string;
}

export class SuggestionCache {
	private readonly maxEntries: number;
	/** De la que lleva más tiempo sin usarse a la más reciente. */
	private entries: Entry[] = [];

	constructor(maxEntries: number = MAX_ENTRIES) {
		this.maxEntries = maxEntries;
	}

	/** Guarda una sugerencia; si ya había una para el mismo sitio, la reemplaza. Las vacías no se guardan. */
	set({ model, prefix, suffix }: CacheQuery, text: string): void {
		if (text === '') {
			return;
		}
		const prefixTail = tail(prefix);
		this.entries = this.entries.filter(
			(entry) => entry.model !== model || entry.prefixTail !== prefixTail || entry.suffix !== suffix,
		);
		this.entries.push({ model, prefixTail, suffix, text });
		if (this.entries.length > this.maxEntries) {
			this.entries.shift();
		}
	}

	/**
	 * Busca una sugerencia para este sitio. Si el usuario ya tecleó el principio de una, devuelve lo que falta.
	 * Entre varias posibles, gana la que se pidió más cerca del cursor.
	 */
	get({ model, prefix, suffix }: CacheQuery): string | undefined {
		let best: Entry | undefined;
		let bestTyped = Infinity;
		for (const entry of this.entries) {
			if (entry.model !== model || entry.suffix !== suffix) {
				continue;
			}
			const typed = typedChars(entry, prefix);
			if (typed !== undefined && typed < bestTyped) {
				best = entry;
				bestTyped = typed;
			}
		}
		if (best === undefined) {
			return undefined;
		}
		// Pasa al final: es la usada más recientemente.
		const used = best;
		this.entries = this.entries.filter((entry) => entry !== used);
		this.entries.push(used);
		return used.text.slice(bestTyped);
	}

	/** Olvida todas las sugerencias. */
	clear(): void {
		this.entries = [];
	}
}

/** Final del prefijo, que es la parte que se compara. */
function tail(prefix: string): string {
	return prefix.slice(-PREFIX_TAIL_CHARS);
}

/**
 * Cuántos caracteres de la sugerencia ya están escritos en `prefix`: 0 si el cursor sigue donde se pidió.
 * Devuelve undefined si lo escrito no coincide con ella o si ya no le falta nada.
 */
function typedChars(entry: Entry, prefix: string): number | undefined {
	for (let typed = 0; typed < entry.text.length && typed <= prefix.length; typed++) {
		const askedAt = prefix.length - typed;
		if (prefix.endsWith(entry.text.slice(0, typed)) && tail(prefix.slice(0, askedAt)) === entry.prefixTail) {
			return typed;
		}
	}
	return undefined;
}
