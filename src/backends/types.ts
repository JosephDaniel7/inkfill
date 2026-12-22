// Contrato común de todos los backends (local y nube). No depende de VS Code.

/** Lo que el proveedor de sugerencias le pide a un backend. */
export interface CompletionRequest {
	/** Código antes del cursor. */
	prefix: string;
	/** Código después del cursor. */
	suffix: string;
	/** Lenguaje del documento, por ejemplo "typescript". */
	languageId: string;
	/** Máximo de tokens que puede generar el modelo. */
	maxTokens: number;
	/** Secuencias de parada; vacía si no hay. */
	stop: string[];
	/** Fragmentos de otros archivos abiertos, escritos como comentarios. Solo para Local: el router los quita antes de la nube. */
	otherFiles?: string;
	/** Este código no puede salir del equipo: ni a la nube ni a un Ollama que corra en otro. */
	keepHere?: boolean;
}

/** Lo que devuelve un backend: el texto sugerido y el modelo que lo generó. */
export interface Completion {
	text: string;
	/** Modelo que respondió; en la nube puede ser uno de respaldo. */
	model: string;
	/** true si el modelo se detuvo por el máximo de tokens: la última línea puede estar a medias. */
	truncated?: boolean;
}

/** Un backend sabe completar código. Todo acceso a la red vive en src/backends/. */
export interface Backend {
	/** Identificador, por ejemplo "ollama". */
	readonly id: string;
	readonly kind: 'local' | 'cloud';
	isAvailable(signal: AbortSignal): Promise<boolean>;
	complete(req: CompletionRequest, signal: AbortSignal): Promise<Completion>;
}
