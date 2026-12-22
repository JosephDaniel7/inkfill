// Modelo local en uso: el que el usuario eligió a mano o, si no, el que toca según el equipo y el ajuste
// Rápido/Calidad. Lo carga y, al cambiar, libera el anterior. Solo habla con Ollama, a través de su backend. No importa vscode.

import { sameModel } from '../backends/ollama';
import type { InstalledModel, OllamaBackend } from '../backends/ollama';
import { customModel, MODEL_GPU, recommendModels } from './hardware';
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
	| { kind: 'license'; model: LocalModel }
	/** El modelo elegido a mano no se puede usar: se usa el recomendado. */
	| { kind: 'custom-problem'; model: LocalModel; problem: CustomProblem };

/** Por qué no se puede usar un modelo elegido a mano: no está descargado, no rellena huecos o falta aceptar su licencia. */
export type CustomProblem = 'missing' | 'cannot-fill' | 'license';

export interface LocalModelOptions {
	ollama: Pick<OllamaBackend, 'hasModel' | 'listModels' | 'preload' | 'cancelLoad' | 'unload' | 'fitsInGpu'>;
	detect: () => Promise<Hardware>;
	/** Inkfill está activado. Si no, no se carga ningún modelo. */
	enabled: () => boolean;
	/** Los ajustes se leen en cada cambio. */
	quality: () => Quality;
	/** Nombre del modelo elegido a mano; vacío si lo elige Inkfill. */
	custom: () => string;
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
	/** Carga en curso; `cancelled` si se cortó porque ya no hace falta ese modelo. */
	private loading: { model: LocalModel; cancelled: boolean } | undefined;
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

	/** Este equipo tiene una gráfica compatible. */
	get usesGpu(): boolean {
		return this.hasGpu;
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
		void this.dropUnwantedLoad();
		this.queue = this.queue.then(change, change);
		return this.queue;
	}

	/**
	 * Ollama cambió de dirección: corta la carga en curso, que iba a la anterior, y carga el modelo en la nueva.
	 * El que estaba en la anterior sale solo de la memoria tras un rato sin uso.
	 */
	move(): Promise<void> {
		if (this.loading !== undefined) {
			this.loading.cancelled = true;
			this.options.ollama.cancelLoad();
		}
		return this.refresh(true);
	}

	/** Los modelos descargados; undefined si Ollama no responde. */
	async installed(): Promise<InstalledModel[] | undefined> {
		try {
			const signal = AbortSignal.any([this.options.lifetime, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)]);
			return await this.options.ollama.listModels(signal);
		} catch {
			return undefined;
		}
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

	/**
	 * El modelo elegido a mano y, si no se puede usar, por qué; undefined si no hay ninguno elegido. Si Ollama no
	 * responde no se puede comprobar: se da por bueno, y el fallo saldrá al cargarlo.
	 */
	async checkCustom(): Promise<{ model: LocalModel; problem?: CustomProblem } | undefined> {
		const name = this.options.custom();
		if (name === '') {
			return undefined;
		}
		const installed = await this.installed();
		const found = installed?.find((entry) => sameModel(entry.name, name));
		const model = customModel(found?.name ?? name, found?.parameters);
		if (installed !== undefined && found === undefined) {
			return { model, problem: 'missing' };
		}
		if (found?.canFill === false) {
			return { model, problem: 'cannot-fill' };
		}
		return this.options.licenseAccepted(model) ? { model } : { model, problem: 'license' };
	}

	/** Si se está cargando un modelo que los ajustes ya no piden, corta la carga: el cambio no tiene que esperarla. */
	private async dropUnwantedLoad(): Promise<void> {
		const { loading } = this;
		if (loading === undefined) {
			return;
		}
		// Sin avisos: los da el cambio, que va después.
		const wanted = this.options.enabled() ? await this.choose(() => {}) : undefined;
		if (this.loading === loading && wanted?.name !== loading.model.name) {
			loading.cancelled = true;
			this.options.ollama.cancelLoad();
		}
	}

	/** El modelo que corresponde a los ajustes y al equipo. Si no es el que piden los ajustes, avisa por qué. */
	private async choose(onEvent = this.options.onEvent): Promise<LocalModel> {
		const custom = await this.checkCustom();
		if (custom !== undefined) {
			if (custom.problem === undefined) {
				return custom.model;
			}
			onEvent({ kind: 'custom-problem', model: custom.model, problem: custom.problem });
		}
		const { fast, quality } = this.models;
		if (quality === undefined || this.options.quality() !== 'quality') {
			return fast;
		}
		if (await this.isMissing(quality)) {
			onEvent({ kind: 'missing', model: quality });
			return fast;
		}
		if (!this.options.licenseAccepted(quality)) {
			onEvent({ kind: 'license', model: quality });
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
		const loading = { model, cancelled: false };
		this.loading = loading;
		onEvent({ kind: 'loading', model });
		const started = performance.now();
		try {
			await ollama.preload(lifetime);
			const ms = Math.round(performance.now() - started);
			const fitsInGpu = this.hasGpu ? await ollama.fitsInGpu(model.name, lifetime) : undefined;
			this.loaded = true;
			onEvent({ kind: 'ready', model, ms, fitsInGpu });
		} catch (err) {
			if (!lifetime.aborted && !loading.cancelled) {
				onEvent({ kind: 'failed', model, err });
			}
		} finally {
			this.loading = undefined;
		}
	}
}
