// Menú de Inkfill (clic en la barra de estado): cambio de modo, sugerencias automáticas, modelo local y
// proveedor de nube. Guarda ajustes de usuario (inkfill.*); para usar un proveedor hay que aceptar su
// aviso de privacidad y tener su key.

import * as vscode from 'vscode';
import { parseEndpoint } from '../backends/endpoint';
import type { Endpoint } from '../backends/endpoint';
import { sameModel } from '../backends/ollama';
import { cleanProvider, PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';
import { customModel } from '../setup/hardware';
import type { LocalModelManager, Quality } from '../setup/localModel';
import { formatBytes } from '../setup/ollamaInstall';
import type { ApiKeyStore } from './apiKey';
import { CLOUD_ICON, LOCAL_ICON } from './icons';
import type { Privacy } from './privacy';
import { explainQuota } from './quota';
import type { QuotaView } from './quota';
import type { SetupAssistant } from './setup';

export type Mode = 'local' | 'cloud';
export type Trigger = 'auto' | 'manual';
/** Cuándo se usan las otras pestañas como contexto: `auto` es solo si este equipo tiene una gráfica compatible. */
export type OtherFilesSetting = 'auto' | 'on' | 'off';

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

/** Nombre del modelo elegido a mano en el ajuste inkfill.local.model; vacío si lo elige Inkfill. */
export function getLocalModel(): string {
	const model: unknown = vscode.workspace.getConfiguration('inkfill.local').get('model');
	return typeof model === 'string' ? model.trim() : '';
}

/** Guarda el modelo elegido a mano; con un texto vacío, vuelve a elegirlo Inkfill. */
export async function setLocalModel(name: string): Promise<void> {
	await vscode.workspace.getConfiguration('inkfill.local')
		.update('model', name === '' ? undefined : name, vscode.ConfigurationTarget.Global);
}

/** Dirección de Ollama en el ajuste inkfill.local.endpoint; undefined si no es válida. */
export function getEndpoint(): Endpoint | undefined {
	return parseEndpoint(vscode.workspace.getConfiguration('inkfill.local').get('endpoint'));
}

/** Ajuste inkfill.context.otherFiles. Cualquier otro valor cuenta como automático. */
export function getOtherFiles(): OtherFilesSetting {
	const setting: unknown = vscode.workspace.getConfiguration('inkfill.context').get('otherFiles');
	return setting === 'on' || setting === 'off' ? setting : 'auto';
}

/** Vuelve a la dirección por defecto de Ollama, en este equipo. */
export async function useDefaultEndpoint(): Promise<void> {
	await vscode.workspace.getConfiguration('inkfill.local').update('endpoint', undefined, vscode.ConfigurationTarget.Global);
}

/** Vuelve a los modelos recomendados. Primero la calidad: al revés, se cargaría un momento el que no toca. */
export async function useRecommended(quality: Quality): Promise<void> {
	await setQuality(quality);
	if (getLocalModel() !== '') {
		await setLocalModel('');
	}
}

/**
 * Elige el modelo local: Rápido, Calidad o cualquiera de los descargados que sepa rellenar huecos. Si falta
 * descargar el de Calidad, lo ofrece y no cambia nada.
 */
export async function selectModel(
	localModel: LocalModelManager,
	setup: SetupAssistant,
	log: vscode.LogOutputChannel,
): Promise<void> {
	const { active, recommendation: { fast, quality } } = localModel;
	const installed = await localModel.installed();
	const describe = (name: string): string | undefined => (sameModel(name, active.name) ? vscode.l10n.t('Current') : undefined);
	const apply = async (change: Promise<void>): Promise<void> => {
		await change;
		log.info(`Local model setting: ${getLocalModel() || getQuality()}`);
		// Si el ajuste ya tenía ese valor, VS Code no avisa del cambio.
		void localModel.refresh();
	};
	const items: MenuItem[] = [{
		label: vscode.l10n.t('Fast ({0})', fast.label),
		description: describe(fast.name),
		detail: vscode.l10n.t('Recommended for this computer: {0}', fast.name),
		run: () => apply(useRecommended('fast')),
	}];
	if (quality !== undefined) {
		items.push({
			label: vscode.l10n.t('Quality ({0})', quality.label),
			description: describe(quality.name),
			detail: vscode.l10n.t('Usually better suggestions, but slower: {0}', quality.name),
			run: async () => {
				if (await localModel.isMissing(quality)) {
					await setup.offerQuality(quality);
				} else if (await setup.acceptLicense(quality)) {
					await apply(useRecommended('quality'));
				}
			},
		});
	}
	const others = (installed ?? []).filter(({ name, canFill }) => canFill
		&& !sameModel(name, fast.name) && (quality === undefined || !sameModel(name, quality.name)));
	if (others.length > 0) {
		items.push({
			label: vscode.l10n.t('Downloaded in Ollama'), kind: vscode.QuickPickItemKind.Separator, run: async () => {},
		});
	}
	for (const { name, parameters, bytes } of others) {
		items.push({
			label: name,
			description: describe(name),
			detail: [parameters, formatBytes(bytes)].filter((part) => part !== undefined).join(' · '),
			run: async () => {
				if (await setup.acceptLicense(customModel(name, parameters))) {
					await apply(setLocalModel(name));
				}
			},
		});
	}
	const picked = await vscode.window.showQuickPick(items, {
		title: vscode.l10n.t('Inkfill: Local model'),
		placeHolder: installed === undefined
			? vscode.l10n.t('Ollama is not responding, so your other models are not listed.')
			: vscode.l10n.t('Your Ollama models that can fill in code are listed too.'),
	});
	await picked?.run();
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

/** Modelo local en uso, por ejemplo "Fast (1.5B)" o el nombre del que se eligió a mano. */
function describeModel({ active, recommendation: { fast, quality } }: LocalModelManager): string {
	if (active.name === fast.name) {
		return vscode.l10n.t('Fast ({0})', fast.label);
	}
	return active.name === quality?.name ? vscode.l10n.t('Quality ({0})', quality.label) : active.name;
}

/** Muestra el menú y ejecuta la opción elegida. */
export async function showMenu(
	apiKey: ApiKeyStore,
	privacy: Privacy,
	localModel: LocalModelManager,
	setup: SetupAssistant,
	quota: QuotaView,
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
	const { name, usageUrl } = PROVIDERS[provider];
	const hasKey = await apiKey.has(provider);
	// La cuota solo se consulta si la nube está en uso.
	const usesCloud = mode === 'cloud' && !privacy.localOnly && hasKey && privacy.hasConsent(provider);
	if (usesCloud) {
		await quota.refresh();
	}
	const endpoint = getEndpoint();
	// Undefined si Ollama corre en este equipo.
	const otherComputer = endpoint?.remote === true ? endpoint.host : undefined;
	const items: MenuItem[] = [];
	if (mode === 'local') {
		items.push({
			label: `${CLOUD_ICON} ${vscode.l10n.t('Switch to Cloud')}`,
			detail: vscode.l10n.t('Suggestions from {0}. The first time, it shows what is sent.', name),
			run: () => switchToCloud(apiKey, privacy, log),
		});
	} else {
		if (!privacy.hasConsent(provider) || !hasKey) {
			items.push({
				label: `${CLOUD_ICON} ${vscode.l10n.t('Finish Cloud Setup')}`,
				detail: vscode.l10n.t('Cloud is on, but the {0} privacy notice or API key is missing.', name),
				run: () => switchToCloud(apiKey, privacy, log),
			});
		}
		items.push({
			label: `${LOCAL_ICON} ${vscode.l10n.t('Switch to Local')}`,
			detail: otherComputer === undefined
				? vscode.l10n.t('Suggestions from Ollama on this machine. Nothing leaves your computer.')
				: vscode.l10n.t('Suggestions from Ollama on {0}. The code around the cursor is sent there.', otherComputer),
			run: () => switchToLocal(log),
		});
	}
	items.push({
		label: `$(zap) ${vscode.l10n.t('Automatic suggestions')}`,
		description: getTrigger() === 'auto' ? vscode.l10n.t('On') : vscode.l10n.t('Off'),
		detail: vscode.l10n.t('Local suggests when you stop typing. In Cloud mode, only the shortcut (Alt+\\) asks for a suggestion.'),
		run: () => toggleTrigger(log),
	});
	items.push({
		label: `$(chip) ${vscode.l10n.t('Local model')}`,
		description: describeModel(localModel),
		detail: vscode.l10n.t('Choose the model that writes the local suggestions.'),
		run: () => selectModel(localModel, setup, log),
	});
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
	const quotaText = usesCloud ? quota.text() : undefined;
	if (quotaText !== undefined) {
		items.push({
			label: `$(dashboard) ${vscode.l10n.t('{0} quota', name)}`,
			description: quotaText,
			detail: explainQuota(provider),
			run: () => vscode.env.openExternal(vscode.Uri.parse(usageUrl)),
		});
	}
	const setKey = provider === 'openrouter' ? vscode.l10n.t('Connect to {0}', name) : vscode.l10n.t('Set {0} API Key', name);
	items.push({
		label: `$(key) ${hasKey ? vscode.l10n.t('Replace {0} API Key', name) : setKey}`,
		run: () => apiKey.prompt(provider),
	});
	if (hasKey) {
		items.push({ label: `$(trash) ${vscode.l10n.t('Remove {0} API Key', name)}`, run: () => apiKey.remove(provider) });
	}
	items.push({
		label: `$(lock) ${vscode.l10n.t('This project: Local only')}`,
		description: privacy.localOnly ? vscode.l10n.t('On') : vscode.l10n.t('Off'),
		detail: otherComputer === undefined
			? vscode.l10n.t('Its code is never sent to the cloud, even in Cloud mode.')
			: vscode.l10n.t('Its code never leaves this computer. With Ollama on {0}, that means no suggestions.', otherComputer),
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
