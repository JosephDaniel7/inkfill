// Archivos sensibles: nunca se envían a la nube, aunque el modo sea Nube. Función pura: sin vscode.

/** Nombres que pueden contener secretos. Se comparan en minúsculas. */
const SENSITIVE_PATTERNS = [
	/\.env$/, // .env y nombre.env (por ejemplo, prod.env)
	/^\.env\./, // .env.local, .env.production, etc.
	/\.(pem|key)$/, // certificados y claves privadas
	/^id_(rsa|dsa|ecdsa|ed25519)/, // claves SSH (id_rsa, id_rsa.pub, id_ed25519…)
];

/**
 * Devuelve true si el archivo es sensible. Acepta la ruta completa (de Linux o de Windows)
 * o solo el nombre, y compara solo el nombre, sin distinguir mayúsculas.
 */
export function isSensitiveFile(path: string): boolean {
	const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase();
	return SENSITIVE_PATTERNS.some((pattern) => pattern.test(name));
}
