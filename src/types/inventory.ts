export interface Producto {
  id: number;
  codigoBarras: string;
  nombre: string;
  categoria: string;
  precioCosto: number;
  precioVenta: number;
  stockActual: number;
  stockMinimo: number;
  stockMaximo: number;
  vendidosTotales: number;
  rutaFoto: string | null;
}

export type MetodoPago = 'Efectivo' | 'Tarjeta';

export interface SalePaymentDetails {
  metodoPago: MetodoPago;
  montoRecibido?: number;
}

export interface MovimientoVenta {
  id: number;
  productoId: number;
  cantidadVendida: number;
  precioUnitario: number;
  ganancia: number;
  fechaHora: string; // ISO string
  metodoPago?: MetodoPago;
  folioVenta?: string;
  montoRecibido?: number;
  cambioEntregado?: number;
}

export interface CartItem {
  producto: Producto;
  cantidad: number;
}

export interface BarcodeLookupResponse {
  found: boolean;
  source: string;
  nombre: string;
  categoria: string;
  imageDataUrl: string | null;
  message: string;
}

export interface WpfFileEntry {
  path: string;
  content: string;
  size: number;
}
