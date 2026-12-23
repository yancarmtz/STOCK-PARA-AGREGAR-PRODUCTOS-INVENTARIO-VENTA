export interface Producto {
  id: number;
  codigoBarras: string;
  codigoInterno?: string;
  nombre: string;
  descripcion?: string;
  categoria: string;
  subcategoria?: string;
  marca?: string;
  modelo?: string;
  unidadMedida?: string;
  precioCosto: number;
  precioVenta: number;
  precioMayoreo?: number;
  stockActual: number;
  stockMinimo: number;
  stockMaximo: number;
  vendidosTotales: number;
  proveedorId?: number;
  activo?: boolean;
  rutaFoto: string | null;
}

export type MetodoPago = 'Efectivo' | 'Tarjeta' | 'Transferencia' | 'Pago Mixto';

export interface SalePaymentDetails {
  metodoPago: MetodoPago;
  montoRecibido?: number;
  montoElectronicoMixto?: number;
  montoEfectivoRecibidoMixto?: number;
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
  montoElectronicoMixto?: number;
  montoEfectivoRecibidoMixto?: number;
}

export interface CartItem {
  producto: Producto;
  cantidad: number;
}

export interface Proveedor {
  id: number;
  nombreComercial: string;
  razonSocial: string;
  rfc: string;
  telefono: string;
  correo: string;
  direccion: string;
  activo: boolean;
}

export interface CompraItem {
  productoId: number;
  cantidad: number;
  costoUnitario: number;
}

export interface Compra {
  id: number;
  folio: string;
  proveedorId: number;
  fechaHora: string;
  total: number;
  estado: 'Recibida' | 'Pendiente';
  items: CompraItem[];
}

export type TipoMovimientoStock = 'Entrada' | 'Salida' | 'Ajuste' | 'Devolucion' | 'Traspaso';

export interface MovimientoStock {
  id: number;
  productoId: number;
  tipo: TipoMovimientoStock;
  cantidad: number;
  motivo: string;
  almacenOrigen?: string;
  almacenDestino?: string;
  usuario: string;
  fechaHora: string;
}

export interface InventarioFisicoItem {
  productoId: number;
  stockSistema: number;
  stockFisico: number;
  observaciones?: string;
}

export interface InventarioFisicoSesion {
  id: number;
  fechaHora: string;
  estado: 'Abierta' | 'Aplicada';
  responsable: string;
  items: InventarioFisicoItem[];
}

export interface CajaSesion {
  id: number;
  fechaApertura: string;
  fondoInicial: number;
  retirosTotal: number;
  gastosTotal: number;
  ventasEfectivoTotal: number;
  ventasTarjetaTotal: number;
  ventasTransferenciaTotal?: number;
  ventasMixtoTotal?: number;
  efectivoEsperado?: number;
  efectivoContado?: number;
  diferencia?: number;
  fechaCierre?: string;
  estado: 'Abierta' | 'Cerrada';
  observaciones?: string;
}

export interface GastoCaja {
  id: number;
  descripcion: string;
  monto: number;
  fechaHora: string;
  usuario: string;
}

export interface ConfiguracionNegocio {
  nombreEmpresa: string;
  rfc: string;
  direccion: string;
  telefono: string;
  mensajeTicket: string;
  ivaPorcentaje: number;
}

export interface Usuario {
  id: number;
  nombre: string;
  usuario: string;
  rol: 'Administrador' | 'Cajero' | 'Almacenista';
  activo: boolean;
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

export type DesktopPhotoTargetType =
  | 'nuevo-modal'
  | 'inventario-form'
  | 'inventario-modal'
  | 'venta-rapida'
  | 'none';

export interface DesktopPhotoContextPayload {
  canAcceptPhoto: boolean;
  targetType: DesktopPhotoTargetType;
  targetLabel: string;
  productId?: number | null;
  barcode: string;
  productName: string;
  hasPhoto: boolean;
}

