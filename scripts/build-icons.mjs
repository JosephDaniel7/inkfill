// Genera media/inkfill-icons.woff: los símbolos de Inkfill para la barra de estado, donde VS Code solo admite íconos
// de un color que vengan de una fuente. Se ejecuta a mano al cambiar un dibujo: node scripts/build-icons.mjs
//
// Son una gota para Local y una nube para Nube, con el cursor recortado, o con un "!" en los avisos. Los numerados son los pasos de la animación de
// carga: el mismo contorno, de vacío a lleno de tinta. Los nombres se declaran en package.json, en contributes.icons.

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// --- Dibujos, en una cuadrícula de 16 por 16 con el origen arriba a la izquierda ---

/** Grosor del contorno. */
const LINE = 1.15;
/** Hasta dónde llega la tinta en cada paso de la animación, de 0 a 1. */
const LEVELS = [0, 0.22, 0.42, 0.62, 0.82, 1];

/** Puntos de una curva cúbica, sin el primero. */
function curve([x0, y0], [x1, y1], [x2, y2], [x3, y3], steps = 18) {
	return Array.from({ length: steps }, (_, i) => {
		const t = (i + 1) / steps;
		const u = 1 - t;
		const mix = (a, b, c, d) => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d;
		return [mix(x0, x1, x2, x3), mix(y0, y1, y2, y3)];
	});
}

/** La gota: la misma del ícono de la extensión. */
function drop() {
	const [cx, cy, r] = [8, 9.5, 5.75];
	const half = [
		...curve([8, 0.6], [8.35, 0.6], [8.6, 0.8], [8.85, 1.1], 6),
		...curve([8.85, 1.1], [10.8, 3.2], [cx + r, 6.2], [cx + r, cy]),
		...arc(cx, cy, r, 0, 90),
	];
	const mirrored = half.slice(0, -1).reverse().map(([x, y]) => [16 - x, y]);
	return [...half, ...mirrored];
}

function arc(cx, cy, r, from, to, steps = 18) {
	return Array.from({ length: steps }, (_, i) => {
		const a = ((from + ((to - from) * (i + 1)) / steps) * Math.PI) / 180;
		return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
	});
}

/** La nube: la unión de tres círculos y su base, encogida `inset` por todos lados. */
function cloud(inset = 0) {
	const circles = [[4.1, 9.9, 3.5], [7.7, 6.9, 4.5], [12.1, 10, 3.4]].map(([x, y, r]) => [x, y, r - inset]);
	const [left, right, top, bottom] = [4.1, 12.1, 7, 13.4 - inset];
	const inside = (x, y) => y <= bottom
		&& (circles.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) <= r) || (x >= left && x <= right && y >= top));
	const [ox, oy] = [8, 9.6];
	return Array.from({ length: 180 }, (_, i) => {
		const a = (i * 2 * Math.PI) / 180;
		let [near, far] = [0, 12];
		while (far - near > 0.001) {
			const mid = (near + far) / 2;
			[near, far] = inside(ox + mid * Math.cos(a), oy + mid * Math.sin(a)) ? [mid, far] : [near, mid];
		}
		return [ox + near * Math.cos(a), oy + near * Math.sin(a)];
	});
}

/** El mismo contorno, `distance` hacia dentro. Descarta los puntos que se cruzan en las puntas. */
function shrink(points, distance) {
	const n = points.length;
	return points.map(([x, y], i) => {
		const [ax, ay] = points[(i + n - 1) % n];
		const [bx, by] = points[(i + 1) % n];
		const length = Math.hypot(bx - ax, by - ay);
		return [x - ((by - ay) / length) * distance, y + ((bx - ax) / length) * distance];
	}).filter(([x, y]) => points.every(([px, py]) => Math.hypot(px - x, py - y) > distance * 0.97));
}

/** La parte de un contorno que queda por debajo de una altura. */
function below(points, y) {
	const result = [];
	points.forEach(([bx, by], i) => {
		const [ax, ay] = points[(i + points.length - 1) % points.length];
		if (ay >= y !== by >= y) {
			result.push([ax + ((bx - ax) * (y - ay)) / (by - ay), y]);
		}
		if (by >= y) {
			result.push([bx, by]);
		}
	});
	return result;
}

/** El cursor de texto, que también es la "I" de Inkfill. */
function cursor(cx, top, bottom, width, line) {
	const [l, r, s] = [cx - width / 2, cx + width / 2, line / 2];
	return [
		[l, top], [r, top], [r, top + line], [cx + s, top + line], [cx + s, bottom - line], [r, bottom - line],
		[r, bottom], [l, bottom], [l, bottom - line], [cx - s, bottom - line], [cx - s, top + line], [l, top + line],
	];
}

/** El signo "!" de los avisos y los errores: la barra y el punto. */
function exclamation(cx, top, bottom, line) {
	const box = (y0, y1) => [[cx - line / 2, y0], [cx + line / 2, y0], [cx + line / 2, y1], [cx - line / 2, y1]];
	return [box(top, bottom - line - 0.9), box(bottom - line, bottom)];
}

const area = (points) => points.reduce((sum, [x, y], i) => {
	const [px, py] = points[(i + points.length - 1) % points.length];
	return sum + px * y - x * py;
}, 0);
const solid = (points) => (area(points) >= 0 ? points : [...points].reverse());
const hole = (points) => solid(points).reverse();

function filled(outer, inner, level) {
	const ys = inner.map(([, y]) => y);
	const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
	const ink = level === 0 ? [] : [solid(below(inner, bottom - (bottom - top) * level))];
	return [solid(outer), hole(inner), ...ink];
}

const dropOuter = drop();
const dropInner = shrink(dropOuter, LINE);
const cloudOuter = cloud();
const cloudInner = cloud(LINE);

const ICONS = [
	['inkfill-local', [solid(dropOuter), hole(cursor(8, 5.9, 12.9, 5, 1.5))]],
	['inkfill-cloud', [solid(cloudOuter), hole(cursor(8, 5.4, 11.7, 5, 1.5))]],
	...LEVELS.map((level, i) => [`inkfill-local-${i}`, filled(dropOuter, dropInner, level)]),
	...LEVELS.map((level, i) => [`inkfill-cloud-${i}`, filled(cloudOuter, cloudInner, level)]),
	['inkfill-local-alert', [solid(dropOuter), ...exclamation(8, 5.2, 13, 1.8).map(hole)]],
	['inkfill-cloud-alert', [solid(cloudOuter), ...exclamation(8, 4.4, 11.9, 1.8).map(hole)]],
];

// --- Fuente: tablas TrueType mínimas, comprimidas como WOFF ---

const EM = 1024;
const FIRST_CHAR = 0xe001;
const u16 = (...values) => Buffer.concat(values.map((v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff); return b; }));
const u32 = (...values) => Buffer.concat(values.map((v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; }));
const pad = (buffer) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4)]);

function glyph(contours) {
	const scaled = contours.map((points) => points.map(([x, y]) => [Math.round((x * EM) / 16), Math.round(((16 - y) * EM) / 16)]));
	const all = scaled.flat();
	const xs = all.map(([x]) => x);
	const ys = all.map(([, y]) => y);
	const deltas = (values) => u16(...values.map((v, i) => v - (values[i - 1] ?? 0)));
	let end = -1;
	return {
		points: all.length,
		contours: contours.length,
		data: pad(Buffer.concat([
			u16(contours.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)),
			u16(...scaled.map((points) => (end += points.length))),
			u16(0),
			Buffer.alloc(all.length, 1), // todos los puntos son rectos
			deltas(xs),
			deltas(ys),
		])),
	};
}

function nameTable(entries) {
	const texts = entries.map(([, text]) => Buffer.from(text, 'utf16le').swap16());
	let offset = 0;
	const records = entries.map(([id], i) => {
		const record = u16(3, 1, 0x409, id, texts[i].length, offset);
		offset += texts[i].length;
		return record;
	});
	return Buffer.concat([u16(0, entries.length, 6 + 12 * entries.length), ...records, ...texts]);
}

function buildFont(icons) {
	const glyphs = icons.map(([, contours]) => glyph(contours));
	const count = glyphs.length + 1; // el 0 es el símbolo vacío
	const lastChar = FIRST_CHAR + glyphs.length - 1;
	const offsets = [0, 0];
	glyphs.forEach(({ data }) => offsets.push(offsets.at(-1) + data.length));
	const cmap = u16(4, 32, 0, 4, 4, 1, 0, lastChar, 0xffff, 0, FIRST_CHAR, 0xffff, 1 - FIRST_CHAR, 1, 0, 0);
	const tables = {
		'OS/2': Buffer.concat([
			u16(4, EM, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0),
			Buffer.alloc(10), u32(0, 0, 0, 0), Buffer.from('INKF'),
			u16(0x40, FIRST_CHAR, lastChar, EM, 0, 0, EM, 0), u32(1, 0), u16(0, 0, 0, 32, 0),
		]),
		cmap: Buffer.concat([u16(0, 1, 3, 1), u32(12), cmap]),
		glyf: Buffer.concat(glyphs.map(({ data }) => data)),
		head: Buffer.concat([
			u32(0x10000, 0x10000, 0, 0x5f0f3cf5), u16(3, EM), Buffer.alloc(16), u16(0, 0, EM, EM, 0, 8, 2, 1, 0),
		]),
		hhea: Buffer.concat([u32(0x10000), u16(EM, 0, 0, EM, 0, 0, EM, 1, 0, 0, 0, 0, 0, 0, 0, count)]),
		hmtx: u16(...Array.from({ length: count }, () => [EM, 0]).flat()),
		loca: u32(...offsets),
		maxp: Buffer.concat([
			u32(0x10000),
			u16(count, Math.max(...glyphs.map((g) => g.points)), Math.max(...glyphs.map((g) => g.contours)), 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
		]),
		name: nameTable([[1, 'inkfill-icons'], [2, 'Regular'], [3, 'inkfill-icons'], [4, 'inkfill-icons'], [5, 'Version 1.0'], [6, 'inkfill-icons']]),
		post: Buffer.concat([u32(0x30000, 0), u16(0, 0), u32(0, 0, 0, 0, 0)]),
	};
	return woff(tables);
}

function checksum(buffer) {
	const data = pad(buffer);
	let sum = 0;
	for (let i = 0; i < data.length; i += 4) {
		sum = (sum + data.readUInt32BE(i)) >>> 0;
	}
	return sum;
}

function woff(tables) {
	const names = Object.keys(tables).sort();
	const directory = 12 + 16 * names.length;
	const power = 2 ** Math.floor(Math.log2(names.length));
	const total = names.reduce((sum, name) => sum + pad(tables[name]).length, directory);
	// La tabla "head" lleva una suma de control de toda la fuente sin comprimir.
	let position = directory;
	const sfnt = Buffer.concat([
		u32(0x10000), u16(names.length, power * 16, Math.log2(power), (names.length - power) * 16),
		...names.map((name) => {
			const entry = Buffer.concat([Buffer.from(name), u32(checksum(tables[name]), position, tables[name].length)]);
			position += pad(tables[name]).length;
			return entry;
		}),
		...names.map((name) => pad(tables[name])),
	]);
	const sums = names.map((name) => checksum(tables[name]));
	tables.head.writeUInt32BE((0xb1b0afba - checksum(sfnt)) >>> 0, 8);

	let offset = 44 + 20 * names.length;
	const entries = [];
	const bodies = [];
	names.forEach((name, i) => {
		const deflated = deflateSync(tables[name], { level: 9 });
		const body = deflated.length < tables[name].length ? deflated : tables[name];
		entries.push(Buffer.from(name), u32(offset, body.length, tables[name].length, sums[i]));
		bodies.push(pad(body));
		offset += pad(body).length;
	});
	const header = Buffer.concat([
		Buffer.from('wOFF'), u32(0x10000, offset), u16(names.length, 0), u32(total), u16(1, 0), u32(0, 0, 0, 0, 0),
	]);
	return Buffer.concat([header, ...entries, ...bodies]);
}

const font = buildFont(ICONS);
writeFileSync(new URL('../media/inkfill-icons.woff', import.meta.url), font);
ICONS.forEach(([name], i) => console.log(`${name}: \\${(FIRST_CHAR + i).toString(16).toUpperCase()}`));
console.log(`${font.length} bytes`);
