// Menú de Inkfill (clic en la barra de estado) y cambio de modo. El modo es un ajuste de usuario
// (inkfill.mode); para pasar a Nube hay que aceptar el aviso de privacidad y tener una key.

import * as vscode from 'vscode';
import type { ApiKeyStore } from './apiKey';
import type { Privacy } from './privacy';

export type Mode = 'local' | 'cloud';

/** Modo elegido en el ajuste inkfill.mode. Cualquier otro valor cuenta como Local. */
export function getMode(): Mode {
	return vscode.workspace.getConfiguration('inkfill').get('mode') === 'cloud' ? 'cloud' : 'local';
}

/**
 * Pasa a Nube, o termina de prepararla si el ajuste ya dice Nube. Comprueba "solo local", muestra
 * el aviso la primera vez y pide la key si falta. Si algo no se cumple, no cambia nada.
 */
export async function switchToCloud(apiKey: ApiKeyStore, privacy: Privacy, log: vscode.LogOutputChannel): Promise<void> {
	if (privacy.localOnly) {
		vscode.window.showWarningMessage(
			vscode.l10n.t('Inkfill: this project is set to Local only. Turn it off in the Inkfill menu to use the cloud.'),
		);
		return;
	}
	if (!(await privacy.ensureConsent())) {
		return;
	}
	if ((await apiKey.get()) === undefined && !(await apiKey.prompt())) {
		return;
	}
	// Ajuste de usuario: vale para todos los proyectos, salvo los que están en "solo local".
	await vscode.workspace.getConfiguration('inkfill').update('mode', 'cloud', vscode.ConfigurationTarget.Global);
	log.info('Mode: cloud');
}

/** Vuelve a Local. */
export async function switchToLocal(log: vscode.LogOutputChannel): Promise<void> {
	await vscode.workspace.getConfiguration('inkfill').update('mode', 'local', vscode.ConfigurationTarget.Global);
	log.info('Mode: local');
}

/** Alterna entre Local y Nube (comando de la paleta). */
export function toggleMode(apiKey: ApiKeyStore, privacy: Privacy, log: vscode.LogOutputChannel): Promise<void> {
	return getMode() === 'cloud' ? switchToLocal(log) : switchToCloud(apiKey, privacy, log);
}

/** Opción del menú y lo que hace al elegirla. */
interface MenuItem extends vscode.QuickPickItem {
	run: () => Thenable<unknown>;
}

/** Muestra el menú y ejecuta la opción elegida. */
export async function showMenu(apiKey: ApiKeyStore, privacy: Privacy, log: vscode.LogOutputChannel): Promise<void> {
	const mode = getMode();
	const hasKey = (await apiKey.get()) !== undefined;
	const items: MenuItem[] = [];
	if (mode === 'local') {
		items.push({
			label: `$(cloud) ${vscode.l10n.t('Switch to Cloud')}`,
			detail: vscode.l10n.t('Suggestions from OpenRouter. The first time, it shows what is sent.'),
			run: () => switchToCloud(apiKey, privacy, log),
		});
	} else {
		if (!privacy.hasConsent || !hasKey) {
			items.push({
				label: `$(cloud) ${vscode.l10n.t('Finish Cloud Setup')}`,
				detail: vscode.l10n.t('Cloud is on, but the privacy notice or the API key is missing.'),
				run: () => switchToCloud(apiKey, privacy, log),
			});
		}
		items.push({
			label: `$(vm) ${vscode.l10n.t('Switch to Local')}`,
			detail: vscode.l10n.t('Suggestions from Ollama on this machine. Nothing leaves your computer.'),
			run: () => switchToLocal(log),
		});
	}
	items.push({
		label: `$(key) ${hasKey ? vscode.l10n.t('Replace OpenRouter API Key') : vscode.l10n.t('Set OpenRouter API Key')}`,
		run: () => apiKey.prompt(),
	});
	if (hasKey) {
		items.push({ label: `$(trash) ${vscode.l10n.t('Remove OpenRouter API Key')}`, run: () => apiKey.remove() });
	}
	items.push({
		label: `$(lock) ${vscode.l10n.t('This project: Local only')}`,
		description: privacy.localOnly ? vscode.l10n.t('On') : vscode.l10n.t('Off'),
		detail: vscode.l10n.t('Its code is never sent to the cloud, even in Cloud mode.'),
		run: () => privacy.toggleLocalOnly(),
	});
	const picked = await vscode.window.showQuickPick(items, {
		title: vscode.l10n.t('Inkfill'),
		placeHolder: mode === 'cloud' ? vscode.l10n.t('Current mode: Cloud') : vscode.l10n.t('Current mode: Local'),
	});
	await picked?.run();
}
