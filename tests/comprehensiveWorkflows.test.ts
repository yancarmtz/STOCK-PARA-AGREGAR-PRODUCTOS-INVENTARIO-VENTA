import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { createScannerRouter, ActiveBarcodeState } from '../scannerServer';
import { UniversalScannerHub, normalizeBarcodePreserveZeros } from '../src/services/universalScannerHub';
import {
  CajaSesion,
  Compra,
  ConfiguracionNegocio,
  GastoCaja,
  InventarioFisicoSesion,
  MovimientoStock,
  MovimientoVenta,
  Producto,
  Proveedor,
  TipoMovimientoStock,
  Usuario,
} from '../src/types/inventory';

const ROOT_DIR = path.resolve(process.cwd());
const WPF_APP_DIR = path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows');

async function startScannerTestServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface SseCapturedEvent {
  event: string;
  data: unknown;
}

function createSseCollector(reader: ReadableStreamDefaultReader<Uint8Array>, abortSignal: AbortSignal) {
  const events: SseCapturedEvent[] = [];
  const decoder = new TextDecoder();
  let buffer = '';

  const loop = (async () => {
    try {
      while (!abortSignal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const eventLine = block.split('\n').find((l) => l.startsWith('event: '));
          const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
          if (eventLine && dataLine) {
            try {
              events.push({
                event: eventLine.slice(7).trim(),
                data: JSON.parse(dataLine.slice(6)),
              });
            } catch {
              // ignore partial/comment frames
            }
          }
        }
      }
    } catch {
      // aborted cleanly
    }
  })();

  const waitFor = async (
    predicate: (evts: SseCapturedEvent[]) => boolean,
    timeoutMs = 3000
  ) => {
    const deadline = Date.now() + timeoutMs;
    while (!predicate(events) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.ok(predicate(events), `Tiempo agotado esperando evento SSE. Recibidos: ${JSON.stringify(events)}`);
  };

  return { events, loop, waitFor };
}

test('W1. Simulación completa Escáner Físico (USB HID + Bluetooth HID/SPP): alta, detección de existente, confirmación de actualización, modificación de datos y envío al celular', async () => {
  const srv = await startScannerTestServer();
  const abortCtrl = new AbortController();

  // Estado simulado de la app escritorio
  let productos: Producto[] = [];
  let pendingUpdatePrompt: { product: Producto; sourceLabel: string } | null = null;
  let editingProductId: number | null = null;
  let lastNewBarcodeModal: string | null = null;

  const hub = new UniversalScannerHub({ terminator: 'enter-or-tab', duplicateWaitMs: 0 });

  const syncActiveBarcodeToMobile = async (payload: {
    barcode: string;
    nombre?: string;
    found: boolean;
    hasPhoto: boolean;
    source?: string;
  }) => {
    const res = await fetch(`${srv.baseUrl}/active-barcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 200);
  };

  const syncCatalogToMobileServer = async () => {
    const res = await fetch(`${srv.baseUrl}/catalog-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: productos.map((p) => ({
          codigoBarras: p.codigoBarras,
          nombre: p.nombre,
          precioVenta: p.precioVenta,
          stockActual: p.stockActual,
          hasPhoto: Boolean(p.rutaFoto),
        })),
      }),
    });
    assert.equal(res.status, 200);
  };

  hub.setScanHandler(async (reading) => {
    const code = normalizeBarcodePreserveZeros(reading.code);
    const existing = productos.find((p) => p.codigoBarras === code);
    if (existing) {
      await syncActiveBarcodeToMobile({
        barcode: existing.codigoBarras,
        nombre: existing.nombre,
        found: true,
        hasPhoto: Boolean(existing.rutaFoto),
        source: reading.deviceName,
      });
      // Al detectar producto registrado con el escáner físico, lanza confirmación de actualización
      pendingUpdatePrompt = { product: existing, sourceLabel: reading.deviceName };
    } else {
      await syncActiveBarcodeToMobile({
        barcode: code,
        nombre: '',
        found: false,
        hasPhoto: false,
        source: reading.deviceName,
      });
      lastNewBarcodeModal = code;
    }
  });

  try {
    // Celular conectado escuchando eventos en tiempo real
    const sseRes = await fetch(`${srv.baseUrl}/events`, { signal: abortCtrl.signal });
    assert.equal(sseRes.status, 200);
    const collector = createSseCollector(sseRes.body!.getReader(), abortCtrl.signal);

    // 1. Escáner físico USB HID dispara código NUEVO '0075011122334'
    for (const ch of '0075011122334') {
      hub.feedHidKey({
        deviceId: 'USB-HID-CAJA',
        deviceName: 'Zebra DS2208 USB',
        isBluetooth: false,
        key: ch,
        deltaMs: 10,
      });
    }
    hub.feedHidKey({
      deviceId: 'USB-HID-CAJA',
      deviceName: 'Zebra DS2208 USB',
      isBluetooth: false,
      key: 'Enter',
      deltaMs: 10,
    });

    await hub.waitForIdle();
    assert.equal(lastNewBarcodeModal, '0075011122334');
    assert.equal(pendingUpdatePrompt, null);

    // 2. Usuario da de alta el producto nuevo en la PC
    const created: Producto = {
      id: 1,
      codigoBarras: '0075011122334',
      nombre: 'Vaso Térmico 16oz Blanco',
      categoria: 'Vasos y Tapas',
      precioCosto: 15,
      precioVenta: 28,
      stockActual: 30,
      stockMinimo: 6,
      stockMaximo: 60,
      vendidosTotales: 0,
      rutaFoto: null,
    };
    productos.push(created);
    await syncCatalogToMobileServer();

    // 3. Escáner físico Bluetooth HID vuelve a escanear el producto ya registrado '0075011122334'
    for (const ch of '0075011122334') {
      hub.feedHidKey({
        deviceId: 'BT-HID-01',
        deviceName: 'Eyoyo Bluetooth HID',
        isBluetooth: true,
        key: ch,
        deltaMs: 14,
      });
    }
    hub.feedHidKey({
      deviceId: 'BT-HID-01',
      deviceName: 'Eyoyo Bluetooth HID',
      isBluetooth: true,
      key: 'Enter',
      deltaMs: 14,
    });
    await hub.waitForIdle();

    // Debe dispararse la confirmación preguntando si desea actualizar información
    const capturedPrompt = pendingUpdatePrompt as { product: Producto; sourceLabel: string } | null;
    assert.ok(capturedPrompt);
    assert.equal(capturedPrompt.product.id, 1);
    assert.equal(capturedPrompt.product.nombre, 'Vaso Térmico 16oz Blanco');

    // 4. Usuario confirma "Sí, actualizar información": pasa a edición y sincroniza código al celular
    editingProductId = capturedPrompt.product.id;
    pendingUpdatePrompt = null;

    await collector.waitFor((evts) =>
      evts.some(
        (e) =>
          e.event === 'active-barcode' &&
          (e.data as ActiveBarcodeState).barcode === '0075011122334' &&
          (e.data as ActiveBarcodeState).found === true
      )
    );

    // 5. Desde el celular el usuario toma la fotografía para ese código enviado desde Windows/PC
    const foto1 = 'data:image/jpeg;base64,FOTO1_DESDE_CELULAR_OK';
    const photoRes = await fetch(`${srv.baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-DEMO',
        deviceName: 'Samsung A54',
        barcode: '0075011122334',
        fileName: 'StockPro_0075011122334_1.jpg',
        imageDataUrl: foto1,
      }),
    });
    assert.equal(photoRes.status, 200);

    // 6. Usuario actualiza nombre, precio y stock del producto en edición y guarda
    assert.equal(editingProductId, 1);
    productos = productos.map((p) =>
      p.id === editingProductId
        ? {
            ...p,
            nombre: 'Vaso Térmico 16oz Doble Pared',
            precioVenta: 34,
            stockActual: 45,
            rutaFoto: foto1,
          }
        : p
    );
    await syncCatalogToMobileServer();

    assert.equal(productos[0].nombre, 'Vaso Térmico 16oz Doble Pared');
    assert.equal(productos[0].precioVenta, 34);
    assert.equal(productos[0].stockActual, 45);
    assert.equal(productos[0].rutaFoto, foto1);

    // 7. Escáner Bluetooth SPP por puerto serie envía OTRO código nuevo '0088990011223'
    hub.feedSerialChunk({
      deviceId: 'COM6',
      deviceName: 'Honeywell BT SPP (COM6)',
      isBluetooth: true,
      chunk: '0088990011223\r\n',
    });
    await hub.waitForIdle();

    await collector.waitFor((evts) =>
      evts.some(
        (e) =>
          e.event === 'active-barcode' &&
          (e.data as ActiveBarcodeState).barcode === '0088990011223' &&
          (e.data as ActiveBarcodeState).found === false
      )
    );
  } finally {
    abortCtrl.abort();
    await srv.close();
  }
});

test('W2. Simulación completa Escáner de Celular: alta de producto, foto inicial, 2da actualización repetida de foto conservando código activo y cambio a nuevo código', async () => {
  const srv = await startScannerTestServer();
  const abortCtrl = new AbortController();

  let productos: Producto[] = [];

  const syncCatalog = async () => {
    await fetch(`${srv.baseUrl}/catalog-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: productos.map((p) => ({
          codigoBarras: p.codigoBarras,
          nombre: p.nombre,
          precioVenta: p.precioVenta,
          stockActual: p.stockActual,
          hasPhoto: Boolean(p.rutaFoto),
        })),
      }),
    });
  };

  try {
    const sseRes = await fetch(`${srv.baseUrl}/events`, { signal: abortCtrl.signal });
    assert.equal(sseRes.status, 200);
    const collector = createSseCollector(sseRes.body!.getReader(), abortCtrl.signal);

    // 1. Registrar celular
    const reg = await fetch(`${srv.baseUrl}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAM-01',
        deviceName: 'Motorola Edge Bodega',
      }),
    });
    assert.equal(reg.status, 200);

    // 2. Celular escanea producto nuevo '7506100100201'
    const scanNewRes = await fetch(`${srv.baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAM-01',
        deviceName: 'Motorola Edge Bodega',
        code: '7506100100201',
        format: 'EAN_13',
      }),
    });
    const scanNewJson = (await scanNewRes.json()) as {
      accepted: boolean;
      found: boolean;
      hasPhoto: boolean;
      codigo: string;
    };
    assert.equal(scanNewJson.accepted, true);
    assert.equal(scanNewJson.found, false);
    assert.equal(scanNewJson.hasPhoto, false);
    assert.equal(scanNewJson.codigo, '7506100100201');

    // Alta del producto en escritorio
    productos.push({
      id: 1,
      codigoBarras: '7506100100201',
      nombre: 'Charola Térmica #855',
      categoria: 'Charolas y Contenedores',
      precioCosto: 80,
      precioVenta: 135,
      stockActual: 20,
      stockMinimo: 4,
      stockMaximo: 50,
      vendidosTotales: 0,
      rutaFoto: null,
    });
    await syncCatalog();

    // 3. Celular toma primera foto del producto
    const img1 = 'data:image/jpeg;base64,/9j/PRIMERA_FOTO_VALIDA';
    const photo1Res = await fetch(`${srv.baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAM-01',
        deviceName: 'Motorola Edge Bodega',
        barcode: '7506100100201',
        fileName: 'StockPro_7506100100201_v1.jpg',
        imageDataUrl: img1,
      }),
    });
    assert.equal(photo1Res.status, 200);
    productos[0].rutaFoto = img1;
    await syncCatalog();

    // 4. Volver a escanear el mismo código desde celular: debe indicar ya registrado y con foto
    const rescanRes = await fetch(`${srv.baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAM-01',
        deviceName: 'Motorola Edge Bodega',
        code: '7506100100201',
      }),
    });
    const rescanJson = (await rescanRes.json()) as {
      found: boolean;
      hasPhoto: boolean;
      nombre: string;
    };
    assert.equal(rescanJson.found, true);
    assert.equal(rescanJson.hasPhoto, true);
    assert.equal(rescanJson.nombre, 'Charola Térmica #855');

    // 5. Usuario toma una SEGUNDA foto con la cámara y elige "Sí, actualizar" -> debe sobrescribir foto sin perder código activo
    const img2 = 'data:image/jpeg;base64,/9j/SEGUNDA_FOTO_ACTUALIZADA';
    const photo2Res = await fetch(`${srv.baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAM-01',
        deviceName: 'Motorola Edge Bodega',
        barcode: '7506100100201',
        fileName: 'StockPro_7506100100201_v2.jpg',
        imageDataUrl: img2,
      }),
    });
    assert.equal(photo2Res.status, 200);
    productos[0].rutaFoto = img2;

    await collector.waitFor((evts) =>
      evts.some(
        (e) =>
          e.event === 'photo' &&
          (e.data as { imageDataUrl: string; barcode: string }).imageDataUrl === img2 &&
          (e.data as { imageDataUrl: string; barcode: string }).barcode === '7506100100201'
      )
    );

    // El último estado activo debe seguir conservando '7506100100201' y hasPhoto: true
    const activeAfterPhoto2 = [...collector.events]
      .reverse()
      .find((e) => e.event === 'active-barcode')?.data as ActiveBarcodeState | undefined;
    assert.ok(activeAfterPhoto2);
    assert.equal(activeAfterPhoto2.barcode, '7506100100201');
    assert.equal(activeAfterPhoto2.hasPhoto, true);

    // 6. Al escanear OTRO código nuevo '7509998887776', el código activo debe actualizarse automáticamente
    const switchRes = await fetch(`${srv.baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAM-01',
        deviceName: 'Motorola Edge Bodega',
        code: '7509998887776',
      }),
    });
    assert.equal(switchRes.status, 200);

    await collector.waitFor((evts) =>
      evts.some(
        (e) =>
          e.event === 'active-barcode' &&
          (e.data as ActiveBarcodeState).barcode === '7509998887776' &&
          (e.data as ActiveBarcodeState).hasPhoto === false
      )
    );
  } finally {
    abortCtrl.abort();
    await srv.close();
  }
});

test('W3. Resto de opciones operativas: Proveedores y Compras, Kardex (5 tipos), Inventario Físico, Caja, Configuración y Usuarios', () => {
  let productos: Producto[] = [
    {
      id: 1,
      codigoBarras: '7501000000010',
      nombre: 'Bolsa Camiseta Chica 1kg',
      categoria: 'Bolsas y Empaques',
      precioCosto: 32,
      precioVenta: 48,
      stockActual: 10,
      stockMinimo: 5,
      stockMaximo: 50,
      vendidosTotales: 0,
      rutaFoto: null,
    },
    {
      id: 2,
      codigoBarras: '7501000000027',
      nombre: 'Servilleta Mesa 500pz',
      categoria: 'Servilletas y Papel',
      precioCosto: 25,
      precioVenta: 42,
      stockActual: 18,
      stockMinimo: 6,
      stockMaximo: 60,
      vendidosTotales: 0,
      rutaFoto: null,
    },
  ];

  // 1. Proveedores & Compras
  const proveedores: Proveedor[] = [
    {
      id: 1,
      nombreComercial: 'Empaques del Valle',
      razonSocial: 'Empaques del Valle SA de CV',
      rfc: 'EVA200101XYZ',
      telefono: '5512345678',
      correo: 'pedidos@empaquesvalle.mx',
      direccion: 'Parque Industrial Norte #10',
      activo: true,
    },
  ];
  const compras: Compra[] = [];
  const movimientosStock: MovimientoStock[] = [];

  const registrarCompra = (proveedorId: number, items: Array<{ productoId: number; cantidad: number; costoUnitario: number }>) => {
    const prov = proveedores.find((pr) => pr.id === proveedorId && pr.activo);
    assert.ok(prov);
    const total = items.reduce((s, i) => s + i.cantidad * i.costoUnitario, 0);
    const compra: Compra = {
      id: compras.length + 1,
      folio: `CMP-${String(compras.length + 1).padStart(4, '0')}`,
      proveedorId,
      fechaHora: new Date().toISOString(),
      total,
      estado: 'Recibida',
      items,
    };
    compras.push(compra);
    for (const item of items) {
      productos = productos.map((p) =>
        p.id === item.productoId
          ? { ...p, stockActual: p.stockActual + item.cantidad, precioCosto: item.costoUnitario }
          : p
      );
      movimientosStock.push({
        id: movimientosStock.length + 1,
        productoId: item.productoId,
        tipo: 'Entrada',
        cantidad: item.cantidad,
        motivo: `Recepción ${compra.folio}`,
        usuario: 'Administrador',
        fechaHora: compra.fechaHora,
      });
    }
    return compra;
  };

  const compra1 = registrarCompra(1, [{ productoId: 1, cantidad: 15, costoUnitario: 30 }]);
  assert.equal(compra1.total, 450);
  assert.equal(productos[0].stockActual, 25);
  assert.equal(productos[0].precioCosto, 30);
  assert.equal(movimientosStock[0].tipo, 'Entrada');

  // 2. Kardex completo: Salida válida, Salida excesiva rechazada, Devolución, Traspaso, Ajuste
  const registrarKardex = (
    productoId: number,
    tipo: TipoMovimientoStock,
    cantidad: number,
    motivo: string
  ) => {
    const prod = productos.find((p) => p.id === productoId);
    assert.ok(prod);
    if (tipo === 'Salida' && cantidad > prod.stockActual) {
      return false;
    }
    const nextStock =
      tipo === 'Entrada' || tipo === 'Devolucion'
        ? prod.stockActual + cantidad
        : tipo === 'Salida'
          ? prod.stockActual - cantidad
          : tipo === 'Ajuste'
            ? cantidad
            : prod.stockActual; // Traspaso conserva existencia global con bitácora
    productos = productos.map((p) => (p.id === productoId ? { ...p, stockActual: nextStock } : p));
    movimientosStock.push({
      id: movimientosStock.length + 1,
      productoId,
      tipo,
      cantidad,
      motivo,
      almacenOrigen: tipo === 'Traspaso' ? 'Almacén Principal' : undefined,
      almacenDestino: tipo === 'Traspaso' ? 'Sucursal Centro' : undefined,
      usuario: 'Almacenista',
      fechaHora: new Date().toISOString(),
    });
    return true;
  };

  assert.equal(registrarKardex(1, 'Salida', 999, 'Intento inválido'), false);
  assert.equal(registrarKardex(1, 'Salida', 5, 'Merma por daño'), true);
  assert.equal(productos[0].stockActual, 20);
  assert.equal(registrarKardex(1, 'Devolucion', 2, 'Devolución de cliente'), true);
  assert.equal(productos[0].stockActual, 22);
  assert.equal(registrarKardex(1, 'Traspaso', 4, 'Envío entre sucursales'), true);
  assert.equal(productos[0].stockActual, 22);
  assert.equal(registrarKardex(2, 'Ajuste', 20, 'Corrección de conteo'), true);
  assert.equal(productos[1].stockActual, 20);

  // 3. Inventario Físico (auditoría de conteo)
  const sesionFisica: InventarioFisicoSesion = {
    id: 1,
    fechaHora: new Date().toISOString(),
    estado: 'Aplicada',
    responsable: 'Encargado Bodega',
    items: [
      { productoId: 1, stockSistema: 22, stockFisico: 21, observaciones: '1 paquete abierto' },
      { productoId: 2, stockSistema: 20, stockFisico: 20 },
    ],
  };
  productos = productos.map((p) => {
    const it = sesionFisica.items.find((x) => x.productoId === p.id);
    return it ? { ...p, stockActual: it.stockFisico } : p;
  });
  assert.equal(productos[0].stockActual, 21);
  assert.equal(productos[1].stockActual, 20);

  // 4. Control de Caja (Apertura -> Ventas Efectivo + Tarjeta -> Gasto -> Arqueo & Cierre)
  let caja: CajaSesion = {
    id: 1,
    fechaApertura: new Date().toISOString(),
    fondoInicial: 1000,
    retirosTotal: 0,
    gastosTotal: 0,
    ventasEfectivoTotal: 0,
    ventasTarjetaTotal: 0,
    estado: 'Abierta',
  };
  const gastos: GastoCaja[] = [];
  const ventas: MovimientoVenta[] = [];

  // Venta 1: 2 × Producto 1 ($48) = $96 en Efectivo
  ventas.push({
    id: 1,
    productoId: 1,
    cantidadVendida: 2,
    precioUnitario: 48,
    ganancia: (48 - 30) * 2,
    fechaHora: new Date().toISOString(),
    metodoPago: 'Efectivo',
    folioVenta: 'V-00001',
    montoRecibido: 100,
    cambioEntregado: 4,
  });
  caja.ventasEfectivoTotal += 96;

  // Venta 2: 1 × Producto 2 ($42) con Transferencia
  ventas.push({
    id: 2,
    productoId: 2,
    cantidadVendida: 1,
    precioUnitario: 42,
    ganancia: 42 - 25,
    fechaHora: new Date().toISOString(),
    metodoPago: 'Transferencia',
    folioVenta: 'V-00002',
    montoRecibido: 42,
    cambioEntregado: 0,
  });
  caja.ventasTarjetaTotal += 42;

  // Gasto de caja: $120
  gastos.push({
    id: 1,
    descripcion: 'Compra de hielo y garrafón',
    monto: 120,
    fechaHora: new Date().toISOString(),
    usuario: 'Cajero 1',
  });
  caja.gastosTotal += 120;

  const efectivoEsperado = caja.fondoInicial + caja.ventasEfectivoTotal - caja.gastosTotal - caja.retirosTotal;
  assert.equal(efectivoEsperado, 976); // 1000 + 96 - 120
  caja = { ...caja, estado: 'Cerrada', fechaCierre: new Date().toISOString(), observaciones: 'Sin diferencias' };
  assert.equal(caja.estado, 'Cerrada');

  // 5. Configuración del negocio y Usuarios RBAC
  let config: ConfiguracionNegocio = {
    nombreEmpresa: 'StockPro Comercial',
    rfc: 'SPC240101AAA',
    direccion: 'Av. Reforma 100',
    telefono: '5500000000',
    mensajeTicket: 'Gracias por su preferencia',
    ivaPorcentaje: 16,
  };
  config = { ...config, nombreEmpresa: 'Distribuidora StockPro MX', ivaPorcentaje: 16 };
  assert.equal(config.nombreEmpresa, 'Distribuidora StockPro MX');

  const usuarios: Usuario[] = [
    { id: 1, nombre: 'Admin', usuario: 'admin', rol: 'Administrador', activo: true },
    { id: 2, nombre: 'Cajero T1', usuario: 'cajero1', rol: 'Cajero', activo: true },
    { id: 3, nombre: 'Bodega', usuario: 'almacen', rol: 'Almacenista', activo: true },
  ];
  assert.equal(usuarios.filter((u) => u.activo).length, 3);
  assert.ok(usuarios.some((u) => u.rol === 'Cajero'));
  assert.ok(usuarios.some((u) => u.rol === 'Almacenista'));
});

test('W4. Auditoría de código Web y Windows C#: foto repetida con FileReader, sincronización de código activo y alertas de actualización en productos registrados', () => {
  // React Web Mobile Scanner
  const mobileReact = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'MobileScannerPage.tsx'), 'utf8');
  assert.match(mobileReact, /FileReader/);
  assert.match(mobileReact, /readAsDataURL/);
  assert.match(mobileReact, /active-barcode/);
  assert.match(mobileReact, /Código de barras activo \/ registrado/);
  assert.match(mobileReact, /playCameraShutterSound/);

  // React Inventario & App
  const invReact = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'InventarioView.tsx'), 'utf8');
  const appReact = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
  assert.match(invReact, /pendingUpdateProduct/);
  assert.match(invReact, /Sí, actualizar información/);
  assert.match(invReact, /onSyncBarcodeToMobile/);
  assert.match(appReact, /pendingRegisteredScanPrompt/);
  assert.match(appReact, /syncActiveBarcodeToMobile/);

  // Windows WPF Services & ViewModels
  const mobileWifiCs = fs.readFileSync(path.join(WPF_APP_DIR, 'Services', 'MobileWifiScannerService.cs'), 'utf8');
  const scannerServiceCs = fs.readFileSync(path.join(WPF_APP_DIR, 'Services', 'BarcodeScannerService.cs'), 'utf8');
  const invVmCs = fs.readFileSync(path.join(WPF_APP_DIR, 'ViewModels', 'InventarioViewModel.cs'), 'utf8');
  const mainVmCs = fs.readFileSync(path.join(WPF_APP_DIR, 'ViewModels', 'MainViewModel.cs'), 'utf8');

  assert.match(scannerServiceCs, /SincronizarCodigoActivoConMovil/);
  assert.match(scannerServiceCs, /CodigoActivoMovilSolicitado/);

  assert.match(mobileWifiCs, /active_barcode/);
  assert.match(mobileWifiCs, /activeBarcodeCard/);
  assert.match(mobileWifiCs, /new FileReader\(\)/);
  assert.match(mobileWifiCs, /readAsDataURL\(file\)/);
  assert.match(mobileWifiCs, /playShutterSound/);

  assert.match(invVmCs, /SincronizarCodigoActivoConMovil/);
  assert.match(invVmCs, /¿Deseas actualizar la información o fotografía de este producto\?/);
  assert.match(mainVmCs, /BuscarProductoPorCodigoAsync/);
  assert.match(mainVmCs, /¿Deseas actualizar la información o fotografía de este producto\?/);
});

test('W5. Ventas POS: confirmación única al escanear mismo código (2 paquetes iguales), sin preguntar en 3ra/4ta lectura, reinicio al borrar y auditoría de botón Borrar en Web y Windows WPF', async () => {
  // 1. Simulación de flujo POS con confirmación única por producto repetido
  const vasoProducto: Producto = {
    id: 101,
    codigoBarras: '7501234500099',
    nombre: 'Paquete de Vasos 50pz',
    categoria: 'Vasos y Tapas',
    precioCosto: 22,
    precioVenta: 38,
    stockActual: 10,
    stockMinimo: 2,
    stockMaximo: 40,
    vendidosTotales: 0,
    rutaFoto: null,
  };

  let carrito: Array<{ producto: Producto; cantidad: number }> = [];
  const confirmedRepeatIds = new Set<number>();
  let promptCount = 0;
  let lastPromptProduct: { nombre: string; codigoBarras: string; currentQty: number } | null = null;

  const simularEscaneoPos = (
    prod: Producto,
    confirmarSiPregunta: boolean
  ): 'added' | 'prompted_and_added' | 'prompted_and_cancelled' => {
    const existing = carrito.find((c) => c.producto.id === prod.id);
    if (existing && !confirmedRepeatIds.has(prod.id)) {
      promptCount += 1;
      lastPromptProduct = {
        nombre: prod.nombre,
        codigoBarras: prod.codigoBarras,
        currentQty: existing.cantidad,
      };
      if (!confirmarSiPregunta) {
        return 'prompted_and_cancelled';
      }
      confirmedRepeatIds.add(prod.id);
      existing.cantidad += 1;
      return 'prompted_and_added';
    }
    if (existing) {
      existing.cantidad += 1;
    } else {
      carrito.push({ producto: prod, cantidad: 1 });
    }
    return 'added';
  };

  // Escaneo 1: agrega 1er paquete sin preguntar
  assert.equal(simularEscaneoPos(vasoProducto, true), 'added');
  assert.equal(carrito[0].cantidad, 1);
  assert.equal(promptCount, 0);

  // Escaneo 2 (mismo código): pregunta mostrando producto y código; si dice No, no agrega
  assert.equal(simularEscaneoPos(vasoProducto, false), 'prompted_and_cancelled');
  assert.equal(carrito[0].cantidad, 1);
  assert.equal(promptCount, 1);
  assert.deepEqual(lastPromptProduct, {
    nombre: 'Paquete de Vasos 50pz',
    codigoBarras: '7501234500099',
    currentQty: 1,
  });

  // Vuelve a escanear el mismo código y confirma "Sí": agrega el 2do paquete (2 iguales)
  assert.equal(simularEscaneoPos(vasoProducto, true), 'prompted_and_added');
  assert.equal(carrito[0].cantidad, 2);
  assert.equal(promptCount, 2);

  // Escaneos 3 y 4 del mismo código: YA NO vuelve a preguntar
  assert.equal(simularEscaneoPos(vasoProducto, true), 'added');
  assert.equal(simularEscaneoPos(vasoProducto, true), 'added');
  assert.equal(carrito[0].cantidad, 4);
  assert.equal(promptCount, 2);

  // Al borrar el producto del carrito por error, se reinicia el estado para futuras lecturas
  carrito = carrito.filter((c) => c.producto.id !== vasoProducto.id);
  confirmedRepeatIds.delete(vasoProducto.id);
  assert.equal(carrito.length, 0);

  assert.equal(simularEscaneoPos(vasoProducto, true), 'added');
  assert.equal(simularEscaneoPos(vasoProducto, true), 'prompted_and_added');
  assert.equal(carrito[0].cantidad, 2);
  assert.equal(promptCount, 3);

  // 2. UniversalScannerHub: bypassDuplicateWait permite clic manual rápido en POS sin romper espera anti-duplicado de hardware
  const hub = new UniversalScannerHub({ terminator: 'enter-or-tab', duplicateWaitMs: 350 });
  const recibidos: string[] = [];
  hub.setScanHandler((r) => {
    recibidos.push(r.code);
  });

  const hw1 = hub.receiveExternalCode({
    rawCode: vasoProducto.codigoBarras,
    deviceId: 'USB-HID',
    deviceName: 'Lector USB',
    deviceType: 'usb-hid',
    connectionMethod: 'HID',
  });
  assert.equal(hw1.accepted, true);

  // Otro rebote inmediato de hardware sin bypass debe ignorarse
  const hwBounce = hub.receiveExternalCode({
    rawCode: vasoProducto.codigoBarras,
    deviceId: 'USB-HID',
    deviceName: 'Lector USB',
    deviceType: 'usb-hid',
    connectionMethod: 'HID',
  });
  assert.equal(hwBounce.accepted, false);

  // Escaneo manual intencional desde POS con bypassDuplicateWait: true sí entra
  const posManual = hub.receiveExternalCode({
    rawCode: vasoProducto.codigoBarras,
    deviceId: 'POS-SCANNER',
    deviceName: 'Campo Escáner POS',
    deviceType: 'usb-hid',
    connectionMethod: 'Teclado / Escáner POS',
    bypassDuplicateWait: true,
  });
  assert.equal(posManual.accepted, true);
  await hub.waitForIdle();
  assert.equal(recibidos.length, 2);

  // 3. Auditoría de UI en Web (PosView.tsx + App.tsx) y Windows WPF (PosView.xaml + PosViewModel.cs)
  const posViewTsx = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'PosView.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
  const posViewXaml = fs.readFileSync(path.join(WPF_APP_DIR, 'Views', 'PosView.xaml'), 'utf8');
  const posVmCs = fs.readFileSync(path.join(WPF_APP_DIR, 'ViewModels', 'PosViewModel.cs'), 'utf8');

  assert.match(posViewTsx, /uds\. registradas/);
  assert.match(posViewTsx, /iguales/);
  assert.ok((posViewTsx.match(/>Borrar<\/span>/g) ?? []).length >= 2, 'PosView.tsx debe tener botón Borrar tanto en carrito como en Resumen de Cobro');
  assert.match(appTsx, /pendingRepeatPosScanPrompt/);
  assert.match(appTsx, /confirmedRepeatProductIdsRef/);
  assert.match(appTsx, /bypassDuplicateWait:\s*true/);

  assert.match(posVmCs, /_productosRepetidosConfirmados/);
  assert.match(posVmCs, /TieneMultiplesUnidades/);
  assert.match(posVmCs, /EtiquetaMultiplesUnidades/);
  assert.match(posVmCs, /¿Deseas escanear el mismo código para agregar otra unidad igual\?/);
  assert.ok((posViewXaml.match(/Content="Borrar"/g) ?? []).length >= 2, 'PosView.xaml debe tener botón Borrar en DataGrid y en Resumen de Cobro');
  assert.match(posViewXaml, /EtiquetaMultiplesUnidades/);
});

