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
}

/** Un backend sabe completar código. Todo acceso a la red vive en src/backends/. */
export interface Backend {
	/** Identificador, por ejemplo "ollama". */
	readonly id: string;
	readonly kind: 'local' | 'cloud';
	isAvailable(signal: AbortSignal): Promise<boolean>;
	complete(req: CompletionRequest, signal: AbortSignal): Promise<string>;
}
