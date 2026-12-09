// Ítem de Inkfill en la barra de estado. Muestra el modo (Local o Nube) y el estado: cargando,
// generando, listo, aviso o error. El tooltip da el tiempo y el modelo de la última sugerencia, y
// un clic abre el menú.

import * as vscode from 'vscode';
import type { CloudError } from '../backends/openaiCompatible';
import { OLLAMA_ENDPOINT, OLLAMA_MODEL, OllamaError } from '../backends/ollama';
import { OPENROUTER_PRIVACY_URL } from '../backends/openrouter';
import type { Mode } from './menu';

/** De dónde salen las sugerencias: el modo elegido, "solo local" y si la nube está lista. */
export interface ModeState {
	mode: Mode;
	/** Este proyecto está en "solo local". */
	localOnly: boolean;
	/** Se aceptó el aviso de privacidad y hay key. */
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
	| { kind: 'error'; message: string };

export class InkfillStatusBar implements vscode.Disposable {
	private readonly item: vscode.StatusBarItem;
	private modeState: ModeState = { mode: 'local', localOnly: false, cloudReady: false };
	private phase: Phase = { kind: 'ready' };
	private last: LastSuggestion | undefined;

	constructor() {
		this.item = vscode.window.createStatusBarItem('inkfill.status', vscode.StatusBarAlignment.Right, 100);
		this.item.name = vscode.l10n.t('Inkfill');
		// Un clic abre el menú.
		this.item.command = 'inkfill.showMenu';
		this.render();
		this.item.show();
	}

	/** Actualiza el modo que se muestra. */
	setMode(state: ModeState): void {
		this.modeState = state;
		// Un aviso de la nube deja de valer cuando cambia el modo, la privacidad o la key.
		if (this.phase.kind === 'warning') {
			this.phase = { kind: 'ready' };
		}
		this.render();
	}

	/** Cargando el modelo o generando una sugerencia. */
	setBusy(reason: 'loading' | 'generating'): void {
		const message = reason === 'loading'
			? vscode.l10n.t('Inkfill: loading {0}…', OLLAMA_MODEL)
			: vscode.l10n.t('Inkfill: generating a suggestion…');
		this.phase = { kind: 'busy', message };
		this.render();
	}

	/** Listo. La última sugerencia (tiempo y modelo) y la nota, si las hay, aparecen en el tooltip. */
	setReady(last?: LastSuggestion, note?: string): void {
		if (last !== undefined) {
			this.last = last;
		}
		this.phase = { kind: 'ready', note };
		this.render();
	}

	/** La nube falló y respondió Local: aviso con la causa. */
	setFallback(err: CloudError, last: LastSuggestion): void {
		this.last = last;
		this.phase = { kind: 'warning', message: describeCloudError(err) };
		this.render();
	}

	/** La nube está en pausa tras un límite de OpenRouter: aviso con la hora en que vuelve. */
	setPaused(until: number, last: LastSuggestion): void {
		this.last = last;
		const time = new Date(until).toLocaleTimeString();
		this.phase = { kind: 'warning', message: vscode.l10n.t('OpenRouter limit reached: Inkfill uses Local until {0}.', time) };
		this.render();
	}

	/** Error: el tooltip explica la causa. */
	setError(err: unknown): void {
		this.phase = { kind: 'error', message: describeError(err) };
		this.render();
	}

	dispose(): void {
		this.item.dispose();
	}

	/** Dibuja el ítem según el modo y el estado. */
	private render(): void {
		const { mode, localOnly, cloudReady } = this.modeState;
		// Con "solo local", el código de este proyecto no va a la nube: la barra muestra Local.
		const cloud = mode === 'cloud' && !localOnly;
		// El tamaño del modelo local es fijo por ahora.
		const label = cloud ? vscode.l10n.t('Cloud') : vscode.l10n.t('Local · {0}', '1.5B');
		const lines: string[] = [];
		let icon = cloud ? '$(cloud)' : '$(vm)';
		let background: vscode.ThemeColor | undefined;
		const phase = this.phase;
		switch (phase.kind) {
			case 'busy':
				icon = '$(loading~spin)';
				lines.push(phase.message);
				break;
			case 'error':
				icon = '$(error)';
				background = new vscode.ThemeColor('statusBarItem.errorBackground');
				lines.push(phase.message);
				break;
			case 'warning':
				// La nube falló o está en pausa: la sugerencia salió de Local.
				icon = '$(warning)';
				background = new vscode.ThemeColor('statusBarItem.warningBackground');
				lines.push(phase.message, vscode.l10n.t('Local answered this suggestion.'));
				break;
			case 'ready':
				if (cloud && !cloudReady) {
					// Modo Nube sin aviso aceptado o sin key: las sugerencias salen de Local.
					icon = '$(warning)';
					background = new vscode.ThemeColor('statusBarItem.warningBackground');
				}
				lines.push(describeMode(this.modeState));
				if (phase.note !== undefined) {
					lines.push(phase.note);
				}
				break;
		}
		if ((phase.kind === 'ready' || phase.kind === 'warning') && this.last !== undefined) {
			lines.push(vscode.l10n.t('Last suggestion: {0} ms · {1}', this.last.ms, this.last.model));
		}
		lines.push(vscode.l10n.t('Click for options.'));
		this.item.text = `${icon} ${label}`;
		this.item.tooltip = lines.join('\n');
		this.item.backgroundColor = background;
	}
}

/** Primera línea del tooltip en reposo: de dónde salen las sugerencias. */
function describeMode({ mode, localOnly, cloudReady }: ModeState): string {
	if (mode === 'local') {
		return vscode.l10n.t('Inkfill: Local (Ollama, {0})', OLLAMA_MODEL);
	}
	if (localOnly) {
		return vscode.l10n.t('Inkfill: Local. This project is set to Local only, so its code is never sent to the cloud.');
	}
	return cloudReady
		? vscode.l10n.t('Inkfill: Cloud (OpenRouter)')
		: vscode.l10n.t('Inkfill: Cloud is not ready (privacy notice or API key missing). Suggestions use Local.');
}

/** Causa de un fallo de la nube, para el tooltip. Nunca incluye código del usuario. */
function describeCloudError(err: CloudError): string {
	switch (err.kind) {
		case 'no-key':
			return vscode.l10n.t('Cloud failed: there is no OpenRouter API key.');
		case 'unreachable':
			return vscode.l10n.t("Cloud failed: can't reach OpenRouter. Check your internet connection.");
		case 'timeout':
			return vscode.l10n.t('Cloud failed: OpenRouter took too long to answer.');
		case 'unauthorized':
			return vscode.l10n.t('Cloud failed: OpenRouter rejected the API key. Set a new one from the Inkfill menu.');
		case 'no-credits':
			return vscode.l10n.t('Cloud failed: the OpenRouter account has no credits or a negative balance.');
		case 'forbidden':
			return vscode.l10n.t('Cloud failed: OpenRouter refused the request (moderation or permissions).');
		case 'rate-limited':
			return vscode.l10n.t('Cloud failed: OpenRouter limit reached.');
		case 'data-policy':
			return vscode.l10n.t('Cloud failed: no model matches your OpenRouter privacy settings. Review them at {0}', OPENROUTER_PRIVACY_URL);
		case 'unavailable':
			return vscode.l10n.t('Cloud failed: the OpenRouter models are not available right now.');
		case 'bad-request':
			return vscode.l10n.t('Cloud failed: OpenRouter rejected the request ({0}).', err.message);
		case 'bad-response':
			return vscode.l10n.t('Cloud failed: OpenRouter returned an unexpected response.');
	}
}

/** Mensaje para cada tipo de error. Nunca incluye código del usuario. */
function describeError(err: unknown): string {
	if (err instanceof OllamaError) {
		switch (err.kind) {
			case 'unreachable':
				return vscode.l10n.t("Can't reach Ollama at {0}. Is it running? Try: ollama serve", OLLAMA_ENDPOINT);
			case 'model-not-found':
				return vscode.l10n.t('Ollama does not have the model {0}. Download it with: ollama pull {0}', OLLAMA_MODEL);
			case 'http':
			case 'bad-response':
				return vscode.l10n.t('Ollama returned an unexpected response ({0}).', err.message);
		}
	}
	return vscode.l10n.t('Inkfill: unexpected error. Details in the Output panel (Inkfill).');
}
