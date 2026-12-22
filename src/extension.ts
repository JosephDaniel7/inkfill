// Punto de entrada de la extensión. VS Code llama a activate() al terminar de arrancar (onStartupFinished).

import * as vscode from 'vscode';
import { CloudflareBackend } from './backends/cloudflare';
import { GeminiBackend } from './backends/gemini';
import { CloudError } from './backends/openaiCompatible';
import { OllamaBackend } from './backends/ollama';
import { cleanModelList, OpenRouterBackend } from './backends/openrouter';
import { PROVIDERS } from './backends/providers';
import type { ProviderId } from './backends/providers';
import { QuotaTracker } from './backends/quota';
import { SimulatedFailureBackend } from './backends/simulated';
import type { Backend } from './backends/types';
import { OtherFiles } from './completion/otherFiles';
import { InkfillCompletionProvider } from './completion/provider';
import { isSensitiveFile } from './completion/sensitive';
import { Router } from './router';
import type { RouteState } from './router';
import { detectHardware } from './setup/hardware';
import { LocalModelManager } from './setup/localModel';
import type { LocalModelEvent } from './setup/localModel';
import { ApiKeyStore } from './ui/apiKey';
import { createLog, describeForLog } from './ui/log';
import {
	getEndpoint, getLocalModel, getMode, getOtherFiles, getProvider, getQuality, isEnabled, selectModel, selectProvider, setEnabled,
	showMenu, switchToCloud, toggleMode,
} from './ui/menu';
import { Privacy } from './ui/privacy';
import { describeQuota } from './ui/quota';
import { SetupAssistant } from './ui/setup';
import { InkfillStatusBar } from './ui/statusBar';

export function activate(context: vscode.ExtensionContext): void {
	const log = createLog();
	const status = new InkfillStatusBar();
	// Al cerrar la extensión se cortan las peticiones que no dependen de una sugerencia, como cargar el modelo.
	const lifetime = new AbortController();
	const apiKey = new ApiKeyStore(context.secrets, log, lifetime.signal);
	const privacy = new Privacy(context.globalState, context.workspaceState, log);
	context.subscriptions.push(log, status, privacy, { dispose: () => lifetime.abort() });

	// Backends: Ollama, en esta máquina salvo que el ajuste diga otra, y un proveedor de nube. El router elige en cada petición.
	const ollama = new OllamaBackend({
		model: () => localModel.active.name,
		endpoint: getEndpoint,
		confirmed: (endpoint) => privacy.allowsEndpoint(endpoint),
		lifetime: lifetime.signal,
	});
	status.setEndpoint(getEndpoint());
	// Cuota de la nube: cada backend informa de lo que gasta.
	const quota = new QuotaTracker({
		storage: context.globalState,
		getOpenRouterKey: () => apiKey.get('openrouter'),
		onChange: () => {
			status.setQuota(quotaText);
			const text = quotaText();
			if (text !== undefined) {
				log.debug(`${PROVIDERS[getProvider()].name}: ${text}`);
			}
		},
		lifetime: lifetime.signal,
	});
	// Las credenciales y los ajustes se leen en cada petición: un cambio vale para la siguiente.
	const clouds: Record<ProviderId, Backend> = {
		cloudflare: new CloudflareBackend({
			getApiKey: () => apiKey.get('cloudflare'),
			getAccountId: () => apiKey.getAccountId(),
			meter: quota.meter('cloudflare'),
		}),
		gemini: new GeminiBackend({ getApiKey: () => apiKey.get('gemini'), meter: quota.meter('gemini') }),
		openrouter: new OpenRouterBackend({
			models: () => cleanModelList(vscode.workspace.getConfiguration('inkfill.cloud').get('models')),
			getApiKey: () => apiKey.get('openrouter'),
			meter: quota.meter('openrouter'),
		}),
	};
	// En la ventana de desarrollo (F5), la nube va envuelta para poder simular fallos sin usar la red.
	const simulated = context.extensionMode === vscode.ExtensionMode.Development
		? {
			cloudflare: new SimulatedFailureBackend(clouds.cloudflare),
			gemini: new SimulatedFailureBackend(clouds.gemini),
			openrouter: new SimulatedFailureBackend(clouds.openrouter),
		}
		: undefined;
	const router = new Router(ollama, simulated ?? clouds);
	const quotaText = (): string | undefined => describeQuota(quota.get(getProvider()), router.pausedUntil(getProvider()));
	status.setQuota(quotaText);

	// Modelo local: se elige según el equipo y el ajuste, y se carga al arrancar para que la primera sugerencia
	// sea rápida. En Nube también se carga, porque Local es el respaldo, pero la barra no lo muestra.
	const usesLocal = (): boolean => getMode() === 'local' || privacy.localOnly;
	let showsLoading = false;
	const onLocalModel = (event: LocalModelEvent): void => {
		const { model } = event;
		switch (event.kind) {
			case 'loading':
				log.info(`Loading ${model.name}`);
				status.setModel(model);
				showsLoading = usesLocal();
				if (showsLoading) {
					status.setBusy('loading');
				}
				break;
			case 'ready':
				log.info(`Model ready in ${event.ms} ms`);
				if (event.fitsInGpu === false) {
					log.warn(`${model.name} does not fit in the graphics card: part of it runs on the CPU`);
				}
				status.setModel(model, event.fitsInGpu === false);
				if (showsLoading) {
					status.setReady();
				}
				break;
			case 'failed':
				log.error(`Cannot load ${model.name}: ${describeForLog(event.err)}`);
				if (showsLoading) {
					status.setError(event.err);
				}
				break;
			case 'missing':
				log.warn(`${model.name} is not downloaded: using the Fast model`);
				void setup.offerQuality(model);
				break;
			case 'license':
				log.warn(`${model.name} needs its license accepted: using the Fast model`);
				void setup.offerLicense(model);
				break;
			case 'custom-problem':
				log.warn(`Cannot use ${model.name} (${event.problem}): using the recommended model`);
				void setup.offerCustom(model, event.problem);
				break;
		}
	};
	const localModel: LocalModelManager = new LocalModelManager({
		ollama,
		detect: detectHardware,
		enabled: isEnabled,
		quality: getQuality,
		custom: getLocalModel,
		licenseAccepted: (model) => setup.hasLicense(model),
		onEvent: onLocalModel,
		lifetime: lifetime.signal,
	});
	const setup = new SetupAssistant({
		ollama,
		localModel,
		privacy,
		globalState: context.globalState,
		usesLocal,
		useCloud: () => switchToCloud(apiKey, privacy, log),
		lifetime: lifetime.signal,
		log,
	});
	const modelChosen = localModel.start();
	void modelChosen.then(() => setup.offerAtStartup());

	// Comandos del menú; también se pueden usar desde la paleta de comandos.
	context.subscriptions.push(
		vscode.commands.registerCommand('inkfill.showMenu', () => showMenu(apiKey, privacy, localModel, setup, {
			refresh: () => quota.refresh(getProvider()),
			text: quotaText,
		}, log)),
		vscode.commands.registerCommand('inkfill.setup', async () => {
			await modelChosen;
			await setup.run();
		}),
		vscode.commands.registerCommand('inkfill.toggleEnabled', () => setEnabled(!isEnabled(), log)),
		vscode.commands.registerCommand('inkfill.toggleMode', () => toggleMode(apiKey, privacy, log)),
		vscode.commands.registerCommand('inkfill.selectModel', async () => {
			await modelChosen;
			await selectModel(localModel, setup, log);
		}),
		vscode.commands.registerCommand('inkfill.selectProvider', () => selectProvider(apiKey, privacy, log)),
		vscode.commands.registerCommand('inkfill.setApiKey', () => apiKey.prompt(getProvider())),
		vscode.commands.registerCommand('inkfill.removeApiKey', () => apiKey.remove(getProvider())),
		vscode.commands.registerCommand('inkfill.toggleLocalOnly', () => privacy.toggleLocalOnly()),
	);

	// Comandos solo para la ventana de desarrollo: fuera de ella no se registran ni aparecen.
	if (simulated !== undefined) {
		vscode.commands.executeCommand('setContext', 'inkfill.dev', true);
		context.subscriptions.push(
			vscode.commands.registerCommand('inkfill.dev.simulateQuotaExhausted', () => {
				// Un 429 falso sin hora de reintento: el router pausa el proveedor elegido 60 s y responde Local.
				simulated[getProvider()].failNext(new CloudError('rate-limited', 'HTTP 429: simulated quota exhausted', 429));
				log.info('Dev: the next cloud request will fail with a simulated 429');
				vscode.window.showInformationMessage(
					vscode.l10n.t('Inkfill (dev): the next cloud suggestion will fail as if the quota were exhausted.'),
				);
			}),
			vscode.commands.registerCommand('inkfill.dev.resetPrivacyNotice', async () => {
				await privacy.resetConsent();
				vscode.window.showInformationMessage(
					vscode.l10n.t('Inkfill (dev): privacy notice reset. It appears again the next time you switch to Cloud.'),
				);
			}),
		);
	}

	// La barra refleja el modo, el proveedor, "solo local" y si la nube está lista. Se actualiza
	// cuando cambian los ajustes, el aviso, "solo local" o la key.
	const refreshMode = (): void => {
		const provider = getProvider();
		void apiKey.has(provider).then((hasKey) => status.setMode({
			mode: getMode(),
			provider,
			localOnly: privacy.localOnly,
			cloudReady: privacy.hasConsent(provider) && hasKey,
		}));
	};
	refreshMode();
	let enabled = isEnabled();
	status.setEnabled(enabled);
	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration((event) => {
			// Solo cuenta el valor general: si cambia para un lenguaje, los demás siguen usando el modelo.
			if (event.affectsConfiguration('inkfill.enabled') && isEnabled() !== enabled) {
				enabled = !enabled;
				status.setEnabled(enabled);
				void localModel.refresh();
			}
			if (event.affectsConfiguration('inkfill.mode') || event.affectsConfiguration('inkfill.cloud.provider')) {
				refreshMode();
			}
			if (event.affectsConfiguration('inkfill.local.endpoint')) {
				status.setEndpoint(getEndpoint());
				void localModel.move();
				if (isEnabled()) {
					void setup.checkEndpoint();
				}
			}
			if (event.affectsConfiguration('inkfill.local.quality') || event.affectsConfiguration('inkfill.local.model')) {
				void localModel.refresh();
			}
		}),
		privacy.onDidChange(refreshMode),
		apiKey.onDidChange((provider) => {
			// Lo que se sabía era de la key anterior: su límite y su cuota.
			router.resume(provider);
			quota.forget(provider);
			refreshMode();
		}),
	);

	// Lo que decide la ruta de cada petición: modo, aviso, "solo local", archivo sensible y key.
	// El proveedor se lee una sola vez: el aviso y la key que se comprueban son siempre los suyos.
	const routeState = async (document: vscode.TextDocument): Promise<RouteState> => {
		// Al arrancar, espera a saber qué modelo toca, para no cargar otro. Después no espera nada.
		await modelChosen;
		const provider = getProvider();
		return {
			mode: getMode(),
			provider,
			consent: privacy.hasConsent(provider),
			localOnly: privacy.localOnly,
			sensitive: isSensitiveFile(document.fileName),
			hasKey: await apiKey.has(provider),
		};
	};

	// Las otras pestañas alargan lo que lee el modelo: en automático, solo con una gráfica y con Ollama en este equipo.
	const otherFiles = new OtherFiles(() => {
		const setting = getOtherFiles();
		return setting === 'on' || (setting === 'auto' && localModel.usesGpu && getEndpoint()?.remote === false);
	});

	// Archivos guardados y sin guardar; el proveedor decide cuándo responder.
	context.subscriptions.push(
		vscode.languages.registerInlineCompletionItemProvider(
			[{ scheme: 'file' }, { scheme: 'untitled' }],
			new InkfillCompletionProvider(router, routeState, () => localModel.active.name, otherFiles, status, log),
		),
	);
}

export function deactivate(): void {}
