import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createScannerRouter } from '../scannerServer';
import { UniversalScannerHub } from '../src/services/universalScannerHub';
import { ScanReading } from '../src/types/scanner';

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
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('1. Escáner USB HID: ráfaga rápida, terminadores configurables y conservación de ceros iniciales', async () => {
  const hub = new UniversalScannerHub({ terminator: 'enter', duplicateWaitMs: 350 });
  const received: ScanReading[] = [];
  hub.setScanHandler((r) => {
    received.push(r);
  });

  const codeWithLeadingZeros = '007501055300075';
  for (const ch of codeWithLeadingZeros) {
    hub.feedHidKey({
      deviceId: 'USB-HID-01',
      deviceName: 'Zebra DS2208 USB',
      isBluetooth: false,
      key: ch,
      deltaMs: 12,
    });
  }

  // Como está configurado en 'enter', Tab no debe disparar lectura
  const tabAttempt = hub.feedHidKey({
    deviceId: 'USB-HID-01',
    deviceName: 'Zebra DS2208 USB',
    isBluetooth: false,
    key: 'Tab',
    deltaMs: 15,
  });
  assert.equal(tabAttempt.accepted, false);

  // Volvemos a enviar el código terminado en Enter
  for (const ch of codeWithLeadingZeros) {
    hub.feedHidKey({
      deviceId: 'USB-HID-01',
      deviceName: 'Zebra DS2208 USB',
      isBluetooth: false,
      key: ch,
      deltaMs: 10,
    });
  }
  const enterResult = hub.feedHidKey({
    deviceId: 'USB-HID-01',
    deviceName: 'Zebra DS2208 USB',
    isBluetooth: false,
    key: 'Enter',
    deltaMs: 10,
  });

  assert.equal(enterResult.accepted, true);
  await hub.waitForIdle();
  assert.equal(received.length, 1);
  assert.equal(received[0].code, '007501055300075');
  assert.equal(received[0].deviceType, 'usb-hid');
});

test('2. Escáner Bluetooth HID y Bluetooth SPP (paquetes fragmentados sin perder dígitos)', async () => {
  const hub = new UniversalScannerHub({ terminator: 'enter-or-tab', duplicateWaitMs: 250 });
  const received: ScanReading[] = [];
  hub.setScanHandler((r) => {
    received.push(r);
  });

  // Bluetooth HID
  for (const ch of '7501001122334') {
    hub.feedHidKey({
      deviceId: 'BTH-HID-01',
      deviceName: 'Eyoyo EY-015 Bluetooth',
      isBluetooth: true,
      key: ch,
      deltaMs: 18,
    });
  }
  const btHidRes = hub.feedHidKey({
    deviceId: 'BTH-HID-01',
    deviceName: 'Eyoyo EY-015 Bluetooth',
    isBluetooth: true,
    key: 'Enter',
    deltaMs: 18,
  });
  assert.equal(btHidRes.accepted, true);

  // Bluetooth SPP llegando en 3 paquetes fragmentados por puerto serie virtual COM
  const p1 = hub.feedSerialChunk({
    deviceId: 'COM5',
    deviceName: 'Honeywell Voyager BT (COM5)',
    isBluetooth: true,
    chunk: '0049',
  });
  assert.equal(p1.length, 0);

  const p2 = hub.feedSerialChunk({
    deviceId: 'COM5',
    deviceName: 'Honeywell Voyager BT (COM5)',
    isBluetooth: true,
    chunk: '009876',
  });
  assert.equal(p2.length, 0);

  const p3 = hub.feedSerialChunk({
    deviceId: 'COM5',
    deviceName: 'Honeywell Voyager BT (COM5)',
    isBluetooth: true,
    chunk: '54\r\n',
  });
  assert.equal(p3.length, 1);

  await hub.waitForIdle();
  assert.equal(received.length, 2);
  assert.equal(received[0].deviceType, 'bluetooth-hid');
  assert.equal(received[1].deviceType, 'bluetooth-spp');
  assert.equal(received[1].code, '004900987654');
});

test('3 y 6. Teléfono Android por Wi-Fi (registro, push HTTP, evento SSE en tiempo real y código inexistente)', async () => {
  const srv = await startTestServer();
  const hub = new UniversalScannerHub();
  const dispatched: Array<{ code: string; deviceId: string; found: boolean }> = [];
  const localCatalog = new Map<string, { nombre: string }>([
    ['007501055300075', { nombre: 'Agua Mineral 600ml' }],
  ]);

  hub.setScanHandler((r) => {
    dispatched.push({
      code: r.code,
      deviceId: r.deviceId,
      found: localCatalog.has(r.code),
    });
  });

  const abortCtrl = new AbortController();
  const sseEvents: Array<{ code: string; deviceId: string }> = [];

  try {
    // Sincronizar catálogo con el servidor LAN
    const syncRes = await fetch(`${srv.baseUrl}/catalog-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            codigoBarras: '007501055300075',
            nombre: 'Agua Mineral 600ml',
            precioVenta: 18,
            stockActual: 24,
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);

    // Abrir flujo SSE real
    const sseRes = await fetch(`${srv.baseUrl}/events`, { signal: abortCtrl.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    const readSseUntilScanCount = async (expectedCount: number) => {
      let raw = '';
      const deadline = Date.now() + 3000;
      while (sseEvents.length < expectedCount && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        const blocks = raw.split('\n\n');
        raw = blocks.pop() ?? '';
        for (const block of blocks) {
          if (block.includes('event: scan')) {
            const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (dataLine) {
              const parsed = JSON.parse(dataLine.slice(6)) as {
                code: string;
                deviceId: string;
                deviceName: string;
                connectionMethod: string;
                format: string;
              };
              sseEvents.push({ code: parsed.code, deviceId: parsed.deviceId });
              hub.receiveExternalCode({
                rawCode: parsed.code,
                deviceId: parsed.deviceId,
                deviceName: parsed.deviceName,
                deviceType: 'android-wifi',
                connectionMethod: parsed.connectionMethod,
                format: parsed.format,
              });
            }
          }
        }
      }
    };

    // Registrar teléfono Android
    const regRes = await fetch(`${srv.baseUrl}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAJA-01',
        deviceName: 'Samsung Galaxy A54',
      }),
    });
    assert.equal(regRes.status, 200);

    // Prueba 3: Enviar código existente con ceros iniciales
    const pushFoundRes = await fetch(`${srv.baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAJA-01',
        deviceName: 'Samsung Galaxy A54',
        code: '007501055300075',
        format: 'EAN_13',
      }),
    });
    const foundBody = (await pushFoundRes.json()) as {
      accepted: boolean;
      found: boolean;
      codigo: string;
      nombre: string;
    };
    assert.equal(foundBody.accepted, true);
    assert.equal(foundBody.found, true);
    assert.equal(foundBody.codigo, '007501055300075');
    assert.equal(foundBody.nombre, 'Agua Mineral 600ml');

    // Prueba 6: Enviar código inexistente en BD
    const pushMissingRes = await fetch(`${srv.baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-CAJA-01',
        deviceName: 'Samsung Galaxy A54',
        code: '9990008887771',
        format: 'CODE_128',
      }),
    });
    const missingBody = (await pushMissingRes.json()) as {
      accepted: boolean;
      found: boolean;
      codigo: string;
    };
    assert.equal(missingBody.accepted, true);
    assert.equal(missingBody.found, false);
    assert.equal(missingBody.codigo, '9990008887771');

    await readSseUntilScanCount(2);
    await hub.waitForIdle();

    assert.equal(sseEvents.length, 2);
    assert.deepEqual(dispatched, [
      { code: '007501055300075', deviceId: 'ANDROID-CAJA-01', found: true },
      { code: '9990008887771', deviceId: 'ANDROID-CAJA-01', found: false },
    ]);
  } finally {
    abortCtrl.abort();
    await srv.close();
  }
});

test('4. Lecturas consecutivas del mismo producto (anti-duplicado accidental y repetición intencional)', async () => {
  const hub = new UniversalScannerHub({ duplicateWaitMs: 350 });
  const received: string[] = [];
  hub.setScanHandler((r) => {
    received.push(r.code);
  });

  // 1ra lectura en t=1000
  const r1 = hub.receiveExternalCode({
    rawCode: '7501055300075',
    deviceId: 'USB-1',
    deviceName: 'Escáner Caja',
    deviceType: 'usb-hid',
    connectionMethod: 'USB HID',
    nowMs: 1000,
  });
  assert.equal(r1.accepted, true);

  // 2da lectura accidental a los 120ms (< 350ms): debe bloquearse
  const r2 = hub.receiveExternalCode({
    rawCode: '7501055300075',
    deviceId: 'USB-1',
    deviceName: 'Escáner Caja',
    deviceType: 'usb-hid',
    connectionMethod: 'USB HID',
    nowMs: 1120,
  });
  assert.equal(r2.accepted, false);

  // 3ra lectura intencional después de la ventana en t=1450: debe aceptarse
  const r3 = hub.receiveExternalCode({
    rawCode: '7501055300075',
    deviceId: 'USB-1',
    deviceName: 'Escáner Caja',
    deviceType: 'usb-hid',
    connectionMethod: 'USB HID',
    nowMs: 1450,
  });
  assert.equal(r3.accepted, true);

  // Con espera configurada en 0 ms permite repetir de inmediato
  hub.updateConfig({ duplicateWaitMs: 0 });
  const r4 = hub.receiveExternalCode({
    rawCode: '7501055300075',
    deviceId: 'USB-1',
    deviceName: 'Escáner Caja',
    deviceType: 'usb-hid',
    connectionMethod: 'USB HID',
    nowMs: 1451,
  });
  assert.equal(r4.accepted, true);

  await hub.waitForIdle();
  assert.equal(received.length, 3);
  assert.ok(hub.getLogs().some((l) => l.message.includes('duplicada bloqueada')));
});

test('5. Lecturas rápidas de 10 productos diferentes sin pérdida de dígitos ni omisiones', async () => {
  const hub = new UniversalScannerHub({ duplicateWaitMs: 350 });
  const received: string[] = [];
  hub.setScanHandler(async (r) => {
    await new Promise((resolve) => setTimeout(resolve, 4));
    received.push(r.code);
  });

  const codes = Array.from({ length: 10 }, (_, idx) => `008900000${idx}`);
  codes.forEach((code, idx) => {
    const res = hub.receiveExternalCode({
      rawCode: code,
      deviceId: 'USB-FAST',
      deviceName: 'Lector 2D Alta Velocidad',
      deviceType: 'usb-hid',
      connectionMethod: 'USB HID',
      nowMs: 2000 + idx * 5,
    });
    assert.equal(res.accepted, true);
  });

  await hub.waitForIdle();
  assert.deepEqual(received, codes);
});

test('7. Desconexión y reconexión de dispositivos (bloqueo seguro y reactivación)', async () => {
  const srv = await startTestServer();
  const hub = new UniversalScannerHub();

  try {
    await fetch(`${srv.baseUrl}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-BODEGA',
        deviceName: 'Pixel Bodega',
      }),
    });

    hub.upsertDevice({
      id: 'ANDROID-BODEGA',
      type: 'android-wifi',
      name: 'Pixel Bodega',
      connectionMethod: 'Wi-Fi LAN',
      status: 'Conectado',
      canToggleConnection: true,
      isRemote: true,
    });

    // Desconectar manualmente
    const disconnected = hub.toggleDeviceConnection('ANDROID-BODEGA');
    assert.equal(disconnected?.status, 'Desconectado');
    await fetch(`${srv.baseUrl}/disconnect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({ deviceId: 'ANDROID-BODEGA' }),
    });

    // Intentar enviar lectura mientras está desconectado -> rechazado en server y en hub
    const blockedHttp = await fetch(`${srv.baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-BODEGA',
        deviceName: 'Pixel Bodega',
        code: '7501055300075',
      }),
    });
    assert.equal(blockedHttp.status, 403);

    const blockedHub = hub.receiveExternalCode({
      rawCode: '7501055300075',
      deviceId: 'ANDROID-BODEGA',
      deviceName: 'Pixel Bodega',
      deviceType: 'android-wifi',
      connectionMethod: 'Wi-Fi LAN',
    });
    assert.equal(blockedHub.accepted, false);

    // Reconectar
    const reconnected = hub.toggleDeviceConnection('ANDROID-BODEGA');
    assert.equal(reconnected?.status, 'Esperando conexión');
    await fetch(`${srv.baseUrl}/reconnect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({ deviceId: 'ANDROID-BODEGA' }),
    });

    const resumedHttp = await fetch(`${srv.baseUrl}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-BODEGA',
        deviceName: 'Pixel Bodega',
        code: '7501055300075',
      }),
    });
    assert.equal(resumedHttp.status, 200);

    const resumedHub = hub.receiveExternalCode({
      rawCode: '7501055300075',
      deviceId: 'ANDROID-BODEGA',
      deviceName: 'Pixel Bodega',
      deviceType: 'android-wifi',
      connectionMethod: 'Wi-Fi LAN',
    });
    assert.equal(resumedHub.accepted, true);
    assert.equal(
      hub.getDevices().find((d) => d.id === 'ANDROID-BODEGA')?.status,
      'Conectado'
    );
  } finally {
    await srv.close();
  }
});

test('8. Varios dispositivos enviando lecturas al mismo tiempo (USB + Bluetooth + 2 Android Wi-Fi en paralelo)', async () => {
  const srv = await startTestServer();
  const hub = new UniversalScannerHub({ duplicateWaitMs: 350 });
  const activeHandlers = { current: 0, maxObserved: 0 };
  const processed: Array<{ code: string; deviceId: string }> = [];

  hub.setScanHandler(async (r) => {
    activeHandlers.current += 1;
    activeHandlers.maxObserved = Math.max(
      activeHandlers.maxObserved,
      activeHandlers.current
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    processed.push({ code: r.code, deviceId: r.deviceId });
    activeHandlers.current -= 1;
  });

  try {
    await Promise.all([
      Promise.resolve(
        hub.receiveExternalCode({
          rawCode: '001122334455',
          deviceId: 'USB-CAJA-1',
          deviceName: 'Zebra USB',
          deviceType: 'usb-hid',
          connectionMethod: 'USB HID',
        })
      ),
      Promise.resolve(
        hub.receiveExternalCode({
          rawCode: '750100000001',
          deviceId: 'BT-PASILLO-1',
          deviceName: 'Netum Bluetooth',
          deviceType: 'bluetooth-hid',
          connectionMethod: 'Bluetooth HID',
        })
      ),
      fetch(`${srv.baseUrl}/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
        },
        body: JSON.stringify({
          deviceId: 'ANDROID-1',
          deviceName: 'Teléfono Pasillo A',
          code: '750200000002',
        }),
      }).then(async (res) => {
        const j = (await res.json()) as { codigo: string };
        hub.receiveExternalCode({
          rawCode: j.codigo,
          deviceId: 'ANDROID-1',
          deviceName: 'Teléfono Pasillo A',
          deviceType: 'android-wifi',
          connectionMethod: 'Wi-Fi LAN',
        });
      }),
      fetch(`${srv.baseUrl}/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
        },
        body: JSON.stringify({
          deviceId: 'ANDROID-2',
          deviceName: 'Teléfono Bodega B',
          code: '750300000003',
        }),
      }).then(async (res) => {
        const j = (await res.json()) as { codigo: string };
        hub.receiveExternalCode({
          rawCode: j.codigo,
          deviceId: 'ANDROID-2',
          deviceName: 'Teléfono Bodega B',
          deviceType: 'android-wifi',
          connectionMethod: 'Wi-Fi LAN',
        });
      }),
    ]);

    await hub.waitForIdle();

    // Ninguna ejecución concurrente debe solaparse sobre la cola FIFO
    assert.equal(activeHandlers.maxObserved, 1);
    assert.equal(processed.length, 4);
    assert.equal(hub.getDevices().length, 4);
    assert.equal(
      hub.getDevices().find((d) => d.id === 'ANDROID-1')?.lastCode,
      '750200000002'
    );
    assert.equal(
      hub.getDevices().find((d) => d.id === 'ANDROID-2')?.lastCode,
      '750300000003'
    );
  } finally {
    await srv.close();
  }
});

test('9. Fotografía desde celular Android (recepción, evento SSE en tiempo real, validación y bloqueo)', async () => {
  const srv = await startTestServer();
  const abortCtrl = new AbortController();
  const photoEvents: Array<{ imageDataUrl: string; barcode: string | null; fileName: string; deviceId: string }> = [];

  try {
    const sseRes = await fetch(`${srv.baseUrl}/events`, { signal: abortCtrl.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    const waitForPhotoEvent = async () => {
      let raw = '';
      const deadline = Date.now() + 3000;
      while (photoEvents.length < 1 && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        const blocks = raw.split('\n\n');
        raw = blocks.pop() ?? '';
        for (const block of blocks) {
          if (block.includes('event: photo')) {
            const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (dataLine) {
              const parsed = JSON.parse(dataLine.slice(6)) as {
                imageDataUrl: string;
                barcode: string | null;
                fileName: string;
                deviceId: string;
              };
              photoEvents.push(parsed);
            }
          }
        }
      }
    };

    // Imagen inválida debe rechazarse (400)
    const badRes = await fetch(`${srv.baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-FOTO-01',
        deviceName: 'Xiaomi Caja',
        imageDataUrl: 'texto-no-imagen',
      }),
    });
    assert.equal(badRes.status, 400);

    // Imagen válida se transmite por SSE a la PC
    const sampleDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//';
    const okRes = await fetch(`${srv.baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-FOTO-01',
        deviceName: 'Xiaomi Caja',
        barcode: '007501055300075',
        fileName: 'StockPro_007501055300075.jpg',
        imageDataUrl: sampleDataUrl,
      }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { accepted: boolean; fileName: string };
    assert.equal(okBody.accepted, true);
    assert.equal(okBody.fileName, 'StockPro_007501055300075.jpg');

    await waitForPhotoEvent();
    assert.equal(photoEvents.length, 1);
    assert.equal(photoEvents[0].imageDataUrl, sampleDataUrl);
    assert.equal(photoEvents[0].barcode, '007501055300075');

    // Dispositivo desconectado debe ser rechazado (403)
    await fetch(`${srv.baseUrl}/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'ANDROID-FOTO-01' }),
    });
    const blockedRes = await fetch(`${srv.baseUrl}/push-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026',
      },
      body: JSON.stringify({
        deviceId: 'ANDROID-FOTO-01',
        deviceName: 'Xiaomi Caja',
        imageDataUrl: sampleDataUrl,
      }),
    });
    assert.equal(blockedRes.status, 403);
  } finally {
    abortCtrl.abort();
    await srv.close();
  }
});

test('10. Información de red devuelve rutas Wi-Fi LAN y Red Bluetooth (PAN)', async () => {
  const srv = await startTestServer();
  try {
    const res = await fetch(`${srv.baseUrl}/network-info`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ips: string[];
      lanUrls: string[];
      bluetoothUrls: string[];
      originUrl: string;
      primaryUrl: string;
    };
    assert.ok(Array.isArray(body.ips));
    assert.ok(Array.isArray(body.lanUrls));
    assert.ok(Array.isArray(body.bluetoothUrls));
    assert.equal(typeof body.originUrl, 'string');
    assert.equal(typeof body.primaryUrl, 'string');
    assert.ok(body.primaryUrl.endsWith('/mobile-scanner'));
  } finally {
    await srv.close();
  }
});
