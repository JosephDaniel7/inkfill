// Backend de Cloudflare Workers AI: el cliente de chat genérico con el ID de cuenta en la URL,
// el razonamiento apagado y los códigos de error propios de Cloudflare.
// Sin dependencias: solo fetch nativo. No importa vscode.

import { CloudError, kindFromStatus, OpenAICompatibleBackend } from './openaiCompatible';
import type { CloudErrorKind, Meter, ServiceError } from './openaiCompatible';
import type { CompletionRequest } from './types';

/**
 * Modelo que se usa, revisado el 2026-12-21: entra en la cuota gratuita y permite apagar el
 * razonamiento. Va fijo para que nadie elija por error uno que exige plan de pago.
 */
export const CLOUDFLARE_MODEL = '@cf/google/gemma-4-26b-a4b-it';

/** Pausa cuando el modelo está saturado: corta, porque la capacidad suele volver pronto. */
export const CAPACITY_RETRY_MS = 15_000;

/** Códigos internos: https://developers.cloudflare.com/workers-ai/platform/errors/ */
const CODE_DAILY_QUOTA = 3036;
const CODE_NO_CAPACITY = 3040;
/** Token inválido o sin permiso para Workers AI; llega con HTTP 401 o 403. */
const CODE_AUTHENTICATION = 10000;
/** La cuenta de la URL no existe. */
const CODE_NO_ROUTE = 7003;

/** El ID de cuenta son 32 caracteres hexadecimales; cualquier otra cosa no debe llegar a la URL. */
export function isAccountId(value: string): boolean {
	return /^[0-9a-f]{32}$/i.test(value);
}

/** La próxima medianoche en hora universal (UTC), cuando se renueva la cuota diaria. */
export function nextUtcMidnight(now: number): number {
	const date = new Date(now);
	return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
}

export interface CloudflareOptions {
	/** Lee el token de SecretStorage; undefined si no hay. */
	getApiKey: () => Promise<string | undefined>;
	/** Lee el ID de cuenta de SecretStorage; undefined si no hay. */
	getAccountId: () => Promise<string | undefined>;
	/** Lleva la cuenta de la cuota. */
	meter?: Meter;
	timeoutMs?: number;
	fetchFn?: typeof fetch;
}

export class CloudflareBackend extends OpenAICompatibleBackend {
	private readonly getAccountId: () => Promise<string | undefined>;

	constructor({ getAccountId, ...options }: CloudflareOptions) {
		super({
			id: 'cloudflare',
			baseUrl: async () => baseUrlFor(await getAccountId()),
			models: () => [CLOUDFLARE_MODEL],
			...options,
		});
		this.getAccountId = getAccountId;
	}

	/** No usa la red: está disponible si hay un token y un ID de cuenta válido. */
	override async isAvailable(): Promise<boolean> {
		return isAccountId((await this.getAccountId()) ?? '') && super.isAvailable();
	}

	/**
	 * Apaga el razonamiento, que gastaría el máximo de tokens antes de responder, y pide que la
	 * petición falle al instante si no hay capacidad: esperar en una cola tarda más que usar Local.
	 */
	protected override requestBody(req: CompletionRequest, models: string[]): Record<string, unknown> {
		return {
			...super.requestBody(req, models),
			chat_template_kwargs: { enable_thinking: false },
			options: { rejectIfBusy: true },
		};
	}

	/** Reconoce los límites y los fallos de credenciales, sea cual sea el código HTTP. */
	protected override classify(status: number, error: ServiceError): CloudErrorKind {
		if (isDailyQuota(error) || isNoCapacity(error)) {
			return 'rate-limited';
		}
		if (error.code === CODE_AUTHENTICATION || error.code === CODE_NO_ROUTE) {
			return 'unauthorized';
		}
		return kindFromStatus(status);
	}

	/** Con la cuota diaria agotada, hasta que se renueva; si solo está saturado, unos segundos. */
	protected override retryAt(headers: Headers, now: number, error: ServiceError): number {
		if (isDailyQuota(error)) {
			return nextUtcMidnight(now);
		}
		if (isNoCapacity(error)) {
			return now + CAPACITY_RETRY_MS;
		}
		return super.retryAt(headers, now, error);
	}
}

/** URL base de la cuenta. Sin un ID válido lanza un error, así que no se envía nada. */
function baseUrlFor(accountId: string | undefined): string {
	if (accountId === undefined || !isAccountId(accountId)) {
		throw new CloudError('no-key', 'Missing or invalid account ID');
	}
	return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
}

// Se mira también el mensaje documentado, por si la respuesta no trae el código interno.

function isDailyQuota(error: ServiceError): boolean {
	return error.code === CODE_DAILY_QUOTA || /daily free allocation/i.test(error.message);
}

function isNoCapacity(error: ServiceError): boolean {
	return error.code === CODE_NO_CAPACITY || /capacity temporarily exceeded/i.test(error.message);
}
