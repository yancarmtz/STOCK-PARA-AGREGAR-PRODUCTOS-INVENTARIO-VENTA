import { useState } from 'react';
import { ArrowLeftRight, ClipboardCheck, Package } from 'lucide-react';
import { InventarioFisicoSesion, MovimientoStock, Producto, TipoMovimientoStock } from '../types/inventory';
import { InventarioView } from './InventarioView';
import { MovimientosStockView } from './MovimientosStockView';
import { InventarioFisicoView } from './InventarioFisicoView';

interface InventarioHubViewProps {
  productos: Producto[];
  movimientosStock: MovimientoStock[];
  sesionesFisicas: InventarioFisicoSesion[];
  externalScanEvent?: { code: string; seq: number } | null;
  locatedProductEvent?: { productId: number; seq: number } | null;
  mobilePhotoEvent?: { dataUrl: string; barcode?: string; fileName?: string; seq: number } | null;
  onSaveProducto: (data: Omit<Producto, 'id' | 'vendidosTotales'>, editingId?: number) => { ok: boolean; message: string };
  onDeleteProducto: (id: number) => void;
  onUpdateFoto?: (productId: number, rutaFoto: string | null) => void;
  onConsumeExternalScan?: () => void;
  onConsumeLocatedProduct?: () => void;
  onConsumeMobilePhoto?: () => void;
  onRegistrarMovimientoStock: (data: {
    productoId: number;
    tipo: TipoMovimientoStock;
    cantidad: number;
    motivo: string;
    almacenOrigen?: string;
    almacenDestino?: string;
  }) => { ok: boolean; message: string };
  onAplicarAjustesFisicos: (sesion: Omit<InventarioFisicoSesion, 'id' | 'fechaHora'>) => { ok: boolean; message: string };
}

export function InventarioHubView({
  productos,
  movimientosStock,
  sesionesFisicas,
  externalScanEvent,
  locatedProductEvent,
  mobilePhotoEvent,
  onSaveProducto,
  onDeleteProducto,
  onUpdateFoto,
  onConsumeExternalScan,
  onConsumeLocatedProduct,
  onConsumeMobilePhoto,
  onRegistrarMovimientoStock,
  onAplicarAjustesFisicos,
}: InventarioHubViewProps) {
  const [subTab, setSubTab] = useState<'catalogo' | 'kardex' | 'fisico'>('catalogo');

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('catalogo')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'catalogo' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>Catálogo de Productos</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('kardex')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'kardex' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <ArrowLeftRight className="w-4 h-4" />
          <span>Kardex y Movimientos</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('fisico')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'fisico' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <ClipboardCheck className="w-4 h-4" />
          <span>Inventario Físico</span>
        </button>
      </div>

      {subTab === 'catalogo' && (
        <InventarioView
          productos={productos}
          onSaveProducto={onSaveProducto}
          onDeleteProducto={onDeleteProducto}
          onUpdateFoto={onUpdateFoto}
          externalScanEvent={externalScanEvent}
          onConsumeExternalScan={onConsumeExternalScan}
          locatedProductEvent={locatedProductEvent}
          onConsumeLocatedProduct={onConsumeLocatedProduct}
          mobilePhotoEvent={mobilePhotoEvent}
          onConsumeMobilePhoto={onConsumeMobilePhoto}
        />
      )}

      {subTab === 'kardex' && (
        <MovimientosStockView
          productos={productos}
          movimientosStock={movimientosStock}
          onRegistrarMovimiento={onRegistrarMovimientoStock}
        />
      )}

      {subTab === 'fisico' && (
        <InventarioFisicoView
          productos={productos}
          sesiones={sesionesFisicas}
          onAplicarAjustesFisicos={onAplicarAjustesFisicos}
        />
      )}
    </div>
  );
}
