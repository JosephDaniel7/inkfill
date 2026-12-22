// Menú de Inkfill (clic en la barra de estado): cambio de modo, sugerencias automáticas, modelo local y
// proveedor de nube. Guarda ajustes de usuario (inkfill.*); para usar un proveedor hay que aceptar su
// aviso de privacidad y tener su key.

import * as vscode from 'vscode';
import { cleanProvider, PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';
import type { LocalModelManager, Quality } from '../setup/localModel';
import type { ApiKeyStore } from './apiKey';
import type { Privacy } from './privacy';
import type { SetupAssistant } from './setup';

export type Mode = 'local' | 'cloud';
export type Trigger = 'auto' | 'manual';

/** Modo elegido en el ajuste inkfill.mode. Cualquier otro valor cuenta como Local. */
export function getMode(): Mode {
	return vscode.workspace.getConfiguration('inkfill').get('mode') === 'cloud' ? 'cloud' : 'local';
}

/** Proveedor de nube elegido en el ajuste inkfill.cloud.provider. */
export function getProvider(): ProviderId {
	return cleanProvider(vscode.workspace.getConfiguration('inkfill.cloud').get('provider'));
}

/** Ajuste inkfill.enabled, que puede cambiar por lenguaje. Sin documento, el valor general. */
export function isEnabled(document: vscode.TextDocument | null = null): boolean {
	return vscode.workspace.getConfiguration('inkfill', document).get('enabled') !== false;
}

/** Ajuste inkfill.trigger, que puede cambiar por lenguaje. Sin documento, el valor general. */
export function getTrigger(document: vscode.TextDocument | null = null): Trigger {
	return vscode.workspace.getConfiguration('inkfill', document).get('trigger') === 'manual' ? 'manual' : 'auto';
}

/** Ajuste inkfill.local.quality. Cualquier otro valor cuenta como Rápido. */
export function getQuality(): Quality {
	return vscode.workspace.getConfiguration('inkfill.local').get('quality') === 'quality' ? 'quality' : 'fast';
}

/** Muestra el aviso del proveedor si falta aceptarlo y pide su key si no hay. False si el usuario cancela. */
async function prepareProvider(provider: ProviderId, apiKey: ApiKeyStore, privacy: Privacy): Promise<boolean> {
	if (!(await privacy.ensureConsent(provider))) {
		return false;
	}
	return (await apiKey.has(provider)) || apiKey.prompt(provider);
}

/**
 * Pasa a Nube, o termina de prepararla si el ajuste ya dice Nube. Comprueba "solo local" y prepara
 * el proveedor elegido. Si algo no se cumple, no cambia nada.
 */
export async function switchToCloud(apiKey: ApiKeyStore, privacy: Privacy, log: vscode.LogOutputChannel): Promise<void> {
	if (privacy.localOnly) {
		vscode.window.showWarningMessage(
			vscode.l10n.t('Inkfill: this project is set to Local only. Turn it off in the Inkfill menu to use the cloud.'),
		);
		return;
	}
	const provider = getProvider();
	if (!(await prepareProvider(provider, apiKey, privacy))) {
		return;
	}
	// Ajuste de usuario: vale para todos los proyectos, salvo los que están en "solo local".
	await vscode.workspace.getConfiguration('inkfill').update('mode', 'cloud', vscode.ConfigurationTarget.Global);
	log.info(`Mode: cloud (${PROVIDERS[provider].name})`);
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

/** Activa o desactiva Inkfill. No cambia lo que esté ajustado para un lenguaje concreto. */
export async function setEnabled(enabled: boolean, log: vscode.LogOutputChannel): Promise<void> {
	const config = vscode.workspace.getConfiguration('inkfill');
	// Si el proyecto lo fija en sus ajustes, ese valor manda sobre el del usuario: se cambia ahí.
	const inProject = config.inspect('enabled')?.workspaceValue !== undefined;
	await config.update('enabled', enabled, inProject ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
	log.info(`Inkfill: ${enabled ? 'on' : 'off'}`);
}

/** Activa o desactiva las sugerencias automáticas. No cambia lo que esté ajustado para un lenguaje concreto. */
async function toggleTrigger(log: vscode.LogOutputChannel): Promise<void> {
	const trigger: Trigger = getTrigger() === 'auto' ? 'manual' : 'auto';
	await vscode.workspace.getConfiguration('inkfill').update('trigger', trigger, vscode.ConfigurationTarget.Global);
	log.info(`Trigger: ${trigger}`);
}

/** Guarda el ajuste inkfill.local.quality; al cambiar, se carga el modelo que toque. */
export async function setQuality(quality: Quality): Promise<void> {
	await vscode.workspace.getConfiguration('inkfill.local').update('quality', quality, vscode.ConfigurationTarget.Global);
}

/** Alterna entre el modelo Rápido y el de Calidad. Si falta descargar el de Calidad, lo ofrece y no cambia nada. */
export async function toggleQuality(
	localModel: LocalModelManager,
	setup: SetupAssistant,
	log: vscode.LogOutputChannel,
): Promise<void> {
	const { quality } = localModel.recommendation;
	if (quality === undefined) {
		vscode.window.showInformationMessage(
			vscode.l10n.t('Inkfill: this computer uses a single local model ({0}).', localModel.active.name),
		);
		return;
	}
	// Se mira el modelo en uso y no el ajuste: puede decir Calidad y usarse el rápido porque falta descargarlo.
	const next: Quality = localModel.active.name === quality.name ? 'fast' : 'quality';
	if (next === 'quality' && await localModel.isMissing(quality)) {
		await setup.offerQuality(quality);
		return;
	}
	if (next === 'quality' && !(await setup.acceptLicense(quality))) {
		return;
	}
	await setQuality(next);
	log.info(`Local model: ${next}`);
	// Si el ajuste ya tenía ese valor, VS Code no avisa del cambio.
	void localModel.refresh();
}

/** Qué hace cada proveedor con el código, para elegir con esa información a la vista. */
function describeProvider(provider: ProviderId): string {
	switch (provider) {
		case 'cloudflare':
			return vscode.l10n.t('Free daily quota. Cloudflare says it does not store your code or train models with it.');
		case 'gemini':
			return vscode.l10n.t('Free quota, only for non-confidential code: Google uses it to improve its products.');
		case 'openrouter':
			return vscode.l10n.t('Free models, often busy. Some model providers may store your code or train with it.');
	}
}

/**
 * Elige el proveedor de nube. En modo Nube, antes de cambiar muestra su aviso y pide su key si
 * faltan; si el usuario cancela, sigue el anterior. En Local, eso se hace al pasar a Nube.
 */
export async function selectProvider(apiKey: ApiKeyStore, privacy: Privacy, log: vscode.LogOutputChannel): Promise<void> {
	const current = getProvider();
	const items = (Object.keys(PROVIDERS) as ProviderId[]).map((provider) => ({
		label: PROVIDERS[provider].name,
		description: provider === current ? vscode.l10n.t('Current') : undefined,
		detail: describeProvider(provider),
		provider,
	}));
	const picked = await vscode.window.showQuickPick(items, {
		title: vscode.l10n.t('Inkfill: Cloud provider'),
		placeHolder: vscode.l10n.t('Only this provider receives your code. If it fails, Local answers.'),
	});
	if (picked === undefined || picked.provider === current) {
		return;
	}
	const inUse = getMode() === 'cloud' && !privacy.localOnly;
	if (inUse && !(await prepareProvider(picked.provider, apiKey, privacy))) {
		return;
	}
	await vscode.workspace.getConfiguration('inkfill.cloud')
		.update('provider', picked.provider, vscode.ConfigurationTarget.Global);
	log.info(`Cloud provider: ${picked.label}`);
}

/** Opción del menú y lo que hace al elegirla. */
interface MenuItem extends vscode.QuickPickItem {
	run: () => Thenable<unknown>;
}

/** Muestra el menú y ejecuta la opción elegida. */
export async function showMenu(
	apiKey: ApiKeyStore,
	privacy: Privacy,
	localModel: LocalModelManager,
	setup: SetupAssistant,
	log: vscode.LogOutputChannel,
): Promise<void> {
	if (!isEnabled()) {
		const on: MenuItem = {
			label: `$(play) ${vscode.l10n.t('Turn on Inkfill')}`,
			detail: vscode.l10n.t('Suggestions come back and the local model loads again.'),
			run: () => setEnabled(true, log),
		};
		await (await vscode.window.showQuickPick([on], {
			title: vscode.l10n.t('Inkfill'),
			placeHolder: vscode.l10n.t('Inkfill is off'),
		}))?.run();
		return;
	}
	const mode = getMode();
	const provider = getProvider();
	const { name } = PROVIDERS[provider];
	const hasKey = await apiKey.has(provider);
	const items: MenuItem[] = [];
	if (mode === 'local') {
		items.push({
			label: `$(cloud) ${vscode.l10n.t('Switch to Cloud')}`,
			detail: vscode.l10n.t('Suggestions from {0}. The first time, it shows what is sent.', name),
			run: () => switchToCloud(apiKey, privacy, log),
		});
	} else {
		if (!privacy.hasConsent(provider) || !hasKey) {
			items.push({
				label: `$(cloud) ${vscode.l10n.t('Finish Cloud Setup')}`,
				detail: vscode.l10n.t('Cloud is on, but the {0} privacy notice or API key is missing.', name),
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
		label: `$(zap) ${vscode.l10n.t('Automatic suggestions')}`,
		description: getTrigger() === 'auto' ? vscode.l10n.t('On') : vscode.l10n.t('Off'),
		detail: vscode.l10n.t('Local suggests when you stop typing. In Cloud mode, only the shortcut (Alt+\\) asks for a suggestion.'),
		run: () => toggleTrigger(log),
	});
	const { fast, quality } = localModel.recommendation;
	if (quality !== undefined) {
		const usesQuality = localModel.active.name === quality.name;
		items.push({
			label: `$(chip) ${vscode.l10n.t('Local model')}`,
			description: usesQuality ? vscode.l10n.t('Quality ({0})', quality.label) : vscode.l10n.t('Fast ({0})', fast.label),
			detail: usesQuality
				? vscode.l10n.t('Switch to Fast ({0}): quicker suggestions.', fast.label)
				: vscode.l10n.t('Switch to Quality ({0}): usually better suggestions, but slower.', quality.label),
			run: () => toggleQuality(localModel, setup, log),
		});
	}
	items.push({
		label: `$(tools) ${vscode.l10n.t('Set up Local')}`,
		detail: vscode.l10n.t('Checks Ollama and the model, and offers to install or download what is missing.'),
		run: () => setup.run(),
	});
	items.push({
		label: `$(server) ${vscode.l10n.t('Cloud provider: {0}', name)}`,
		detail: describeProvider(provider),
		run: () => selectProvider(apiKey, privacy, log),
	});
	items.push({
		label: `$(key) ${hasKey ? vscode.l10n.t('Replace {0} API Key', name) : vscode.l10n.t('Set {0} API Key', name)}`,
		run: () => apiKey.prompt(provider),
	});
	if (hasKey) {
		items.push({ label: `$(trash) ${vscode.l10n.t('Remove {0} API Key', name)}`, run: () => apiKey.remove(provider) });
	}
	items.push({
		label: `$(lock) ${vscode.l10n.t('This project: Local only')}`,
		description: privacy.localOnly ? vscode.l10n.t('On') : vscode.l10n.t('Off'),
		detail: vscode.l10n.t('Its code is never sent to the cloud, even in Cloud mode.'),
		run: () => privacy.toggleLocalOnly(),
	});
	items.push({
		label: `$(circle-slash) ${vscode.l10n.t('Turn off Inkfill')}`,
		detail: vscode.l10n.t('No suggestions, not even with the shortcut. The local model leaves memory.'),
		run: () => setEnabled(false, log),
	});
	const picked = await vscode.window.showQuickPick(items, {
		title: vscode.l10n.t('Inkfill'),
		placeHolder: mode === 'cloud' ? vscode.l10n.t('Current mode: Cloud') : vscode.l10n.t('Current mode: Local'),
	});
	await picked?.run();
}
