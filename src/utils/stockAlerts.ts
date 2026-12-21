import { Producto } from '../types/inventory';

export type StockAlertKind =
  | 'out_of_stock'
  | 'limit_exceeded'
  | 'max_reached'
  | 'low_stock'
  | 'min_reached';

export type StockAlertSeverity = 'danger' | 'warning';

export interface StockAlertPayload {
  kind: StockAlertKind;
  severity: StockAlertSeverity;
  title: string;
  message: string;
  productName: string;
  barcode: string;
  stockActual: number;
  stockMinimo: number;
  enCarrito: number;
  stockRestante: number;
  timestamp: string;
}

export interface EvaluateStockAlertInput {
  producto: Pick<Producto, 'nombre' | 'codigoBarras' | 'stockActual' | 'stockMinimo'>;
  enCarritoAntes: number;
  cantidadSolicitada: number;
  agregado: boolean;
}

export function evaluateStockAlert({
  producto,
  enCarritoAntes,
  cantidadSolicitada,
  agregado,
}: EvaluateStockAlertInput): StockAlertPayload | null {
  const stockActual = Math.max(0, Math.floor(Number(producto.stockActual) || 0));
  const stockMinimo = Math.max(0, Math.floor(Number(producto.stockMinimo) || 0));
  const antes = Math.max(0, Math.floor(Number(enCarritoAntes) || 0));
  const solicitada = Math.max(1, Math.floor(Number(cantidadSolicitada) || 1));
  const productName = (producto.nombre || 'Producto').trim();
  const barcode = (producto.codigoBarras || '').trim();
  const timestamp = new Date().toISOString();

  if (stockActual <= 0) {
    return {
      kind: 'out_of_stock',
      severity: 'danger',
      title: 'Sin producto en stock',
      message: `El producto "${productName}" (Código: ${barcode}) ya no tiene existencias disponibles en inventario (Stock actual: 0 · Límite mínimo: ${stockMinimo}). No es posible agregarlo a la venta hasta reabastecerlo.`,
      productName,
      barcode,
      stockActual: 0,
      stockMinimo,
      enCarrito: antes,
      stockRestante: 0,
      timestamp,
    };
  }

  if (!agregado || antes + solicitada > stockActual) {
    return {
      kind: 'limit_exceeded',
      severity: 'danger',
      title: 'Ya son todos los disponibles',
      message: `Ya agregaste todas las unidades disponibles de "${productName}" (Código: ${barcode}). Tienes ${antes} de ${stockActual} unidad(es) en esta venta y ya no quedan más piezas en stock para agregar.`,
      productName,
      barcode,
      stockActual,
      stockMinimo,
      enCarrito: antes,
      stockRestante: Math.max(0, stockActual - antes),
      timestamp,
    };
  }

  const enCarritoDespues = Math.min(stockActual, antes + solicitada);
  const stockRestante = Math.max(0, stockActual - enCarritoDespues);

  if (enCarritoDespues >= stockActual) {
    return {
      kind: 'max_reached',
      severity: 'warning',
      title: 'Ya son todos los disponibles',
      message: `Con esta lectura completaste todas las unidades disponibles de "${productName}" (Código: ${barcode}): ${enCarritoDespues} de ${stockActual} unidad(es) en esta venta. Ya no quedan más piezas en stock (límite mínimo: ${stockMinimo}).`,
      productName,
      barcode,
      stockActual,
      stockMinimo,
      enCarrito: enCarritoDespues,
      stockRestante: 0,
      timestamp,
    };
  }

  if (stockMinimo > 0 && stockRestante < stockMinimo) {
    return {
      kind: 'low_stock',
      severity: 'warning',
      title: 'Stock por debajo del límite mínimo',
      message: `Aviso para "${productName}" (Código: ${barcode}): ya queda muy poco producto en stock, por debajo del límite mínimo de ${stockMinimo} unidad(es). Inventario actual: ${stockActual} · En esta venta: ${enCarritoDespues} · Restantes en stock: ${stockRestante}. Recuerda reabastecer este producto.`,
      productName,
      barcode,
      stockActual,
      stockMinimo,
      enCarrito: enCarritoDespues,
      stockRestante,
      timestamp,
    };
  }

  return null;
}

export function evaluateMinQuantityAlert({
  producto,
  stockActual,
}: {
  producto: Pick<Producto, 'nombre' | 'codigoBarras' | 'stockActual' | 'stockMinimo'>;
  stockActual?: number;
}): StockAlertPayload {
  const stock = Math.max(0, Math.floor(Number(stockActual ?? producto.stockActual) || 0));
  const stockMinimo = Math.max(0, Math.floor(Number(producto.stockMinimo) || 0));
  const productName = (producto.nombre || 'Producto').trim();
  const barcode = (producto.codigoBarras || '').trim();
  const timestamp = new Date().toISOString();

  return {
    kind: 'min_reached',
    severity: 'warning',
    title: 'Cantidad mínima alcanzada (1 unidad)',
    message: `La cantidad mínima permitida para "${productName}" (Código: ${barcode}) es de 1 unidad y la máxima es de ${stock} unidad(es) según el stock disponible en inventario. Para eliminar el producto de esta venta, usa el botón Borrar.`,
    productName,
    barcode,
    stockActual: stock,
    stockMinimo,
    enCarrito: 1,
    stockRestante: Math.max(0, stock - 1),
    timestamp,
  };
}
