import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { createScannerRouter } from '../scannerServer';
import { evaluateStockAlert, evaluateMinQuantityAlert } from '../src/utils/stockAlerts';

const ROOT = process.cwd();

test('S1. evaluateStockAlert cubre stock normal, bajo mínimo, límite alcanzado, exceso y agotado con nombre y código claros', () => {
  const prodNormal = {
    nombre: 'Vaso Térmico Unicel #8',
    codigoBarras: '7501001100011',
    stockActual: 12,
    stockMinimo: 5,
  };

  // Stock normal (restante 11 >= 5 y carrito 1 < 12) -> sin alerta
  const normalRes = evaluateStockAlert({
    producto: prodNormal,
    enCarritoAntes: 0,
    cantidadSolicitada: 1,
    agregado: true,
  });
  assert.equal(normalRes, null);

  // Al bajar del límite mínimo (stock 12, min 5, carrito 8 -> quedan 4 < 5)
  const lowRes = evaluateStockAlert({
    producto: prodNormal,
    enCarritoAntes: 7,
    cantidadSolicitada: 1,
    agregado: true,
  });
  assert.ok(lowRes);
  assert.equal(lowRes.kind, 'low_stock');
  assert.equal(lowRes.stockRestante, 4);
  assert.match(lowRes.message, /Vaso Térmico Unicel #8/);
  assert.match(lowRes.message, /7501001100011/);
  assert.match(lowRes.message, /límite mínimo/i);

  // Al llegar exactamente a la cantidad disponible (12 de 12)
  const maxRes = evaluateStockAlert({
    producto: prodNormal,
    enCarritoAntes: 11,
    cantidadSolicitada: 1,
    agregado: true,
  });
  assert.ok(maxRes);
  assert.equal(maxRes.kind, 'max_reached');
  assert.equal(maxRes.enCarrito, 12);
  assert.equal(maxRes.stockRestante, 0);
  assert.match(maxRes.title, /todos los disponibles/i);
  assert.match(maxRes.message, /Vaso Térmico Unicel #8/);
  assert.match(maxRes.message, /12 de 12/);

  // Al intentar pasar de la cantidad disponible (ya tiene 12 de 12)
  const exceededRes = evaluateStockAlert({
    producto: prodNormal,
    enCarritoAntes: 12,
    cantidadSolicitada: 1,
    agregado: false,
  });
  assert.ok(exceededRes);
  assert.equal(exceededRes.kind, 'limit_exceeded');
  assert.equal(exceededRes.severity, 'danger');
  assert.match(exceededRes.message, /Vaso Térmico Unicel #8/);
  assert.match(exceededRes.message, /12 de 12/);

  // Producto con stock 0 (agotado)
  const outRes = evaluateStockAlert({
    producto: {
      nombre: 'Salsero 2 oz Transparente',
      codigoBarras: '7501001100042',
      stockActual: 0,
      stockMinimo: 6,
    },
    enCarritoAntes: 0,
    cantidadSolicitada: 1,
    agregado: false,
  });
  assert.ok(outRes);
  assert.equal(outRes.kind, 'out_of_stock');
  assert.equal(outRes.severity, 'danger');
  assert.match(outRes.title, /Sin producto en stock/i);
  assert.match(outRes.message, /Salsero 2 oz Transparente/);
  assert.match(outRes.message, /7501001100042/);
});

test('S2. Servidor Express envía evento SSE stock-alert en tiempo real al celular conectado', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/scanner', createScannerRouter());

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    let receivedEvent = '';
    const ssePromise = new Promise<string>((resolve, reject) => {
      const req = http.get(`${baseUrl}/api/scanner/events?deviceId=ANDROID-TEST-STK`, (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          receivedEvent += chunk;
          if (receivedEvent.includes('event: stock-alert')) {
            req.destroy();
            resolve(receivedEvent);
          }
        });
      });
      req.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ECONNRESET' && receivedEvent.includes('event: stock-alert')) {
          resolve(receivedEvent);
        } else {
          reject(err);
        }
      });
    });

    await new Promise((r) => setTimeout(r, 80));

    const postRes = await fetch(`${baseUrl}/api/scanner/stock-alert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'max_reached',
        severity: 'warning',
        title: 'Ya son todos los disponibles',
        message: 'Con esta lectura completaste todas las unidades disponibles de "Mantel Plástico".',
        productName: 'Mantel Plástico',
        barcode: '2004829104512',
        stockActual: 5,
        stockMinimo: 4,
        enCarrito: 5,
        stockRestante: 0,
      }),
    });
    assert.equal(postRes.status, 200);
    const body = (await postRes.json()) as { ok: boolean };
    assert.equal(body.ok, true);

    const sseData = await ssePromise;
    assert.match(sseData, /event: stock-alert/);
    assert.match(sseData, /Mantel Plástico/);
    assert.match(sseData, /Ya son todos los disponibles/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('S3. Auditoría Web y Windows WPF: alerta de stock con botón Aceptar en PC y celular y pausa de escaneo mientras el aviso está abierto', () => {
  const webApp = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const webMobile = fs.readFileSync(path.join(ROOT, 'src/components/MobileScannerPage.tsx'), 'utf8');
  const wpfPos = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/ViewModels/PosViewModel.cs'),
    'utf8'
  );
  const wpfWifi = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/Services/MobileWifiScannerService.cs'),
    'utf8'
  );

  assert.match(webApp, /notifyStockAlert/);
  assert.match(webApp, /\/api\/scanner\/stock-alert/);
  assert.match(webApp, /stockAlertModal/);
  assert.match(webApp, />\s*Aceptar\s*</);

  assert.match(webMobile, /addEventListener\('stock-alert'/);
  assert.match(webMobile, /stockAlertModalRef\.current/);
  assert.match(webMobile, />\s*Aceptar\s*</);

  assert.match(wpfPos, /EvaluarYNotificarAlertaStock/);
  assert.match(wpfPos, /EnviarAlertaStockMovil/);
  assert.match(wpfPos, /MessageBoxButton\.OK/);

  assert.match(wpfWifi, /EnviarAlertaStockMovil/);
  assert.match(wpfWifi, /type = "stock_alert"/);
  assert.match(wpfWifi, /stockAlertModal/);
  assert.match(wpfWifi, /stockAlertAcceptBtn/);
  assert.match(wpfWifi, /if \(.*stockAlertModalOpen.*\) return;/);
});

test('S4. Acciones de foto (PC + QR) y modo solo cámara/galería en celular (Web y Windows WPF)', async () => {
  const vm = await import('node:vm');
  const invView = fs.readFileSync(path.join(ROOT, 'src/components/InventarioView.tsx'), 'utf8');
  const qrCard = fs.readFileSync(path.join(ROOT, 'src/components/InlineMobileQrCard.tsx'), 'utf8');
  const webMobile = fs.readFileSync(path.join(ROOT, 'src/components/MobileScannerPage.tsx'), 'utf8');
  const wpfInvVm = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/ViewModels/InventarioViewModel.cs'),
    'utf8'
  );
  const wpfInvXaml = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/Views/InventarioView.xaml'),
    'utf8'
  );
  const wpfMainVm = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/ViewModels/MainViewModel.cs'),
    'utf8'
  );
  const wpfWifi = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/Services/MobileWifiScannerService.cs'),
    'utf8'
  );

  // Web: modal de acciones incluye subir imagen desde PC y QR con ?mode=photo (sin botón de reenviar)
  assert.match(invView, /handleModalPcPhotoUpload/);
  assert.match(invView, /Cargar imagen desde PC/);
  assert.match(invView, /mode=photo/);
  assert.doesNotMatch(invView, /Reenviar aviso al celular/);
  assert.match(qrCard, /photoOnly\?: boolean/);
  assert.match(qrCard, /mode=photo/);

  // Web móvil: deshabilita escáner y oculta controles ajenos en modo solo foto
  assert.match(webMobile, /photoOnlyUrlMode/);
  assert.match(webMobile, /desktopPhotoCtx\?\.targetType === 'inventario-modal'/);
  assert.match(webMobile, /if \(isPhotoOnlyModeRef\.current\) return;/);
  assert.match(webMobile, /!isPhotoOnlyMode && \(/);

  // Windows WPF: modal de foto incluye carga desde PC y QR (?mode=photo), sin botón de reenviar, y sincroniza contexto inventario-modal
  assert.match(wpfInvVm, /CargarFotoDesdePcModalAsync/);
  assert.match(wpfInvVm, /QuitarFotoDesdeModalAsync/);
  assert.doesNotMatch(wpfInvVm, /ReenviarAvisoFotoMovil/);
  assert.match(wpfInvVm, /mode=photo/);
  assert.match(wpfInvXaml, /CargarFotoDesdePcModalCommand/);
  assert.match(wpfInvXaml, /Cargar imagen desde PC/);
  assert.match(wpfInvXaml, /QrMovilImagen/);
  assert.doesNotMatch(wpfInvXaml, /Reenviar aviso al celular/);
  assert.match(wpfMainVm, /ModalFotoProductoVisible/);
  assert.match(wpfMainVm, /"inventario-modal"/);

  // Windows móvil embebido: deshabilita escáner y oculta elementos ajenos a Cámara y Galería
  assert.match(wpfWifi, /photoOnlyUrlMode/);
  assert.match(wpfWifi, /function isPhotoOnlyModeNow\(\)/);
  assert.match(wpfWifi, /function stopBarcodeScanner\(\)/);
  assert.match(wpfWifi, /targetType === 'inventario-modal'/);

  // Validar que el bloque <script> embebido en MobileWifiScannerService.cs compila sin errores de sintaxis
  const scriptMatch = wpfWifi.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Debe existir el script embebido en MobileWifiScannerService.cs');
  const scriptBody = scriptMatch[1].replace(/""/g, '"');
  assert.doesNotThrow(() => new vm.Script(scriptBody));

  // Verificar que desktopPhotoCtx está declarado antes de la llamada inicial a updatePhotoCardVisibility()
  const idxDecl = scriptBody.indexOf('let desktopPhotoCtx');
  const idxCall = scriptBody.indexOf('updatePhotoCardVisibility();');
  assert.ok(idxDecl > -1 && idxCall > -1 && idxDecl < idxCall);
});

test('S5. Botón [-] no elimina el producto, respeta mínimo de 1 y máximo según stock con aviso claro y opción de Borrar (Web y Windows WPF)', () => {
  const prod = {
    nombre: 'vasos pequeños',
    codigoBarras: '634154862487',
    stockActual: 10,
    stockMinimo: 3,
  };
  const minAlert = evaluateMinQuantityAlert({ producto: prod, stockActual: 10 });
  assert.equal(minAlert.kind, 'min_reached');
  assert.equal(minAlert.enCarrito, 1);
  assert.equal(minAlert.stockActual, 10);
  assert.match(minAlert.message, /cantidad mínima permitida.*1 unidad/i);
  assert.match(minAlert.message, /máxima es de 10 unidad\(es\) según el stock/i);
  assert.match(minAlert.message, /botón Borrar/i);

  const webApp = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.match(webApp, /if \(delta < 0 && nextQty < 1\)/);
  assert.match(webApp, /evaluateMinQuantityAlert/);
  assert.match(webApp, /cantidad mínima permitida/i);
  assert.match(webApp, /botón Borrar/i);

  const wpfPos = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/ViewModels/PosViewModel.cs'),
    'utf8'
  );
  const disminuirBody = wpfPos.match(/void DisminuirCantidad\([^)]*\)\s*\{([\s\S]*?)\n    \}/)?.[1] || '';
  assert.ok(disminuirBody, 'Debe existir DisminuirCantidad');
  assert.match(disminuirBody, /item\.Cantidad = 1;/);
  assert.doesNotMatch(disminuirBody, /Carrito\.Remove/);
  assert.match(wpfPos, /min_reached/);
  assert.match(wpfPos, /botón 'Borrar'/i);
});

test('S6. Validación secuencial (un campo por clic en Guardar), categoría en blanco, numéricos > 0, sin cuadro global ni Tamaño/Medidas (Web y Windows WPF)', () => {
  const invView = fs.readFileSync(path.join(ROOT, 'src/components/InventarioView.tsx'), 'utf8');
  const wpfInvVm = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/ViewModels/InventarioViewModel.cs'),
    'utf8'
  );
  const wpfInvXaml = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/Views/InventarioView.xaml'),
    'utf8'
  );
  const wpfInvCs = fs.readFileSync(
    path.join(ROOT, 'StockProWindows/StockProWindows/Views/InventarioView.xaml.cs'),
    'utf8'
  );

  // Web: form noValidate, validación secuencial que retorna en el primer campo inválido, sin Tamaño/Medidas ni estadoMsg antes de botones
  assert.match(invView, /<form onSubmit=\{handleSubmit\} noValidate/);
  assert.doesNotMatch(invView, /Tamaño \/ Medidas/);
  assert.doesNotMatch(invView, /Medida, tamaño, metros o contenido según la categoría/);
  assert.doesNotMatch(invView, /const \[especificacion/);
  assert.doesNotMatch(invView, /nuevosErrores/);
  for (const field of [
    'codigoBarras',
    'nombre',
    'categoria',
    'precioCosto',
    'precioVenta',
    'stockActual',
    'stockMinimo',
    'stockMaximo',
  ]) {
    assert.match(
      invView,
      new RegExp(`setErroresFormulario\\(\\{\\s*${field}:[\\s\\S]{0,450}return;`)
    );
  }
  assert.match(invView, /const \[categoria, setCategoria\] = useState(?:<string>)?\(''\)/);
  assert.match(invView, /<option value="" disabled[^>]*>/);
  assert.doesNotMatch(invView, /\{estadoMsg &&/);

  // WPF ViewModel: errores individuales, validación secuencial (return inmediato) y categoría en blanco
  for (const prop of [
    'errorCodigoBarras',
    'errorNombre',
    'errorCategoria',
    'errorPrecioCosto',
    'errorPrecioVenta',
    'errorStockActual',
    'errorStockMinimo',
    'errorStockMaximo',
  ]) {
    assert.match(wpfInvVm, new RegExp(`private string ${prop} = string\\.Empty;`));
  }
  const guardarBody = wpfInvVm.match(/public async Task GuardarProductoAsync\(\)\s*\{([\s\S]*?)\n        int minVal/)?.[1] || '';
  assert.ok(guardarBody, 'Debe existir GuardarProductoAsync');
  assert.doesNotMatch(guardarBody, /hayErrores/);
  for (const prop of [
    'ErrorCodigoBarras',
    'ErrorNombre',
    'ErrorCategoria',
    'ErrorPrecioCosto',
    'ErrorPrecioVenta',
    'ErrorStockActual',
    'ErrorStockMinimo',
    'ErrorStockMaximo',
  ]) {
    assert.match(guardarBody, new RegExp(`${prop} = [\\s\\S]{0,200}CampoErrorSolicitado\\?\\.Invoke\\([\\s\\S]{0,80}return;`));
  }
  assert.match(wpfInvVm, /private string categoria = string\.Empty;/);
  const limpiarBody = wpfInvVm.match(/private void LimpiarCamposInterno\(\)\s*\{([\s\S]*?)\n    \}/)?.[1] || '';
  assert.ok(limpiarBody, 'Debe existir LimpiarCamposInterno');
  assert.match(limpiarBody, /LimpiarErroresFormulario\(\);/);
  assert.match(limpiarBody, /Categoria = string\.Empty;/);
  assert.match(limpiarBody, /StockMinimo = 0;/);
  assert.match(limpiarBody, /StockMaximo = 0;/);

  // WPF XAML y code-behind: enlaces de error, foco automático al campo señalado y sin MensajeEstado justo antes de GuardarProductoCommand
  for (const errBinding of [
    'ErrorCodigoBarras',
    'ErrorNombre',
    'ErrorCategoria',
    'ErrorPrecioCosto',
    'ErrorPrecioVenta',
    'ErrorStockActual',
    'ErrorStockMinimo',
    'ErrorStockMaximo',
  ]) {
    assert.match(wpfInvXaml, new RegExp(`Text="\\{Binding ${errBinding}\\}"`));
  }
  assert.match(wpfInvCs, /OnCampoErrorSolicitado/);
  const idxGuardar = wpfInvXaml.indexOf('Command="{Binding GuardarProductoCommand}"');
  assert.ok(idxGuardar > 0, 'Debe existir GuardarProductoCommand en InventarioView.xaml');
  const beforeGuardar = wpfInvXaml.slice(Math.max(0, idxGuardar - 1800), idxGuardar);
  assert.doesNotMatch(beforeGuardar, /Binding MensajeEstado/);
});
