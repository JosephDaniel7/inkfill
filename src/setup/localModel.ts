// Modelo local en uso: lo elige según el equipo y el ajuste Rápido/Calidad, lo carga y, al cambiar,
// libera el anterior. Solo habla con Ollama, a través de su backend. No importa vscode.

import type { OllamaBackend } from '../backends/ollama';
import { MODEL_GPU, recommendModels } from './hardware';
import type { Hardware, LocalModel, Recommendation } from './hardware';

/** Ajuste inkfill.local.quality. */
export type Quality = 'fast' | 'quality';

/** Lo que pasa con el modelo, para que la interfaz lo muestre. */
export type LocalModelEvent =
	| { kind: 'loading'; model: LocalModel }
	/** `fitsInGpu` es undefined si el equipo no tiene una gráfica compatible o Ollama no lo dice. */
	| { kind: 'ready'; model: LocalModel; ms: number; fitsInGpu: boolean | undefined }
	| { kind: 'failed'; model: LocalModel; err: unknown }
	/** El ajuste pide Calidad, pero ese modelo no está descargado: se usa el rápido. */
	| { kind: 'missing'; model: LocalModel }
	/** El ajuste pide Calidad, pero falta aceptar la licencia de ese modelo: se usa el rápido. */
	| { kind: 'license'; model: LocalModel };

export interface LocalModelOptions {
	ollama: Pick<OllamaBackend, 'hasModel' | 'preload' | 'unload' | 'fitsInGpu'>;
	detect: () => Promise<Hardware>;
	/** Inkfill está activado. Si no, no se carga ningún modelo. */
	enabled: () => boolean;
	/** Lee el ajuste en cada cambio. */
	quality: () => Quality;
	/** El usuario aceptó la licencia del modelo, o no hace falta. */
	licenseAccepted: (model: LocalModel) => boolean;
	onEvent: (event: LocalModelEvent) => void;
	/** Se aborta cuando la extensión se cierra. */
	lifetime: AbortSignal;
}

/** Tiempo máximo para saber si un modelo está descargado: las sugerencias esperan esta respuesta al arrancar. */
const LOOKUP_TIMEOUT_MS = 3000;

export class LocalModelManager {
	private readonly options: LocalModelOptions;
	private models: Recommendation = { fast: MODEL_GPU };
	private current: LocalModel = MODEL_GPU;
	private hasGpu = false;
	private loaded = false;
	/** Los cambios van de uno en uno: dos seguidos no se pisan. */
	private queue: Promise<void> = Promise.resolve();

	constructor(options: LocalModelOptions) {
		this.options = options;
	}

	/** Modelo con el que se piden las sugerencias. */
	get active(): LocalModel {
		return this.current;
	}

	/** Modelos recomendados para este equipo. */
	get recommendation(): Recommendation {
		return this.models;
	}

	/** La última carga del modelo en uso terminó bien. */
	get isReady(): boolean {
		return this.loaded;
	}

	/** Detecta el equipo y elige el modelo. Devuelve el control en cuanto lo sabe: la carga sigue aparte. */
	async start(): Promise<void> {
		const chosen = this.options.detect().then(async (hardware) => {
			this.hasGpu = hardware.gpu !== undefined || hardware.appleSilicon;
			this.models = recommendModels(hardware);
			this.current = this.options.enabled() ? await this.choose() : this.models.fast;
		});
		this.queue = chosen.then(() => (this.options.enabled() ? this.load() : undefined));
		await chosen;
	}

	/**
	 * Aplica el ajuste actual. Si el modelo cambia, libera el anterior y carga el nuevo; si es el mismo,
	 * solo lo carga si la vez anterior falló (por ejemplo, porque faltaba descargarlo). Con `reload` lo carga
	 * siempre: Ollama pudo reiniciarse y olvidarlo; si aún lo tiene en memoria, es inmediato. Con Inkfill
	 * desactivado, solo libera el modelo. Nunca falla.
	 */
	refresh(reload = false): Promise<void> {
		const change = async (): Promise<void> => {
			if (!this.options.enabled()) {
				this.loaded = false;
				await this.release(this.current);
				return;
			}
			const next = await this.choose();
			const previous = this.current;
			if (next.name === previous.name) {
				if (reload || !this.loaded) {
					await this.load();
				}
				return;
			}
			this.current = next;
			await this.release(previous);
			await this.load();
		};
		this.queue = this.queue.then(change, change);
		return this.queue;
	}

	/** Dice si falta descargar un modelo. Si Ollama no responde, no se sabe: devuelve false. */
	async isMissing(model: LocalModel): Promise<boolean> {
		try {
			const signal = AbortSignal.any([this.options.lifetime, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)]);
			return !(await this.options.ollama.hasModel(model.name, signal));
		} catch {
			return false;
		}
	}

	/** El modelo que corresponde al ajuste y al equipo. */
	private async choose(): Promise<LocalModel> {
		const { fast, quality } = this.models;
		if (quality === undefined || this.options.quality() !== 'quality') {
			return fast;
		}
		if (await this.isMissing(quality)) {
			this.options.onEvent({ kind: 'missing', model: quality });
			return fast;
		}
		if (!this.options.licenseAccepted(quality)) {
			this.options.onEvent({ kind: 'license', model: quality });
			return fast;
		}
		return quality;
	}

	/** Saca un modelo de la memoria. Si no se puede, no pasa nada: Ollama lo libera solo tras un rato sin uso. */
	private async release({ name }: LocalModel): Promise<void> {
		try {
			await this.options.ollama.unload(name, this.options.lifetime);
		} catch {
			// Ollama no responde o no tiene ese modelo.
		}
	}

	private async load(): Promise<void> {
		const { ollama, lifetime, onEvent } = this.options;
		const model = this.current;
		this.loaded = false;
		if (lifetime.aborted) {
			return;
		}
		onEvent({ kind: 'loading', model });
		const started = performance.now();
		try {
			await ollama.preload(lifetime);
			const ms = Math.round(performance.now() - started);
			const fitsInGpu = this.hasGpu ? await ollama.fitsInGpu(model.name, lifetime) : undefined;
			this.loaded = true;
			onEvent({ kind: 'ready', model, ms, fitsInGpu });
		} catch (err) {
			if (!lifetime.aborted) {
				onEvent({ kind: 'failed', model, err });
			}
		}
	}
}
