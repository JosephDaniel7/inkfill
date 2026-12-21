// Punto de entrada de la extensión. VS Code llama a activate() al terminar de arrancar (onStartupFinished).

import * as vscode from 'vscode';
import { CloudflareBackend } from './backends/cloudflare';
import { GeminiBackend } from './backends/gemini';
import { CloudError } from './backends/openaiCompatible';
import { OLLAMA_MODEL, OllamaBackend } from './backends/ollama';
import { cleanModelList, OpenRouterBackend } from './backends/openrouter';
import { SimulatedFailureBackend } from './backends/simulated';
import { InkfillCompletionProvider } from './completion/provider';
import { isSensitiveFile } from './completion/sensitive';
import { Router } from './router';
import type { RouteState } from './router';
import { ApiKeyStore } from './ui/apiKey';
import { createLog, describeForLog } from './ui/log';
import { getMode, showMenu, toggleMode } from './ui/menu';
import { Privacy } from './ui/privacy';
import { InkfillStatusBar } from './ui/statusBar';

export function activate(context: vscode.ExtensionContext): void {
	const log = createLog();
	const status = new InkfillStatusBar();
	const apiKey = new ApiKeyStore(context.secrets, log);
	const privacy = new Privacy(context.globalState, context.workspaceState, log);
	context.subscriptions.push(log, status, privacy);

	// Backends: Ollama en esta máquina y OpenRouter en la nube. El router elige en cada petición.
	const ollama = new OllamaBackend();
	const openrouter = new OpenRouterBackend({
		// Se leen en cada petición: los cambios de ajustes o de key valen para la siguiente.
		models: () => cleanModelList(vscode.workspace.getConfiguration('inkfill.cloud').get('models')),
		getApiKey: () => apiKey.get(),
	});
	// En la ventana de desarrollo (F5), la nube va envuelta para poder simular fallos sin usar la red.
	const simulated = context.extensionMode === vscode.ExtensionMode.Development
		? new SimulatedFailureBackend(openrouter)
		: undefined;
	// Cloudflare y Gemini todavía no se pueden elegir: sin credenciales, nunca se conectan.
	const none = async (): Promise<undefined> => undefined;
	const router = new Router(ollama, {
		cloudflare: new CloudflareBackend({ getApiKey: none, getAccountId: none }),
		gemini: new GeminiBackend({ getApiKey: none }),
		openrouter: simulated ?? openrouter,
	});

	// Comandos del menú; también se pueden usar desde la paleta de comandos.
	context.subscriptions.push(
		vscode.commands.registerCommand('inkfill.showMenu', () => showMenu(apiKey, privacy, log)),
		vscode.commands.registerCommand('inkfill.toggleMode', () => toggleMode(apiKey, privacy, log)),
		vscode.commands.registerCommand('inkfill.setApiKey', () => apiKey.prompt()),
		vscode.commands.registerCommand('inkfill.removeApiKey', () => apiKey.remove()),
		vscode.commands.registerCommand('inkfill.toggleLocalOnly', () => privacy.toggleLocalOnly()),
	);

	// Comandos solo para la ventana de desarrollo: fuera de ella no se registran ni aparecen.
	if (simulated !== undefined) {
		vscode.commands.executeCommand('setContext', 'inkfill.dev', true);
		context.subscriptions.push(
			vscode.commands.registerCommand('inkfill.dev.simulateQuotaExhausted', () => {
				// Un 429 falso sin hora de reintento: el router pausa la nube 60 s y responde Local.
				simulated.failNext(new CloudError('rate-limited', 'HTTP 429: simulated quota exhausted', 429));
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

	// La barra refleja el modo, "solo local" y si la nube está lista. Se actualiza cuando cambia
	// el ajuste, el aviso, "solo local" o la key.
	const refreshMode = (): void => {
		apiKey.get().then(
			(key) => status.setMode({
				mode: getMode(),
				localOnly: privacy.localOnly,
				cloudReady: privacy.hasConsent && key !== undefined,
			}),
			(err: unknown) => log.error(`Cannot read the API key: ${describeForLog(err)}`),
		);
	};
	refreshMode();
	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('inkfill.mode')) {
				refreshMode();
			}
		}),
		privacy.onDidChange(refreshMode),
		apiKey.onDidChange(refreshMode),
	);

	// Lo que decide la ruta de cada petición: modo, aviso, "solo local", archivo sensible y key.
	const routeState = async (document: vscode.TextDocument): Promise<RouteState> => ({
		mode: getMode(),
		provider: 'openrouter',
		consent: privacy.hasConsent,
		localOnly: privacy.localOnly,
		sensitive: isSensitiveFile(document.fileName),
		hasKey: (await apiKey.get()) !== undefined,
	});

	// Archivos guardados y sin guardar; el proveedor decide cuándo responder.
	context.subscriptions.push(
		vscode.languages.registerInlineCompletionItemProvider(
			[{ scheme: 'file' }, { scheme: 'untitled' }],
			new InkfillCompletionProvider(router, routeState, status, log),
		),
	);

	// Precarga: carga el modelo local en la GPU al arrancar para que la primera sugerencia sea rápida.
	// En Nube también se hace, porque Local es el respaldo, pero la barra no la muestra y un fallo
	// solo se registra. Se cancela si la extensión se desactiva antes de terminar.
	const preload = new AbortController();
	context.subscriptions.push({ dispose: () => preload.abort() });
	const quiet = getMode() === 'cloud' && !privacy.localOnly;
	if (!quiet) {
		status.setBusy('loading');
	}
	log.info(`Preloading ${OLLAMA_MODEL}`);
	const started = Date.now();
	ollama.preload(preload.signal).then(
		() => {
			if (!quiet) {
				status.setReady();
			}
			log.info(`Model ready in ${Date.now() - started} ms`);
		},
		(err: unknown) => {
			if (preload.signal.aborted) {
				return;
			}
			log.error(`Preload failed: ${describeForLog(err)}`);
			if (!quiet) {
				status.setError(err);
			}
		},
	);
}

export function deactivate(): void {}
