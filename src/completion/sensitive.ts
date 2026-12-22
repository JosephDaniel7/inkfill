// Archivos sensibles: nunca se envían a la nube, aunque el modo sea Nube. Función pura: sin vscode.

/** Nombres que pueden contener secretos. Se comparan en minúsculas. */
const SENSITIVE_PATTERNS = [
	/\.env$/, // .env y nombre.env (por ejemplo, prod.env)
	/^\.env([._-]|rc$)/, // .env.local, .env-prod, .envrc, etc.
	/\.(pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|ovpn)(\.(bak|old|orig))?$/, // certificados, claves y almacenes de claves
	/^id_(rsa|dsa|ecdsa|ed25519)/, // claves SSH (id_rsa, id_rsa.pub, id_ed25519…)
	/^(\.npmrc|\.yarnrc\.yml|\.pypirc|[._]netrc|\.git-credentials|\.htpasswd|\.pgpass|\.my\.cnf|\.dockercfg|kubeconfig(\.ya?ml)?)$/, // guardan contraseñas o tokens
	/^\.?(credentials?|secrets?)(\.|$)/, // credentials, secrets.yaml, .secrets, etc.
	/[._-](credentials?|secrets?)([._-].*)?\.(json|ya?ml|toml|ini|conf|properties|xml|txt)$/, // client_secret_123.json, app.secrets.yml, etc.
	/^service[._-]?account.*\.json$/, // claves de cuentas de servicio de Google
	/\.(tfvars|tfstate)(\.(json|backup))?$/, // valores y estado de Terraform
];

/**
 * Devuelve true si el archivo es sensible; ante la duda, también, porque solo se pierde la nube en ese archivo.
 * Acepta la ruta completa (de Linux o de Windows) o solo el nombre, y compara solo el nombre, sin distinguir mayúsculas.
 */
export function isSensitiveFile(path: string): boolean {
	const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase();
	return SENSITIVE_PATTERNS.some((pattern) => pattern.test(name));
}
