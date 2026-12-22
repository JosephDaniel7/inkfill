// Ítem de Inkfill en la barra de estado. Muestra el modo (Local o Nube) y el estado: cargando,
// generando, listo, aviso, error o desactivado. El tooltip da el tiempo y el modelo de la última sugerencia, y
// un clic abre el menú.

import * as vscode from 'vscode';
import type { CloudError } from '../backends/openaiCompatible';
import { DEFAULT_ENDPOINT } from '../backends/endpoint';
import type { Endpoint } from '../backends/endpoint';
import { OllamaError } from '../backends/ollama';
import { OPENROUTER_PRIVACY_URL } from '../backends/openrouter';
import { DEFAULT_PROVIDER, PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';
import { MODEL_GPU } from '../setup/hardware';
import type { LocalModel } from '../setup/hardware';
import { CLOUD_ALERT_ICON, CLOUD_ICON, loadingIcon, LOADING_STEPS, LOCAL_ALERT_ICON, LOCAL_ICON } from './icons';
import type { Mode } from './menu';

/** Donde Google muestra si un proyecto necesita verificación o tiene otro problema. */
const GEMINI_PROJECTS_URL = 'https://aistudio.google.com/projects';

/** Cuánto dura cada paso de la animación de carga. */
const LOADING_STEP_MS = 160;

/** De dónde salen las sugerencias: el modo y el proveedor elegidos, "solo local" y si la nube está lista. */
export interface ModeState {
	mode: Mode;
	/** Proveedor de nube elegido. */
	provider: ProviderId;
	/** Este proyecto está en "solo local". */
	localOnly: boolean;
	/** Se aceptó el aviso de privacidad de ese proveedor y hay key. */
	cloudReady: boolean;
}

/** Última sugerencia: cuánto tardó y qué modelo la generó. */
export interface LastSuggestion {
	ms: number;
	model: string;
}

/** Estado del ítem. Junto con el modo, decide el icono, el color y el tooltip. */
type Phase =
	| { kind: 'ready'; note?: string }
	| { kind: 'busy'; message: string }
	| { kind: 'warning'; message: string }
	/** No se pidió la sugerencia para que el código no saliera del equipo. */
	| { kind: 'blocked'; message: string }
	| { kind: 'error'; message: string };

export class InkfillStatusBar implements vscode.Disposable {
	private readonly item: vscode.StatusBarItem;
	private enabled = true;
	private modeState: ModeState = {
		mode: 'local', provider: DEFAULT_PROVIDER, localOnly: false, cloudReady: false,
	};
	/** Modelo local en uso y si parte de él corre en la CPU por falta de memoria en la gráfica. */
	private model: LocalModel = MODEL_GPU;
	private partlyOnCpu = false;
	/** Dirección de Ollama; undefined si la del ajuste no es válida. */
	private endpoint: Endpoint | undefined = DEFAULT_ENDPOINT;
	private phase: Phase = { kind: 'ready' };
	/** El modelo se está cargando, aunque ahora se muestre otra cosa. */
	private loading = false;
	private last: LastSuggestion | undefined;
	/** Cómo va hoy la cuota del proveedor elegido; se lee al dibujar, porque caduca con el día. */
	private quota: () => string | undefined = () => undefined;
	/** Animación mientras se carga o se genera: paso actual y temporizador. */
	private step = 0;
	private animation: NodeJS.Timeout | undefined;

	constructor() {
		this.item = vscode.window.createStatusBarItem('inkfill.status', vscode.StatusBarAlignment.Right, 100);
		this.item.name = vscode.l10n.t('Inkfill');
		// Un clic abre el menú.
		this.item.command = 'inkfill.showMenu';
		this.render();
		this.item.show();
	}

	/** Muestra si Inkfill está activado. Desactivado, no se ve nada más que eso. */
	setEnabled(enabled: boolean): void {
		this.enabled = enabled;
		this.render();
	}

	/** Actualiza el modo que se muestra. */
	setMode(state: ModeState): void {
		this.modeState = state;
		// Un aviso de la nube deja de valer cuando cambia el modo, el proveedor, la privacidad o la key.
		if (this.phase.kind === 'warning' || this.phase.kind === 'blocked') {
			this.phase = { kind: 'ready' };
		}
		this.render();
	}

	/** Muestra la cuota de la nube en el tooltip. Se llama otra vez cuando cambia. */
	setQuota(quota: () => string | undefined): void {
		this.quota = quota;
		this.render();
	}

	/** Actualiza la dirección de Ollama. Si es la de otro equipo, la barra dice cuál. */
	setEndpoint(endpoint: Endpoint | undefined): void {
		this.endpoint = endpoint;
		this.render();
	}

	/** Actualiza el modelo local que se muestra. */
	setModel(model: LocalModel, partlyOnCpu = false): void {
		this.model = model;
		this.partlyOnCpu = partlyOnCpu;
		this.render();
	}

	/** Cargando el modelo o generando una sugerencia. */
	setBusy(reason: 'loading' | 'generating'): void {
		this.loading ||= reason === 'loading';
		const message = reason === 'loading'
			? vscode.l10n.t('Inkfill: loading {0}…', this.model.name)
			: vscode.l10n.t('Inkfill: generating a suggestion…');
		this.phase = { kind: 'busy', message };
		this.render();
	}

	/** Listo. La última sugerencia (tiempo y modelo) y la nota, si las hay, aparecen en el tooltip. */
	setReady(last?: LastSuggestion, note?: string): void {
		if (last !== undefined) {
			this.last = last;
		}
		this.loading = false;
		this.phase = { kind: 'ready', note };
		this.render();
	}

	/** Se canceló la sugerencia. Si el modelo aún se está cargando, vuelve a decirlo. */
	setCancelled(): void {
		if (this.loading) {
			this.setBusy('loading');
		} else {
			this.setReady();
		}
	}

	/** La nube falló y respondió Local: aviso con la causa. */
	setFallback(provider: ProviderId, err: CloudError, last: LastSuggestion): void {
		this.last = last;
		this.phase = { kind: 'warning', message: describeCloudError(provider, err) };
		this.render();
	}

	/** El proveedor está en pausa por un límite o porque no responde: aviso con la hora en que vuelve. */
	setPaused(provider: ProviderId, until: number, last: LastSuggestion): void {
		this.last = last;
		const time = new Date(until).toLocaleTimeString();
		const message = vscode.l10n.t(
			'{0} is not answering or its limit was reached: Inkfill uses Local until {1}.',
			PROVIDERS[provider].name,
			time,
		);
		this.phase = { kind: 'warning', message };
		this.render();
	}

	/** Ollama corre en otro equipo y este código no puede salir de aquí: no hubo sugerencia. */
	setBlocked(reason: 'local-only' | 'sensitive'): void {
		const message = reason === 'local-only'
			? vscode.l10n.t('This project is set to Local only and Ollama is on another computer, so its code was not sent.')
			: vscode.l10n.t('This file is sensitive and Ollama is on another computer, so its code was not sent.');
		this.phase = { kind: 'blocked', message };
		this.render();
	}

	/** Error: el tooltip explica la causa. */
	setError(err: unknown): void {
		this.loading = false;
		this.phase = { kind: 'error', message: describeError(err, this.model, this.endpoint) };
		this.render();
	}

	dispose(): void {
		clearInterval(this.animation);
		this.item.dispose();
	}

	/** Pone en marcha o detiene la animación, según el estado. */
	private animate(): void {
		if (!this.enabled || this.phase.kind !== 'busy') {
			clearInterval(this.animation);
			this.animation = undefined;
			this.step = 0;
			return;
		}
		if (vscode.workspace.getConfiguration('workbench').get('reduceMotion') === 'on') {
			this.step = LOADING_STEPS / 2;
			return;
		}
		this.animation ??= setInterval(() => {
			this.step++;
			this.render();
		}, LOADING_STEP_MS);
	}

	/** Dibuja el ítem según el modo y el estado. */
	private render(): void {
		this.animate();
		// Mientras se anima, un lector de pantalla no debe leer cada cambio de dibujo.
		this.item.accessibilityInformation = this.enabled && this.phase.kind === 'busy' ? { label: this.phase.message } : undefined;
		if (!this.enabled) {
			this.item.text = `$(circle-slash) ${vscode.l10n.t('Inkfill')}`;
			this.item.tooltip = vscode.l10n.t('Inkfill is off. Click to turn it on.');
			this.item.backgroundColor = undefined;
			return;
		}
		const { mode, localOnly, cloudReady } = this.modeState;
		// Con "solo local", el código de este proyecto no va a la nube: la barra muestra Local.
		const cloud = mode === 'cloud' && !localOnly;
		const remote = this.endpoint?.remote === true ? this.endpoint : undefined;
		// Con Ollama en otro equipo no dice "Local": el código sale de este.
		const localLabel = remote === undefined
			? vscode.l10n.t('Local · {0}', this.model.label)
			: `${remote.host} · ${this.model.label}`;
		const label = cloud ? vscode.l10n.t('Cloud') : localLabel;
		const lines: string[] = [];
		let icon = cloud ? CLOUD_ICON : remote === undefined ? LOCAL_ICON : '$(server)';
		let background: vscode.ThemeColor | undefined;
		const phase = this.phase;
		switch (phase.kind) {
			case 'busy':
				icon = loadingIcon(cloud, this.step);
				lines.push(phase.message);
				break;
			case 'error':
				icon = cloud ? CLOUD_ALERT_ICON : LOCAL_ALERT_ICON;
				background = new vscode.ThemeColor('statusBarItem.errorBackground');
				lines.push(phase.message);
				break;
			case 'warning':
				// La nube falló o está en pausa: la sugerencia salió de Local.
				icon = CLOUD_ALERT_ICON;
				background = new vscode.ThemeColor('statusBarItem.warningBackground');
				lines.push(phase.message, vscode.l10n.t('Local answered this suggestion.'));
				break;
			case 'blocked':
				icon = '$(lock)';
				lines.push(phase.message);
				break;
			case 'ready':
				if (cloud && !cloudReady) {
					// Modo Nube sin aviso aceptado o sin key: las sugerencias salen de Local.
					icon = CLOUD_ALERT_ICON;
					background = new vscode.ThemeColor('statusBarItem.warningBackground');
				}
				lines.push(describeMode(this.modeState, this.model, remote));
				if (!cloud && this.partlyOnCpu) {
					lines.push(vscode.l10n.t('The model does not fit in the graphics card, so suggestions are slower.'));
				}
				if (phase.note !== undefined) {
					lines.push(phase.note);
				}
				break;
		}
		if ((phase.kind === 'ready' || phase.kind === 'warning') && this.last !== undefined) {
			lines.push(vscode.l10n.t('Last suggestion: {0} ms · {1}', this.last.ms, this.last.model));
		}
		// En un aviso no se muestra: su mensaje ya dice si se llegó al límite.
		const quota = cloud && cloudReady && phase.kind === 'ready' ? this.quota() : undefined;
		if (quota !== undefined) {
			lines.push(`${PROVIDERS[this.modeState.provider].name}: ${quota}`);
		}
		lines.push(vscode.l10n.t('Click for options.'));
		this.item.text = `${icon} ${label}`;
		this.item.tooltip = lines.join('\n');
		this.item.backgroundColor = background;
	}
}

/** Primera línea del tooltip en reposo: de dónde salen las sugerencias. `remote` es el otro equipo donde corre Ollama, si lo hay. */
function describeMode({ mode, provider, localOnly, cloudReady }: ModeState, model: LocalModel, remote?: Endpoint): string {
	if (localOnly && remote !== undefined) {
		return vscode.l10n.t(
			'Inkfill: this project is set to Local only and Ollama is on another computer ({0}), so there are no suggestions here.',
			remote.url,
		);
	}
	if (mode === 'local' && remote !== undefined) {
		return remote.encrypted
			? vscode.l10n.t('Inkfill: Ollama at {0} ({1}). The code around the cursor is sent there.', remote.url, model.name)
			: vscode.l10n.t('Inkfill: Ollama at {0} ({1}). The code around the cursor is sent there, unencrypted.', remote.url, model.name);
	}
	if (mode === 'local') {
		return vscode.l10n.t('Inkfill: Local (Ollama, {0})', model.name);
	}
	if (localOnly) {
		return vscode.l10n.t('Inkfill: Local. This project is set to Local only, so its code is never sent to the cloud.');
	}
	const { name } = PROVIDERS[provider];
	return cloudReady
		? vscode.l10n.t('Inkfill: Cloud ({0})', name)
		: vscode.l10n.t('Inkfill: {0} is not ready (privacy notice or API key missing). Suggestions use Local.', name);
}

/** Causa de un fallo de la nube, para el tooltip. Nunca incluye código del usuario. */
function describeCloudError(provider: ProviderId, err: CloudError): string {
	const { name } = PROVIDERS[provider];
	switch (err.kind) {
		case 'no-key':
			return vscode.l10n.t('Cloud failed: there is no {0} API key.', name);
		case 'unreachable':
			return vscode.l10n.t("Cloud failed: can't reach {0}. Check your internet connection.", name);
		case 'timeout':
			return vscode.l10n.t('Cloud failed: {0} took too long to answer.', name);
		case 'unauthorized':
			return provider === 'cloudflare'
				? vscode.l10n.t('Cloud failed: Cloudflare rejected the token or the account ID. Set them again from the Inkfill menu.')
				: vscode.l10n.t('Cloud failed: {0} rejected the API key. Set a new one from the Inkfill menu.', name);
		case 'no-credits':
			return vscode.l10n.t('Cloud failed: the {0} account has no credits or a negative balance.', name);
		case 'forbidden':
			return provider === 'gemini'
				? vscode.l10n.t('Cloud failed: Google refused the request. Check the status of your project at {0}', GEMINI_PROJECTS_URL)
				: vscode.l10n.t('Cloud failed: {0} refused the request (moderation or permissions).', name);
		case 'rate-limited':
			return vscode.l10n.t('Cloud failed: {0} limit reached.', name);
		case 'data-policy':
			return vscode.l10n.t('Cloud failed: no model matches your OpenRouter privacy settings. Review them at {0}', OPENROUTER_PRIVACY_URL);
		case 'unavailable':
			return vscode.l10n.t('Cloud failed: the {0} models are not available right now.', name);
		case 'bad-request':
			return vscode.l10n.t('Cloud failed: {0} rejected the request ({1}).', name, err.message);
		case 'bad-response':
			return vscode.l10n.t('Cloud failed: {0} returned an unexpected response.', name);
	}
}

/** Mensaje para cada tipo de error. Nunca incluye código del usuario. */
function describeError(err: unknown, model: LocalModel, endpoint: Endpoint | undefined): string {
	if (err instanceof OllamaError) {
		switch (err.kind) {
			case 'unreachable':
				return endpoint?.remote === true
					? vscode.l10n.t(
						"Can't reach Ollama at {0}. Check that it is running there and accepts connections from other computers.",
						endpoint.url,
					)
					: vscode.l10n.t("Can't reach Ollama at {0}. Is it running? Try: ollama serve", endpoint?.url ?? '');
			case 'bad-endpoint':
				return vscode.l10n.t('The Ollama address in your settings is not valid. Fix it with "Set up Local" in the Inkfill menu.');
			case 'not-confirmed':
				return vscode.l10n.t(
					'Ollama is set to {0}, another computer. Nothing is sent there until you accept it: choose "Set up Local" in the Inkfill menu.',
					endpoint?.url ?? '',
				);
			case 'model-not-found':
				return vscode.l10n.t('Ollama does not have the model {0}. Download it with: ollama pull {0}', model.name);
			case 'http':
			case 'bad-response':
				return vscode.l10n.t('Ollama returned an unexpected response ({0}).', err.message);
		}
	}
	return vscode.l10n.t('Inkfill: unexpected error. Details in the Output panel (Inkfill).');
}
