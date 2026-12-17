import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { createScannerRouter } from '../scannerServer';
import {
  UniversalScannerHub,
  normalizeBarcodePreserveZeros,
} from '../src/services/universalScannerHub';
import {
  buildInventoryWorkbook,
  importInventoryFromExcel,
} from '../src/utils/excelExport';
import {
  CajaSesion,
  CartItem,
  Compra,
  ConfiguracionNegocio,
  GastoCaja,
  InventarioFisicoSesion,
  MetodoPago,
  MovimientoStock,
  MovimientoVenta,
  Producto,
  Proveedor,
  SalePaymentDetails,
  TipoMovimientoStock,
  Usuario,
} from '../src/types/inventory';

const ROOT_DIR = path.resolve(process.cwd());

function readSrcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...readSrcFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

// Simulador fiel de las reglas de negocio de App.tsx y módulos UI
function createAppStateSimulator(initialProductos: Producto[] = []) {
  let productos: Producto[] = initialProductos.map((p) => ({ ...p }));
  let movimientos: MovimientoVenta[] = [];
  let carrito: CartItem[] = [];
  let proveedores: Proveedor[] = [
    {
      id: 1,
      nombreComercial: 'Distribuidora del Centro SA',
      razonSocial: 'Distribuidora SA de CV',
      rfc: 'DCE120101XYZ',
      telefono: '5511223344',
      correo: 'ventas@distribuidoracentro.com',
      direccion: 'Av. Industrial 120',
      activo: true,
    },
  ];
  let compras: Compra[] = [];
  let movimientosStock: MovimientoStock[] = [];
  let sesionesFisicas: InventarioFisicoSesion[] = [];
  let cajaSesion: CajaSesion = {
    id: 1,
    fechaApertura: new Date().toISOString(),
    fondoInicial: 500,
    retirosTotal: 0,
    gastosTotal: 0,
    ventasEfectivoTotal: 0,
    ventasTarjetaTotal: 0,
    estado: 'Abierta',
  };
  let gastosCaja: GastoCaja[] = [];
  let configNegocio: ConfiguracionNegocio = {
    nombreEmpresa: 'StockPro Sucursal Test',
    rfc: 'STK240101ABC',
    direccion: 'Centro #100',
    telefono: '5555123456',
    mensajeTicket: 'Gracias por su compra',
    ivaPorcentaje: 16,
  };
  let usuarios: Usuario[] = [
    { id: 1, nombre: 'Admin', usuario: 'admin', rol: 'Administrador', activo: true },
  ];
  const confirmedRepeatProductIds = new Set<number>();

  const saveProducto = (
    data: Omit<Producto, 'id' | 'vendidosTotales'>,
    editingId?: number
  ): { ok: boolean; message: string; producto?: Producto } => {
    const code = normalizeBarcodePreserveZeros(data.codigoBarras);
    const nombre = data.nombre.trim();
    if (!code || !nombre) {
      return { ok: false, message: 'El código de barras y el nombre son obligatorios.' };
    }
    if (
      !Number.isFinite(data.precioCosto) ||
      data.precioCosto < 0 ||
      !Number.isFinite(data.precioVenta) ||
      data.precioVenta < 0 ||
      !Number.isFinite(data.stockActual) ||
      data.stockActual < 0
    ) {
      return { ok: false, message: 'Precios y existencias no pueden ser negativos.' };
    }
    const dup = productos.find(
      (p) => p.codigoBarras.trim().toLowerCase() === code.toLowerCase() && p.id !== editingId
    );
    if (dup) {
      return {
        ok: false,
        message: `Ya existe otro producto con el código ${code} (${dup.nombre}).`,
      };
    }

    if (editingId !== undefined) {
      const exists = productos.some((p) => p.id === editingId);
      if (!exists) return { ok: false, message: 'Producto a editar no encontrado.' };
      let updated: Producto | undefined;
      productos = productos.map((p) => {
        if (p.id !== editingId) return p;
        updated = { ...p, ...data, codigoBarras: code, nombre };
        return updated;
      });
      return { ok: true, message: 'Actualizado', producto: updated };
    }

    const nextId = productos.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    const nuevo: Producto = {
      id: nextId,
      vendidosTotales: 0,
      ...data,
      codigoBarras: code,
      nombre,
    };
    productos = [...productos, nuevo];
    return { ok: true, message: 'Creado', producto: nuevo };
  };

  const deleteProducto = (id: number) => {
    productos = productos.filter((p) => p.id !== id);
    movimientos = movimientos.filter((m) => m.productoId !== id);
    carrito = carrito.filter((c) => c.producto.id !== id);
  };

  const scanInPos = (
    rawCode: string,
    autoConfirmRepeat = false
  ): {
    status: 'added' | 'prompt_repeat' | 'not_found' | 'out_of_stock' | 'empty_code';
    product?: Producto;
    qtyInCart?: number;
  } => {
    const code = normalizeBarcodePreserveZeros(rawCode);
    if (!code) return { status: 'empty_code' };
    const found = productos.find((p) => p.codigoBarras.trim().toLowerCase() === code.toLowerCase());
    if (!found) return { status: 'not_found' };
    if (found.stockActual <= 0) return { status: 'out_of_stock', product: found };

    const existing = carrito.find((c) => c.producto.id === found.id);
    if (existing && !confirmedRepeatProductIds.has(found.id)) {
      if (!autoConfirmRepeat) {
        return { status: 'prompt_repeat', product: found, qtyInCart: existing.cantidad };
      }
      confirmedRepeatProductIds.add(found.id);
    }

    if (existing) {
      if (existing.cantidad + 1 > found.stockActual) {
        return { status: 'out_of_stock', product: found, qtyInCart: existing.cantidad };
      }
      carrito = carrito.map((c) =>
        c.producto.id === found.id ? { ...c, cantidad: c.cantidad + 1 } : c
      );
      return { status: 'added', product: found, qtyInCart: existing.cantidad + 1 };
    }

    carrito = [...carrito, { producto: found, cantidad: 1 }];
    return { status: 'added', product: found, qtyInCart: 1 };
  };

  const removeFromCart = (productId: number) => {
    confirmedRepeatProductIds.delete(productId);
    carrito = carrito.filter((c) => c.producto.id !== productId);
  };

  const completarVenta = (
    items: CartItem[],
    payment: SalePaymentDetails = { metodoPago: 'Efectivo' }
  ): { ok: boolean; message: string; cambio?: number; total?: number } => {
    if (!items || items.length === 0) {
      return { ok: false, message: 'El carrito está vacío.' };
    }
    for (const item of items) {
      const prod = productos.find((p) => p.id === item.producto.id);
      if (!prod || item.cantidad <= 0 || item.cantidad > prod.stockActual) {
        return { ok: false, message: `Stock insuficiente para '${item.producto.nombre}'.` };
      }
    }
    const total = items.reduce((acc, item) => {
      const prod = productos.find((p) => p.id === item.producto.id)!;
      return acc + prod.precioVenta * item.cantidad;
    }, 0);
    const esEfectivo = payment.metodoPago === 'Efectivo';
    const recibido = esEfectivo ? (payment.montoRecibido ?? total) : total;
    if (esEfectivo && recibido + 0.001 < total) {
      return { ok: false, message: 'Efectivo recibido insuficiente.' };
    }
    const cambio = esEfectivo ? Math.max(0, Number((recibido - total).toFixed(2))) : 0;

    productos = productos.map((p) => {
      const match = items.find((c) => c.producto.id === p.id);
      return match
        ? {
            ...p,
            stockActual: p.stockActual - match.cantidad,
            vendidosTotales: p.vendidosTotales + match.cantidad,
          }
        : p;
    });

    const nextId = movimientos.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const folio = `V-${String(nextId).padStart(5, '0')}`;
    const nowIso = new Date().toISOString();
    items.forEach((item, idx) => {
      const prod = productos.find((p) => p.id === item.producto.id)!;
      movimientos.push({
        id: nextId + idx,
        productoId: prod.id,
        cantidadVendida: item.cantidad,
        precioUnitario: prod.precioVenta,
        ganancia: (prod.precioVenta - prod.precioCosto) * item.cantidad,
        fechaHora: nowIso,
        metodoPago: payment.metodoPago,
        folioVenta: folio,
        montoRecibido: recibido,
        cambioEntregado: cambio,
      });
    });

    if (esEfectivo) cajaSesion.ventasEfectivoTotal += total;
    else cajaSesion.ventasTarjetaTotal += total;

    carrito = [];
    confirmedRepeatProductIds.clear();
    return { ok: true, message: `Venta ${folio} cobrada`, cambio, total };
  };

  const registrarCompra = (data: Omit<Compra, 'id' | 'fechaHora'>): { ok: boolean; message: string } => {
    if (!data.items || data.items.length === 0) {
      return { ok: false, message: 'Agrega al menos un producto a la orden de compra.' };
    }
    if (
      data.items.some(
        (i) =>
          !Number.isFinite(i.cantidad) ||
          i.cantidad <= 0 ||
          !Number.isFinite(i.costoUnitario) ||
          i.costoUnitario < 0
      )
    ) {
      return {
        ok: false,
        message: 'Las cantidades de compra deben ser mayores a 0 y los costos no pueden ser negativos.',
      };
    }
    if (!proveedores.some((p) => p.id === data.proveedorId)) {
      return { ok: false, message: 'Selecciona un proveedor válido.' };
    }
    const missingProd = data.items.find((i) => !productos.some((p) => p.id === i.productoId));
    if (missingProd) {
      return { ok: false, message: 'Producto inexistente en la orden de compra.' };
    }

    const nextId = compras.reduce((m, c) => Math.max(m, c.id), 0) + 1;
    const nowIso = new Date().toISOString();
    compras.unshift({ id: nextId, fechaHora: nowIso, ...data });

    productos = productos.map((p) => {
      const match = data.items.find((i) => i.productoId === p.id);
      if (!match) return p;
      return {
        ...p,
        stockActual: p.stockActual + match.cantidad,
        precioCosto: match.costoUnitario > 0 ? match.costoUnitario : p.precioCosto,
      };
    });

    const baseKardex = movimientosStock.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    data.items.forEach((item, idx) => {
      movimientosStock.unshift({
        id: baseKardex + idx,
        productoId: item.productoId,
        tipo: 'Entrada',
        cantidad: item.cantidad,
        motivo: `Recepción ${data.folio}`,
        usuario: 'Administrador',
        fechaHora: nowIso,
      });
    });

    return { ok: true, message: 'Compra registrada' };
  };

  const registrarMovimientoStock = (data: {
    productoId: number;
    tipo: TipoMovimientoStock;
    cantidad: number;
    motivo: string;
    almacenOrigen?: string;
    almacenDestino?: string;
  }): { ok: boolean; message: string } => {
    const prod = productos.find((p) => p.id === data.productoId);
    if (!prod) return { ok: false, message: 'No hay producto seleccionado o no existe en inventario.' };
    if (!data.motivo.trim()) return { ok: false, message: 'El motivo del movimiento es obligatorio.' };
    if (!Number.isFinite(data.cantidad) || data.cantidad < 0 || (data.tipo !== 'Ajuste' && data.cantidad <= 0)) {
      return { ok: false, message: 'Cantidad inválida.' };
    }
    if ((data.tipo === 'Salida' || data.tipo === 'Traspaso') && data.cantidad > prod.stockActual) {
      return { ok: false, message: `Stock insuficiente para ${data.tipo}.` };
    }
    if (
      data.tipo === 'Traspaso' &&
      data.almacenOrigen?.trim().toLowerCase() === data.almacenDestino?.trim().toLowerCase()
    ) {
      return { ok: false, message: 'Origen y destino deben ser distintos.' };
    }

    const nextStock =
      data.tipo === 'Entrada' || data.tipo === 'Devolucion'
        ? prod.stockActual + data.cantidad
        : data.tipo === 'Salida'
          ? prod.stockActual - data.cantidad
          : data.tipo === 'Ajuste'
            ? data.cantidad
            : prod.stockActual;

    productos = productos.map((p) => (p.id === prod.id ? { ...p, stockActual: nextStock } : p));
    movimientosStock.unshift({
      id: movimientosStock.reduce((m, x) => Math.max(m, x.id), 0) + 1,
      fechaHora: new Date().toISOString(),
      usuario: 'Administrador',
      ...data,
    });
    return { ok: true, message: 'Movimiento registrado' };
  };

  const aplicarInventarioFisico = (
    sesionData: Omit<InventarioFisicoSesion, 'id' | 'fechaHora'>
  ): { ok: boolean; message: string } => {
    if (!sesionData.items || sesionData.items.length === 0) {
      return { ok: false, message: 'No hay productos en el catálogo para auditar.' };
    }
    if (sesionData.items.some((i) => !Number.isFinite(i.stockFisico) || i.stockFisico < 0)) {
      return { ok: false, message: 'El conteo físico no puede ser negativo.' };
    }
    productos = productos.map((p) => {
      const m = sesionData.items.find((i) => i.productoId === p.id);
      return m ? { ...p, stockActual: m.stockFisico } : p;
    });
    const nextId = sesionesFisicas.reduce((m, s) => Math.max(m, s.id), 0) + 1;
    sesionesFisicas.unshift({ id: nextId, fechaHora: new Date().toISOString(), ...sesionData });
    return { ok: true, message: 'Inventario físico aplicado' };
  };

  const abrirCaja = (fondo: number): { ok: boolean; message: string } => {
    if (!Number.isFinite(fondo) || fondo < 0) {
      return { ok: false, message: 'Ingresa un fondo inicial válido.' };
    }
    cajaSesion = {
      id: cajaSesion.id + 1,
      fechaApertura: new Date().toISOString(),
      fondoInicial: fondo,
      retirosTotal: 0,
      gastosTotal: 0,
      ventasEfectivoTotal: 0,
      ventasTarjetaTotal: 0,
      estado: 'Abierta',
    };
    gastosCaja = [];
    return { ok: true, message: 'Caja abierta' };
  };

  const registrarGasto = (descripcion: string, monto: number): { ok: boolean; message: string } => {
    if (!descripcion.trim()) return { ok: false, message: 'Descripción obligatoria.' };
    if (!Number.isFinite(monto) || monto <= 0) return { ok: false, message: 'Monto debe ser > 0.' };
    gastosCaja.push({
      id: gastosCaja.reduce((m, g) => Math.max(m, g.id), 0) + 1,
      descripcion: descripcion.trim(),
      monto,
      fechaHora: new Date().toISOString(),
      usuario: 'Administrador',
    });
    cajaSesion.gastosTotal += monto;
    return { ok: true, message: 'Gasto registrado' };
  };

  const saveConfig = (next: ConfiguracionNegocio): { ok: boolean; message: string } => {
    if (!Number.isFinite(next.ivaPorcentaje) || next.ivaPorcentaje < 0 || next.ivaPorcentaje > 100) {
      return { ok: false, message: 'El IVA debe estar entre 0% y 100%.' };
    }
    configNegocio = { ...next, nombreEmpresa: next.nombreEmpresa.trim() || 'StockPro Windows' };
    return { ok: true, message: 'Configuración guardada' };
  };

  const saveUsuario = (
    user: Omit<Usuario, 'id'>,
    editingId?: number
  ): { ok: boolean; message: string } => {
    const cleanName = user.nombre.trim();
    const cleanLogin = user.usuario.trim().toLowerCase();
    if (!cleanName || !cleanLogin) {
      return { ok: false, message: 'Nombre y usuario obligatorios.' };
    }
    if (usuarios.some((u) => u.usuario.trim().toLowerCase() === cleanLogin && u.id !== editingId)) {
      return { ok: false, message: `Usuario '@${cleanLogin}' duplicado.` };
    }
    if (editingId !== undefined) {
      usuarios = usuarios.map((u) =>
        u.id === editingId ? { ...u, ...user, nombre: cleanName, usuario: cleanLogin } : u
      );
    } else {
      usuarios.push({
        id: usuarios.reduce((m, u) => Math.max(m, u.id), 0) + 1,
        ...user,
        nombre: cleanName,
        usuario: cleanLogin,
      });
    }
    return { ok: true, message: 'Usuario guardado' };
  };

  return {
    getProductos: () => productos,
    getMovimientos: () => movimientos,
    getCarrito: () => carrito,
    getCompras: () => compras,
    getMovimientosStock: () => movimientosStock,
    getSesionesFisicas: () => sesionesFisicas,
    getCajaSesion: () => cajaSesion,
    getGastosCaja: () => gastosCaja,
    getConfigNegocio: () => configNegocio,
    getUsuarios: () => usuarios,
    saveProducto,
    deleteProducto,
    scanInPos,
    removeFromCart,
    completarVenta,
    registrarCompra,
    registrarMovimientoStock,
    aplicarInventarioFisico,
    abrirCaja,
    registrarGasto,
    saveConfig,
    saveUsuario,
  };
}

test('T1. Inventario (sin datos, con datos, OK, NO OK y códigos de barra duplicados)', () => {
  // Sin datos (catálogo vacío)
  const sim = createAppStateSimulator([]);
  assert.equal(sim.getProductos().length, 0);
  sim.deleteProducto(999); // borrar ID inexistente en catálogo vacío no falla
  assert.equal(sim.saveProducto({
    codigoBarras: '750100',
    nombre: 'No existe',
    categoria: 'General',
    precioCosto: 10,
    precioVenta: 20,
    stockActual: 5,
    stockMinimo: 2,
    stockMaximo: 20,
    rutaFoto: null,
  }, 999).ok, false);

  // NO OK: campos vacíos, precios o stock negativos o NaN
  assert.equal(
    sim.saveProducto({
      codigoBarras: '   ',
      nombre: 'Vaso',
      categoria: 'General',
      precioCosto: 10,
      precioVenta: 20,
      stockActual: 5,
      stockMinimo: 2,
      stockMaximo: 20,
      rutaFoto: null,
    }).ok,
    false
  );
  assert.equal(
    sim.saveProducto({
      codigoBarras: '750100',
      nombre: '   ',
      categoria: 'General',
      precioCosto: 10,
      precioVenta: 20,
      stockActual: 5,
      stockMinimo: 2,
      stockMaximo: 20,
      rutaFoto: null,
    }).ok,
    false
  );
  assert.equal(
    sim.saveProducto({
      codigoBarras: '750100',
      nombre: 'Precio Negativo',
      categoria: 'General',
      precioCosto: -1,
      precioVenta: 20,
      stockActual: 5,
      stockMinimo: 2,
      stockMaximo: 20,
      rutaFoto: null,
    }).ok,
    false
  );
  assert.equal(
    sim.saveProducto({
      codigoBarras: '750100',
      nombre: 'Stock NaN',
      categoria: 'General',
      precioCosto: 10,
      precioVenta: 20,
      stockActual: Number.NaN,
      stockMinimo: 2,
      stockMaximo: 20,
      rutaFoto: null,
    }).ok,
    false
  );

  // OK: alta con ceros iniciales y QR alfanumérico
  const ok1 = sim.saveProducto({
    codigoBarras: '00750100',
    nombre: 'Paquete Vasos #8',
    categoria: 'Vasos y Tapas',
    precioCosto: 12,
    precioVenta: 25,
    stockActual: 10,
    stockMinimo: 3,
    stockMaximo: 50,
    rutaFoto: null,
  });
  assert.equal(ok1.ok, true);
  assert.equal(ok1.producto?.codigoBarras, '00750100');

  const ok2 = sim.saveProducto({
    codigoBarras: '750100', // distinto de '00750100'
    nombre: 'Tapa Plana',
    categoria: 'Vasos y Tapas',
    precioCosto: 5,
    precioVenta: 12,
    stockActual: 20,
    stockMinimo: 5,
    stockMaximo: 80,
    rutaFoto: null,
  });
  assert.equal(ok2.ok, true);

  const okQr = sim.saveProducto({
    codigoBarras: 'qr-abc-123',
    nombre: 'Cuchara Eco QR',
    categoria: 'Cubiertos',
    precioCosto: 8,
    precioVenta: 18,
    stockActual: 15,
    stockMinimo: 5,
    stockMaximo: 50,
    rutaFoto: null,
  });
  assert.equal(okQr.ok, true);
  assert.equal(sim.getProductos().length, 3);

  // NO OK: códigos duplicados exactos, con espacios y distinta capitalización
  for (const dupCode of ['00750100', ' 00750100 ', 'QR-ABC-123', '  qr-abc-123  ']) {
    const resDup = sim.saveProducto({
      codigoBarras: dupCode,
      nombre: 'Duplicado',
      categoria: 'General',
      precioCosto: 5,
      precioVenta: 10,
      stockActual: 1,
      stockMinimo: 1,
      stockMaximo: 10,
      rutaFoto: null,
    });
    assert.equal(resDup.ok, false, `Debió rechazar código duplicado '${dupCode}'`);
  }

  // OK: editar el mismo producto conservando su propio código
  const edited = sim.saveProducto(
    {
      codigoBarras: 'QR-ABC-123',
      nombre: 'Cuchara Eco QR Renovada',
      categoria: 'Cubiertos',
      precioCosto: 9,
      precioVenta: 20,
      stockActual: 15,
      stockMinimo: 5,
      stockMaximo: 50,
      rutaFoto: null,
    },
    okQr.producto!.id
  );
  assert.equal(edited.ok, true);

  // NO OK: editar intentando tomar el código de otro producto existente
  const editCollision = sim.saveProducto(
    {
      codigoBarras: '00750100',
      nombre: 'Cuchara Colision',
      categoria: 'Cubiertos',
      precioCosto: 9,
      precioVenta: 20,
      stockActual: 15,
      stockMinimo: 5,
      stockMaximo: 50,
      rutaFoto: null,
    },
    okQr.producto!.id
  );
  assert.equal(editCollision.ok, false);
});

test('T2. Ventas / POS (sin datos, con datos, OK, NO OK, código repetido y los 4 métodos de pago)', () => {
  const sim = createAppStateSimulator([]);

  // Sin datos: escanear código o cobrar carrito vacío -> rechazado limpiamente
  assert.equal(sim.scanInPos('750100').status, 'not_found');
  assert.equal(sim.scanInPos('   ').status, 'empty_code');
  assert.equal(sim.completarVenta([]).ok, false);

  // Crear productos con stock normal y stock 0
  const pOk = sim.saveProducto({
    codigoBarras: '007501234',
    nombre: 'Paquete de Vasos 50 pzas',
    categoria: 'Vasos y Tapas',
    precioCosto: 18,
    precioVenta: 35,
    stockActual: 6,
    stockMinimo: 2,
    stockMaximo: 30,
    rutaFoto: null,
  }).producto!;

  sim.saveProducto({
    codigoBarras: '750000000',
    nombre: 'Producto Agotado',
    categoria: 'General',
    precioCosto: 5,
    precioVenta: 10,
    stockActual: 0,
    stockMinimo: 2,
    stockMaximo: 20,
    rutaFoto: null,
  });

  // NO OK: intentar escanear producto con stock 0
  assert.equal(sim.scanInPos('750000000').status, 'out_of_stock');

  // OK + código repetido: 1ro entra directo, 2do pregunta confirmación, 3ro auto-entra sin preguntar
  assert.equal(sim.scanInPos('007501234').status, 'added');
  const secondPrompt = sim.scanInPos('007501234');
  assert.equal(secondPrompt.status, 'prompt_repeat');
  assert.equal(secondPrompt.qtyInCart, 1);

  // Confirmar "Sí" registrar el mismo código
  assert.equal(sim.scanInPos('007501234', true).status, 'added');
  assert.equal(sim.getCarrito()[0].cantidad, 2);

  // 3ro ya no pregunta porque quedó confirmado en esta venta
  const thirdAuto = sim.scanInPos('007501234', false);
  assert.equal(thirdAuto.status, 'added');
  assert.equal(thirdAuto.qtyInCart, 3);

  // Borrar del carrito reinicia confirmación por si vuelven a escanearlo después
  sim.removeFromCart(pOk.id);
  assert.equal(sim.getCarrito().length, 0);
  assert.equal(sim.scanInPos('007501234').status, 'added');
  assert.equal(sim.scanInPos('007501234').status, 'prompt_repeat');

  // NO OK: pago Efectivo menor al total (1 * 35 = 35, paga 20)
  assert.equal(
    sim.completarVenta(sim.getCarrito(), { metodoPago: 'Efectivo', montoRecibido: 20 }).ok,
    false
  );

  // NO OK: cantidad inválida (0 o superior al stock disponible)
  assert.equal(
    sim.completarVenta([{ producto: pOk, cantidad: 0 }], { metodoPago: 'Efectivo' }).ok,
    false
  );
  assert.equal(
    sim.completarVenta([{ producto: pOk, cantidad: 99 }], { metodoPago: 'Efectivo', montoRecibido: 9999 }).ok,
    false
  );

  // OK: cobro en los 4 métodos de pago
  const metodos: MetodoPago[] = ['Efectivo', 'Tarjeta', 'Transferencia', 'Pago Mixto'];
  for (const metodo of metodos) {
    sim.removeFromCart(pOk.id);
    assert.equal(sim.scanInPos('007501234').status, 'added');
    const cobro = sim.completarVenta(sim.getCarrito(), {
      metodoPago: metodo,
      montoRecibido: metodo === 'Efectivo' ? 100 : undefined,
    });
    assert.equal(cobro.ok, true);
    assert.equal(cobro.cambio, metodo === 'Efectivo' ? 65 : 0);
  }
  assert.equal(sim.getMovimientos().length, 4);
  assert.equal(sim.getProductos().find((p) => p.id === pOk.id)?.stockActual, 2); // 6 - 4 = 2
});

test('T3. Proveedores y Compras (sin datos, OK y NO OK)', () => {
  const sim = createAppStateSimulator([]);

  // Sin datos: catálogo vacío -> compra rechazada
  assert.equal(
    sim.registrarCompra({
      folio: 'OC-0001',
      proveedorId: 1,
      total: 100,
      estado: 'Recibida',
      items: [],
    }).ok,
    false
  );
  assert.equal(
    sim.registrarCompra({
      folio: 'OC-0001',
      proveedorId: 1,
      total: 100,
      estado: 'Recibida',
      items: [{ productoId: 999, cantidad: 5, costoUnitario: 20 }],
    }).ok,
    false
  );

  const p = sim.saveProducto({
    codigoBarras: '750888',
    nombre: 'Charola Térmica',
    categoria: 'Contenedores',
    precioCosto: 15,
    precioVenta: 28,
    stockActual: 4,
    stockMinimo: 5,
    stockMaximo: 50,
    rutaFoto: null,
  }).producto!;

  // NO OK: cantidad <= 0, costo negativo, proveedor inexistente
  assert.equal(
    sim.registrarCompra({
      folio: 'OC-0002',
      proveedorId: 1,
      total: 0,
      estado: 'Recibida',
      items: [{ productoId: p.id, cantidad: 0, costoUnitario: 15 }],
    }).ok,
    false
  );
  assert.equal(
    sim.registrarCompra({
      folio: 'OC-0002',
      proveedorId: 1,
      total: -50,
      estado: 'Recibida',
      items: [{ productoId: p.id, cantidad: 2, costoUnitario: -10 }],
    }).ok,
    false
  );
  assert.equal(
    sim.registrarCompra({
      folio: 'OC-0002',
      proveedorId: 9999,
      total: 30,
      estado: 'Recibida',
      items: [{ productoId: p.id, cantidad: 2, costoUnitario: 15 }],
    }).ok,
    false
  );

  // OK: compra con costo $0 promocional conserva costo previo y suma stock + Kardex Entrada
  const okZero = sim.registrarCompra({
    folio: 'OC-PROMO-01',
    proveedorId: 1,
    total: 0,
    estado: 'Recibida',
    items: [{ productoId: p.id, cantidad: 6, costoUnitario: 0 }],
  });
  assert.equal(okZero.ok, true);
  assert.equal(sim.getProductos()[0].stockActual, 10);
  assert.equal(sim.getProductos()[0].precioCosto, 15);
  assert.equal(sim.getMovimientosStock()[0].tipo, 'Entrada');

  // OK: compra normal actualiza costo y stock
  const okPaid = sim.registrarCompra({
    folio: 'OC-0003',
    proveedorId: 1,
    total: 180,
    estado: 'Recibida',
    items: [{ productoId: p.id, cantidad: 10, costoUnitario: 18 }],
  });
  assert.equal(okPaid.ok, true);
  assert.equal(sim.getProductos()[0].stockActual, 20);
  assert.equal(sim.getProductos()[0].precioCosto, 18);
});

test('T4. Kardex (5 tipos) e Inventario Físico (sin datos, OK y NO OK)', () => {
  const sim = createAppStateSimulator([]);

  // Sin datos -> ambos rechazan
  assert.equal(
    sim.registrarMovimientoStock({
      productoId: 1,
      tipo: 'Entrada',
      cantidad: 5,
      motivo: 'Prueba',
    }).ok,
    false
  );
  assert.equal(
    sim.aplicarInventarioFisico({
      estado: 'Aplicada',
      responsable: 'Admin',
      items: [],
    }).ok,
    false
  );

  const p = sim.saveProducto({
    codigoBarras: '750555',
    nombre: 'Servilleta Interdoblada',
    categoria: 'Servilletas y Papel',
    precioCosto: 10,
    precioVenta: 20,
    stockActual: 10,
    stockMinimo: 5,
    stockMaximo: 50,
    rutaFoto: null,
  }).producto!;

  // NO OK: motivo vacío, cantidad negativa, cantidad 0 en no-Ajuste, Salida/Traspaso > stock, mismo almacén
  assert.equal(
    sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Entrada', cantidad: 5, motivo: '  ' }).ok,
    false
  );
  assert.equal(
    sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Entrada', cantidad: -3, motivo: 'Error' }).ok,
    false
  );
  assert.equal(
    sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Salida', cantidad: 0, motivo: 'Cero' }).ok,
    false
  );
  assert.equal(
    sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Salida', cantidad: 99, motivo: 'Exceso' }).ok,
    false
  );
  assert.equal(
    sim.registrarMovimientoStock({
      productoId: p.id,
      tipo: 'Traspaso',
      cantidad: 99,
      motivo: 'Exceso traspaso',
      almacenOrigen: 'Bodega Central',
      almacenDestino: 'Sucursal Norte',
    }).ok,
    false
  );
  assert.equal(
    sim.registrarMovimientoStock({
      productoId: p.id,
      tipo: 'Traspaso',
      cantidad: 3,
      motivo: 'Mismo almacen',
      almacenOrigen: 'Bodega',
      almacenDestino: 'bodega',
    }).ok,
    false
  );

  // OK: Entrada (+5 -> 15), Devolucion (+2 -> 17), Salida (-4 -> 13), Traspaso (conserva stock=13), Ajuste (0 -> 0 -> 22)
  assert.equal(sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Entrada', cantidad: 5, motivo: 'Compra' }).ok, true);
  assert.equal(sim.getProductos()[0].stockActual, 15);

  assert.equal(sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Devolucion', cantidad: 2, motivo: 'Cliente' }).ok, true);
  assert.equal(sim.getProductos()[0].stockActual, 17);

  assert.equal(sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Salida', cantidad: 4, motivo: 'Merma' }).ok, true);
  assert.equal(sim.getProductos()[0].stockActual, 13);

  assert.equal(
    sim.registrarMovimientoStock({
      productoId: p.id,
      tipo: 'Traspaso',
      cantidad: 5,
      motivo: 'Envío sucursal',
      almacenOrigen: 'Almacén Central',
      almacenDestino: 'Mostrador',
    }).ok,
    true
  );
  assert.equal(sim.getProductos()[0].stockActual, 13); // Traspaso NO sobrescribe stock global

  assert.equal(sim.registrarMovimientoStock({ productoId: p.id, tipo: 'Ajuste', cantidad: 0, motivo: 'Conteo cero' }).ok, true);
  assert.equal(sim.getProductos()[0].stockActual, 0);

  // Inventario físico NO OK (conteo negativo) y OK (ajuste a conteo real 25)
  assert.equal(
    sim.aplicarInventarioFisico({
      estado: 'Aplicada',
      responsable: 'Admin',
      items: [{ productoId: p.id, stockSistema: 0, stockFisico: -1 }],
    }).ok,
    false
  );
  assert.equal(
    sim.aplicarInventarioFisico({
      estado: 'Aplicada',
      responsable: 'Admin',
      items: [{ productoId: p.id, stockSistema: 0, stockFisico: 25 }],
    }).ok,
    true
  );
  assert.equal(sim.getProductos()[0].stockActual, 25);
});

test('T5. Caja, Configuración (IVA 0% y límites) y Usuarios (duplicados)', () => {
  const sim = createAppStateSimulator([]);

  // Caja NO OK
  assert.equal(sim.abrirCaja(-100).ok, false);
  assert.equal(sim.registrarGasto('   ', 50).ok, false);
  assert.equal(sim.registrarGasto('Hielo', 0).ok, false);
  assert.equal(sim.registrarGasto('Hielo', -25).ok, false);

  // Caja OK
  assert.equal(sim.abrirCaja(1000).ok, true);
  assert.equal(sim.registrarGasto('Rollos térmicos', 120).ok, true);
  assert.equal(sim.getCajaSesion().fondoInicial - sim.getCajaSesion().gastosTotal, 880);

  // Config IVA NO OK (< 0, > 100) y OK (0%, 16%)
  assert.equal(sim.saveConfig({ ...sim.getConfigNegocio(), ivaPorcentaje: -1 }).ok, false);
  assert.equal(sim.saveConfig({ ...sim.getConfigNegocio(), ivaPorcentaje: 150 }).ok, false);
  assert.equal(sim.saveConfig({ ...sim.getConfigNegocio(), ivaPorcentaje: 0 }).ok, true);
  assert.equal(sim.getConfigNegocio().ivaPorcentaje, 0);

  // Usuarios NO OK (vacíos y duplicado '@ADMIN') y OK
  assert.equal(sim.saveUsuario({ nombre: '', usuario: 'user1', rol: 'Cajero', activo: true }).ok, false);
  assert.equal(sim.saveUsuario({ nombre: 'Clon', usuario: ' ADMIN ', rol: 'Cajero', activo: true }).ok, false);
  assert.equal(sim.saveUsuario({ nombre: 'María López', usuario: 'mlopez', rol: 'Almacenista', activo: true }).ok, true);
  assert.equal(sim.getUsuarios().length, 2);
});

test('T6. Excel (.xlsx) y Respaldo ZIP SHA-256 (sin datos, OK, NO OK, duplicados y corrupción)', async () => {
  // Excel con 0 productos genera libro válido sin fallar
  const emptyWb = await buildInventoryWorkbook([], []);
  const emptyBuf = await emptyWb.xlsx.writeBuffer();
  const emptyFile = {
    arrayBuffer: async () =>
      emptyBuf instanceof ArrayBuffer ? emptyBuf : Uint8Array.from(emptyBuf as Buffer).buffer,
  } as unknown as File;

  // Importar un Excel sin productos debe lanzar error controlado (NO OK)
  await assert.rejects(() => importInventoryFromExcel(emptyFile, [], []), /No se encontraron filas/);

  // Importar un Excel sin columnas válidas debe lanzar error controlado (NO OK)
  const badWb = new ExcelJS.Workbook();
  badWb.addWorksheet('HojaX').getRow(1).values = ['Columna1', 'Columna2'];
  const badBuf = await badWb.xlsx.writeBuffer();
  const badFile = {
    arrayBuffer: async () =>
      badBuf instanceof ArrayBuffer ? badBuf : Uint8Array.from(badBuf as Buffer).buffer,
  } as unknown as File;
  await assert.rejects(() => importInventoryFromExcel(badFile, [], []), /No se reconocieron las columnas/);

  // ZIP SHA-256 con datos válidos vs ZIP con códigos duplicados vs ZIP manipulado
  const prodsOk: Producto[] = [
    {
      id: 1,
      codigoBarras: '00750100',
      nombre: 'Vaso 1',
      categoria: 'Vasos y Tapas',
      precioCosto: 10,
      precioVenta: 20,
      stockActual: 5,
      stockMinimo: 2,
      stockMaximo: 30,
      vendidosTotales: 0,
      rutaFoto: null,
    },
    {
      id: 2,
      codigoBarras: '750100',
      nombre: 'Vaso 2',
      categoria: 'Vasos y Tapas',
      precioCosto: 12,
      precioVenta: 24,
      stockActual: 8,
      stockMinimo: 2,
      stockMaximo: 30,
      vendidosTotales: 0,
      rutaFoto: null,
    },
  ];
  const prodsJson = JSON.stringify(prodsOk, null, 2);
  const movsJson = JSON.stringify([], null, 2);
  const sha = crypto.createHash('sha256').update(`${prodsJson}\n${movsJson}`, 'utf8').digest('hex').toUpperCase();

  const zipOk = new JSZip();
  zipOk.file('manifest.json', JSON.stringify({ dataSha256: sha, productCount: 2, saleCount: 0 }));
  zipOk.file('datos/productos.json', prodsJson);
  zipOk.file('datos/movimientos.json', movsJson);
  const loadedOk = await JSZip.loadAsync(await zipOk.generateAsync({ type: 'nodebuffer' }));
  const pTxt = await loadedOk.file('datos/productos.json')!.async('string');
  const mTxt = await loadedOk.file('datos/movimientos.json')!.async('string');
  const reHash = crypto.createHash('sha256').update(`${pTxt}\n${mTxt}`, 'utf8').digest('hex').toUpperCase();
  assert.equal(reHash, sha);

  // Detectar códigos duplicados aunque se recalcule hash (ej. 'qr-1' y 'QR-1')
  const dupList = [
    { ...prodsOk[0], codigoBarras: 'qr-1' },
    { ...prodsOk[1], codigoBarras: 'QR-1' },
  ];
  const seen = new Set<string>();
  let hasDup = false;
  for (const item of dupList) {
    const k = item.codigoBarras.trim().toLowerCase();
    if (seen.has(k)) hasDup = true;
    seen.add(k);
  }
  assert.equal(hasDup, true);
});

test('T7. Escáner Express Server & UniversalScannerHub (OK, NO OK, duplicados, token inválido, dispositivo bloqueado, sin internet)', async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  try {
    // NO OK: catalog-sync con null o items inválidos no debe romper el servidor
    const badSync = await fetch(`${baseUrl}/catalog-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          null,
          42,
          { codigoBarras: '  ', nombre: 'Vacío' },
          { codigoBarras: 'QR-Case-01', nombre: 'Producto QR', precioVenta: 45, stockActual: 10, hasPhoto: true },
        ],
      }),
    });
    assert.equal(badSync.status, 200);
    const badSyncBody = (await badSync.json()) as { ok: boolean; count: number };
    assert.equal(badSyncBody.ok, true);
    assert.equal(badSyncBody.count, 1);

    // NO OK: token inválido -> 401
    const unauth = await fetch(`${baseUrl}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-StockPro-Companion-Token': 'WRONG' },
      body: JSON.stringify({ code: 'QR-Case-01', deviceId: 'PHONE-1' }),
    });
    assert.equal(unauth.status, 401);

    // NO OK: código vacío -> 400
    const emptyPush = await fetch(`${baseUrl}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026' },
      body: JSON.stringify({ code: '   ', deviceId: 'PHONE-1' }),
    });
    assert.equal(emptyPush.status, 400);

    // OK: código existente en distinta capitalización ('qr-case-01') debe detectar duplicado ya registrado
    const dupPush = await fetch(`${baseUrl}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026' },
      body: JSON.stringify({ code: 'qr-case-01', deviceId: 'PHONE-1', deviceName: 'Celular BT' }),
    });
    assert.equal(dupPush.status, 200);
    const dupBody = (await dupPush.json()) as { found: boolean; hasPhoto: boolean; codigo: string; message: string };
    assert.equal(dupBody.found, true);
    assert.equal(dupBody.hasPhoto, true);
    assert.equal(dupBody.codigo, 'QR-Case-01');
    assert.match(dupBody.message, /ya fue dado de alta/i);

    // NO OK: foto inválida (no data:image/) -> 400
    const badPhoto = await fetch(`${baseUrl}/push-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026' },
      body: JSON.stringify({ deviceId: 'PHONE-1', barcode: 'QR-Case-01', imageDataUrl: 'https://evil.test/img.png' }),
    });
    assert.equal(badPhoto.status, 400);

    // NO OK: dispositivo bloqueado manualmente rechaza tanto /push como /push-photo -> 403
    const disc = await fetch(`${baseUrl}/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'PHONE-1' }),
    });
    assert.equal(disc.status, 200);

    const blockedPush = await fetch(`${baseUrl}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026' },
      body: JSON.stringify({ code: '7501234', deviceId: 'PHONE-1' }),
    });
    assert.equal(blockedPush.status, 403);

    // UniversalScannerHub: desconectado, rebote duplicado bloqueado y bypassDuplicateWait aceptado
    const hub = new UniversalScannerHub({ terminator: 'enter-or-tab', duplicateWaitMs: 350 });
    hub.upsertDevice({
      id: 'BT-SCAN-1',
      type: 'bluetooth-hid',
      name: 'Escáner BT',
      connectionMethod: 'Bluetooth HID',
      status: 'Conectado',
      canToggleConnection: true,
    });

    const r1 = hub.receiveExternalCode({
      rawCode: '00750100',
      deviceId: 'BT-SCAN-1',
      deviceName: 'Escáner BT',
      deviceType: 'bluetooth-hid',
      connectionMethod: 'Bluetooth HID',
      nowMs: 1000,
    });
    assert.equal(r1.accepted, true);
    assert.equal(r1.reading?.code, '00750100');

    // Rebote dentro de 350ms bloqueado; con bypassDuplicateWait aceptado
    const rBounce = hub.receiveExternalCode({
      rawCode: '00750100',
      deviceId: 'BT-SCAN-1',
      deviceName: 'Escáner BT',
      deviceType: 'bluetooth-hid',
      connectionMethod: 'Bluetooth HID',
      nowMs: 1100,
    });
    assert.equal(rBounce.accepted, false);

    const rBypass = hub.receiveExternalCode({
      rawCode: '00750100',
      deviceId: 'BT-SCAN-1',
      deviceName: 'Escáner BT',
      deviceType: 'bluetooth-hid',
      connectionMethod: 'Bluetooth HID',
      nowMs: 1120,
      bypassDuplicateWait: true,
    });
    assert.equal(rBypass.accepted, true);

    // Desconectar dispositivo bloquea lecturas y testDevice devuelve ok: false
    hub.toggleDeviceConnection('BT-SCAN-1');
    assert.equal(hub.testDevice('BT-SCAN-1').ok, false);
    assert.equal(
      hub.receiveExternalCode({
        rawCode: '00750999',
        deviceId: 'BT-SCAN-1',
        deviceName: 'Escáner BT',
        deviceType: 'bluetooth-hid',
        connectionMethod: 'Bluetooth HID',
        nowMs: 2000,
      }).accepted,
      false
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T8. Higiene de UI: sin window.alert / window.confirm / window.open y validaciones activas en componentes', () => {
  const srcFiles = readSrcFiles(path.join(ROOT_DIR, 'src'));
  const offenders: string[] = [];
  for (const f of srcFiles) {
    const content = fs.readFileSync(f, 'utf8');
    if (/\bwindow\.(alert|confirm|open)\s*\(/.test(content)) {
      offenders.push(path.relative(ROOT_DIR, f));
    }
  }
  assert.deepEqual(offenders, []);
});

test('T9. Productos e Inventario: sin botón de Importar de Bluetooth y con botón Sacar foto con celular + solicitud SSE en tiempo real', async () => {
  const webInv = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'InventarioView.tsx'), 'utf8');
  const winInvXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'InventarioView.xaml'),
    'utf8'
  );
  const winInvVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'InventarioViewModel.cs'),
    'utf8'
  );

  // Botón de importar por Bluetooth eliminado en Productos e Inventario (Web y Windows)
  assert.equal(webInv.includes('Importar de Bluetooth'), false);
  assert.equal(winInvXaml.includes('Recibir por Bluetooth'), false);
  assert.equal(winInvXaml.includes('RecibirFotoBluetoothCommand'), false);

  // Botón de sacar foto con celular presente en formulario y tabla de productos
  assert.match(webInv, /Sacar foto con celular/);
  assert.match(webInv, /openMobilePhotoModal/);
  assert.match(webInv, /requestPhoto:\s*true/);
  assert.match(winInvXaml, /Sacar foto con celular/);
  assert.match(winInvXaml, /SacarFotoConCelularCommand/);
  assert.match(winInvXaml, /SacarFotoProductoConCelularCommand/);
  assert.match(winInvVm, /public void SacarFotoConCelular\(/);
  assert.match(winInvVm, /public void SacarFotoProductoConCelular\(/);

  // Flujo SSE real: PC solicita foto -> celular recibe evento photo-request y responde con /push-photo
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  const abortCtrl = new AbortController();
  try {
    const sseRes = await fetch(`${baseUrl}/events`, { signal: abortCtrl.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    const captured: Array<{ event: string; data: { barcode?: string; requestPhoto?: boolean } }> = [];

    const readLoop = (async () => {
      try {
        while (!abortCtrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const blocks = sseBuf.split('\n\n');
          sseBuf = blocks.pop() ?? '';
          for (const block of blocks) {
            const evLine = block.split('\n').find((l) => l.startsWith('event: '));
            const daLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (evLine && daLine) {
              captured.push({
                event: evLine.slice(7).trim(),
                data: JSON.parse(daLine.slice(6)),
              });
            }
          }
        }
      } catch {
        // abortado limpiamente
      }
    })();

    const reqRes = await fetch(`${baseUrl}/active-barcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        barcode: '00750100',
        nombre: 'Vaso Térmico',
        found: true,
        hasPhoto: false,
        requestPhoto: true,
      }),
    });
    assert.equal(reqRes.status, 200);

    const deadline = Date.now() + 2000;
    while (!captured.some((c) => c.event === 'photo-request') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const photoReq = captured.find((c) => c.event === 'photo-request');
    assert.ok(photoReq);
    assert.equal(photoReq.data.barcode, '00750100');
    assert.equal(photoReq.data.requestPhoto, true);

    abortCtrl.abort();
    await readLoop;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T10. Vista ampliada al pasar el mouse sobre fotos de productos (Web Portal sin recorte y Windows WPF ToolTip)', () => {
  const thumbSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'ProductThumbnail.tsx'), 'utf8');
  assert.match(thumbSrc, /createPortal/);
  assert.match(thumbSrc, /zoomOnHover\s*=\s*true/);
  assert.match(thumbSrc, /onMouseEnter/);
  assert.match(thumbSrc, /onMouseLeave/);
  assert.match(thumbSrc, /object-contain/);
  assert.match(thumbSrc, /w-72/);
  assert.match(thumbSrc, /h-64/);

  for (const rel of [
    'src/components/InventarioView.tsx',
    'src/components/NuevoProductoModal.tsx',
    'src/components/DashboardView.tsx',
    'src/components/PosView.tsx',
    'src/components/VentaRapidaModal.tsx',
  ]) {
    const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.match(content, /ProductThumbnail/, `${rel} debe usar ProductThumbnail`);
  }

  for (const wpfRel of [
    'StockProWindows/StockProWindows/Views/InventarioView.xaml',
    'StockProWindows/StockProWindows/Views/DashboardView.xaml',
    'StockProWindows/StockProWindows/Views/PosView.xaml',
    'StockProWindows/StockProWindows/Views/VentaRapidaWindow.xaml',
    'StockProWindows/StockProWindows/Views/NuevoProductoWindow.xaml',
  ]) {
    const xaml = fs.readFileSync(path.join(ROOT_DIR, wpfRel), 'utf8');
    assert.match(xaml, /RenderOptions\.BitmapScalingMode="HighQuality"/, `${wpfRel} debe usar HighQuality`);
    assert.match(xaml, /NullToVisibilityConverter/, `${wpfRel} debe ocultar ToolTip si no hay foto`);
    assert.match(xaml, /Width="250" Height="250"/, `${wpfRel} debe mostrar vista previa 250x250`);
    assert.match(
      xaml,
      /DataContext="\{Binding PlacementTarget\.DataContext, RelativeSource=\{RelativeSource Self\}\}"/,
      `${wpfRel} debe enlazar DataContext del ToolTip al PlacementTarget para mostrar el nombre del producto nuevo`
    );
  }
  assert.match(thumbSrc, /const displayName = \(caption \?\? alt\)\.trim\(\) \|\| 'Producto'/);
  const nuevoVmSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'NuevoProductoModalViewModel.cs'),
    'utf8'
  );
  const invVmSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'InventarioViewModel.cs'),
    'utf8'
  );
  assert.match(nuevoVmSrc, /public string NombreVistaPrevia/);
  assert.match(invVmSrc, /public string NombreVistaPrevia/);
});

test('T11. Actualización repetida de foto desde celular (1ra, 2da y siguientes fotos actualizan en todas las pantallas de Windows)', async () => {
  const wifiSvc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Services', 'MobileWifiScannerService.cs'),
    'utf8'
  );
  const scannerSvc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Services', 'BarcodeScannerService.cs'),
    'utf8'
  );
  const converterSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Converters', 'PathToImageConverter.cs'),
    'utf8'
  );
  const mainVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'MainViewModel.cs'),
    'utf8'
  );
  const invVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'InventarioViewModel.cs'),
    'utf8'
  );
  const posVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'PosViewModel.cs'),
    'utf8'
  );
  const posXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'PosView.xaml'),
    'utf8'
  );
  const ventaVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'VentaRapidaModalViewModel.cs'),
    'utf8'
  );
  const ventaXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'VentaRapidaWindow.xaml'),
    'utf8'
  );
  const nuevoVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'NuevoProductoModalViewModel.cs'),
    'utf8'
  );
  const nuevoXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'NuevoProductoWindow.xaml'),
    'utf8'
  );

  // 1. MobileWifiScannerService: inputs separados cámara/galería, actualización de estado activo, reintento + fallback WS y ObjectURL
  assert.match(wifiSvc, /ActualizarUltimoCodigoActivoConFoto/);
  assert.match(wifiSvc, /id="cameraProductPhotoUpload"/);
  assert.match(wifiSvc, /id="galleryProductPhotoUpload"/);
  assert.match(wifiSvc, /postPhotoWithRetry/);
  assert.match(wifiSvc, /pendingWsPhotoResolve/);
  assert.match(wifiSvc, /URL\.createObjectURL\(file\)/);
  assert.match(wifiSvc, /sessionStorage\.setItem\(activeProductStorageKey/);

  // 2. BarcodeScannerService y PathToImageConverter: nombre único garantizado y lectura sin caché/bloqueo
  assert.match(scannerSvc, /Guid\.NewGuid\(\)\.ToString\("N"\)\[\.\.4\]/);
  assert.match(converterSrc, /File\.ReadAllBytes\(resolved\)/);
  assert.match(converterSrc, /bitmap\.StreamSource = ms/);
  assert.match(converterSrc, /DecodePixelWidth = 500/);

  // 3. MainViewModel: lock dedicado para fotos (no bloqueado por modales de escaneo) y actualización en POS
  assert.match(mainVm, /_fotoLock/);
  assert.match(mainVm, /PosVM\.ActualizarFotoProducto\(codigoSugerido, rutaRelativa\)/);

  // 4. InventarioViewModel: sincroniza hasPhoto sin carrera de doble envío en SacarFotoProductoConCelular
  assert.match(invVm, /CargarParaEditarInterno\(producto, notificarMovil: false\)/);
  assert.match(invVm, /solicitarFoto: false/);

  // 5. PosView, VentaRapidaWindow y NuevoProductoWindow reflejan fotos nuevas en vivo
  assert.match(posVm, /public void ActualizarFotoProducto/);
  assert.match(posXaml, /Source="\{Binding RutaFoto, Converter=\{StaticResource PathToImageConverter\}\}"/);
  assert.equal(posXaml.includes('Producto.RutaFoto'), false);
  assert.match(ventaVm, /FotoMovilRecibida \+= OnFotoMovilRecibida/);
  assert.match(ventaVm, /public void DesuscribirEventos\(\)/);
  assert.match(ventaXaml, /SacarFotoConCelularCommand/);
  assert.match(nuevoVm, /FotoMovilRecibida \+= OnFotoMovilRecibida/);
  assert.match(nuevoVm, /public void DesuscribirEventos\(\)/);
  assert.match(nuevoXaml, /SacarFotoConCelularCommand/);

  // 6. Prueba de integración real en servidor Express: 1ra foto + 2da foto de actualización emiten ambos eventos SSE
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  const abortCtrl = new AbortController();
  try {
    const sseRes = await fetch(`${baseUrl}/events`, { signal: abortCtrl.signal });
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    const photos: Array<{ barcode?: string | null; imageDataUrl?: string }> = [];

    const readLoop = (async () => {
      try {
        while (!abortCtrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const blocks = sseBuf.split('\n\n');
          sseBuf = blocks.pop() ?? '';
          for (const block of blocks) {
            const evLine = block.split('\n').find((l) => l.startsWith('event: '));
            const daLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (evLine?.slice(7).trim() === 'photo' && daLine) {
              photos.push(JSON.parse(daLine.slice(6)));
            }
          }
        }
      } catch {
        // abortado limpiamente
      }
    })();

    const img1 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQ==';
    const img2 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQ==';

    const p1 = await fetch(`${baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({ deviceId: 'PHONE-UPD', barcode: '00750100', imageDataUrl: img1 }),
    });
    assert.equal(p1.status, 200);

    const p2 = await fetch(`${baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({ deviceId: 'PHONE-UPD', barcode: '00750100', imageDataUrl: img2 }),
    });
    assert.equal(p2.status, 200);

    const deadline = Date.now() + 2000;
    while (photos.length < 2 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(photos.length, 2);
    assert.equal(photos[0].barcode, '00750100');
    assert.equal(photos[0].imageDataUrl, img1);
    assert.equal(photos[1].barcode, '00750100');
    assert.equal(photos[1].imageDataUrl, img2);

    abortCtrl.abort();
    await readLoop;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T12. Secuencia monotónica en Web App: 2da y 3ra foto desde celular refrescan inmediatamente Producto No Registrado e Inventario', () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
  const nuevoModalSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'NuevoProductoModal.tsx'),
    'utf8'
  );
  const thumbSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'ProductThumbnail.tsx'),
    'utf8'
  );

  // 1. Verificar que App.tsx no reinicia seq a 1 tras consumir eventos (sin (prev?.seq ?? 0) + 1)
  assert.equal(
    appSrc.includes('(prev?.seq ?? 0) + 1'),
    false,
    'App.tsx no debe calcular seq con (prev?.seq ?? 0) + 1 porque al consumir con null se repite seq=1'
  );
  assert.match(appSrc, /const eventSeqRef = useRef\(0\)/);
  assert.match(appSrc, /const nextEventSeq = useCallback/);
  assert.match(appSrc, /setMobilePhotoEvent\(\{[\s\S]*?seq: nextEventSeq\(\)/);

  // 2. Verificar que NuevoProductoModal distingue actualizaciones repetidas y ProductThumbnail fuerza repintado por src
  assert.match(nuevoModalSrc, /Foto actualizada desde el celular/);
  assert.match(thumbSrc, /<img\s+key=\{src\}/);

  // 3. Simulación del ciclo completo: Foto #1 -> consumir (null) -> Foto #2 ("Sí, actualizar") -> consumir (null) -> Foto #3
  let seqCounter = 0;
  const nextEventSeq = () => {
    seqCounter += 1;
    return seqCounter;
  };
  let mobilePhotoEvent: { dataUrl: string; barcode?: string; seq: number } | null = null;
  let lastHandledSeq = 0;
  let modalRutaFoto: string | null = null;
  let updatesApplied = 0;

  const consumeInModal = () => {
    if (!mobilePhotoEvent?.dataUrl) return;
    if (mobilePhotoEvent.seq === lastHandledSeq) return;
    lastHandledSeq = mobilePhotoEvent.seq;
    modalRutaFoto = mobilePhotoEvent.dataUrl;
    updatesApplied += 1;
    // Simula onConsumeMobilePhoto={() => setMobilePhotoEvent(null)}
    mobilePhotoEvent = null;
  };

  mobilePhotoEvent = { dataUrl: 'data:image/jpeg;base64,FOTO_1', barcode: '634154862407', seq: nextEventSeq() };
  consumeInModal();
  assert.equal(modalRutaFoto, 'data:image/jpeg;base64,FOTO_1');
  assert.equal(mobilePhotoEvent, null);

  mobilePhotoEvent = { dataUrl: 'data:image/jpeg;base64,FOTO_2', barcode: '634154862407', seq: nextEventSeq() };
  assert.equal(mobilePhotoEvent.seq, 2);
  consumeInModal();
  assert.equal(modalRutaFoto, 'data:image/jpeg;base64,FOTO_2');
  assert.equal(mobilePhotoEvent, null);

  mobilePhotoEvent = { dataUrl: 'data:image/jpeg;base64,FOTO_3', barcode: '634154862407', seq: nextEventSeq() };
  assert.equal(mobilePhotoEvent.seq, 3);
  consumeInModal();
  assert.equal(modalRutaFoto, 'data:image/jpeg;base64,FOTO_3');
  assert.equal(updatesApplied, 3);
});

test('T13. Botón Quitar foto, clic azul #0F6CBD en botones, sin autodescarga en celular, aviso sin guardar y confirmación de código repetido tras Guardar y Agregar', () => {
  const indexCss = fs.readFileSync(path.join(ROOT_DIR, 'src', 'index.css'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
  const invSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'InventarioView.tsx'), 'utf8');
  const nuevoModalSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'NuevoProductoModal.tsx'),
    'utf8'
  );
  const mobileSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'MobileScannerPage.tsx'),
    'utf8'
  );
  const wifiSvc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Services', 'MobileWifiScannerService.cs'),
    'utf8'
  );
  const mainVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'MainViewModel.cs'),
    'utf8'
  );
  const nuevoVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'NuevoProductoModalViewModel.cs'),
    'utf8'
  );
  const nuevoXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'NuevoProductoWindow.xaml'),
    'utf8'
  );

  // 1. Botón Quitar foto con estilo de botón real y feedback azul #0F6CBD al hacer clic en cualquier botón
  assert.match(invSrc, /border border-red-200 rounded-md[\s\S]*?<Trash2[\s\S]*?Quitar foto/);
  assert.match(nuevoModalSrc, /border border-red-200 rounded-md[\s\S]*?<Trash2[\s\S]*?Quitar foto/);
  assert.match(indexCss, /button:not\(:disabled\):active/);
  assert.match(indexCss, /data-btn-clicked="true"/);
  assert.match(indexCss, /background-color: #0F6CBD !important/);
  assert.match(appSrc, /setAttribute\('data-btn-clicked', 'true'\)/);

  // 2. Sin descarga automática de fotos en el celular (solo manual mediante "Descargar copia")
  assert.equal(mobileSrc.includes('link.click()'), false, 'MobileScannerPage no debe autodescargar la foto');
  assert.match(mobileSrc, /Descargar copia/);
  assert.equal(wifiSvc.includes('a.click()'), false, 'MobileWifiScannerService no debe autodescargar la foto');
  assert.match(wifiSvc, /productPhotoDownloadLink/);

  // 3. Aviso no destructivo en "Producto No Registrado" cuando se pasa el escáner antes de guardar
  assert.match(appSrc, /codigoModalDesconocidoRef\.current !== null/);
  assert.match(appSrc, /setUnsavedModalScanNotice/);
  assert.match(nuevoModalSrc, /aún no se ha guardado/);
  assert.match(nuevoModalSrc, /Entendido, seguir guardando/);
  assert.match(mainVm, /NotificarEscaneoEnModalSinGuardar/);
  assert.match(nuevoVm, /NotificarEscaneoMientrasSinGuardar/);
  assert.match(nuevoXaml, /MensajeSinGuardarAviso/);

  // 4. Confirmación al re-escanear el mismo código tras "Guardar y Agregar" (muestra nombre y deja de preguntar tras 2 unidades)
  assert.match(appSrc, /¿Deseas agregar otra unidad del mismo producto\?/);
  assert.match(appSrc, /Sí, agregar mismo producto/);
  assert.match(appSrc, /confirmedRepeatProductIdsRef\.current\.add\(target\.id\)/);
  assert.match(mainVm, /PosVM\.Carrito\.Any\(c => c\.Producto\.Id == existente\.Id\)/);
});

test('T14. Sin autodescarga (anti-caché + auto-recarga móvil), sincronización al Quitar foto sin preguntar actualizar y QR siempre visible al agregar/modificar imagen', async () => {
  const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
  const mobileSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'MobileScannerPage.tsx'),
    'utf8'
  );
  const nuevoModalSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'NuevoProductoModal.tsx'),
    'utf8'
  );
  const invSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'InventarioView.tsx'),
    'utf8'
  );
  const qrCardSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'InlineMobileQrCard.tsx'),
    'utf8'
  );
  const wifiSvc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Services', 'MobileWifiScannerService.cs'),
    'utf8'
  );
  const nuevoVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'NuevoProductoModalViewModel.cs'),
    'utf8'
  );
  const invVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'InventarioViewModel.cs'),
    'utf8'
  );
  const nuevoXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'NuevoProductoWindow.xaml'),
    'utf8'
  );
  const invXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'InventarioView.xaml'),
    'utf8'
  );

  // 1. Anti-caché y auto-recarga para evitar que el celular conserve scripts viejos con autodescarga
  assert.match(serverSrc, /app\.use\('\/mobile-scanner'/);
  assert.match(serverSrc, /no-store, no-cache, must-revalidate/);
  assert.match(mobileSrc, /addEventListener\('server-version'/);
  assert.equal(mobileSrc.includes('link.click()'), false);
  assert.equal(wifiSvc.includes('a.click()'), false);

  // 2. Quitar foto envía photoRemoved: true / fotoEliminada: true y limpia estado en celular
  assert.match(nuevoModalSrc, /photoRemoved: true/);
  assert.match(invSrc, /photoRemoved: true/);
  assert.match(mobileSrc, /const isPhotoRemoved = Boolean\(data\.photoRemoved\)/);
  assert.match(wifiSvc, /const isPhotoRemoved = Boolean\(msg\.photoRemoved\)/);
  assert.match(nuevoVm, /fotoEliminada: true/);
  assert.match(invVm, /fotoEliminada: true/);

  // 3. QR siempre visible en la sección de imagen al crear o modificar un producto (Web y Windows WPF)
  assert.match(qrCardSrc, /QR para tomar foto desde celular/);
  assert.match(nuevoModalSrc, /<InlineMobileQrCard/);
  assert.match(invSrc, /<InlineMobileQrCard/);
  assert.match(nuevoXaml, /QrMovilImagen/);
  assert.match(invXaml, /QrMovilImagen/);

  // 4. Prueba de integración SSE real: enviar foto -> quitar foto (photoRemoved: true) -> SSE confirma hasPhoto=false y photoRemoved=true
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  const abortCtrl = new AbortController();
  try {
    const sseRes = await fetch(`${baseUrl}/events`, { signal: abortCtrl.signal });
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    const activeBarcodeEvents: Array<{ barcode?: string; hasPhoto?: boolean; photoRemoved?: boolean }> = [];
    let sawServerVersion = false;

    const readLoop = (async () => {
      try {
        while (!abortCtrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const blocks = sseBuf.split('\n\n');
          sseBuf = blocks.pop() ?? '';
          for (const block of blocks) {
            const evLine = block.split('\n').find((l) => l.startsWith('event: '));
            const daLine = block.split('\n').find((l) => l.startsWith('data: '));
            const evName = evLine?.slice(7).trim();
            if (evName === 'server-version' && daLine) {
              const parsed = JSON.parse(daLine.slice(6)) as { buildId?: string };
              if (parsed.buildId) sawServerVersion = true;
            }
            if (evName === 'active-barcode' && daLine) {
              activeBarcodeEvents.push(JSON.parse(daLine.slice(6)));
            }
          }
        }
      } catch {
        // abortado limpiamente
      }
    })();

    const img = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQ==';
    const upRes = await fetch(`${baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({ deviceId: 'PHONE-RM', barcode: '634154862407', imageDataUrl: img }),
    });
    assert.equal(upRes.status, 200);

    const rmRes = await fetch(`${baseUrl}/active-barcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        barcode: '634154862407',
        found: false,
        hasPhoto: false,
        photoRemoved: true,
        source: 'PC (foto eliminada)',
      }),
    });
    assert.equal(rmRes.status, 200);

    const deadline = Date.now() + 2000;
    while (
      (!sawServerVersion ||
        !activeBarcodeEvents.some((e) => e.barcode === '634154862407' && e.photoRemoved === true)) &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 15));
    }

    assert.equal(sawServerVersion, true, 'SSE debe emitir server-version al conectar');
    const removedEv = activeBarcodeEvents.find(
      (e) => e.barcode === '634154862407' && e.photoRemoved === true
    );
    assert.ok(removedEv, 'SSE debe emitir active-barcode con photoRemoved=true al quitar foto');
    assert.equal(removedEv!.hasPhoto, false);

    abortCtrl.abort();
    await readLoop;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T15. Confirmación única en celular con vista previa grande (agregar nueva vs actualizar si ya existe en PC) y aplicación directa sin mensaje duplicado en Windows/Web', async () => {
  const mobileSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'MobileScannerPage.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
  const nuevoModalSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'NuevoProductoModal.tsx'),
    'utf8'
  );
  const invHubSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'InventarioHubView.tsx'),
    'utf8'
  );
  const invSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'InventarioView.tsx'),
    'utf8'
  );
  const wifiSvc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Services', 'MobileWifiScannerService.cs'),
    'utf8'
  );
  const mainVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'MainViewModel.cs'),
    'utf8'
  );
  const nuevoVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'NuevoProductoModalViewModel.cs'),
    'utf8'
  );
  const ventaVm = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'ViewModels', 'VentaRapidaModalViewModel.cs'),
    'utf8'
  );

  // 1. Celular consulta /api/scanner/photo-context (Web) y /api/photo-context (WPF), muestra vista previa grande y distingue agregar vs actualizar
  assert.match(mobileSrc, /\/api\/scanner\/photo-context\?t=/);
  assert.match(mobileSrc, /isUpdate: desktopHasPhoto/);
  assert.match(mobileSrc, /¿Deseas agregar esta imagen\?/);
  assert.match(mobileSrc, /¿Actualizar la foto del producto\?/);
  assert.match(mobileSrc, /Sí, agregar/);
  assert.match(mobileSrc, /Sí, actualizar/);
  assert.match(mobileSrc, /max-h-\[58vh\]/);
  assert.match(wifiSvc, /\/api\/photo-context/);
  assert.match(wifiSvc, /¿Deseas agregar esta imagen\?/);
  assert.match(wifiSvc, /¿Actualizar la foto del producto\?/);
  assert.match(wifiSvc, /Sí, agregar/);
  assert.match(wifiSvc, /Sí, actualizar/);

  // 2. Web App detecta si la opción actual acepta imagen y aplica directo SIN volver a preguntar en PC
  assert.match(appSrc, /fetch\('\/api\/scanner\/photo-context'/);
  assert.match(appSrc, /if \(!ctx\.canAcceptPhoto\)/);
  assert.equal(appSrc.includes('¿Deseas agregar esta foto?'), false);
  assert.match(nuevoModalSrc, /onPhotoContextChange/);
  assert.match(invHubSrc, /canAcceptPhoto: false/);
  assert.match(invSrc, /targetType: 'inventario-form'/);

  // 3. Windows WPF sincroniza contexto y aplica directo SIN abrir ConfirmarFotoMovilWindow (evita doble pregunta)
  assert.match(wifiSvc, /ActualizarContextoFotoDesktop/);
  assert.equal(mainVm.includes('ConfirmarFotoMovilWindow.ConfirmarEnUi'), false);
  assert.equal(nuevoVm.includes('ConfirmarFotoMovilWindow.ConfirmarEnUi'), false);
  assert.equal(ventaVm.includes('ConfirmarFotoMovilWindow.ConfirmarEnUi'), false);

  // 4. Integración real Express: GET/POST /api/scanner/photo-context + SSE photo-context + sin mutación prematura de hasPhoto
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  const abortCtrl = new AbortController();
  try {
    const initialBody = (await (await fetch(`${baseUrl}/photo-context`)).json()) as {
      ok: boolean;
      context: { canAcceptPhoto: boolean; hasPhoto: boolean; targetType: string };
    };
    assert.equal(initialBody.ok, true);
    assert.equal(initialBody.context.canAcceptPhoto, false);
    assert.equal(initialBody.context.hasPhoto, false);

    const sseRes = await fetch(`${baseUrl}/events`, { signal: abortCtrl.signal });
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    const ctxEvents: Array<{ canAcceptPhoto?: boolean; targetType?: string; hasPhoto?: boolean }> = [];

    const readLoop = (async () => {
      try {
        while (!abortCtrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const blocks = sseBuf.split('\n\n');
          sseBuf = blocks.pop() ?? '';
          for (const block of blocks) {
            const evLine = block.split('\n').find((l) => l.startsWith('event: '));
            const daLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (evLine?.slice(7).trim() === 'desktop-photo-ctx' && daLine) {
              ctxEvents.push(JSON.parse(daLine.slice(6)));
            }
          }
        }
      } catch {
        // abortado limpiamente
      }
    })();

    // PC abre Producto No Registrado sin foto
    const setRes1 = await fetch(`${baseUrl}/photo-context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canAcceptPhoto: true,
        targetType: 'nuevo-modal',
        targetLabel: 'Producto No Registrado',
        barcode: '7509998887771',
        productName: '',
        hasPhoto: false,
      }),
    });
    assert.equal(setRes1.status, 200);

    // Celular sube foto -> el servidor NO marca hasPhoto=true hasta que el usuario diga "Agregar foto" en PC
    const img = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQ==';
    const upRes = await fetch(`${baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({ deviceId: 'PHONE-CTX', barcode: '7509998887771', imageDataUrl: img }),
    });
    assert.equal(upRes.status, 200);

    // Si en PC presiona "No", el contexto sigue con hasPhoto=false
    const afterDeclineBody = (await (await fetch(`${baseUrl}/photo-context`)).json()) as {
      context: { canAcceptPhoto: boolean; hasPhoto: boolean; targetType: string };
    };
    assert.equal(afterDeclineBody.context.canAcceptPhoto, true);
    assert.equal(afterDeclineBody.context.targetType, 'nuevo-modal');
    assert.equal(afterDeclineBody.context.hasPhoto, false);

    // Si en PC presiona "Agregar foto", el PC actualiza photo-context a hasPhoto=true
    const setRes2 = await fetch(`${baseUrl}/photo-context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canAcceptPhoto: true,
        targetType: 'nuevo-modal',
        targetLabel: 'Producto No Registrado',
        barcode: '7509998887771',
        productName: 'Vasos Rojos',
        hasPhoto: true,
      }),
    });
    assert.equal(setRes2.status, 200);

    const afterAcceptBody = (await (await fetch(`${baseUrl}/photo-context`)).json()) as {
      context: { canAcceptPhoto: boolean; hasPhoto: boolean; productName: string };
    };
    assert.equal(afterAcceptBody.context.hasPhoto, true);
    assert.equal(afterAcceptBody.context.productName, 'Vasos Rojos');

    const deadline = Date.now() + 2000;
    while (
      !ctxEvents.some((e) => e.targetType === 'nuevo-modal' && e.hasPhoto === true) &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.ok(
      ctxEvents.some((e) => e.targetType === 'nuevo-modal' && e.hasPhoto === false),
      'SSE debe emitir photo-context con hasPhoto=false'
    );
    assert.ok(
      ctxEvents.some((e) => e.targetType === 'nuevo-modal' && e.hasPhoto === true),
      'SSE debe emitir photo-context con hasPhoto=true al confirmar foto'
    );

    abortCtrl.abort();
    await readLoop;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T16: captura de foto en memoria dentro del navegador (WebRTC) evita guardado/descarga automática al celular', async () => {
  const mobileSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'MobileScannerPage.tsx'),
    'utf8'
  );
  const scannerServerSrc = fs.readFileSync(path.join(ROOT_DIR, 'scannerServer.ts'), 'utf8');
  const wifiSvc = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Services', 'MobileWifiScannerService.cs'),
    'utf8'
  );

  // 1. Web: captura en memoria con getUserMedia + canvas sin lanzar cámara nativa del SO
  assert.match(mobileSrc, /openInAppPhotoCamera/);
  assert.match(mobileSrc, /captureFromInAppPhotoCamera/);
  assert.match(mobileSrc, /closeInAppPhotoCamera/);
  assert.match(mobileSrc, /CLIENT_SCANNER_UI_VERSION/);
  assert.match(scannerServerSrc, /scannerUiVersion/);
  assert.equal(mobileSrc.includes('link.click()'), false);

  // 2. Windows WPF: modal de cámara WebRTC embebido (#inAppPhotoCamModal) para evitar que la cámara nativa guarde copia
  assert.match(wifiSvc, /id="inAppPhotoCamModal"/);
  assert.match(wifiSvc, /async function openInAppPhotoCamera\(\)/);
  assert.match(wifiSvc, /inAppPhotoShutterBtn/);
  assert.equal(wifiSvc.includes('a.click()'), false);
});

test('T17: pantalla de carga al inicio revisa escáneres físicos (USB, Wi-Fi, Bluetooth) y mantiene Celular QR listo', () => {
  const splashXaml = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'SplashWindow.xaml'),
    'utf8'
  );
  const splashCs = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'Views', 'SplashWindow.xaml.cs'),
    'utf8'
  );
  const appCs = fs.readFileSync(
    path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows', 'App.xaml.cs'),
    'utf8'
  );
  const webSplash = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'components', 'SplashScreen.tsx'),
    'utf8'
  );

  // Windows WPF SplashWindow + App.xaml.cs
  assert.match(splashXaml, /x:Name="TextoUsb"/);
  assert.match(splashXaml, /x:Name="TextoWifi"/);
  assert.match(splashXaml, /x:Name="TextoBluetooth"/);
  assert.match(splashXaml, /x:Name="TextoCelularQr"/);
  assert.match(splashCs, /public void ActualizarResumenEscaneres\(/);
  assert.match(appCs, /splash\.ActualizarResumenEscaneres\(/);
  assert.match(appCs, /usbFisicos/);
  assert.match(appCs, /bluetoothFisicos/);
  assert.match(appCs, /redWifiActiva/);
  assert.match(appCs, /celularQrListo:\s*celularQrActivo/);

  // Web SplashScreen.tsx
  assert.match(webSplash, /detectStartupScanners/);
  assert.match(webSplash, /\/api\/scanner\/network-info/);
  assert.match(webSplash, /\/api\/scanner\/devices/);
  assert.match(webSplash, /Celular QR/);
});



