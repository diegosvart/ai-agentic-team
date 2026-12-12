/**
 * Frontmatter YAML del vault, sin dependencias.
 *
 * Soporta solo el subconjunto que usan las plantillas del vault (PROTOCOLO.md):
 * - `clave: valor` en el nivel superior, con comentarios `# ...` al final de la linea;
 * - escalares: texto, numeros, true/false, null/~, vacio (= null) y texto entre comillas;
 * - listas en linea `[a, b]` y mapas en linea `{ a: 1, b: 2 }` de escalares;
 * - listas en bloque (`clave:` y debajo `- valor`), cuyos elementos pueden ser mapas
 *   (`- id: X` seguido de `  clave: valor` mas indentado).
 *
 * Un valor que empieza con un backtick (`npm test` falla) se lee como texto, aunque YAML lo reserve.
 *
 * Todo lo demas falla con un mensaje y numero de linea: el HUD lo muestra como «Archivo con error»
 * en vez de adivinar.
 */

export type Scalar = string | number | boolean | null;
export type FmValue = Scalar | Scalar[] | Record<string, Scalar> | Array<Record<string, Scalar>>;
export type Frontmatter = Record<string, FmValue>;

export class FrontmatterError extends Error {
  constructor(message: string, public readonly line?: number) {
    super(line ? `línea ${line}: ${message}` : message);
    this.name = 'FrontmatterError';
  }
}

export interface ParsedDoc {
  data: Frontmatter;
  body: string;
}

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Una comilla solo abre texto entre comillas al empezar un valor: tras el inicio, un espacio, `:`, `,`,
 * `[`, `{` o `-`. Asi un apostrofo dentro de una palabra (O'Brien, it's) es texto normal, como en YAML.
 */
function opensQuote(s: string, i: number): boolean {
  return i === 0 || /[\s:,[{-]/.test(s[i - 1] ?? '');
}

/** Quita un comentario `#` que no este dentro de comillas y vaya precedido de espacio o inicio. */
function stripComment(s: string): string {
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if ((c === '"' || c === "'") && opensQuote(s, i)) quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1] ?? ''))) return s.slice(0, i);
  }
  return s;
}

function parseQuoted(raw: string, line: number): string {
  if (raw.startsWith('"')) {
    if (!raw.endsWith('"') || raw.length < 2) throw new FrontmatterError('comillas sin cerrar', line);
    try {
      return JSON.parse(raw) as string;
    } catch {
      throw new FrontmatterError('texto entre comillas dobles inválido', line);
    }
  }
  if (!raw.endsWith("'") || raw.length < 2) throw new FrontmatterError('comillas sin cerrar', line);
  return raw.slice(1, -1).replace(/''/g, "'");
}

export function parseScalar(input: string, line: number): Scalar {
  const raw = input.trim();
  if (raw === '' || raw === '~' || raw === 'null') return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw.startsWith('"') || raw.startsWith("'")) return parseQuoted(raw, line);
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if (/^[[{|>&*!%@]/.test(raw)) throw new FrontmatterError(`valor no soportado: ${raw.slice(0, 20)}`, line);
  return raw;
}

/** Divide por comas de primer nivel, respetando comillas. */
function splitTop(s: string, line: number): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (quote) {
      cur += c;
      if (c === '\\' && quote === '"') {
        cur += s[++i] ?? '';
      } else if (c === quote) quote = null;
      continue;
    }
    if ((c === '"' || c === "'") && cur.trim() === '') {
      quote = c;
      cur += c;
    } else if (c === '[' || c === ']' || c === '{' || c === '}') {
      throw new FrontmatterError('no se admiten listas o mapas anidados', line);
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (quote) throw new FrontmatterError('comillas sin cerrar', line);
  out.push(cur);
  return out;
}

function parseValue(raw: string, line: number): FmValue {
  const v = raw.trim();
  if (v.startsWith('[')) {
    if (!v.endsWith(']')) throw new FrontmatterError('lista sin cerrar', line);
    const inner = v.slice(1, -1).trim();
    if (inner === '') return [];
    return splitTop(inner, line).map((p) => parseScalar(p, line));
  }
  if (v.startsWith('{')) {
    if (!v.endsWith('}')) throw new FrontmatterError('mapa sin cerrar', line);
    const inner = v.slice(1, -1).trim();
    const out: Record<string, Scalar> = {};
    if (inner === '') return out;
    for (const part of splitTop(inner, line)) {
      const i = part.indexOf(':');
      if (i === -1) throw new FrontmatterError('par sin ":" dentro de {...}', line);
      const k = part.slice(0, i).trim();
      if (!KEY.test(k)) throw new FrontmatterError(`clave inválida: ${k}`, line);
      out[k] = parseScalar(part.slice(i + 1), line);
    }
    return out;
  }
  return parseScalar(v, line);
}

interface Line {
  no: number;
  indent: number;
  text: string;
}

/** Separa `clave: valor`. El valor puede estar vacio. */
function splitKey(text: string, line: number): [string, string] {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:(?:\s+(.*)|)$/.exec(text);
  if (!m) throw new FrontmatterError(`se esperaba "clave: valor": ${text.slice(0, 30)}`, line);
  return [m[1] as string, m[2] ?? ''];
}

export function parseFrontmatterBlock(block: string, firstLine = 2): Frontmatter {
  const lines: Line[] = [];
  block.split('\n').forEach((rawLine, i) => {
    const noTab = rawLine.replace(/\r$/, '');
    if (/^\s*\t/.test(noTab)) throw new FrontmatterError('no uses tabuladores para indentar', firstLine + i);
    const text = stripComment(noTab).trimEnd();
    if (text.trim() === '') return;
    lines.push({ no: firstLine + i, indent: text.length - text.trimStart().length, text: text.trim() });
  });

  const data: Frontmatter = {};
  let i = 0;
  while (i < lines.length) {
    const l = lines[i] as Line;
    if (l.indent !== 0) throw new FrontmatterError('indentación inesperada', l.no);
    const [key, rest] = splitKey(l.text, l.no);
    if (key in data) throw new FrontmatterError(`clave repetida: ${key}`, l.no);
    i++;
    if (rest.trim() !== '') {
      data[key] = parseValue(rest, l.no);
      continue;
    }
    // Valor vacio: null, o lista en bloque si siguen lineas "- ..." indentadas.
    const items: Array<Scalar | Record<string, Scalar>> = [];
    while (i < lines.length && (lines[i] as Line).indent > 0) {
      const item = lines[i] as Line;
      if (!item.text.startsWith('- ') && item.text !== '-') {
        throw new FrontmatterError('se esperaba un elemento de lista "- ..."', item.no);
      }
      const itemIndent = item.indent;
      const content = item.text.slice(1).trim();
      i++;
      const kv = /^([A-Za-z_][A-Za-z0-9_]*)\s*:(?:\s+(.*)|)$/.exec(content);
      if (!kv) {
        if (lines[i] && (lines[i] as Line).indent > itemIndent) {
          throw new FrontmatterError('un elemento simple no puede tener líneas hijas', (lines[i] as Line).no);
        }
        items.push(parseScalar(content, item.no));
        continue;
      }
      const obj: Record<string, Scalar> = { [kv[1] as string]: parseScalar(kv[2] ?? '', item.no) };
      while (i < lines.length && (lines[i] as Line).indent > itemIndent) {
        const child = lines[i] as Line;
        const [ck, cv] = splitKey(child.text, child.no);
        if (ck in obj) throw new FrontmatterError(`clave repetida: ${ck}`, child.no);
        obj[ck] = parseScalar(cv, child.no);
        i++;
      }
      items.push(obj);
    }
    if (items.length === 0) {
      data[key] = null;
    } else if (items.every((x) => x !== null && typeof x === 'object')) {
      data[key] = items as Array<Record<string, Scalar>>;
    } else if (items.every((x) => x === null || typeof x !== 'object')) {
      data[key] = items as Scalar[];
    } else {
      throw new FrontmatterError(`la lista ${key} mezcla valores simples y mapas`, l.no);
    }
  }
  return data;
}

/** Separa frontmatter y cuerpo de un .md. El archivo debe empezar con una linea `---`. */
export function parseDoc(text: string): ParsedDoc {
  const src = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!src.startsWith('---\n')) throw new FrontmatterError('el archivo debe empezar con una línea "---"', 1);
  const end = src.indexOf('\n---', 3);
  if (end === -1) throw new FrontmatterError('falta la línea "---" que cierra el frontmatter');
  const after = src.slice(end + 4);
  if (after !== '' && !after.startsWith('\n')) throw new FrontmatterError('la línea que cierra el frontmatter debe ser solo "---"');
  const block = src.slice(4, end);
  return { data: parseFrontmatterBlock(block), body: after.replace(/^\n/, '') };
}

/** Escalar seguro para escribir: entre comillas dobles cuando hace falta. */
export function formatScalar(v: Scalar): string {
  if (v === null) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (/^[A-Za-z0-9_.:+\-/]+$/.test(v) && !/^(true|false|null|~|-?\d+(\.\d+)?)$/.test(v) && !v.startsWith('-')) return v;
  return JSON.stringify(v);
}

/** Escribe un frontmatter plano (solo escalares), como el de las decisiones. */
export function stringifyFlat(data: Record<string, Scalar>): string {
  const lines = Object.entries(data).map(([k, v]) => {
    if (!KEY.test(k)) throw new FrontmatterError(`clave inválida: ${k}`);
    const s = formatScalar(v);
    return s === '' ? `${k}:` : `${k}: ${s}`;
  });
  return `---\n${lines.join('\n')}\n---\n`;
}

/**
 * Secciones `## Titulo` del cuerpo, por titulo en minusculas y sin tildes.
 * El texto antes del primer titulo queda en la clave "".
 */
export function bodySections(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  let key = '';
  let buf: string[] = [];
  const flush = () => {
    const prev = out[key];
    const text = buf.join('\n').trim();
    out[key] = prev ? `${prev}\n${text}`.trim() : text;
  };
  for (const line of body.split('\n')) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      flush();
      key = normalizeHeading(m[1] as string);
      buf = [];
    } else buf.push(line);
  }
  flush();
  return out;
}

export function normalizeHeading(h: string): string {
  return h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}
