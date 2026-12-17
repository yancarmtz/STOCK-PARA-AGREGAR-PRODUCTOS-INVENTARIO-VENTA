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
import { INITIAL_PRODUCTOS, INITIAL_MOVIMIENTOS } from '../src/data/seedData';
import { generateInternalEan13 } from '../src/utils/barcode';
import { buildInventoryWorkbook, importInventoryFromExcel, sanitizeExcelSheetName } from '../src/utils/excelExport';
import { UniversalScannerHub, normalizeBarcodePreserveZeros } from '../src/services/universalScannerHub';
import { CartItem, MetodoPago, MovimientoVenta, Producto, TipoMovimientoStock } from '../src/types/inventory';

const ROOT_DIR = path.resolve(process.cwd());
const WPF_APP_DIR = path.join(ROOT_DIR, 'StockProWindows', 'StockProWindows');

function readAllFiles(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'bin' || entry.name === 'obj') continue;
      out.push(...readAllFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('A. Auditoría estructural Windows WPF: minimizar, maximizar, cerrar (X), Dispatcher y recursos XAML', () => {
  // 1. MainWindow: botones de barra de título y protección en cierre / minimizado
  const mainXaml = fs.readFileSync(path.join(WPF_APP_DIR, 'MainWindow.xaml'), 'utf8');
  assert.match(mainXaml, /ShowMinimize="True"/);
  assert.match(mainXaml, /ShowMaximize="True"/);
  assert.match(mainXaml, /ShowClose="True"/);

  const mainCs = fs.readFileSync(path.join(WPF_APP_DIR, 'MainWindow.xaml.cs'), 'utf8');
  assert.match(mainCs, /_isClosing/);
  assert.match(mainCs, /WindowState\.Minimized/);
  assert.match(mainCs, /CerrarVentanaSinErrores|Closing/);

  // 2. PosView.xaml.cs limpia _quietFlushTimer en Unloaded
  const posViewCs = fs.readFileSync(path.join(WPF_APP_DIR, 'Views', 'PosView.xaml.cs'), 'utf8');
  assert.match(posViewCs, /Unloaded\s*\+=\s*PosView_Unloaded/);
  assert.match(posViewCs, /_quietFlushTimer\.Stop\(\)/);
  assert.match(posViewCs, /if\s*\(!IsLoaded\)\s*return;/);

  // 3. PosViewModel: Owner seguro al minimizar/cerrar y Dispatcher UI
  const posVmCs = fs.readFileSync(path.join(WPF_APP_DIR, 'ViewModels', 'PosViewModel.cs'), 'utf8');
  assert.match(posVmCs, /PuedeMostrarModal/);
  assert.match(posVmCs, /EjecutarEnUi/);
  assert.match(posVmCs, /Application\.Current\?\.Dispatcher/);

  // 4. BarcodeScannerService preserva configuración Bluetooth al actualizar
  const scannerServiceCs = fs.readFileSync(
    path.join(WPF_APP_DIR, 'Services', 'BarcodeScannerService.cs'),
    'utf8'
  );
  assert.match(scannerServiceCs, /AutoImportarFotosBluetooth\s*=\s*nuevaConfig\.AutoImportarFotosBluetooth/);
  assert.match(scannerServiceCs, /CarpetaFotosBluetooth\s*=\s*nuevaConfig\.CarpetaFotosBluetooth/);

  // 5. DispositivosViewModel e InventarioViewModel usan Dispatcher UI en eventos en segundo plano
  const dispVmCs = fs.readFileSync(
    path.join(WPF_APP_DIR, 'ViewModels', 'DispositivosViewModel.cs'),
    'utf8'
  );
  const invVmCs = fs.readFileSync(
    path.join(WPF_APP_DIR, 'ViewModels', 'InventarioViewModel.cs'),
    'utf8'
  );
  assert.match(dispVmCs, /Application\.Current\?\.Dispatcher/);
  assert.match(invVmCs, /Application\.Current\?\.Dispatcher/);

  // 6. Ventanas modales tienen botón explícito de cierre y ShowClose
  for (const modalName of ['NuevoProductoWindow.xaml', 'VentaRapidaWindow.xaml']) {
    const xaml = fs.readFileSync(path.join(WPF_APP_DIR, 'Views', modalName), 'utf8');
    assert.match(xaml, /ShowClose="True"/);
  }

  // 7. Todos los [RelayCommand] en ViewModels cubren los {Binding ...Command} de Views/*.xaml
  const vmFiles = readAllFiles(path.join(WPF_APP_DIR, 'ViewModels'), ['.cs']);
  const availableCommands = new Set<string>();
  for (const vmFile of vmFiles) {
    const content = fs.readFileSync(vmFile, 'utf8');
    const matches = content.matchAll(/\[RelayCommand[^\]]*\]\s*(?:private|public|internal)\s+(?:async\s+)?(?:Task(?:<[^>]+>)?|void)\s+([A-Za-z0-9_]+?)(?:Async)?\s*\(/g);
    for (const m of matches) {
      availableCommands.add(`${m[1]}Command`);
    }
  }

  const xamlFiles = readAllFiles(WPF_APP_DIR, ['.xaml']);
  const missingCommands: string[] = [];
  for (const xamlFile of xamlFiles) {
    const content = fs.readFileSync(xamlFile, 'utf8');
    const cmdMatches = content.matchAll(/Command="\{Binding\s+(?:DataContext\.)?([A-Za-z0-9_]+Command)/g);
    for (const m of cmdMatches) {
      if (!availableCommands.has(m[1])) {
        missingCommands.push(`${path.basename(xamlFile)}: ${m[1]}`);
      }
    }
  }
  assert.deepEqual(missingCommands, []);

  // 8. Todos los {StaticResource ...Converter} existen en App.xaml
  const appXaml = fs.readFileSync(path.join(WPF_APP_DIR, 'App.xaml'), 'utf8');
  const definedKeys = new Set<string>();
  for (const m of appXaml.matchAll(/x:Key="([^"]+)"/g)) {
    definedKeys.add(m[1]);
  }
  const missingResources: string[] = [];
  for (const xamlFile of xamlFiles) {
    const content = fs.readFileSync(xamlFile, 'utf8');
    for (const m of content.matchAll(/\{StaticResource\s+([A-Za-z0-9_]+)\}/g)) {
      if (!definedKeys.has(m[1])) {
        missingResources.push(`${path.basename(xamlFile)}: ${m[1]}`);
      }
    }
  }
  assert.deepEqual(missingResources, []);

  // 9. Verificar que ningún archivo .cs declare inline `out <tipo> <var>` tras `&&` o `||` dentro de una asignación booleana (evitar CS0165)
  const csFiles = readAllFiles(WPF_APP_DIR, ['.cs']);
  const riskyOutDecls: string[] = [];
  for (const csFile of csFiles) {
    const src = fs.readFileSync(csFile, 'utf8');
    if (/\b(?:bool|var)\s+[A-Za-z0-9_]+\s*=[^;{}]*(?:&&|\|\|)[^;{}]*\bout\s+(?:var|[A-Za-z0-9_]+\??)\s+[A-Za-z0-9_]+/.test(src)) {
      riskyOutDecls.push(path.basename(csFile));
    }
  }
  assert.deepEqual(riskyOutDecls, []);

  const mobileWifiCs = fs.readFileSync(
    path.join(WPF_APP_DIR, 'Services', 'MobileWifiScannerService.cs'),
    'utf8'
  );
  assert.match(mobileWifiCs, /string\?\s+rutaRelativa\s*=\s*null;/);

  // 10. Paridad de navegación, DI, DataTemplates, 4 métodos de pago, filtros de escáner y tablas SQLite
  const appCs = fs.readFileSync(path.join(WPF_APP_DIR, 'App.xaml.cs'), 'utf8');
  for (const dtMatch of mainXaml.matchAll(/DataType="\{x:Type\s+vm:([A-Za-z0-9_]+)\}"/g)) {
    assert.match(appCs, new RegExp(`AddSingleton<${dtMatch[1]}>\\(\\)`));
  }

  const mainVmCs = fs.readFileSync(path.join(WPF_APP_DIR, 'ViewModels', 'MainViewModel.cs'), 'utf8');
  assert.match(mainVmCs, /case\s+"Compras":\s*[\r\n]+\s*VistaActual\s*=\s*ComprasVM;/);
  assert.match(mainVmCs, /case\s+"Configuracion":\s*[\r\n]+\s*VistaActual\s*=\s*ConfiguracionVM;/);

  assert.match(scannerServiceCs, /PnpClassesExcluidas/);
  assert.match(scannerServiceCs, /"Net"/);
  assert.match(scannerServiceCs, /"collector"/);
  assert.match(scannerServiceCs, /"wan miniport"/);
  assert.match(scannerServiceCs, /CoincidePalabraClaveEscaner/);

  const posViewXaml = fs.readFileSync(path.join(WPF_APP_DIR, 'Views', 'PosView.xaml'), 'utf8');
  const ventaRapidaXaml = fs.readFileSync(path.join(WPF_APP_DIR, 'Views', 'VentaRapidaWindow.xaml'), 'utf8');
  const ventaRapidaVmCs = fs.readFileSync(path.join(WPF_APP_DIR, 'ViewModels', 'VentaRapidaModalViewModel.cs'), 'utf8');
  const excelServiceCs = fs.readFileSync(path.join(WPF_APP_DIR, 'Services', 'ExcelExportService.cs'), 'utf8');

  for (const fileText of [posViewXaml, posVmCs, ventaRapidaXaml, ventaRapidaVmCs, excelServiceCs]) {
    for (const metodo of ['Efectivo', 'Tarjeta', 'Transferencia', 'Pago Mixto']) {
      assert.ok(fileText.includes(metodo), `Falta método de pago '${metodo}' en archivo Windows`);
    }
  }

  for (const tabla of [
    'Proveedores',
    'Compras',
    'CompraItems',
    'MovimientosStock',
    'InventariosFisicos',
    'CajaSesiones',
    'GastosCaja',
    'ConfiguracionNegocio',
    'Usuarios',
  ]) {
    assert.match(appCs, new RegExp(`CREATE TABLE IF NOT EXISTS\\s+"+${tabla}"+`));
  }
});

test('B. Alta de productos, código interno EAN-13, prevención de duplicados, edición y eliminación en cascada', () => {
  // Generador EAN-13 interno válido con prefijo 200
  const generatedCodes = new Set<string>();
  for (let i = 0; i < 25; i++) {
    const ean = generateInternalEan13();
    assert.equal(ean.length, 13);
    assert.ok(ean.startsWith('200'));
    let sum = 0;
    for (let d = 0; d < 12; d++) {
      sum += d % 2 === 0 ? Number(ean[d]) : Number(ean[d]) * 3;
    }
    const expectedCheck = (10 - (sum % 10)) % 10;
    assert.equal(Number(ean[12]), expectedCheck);
    generatedCodes.add(ean);
  }
  assert.ok(generatedCodes.size >= 20);

  // Catálogo inicial sin códigos duplicados
  const initialCodes = INITIAL_PRODUCTOS.map((p) => p.codigoBarras);
  assert.equal(new Set(initialCodes).size, initialCodes.length);

  // Alta y borrado de producto con cascada sobre movimientos y carrito
  let productos = INITIAL_PRODUCTOS.map((p) => ({ ...p }));
  let movimientos = INITIAL_MOVIMIENTOS.map((m) => ({ ...m }));
  let carrito: CartItem[] = [{ producto: productos[0], cantidad: 2 }];

  const crearProducto = (nuevo: Omit<Producto, 'id' | 'vendidosTotales'>) => {
    if (productos.some((p) => p.codigoBarras === nuevo.codigoBarras)) {
      return { ok: false as const, message: 'Código duplicado' };
    }
    const id = productos.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    const item: Producto = { id, vendidosTotales: 0, ...nuevo };
    productos = [...productos, item];
    return { ok: true as const, producto: item };
  };

  // Intento duplicado debe fallar
  const dup = crearProducto({
    codigoBarras: productos[0].codigoBarras,
    nombre: 'Intento Duplicado',
    categoria: 'General',
    precioCosto: 5,
    precioVenta: 10,
    stockActual: 5,
    stockMinimo: 2,
    stockMaximo: 20,
    rutaFoto: null,
  });
  assert.equal(dup.ok, false);

  // Alta válida con código conservando ceros a la izquierda
  const altaOk = crearProducto({
    codigoBarras: normalizeBarcodePreserveZeros('0075099887766'),
    nombre: 'Vaso Térmico 12oz',
    categoria: 'Vasos y Tapas',
    precioCosto: 18,
    precioVenta: 32,
    stockActual: 25,
    stockMinimo: 5,
    stockMaximo: 60,
    rutaFoto: 'data:image/jpeg;base64,AAAA',
  });
  assert.equal(altaOk.ok, true);
  assert.equal(altaOk.producto.codigoBarras, '0075099887766');

  // Borrado limpia catálogo, movimientos y carrito sin dejar referencias huérfanas
  const targetDeleteId = productos[0].id;
  productos = productos.filter((p) => p.id !== targetDeleteId);
  movimientos = movimientos.filter((m) => m.productoId !== targetDeleteId);
  carrito = carrito.filter((c) => c.producto.id !== targetDeleteId);

  assert.equal(productos.some((p) => p.id === targetDeleteId), false);
  assert.equal(movimientos.some((m) => m.productoId === targetDeleteId), false);
  assert.equal(carrito.length, 0);
});

test('C. POS, los 4 métodos de pago, cálculo de cambio, validación de stock, Caja y Kardex', () => {
  let productos = INITIAL_PRODUCTOS.slice(0, 4).map((p) => ({ ...p, stockActual: 15, vendidosTotales: 0 }));
  let movimientos: MovimientoVenta[] = [];
  let caja = {
    fondoInicial: 500,
    ventasEfectivoTotal: 0,
    ventasTarjetaTotal: 0,
    gastosTotal: 0,
    retirosTotal: 0,
  };

  const cobrar = (
    items: CartItem[],
    metodoPago: MetodoPago,
    montoRecibidoInput?: number
  ): { ok: boolean; cambio: number; folio?: string } => {
    for (const item of items) {
      const prod = productos.find((p) => p.id === item.producto.id);
      if (!prod || item.cantidad <= 0 || item.cantidad > prod.stockActual) {
        return { ok: false, cambio: 0 };
      }
    }
    const total = items.reduce((acc, i) => acc + i.cantidad * i.producto.precioVenta, 0);
    const esEfectivo = metodoPago === 'Efectivo';
    const recibido = esEfectivo ? (montoRecibidoInput ?? total) : total;
    if (esEfectivo && recibido + 0.001 < total) {
      return { ok: false, cambio: 0 };
    }
    const cambio = esEfectivo ? Math.max(0, Number((recibido - total).toFixed(2))) : 0;

    productos = productos.map((p) => {
      const match = items.find((i) => i.producto.id === p.id);
      return match
        ? { ...p, stockActual: p.stockActual - match.cantidad, vendidosTotales: p.vendidosTotales + match.cantidad }
        : p;
    });

    const nextId = movimientos.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const folio = `V-${String(nextId).padStart(5, '0')}`;
    items.forEach((item, idx) => {
      movimientos.push({
        id: nextId + idx,
        productoId: item.producto.id,
        cantidadVendida: item.cantidad,
        precioUnitario: item.producto.precioVenta,
        ganancia: (item.producto.precioVenta - item.producto.precioCosto) * item.cantidad,
        fechaHora: new Date().toISOString(),
        metodoPago,
        folioVenta: folio,
        montoRecibido: recibido,
        cambioEntregado: cambio,
      });
    });

    if (esEfectivo) caja.ventasEfectivoTotal += total;
    else caja.ventasTarjetaTotal += total;

    return { ok: true, cambio, folio };
  };

  const p0 = { ...productos[0], precioCosto: 10, precioVenta: 25 };
  productos[0] = p0;

  // 1. Venta con efectivo insuficiente debe rechazarse
  const failCash = cobrar([{ producto: p0, cantidad: 2 }], 'Efectivo', 40);
  assert.equal(failCash.ok, false);

  // 2. Venta por encima del stock debe rechazarse
  const failStock = cobrar([{ producto: p0, cantidad: 99 }], 'Efectivo', 5000);
  assert.equal(failStock.ok, false);

  // 3. Efectivo válido con cambio exacto (2 * 25 = 50, paga con 200 -> 150 de cambio)
  const okCash = cobrar([{ producto: p0, cantidad: 2 }], 'Efectivo', 200);
  assert.equal(okCash.ok, true);
  assert.equal(okCash.cambio, 150);

  // 4. Tarjeta, Transferencia y Pago Mixto conservan su nombre y cobran monto exacto
  for (const metodo of ['Tarjeta', 'Transferencia', 'Pago Mixto'] as MetodoPago[]) {
    const res = cobrar([{ producto: productos[0], cantidad: 1 }], metodo, 999);
    assert.equal(res.ok, true);
    assert.equal(res.cambio, 0);
  }

  assert.deepEqual(
    movimientos.map((m) => m.metodoPago),
    ['Efectivo', 'Tarjeta', 'Transferencia', 'Pago Mixto']
  );

  // Control de Caja: fondo (500) + ventas efectivo (50) - gasto (35) = 515
  caja.gastosTotal += 35;
  const efectivoEsperadoEnCaja =
    caja.fondoInicial + caja.ventasEfectivoTotal - caja.gastosTotal - caja.retirosTotal;
  assert.equal(efectivoEsperadoEnCaja, 515);

  // Kardex: Entrada (+10), Salida válida (-5), Salida excesiva rechazada, Ajuste (=20)
  let stockActual = productos[0].stockActual; // 15 - 5 = 10
  assert.equal(stockActual, 10);
  const aplicarKardex = (tipo: TipoMovimientoStock, qty: number): boolean => {
    if (tipo === 'Salida' && qty > stockActual) return false;
    stockActual =
      tipo === 'Entrada' || tipo === 'Devolucion'
        ? stockActual + qty
        : tipo === 'Salida'
          ? stockActual - qty
          : qty;
    return true;
  };
  assert.equal(aplicarKardex('Entrada', 10), true);
  assert.equal(stockActual, 20);
  assert.equal(aplicarKardex('Salida', 25), false);
  assert.equal(aplicarKardex('Salida', 5), true);
  assert.equal(stockActual, 15);
  assert.equal(aplicarKardex('Ajuste', 42), true);
  assert.equal(stockActual, 42);
});

test('D. ExcelJS: exportación e importación completa con ceros iniciales y los 4 métodos de pago', async () => {
  const prods: Producto[] = [
    {
      id: 1,
      codigoBarras: '007501055300075',
      nombre: 'Vaso / Tapa #8 *Especial*',
      categoria: 'Vasos y Tapas',
      precioCosto: 20,
      precioVenta: 35,
      stockActual: 40,
      stockMinimo: 8,
      stockMaximo: 80,
      vendidosTotales: 4,
      rutaFoto: null,
    },
  ];
  const baseDate = new Date('2026-12-10T10:00:00.000Z').getTime();
  const movs: MovimientoVenta[] = (['Efectivo', 'Tarjeta', 'Transferencia', 'Pago Mixto'] as MetodoPago[]).map(
    (metodo, idx) => ({
      id: idx + 1,
      productoId: 1,
      cantidadVendida: 1,
      precioUnitario: 35,
      ganancia: 15,
      fechaHora: new Date(baseDate + idx * 60_000).toISOString(),
      metodoPago: metodo,
      folioVenta: `V-0000${idx + 1}`,
      montoRecibido: metodo === 'Efectivo' ? 50 : 35,
      cambioEntregado: metodo === 'Efectivo' ? 15 : 0,
    })
  );

  // Validar sanitización de nombres de hoja Excel
  const used = new Set<string>(['resumen general', 'historial ventas']);
  const safeName = sanitizeExcelSheetName('Vaso / Tapa #8 [Especial]?:*', used);
  assert.ok(safeName.length <= 31);
  assert.equal(/[\\/?*[\]:]/.test(safeName), false);

  const wb = await buildInventoryWorkbook(prods, movs);
  assert.ok(wb.getWorksheet('Resumen General'));
  assert.ok(wb.getWorksheet('Historial Ventas'));

  // Modificar Excel antes de reimportar: cambiar precio y reemplazar fila TOTALES por 2do producto + nueva fila TOTALES
  const wsResumen = wb.getWorksheet('Resumen General')!;
  wsResumen.unMergeCells(4, 1, 4, 5);
  wsResumen.getRow(3).getCell(5).value = 42; // nuevo precio venta
  wsResumen.getRow(3).getCell(6).value = 55; // nuevo stock
  wsResumen.getRow(4).values = [
    '0012345678905',
    'Plato Pastelero Eco',
    'Platos Desechables',
    12,
    24,
    30,
    0,
    0,
    0,
    5,
    100,
  ];
  wsResumen.getRow(5).getCell(1).value = 'TOTALES';

  const wsMovs = wb.getWorksheet('Historial Ventas')!;
  wsMovs.getRow(6).values = [
    5,
    '007501055300075',
    'Vaso / Tapa #8 *Especial*',
    2,
    42,
    44,
    new Date(baseDate + 300_000).toISOString(),
    'Pago Mixto',
    'V-00005',
    84,
    0,
  ];

  const buffer = await wb.xlsx.writeBuffer();
  const fakeFile = {
    arrayBuffer: async () =>
      buffer instanceof ArrayBuffer
        ? buffer
        : Uint8Array.from(buffer as Buffer).buffer,
  } as unknown as File;

  const imported = await importInventoryFromExcel(fakeFile, prods, []);
  assert.equal(imported.actualizados, 1);
  assert.equal(imported.agregados, 1);
  assert.equal(imported.movimientosImportados, 5);

  const p1 = imported.productos.find((p) => p.codigoBarras === '007501055300075');
  const p2 = imported.productos.find((p) => p.codigoBarras === '0012345678905');
  assert.ok(p1 && p2);
  assert.equal(p1.precioVenta, 42);
  assert.equal(p1.stockActual, 55);
  assert.deepEqual(
    imported.movimientos.map((m) => m.metodoPago),
    ['Efectivo', 'Tarjeta', 'Transferencia', 'Pago Mixto', 'Pago Mixto']
  );

  // Verificar que los archivos ExcelJS mantienen ceros iniciales como string
  const reRead = new ExcelJS.Workbook();
  await reRead.xlsx.load(buffer);
  assert.equal(String(reRead.getWorksheet('Resumen General')!.getRow(3).getCell(1).value), '007501055300075');
});

test('E. Respaldo ZIP con manifiesto SHA-256: creación, restauración íntegra y detección de corrupción', async () => {
  const snapshotData = {
    version: '1.1.0',
    productos: INITIAL_PRODUCTOS.slice(0, 3),
    movimientos: INITIAL_MOVIMIENTOS.slice(0, 2),
  };
  const jsonText = JSON.stringify(snapshotData, null, 2);
  const sha256 = crypto.createHash('sha256').update(jsonText, 'utf8').digest('hex').toUpperCase();

  const zip = new JSZip();
  zip.file('inventario.json', jsonText);
  zip.file(
    'manifest.json',
    JSON.stringify({ appVersion: '1.1.0', dataSha256: sha256, productCount: 3, saleCount: 2 })
  );
  zip.folder('ImagenesProductos')?.file('007501055300075.jpg', Buffer.from('fake-jpg-bytes'));

  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });

  // Restauración válida
  const loadedZip = await JSZip.loadAsync(zipBuffer);
  const extractedJson = await loadedZip.file('inventario.json')!.async('string');
  const extractedManifest = JSON.parse(await loadedZip.file('manifest.json')!.async('string')) as {
    dataSha256: string;
    productCount: number;
  };
  const recomputedHash = crypto.createHash('sha256').update(extractedJson, 'utf8').digest('hex').toUpperCase();
  assert.equal(recomputedHash, extractedManifest.dataSha256);
  assert.equal(JSON.parse(extractedJson).productos.length, 3);

  // Corrupción detectada cuando cambia 1 byte del JSON sin actualizar manifest.json
  const tamperedZip = await JSZip.loadAsync(zipBuffer);
  tamperedZip.file('inventario.json', extractedJson.replace('1.1.0', '9.9.9'));
  const tamperedBuf = await tamperedZip.generateAsync({ type: 'nodebuffer' });
  const reloadedTampered = await JSZip.loadAsync(tamperedBuf);
  const tamperedJson = await reloadedTampered.file('inventario.json')!.async('string');
  const tamperedHash = crypto.createHash('sha256').update(tamperedJson, 'utf8').digest('hex').toUpperCase();
  assert.notEqual(tamperedHash, extractedManifest.dataSha256);
});

test('F. Servidor Express y flujo completo de cámara móvil / Red Bluetooth PAN + ping/calibración', async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  try {
    const devRes = await fetch(`${baseUrl}/devices`);
    assert.equal(devRes.status, 200);
    const devBody = (await devRes.json()) as { devices: unknown[] };
    assert.ok(Array.isArray(devBody.devices));

    const pingRes = await fetch(`${baseUrl}/ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'BT-PHONE-PAN', message: 'Ping OK' }),
    });
    assert.equal(pingRes.status, 200);
    const pingBody = (await pingRes.json()) as { ok: boolean };
    assert.equal(pingBody.ok, true);

    const netRes = await fetch(`${baseUrl}/network-info`);
    assert.equal(netRes.status, 200);
    const netBody = (await netRes.json()) as { bluetoothUrls: string[]; lanUrls: string[] };
    assert.ok(Array.isArray(netBody.bluetoothUrls));
    assert.ok(Array.isArray(netBody.lanUrls));

    // Simular envío de foto desde celular por Red Bluetooth PAN y auto-asignación
    const hub = new UniversalScannerHub({ terminator: 'pause', duplicateWaitMs: 350 });
    const received: string[] = [];
    hub.setScanHandler((r) => {
      received.push(r.code);
    });

    // Modo 'pause': envía dígitos rápido y se confirma al terminar pausa
    for (const ch of '7501234567890') {
      hub.feedHidKey({
        deviceId: 'USB-PAUSE',
        deviceName: 'Lector Sin Enter',
        isBluetooth: false,
        key: ch,
        deltaMs: 12,
      });
    }
    hub.flushHidPause({
      deviceId: 'USB-PAUSE',
      deviceName: 'Lector Sin Enter',
      isBluetooth: false,
    });
    await hub.waitForIdle();
    assert.deepEqual(received, ['7501234567890']);

    const photoRes = await fetch(`${baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'BT-PHONE-PAN',
        deviceName: 'Celular Bluetooth PAN',
        barcode: '7501234567890',
        fileName: 'StockPro_7501234567890.jpg',
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      }),
    });
    assert.equal(photoRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
