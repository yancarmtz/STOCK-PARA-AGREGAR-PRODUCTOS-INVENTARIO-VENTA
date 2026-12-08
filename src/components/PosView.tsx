import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Barcode,
  CheckCircle2,
  Minus,
  Plus,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { CartItem, Producto } from '../types/inventory';
import { playScannerBeep } from '../utils/barcode';
import { ProductThumbnail } from './ProductThumbnail';
import { WindowsScannerDetector } from './WindowsScannerDetector';

interface PosViewProps {
  productos: Producto[];
  carrito: CartItem[];
  abrirPantallaAlEscanear: boolean;
  onToggleAbrirPantalla: () => void;
  onScanCode: (code: string, modoReabastecer: boolean) => void;
  onUpdateCartQuantity: (productId: number, delta: number) => string | null;
  onRemoveFromCart: (productId: number) => void;
  onClearCart: () => void;
  onCompletarVenta: (items: CartItem[]) => { ok: boolean; message: string };
}

export function PosView({
  productos,
  carrito,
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
  const [modoReabastecer, setModoReabastecer] = useState(false);
  const [efectivoRecibido, setEfectivoRecibido] = useState('');
  const [alerta, setAlerta] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    scannerInputRef.current?.focus();
    return () => {
      if (posFlushTimerRef.current !== null) {
        window.clearTimeout(posFlushTimerRef.current);
      }
    };
  }, []);

  const procesarCodigo = useCallback(
    (rawCode: string) => {
      if (posFlushTimerRef.current !== null) {
        window.clearTimeout(posFlushTimerRef.current);
        posFlushTimerRef.current = null;
      }
      posBurstCountRef.current = 0;
      const code = rawCode.trim();
      setCodigoInput('');
      if (!code) return;
      onScanCode(code, modoReabastecer);
      setTimeout(() => scannerInputRef.current?.focus(), 20);
    },
    [onScanCode, modoReabastecer]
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
    const efectivo = parseFloat(efectivoRecibido);
    const hasValue = !Number.isNaN(efectivo) && efectivoRecibido.trim() !== '';
    return {
      hasValue,
      cambio: hasValue ? efectivo - totalPagar : 0,
    };
  }, [efectivoRecibido, totalPagar]);

  const handleCobrar = () => {
    if (carrito.length === 0) {
      setAlerta({ text: 'El carrito está vacío.', isError: true });
      return;
    }

    const res = onCompletarVenta(carrito);
    setAlerta({ text: res.message, isError: !res.ok });
    if (res.ok) {
      setEfectivoRecibido('');
      playScannerBeep();
      scannerInputRef.current?.focus();
    }
  };

  const formatMoney = (val: number) =>
    val.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Izquierda: Lector USB / COM + Carrito */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Punto de Venta Rápido (MXN)</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Compatible con lectores láser USB HID, Bluetooth y puerto serie COM en Windows.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md cursor-pointer select-none">
              <input
                type="checkbox"
                checked={abrirPantallaAlEscanear}
                onChange={onToggleAbrirPantalla}
                className="accent-[#0F6CBD]"
              />
              Pantalla al escanear
            </label>

            <div className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setModoReabastecer(false)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  !modoReabastecer ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Modo Venta
              </button>
              <button
                type="button"
                onClick={() => setModoReabastecer(true)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  modoReabastecer ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600'
                }`}
              >
                Reabastecer (+1 Stock)
              </button>
            </div>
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
                    procesarCodigo(captured);
                  }, 150);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && codigoInput.trim().length >= 4) {
                  e.preventDefault();
                  procesarCodigo(codigoInput);
                }
              }}
              placeholder="Presiona el botón de tu escáner Windows (detecta automáticamente con Enter, Tab o sin sufijo)..."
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
                onClick={() => procesarCodigo(p.codigoBarras)}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-200 font-mono transition-colors"
                title={p.nombre}
              >
                {p.codigoBarras}
              </button>
            ))}
          <button
            type="button"
            onClick={() => procesarCodigo('3017620422003')}
            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#0F6CBD] rounded border border-blue-200 font-mono transition-colors"
            title="Simula escanear un producto nuevo no registrado localmente"
          >
            3017620422003 (Nuevo Internet)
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

        {/* Carrito de Venta */}
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          {carrito.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <ShoppingCart className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700">Carrito de venta vacío</p>
              <p className="text-xs text-slate-500 mt-1">
                Escanea cualquier producto para abrir la pantalla rápida o agregarlo al cobro.
              </p>
            </div>
          ) : (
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
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-8 text-center font-semibold tabular-nums">
                          {item.cantidad}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQtyDelta(item.producto.id, 1)}
                          className="p-1 border border-slate-200 rounded hover:bg-slate-100"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold tabular-nums text-slate-900">
                      ${(item.cantidad * item.producto.precioVenta).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onRemoveFromCart(item.producto.id)}
                        className="p-1.5 text-slate-400 hover:text-red-700 rounded"
                        title="Quitar"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Derecha: Detector de Escáneres Windows + Resumen de Cobro */}
      <div className="lg:col-span-4 space-y-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <WindowsScannerDetector
            onBarcodeDetected={(code) => procesarCodigo(code)}
            listenGlobalHid={false}
          />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">Resumen de Cobro (MXN)</h2>

          {carrito.length > 0 ? (
            <div className="max-h-60 overflow-y-auto space-y-2 p-2 rounded-lg bg-slate-50 border border-slate-200">
              {carrito.map((item) => (
                <div
                  key={item.producto.id}
                  className="flex items-center gap-3 p-2 rounded-md bg-white border border-slate-200"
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
                    <div className="text-[11px] font-semibold text-[#0F6CBD] tabular-nums mt-0.5">
                      {item.cantidad} × ${formatMoney(item.producto.precioVenta)} MXN{' '}
                      <span className="text-slate-400 font-normal">
                        · Disp: {item.producto.stockActual}
                      </span>
                    </div>
                  </div>
                  <div className="text-xs font-bold text-slate-900 tabular-nums shrink-0">
                    ${formatMoney(item.cantidad * item.producto.precioVenta)}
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

          {/* Calculadora de Efectivo y Cambio (MXN) */}
          <div className="space-y-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                Efectivo recibido (MXN)
              </label>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setEfectivoRecibido(totalPagar > 0 ? totalPagar.toFixed(2) : '')}
                  className="px-2 py-0.5 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-100"
                >
                  Exacto
                </button>
                {[100, 200, 500].map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setEfectivoRecibido(String(b))}
                    className="px-2 py-0.5 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-100 tabular-nums"
                  >
                    ${b}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <input
                type="number"
                step="0.5"
                min="0"
                value={efectivoRecibido}
                onChange={(e) => setEfectivoRecibido(e.target.value)}
                placeholder="0.00"
                className="w-32 px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
              />
              <div className="text-right">
                <span className="text-[11px] text-slate-500 block">
                  {calculoCambio.hasValue && calculoCambio.cambio < 0 ? 'Falta' : 'Cambio'}
                </span>
                <span
                  className={`text-base font-bold tabular-nums ${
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
            </div>
          </div>

          <button
            type="button"
            onClick={handleCobrar}
            className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
          >
            Cobrar y Registrar Venta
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
