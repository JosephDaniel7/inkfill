// Backend de Google Gemini: el cliente de chat genérico con el modelo gratuito y el reconocimiento
// de las keys rechazadas. Con la cuota gratuita, Google usa lo que recibe para mejorar sus modelos.
// Sin dependencias: solo fetch nativo. No importa vscode.

import { kindFromStatus, OpenAICompatibleBackend } from './openaiCompatible';
import type { CloudErrorKind, Meter, ServiceError } from './openaiCompatible';
import type { CompletionRequest } from './types';

/** URL base de la API de Gemini compatible con OpenAI. */
export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

/**
 * Modelo que se usa, revisado el 2026-12-21: es estable, tiene cuota gratuita y por defecto razona
 * lo mínimo. Va fijo para que nadie elija por error uno de pago.
 */
export const GEMINI_MODEL = 'gemini-3.5-flash-lite';

export interface GeminiOptions {
	/** Lee la key de SecretStorage; undefined si no hay. */
	getApiKey: () => Promise<string | undefined>;
	/** Lleva la cuenta de la cuota. */
	meter?: Meter;
	timeoutMs?: number;
	fetchFn?: typeof fetch;
}

export class GeminiBackend extends OpenAICompatibleBackend {
	constructor(options: GeminiOptions) {
		super({ id: 'gemini', baseUrl: GEMINI_BASE_URL, models: () => [GEMINI_MODEL], ...options });
	}

	/**
	 * Sin `temperature`: Google la está retirando y avisa de que puede pasar a ser un error.
	 * Tampoco se envía el nivel de razonamiento, porque el del modelo ya es el mínimo.
	 */
	protected override requestBody(req: CompletionRequest, models: string[]): Record<string, unknown> {
		const body = super.requestBody(req, models);
		delete body.temperature;
		return body;
	}

	/** Una key inválida o bloqueada puede llegar como 400 o 403: se reconoce por el mensaje. */
	protected override classify(status: number, error: ServiceError): CloudErrorKind {
		if ((status === 400 || status === 403) && /\bapi key\b/i.test(error.message)) {
			return 'unauthorized';
		}
		return kindFromStatus(status);
	}
}
