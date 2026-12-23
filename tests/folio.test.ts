import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFolio, getNextEffectiveFolio, parseFolioNumber } from '../src/utils/folio';
import type { MovimientoVenta } from '../src/types/inventory';

function makeMov(id: number, folioVenta: string): MovimientoVenta {
  return {
    id,
    productoId: 1,
    cantidadVendida: 1,
    precioUnitario: 10,
    ganancia: 5,
    fechaHora: new Date().toISOString(),
    metodoPago: 'Efectivo',
    folioVenta,
  };
}

test('Folios se generan con 2 ceros iniciales y de forma consecutiva', () => {
  assert.equal(formatFolio(1), 'V-001');
  assert.equal(formatFolio(9), 'V-009');
  assert.equal(formatFolio(10), 'V-010');
  assert.equal(formatFolio(99), 'V-099');
  assert.equal(formatFolio(100), 'V-100');
  assert.equal(getNextEffectiveFolio([]), 'V-001');

  const movs = [makeMov(1, 'V-001'), makeMov(2, 'V-001'), makeMov(3, 'V-002')];
  assert.equal(getNextEffectiveFolio(movs), 'V-003');
});

test('Al cancelar una venta registrada su folio se reutiliza en la siguiente venta efectiva', () => {
  // Cancela la última venta (V-003)
  const sinUltima = [makeMov(1, 'V-001'), makeMov(2, 'V-002')];
  assert.equal(getNextEffectiveFolio(sinUltima), 'V-003');

  // Cancela una venta intermedia (V-002) mientras V-001 y V-003 siguen vigentes
  const sinIntermedia = [makeMov(1, 'V-001'), makeMov(3, 'V-003')];
  assert.equal(getNextEffectiveFolio(sinIntermedia), 'V-002');

  // Una vez que se vuelve a asignar V-002, la siguiente efectiva recibe V-004
  const reasignada = [...sinIntermedia, makeMov(4, 'V-002')];
  assert.equal(getNextEffectiveFolio(reasignada), 'V-004');
});

test('parseFolioNumber soporta folios nuevos (V-001) y anteriores (V-00001)', () => {
  assert.equal(parseFolioNumber('V-001'), 1);
  assert.equal(parseFolioNumber('V-00007'), 7);
  assert.equal(parseFolioNumber('INVALID'), null);
});
