import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createScannerRouter } from '../scannerServer';
import {
  createCameraConsensusFilter,
  findByEquivalentBarcode,
  getEquivalentBarcodeCandidates,
  isValidGtinCheckDigit,
  lookupInBarcodeMap,
  validateBarcodeFormat,
} from '../src/utils/barcodeMatch';
import { UniversalScannerHub } from '../src/services/universalScannerHub';

const COMPANION_TOKEN = 'STOCKPRO_COMPANION_2026';

test('1. Validación de dígito verificador GTIN (EAN-13, UPC-A, EAN-8) rechaza lecturas corruptas de cámara', () => {
  // EAN-13 válido (Coca-Cola / ejemplo estándar): 7501055300075
  assert.equal(isValidGtinCheckDigit('7501055300075'), true);
  // 1 dígito mal leído por reflejo/movimiento -> debe rechazarse
  assert.equal(isValidGtinCheckDigit('7501055300074'), false);
  assert.equal(isValidGtinCheckDigit('7501055300079'), false);

  // UPC-A válido de 12 dígitos: 049000042566
  assert.equal(isValidGtinCheckDigit('049000042566'), true);
  assert.equal(isValidGtinCheckDigit('049000042565'), false);

  // EAN-13 equivalente con 0 inicial: 0049000042566
  assert.equal(isValidGtinCheckDigit('0049000042566'), true);

  // Códigos no-GTIN (Code 128 / alfanuméricos / SKU cortos) siempre se permiten
  assert.equal(isValidGtinCheckDigit('SKU-AB-123'), true);
  assert.equal(isValidGtinCheckDigit('123456'), true);
});

test('2. Filtro de consenso de cámara: descarta 1 cuadro borroso o código corrupto y confirma con 2 cuadros iguales', () => {
  const filter = createCameraConsensusFilter({
    requiredFrames: 2,
    windowMs: 750,
    cooldownMs: 1100,
  });

  // Cuadro 1: lectura parcial/borrosa suelta -> NO se envía
  assert.equal(filter.feed('750105', 'CODE_128', 1000), null);
  // Cuadro 2: lectura EAN-13 con dígito verificador malo (incluso repetida 2 veces) -> NO se envía
  assert.equal(filter.feed('7501055300074', 'EAN_13', 1100), null);
  assert.equal(filter.feed('7501055300074', 'EAN_13', 1200), null);

  // Cuadros 3 y 4: lectura real estable 2 veces dentro de 750ms -> SÍ se envía
  assert.equal(filter.feed('7501055300075', 'EAN_13', 1300), null);
  assert.equal(filter.feed('7501055300075', 'EAN_13', 1420), '7501055300075');

  // Cooldown activo: mantener cámara quieta no vuelve a disparar inmediatamente
  assert.equal(filter.feed('7501055300075', 'EAN_13', 1550), null);
  assert.equal(filter.feed('7501055300075', 'EAN_13', 1650), null);

  // Pasado el cooldown (>1100ms): 2 cuadros vuelven a confirmar normalmente
  assert.equal(filter.feed('7501055300075', 'EAN_13', 2600), null);
  assert.equal(filter.feed('7501055300075', 'EAN_13', 2720), '7501055300075');
});

test('3. Equivalencia UPC-A (12) <-> EAN-13 (0+12) <-> GTIN-14 (0+13 / 00+12) y protección de ceros iniciales', () => {
  const candidatesFromEan13 = getEquivalentBarcodeCandidates('0049000042566');
  assert.deepEqual(candidatesFromEan13, ['0049000042566', '049000042566']);

  const candidatesFromUpcA = getEquivalentBarcodeCandidates('049000042566');
  assert.deepEqual(candidatesFromUpcA, ['049000042566', '0049000042566']);

  const productos = [
    { id: 1, codigoBarras: '049000042566', nombre: 'Refresco UPC-A 12' },
    { id: 2, codigoBarras: '0075010553000', nombre: 'Producto EAN-13 con 0' },
    { id: 3, codigoBarras: '0123456', nombre: 'Producto A con cero' },
    { id: 4, codigoBarras: '123456', nombre: 'Producto B sin cero' },
  ];

  // Celular lee EAN-13 (13 dígitos con 0 inicial), pero estaba guardado como UPC-A (12 dígitos)
  const foundUpc = findByEquivalentBarcode(productos, (p) => p.codigoBarras, '0049000042566');
  assert.equal(foundUpc?.id, 1);

  // Celular lee GTIN-14 (00+12) -> encuentra el mismo producto UPC-A
  const foundGtin14 = findByEquivalentBarcode(productos, (p) => p.codigoBarras, '00049000042566');
  assert.equal(foundGtin14?.id, 1);

  // Celular lee UPC-A (12 dígitos), pero estaba guardado como EAN-13 (0+12)
  const foundEan = findByEquivalentBarcode(productos, (p) => p.codigoBarras, '075010553000');
  assert.equal(foundEan?.id, 2);

  // Dos productos distintos que solo difieren por cero inicial: coincidencia exacta SIEMPRE gana
  assert.equal(findByEquivalentBarcode(productos, (p) => p.codigoBarras, '0123456')?.id, 3);
  assert.equal(findByEquivalentBarcode(productos, (p) => p.codigoBarras, '123456')?.id, 4);
  // Código con doble cero ambiguo ('00123456') no colisiona falsamente cuando hay 2 candidatos distintos
  assert.equal(findByEquivalentBarcode(productos, (p) => p.codigoBarras, '00123456'), undefined);

  // lookupInBarcodeMap también resuelve equivalencias
  const map = new Map<string, string>([['049000042566', 'Refresco UPC-A 12']]);
  assert.equal(lookupInBarcodeMap(map, '0049000042566'), 'Refresco UPC-A 12');
});

test('4. Servidor Express en vivo: celular escanea EAN-13 de un producto registrado como UPC-A y responde found=true', async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  try {
    // Sincronizar producto registrado con UPC-A de 12 dígitos
    const syncRes = await fetch(`${baseUrl}/catalog-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            codigoBarras: '049000042566',
            nombre: 'Refresco Lata 355ml',
            precioVenta: 18,
            stockActual: 24,
            hasPhoto: false,
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);

    // El celular envía la variante EAN-13 con '0' al inicio
    const pushRes = await fetch(`${baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': COMPANION_TOKEN,
      },
      body: JSON.stringify({
        deviceId: 'MOB-CAM-1',
        deviceName: 'Celular Caja',
        code: '0049000042566',
        format: 'EAN_13',
        companionToken: COMPANION_TOKEN,
      }),
    });
    assert.equal(pushRes.status, 200);
    const ack = (await pushRes.json()) as { found: boolean; codigo: string; nombre: string };
    assert.equal(ack.found, true);
    assert.equal(ack.codigo, '049000042566');
    assert.equal(ack.nombre, 'Refresco Lata 355ml');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('5. Auditoría de código Web y Windows WPF: consenso de cámara, lookup equivalente y re-sincronización de catálogo', () => {
  const root = process.cwd();

  const mobileWeb = fs.readFileSync(path.join(root, 'src/components/MobileScannerPage.tsx'), 'utf8');
  assert.match(mobileWeb, /createCameraConsensusFilter/);

  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.match(appTsx, /findByEquivalentBarcode/);
  assert.match(appTsx, /syncCatalogToServer\(productosRef\.current\)/);

  const wpfScanner = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/Services/BarcodeScannerService.cs'),
    'utf8'
  );
  assert.match(wpfScanner, /BuscarProductoPorCodigoEquivalenteAsync/);

  const wpfWifi = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/Services/MobileWifiScannerService.cs'),
    'utf8'
  );
  assert.match(wpfWifi, /BuscarProductoPorCodigoEquivalenteAsync/);
  assert.match(wpfWifi, /confirmCameraFrame/);
  assert.match(wpfWifi, /isValidGtinCheckDigit/);

  const wpfPosVm = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/ViewModels/PosViewModel.cs'),
    'utf8'
  );
  assert.match(wpfPosVm, /BuscarProductoPorCodigoEquivalenteAsync/);

  const wpfInvVm = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/ViewModels/InventarioViewModel.cs'),
    'utf8'
  );
  assert.match(wpfInvVm, /BuscarProductoPorCodigoEquivalenteAsync/);
});

test('6. Validación estricta de formato: rechaza números cortos/precios/texto y acepta códigos reales en Web, servidor y Windows WPF', async () => {
  const validCodes: Array<[string, string?]> = [
    ['7501055300075', 'EAN_13'],
    ['049000042566', 'UPC_A'],
    ['96385074', 'EAN_8'],
    ['007501055300075', 'BARCODE'],
    ['012345', 'UPC_E'],
    ['SKU-AB-123', 'CODE_128'],
    ['ABC12345', 'CODE_39'],
    ['PROD/2026-01', 'QR_CODE'],
  ];
  for (const [code, fmt] of validCodes) {
    assert.equal(validateBarcodeFormat(code, fmt).valid, true, `Debió aceptar '${code}' (${fmt})`);
  }

  const invalidCodes: Array<[string, string?]> = [
    ['1', 'BARCODE'],
    ['12', 'BARCODE'],
    ['50', 'BARCODE'],
    ['100', 'BARCODE'],
    ['12345', 'BARCODE'],
    ['12.50', 'BARCODE'],
    ['$50.00', 'BARCODE'],
    ['hola mundo', 'BARCODE'],
    ['café-123', 'BARCODE'],
    ['7501055300074', 'EAN_13'],
  ];
  for (const [code, fmt] of invalidCodes) {
    assert.equal(validateBarcodeFormat(code, fmt).valid, false, `Debió rechazar '${code}' (${fmt})`);
  }

  // Hub físico/Bluetooth rechaza ráfagas cortas y precios
  const hub = new UniversalScannerHub({ duplicateWaitMs: 0 });
  assert.equal(
    hub.receiveExternalCode({
      rawCode: '50',
      deviceId: 'USB-1',
      deviceName: 'Test USB',
      deviceType: 'usb-hid',
      connectionMethod: 'USB HID',
    }).accepted,
    false
  );
  assert.equal(
    hub.receiveExternalCode({
      rawCode: '7501055300075',
      deviceId: 'USB-1',
      deviceName: 'Test USB',
      deviceType: 'usb-hid',
      connectionMethod: 'USB HID',
      format: 'EAN_13',
    }).accepted,
    true
  );

  // Servidor /api/scanner/push devuelve 400 para números cortos / texto inválido y 200 para código real
  const app = express();
  app.use(express.json());
  app.use('/api/scanner', createScannerRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  try {
    const badRes = await fetch(`${baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': COMPANION_TOKEN,
      },
      body: JSON.stringify({ deviceId: 'A1', deviceName: 'Android', code: '123', format: 'BARCODE' }),
    });
    assert.equal(badRes.status, 400);
    const badJson = (await badRes.json()) as { accepted: boolean };
    assert.equal(badJson.accepted, false);

    const goodRes = await fetch(`${baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': COMPANION_TOKEN,
      },
      body: JSON.stringify({ deviceId: 'A1', deviceName: 'Android', code: '7501055300075', format: 'EAN_13' }),
    });
    assert.equal(goodRes.status, 200);
    const goodJson = (await goodRes.json()) as { accepted: boolean };
    assert.equal(goodJson.accepted, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Auditoría C# Windows WPF
  const root = process.cwd();
  const wpfScanner = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/Services/BarcodeScannerService.cs'),
    'utf8'
  );
  assert.match(wpfScanner, /public static bool EsCodigoBarrasValido\(/);
  assert.match(wpfScanner, /!EsCodigoBarrasValido\(codigoLimpio, formato, out string motivoInvalido\)/);

  const wpfWifi = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/Services/MobileWifiScannerService.cs'),
    'utf8'
  );
  assert.match(wpfWifi, /BarcodeScannerService\.EsCodigoBarrasValido\(cleanCode, format/);
  assert.match(wpfWifi, /function isValidBarcodeClient\(/);
});
