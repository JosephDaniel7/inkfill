// Corte dinámico (PLAN.md §4.1): la generación se detiene al llegar a la primera línea
// no vacía que sigue a la línea del cursor, con su sangría exacta. Función pura: sin vscode.

/**
 * Devuelve las secuencias de parada para un sufijo (el código después del cursor).
 * Ejemplo: con el sufijo "\n}" devuelve ["\n}"].
 * Si no hay una línea siguiente no vacía, devuelve [] y queda solo el post-procesado.
 */
export function computeStop(suffix: string): string[] {
	// La primera línea del sufijo es el resto de la línea del cursor: no cuenta.
	const nextLines = suffix.split('\n').slice(1);
	for (const line of nextLines) {
		// Sin espacios ni \r al final (archivos de Windows); la sangría del principio se conserva.
		const clean = line.trimEnd();
		if (clean !== '') {
			return ['\n' + clean];
		}
	}
	return [];
}
