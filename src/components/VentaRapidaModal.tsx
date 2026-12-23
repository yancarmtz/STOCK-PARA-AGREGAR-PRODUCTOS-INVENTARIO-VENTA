import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  ImagePlus,
  Minus,
  PackagePlus,
  Plus,
  ShoppingCart,
  X,
} from 'lucide-react';
import { MetodoPago, Producto, SalePaymentDetails } from '../types/inventory';
import { ProductThumbnail } from './ProductThumbnail';

interface VentaRapidaModalProps {
  producto: Producto;
  onClose: () => void;
  onCobrarVentaDirecta: (
    producto: Producto,
    cantidad: number,
    payment: SalePaymentDetails
  ) => void;
  onAgregarAlCarrito: (producto: Producto, cantidad: number) => void;
  onReabastecer: (producto: Producto, cantidad: number) => void;
  onUpdateFoto?: (producto: Producto, rutaFoto: string | null) => void;
  onEditarEnInventario?: (producto: Producto) => void;
}

export function VentaRapidaModal({
  producto,
  onClose,
  onCobrarVentaDirecta,
  onAgregarAlCarrito,
  onReabastecer,
  onUpdateFoto,
  onEditarEnInventario,
}: VentaRapidaModalProps) {
  const sinStock = producto.stockActual <= 0;
  const [cantidad, setCantidad] = useState<number>(sinStock ? 1 : 1);
  const [metodoPago, setMetodoPago] = useState<MetodoPago>('Efectivo');
  const [efectivoInput, setEfectivoInput] = useState<string>('');
  const [mixtoOtroInput, setMixtoOtroInput] = useState<string>('');

  const cantidadVentaValida = sinStock
    ? 0
    : Math.max(1, Math.min(cantidad, producto.stockActual));

  const calculos = useMemo(() => {
    const subtotal = cantidadVentaValida * producto.precioVenta;
    const stockRestante = Math.max(0, producto.stockActual - cantidadVentaValida);
    const quedaraStockBajo = producto.stockMinimo > 0 && stockRestante > 0 && stockRestante <= producto.stockMinimo;
    const efectivo = parseFloat(efectivoInput);
    const tieneEfectivo = !Number.isNaN(efectivo) && efectivoInput.trim() !== '';

    if (metodoPago === 'Pago Mixto') {
      const otro = parseFloat(mixtoOtroInput);
      const tieneOtro = !Number.isNaN(otro) && mixtoOtroInput.trim() !== '';
      const montoElectronico = tieneOtro ? Math.max(0, otro) : 0;
      const otroExcedeTotal = montoElectronico > subtotal + 0.001;
      const efectivoRequerido = Math.max(0, Number((subtotal - montoElectronico).toFixed(2)));
      const efectivoRec = tieneEfectivo ? Math.max(0, efectivo) : efectivoRequerido;
      const cambio = Number((efectivoRec - efectivoRequerido).toFixed(2));
      return {
        subtotal,
        stockRestante,
        quedaraStockBajo,
        tieneEfectivo,
        tieneOtro,
        montoElectronico,
        otroExcedeTotal,
        efectivoRequerido,
        efectivoRecibidoMixto: efectivoRec,
        montoRecibido: Number((montoElectronico + efectivoRec).toFixed(2)),
        cambio,
      };
    }

    const montoRecibido =
      metodoPago !== 'Efectivo' ? subtotal : tieneEfectivo ? efectivo : subtotal;
    const cambio = metodoPago !== 'Efectivo' ? 0 : tieneEfectivo ? efectivo - subtotal : 0;

    return {
      subtotal,
      stockRestante,
      quedaraStockBajo,
      tieneEfectivo,
      tieneOtro: false,
      montoElectronico: 0,
      otroExcedeTotal: false,
      efectivoRequerido: subtotal,
      efectivoRecibidoMixto: tieneEfectivo ? efectivo : subtotal,
      montoRecibido,
      cambio,
    };
  }, [cantidadVentaValida, producto, efectivoInput, mixtoOtroInput, metodoPago]);

  const formatMoney = (val: number) =>
    val.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const ajustarCantidad = (delta: number) => {
    setCantidad((prev) => {
      const next = prev + delta;
      if (next < 1) return 1;
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl shadow-xl overflow-hidden">
        {/* Encabezado */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Producto Escaneado · Venta Rápida
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ajusta unidades, calcula el cambio y descuenta automáticamente del inventario.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200/60"
            aria-label="Cerrar pantalla de venta"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Tarjeta del Producto */}
          <div className="flex items-start gap-4 p-4 rounded-lg border border-slate-200 bg-slate-50/70">
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <label
                data-no-press-blue="true"
                className="cursor-pointer group relative"
                title="Haz clic para agregar o cambiar la imagen del producto"
              >
                <ProductThumbnail src={producto.rutaFoto} alt={producto.nombre} size="lg" />
                {onUpdateFoto && (
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === 'string') {
                          onUpdateFoto(producto, reader.result);
                        }
                      };
                      reader.readAsDataURL(file);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                )}
              </label>
              {onUpdateFoto && (
                <label className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-[#0F6CBD] bg-white hover:bg-blue-50 border border-blue-200 rounded cursor-pointer">
                  <ImagePlus className="w-3 h-3" />
                  {producto.rutaFoto ? 'Cambiar foto' : 'Agregar foto'}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === 'string') {
                          onUpdateFoto(producto, reader.result);
                        }
                      };
                      reader.readAsDataURL(file);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-mono text-xs text-slate-500">{producto.codigoBarras}</div>
              <h3 className="text-base font-bold text-slate-900 mt-0.5 leading-snug">
                {producto.nombre}
              </h3>
              <p className="text-xs text-slate-500 mt-1">{producto.categoria}</p>
              <div className="flex flex-wrap items-baseline gap-4 mt-2.5">
                <div>
                  <span className="text-[11px] text-slate-500 block">Precio unitario</span>
                  <span className="text-lg font-bold text-[#0F6CBD] tabular-nums">
                    ${formatMoney(producto.precioVenta)} MXN
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Stock actual</span>
                  <span
                    className={`text-lg font-bold tabular-nums ${
                      producto.stockActual <= producto.stockMinimo
                        ? 'text-red-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {producto.stockActual} pzas
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Límites (Mín / Máx)</span>
                  <span className="text-xs font-semibold text-slate-700 tabular-nums">
                    Mín: {producto.stockMinimo} · Máx: {producto.stockMaximo}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {sinStock && (
            <div className="px-3.5 py-2.5 rounded-md border border-red-200 bg-red-50 text-xs text-red-800 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Sin existencias disponibles para vender (Stock: 0). Puedes usar &quot;Reabastecer&quot; para sumar mercancía.
              </span>
            </div>
          )}

          {/* Selector de Cantidad */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                Cantidad de unidades / paquetes
              </label>
              {!sinStock && cantidad > producto.stockActual && (
                <span className="text-xs font-medium text-red-700">
                  Máximo vendible: {producto.stockActual} (para venta directa/carrito)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => ajustarCantidad(-1)}
                className="p-2.5 border border-slate-200 rounded-md hover:bg-slate-100 text-slate-700"
                aria-label="Disminuir cantidad"
              >
                <Minus className="w-4 h-4" />
              </button>

              <input
                type="number"
                min={1}
                value={cantidad}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setCantidad(Number.isNaN(val) || val < 1 ? 1 : val);
                }}
                className="w-24 py-2 px-3 text-center text-base font-bold tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
              />

              <button
                type="button"
                onClick={() => ajustarCantidad(1)}
                className="p-2.5 border border-slate-200 rounded-md hover:bg-slate-100 text-slate-700"
                aria-label="Aumentar cantidad"
              >
                <Plus className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => ajustarCantidad(5)}
                className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-md bg-slate-50 hover:bg-slate-100 text-slate-700"
              >
                +5
              </button>
              <button
                type="button"
                onClick={() => ajustarCantidad(10)}
                className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-md bg-slate-50 hover:bg-slate-100 text-slate-700"
              >
                +10
              </button>
            </div>
          </div>

          {/* Cálculos en tiempo real: Stock restante y Total MXN */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-lg border border-slate-200 bg-white">
              <span className="text-[11px] text-slate-500 block">Stock después</span>
              <span
                className={`text-base font-bold tabular-nums mt-0.5 block ${
                  calculos.stockRestante <= 0 || calculos.quedaraStockBajo ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {calculos.stockRestante} pzas
              </span>
              {!sinStock && calculos.stockRestante <= 0 && (
                <span className="text-[11px] text-red-600 font-medium">
                  Ya no quedará producto
                </span>
              )}
              {!sinStock && calculos.quedaraStockBajo && (
                <span className="text-[11px] text-red-600 font-medium">
                  Poco producto (mín. {producto.stockMinimo})
                </span>
              )}
            </div>

            <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/70">
              <span className="text-[11px] text-[#0F6CBD] font-medium block">Total a cobrar</span>
              <span className="text-lg font-bold tabular-nums text-[#0F6CBD] mt-0.5 block">
                ${formatMoney(calculos.subtotal)}
              </span>
              <span className="text-[11px] text-slate-600">MXN</span>
            </div>
          </div>

          {/* Método de pago + Calculadora de Cambio (MXN) */}
          {!sinStock && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['Efectivo', 'Tarjeta', 'Transferencia', 'Pago Mixto'] as MetodoPago[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMetodoPago(m)}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold rounded-md border transition-colors ${
                      metodoPago === m
                        ? m === 'Efectivo'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-[#0F6CBD] text-white border-[#0F6CBD]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {m === 'Efectivo' ? <Banknote className="w-4 h-4" /> : <CreditCard className="w-4 h-4" />}
                    {m}
                  </button>
                ))}
              </div>

              {metodoPago === 'Efectivo' || metodoPago === 'Pago Mixto' ? (
                <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-3">
                  {metodoPago === 'Pago Mixto' && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-slate-200">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-slate-700 block">
                          Parte con Tarjeta / Transferencia (MXN)
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-500">$</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={mixtoOtroInput}
                            onChange={(e) => setMixtoOtroInput(e.target.value)}
                            placeholder="0.00"
                            className="w-36 px-3 py-1.5 text-sm font-mono font-bold bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                          />
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-[11px] font-semibold text-slate-500 block">
                          Restante en efectivo
                        </span>
                        <span
                          className={`text-base font-bold tabular-nums ${
                            calculos.otroExcedeTotal ? 'text-red-700' : 'text-[#0F6CBD]'
                          }`}
                        >
                          {calculos.otroExcedeTotal
                            ? 'Excede el total'
                            : `$${formatMoney(calculos.efectivoRequerido)} MXN`}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      {metodoPago === 'Pago Mixto'
                        ? 'Efectivo recibido (MXN)'
                        : '¿Con cuánto paga el cliente? (MXN)'}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setEfectivoInput(
                            calculos.efectivoRequerido > 0
                              ? calculos.efectivoRequerido.toFixed(2)
                              : ''
                          )
                        }
                        className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100"
                      >
                        Exacto
                      </button>
                      {[50, 100, 200, 500, 1000].map((billete) => (
                        <button
                          key={billete}
                          type="button"
                          onClick={() => setEfectivoInput(String(billete))}
                          className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 tabular-nums"
                        >
                          ${billete}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-500">$</span>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={efectivoInput}
                        onChange={(e) => setEfectivoInput(e.target.value)}
                        placeholder={
                          calculos.efectivoRequerido > 0
                            ? calculos.efectivoRequerido.toFixed(2)
                            : '0.00'
                        }
                        className="w-40 px-3 py-2 text-base font-mono font-bold bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
                      />
                    </div>
                    <div
                      className={`flex-1 min-w-[200px] px-3 py-2 rounded-md border text-right ${
                        calculos.otroExcedeTotal || (calculos.tieneEfectivo && calculos.cambio < 0)
                          ? 'bg-red-50 border-red-200'
                          : !calculos.tieneEfectivo && !calculos.tieneOtro
                            ? 'bg-white border-slate-200'
                            : 'bg-emerald-50 border-emerald-300'
                      }`}
                    >
                      <span className="text-[11px] font-semibold text-slate-600 block">
                        {calculos.otroExcedeTotal
                          ? 'Monto inválido'
                          : calculos.tieneEfectivo && calculos.cambio < 0
                            ? 'Falta por cubrir'
                            : 'Cambio a devolver al cliente'}
                      </span>
                      <span
                        className={`text-xl font-extrabold tabular-nums ${
                          calculos.otroExcedeTotal || (calculos.tieneEfectivo && calculos.cambio < 0)
                            ? 'text-red-700'
                            : !calculos.tieneEfectivo && !calculos.tieneOtro
                              ? 'text-slate-400'
                              : 'text-emerald-700'
                        }`}
                      >
                        ${formatMoney(calculos.otroExcedeTotal ? 0 : Math.abs(calculos.cambio))} MXN
                      </span>
                      {!calculos.otroExcedeTotal && calculos.tieneEfectivo && calculos.cambio >= 0 && (
                        <span className="text-[11px] text-emerald-800 block tabular-nums">
                          {metodoPago === 'Pago Mixto'
                            ? `$${formatMoney(calculos.efectivoRecibidoMixto)} − $${formatMoney(calculos.efectivoRequerido)} = $${formatMoney(calculos.cambio)}`
                            : `$${formatMoney(calculos.montoRecibido)} − $${formatMoney(calculos.subtotal)} = $${formatMoney(calculos.cambio)}`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg border border-blue-200 bg-blue-50 text-xs text-[#0F6CBD] font-medium">
                  Pago con {metodoPago} por ${formatMoney(calculos.subtotal)} MXN (importe exacto, sin cambio).
                </div>
              )}
            </div>
          )}
        </div>

        {/* Acciones */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onReabastecer(producto, cantidad);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors"
            >
              <PackagePlus className="w-4 h-4" />
              Reabastecer (+{cantidad})
            </button>
            {onEditarEnInventario && (
              <button
                type="button"
                onClick={() => {
                  onEditarEnInventario(producto);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-[#0F6CBD] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors"
              >
                Actualizar info
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={sinStock}
              onClick={() => {
                onAgregarAlCarrito(producto, cantidadVentaValida);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors disabled:opacity-50"
            >
              <ShoppingCart className="w-4 h-4" />
              Agregar al Carrito ({cantidadVentaValida})
            </button>

            <button
              type="button"
              disabled={
                sinStock ||
                (metodoPago === 'Efectivo' && calculos.tieneEfectivo && calculos.cambio < -0.001) ||
                (metodoPago === 'Pago Mixto' &&
                  (calculos.otroExcedeTotal || (calculos.tieneEfectivo && calculos.cambio < -0.001)))
              }
              onClick={() => {
                const esMixtoConDetalle =
                  metodoPago === 'Pago Mixto' && (calculos.tieneOtro || calculos.tieneEfectivo);
                onCobrarVentaDirecta(
                  producto,
                  cantidadVentaValida,
                  esMixtoConDetalle
                    ? {
                        metodoPago,
                        montoRecibido: calculos.montoRecibido,
                        montoElectronicoMixto: calculos.montoElectronico,
                        montoEfectivoRecibidoMixto: calculos.efectivoRecibidoMixto,
                      }
                    : {
                        metodoPago,
                        montoRecibido: calculos.montoRecibido,
                      }
                );
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              Cobrar en {metodoPago} (${formatMoney(calculos.subtotal)})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
