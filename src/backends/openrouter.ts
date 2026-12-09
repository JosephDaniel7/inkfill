// Backend de OpenRouter: el cliente de chat genérico con la lista de modelos de respaldo,
// los encabezados de atribución y la detección del rechazo por política de datos.
// Sin dependencias: solo fetch nativo. No importa vscode.

import { kindFromStatus, OpenAICompatibleBackend } from './openaiCompatible';
import type { CloudErrorKind } from './openaiCompatible';
import type { CompletionRequest } from './types';

/** URL base de la API de OpenRouter. */
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
/** Configuración de privacidad de la cuenta, donde se permiten los proveedores que guardan datos. */
export const OPENROUTER_PRIVACY_URL = 'https://openrouter.ai/settings/privacy';

/**
 * Modelos gratuitos por defecto, probados el 2026-12-09: con el razonamiento apagado respondieron
 * en menos de 2 s. Deben coincidir con el valor por defecto de inkfill.cloud.models en package.json.
 * No se incluye openrouter/free: elige al azar y puede caer en un modelo lento.
 */
export const DEFAULT_CLOUD_MODELS = [
	'nvidia/nemotron-3.5-lightning:free',
	'nvidia/nemotron-3.5-super-vl:free',
	'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
];

/**
 * Lista de modelos a partir del ajuste inkfill.cloud.models: solo textos no vacíos y sin repetir.
 * Si no queda ninguno, usa la lista por defecto.
 */
export function cleanModelList(value: unknown): string[] {
	const models = Array.isArray(value)
		? value.filter((model): model is string => typeof model === 'string').map((model) => model.trim())
		: [];
	const unique = [...new Set(models.filter((model) => model !== ''))];
	return unique.length > 0 ? unique : [...DEFAULT_CLOUD_MODELS];
}

/** Encabezados opcionales que identifican a Inkfill en OpenRouter. No llevan datos del usuario. */
const ATTRIBUTION_HEADERS = {
	'HTTP-Referer': 'https://github.com/JosephDaniel7/inkfill',
	'X-OpenRouter-Title': 'Inkfill',
};

export interface OpenRouterOptions {
	/** Modelos en orden de preferencia (ajuste inkfill.cloud.models). */
	models: () => string[];
	/** Lee la key de SecretStorage; undefined si no hay. */
	getApiKey: () => Promise<string | undefined>;
	timeoutMs?: number;
	fetchFn?: typeof fetch;
}

export class OpenRouterBackend extends OpenAICompatibleBackend {
	constructor(options: OpenRouterOptions) {
		super({ id: 'openrouter', baseUrl: OPENROUTER_BASE_URL, headers: ATTRIBUTION_HEADERS, ...options });
	}

	/**
	 * OpenRouter recibe la lista entera en `models`: si un modelo falla, prueba el siguiente.
	 * Además se desactiva el razonamiento: con el máximo de tokens de una sugerencia, un modelo que
	 * piensa antes de responder lo gasta entero pensando y devuelve una respuesta vacía.
	 */
	protected override requestBody(req: CompletionRequest, models: string[]): Record<string, unknown> {
		const body = super.requestBody(req, models);
		delete body.model;
		body.models = models;
		body.reasoning = { effort: 'none' };
		return body;
	}

	/** Reconoce el rechazo por la configuración de privacidad de la cuenta. */
	protected override classify(status: number, message: string): CloudErrorKind {
		if ((status === 404 || status === 503) && /data policy/i.test(message)) {
			return 'data-policy';
		}
		return kindFromStatus(status);
	}
}
