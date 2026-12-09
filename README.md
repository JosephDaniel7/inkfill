# Inkfill

Extensión de VS Code para autocompletar código con IA (inteligencia artificial): local primero, con Ollama, y nube opcional.

> **Estado:** en desarrollo. Ya funciona el modo local con disparo manual. Todavía no está publicada en el Marketplace.

## Qué hace hoy

- **Sugerencias locales:** pulsas `Alt+\` y aparece una sugerencia en gris; Tab la acepta. La genera un modelo que corre en tu propio equipo con [Ollama](https://ollama.com): tu código no sale de él.
- **Barra de estado:** indica si el modelo está cargando, listo o con error, y cuánto tardó la última sugerencia.
- **Precarga:** al abrir VS Code, el modelo se carga en memoria para que la primera sugerencia sea rápida.

Más adelante llegarán el disparo automático mientras escribes y un modo nube opcional, que solo se usará si lo activas y aceptas el aviso de privacidad.

## Requisitos

- [Ollama](https://ollama.com) en marcha en `http://localhost:11434`.
- El modelo `qwen2.5-coder:1.5b-base-q8_0`:

  ```bash
  ollama pull qwen2.5-coder:1.5b-base-q8_0
  ```

## Ajustes

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| `inkfill.context.linesBefore` | 150 | Líneas antes del cursor que se envían al modelo (de 10 a 1000). |
| `inkfill.context.linesAfter` | 50 | Líneas después del cursor que se envían al modelo (de 0 a 500). |

Si `Alt+\` no te resulta cómodo, cámbialo en los atajos de teclado (Ctrl+K Ctrl+S): busca "Trigger Inline Suggestion".

## Desarrollo

Necesitas Node.js y VS Code.

1. Instala las dependencias de desarrollo con `npm install`.
2. Abre la carpeta en VS Code e instala las extensiones recomendadas. F5 necesita `connor4312.esbuild-problem-matchers`.
3. Pulsa F5: se abre una ventana de desarrollo con la extensión cargada.
4. En esa ventana, abre un archivo `.ts`, escribe el inicio de una función y pulsa `Alt+\`.

Comandos útiles:

- `npm test`: compila y ejecuta las pruebas unitarias.
- `npm run compile`: revisa tipos y estilo, y empaqueta la extensión en `dist/extension.js`.

## Licencia

Por definir.
