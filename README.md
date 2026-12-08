# Inkfill

Extensión de VS Code para autocompletar código con IA (inteligencia artificial): local primero, con Ollama, y nube opcional.

> **Estado:** en desarrollo. Por ahora solo trae el esqueleto de la extensión y un comando de prueba, "Hello World".

## Cómo funcionará

- **Local primero:** las sugerencias salen de un modelo que corre en tu propio equipo con [Ollama](https://ollama.com).
- **Nube opcional:** solo si la activas y aceptas el aviso de privacidad.

## Desarrollo

Necesitas Node.js y VS Code.

1. Instala las dependencias de desarrollo con `npm install`.
2. Abre la carpeta en VS Code e instala las extensiones recomendadas. F5 necesita `connor4312.esbuild-problem-matchers`.
3. Pulsa F5: se abre una ventana de desarrollo con la extensión cargada.
4. En esa ventana, abre la paleta de comandos (Ctrl+Shift+P) y ejecuta "Hello World".

## Licencia

Por definir.
