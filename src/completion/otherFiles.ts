// Fragmentos de las otras pestañas abiertas del mismo proyecto, para el modelo local. Solo lee documentos que VS Code
// ya tiene abiertos: no busca en el disco. Qué fragmentos se eligen lo decide neighbors.ts.

import * as vscode from 'vscode';
import { describeOtherFiles, sameFamily, StableText, supportsLanguage } from './neighbors';
import { isSensitiveFile } from './sensitive';

/** Límites para no gastar tiempo en cada pausa: archivos que se miran y tamaño de cada uno. */
const MAX_FILES = 20;
const MAX_FILE_CHARS = 200_000;

export class OtherFiles {
	/** Se pueden usar, según el ajuste y el equipo. */
	private readonly enabled: () => boolean;
	private readonly stable = new StableText();

	constructor(enabled: () => boolean) {
		this.enabled = enabled;
	}

	/** Fragmentos para una petición, ya escritos como comentarios; un texto vacío si no hay ninguno. */
	describe(document: vscode.TextDocument, line: number, prefix: string, suffix: string): string {
		if (!this.enabled() || !supportsLanguage(document.languageId)) {
			return '';
		}
		const others = openInProject(document);
		// Se vuelven a elegir si cambia alguno de esos archivos, no con cada tecla en este.
		const key = [document, ...others].map((other) => `${other.uri} ${other === document ? '' : other.version}`).join('\n');
		return this.stable.get(key, line, () => describeOtherFiles(
			prefix,
			suffix,
			document.languageId,
			others.map((other) => ({ path: vscode.workspace.asRelativePath(other.uri, false), text: other.getText() })),
		));
	}
}

/** Los archivos abiertos en otras pestañas que son del mismo proyecto y lenguaje. Los sensibles nunca. */
function openInProject(document: vscode.TextDocument): vscode.TextDocument[] {
	const folder = vscode.workspace.getWorkspaceFolder(document.uri);
	if (folder === undefined) {
		return [];
	}
	const inTabs = new Set<string>();
	for (const { input } of vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs)) {
		if (input instanceof vscode.TabInputText) {
			inTabs.add(input.uri.toString());
		}
	}
	return vscode.workspace.textDocuments.filter((other) => other !== document
		&& other.uri.scheme === 'file'
		&& inTabs.has(other.uri.toString())
		&& vscode.workspace.getWorkspaceFolder(other.uri) === folder
		&& sameFamily(other.languageId, document.languageId)
		&& !isSensitiveFile(other.fileName)
		&& other.offsetAt(other.lineAt(other.lineCount - 1).range.end) <= MAX_FILE_CHARS,
	).slice(0, MAX_FILES);
}
