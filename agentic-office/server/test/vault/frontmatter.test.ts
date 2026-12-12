import { describe, expect, it } from 'vitest';
import { bodySections, FrontmatterError, parseDoc, stringifyFlat } from '../../src/vault/frontmatter';
import { actionMd } from './helpers';

describe('frontmatter', () => {
  it('lee la acción de la spec con comentarios, comillas, listas y valores vacíos', () => {
    const { data, body } = parseDoc(actionMd());
    expect(data.id).toBe('A-20261212-ventas-01');
    expect(data.proyecto).toBe('ventas');
    expect(data.titulo).toBe('Revisar la propuesta: versión 2');
    expect(data.opciones).toEqual(['aprobar', 'rechazar']);
    expect(data.requiere_nota).toBe(false);
    expect(data.rev).toBe(3);
    expect(data.sesion_id).toBeNull();
    const s = bodySections(body);
    expect(s.pregunta).toBe('¿Apruebas la versión 2?');
    expect(s.bitacora).toContain('09:42');
  });

  it('lee mapas en línea y listas de mapas', () => {
    const { data } = parseDoc('---\nreparto: { ventas: 50, gamma: 0 }\nobjetivos:\n  - id: O-1\n    prioridad: 1\n  - id: O-2\n    prioridad: 2\n---\n');
    expect(data.reparto).toEqual({ ventas: 50, gamma: 0 });
    expect(data.objetivos).toEqual([
      { id: 'O-1', prioridad: 1 },
      { id: 'O-2', prioridad: 2 },
    ]);
  });

  it('un apóstrofo dentro de una palabra no abre comillas y el comentario se quita igual', () => {
    const { data } = parseDoc("---\ntitulo: Llamar a O'Brien # cliente\nnota: it's done\netiquetas: [O'Brien, 'con, coma']\n---\n");
    expect(data.titulo).toBe("Llamar a O'Brien");
    expect(data.nota).toBe("it's done");
    expect(data.etiquetas).toEqual(["O'Brien", 'con, coma']);
  });

  it('un valor que empieza con backtick es texto', () => {
    const { data } = parseDoc('---\ntitulo: `npm test` falla en CI\n---\n');
    expect(data.titulo).toBe('`npm test` falla en CI');
  });

  it('acepta CRLF y BOM, como los archivos guardados en Windows', () => {
    const { data } = parseDoc('﻿---\r\nid: A-1\r\nrev: 2\r\n---\r\ncuerpo\r\n');
    expect(data).toMatchObject({ id: 'A-1', rev: 2 });
  });

  it.each([
    ['sin frontmatter', 'hola'],
    ['sin cierre', '---\nid: x\n'],
    ['tabulación', '---\nid: x\n\trev: 1\n---\n'],
    ['clave repetida', '---\nid: x\nid: y\n---\n'],
    ['comillas sin cerrar', '---\ntitulo: "hola\n---\n'],
  ])('rechaza %s con un motivo', (_n, text) => {
    expect(() => parseDoc(text)).toThrow(FrontmatterError);
  });

  it('escribe un frontmatter plano que se vuelve a leer igual', () => {
    const flat = { id: 'A-20261212-ventas-01', decision: 'aprobar', nota: 'Sin descuento: mantén "el precio".', rev_accion: 3, vacio: null };
    expect(parseDoc(stringifyFlat(flat)).data).toEqual(flat);
  });
});
