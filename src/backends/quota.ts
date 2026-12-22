// Cuánto se ha gastado hoy de la cuota gratuita de cada proveedor de nube. OpenRouter lo dice; en Cloudflare se
// calcula con los tokens de cada respuesta y en Gemini se cuentan las peticiones, porque no hay cómo consultarlo.
// Nunca guarda ni envía código. No importa vscode.

import { OPENROUTER_BASE_URL } from './openrouter';
import type { Meter } from './openaiCompatible';
import type { ProviderId } from './providers';

/**
 * Cuota gratuita de Cloudflare, en "neuronas", y lo que gasta el modelo por cada millón de tokens. Revisado el
 * 2026-12-22 en https://developers.cloudflare.com/workers-ai/platform/pricing/
 */
const DAILY_NEURONS = 10_000;
const NEURONS_PER_MILLION = { input: 9091, output: 27_273 };
/** Tiempo máximo para que OpenRouter responda: es un dato accesorio y no debe hacer esperar. */
const REFRESH_TIMEOUT_MS = 1500;

export type Quota =
	/** Solicitudes que quedan hoy, según el proveedor. */
	| { kind: 'remaining'; remaining: number; limit: number }
	/** Parte gastada hoy, de 0 a 100. Es un cálculo con lo que se pidió desde este equipo. */
	| { kind: 'percent'; percent: number }
	/** Peticiones hechas hoy desde este equipo; el proveedor no dice cuántas permite. */
	| { kind: 'requests'; count: number };

/** Dónde se guardan las cuentas. Es la parte que se usa del almacenamiento de VS Code. */
export interface QuotaStorage {
	get(key: string): unknown;
	update(key: string, value: unknown): PromiseLike<void>;
}

export interface QuotaOptions {
	storage: QuotaStorage;
	/** Lee la key de OpenRouter; undefined si no hay. */
	getOpenRouterKey: () => Promise<string | undefined>;
	/** Se llama cuando cambia la cuota de un proveedor. */
	onChange: () => void;
	/** Se aborta cuando la extensión se cierra. */
	lifetime: AbortSignal;
	fetchFn?: typeof fetch;
	now?: () => number;
}

/** Lo gastado en un día: neuronas en Cloudflare, peticiones en Gemini. */
interface DayCount {
	day: string;
	amount: number;
}

/** Zona horaria en la que cada proveedor empieza un día nuevo. */
const TIME_ZONES: Readonly<Record<ProviderId, string>> = {
	cloudflare: 'UTC', gemini: 'America/Los_Angeles', openrouter: 'UTC',
};

export class QuotaTracker {
	private readonly options: QuotaOptions;
	/** Lo último que dijo OpenRouter y de qué día es. */
	private openRouter: { day: string; quota: Quota } | undefined;

	constructor(options: QuotaOptions) {
		this.options = options;
	}

	/** Lo que recibe el backend de un proveedor para informar de cada petición. */
	meter(provider: ProviderId): Meter {
		const nothing = (): void => {};
		switch (provider) {
			case 'cloudflare':
				return { request: nothing, tokens: (input, output) => this.add(provider, neurons(input, output)) };
			case 'gemini':
				return { request: () => this.add(provider, 1), tokens: nothing };
			case 'openrouter':
				return { request: () => void this.refresh(provider), tokens: nothing };
		}
	}

	/** Lo que se sabe ahora, sin usar la red; undefined si no se sabe nada de hoy. */
	get(provider: ProviderId): Quota | undefined {
		switch (provider) {
			case 'cloudflare':
				return { kind: 'percent', percent: Math.min(100, (this.today(provider) / DAILY_NEURONS) * 100) };
			case 'gemini':
				return { kind: 'requests', count: this.today(provider) };
			case 'openrouter':
				return this.openRouter?.day === this.dayOf(provider) ? this.openRouter.quota : undefined;
		}
	}

	/**
	 * Pregunta la cuota a OpenRouter (GET /api/v1/key). Solo envía la key, nada de código. Con los demás proveedores
	 * no hace nada. Nunca falla: si no se puede saber, queda lo último que dijo hoy.
	 */
	async refresh(provider: ProviderId): Promise<void> {
		if (provider !== 'openrouter') {
			return;
		}
		const day = this.dayOf(provider);
		const quota = await this.askOpenRouter().catch(() => undefined);
		if (quota !== undefined) {
			this.openRouter = { day, quota };
		}
		this.options.onChange();
	}

	/** Olvida lo que dijo un proveedor: con otra key ya no vale. Lo que se cuenta en este equipo se conserva. */
	forget(provider: ProviderId): void {
		if (provider === 'openrouter') {
			this.openRouter = undefined;
		}
	}

	private async askOpenRouter(): Promise<Quota | undefined> {
		const { getOpenRouterKey, lifetime, fetchFn = fetch } = this.options;
		const key = await getOpenRouterKey();
		if (key === undefined) {
			return undefined;
		}
		const res = await fetchFn(`${OPENROUTER_BASE_URL}/key`, {
			headers: { Authorization: `Bearer ${key}` },
			signal: AbortSignal.any([lifetime, AbortSignal.timeout(REFRESH_TIMEOUT_MS)]),
			redirect: 'manual',
		});
		if (!res.ok) {
			return undefined;
		}
		const body = (await res.json()) as { data?: { free_model_daily_requests?: { remaining?: unknown; limit?: unknown } | null } } | null;
		const { remaining, limit } = body?.data?.free_model_daily_requests ?? {};
		return isCount(remaining) && isCount(limit) ? { kind: 'remaining', remaining, limit } : undefined;
	}

	private add(provider: ProviderId, amount: number): void {
		const count: DayCount = { day: this.dayOf(provider), amount: this.today(provider) + amount };
		void this.options.storage.update(storageKey(provider), count);
		this.options.onChange();
	}

	/** Lo gastado hoy; 0 si lo guardado es de otro día o no se entiende. */
	private today(provider: ProviderId): number {
		const saved = this.options.storage.get(storageKey(provider)) as Partial<DayCount> | null | undefined;
		return saved?.day === this.dayOf(provider) && isCount(saved.amount) ? saved.amount : 0;
	}

	/** El día de hoy para un proveedor, por ejemplo "2026-12-22". */
	private dayOf(provider: ProviderId): string {
		const now = this.options.now?.() ?? Date.now();
		return new Intl.DateTimeFormat('en-CA', {
			timeZone: TIME_ZONES[provider], year: 'numeric', month: '2-digit', day: '2-digit',
		}).format(now);
	}
}

/** Neuronas que gasta una petición a Cloudflare. */
function neurons(input: number, output: number): number {
	return (input * NEURONS_PER_MILLION.input + output * NEURONS_PER_MILLION.output) / 1e6;
}

function storageKey(provider: ProviderId): string {
	return `usage.${provider}`;
}

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
