// Textos de la cuota de la nube, para el menú y la barra.

import * as vscode from 'vscode';
import type { ProviderId } from '../backends/providers';
import type { Quota } from '../backends/quota';

/** Una pausa más larga que esto es un límite diario, no un momento de saturación. */
const LONG_PAUSE_MS = 5 * 60_000;

/** Lo que el menú necesita de la cuota del proveedor elegido. */
export interface QuotaView {
	/** La actualiza, si el proveedor la informa. */
	refresh: () => Promise<void>;
	/** Cómo va hoy; undefined si no se sabe. */
	text: () => string | undefined;
}

/** La hora de un momento, como se escribe en el idioma de VS Code. */
export function formatTime(ms: number): string {
	return new Date(ms).toLocaleTimeString(vscode.env.language, { timeStyle: 'short' });
}

/** Cómo va hoy la cuota de un proveedor. `pausedUntil` es la hora hasta la que está en pausa por un límite. */
export function describeQuota(quota: Quota | undefined, pausedUntil: number): string | undefined {
	if (pausedUntil - Date.now() > LONG_PAUSE_MS) {
		return vscode.l10n.t('limit reached until {0}', formatTime(pausedUntil));
	}
	switch (quota?.kind) {
		case undefined:
			return undefined;
		case 'remaining':
			return vscode.l10n.t('{0} of {1} free requests left today', quota.remaining, quota.limit);
		case 'percent':
			return quota.percent > 0 && quota.percent < 1
				? vscode.l10n.t('less than 1% of the free quota used today')
				: vscode.l10n.t('about {0}% of the free quota used today', Math.round(quota.percent));
		case 'requests':
			return quota.count === 1
				? vscode.l10n.t('1 request today')
				: vscode.l10n.t('{0} requests today', quota.count);
	}
}

/** De dónde sale el dato de cada proveedor y qué se abre al elegirlo en el menú. */
export function explainQuota(provider: ProviderId): string {
	switch (provider) {
		case 'cloudflare':
			return vscode.l10n.t('Estimate that only counts this computer. Opens your Cloudflare dashboard.');
		case 'gemini':
			return vscode.l10n.t('Only counts this computer. Google shows your limit in AI Studio: this opens it.');
		case 'openrouter':
			return vscode.l10n.t('Reported by OpenRouter. Opens your activity page.');
	}
}
