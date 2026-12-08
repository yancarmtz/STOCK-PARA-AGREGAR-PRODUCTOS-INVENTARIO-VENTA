import { MovimientoVenta, Producto } from '../types/inventory';

export const INITIAL_PRODUCTOS: Producto[] = [
  {
    id: 1,
    codigoBarras: '7501055300075',
    nombre: 'Vaso Térmico Unicel #12 Paq. 25 pzas',
    categoria: 'Vasos Térmicos y Café',
    precioCosto: 24.0,
    precioVenta: 42.0,
    stockActual: 34,
    stockMinimo: 10,
    stockMaximo: 60,
    vendidosTotales: 28,
    rutaFoto: '/src/assets/images/product_paper_cups_1796420979455.jpg',
  },
  {
    id: 2,
    codigoBarras: '0041234567893',
    nombre: 'Plato Pastelero Plástico #7 Paq. 50 pzas',
    categoria: 'Platos Desechables',
    precioCosto: 28.0,
    precioVenta: 48.0,
    stockActual: 4,
    stockMinimo: 8,
    stockMaximo: 40,
    vendidosTotales: 32,
    rutaFoto: null,
  },
  {
    id: 3,
    codigoBarras: '7502234100812',
    nombre: 'Servilletas Taqueras 500 pzas Económicas',
    categoria: 'Servilletas Taqueras y Económicas',
    precioCosto: 19.5,
    precioVenta: 34.0,
    stockActual: 22,
    stockMinimo: 8,
    stockMaximo: 50,
    vendidosTotales: 19,
    rutaFoto: null,
  },
  {
    id: 4,
    codigoBarras: '7501035902114',
    nombre: 'Papel Aluminio Rollo 400 m Institucional',
    categoria: 'Papel Aluminio',
    precioCosto: 185.0,
    precioVenta: 265.0,
    stockActual: 9,
    stockMinimo: 4,
    stockMaximo: 25,
    vendidosTotales: 7,
    rutaFoto: null,
  },
  {
    id: 5,
    codigoBarras: '7503018844201',
    nombre: 'Papel Encerado Antigrasa 100 Hojas 30x30 cm',
    categoria: 'Papel Encerado y Antigrasa',
    precioCosto: 44.0,
    precioVenta: 75.0,
    stockActual: 14,
    stockMinimo: 5,
    stockMaximo: 35,
    vendidosTotales: 11,
    rutaFoto: null,
  },
  {
    id: 6,
    codigoBarras: '7501994401209',
    nombre: 'Contenedor Bisagra 8x8 Unicel Paq. 50 pzas',
    categoria: 'Contenedores Bisagra (Unicel / Plástico)',
    precioCosto: 68.0,
    precioVenta: 105.0,
    stockActual: 16,
    stockMinimo: 6,
    stockMaximo: 45,
    vendidosTotales: 15,
    rutaFoto: null,
  },
  {
    id: 7,
    codigoBarras: '7502008811042',
    nombre: 'Salsero 2 oz Transparente c/Tapa 100 pzas',
    categoria: 'Salseros y Aderezos',
    precioCosto: 32.0,
    precioVenta: 56.0,
    stockActual: 3,
    stockMinimo: 6,
    stockMaximo: 36,
    vendidosTotales: 24,
    rutaFoto: null,
  },
  {
    id: 8,
    codigoBarras: '2004829104512',
    nombre: 'Mantel Plástico Fiesta 1.37 x 2.74 m + Globos',
    categoria: 'Manteles y Cubremanteles',
    precioCosto: 21.0,
    precioVenta: 39.0,
    stockActual: 18,
    stockMinimo: 5,
    stockMaximo: 40,
    vendidosTotales: 14,
    rutaFoto: null,
  },
];

function makeTodayTimeIso(hoursAgo: number, minutesOffset = 0): string {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 15, 0);
  const candidate = new Date(now.getTime() - hoursAgo * 3600_000 - minutesOffset * 60_000);
  const clamped = candidate < startOfToday ? startOfToday : candidate;
  return clamped.toISOString();
}

function makeEarlierThisMonthIso(daysAgo: number, hour: number, minute: number): string {
  const now = new Date();
  const targetDay = Math.max(1, now.getDate() - daysAgo);
  // Si hoy es día 1 del mes, mantenerlo en las primeras horas de hoy
  if (now.getDate() === 1) {
    return new Date(now.getFullYear(), now.getMonth(), 1, 0, Math.min(59, minute)).toISOString();
  }
  return new Date(now.getFullYear(), now.getMonth(), targetDay, hour, minute, 0).toISOString();
}

export const INITIAL_MOVIMIENTOS: MovimientoVenta[] = [
  {
    id: 1,
    productoId: 1,
    cantidadVendida: 18,
    precioUnitario: 42.0,
    ganancia: 324.0,
    fechaHora: makeEarlierThisMonthIso(3, 10, 15),
  },
  {
    id: 2,
    productoId: 1,
    cantidadVendida: 10,
    precioUnitario: 42.0,
    ganancia: 180.0,
    fechaHora: makeTodayTimeIso(4, 10),
  },
  {
    id: 3,
    productoId: 2,
    cantidadVendida: 20,
    precioUnitario: 48.0,
    ganancia: 400.0,
    fechaHora: makeEarlierThisMonthIso(2, 11, 20),
  },
  {
    id: 4,
    productoId: 2,
    cantidadVendida: 12,
    precioUnitario: 48.0,
    ganancia: 240.0,
    fechaHora: makeTodayTimeIso(3, 25),
  },
  {
    id: 5,
    productoId: 3,
    cantidadVendida: 19,
    precioUnitario: 34.0,
    ganancia: 275.5,
    fechaHora: makeEarlierThisMonthIso(1, 14, 12),
  },
  {
    id: 6,
    productoId: 4,
    cantidadVendida: 7,
    precioUnitario: 265.0,
    ganancia: 560.0,
    fechaHora: makeEarlierThisMonthIso(2, 17, 45),
  },
  {
    id: 7,
    productoId: 5,
    cantidadVendida: 11,
    precioUnitario: 75.0,
    ganancia: 341.0,
    fechaHora: makeTodayTimeIso(2, 40),
  },
  {
    id: 8,
    productoId: 6,
    cantidadVendida: 15,
    precioUnitario: 105.0,
    ganancia: 555.0,
    fechaHora: makeTodayTimeIso(2, 5),
  },
  {
    id: 9,
    productoId: 7,
    cantidadVendida: 24,
    precioUnitario: 56.0,
    ganancia: 576.0,
    fechaHora: makeTodayTimeIso(1, 15),
  },
  {
    id: 10,
    productoId: 8,
    cantidadVendida: 14,
    precioUnitario: 39.0,
    ganancia: 252.0,
    fechaHora: makeTodayTimeIso(0, 35),
  },
];
