import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createScannerRouter } from '../scannerServer';
import {
  evaluateScannerDetection,
  isRemoteMobileActive,
  RemoteMobileDeviceLike,
} from '../src/services/scannerDetection';
import { UniversalScannerHub } from '../src/services/universalScannerHub';
import { ScannerDeviceInfo } from '../src/types/scanner';

const COMPANION_TOKEN = 'STOCKPRO_COMPANION_2026';

async function startTestServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/scanner', createScannerRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/scanner`;

  return {
    port: addr.port,
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function makePassiveHubDevices(): ScannerDeviceInfo[] {
  const hub = new UniversalScannerHub();
  return hub.getDevices();
}

test('1. Sin ningún escáner conectado: reporta NO SE ENCONTRÓ ESCÁNER CONECTADO', () => {
  const result = evaluateScannerDetection({
    hubDevices: [],
    webHidDevices: [],
    webUsbDevices: [],
    webSerialPorts: [],
    webBluetoothDevices: [],
    remoteMobileDevices: [],
  });

  assert.equal(result.hasConnectedScanner, false);
  assert.equal(result.counts.total, 0);
  assert.equal(result.activeScanners.length, 0);
  assert.equal(result.statusMessage, 'NO SE ENCONTRÓ ESCÁNER CONECTADO');
});

test('2. Receptor pasivo HID-UNIVERSAL sin lecturas y entrada manual POS-SCANNER NO generan falso positivo', () => {
  const passiveHub = makePassiveHubDevices();
  passiveHub.push({
    id: 'POS-SCANNER',
    name: 'Campo Escáner POS',
    type: 'usb-hid',
    connectionMethod: 'Teclado / Escáner POS',
    status: 'Conectado',
    lastCode: '7501055300075',
    lastScanAt: new Date().toISOString(),
    detail: 'Entrada manual desde teclado en POS',
    canToggleConnection: false,
  });

  const result = evaluateScannerDetection({
    hubDevices: passiveHub,
    remoteMobileDevices: [],
  });

  assert.equal(result.hasConnectedScanner, false);
  assert.equal(result.counts.total, 0);
  assert.equal(result.statusMessage, 'NO SE ENCONTRÓ ESCÁNER CONECTADO');
});

test('3. Escáner físico USB HID (WebHID, WebUSB y Hub usb-hid) se detecta y evita aviso erróneo', () => {
  const fromWebHid = evaluateScannerDetection({
    hubDevices: makePassiveHubDevices(),
    webHidDevices: [{ productName: 'Zebra DS2208 USB Scanner', vendorId: 0x05e0, productId: 0x1200 }],
  });
  assert.equal(fromWebHid.hasConnectedScanner, true);
  assert.equal(fromWebHid.counts.usb, 1);
  assert.equal(fromWebHid.counts.total, 1);

  const fromWebUsb = evaluateScannerDetection({
    hubDevices: makePassiveHubDevices(),
    webUsbDevices: [{ manufacturerName: 'Honeywell', productName: 'Voyager 1250g', vendorId: 0x0c2e, productId: 0x0b61 }],
  });
  assert.equal(fromWebUsb.hasConnectedScanner, true);
  assert.equal(fromWebUsb.counts.usb, 1);

  const fromHub = evaluateScannerDetection({
    hubDevices: [
      ...makePassiveHubDevices(),
      {
        id: 'USB-HID-1504-4608',
        name: 'Symbol LS2208',
        type: 'usb-hid',
        connectionMethod: 'USB HID',
        status: 'Conectado',
        lastCode: null,
        lastScanAt: null,
        detail: 'VID 05E0',
        canToggleConnection: true,
      },
    ],
  });
  assert.equal(fromHub.hasConnectedScanner, true);
  assert.equal(fromHub.counts.usb, 1);
});

test('4. Lector genérico teclado USB/Bluetooth (Keyboard Wedge) tras ráfaga rápida se detecta vía HID-UNIVERSAL activo', () => {
  const hub = new UniversalScannerHub();
  hub.receiveExternalCode({
    rawCode: '7501055300075',
    deviceId: 'HID-UNIVERSAL',
    deviceName: 'Escáner Físico HID (USB / Bluetooth)',
    deviceType: 'usb-hid',
    connectionMethod: 'Teclado HID (USB / Bluetooth)',
    bypassDuplicateWait: true,
  });

  const result = evaluateScannerDetection({
    hubDevices: hub.getDevices(),
  });

  assert.equal(result.hasConnectedScanner, true);
  assert.equal(result.counts.total, 1);
  assert.equal(result.counts.bluetooth + result.counts.hidActive, 1);
});

test('5. Escáner USB-COM / Puerto Serie (WebSerial y Hub usb-com) se detecta sin aviso erróneo', () => {
  const fromSerial = evaluateScannerDetection({
    hubDevices: makePassiveHubDevices(),
    webSerialPorts: [{ usbVendorId: 0x1a86, usbProductId: 0x7523 }],
  });
  assert.equal(fromSerial.hasConnectedScanner, true);
  assert.equal(fromSerial.counts.serial, 1);

  const fromHubCom = evaluateScannerDetection({
    hubDevices: [
      ...makePassiveHubDevices(),
      {
        id: 'COM-PORT-3',
        name: 'Lector Serie COM3',
        type: 'usb-com',
        connectionMethod: 'USB-COM (9600 bps)',
        status: 'Conectado',
        lastCode: null,
        lastScanAt: null,
        detail: 'CH340',
        canToggleConnection: true,
      },
    ],
  });
  assert.equal(fromHubCom.hasConnectedScanner, true);
  assert.equal(fromHubCom.counts.serial, 1);
});

test('6. Escáner Bluetooth HID y Bluetooth SPP (WebBluetooth, WebHID BT, WebSerial BT y Hub) se detectan correctamente', () => {
  const btWeb = evaluateScannerDetection({
    webBluetoothDevices: [{ id: 'bt-eyoyo-01', name: 'Eyoyo EY-015 Bluetooth', gatt: { connected: true } }],
  });
  assert.equal(btWeb.hasConnectedScanner, true);
  assert.equal(btWeb.counts.bluetooth, 1);

  const btHid = evaluateScannerDetection({
    webHidDevices: [{ productName: 'Netum Bluetooth Barcode Scanner', vendorId: 0x27dd, productId: 0x0002 }],
  });
  assert.equal(btHid.hasConnectedScanner, true);
  assert.equal(btHid.counts.bluetooth, 1);

  const btSerial = evaluateScannerDetection({
    webSerialPorts: [{ bluetoothServiceClassId: '00001101-0000-1000-8000-00805f9b34fb' }],
  });
  assert.equal(btSerial.hasConnectedScanner, true);
  assert.equal(btSerial.counts.bluetooth, 1);

  const btHub = evaluateScannerDetection({
    hubDevices: [
      {
        id: 'BT-SPP-COM5',
        name: 'Tera Pro Bluetooth SPP',
        type: 'bluetooth-spp',
        connectionMethod: 'Bluetooth SPP',
        status: 'Conectado',
        lastCode: null,
        lastScanAt: null,
        detail: 'COM5',
        canToggleConnection: true,
      },
    ],
  });
  assert.equal(btHub.hasConnectedScanner, true);
  assert.equal(btHub.counts.bluetooth, 1);
});

test('7. Deduplicación: un mismo lector reportado por WebHID, WebUSB y Hub no se duplica', () => {
  const result = evaluateScannerDetection({
    webHidDevices: [{ productName: 'Zebra DS2208', vendorId: 0x05e0, productId: 0x1200 }],
    webUsbDevices: [{ productName: 'Zebra DS2208', vendorId: 0x05e0, productId: 0x1200 }],
    hubDevices: [
      {
        id: `USB-HID-${0x05e0}-${0x1200}`,
        name: 'Zebra DS2208',
        type: 'usb-hid',
        connectionMethod: 'USB HID',
        status: 'Conectado',
        lastCode: null,
        lastScanAt: null,
        detail: 'VID 05E0',
        canToggleConnection: true,
      },
    ],
  });

  assert.equal(result.hasConnectedScanner, true);
  assert.equal(result.counts.usb, 1);
  assert.equal(result.counts.total, 1);
});

test('8. Servidor en vivo: Celular QR abierto evita error; al cerrarse con sendBeacon (text/plain o JSON) avisa sin escáner', async () => {
  const srv = await startTestServer();
  try {
    // 1) Registrar celular QR abierto
    const regResp = await fetch(`${srv.baseUrl}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': COMPANION_TOKEN,
      },
      body: JSON.stringify({
        deviceId: 'MOB-POS-01',
        deviceName: 'Samsung Caja 1',
        companionToken: COMPANION_TOKEN,
      }),
    });
    assert.equal(regResp.status, 200);

    // 2) Consultar /devices y evaluar detección -> debe detectar celular conectado
    const devResp1 = await fetch(`${srv.baseUrl}/devices`, { cache: 'no-store' });
    const data1 = (await devResp1.json()) as { devices: RemoteMobileDeviceLike[] };
    const eval1 = evaluateScannerDetection({
      hubDevices: makePassiveHubDevices(),
      remoteMobileDevices: data1.devices,
    });
    assert.equal(eval1.hasConnectedScanner, true);
    assert.equal(eval1.counts.wifiMobile, 1);

    // 3) Cerrar celular simulando sendBeacon como text/plain (caso real que antes fallaba con 401)
    const unregTextResp = await fetch(`${srv.baseUrl}/unregister`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ deviceId: 'MOB-POS-01', companionToken: COMPANION_TOKEN }),
    });
    assert.equal(unregTextResp.status, 200);

    const devResp2 = await fetch(`${srv.baseUrl}/devices`, { cache: 'no-store' });
    const data2 = (await devResp2.json()) as { devices: RemoteMobileDeviceLike[] };
    const eval2 = evaluateScannerDetection({
      hubDevices: makePassiveHubDevices(),
      remoteMobileDevices: data2.devices,
    });
    assert.equal(eval2.hasConnectedScanner, false);
    assert.equal(eval2.statusMessage, 'NO SE ENCONTRÓ ESCÁNER CONECTADO');

    // 4) Volver a abrir y cerrar con application/json (Blob sendBeacon)
    await fetch(`${srv.baseUrl}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'MOB-POS-01',
        deviceName: 'Samsung Caja 1',
        companionToken: COMPANION_TOKEN,
      }),
    });

    const unregJsonResp = await fetch(`${srv.baseUrl}/unregister`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'MOB-POS-01', companionToken: COMPANION_TOKEN }),
    });
    assert.equal(unregJsonResp.status, 200);

    const devResp3 = await fetch(`${srv.baseUrl}/devices`, { cache: 'no-store' });
    const data3 = (await devResp3.json()) as { devices: RemoteMobileDeviceLike[] };
    const eval3 = evaluateScannerDetection({
      hubDevices: makePassiveHubDevices(),
      remoteMobileDevices: data3.devices,
    });
    assert.equal(eval3.hasConnectedScanner, false);
  } finally {
    await srv.close();
  }
});

test('9. Servidor en vivo: si el celular cierra la pestaña abruptamente (corte SSE), se marca desconectado al instante', async () => {
  const srv = await startTestServer();
  try {
    await fetch(`${srv.baseUrl}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'MOB-SSE-99',
        deviceName: 'Motorola Ventas',
        companionToken: COMPANION_TOKEN,
      }),
    });

    // Abrir conexión SSE con ?deviceId=MOB-SSE-99 y cerrarla bruscamente
    await new Promise<void>((resolve, reject) => {
      const req = http.get(
        `http://127.0.0.1:${srv.port}/api/scanner/events?deviceId=MOB-SSE-99`,
        (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        }
      );
      req.on('error', (err) => {
        // ECONNRESET / aborted es esperado al destruir el socket
        if ((err as NodeJS.ErrnoException).code === 'ECONNRESET') {
          resolve();
        } else {
          reject(err);
        }
      });
    });

    // Esperar un breve tick para que Express procese req.on('close')
    await new Promise((r) => setTimeout(r, 60));

    const devResp = await fetch(`${srv.baseUrl}/devices`, { cache: 'no-store' });
    const data = (await devResp.json()) as { devices: RemoteMobileDeviceLike[] };
    const mob = data.devices.find((d) => d.deviceId === 'MOB-SSE-99');
    assert.ok(mob);
    assert.equal(mob.connected, false);

    const evaluation = evaluateScannerDetection({
      hubDevices: makePassiveHubDevices(),
      remoteMobileDevices: data.devices,
    });
    assert.equal(evaluation.hasConnectedScanner, false);
  } finally {
    await srv.close();
  }
});

test('10. Heartbeat caducado (>40s) y dispositivo bloqueado NO engañan al detector; si hay USB físico y celular se cierra, sigue conectado', () => {
  const now = Date.now();
  const stalePhone: RemoteMobileDeviceLike = {
    deviceId: 'MOB-STALE',
    deviceName: 'Celular Sin Señal',
    connected: true,
    blocked: false,
    lastSeenAt: new Date(now - 55_000).toISOString(),
  };
  assert.equal(isRemoteMobileActive(stalePhone, now, 40_000), false);

  const blockedPhone: RemoteMobileDeviceLike = {
    deviceId: 'MOB-BLOCKED',
    deviceName: 'Celular Bloqueado',
    connected: true,
    blocked: true,
    lastSeenAt: new Date(now).toISOString(),
  };
  assert.equal(isRemoteMobileActive(blockedPhone, now, 40_000), false);

  const onlyStaleOrBlocked = evaluateScannerDetection({
    hubDevices: makePassiveHubDevices(),
    remoteMobileDevices: [stalePhone, blockedPhone],
    nowMs: now,
  });
  assert.equal(onlyStaleOrBlocked.hasConnectedScanner, false);

  // Celular cerrado PERO hay escáner físico USB conectado -> NO debe marcar error
  const closedPhoneWithPhysicalUsb = evaluateScannerDetection({
    hubDevices: makePassiveHubDevices(),
    webHidDevices: [{ productName: 'Honeywell Voyager', vendorId: 0x0c2e, productId: 0x0901 }],
    remoteMobileDevices: [
      {
        deviceId: 'MOB-CLOSED',
        deviceName: 'Celular Cerrado',
        connected: false,
        blocked: false,
        lastSeenAt: new Date(now).toISOString(),
      },
    ],
    nowMs: now,
  });
  assert.equal(closedPhoneWithPhysicalUsb.hasConnectedScanner, true);
  assert.equal(closedPhoneWithPhysicalUsb.counts.usb, 1);
  assert.equal(closedPhoneWithPhysicalUsb.counts.wifiMobile, 0);
});

test('11. Combinación simultánea (USB + Bluetooth + COM + Celular QR) reporta conteos exactos', () => {
  const now = Date.now();
  const combo = evaluateScannerDetection({
    webHidDevices: [{ productName: 'Zebra DS2208', vendorId: 0x05e0, productId: 0x1200 }],
    webSerialPorts: [{ usbVendorId: 0x1a86, usbProductId: 0x7523 }],
    webBluetoothDevices: [{ id: 'bt-1', name: 'Inateck Bluetooth', gatt: { connected: true } }],
    remoteMobileDevices: [
      {
        deviceId: 'MOB-LIVE',
        deviceName: 'Android Caja',
        connected: true,
        blocked: false,
        lastSeenAt: new Date(now).toISOString(),
      },
    ],
    nowMs: now,
  });

  assert.equal(combo.hasConnectedScanner, true);
  assert.equal(combo.counts.usb, 1);
  assert.equal(combo.counts.serial, 1);
  assert.equal(combo.counts.bluetooth, 1);
  assert.equal(combo.counts.wifiMobile, 1);
  assert.equal(combo.counts.total, 4);
  assert.match(combo.statusMessage, /4 escáner\(es\) conectado\(s\)/);
});

test('12. Auditoría de código Web y Windows WPF: refresco silencioso al iniciar, modal solo al dar Detectar y QR POS solo escáner', () => {
  const root = process.cwd();

  const webDetector = fs.readFileSync(
    path.join(root, 'src/components/WindowsScannerDetector.tsx'),
    'utf8'
  );
  assert.match(webDetector, /refreshDetectedDevices\(false\)/, 'Debe refrescar en silencio al montar');
  assert.match(webDetector, /refreshDetectedDevices\(true\)/, 'Solo el botón Detectar debe abrir modal si no hay escáner');
  assert.match(webDetector, /evaluateScannerDetection/, 'Debe usar el evaluador unificado');
  assert.match(webDetector, /NO SE ENCONTRÓ ESCÁNER CONECTADO/);
  assert.match(webDetector, /Aceptar/);

  const webMobile = fs.readFileSync(
    path.join(root, 'src/components/MobileScannerPage.tsx'),
    'utf8'
  );
  assert.match(webMobile, /get\('mode'\) === 'pos'/);
  assert.match(webMobile, /\/api\/scanner\/events\?deviceId=/);
  assert.match(webMobile, /new Blob\(\[payload\],\s*\{\s*type:\s*'application\/json'\s*\}\)/);

  const webQr = fs.readFileSync(
    path.join(root, 'src/components/InlineMobileQrCard.tsx'),
    'utf8'
  );
  assert.match(webQr, /QR PARA USAR CELULAR COMO ESCANER/);
  assert.match(webQr, /mode=pos/);

  const wpfScanner = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/Services/BarcodeScannerService.cs'),
    'utf8'
  );
  assert.match(wpfScanner, /ResumenEscaneresConectados ObtenerResumenEscaneresConectados\(\)/);

  const wpfWifi = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/Services/MobileWifiScannerService.cs'),
    'utf8'
  );
  assert.match(wpfWifi, /\/api\/unregister/);
  assert.match(wpfWifi, /posScanOnly/);
  assert.match(wpfWifi, /EstadoDispositivoEscaneo\.Desconectado/);

  const wpfPosVm = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/ViewModels/PosViewModel.cs'),
    'utf8'
  );
  assert.match(wpfPosVm, /public void DetectarEscaneresSilencioso\(\)/);
  assert.match(wpfPosVm, /NO SE ENCONTRÓ ESCÁNER CONECTADO/);
  assert.match(wpfPosVm, /mode=pos/);

  const wpfPosXaml = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/Views/PosView.xaml'),
    'utf8'
  );
  assert.match(wpfPosXaml, /QR PARA USAR CELULAR COMO ESCANER/);

  const wpfMainVm = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/ViewModels/MainViewModel.cs'),
    'utf8'
  );
  assert.match(wpfMainVm, /PosVM\.DetectarEscaneresSilencioso\(\)/);

  const wpfApp = fs.readFileSync(
    path.join(root, 'StockProWindows/StockProWindows/App.xaml.cs'),
    'utf8'
  );
  assert.match(wpfApp, /mainVm\.PosVM\.DetectarEscaneresSilencioso\(\)/);
});
