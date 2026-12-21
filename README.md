# Inkfill

Extensión de VS Code para autocompletar código con IA (inteligencia artificial): local primero, con Ollama, y nube opcional.

> **Estado:** en desarrollo. Funcionan el modo local y el modo nube, los dos con disparo manual. Todavía no está publicada en el Marketplace.

## Qué hace hoy

- **Sugerencias locales:** pulsas `Alt+\` y aparece una sugerencia en gris; Tab la acepta. La genera un modelo que corre en tu propio equipo con [Ollama](https://ollama.com): tu código no sale de él.
- **Modo nube opcional:** pide las sugerencias a modelos gratuitos de [OpenRouter](https://openrouter.ai). Viene apagado y solo se usa si lo activas y aceptas el aviso de privacidad.
- **Barra de estado:** indica el modo (local o nube), si el modelo está cargando, listo o con error, y cuánto tardó la última sugerencia. Un clic abre el menú.
- **Precarga:** al abrir VS Code, el modelo se carga en memoria para que la primera sugerencia sea rápida.

Más adelante llegará el disparo automático mientras escribes.

## Requisitos

- [Ollama](https://ollama.com) en marcha en `http://localhost:11434`.
- El modelo `qwen2.5-coder:1.5b-base-q8_0`:

  ```bash
  ollama pull qwen2.5-coder:1.5b-base-q8_0
  ```

## Modo nube (opcional)

Viene apagado. Para activarlo:

1. Crea una key en [OpenRouter](https://openrouter.ai/settings/keys). Ponle un límite de gasto bajo, por ejemplo USD 1.
2. Haz clic en Inkfill en la barra de estado y elige "Switch to Cloud".
3. Lee y acepta el aviso de privacidad, y pega la key. Se guarda en el almacenamiento seguro de VS Code.

Para volver, elige "Switch to Local" en el mismo menú.

**Los modelos gratuitos suelen estar saturados.** Si la nube falla o tarda más de 5 segundos, responde el modelo local y la barra muestra un aviso. Si se alcanza un límite, la nube queda en pausa un minuto o hasta la hora que indique OpenRouter. Al revés nunca ocurre: si falla el modelo local, tu código no va a la nube.

Sin créditos comprados, OpenRouter permite 50 solicitudes gratuitas al día y 20 por minuto (diciembre de 2026).

### Privacidad

- **Modo local:** tu código no sale de tu equipo.
- **Qué se envía en modo nube:** al pedir una sugerencia, el lenguaje del archivo y el código alrededor del cursor: por defecto, hasta 150 líneas antes y 50 después, y nunca más de 8.000 caracteres. Un archivo corto puede caber entero.
- **Quién lo recibe:** OpenRouter, que lo pasa al proveedor del modelo. Con los modelos por defecto es Google AI Studio que, según OpenRouter, guarda los datos 55 días y no entrena con ellos. Google recibe también un identificador de tu cuenta de OpenRouter convertido en un código (*hash*). Si cambias los modelos, revisa las condiciones de su proveedor.
- **Archivos que nunca se envían:** `.env`, `.env.*`, `*.env`, `*.pem`, `*.key` y claves SSH como `id_rsa` o `id_ed25519`. Se reconocen por el nombre: una clave escrita en otro archivo sí se enviaría.
- **Solo local:** la opción "This project: Local only" del menú impide que el código de ese proyecto vaya a la nube.

## Ajustes

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| `inkfill.mode` | `local` | De dónde salen las sugerencias: `local` o `cloud`. |
| `inkfill.cloud.models` | Gemma 4 26B y 31B gratuitas | Modelos de OpenRouter, en orden de preferencia. Un modelo de pago se cobraría a tu cuenta. |
| `inkfill.context.linesBefore` | 150 | Líneas antes del cursor que se envían al modelo (de 10 a 1000). |
| `inkfill.context.linesAfter` | 50 | Líneas después del cursor que se envían al modelo (de 0 a 500). |

`inkfill.mode` e `inkfill.cloud.models` solo se cambian en tus ajustes de usuario: así, un proyecto no puede activar la nube por su cuenta.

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
