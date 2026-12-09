// Pruebas del corte dinámico (stop). Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeStop } from '../completion/stop';

test('usa la primera línea no vacía después del cursor (ejemplo de PLAN.md)', () => {
	assert.deepEqual(computeStop('\n}'), ['\n}']);
});

test('conserva la sangría exacta', () => {
	assert.deepEqual(computeStop('\n    }\n  return x;\n}'), ['\n    }']);
});

test('salta las líneas vacías o con solo espacios', () => {
	assert.deepEqual(computeStop('\n\n   \n  next();'), ['\n  next();']);
});

test('ignora el resto de la línea del cursor', () => {
	assert.deepEqual(computeStop(');\n}'), ['\n}']);
});

test('quita los espacios y el \\r del final (archivos de Windows)', () => {
	assert.deepEqual(computeStop('\r\n  }  \r\n'), ['\n  }']);
});

test('sin una línea siguiente no vacía no hay stop', () => {
	assert.deepEqual(computeStop(''), []);
	assert.deepEqual(computeStop('  // resto de la línea'), []);
	assert.deepEqual(computeStop('\n\n  \n'), []);
});
