import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  Barcode,
  CheckCircle2,
  CreditCard,
  Minus,
  Plus,
  Receipt,
  Trash2,
} from 'lucide-react';
import {
  CartItem,
  MetodoPago,
  MovimientoVenta,
  Producto,
  SalePaymentDetails,
} from '../types/inventory';
import { playScannerBeep } from '../utils/barcode';
import { ProductThumbnail } from './ProductThumbnail';
import { WindowsScannerDetector } from './WindowsScannerDetector';
import { InlineMobileQrCard } from './InlineMobileQrCard';
import { ScannerDeviceInfo } from '../types/scanner';

interface PosViewProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  carrito: CartItem[];
  scannerDevices?: ScannerDeviceInfo[];
  abrirPantallaAlEscanear: boolean;
  onToggleAbrirPantalla: () => void;
  onScanCode: (code: string, isHardwareBurst?: boolean) => void;
  onUpdateCartQuantity: (productId: number, delta: number) => string | null;
  onRemoveFromCart: (productId: number) => void;
  onClearCart: () => void;
  onCompletarVenta: (
    items: CartItem[],
    payment: SalePaymentDetails
  ) => { ok: boolean; message: string };
}

export function PosView({
  productos,
  movimientos,
  carrito,
  scannerDevices = [],
  abrirPantallaAlEscanear,
  onToggleAbrirPantalla,
  onScanCode,
  onUpdateCartQuantity,
  onRemoveFromCart,
  onClearCart,
  onCompletarVenta,
}: PosViewProps) {
  const scannerInputRef = useRef<HTMLInputElement | null>(null);
  const posLastKeyTimeRef = useRef<number>(0);
  const posBurstCountRef = useRef<number>(0);
  const posFlushTimerRef = useRef<number | null>(null);
  const [codigoInput, setCodigoInput] = useState('');
  const [metodoPago, setMetodoPago] = useState<MetodoPago>('Efectivo');
  const [efectivoRecibido, setEfectivoRecibido] = useState('');
  const [isProcessingCobro, setIsProcessingCobro] = useState(false);
  const [alerta, setAlerta] = useState<{ text: string; isError: boolean } | null>(null);
  const [ultimoCobro, setUltimoCobro] = useState<{
    metodoPago: MetodoPago;
    total: number;
    montoRecibido: number;
    cambio: number;
  } | null>(null);

  useEffect(() => {
    scannerInputRef.current?.focus();
    return () => {
      if (posFlushTimerRef.current !== null) {
        window.clearTimeout(posFlushTimerRef.current);
      }
    };
  }, []);

  const procesarCodigo = useCallback(
    (rawCode: string, explicitHardwareBurst?: boolean) => {
      if (posFlushTimerRef.current !== null) {
        window.clearTimeout(posFlushTimerRef.current);
        posFlushTimerRef.current = null;
      }
      const detectedBurst = explicitHardwareBurst ?? posBurstCountRef.current >= 4;
      posBurstCountRef.current = 0;
      const code = rawCode.trim();
      setCodigoInput('');
      if (!code) return;
      onScanCode(code, detectedBurst);
      setTimeout(() => scannerInputRef.current?.focus(), 20);
    },
    [onScanCode]
  );

  const handleQtyDelta = (productId: number, delta: number) => {
    const err = onUpdateCartQuantity(productId, delta);
    if (err) {
      setAlerta({ text: err, isError: true });
    } else {
      setAlerta(null);
    }
  };

  const totalUnidades = carrito.reduce((acc, c) => acc + c.cantidad, 0);
  const totalPagar = carrito.reduce((acc, c) => acc + c.cantidad * c.producto.precioVenta, 0);
  const gananciaEstimada = carrito.reduce(
    (acc, c) => acc + c.cantidad * (c.producto.precioVenta - c.producto.precioCosto),
    0
  );

  const calculoCambio = useMemo(() => {
    if (metodoPago !== 'Efectivo') {
      return {
        hasValue: totalPagar > 0,
        montoRecibido: totalPagar,
        cambio: 0,
      };
    }
    const efectivo = parseFloat(efectivoRecibido);
    const hasValue = !Number.isNaN(efectivo) && efectivoRecibido.trim() !== '';
    return {
      hasValue,
      montoRecibido: hasValue ? efectivo : totalPagar,
      cambio: hasValue ? efectivo - totalPagar : 0,
    };
  }, [efectivoRecibido, totalPagar, metodoPago]);

  const ventasRegistradas = useMemo(() => {
    const prodMap = new Map(productos.map((p) => [p.id, p]));
    type VentaTicket = {
      key: string;
      folio: string;
      fechaHora: string;
      metodoPago: MetodoPago;
      total: number;
      ganancia: number;
      unidades: number;
      montoRecibido: number;
      cambioEntregado: number;
      items: Array<{
        id: number;
        codigoBarras: string;
        nombre: string;
        cantidad: number;
        precioUnitario: number;
        subtotal: number;
      }>;
    };

    const grupos = new Map<string, VentaTicket>();
    const ordenados = [...movimientos].sort(
      (a, b) => new Date(b.fechaHora).getTime() - new Date(a.fechaHora).getTime()
    );

    for (const mov of ordenados) {
      const prod = prodMap.get(mov.productoId);
      const folio = mov.folioVenta || `V-${String(mov.id).padStart(5, '0')}`;
      const key = mov.folioVenta ? `${mov.folioVenta}-${mov.fechaHora}` : `M-${mov.id}`;
      const metodo: MetodoPago = mov.metodoPago || 'Efectivo';
      const subtotal = mov.cantidadVendida * mov.precioUnitario;

      const existing = grupos.get(key);
      if (existing) {
        existing.total += subtotal;
        existing.ganancia += mov.ganancia;
        existing.unidades += mov.cantidadVendida;
        existing.items.push({
          id: mov.id,
          codigoBarras: prod?.codigoBarras ?? '—',
          nombre: prod?.nombre ?? `Producto #${mov.productoId}`,
          cantidad: mov.cantidadVendida,
          precioUnitario: mov.precioUnitario,
          subtotal,
        });
      } else {
        grupos.set(key, {
          key,
          folio,
          fechaHora: mov.fechaHora,
          metodoPago: metodo,
          total: subtotal,
          ganancia: mov.ganancia,
          unidades: mov.cantidadVendida,
          montoRecibido: mov.montoRecibido ?? subtotal,
          cambioEntregado: mov.cambioEntregado ?? 0,
          items: [
            {
              id: mov.id,
              codigoBarras: prod?.codigoBarras ?? '—',
              nombre: prod?.nombre ?? `Producto #${mov.productoId}`,
              cantidad: mov.cantidadVendida,
              precioUnitario: mov.precioUnitario,
              subtotal,
            },
          ],
        });
      }
    }

    return Array.from(grupos.values()).slice(0, 25);
  }, [movimientos, productos]);

  const handleCobrar = () => {
    if (isProcessingCobro) return;
    if (carrito.length === 0) {
      setAlerta({ text: 'El carrito está vacío.', isError: true });
      return;
    }

    if (metodoPago === 'Efectivo' && calculoCambio.hasValue && calculoCambio.cambio < -0.001) {
      setAlerta({
        text: `El efectivo recibido ($${calculoCambio.montoRecibido.toFixed(2)}) es menor al total ($${totalPagar.toFixed(2)}).`,
        isError: true,
      });
      return;
    }

    setIsProcessingCobro(true);
    const montoCobrado = metodoPago !== 'Efectivo' ? totalPagar : calculoCambio.montoRecibido;
    const cambioCalculado =
      metodoPago !== 'Efectivo' ? 0 : Math.max(0, Number((montoCobrado - totalPagar).toFixed(2)));

    const res = onCompletarVenta(carrito, {
      metodoPago,
      montoRecibido: montoCobrado,
    });
    setAlerta({ text: res.message, isError: !res.ok });
    if (res.ok) {
      setUltimoCobro({
        metodoPago,
        total: totalPagar,
        montoRecibido: montoCobrado,
        cambio: cambioCalculado,
      });
      setEfectivoRecibido('');
      playScannerBeep();
      scannerInputRef.current?.focus();
    }
    setTimeout(() => setIsProcessingCobro(false), 300);
  };

  const formatMoney = (val: number) =>
    val.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Izquierda: Lector USB / COM + Carrito */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Punto de Venta (MXN)</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Compatible con lectores láser USB HID, Bluetooth y puerto serie COM en Windows.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md cursor-pointer select-none"
              title="Opcional: al activarse abre una ventana emergente con precio y cobro rápido por cada escaneo; desactivado agrega el producto directo al carrito para cobrar más rápido."
            >
              <input
                type="checkbox"
                checked={abrirPantallaAlEscanear}
                onChange={onToggleAbrirPantalla}
                className="accent-[#0F6CBD]"
              />
              Pantalla al escanear
            </label>
          </div>
        </div>

        {/* Input USB siempre enfocado */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            procesarCodigo(codigoInput);
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={scannerInputRef}
              type="text"
              value={codigoInput}
              onChange={(e) => {
                const nextVal = e.target.value;
                setCodigoInput(nextVal);
                const now = performance.now();
                const delta = posLastKeyTimeRef.current
                  ? now - posLastKeyTimeRef.current
                  : Infinity;
                posLastKeyTimeRef.current = now;

                if (delta <= 95) {
                  posBurstCountRef.current += 1;
                } else {
                  posBurstCountRef.current = 1;
                }

                if (posFlushTimerRef.current !== null) {
                  window.clearTimeout(posFlushTimerRef.current);
                  posFlushTimerRef.current = null;
                }

                if (posBurstCountRef.current >= 6 && nextVal.trim().length >= 6) {
                  const captured = nextVal.trim();
                  posFlushTimerRef.current = window.setTimeout(() => {
                    posFlushTimerRef.current = null;
                    procesarCodigo(captured, true);
                  }, 150);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && codigoInput.trim().length >= 4) {
                  e.preventDefault();
                  procesarCodigo(codigoInput);
                }
              }}
              placeholder="Presiona el botón de tu escáner (detecta automáticamente con Enter, Tab o sin sufijo)..."
              className="w-full pl-9 pr-3 py-2.5 text-sm font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 text-sm font-medium text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Procesar Código
          </button>
        </form>

        {/* Pruebas rápidas con 1 clic */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>Escaneo rápido de prueba:</span>
          {[...productos]
            .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-MX', { sensitivity: 'base', numeric: true }))
            .slice(0, 3)
            .map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => procesarCodigo(p.codigoBarras, false)}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-200 font-mono transition-colors"
                title={p.nombre}
              >
                {p.codigoBarras}
              </button>
            ))}
          <button
            type="button"
            onClick={() => procesarCodigo('3017620422003', false)}
            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#0F6CBD] rounded border border-blue-200 font-mono transition-colors"
            title="Probar lectura de producto nuevo no registrado localmente"
          >
            3017620422003 (Nuevo Producto)
          </button>
        </div>

        {alerta && (
          <div
            className={`px-3.5 py-2.5 rounded-md border text-xs font-medium flex items-center gap-2 ${
              alerta.isError
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            {alerta.isError ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{alerta.text}</span>
          </div>
        )}

        {ultimoCobro && ultimoCobro.metodoPago === 'Efectivo' && (
          <div className="px-4 py-3 rounded-lg border border-emerald-300 bg-emerald-50 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-emerald-900">
              <Banknote className="w-5 h-5 text-emerald-700 shrink-0" />
              <div>
                <div className="font-bold">Último cobro en efectivo registrado</div>
                <div className="text-emerald-800 tabular-nums">
                  Costo total: <strong>${formatMoney(ultimoCobro.total)}</strong> · Pagó con:{' '}
                  <strong>${formatMoney(ultimoCobro.montoRecibido)}</strong>
                </div>
              </div>
            </div>
            <div className="text-right">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 block">
                Cambio regresado al cliente
              </span>
              <span className="text-xl font-extrabold text-emerald-800 tabular-nums">
                ${formatMoney(ultimoCobro.cambio)} MXN
              </span>
            </div>
          </div>
        )}

        {/* Carrito de Venta (solo visible cuando hay productos en cobro) */}
        {carrito.length > 0 && (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Producto</th>
                  <th className="py-2.5 px-4 text-right">Disp.</th>
                  <th className="py-2.5 px-4 text-right">Precio (MXN)</th>
                  <th className="py-2.5 px-4 text-center">Cantidad</th>
                  <th className="py-2.5 px-4 text-right">Subtotal (MXN)</th>
                  <th className="py-2.5 px-4 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {carrito.map((item) => (
                  <tr key={item.producto.id}>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-3">
                        <ProductThumbnail
                          src={item.producto.rutaFoto}
                          alt={item.producto.nombre}
                          size="sm"
                        />
                        <div>
                          <div className="font-medium text-slate-900">{item.producto.nombre}</div>
                          <div className="text-xs text-slate-500 font-mono">
                            {item.producto.codigoBarras}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-500">
                      {item.producto.stockActual}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums">
                      ${item.producto.precioVenta.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleQtyDelta(item.producto.id, -1)}
                          className="p-1 border border-slate-200 rounded hover:bg-slate-100"
                          title="Disminuir 1"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="min-w-8 px-1 text-center font-semibold tabular-nums">
                          {item.cantidad}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQtyDelta(item.producto.id, 1)}
                          className="p-1 border border-slate-200 rounded hover:bg-slate-100"
                          title="Agregar 1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {item.cantidad > 1 && (
                        <div className="text-[10px] text-center font-semibold text-[#0F6CBD] mt-0.5 tabular-nums">
                          {item.cantidad} uds. registradas
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold tabular-nums text-slate-900">
                      ${(item.cantidad * item.producto.precioVenta).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onRemoveFromCart(item.producto.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded transition-colors"
                        title="Borrar producto de la venta"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Borrar</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                  Pago:
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold ${
                      metodoPago === 'Tarjeta'
                        ? 'bg-blue-100 text-[#0F6CBD]'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {metodoPago === 'Tarjeta' ? (
                      <CreditCard className="w-3.5 h-3.5" />
                    ) : (
                      <Banknote className="w-3.5 h-3.5" />
                    )}
                    {metodoPago}
                  </span>
                </span>
                <span className="text-slate-600 tabular-nums">
                  Unidades: <strong className="text-slate-900">{totalUnidades}</strong>
                </span>
                <span className="text-slate-600 tabular-nums">
                  Recibido:{' '}
                  <strong className="text-slate-900">
                    ${formatMoney(calculoCambio.montoRecibido)} MXN
                  </strong>
                </span>
                {metodoPago === 'Efectivo' && (
                  <span className="text-slate-600 tabular-nums">
                    Cambio a devolver:{' '}
                    <strong
                      className={
                        calculoCambio.cambio < 0 ? 'text-red-700' : 'text-emerald-700'
                      }
                    >
                      ${formatMoney(Math.max(0, calculoCambio.cambio))} MXN
                    </strong>
                  </span>
                )}
              </div>
              <div className="font-bold text-[#0F6CBD] tabular-nums text-sm">
                Total: ${formatMoney(totalPagar)} MXN
              </div>
            </div>
          </div>
        )}

        {/* Registro completo de ventas cobradas dentro del módulo POS */}
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[#0F6CBD]" />
              <h2 className="text-sm font-bold text-slate-900">
                Ventas Registradas en Punto de Venta
              </h2>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {ventasRegistradas.length} venta(s) recientes
            </span>
          </div>

          {ventasRegistradas.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Aún no hay ventas cobradas. Al confirmar un cobro en efectivo o tarjeta quedará registrado aquí con su folio y detalle completo.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-600">
                    <th className="py-2 px-3">Folio / Fecha</th>
                    <th className="py-2 px-3">Productos</th>
                    <th className="py-2 px-3 whitespace-nowrap">Método</th>
                    <th className="py-2 px-3 text-right whitespace-nowrap">Total (MXN)</th>
                    <th className="py-2 px-3 text-right whitespace-nowrap">Recibido / Cambio</th>
                    <th className="py-2 px-3 text-right whitespace-nowrap">Ganancia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {ventasRegistradas.map((venta) => (
                    <tr key={venta.key} className="hover:bg-slate-50 align-top">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900">{venta.folio}</div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {new Date(venta.fechaHora).toLocaleString('es-MX', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="space-y-0.5">
                          {venta.items.map((it) => (
                            <div key={it.id} className="text-slate-800">
                              <span className="font-semibold tabular-nums">{it.cantidad}×</span>{' '}
                              <span>{it.nombre}</span>{' '}
                              <span className="text-[11px] font-mono text-slate-500">
                                ({it.codigoBarras} · ${it.precioUnitario.toFixed(2)})
                              </span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                            venta.metodoPago === 'Tarjeta'
                              ? 'bg-blue-50 text-[#0F6CBD] border border-blue-200'
                              : venta.metodoPago === 'Transferencia'
                                ? 'bg-violet-50 text-violet-800 border border-violet-200'
                                : venta.metodoPago === 'Pago Mixto'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {venta.metodoPago === 'Efectivo' ? (
                            <Banknote className="w-3 h-3" />
                          ) : (
                            <CreditCard className="w-3 h-3" />
                          )}
                          {venta.metodoPago}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        ${formatMoney(venta.total)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-slate-600">
                        {venta.metodoPago !== 'Efectivo' ? (
                          <span className="text-[#0F6CBD] font-medium">Pago exacto</span>
                        ) : (
                          <div>
                            <div>Pagó con: ${formatMoney(venta.montoRecibido)}</div>
                            <div className="text-[11px] text-emerald-700 font-bold">
                              Cambio regresado: ${formatMoney(venta.cambioEntregado)}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                        +${formatMoney(venta.ganancia)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Derecha: Detector de Escáneres Windows + Resumen de Cobro */}
      <div className="lg:col-span-4 space-y-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <WindowsScannerDetector
            onBarcodeDetected={(code) => procesarCodigo(code, true)}
            listenGlobalHid={false}
            hubDevices={scannerDevices}
          />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <InlineMobileQrCard compact scanOnly />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">Resumen de Cobro (MXN)</h2>

          {carrito.length > 0 ? (
            <div className="max-h-64 overflow-y-auto space-y-2 p-2 rounded-lg bg-slate-50 border border-slate-200">
              {carrito.map((item) => (
                <div
                  key={item.producto.id}
                  className="flex items-center gap-2.5 p-2 rounded-md bg-white border border-slate-200"
                >
                  <ProductThumbnail
                    src={item.producto.rutaFoto}
                    alt={item.producto.nombre}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {item.producto.nombre}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      <span className="font-mono">{item.producto.codigoBarras}</span> ·{' '}
                      {item.producto.categoria}
                    </div>
                    <div className="text-[11px] font-semibold text-[#0F6CBD] tabular-nums mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <span>
                        {item.cantidad} × ${formatMoney(item.producto.precioVenta)} MXN
                      </span>
                      {item.cantidad > 1 && (
                        <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#0F6CBD] border border-blue-200 text-[10px] font-bold">
                          {item.cantidad} iguales
                        </span>
                      )}
                      <span className="text-slate-400 font-normal">
                        · Disp: {item.producto.stockActual}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <div className="text-xs font-bold text-slate-900 tabular-nums">
                      ${formatMoney(item.cantidad * item.producto.precioVenta)}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleQtyDelta(item.producto.id, -1)}
                        className="p-1 border border-slate-200 rounded hover:bg-slate-100 text-slate-600"
                        title="Restar 1"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQtyDelta(item.producto.id, 1)}
                        className="p-1 border border-slate-200 rounded hover:bg-slate-100 text-slate-600"
                        title="Sumar 1"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveFromCart(item.producto.id)}
                        className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded"
                        title="Borrar de la venta"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Borrar</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-500">
              Escanea o agrega productos para ver aquí su foto e información antes de cobrar.
            </div>
          )}

          <div className="space-y-2 text-sm border-b border-slate-200 pb-4">
            <div className="flex justify-between text-slate-600">
              <span>Unidades en carrito</span>
              <span className="font-semibold tabular-nums text-slate-900">{totalUnidades}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Ganancia estimada</span>
              <span className="font-semibold tabular-nums text-emerald-700">
                +${formatMoney(gananciaEstimada)} MXN
              </span>
            </div>
            <div className="flex justify-between items-baseline pt-1">
              <span className="font-semibold text-slate-900">Total a cobrar</span>
              <span className="text-2xl font-bold text-[#0F6CBD] tabular-nums">
                ${formatMoney(totalPagar)} MXN
              </span>
            </div>
          </div>

          {/* Selector de Método de Pago */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-700 block">
              Método de pago al cobrar
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['Efectivo', 'Tarjeta', 'Transferencia', 'Pago Mixto'] as MetodoPago[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMetodoPago(m)}
                  className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-bold rounded-md border transition-colors ${
                    metodoPago === m
                      ? 'bg-[#0F6CBD] text-white border-[#0F6CBD] shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {m === 'Efectivo' ? <Banknote className="w-4 h-4" /> : <CreditCard className="w-4 h-4" />}
                  {m}
                </button>
              ))}
            </div>
          </div>

          {metodoPago === 'Efectivo' ? (
            <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  ¿Con cuánto paga el cliente? (MXN)
                </label>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setEfectivoRecibido(totalPagar > 0 ? totalPagar.toFixed(2) : '')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100"
                  >
                    Exacto
                  </button>
                  {[50, 100, 200, 500, 1000].map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setEfectivoRecibido(String(b))}
                      className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 tabular-nums"
                    >
                      ${b}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-500">$</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={efectivoRecibido}
                  onChange={(e) => setEfectivoRecibido(e.target.value)}
                  placeholder={totalPagar > 0 ? totalPagar.toFixed(2) : '0.00'}
                  className="flex-1 px-3 py-2 text-base font-mono font-bold bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                />
                <span className="text-xs font-semibold text-slate-500">MXN</span>
              </div>

              {/* Resultado claro del cambio a devolver según costo vs pago */}
              <div
                className={`p-3 rounded-md border ${
                  !calculoCambio.hasValue
                    ? 'bg-white border-slate-200'
                    : calculoCambio.cambio < 0
                      ? 'bg-red-50 border-red-200'
                      : 'bg-emerald-50 border-emerald-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-bold ${
                      !calculoCambio.hasValue
                        ? 'text-slate-600'
                        : calculoCambio.cambio < 0
                          ? 'text-red-800'
                          : 'text-emerald-900'
                    }`}
                  >
                    {calculoCambio.hasValue && calculoCambio.cambio < 0
                      ? 'Falta por pagar'
                      : 'Cambio a devolver'}
                  </span>
                  <span
                    className={`text-xl font-extrabold tabular-nums ${
                      !calculoCambio.hasValue
                        ? 'text-slate-400'
                        : calculoCambio.cambio < 0
                          ? 'text-red-700'
                          : 'text-emerald-700'
                    }`}
                  >
                    ${formatMoney(Math.abs(calculoCambio.cambio))} MXN
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1 tabular-nums">
                  {calculoCambio.hasValue
                    ? calculoCambio.cambio < 0
                      ? `Recibido: $${formatMoney(calculoCambio.montoRecibido)} · Costo total: $${formatMoney(totalPagar)}`
                      : `$${formatMoney(calculoCambio.montoRecibido)} recibido − $${formatMoney(totalPagar)} costo = $${formatMoney(calculoCambio.cambio)} de cambio`
                    : totalPagar > 0
                      ? `Ingresa el billete o monto del cliente para calcular cuánto cambio devolver de $${formatMoney(totalPagar)}.`
                      : 'Agrega productos al carrito para calcular el cambio.'}
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-[#0F6CBD] space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 shrink-0" />
                <span>Cobro por {metodoPago}</span>
              </div>
              <p className="text-slate-700">
                Se registrará el importe exacto de{' '}
                <strong className="tabular-nums">${formatMoney(totalPagar)} MXN</strong> (sin cambio).
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={handleCobrar}
            className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
          >
            Cobrar en {metodoPago} y Registrar Venta
          </button>

          {carrito.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onClearCart();
                setEfectivoRecibido('');
              }}
              className="w-full py-2 px-4 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
            >
              Vaciar Carrito
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
