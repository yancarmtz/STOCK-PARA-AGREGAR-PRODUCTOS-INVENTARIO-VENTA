import express, { Router } from 'express';
import os from 'os';
import type { Response } from 'express';
import { lookupInBarcodeMap, validateBarcodeFormat } from './src/utils/barcodeMatch';

export interface CatalogLookupItem {
  codigoBarras: string;
  nombre: string;
  precioVenta: number;
  stockActual: number;
  hasPhoto?: boolean;
}

export interface RemoteAndroidDevice {
  deviceId: string;
  deviceName: string;
  ip: string;
  connected: boolean;
  blocked: boolean;
  lastCode: string | null;
  lastSeenAt: string;
  lastScanAt: string | null;
}

export interface ActiveBarcodeState {
  barcode: string;
  nombre: string;
  found: boolean;
  hasPhoto: boolean;
  photoRemoved?: boolean;
  source: string;
  updatedAt: string;
  requestPhoto?: boolean;
}

export interface DesktopPhotoContext {
  canAcceptPhoto: boolean;
  targetType: 'nuevo-modal' | 'inventario-form' | 'inventario-modal' | 'venta-rapida' | 'none';
  targetLabel: string;
  productId?: number | null;
  barcode: string;
  productName: string;
  hasPhoto: boolean;
  updatedAt: string;
}

function getLocalNetworkInfo(): { ips: string[]; bluetoothIps: string[] } {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  const bluetoothIps: string[] = [];
  for (const name of Object.keys(ifaces)) {
    const lowerName = name.toLowerCase();
    const isBluetoothIface =
      lowerName.includes('bluetooth') ||
      lowerName.includes('bth') ||
      lowerName.includes('pan');
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        ips.push(info.address);
        if (isBluetoothIface) {
          bluetoothIps.push(info.address);
        }
      }
    }
  }
  return {
    ips: Array.from(new Set(ips)),
    bluetoothIps: Array.from(new Set(bluetoothIps)),
  };
}

function normalizeBarcodeString(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\r' && ch !== '\n' && ch !== '\t' && raw.charCodeAt(i) >= 32) {
      out += ch;
    }
  }
  return out.trim();
}

export function createScannerRouter(): Router {
  const router = express.Router();
  const sseClients = new Set<Response>();
  const sseCountByDeviceId = new Map<string, number>();
  const remoteDevices = new Map<string, RemoteAndroidDevice>();
  const catalogIndex = new Map<string, CatalogLookupItem>();
  let activeBarcodeState: ActiveBarcodeState | null = null;
  let desktopPhotoContext: DesktopPhotoContext = {
    canAcceptPhoto: false,
    targetType: 'none',
    targetLabel: '',
    productId: null,
    barcode: '',
    productName: '',
    hasPhoto: false,
    updatedAt: new Date().toISOString(),
  };
  const COMPANION_TOKEN = 'STOCKPRO_COMPANION_2026';
  const SERVER_BOOT_ID = `sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const MOBILE_STALE_TIMEOUT_MS = 40_000;

  const parseBeaconBody = (req: express.Request): Record<string, unknown> => {
    if (req.body && typeof req.body === 'object') {
      return req.body as Record<string, unknown>;
    }
    if (typeof req.body === 'string' && req.body.trim()) {
      try {
        const parsed = JSON.parse(req.body);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
      } catch {
        // ignore invalid json
      }
    }
    return {};
  };

  const verifyCompanionToken = (req: express.Request, parsedBody?: Record<string, unknown>): boolean => {
    const headerToken = req.headers['x-stockpro-companion-token'];
    const bodyObj = parsedBody ?? parseBeaconBody(req);
    const bodyToken = bodyObj.companionToken;
    return headerToken === COMPANION_TOKEN || bodyToken === COMPANION_TOKEN;
  };

  const broadcastSse = (event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const pruneStaleMobileDevices = (broadcastIfChanged = true): boolean => {
    const now = Date.now();
    let changed = false;
    for (const [devId, dev] of remoteDevices.entries()) {
      if (!dev.connected || dev.blocked) continue;
      if ((sseCountByDeviceId.get(devId) ?? 0) > 0) continue;
      const seenMs = Date.parse(dev.lastSeenAt);
      if (Number.isFinite(seenMs) && now - seenMs > MOBILE_STALE_TIMEOUT_MS) {
        remoteDevices.set(devId, {
          ...dev,
          connected: false,
        });
        changed = true;
      }
    }
    if (changed && broadcastIfChanged) {
      broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
    }
    return changed;
  };

  const staleSweepTimer = setInterval(() => {
    pruneStaleMobileDevices(true);
  }, 15_000);
  staleSweepTimer.unref?.();

  router.get('/network-info', (req, res) => {
    const { ips, bluetoothIps } = getLocalNetworkInfo();
    const port = req.socket?.localPort || 3000;
    const protoHeader = req.headers['x-forwarded-proto'];
    const protocol =
      typeof protoHeader === 'string'
        ? protoHeader.split(',')[0].trim()
        : req.protocol || 'http';
    const hostHeader = req.get('host') || `localhost:${port}`;
    const lanUrls = ips.map((ip) => `http://${ip}:${port}/mobile-scanner`);
    const bluetoothUrls = bluetoothIps.map((ip) => `http://${ip}:${port}/mobile-scanner`);
    const originUrl = `${protocol}://${hostHeader}/mobile-scanner`;

    const isPublicHost =
      hostHeader.includes('.run.app') ||
      hostHeader.includes('.aistudio') ||
      (!hostHeader.includes('localhost') &&
        !hostHeader.includes('127.0.0.1') &&
        !/^\d+\.\d+\.\d+\.\d+/.test(hostHeader));

    const primaryUrl = isPublicHost ? originUrl : (lanUrls[0] || originUrl);

    res.json({
      ips,
      lanUrls,
      bluetoothUrls,
      originUrl,
      primaryUrl,
    });
  });

  router.get('/devices', (_req, res) => {
    pruneStaleMobileDevices(false);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      devices: Array.from(remoteDevices.values()),
    });
  });

  router.post('/catalog-sync', (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    catalogIndex.clear();
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const code = normalizeBarcodeString(item?.codigoBarras);
      if (!code) continue;
      catalogIndex.set(code.toLowerCase(), {
        codigoBarras: code,
        nombre: String(item.nombre || ''),
        precioVenta: Number(item.precioVenta || 0),
        stockActual: Number(item.stockActual || 0),
        hasPhoto: Boolean(item.hasPhoto),
      });
    }
    res.json({ ok: true, count: catalogIndex.size });
  });

  router.get('/photo-context', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ ok: true, context: desktopPhotoContext });
  });

  router.post('/photo-context', (req, res) => {
    const validTargets = new Set([
      'nuevo-modal',
      'inventario-form',
      'inventario-modal',
      'venta-rapida',
      'none',
    ]);
    const rawTarget = String(req.body?.targetType || 'none');
    const targetType = (
      validTargets.has(rawTarget) ? rawTarget : 'none'
    ) as DesktopPhotoContext['targetType'];

    desktopPhotoContext = {
      canAcceptPhoto: Boolean(req.body?.canAcceptPhoto) && targetType !== 'none',
      targetType,
      targetLabel: typeof req.body?.targetLabel === 'string' ? req.body.targetLabel.trim() : '',
      productId: typeof req.body?.productId === 'number' ? req.body.productId : null,
      barcode: normalizeBarcodeString(req.body?.barcode || ''),
      productName: typeof req.body?.productName === 'string' ? req.body.productName.trim() : '',
      hasPhoto: Boolean(req.body?.hasPhoto),
      updatedAt: new Date().toISOString(),
    };
    broadcastSse('desktop-photo-ctx', desktopPhotoContext);
    res.json({ ok: true, context: desktopPhotoContext });
  });

  router.post('/active-barcode', (req, res) => {
    const barcode = normalizeBarcodeString(req.body?.barcode || '');
    const source = String(req.body?.source || 'PC').trim() || 'PC';
    const requestPhoto = Boolean(req.body?.requestPhoto);
    const photoRemoved = Boolean(req.body?.photoRemoved);
    const nowIso = new Date().toISOString();

    if (!barcode) {
      if (photoRemoved) {
        if (activeBarcodeState) {
          activeBarcodeState = {
            ...activeBarcodeState,
            hasPhoto: false,
            photoRemoved: true,
            source,
            updatedAt: nowIso,
            requestPhoto: false,
          };
          broadcastSse('active-barcode', activeBarcodeState);
        } else {
          broadcastSse('active-barcode', {
            barcode: '',
            nombre: '',
            found: false,
            hasPhoto: false,
            photoRemoved: true,
            source,
            updatedAt: nowIso,
          });
        }
        res.json({ ok: true, activeBarcode: activeBarcodeState });
        return;
      }

      if (requestPhoto) {
        const reqPayload: ActiveBarcodeState = {
          barcode: '',
          nombre: typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '',
          found: false,
          hasPhoto: Boolean(req.body?.hasPhoto),
          source,
          updatedAt: nowIso,
          requestPhoto: true,
        };
        broadcastSse('photo-request', reqPayload);
        res.json({ ok: true, activeBarcode: reqPayload });
        return;
      }

      activeBarcodeState = null;
      broadcastSse('active-barcode', {
        barcode: '',
        nombre: '',
        found: false,
        hasPhoto: false,
        source,
        updatedAt: nowIso,
      });
      res.json({ ok: true, activeBarcode: null });
      return;
    }

    const match = lookupInBarcodeMap(catalogIndex, barcode);
    const resolvedHasPhoto = photoRemoved
      ? false
      : typeof req.body?.hasPhoto === 'boolean'
        ? req.body.hasPhoto
        : Boolean(match?.hasPhoto);
    if (match && photoRemoved) {
      match.hasPhoto = false;
    }
    activeBarcodeState = {
      barcode: match?.codigoBarras || barcode,
      nombre:
        typeof req.body?.nombre === 'string' && req.body.nombre.trim()
          ? req.body.nombre.trim()
          : (match?.nombre || ''),
      found: typeof req.body?.found === 'boolean' ? req.body.found : Boolean(match),
      hasPhoto: resolvedHasPhoto,
      photoRemoved,
      source,
      updatedAt: nowIso,
      requestPhoto,
    };
    broadcastSse('active-barcode', activeBarcodeState);
    if (requestPhoto) {
      broadcastSse('photo-request', activeBarcodeState);
    }
    res.json({ ok: true, activeBarcode: activeBarcodeState });
  });

  router.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const mobileDeviceId =
      typeof req.query.deviceId === 'string' ? req.query.deviceId.trim() : '';

    sseClients.add(res);
    if (mobileDeviceId) {
      sseCountByDeviceId.set(mobileDeviceId, (sseCountByDeviceId.get(mobileDeviceId) ?? 0) + 1);
      const existing = remoteDevices.get(mobileDeviceId);
      if (existing && !existing.blocked && !existing.connected) {
        remoteDevices.set(mobileDeviceId, {
          ...existing,
          connected: true,
          lastSeenAt: new Date().toISOString(),
        });
        broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
      }
    }

    pruneStaleMobileDevices(false);
    res.write(
      `event: server-version\ndata: ${JSON.stringify({ buildId: SERVER_BOOT_ID, scannerUiVersion: '2026-12-16-inapp-cam-v2' })}\n\n`
    );
    res.write(
      `event: devices\ndata: ${JSON.stringify({ devices: Array.from(remoteDevices.values()) })}\n\n`
    );
    res.write(
      `event: desktop-photo-ctx\ndata: ${JSON.stringify(desktopPhotoContext)}\n\n`
    );
    if (activeBarcodeState) {
      res.write(
        `event: active-barcode\ndata: ${JSON.stringify(activeBarcodeState)}\n\n`
      );
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
      if (mobileDeviceId) {
        const nextCount = Math.max(0, (sseCountByDeviceId.get(mobileDeviceId) ?? 1) - 1);
        if (nextCount === 0) {
          sseCountByDeviceId.delete(mobileDeviceId);
          const existing = remoteDevices.get(mobileDeviceId);
          if (existing && existing.connected) {
            remoteDevices.set(mobileDeviceId, {
              ...existing,
              connected: false,
              lastSeenAt: new Date().toISOString(),
            });
            broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
          }
        } else {
          sseCountByDeviceId.set(mobileDeviceId, nextCount);
        }
      }
    });
  });

  router.post('/register', (req, res) => {
    if (!verifyCompanionToken(req)) {
      res.status(401).json({
        ok: false,
        message: 'Acceso denegado: Se requiere la app oficial StockPro Mobile Scanner con el token de emparejamiento válido.',
      });
      return;
    }
    const deviceId = String(req.body?.deviceId || '').trim() || `ANDROID-${Date.now()}`;
    const deviceName = String(req.body?.deviceName || '').trim() || 'Teléfono Android';
    const ip =
      String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'LAN')
        .replace('::ffff:', '')
        .split(',')[0]
        .trim();

    const existing = remoteDevices.get(deviceId);
    const blocked = existing?.blocked ?? false;
    const nowIso = new Date().toISOString();

    const updated: RemoteAndroidDevice = {
      deviceId,
      deviceName,
      ip,
      connected: !blocked,
      blocked,
      lastCode: existing?.lastCode ?? null,
      lastSeenAt: nowIso,
      lastScanAt: existing?.lastScanAt ?? null,
    };
    remoteDevices.set(deviceId, updated);
    broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });

    if (blocked) {
      res.status(403).json({
        ok: false,
        blocked: true,
        device: updated,
        message: 'Este teléfono fue desconectado desde la consola.',
      });
      return;
    }

    res.json({ ok: true, blocked: false, device: updated, buildId: SERVER_BOOT_ID });
  });

  router.post('/unregister', express.text({ type: 'text/plain' }), (req, res) => {
    const body = parseBeaconBody(req);
    if (!verifyCompanionToken(req, body)) {
      res.status(401).json({ ok: false });
      return;
    }
    const deviceId = String(body.deviceId || '').trim();
    if (deviceId && remoteDevices.has(deviceId)) {
      sseCountByDeviceId.delete(deviceId);
      const existing = remoteDevices.get(deviceId)!;
      remoteDevices.set(deviceId, {
        ...existing,
        connected: false,
        lastSeenAt: new Date().toISOString(),
      });
      broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
    }
    res.json({ ok: true });
  });

  router.post('/push', (req, res) => {
    if (!verifyCompanionToken(req)) {
      res.status(401).json({
        accepted: false,
        message: 'Acceso denegado: Se requiere la app oficial StockPro Mobile Scanner con el token de emparejamiento válido.',
      });
      return;
    }
    const rawCode = req.body?.code;
    const code = normalizeBarcodeString(rawCode);
    const deviceId = String(req.body?.deviceId || '').trim() || 'ANDROID-REMOTE';
    const deviceName = String(req.body?.deviceName || '').trim() || 'Teléfono Android Wi-Fi';
    const format = String(req.body?.format || 'BARCODE').toUpperCase();
    const ip =
      String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'LAN')
        .replace('::ffff:', '')
        .split(',')[0]
        .trim();

    const existing = remoteDevices.get(deviceId);
    if (existing?.blocked) {
      res.status(403).json({
        accepted: false,
        blocked: true,
        found: false,
        codigo: code,
        message: 'Teléfono desconectado manualmente.',
      });
      return;
    }

    if (!code) {
      res.status(400).json({
        accepted: false,
        blocked: false,
        found: false,
        codigo: '',
        message: 'Código de barras vacío o inválido.',
      });
      return;
    }

    const validation = validateBarcodeFormat(code, format);
    if (!validation.valid) {
      res.status(400).json({
        accepted: false,
        blocked: false,
        found: false,
        codigo: code,
        message: `Lectura rechazada: '${code}' no es un código de barras válido (${validation.reason}).`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const updated: RemoteAndroidDevice = {
      deviceId,
      deviceName,
      ip,
      connected: true,
      blocked: false,
      lastCode: code,
      lastSeenAt: nowIso,
      lastScanAt: nowIso,
    };
    remoteDevices.set(deviceId, updated);

    broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
    broadcastSse('scan', {
      code,
      deviceId,
      deviceName,
      connectionMethod: `Wi-Fi LAN (${ip})`,
      format,
      timestamp: nowIso,
    });

    const match = lookupInBarcodeMap(catalogIndex, code);
    activeBarcodeState = {
      barcode: match?.codigoBarras || code,
      nombre: match?.nombre || '',
      found: Boolean(match),
      hasPhoto: Boolean(match?.hasPhoto),
      source: deviceName,
      updatedAt: nowIso,
    };
    broadcastSse('active-barcode', activeBarcodeState);

    if (match) {
      res.json({
        accepted: true,
        blocked: false,
        found: true,
        codigo: match.codigoBarras,
        nombre: match.nombre,
        precioVenta: match.precioVenta,
        stockActual: match.stockActual,
        hasPhoto: Boolean(match.hasPhoto),
        message: `El código ${match.codigoBarras} ya fue dado de alta: "${match.nombre}" ($${match.precioVenta.toFixed(2)} MXN).`,
      });
      return;
    }

    res.json({
      accepted: true,
      blocked: false,
      found: false,
      codigo: code,
      nombre: '',
      precioVenta: 0,
      stockActual: 0,
      hasPhoto: false,
      message: `Código ${code} enviado al inventario.`,
    });
  });

  router.post('/push-photo', (req, res) => {
    if (!verifyCompanionToken(req)) {
      res.status(401).json({
        accepted: false,
        message: 'Acceso denegado: Se requiere la app oficial StockPro Mobile Scanner con el token de emparejamiento válido.',
      });
      return;
    }
    const imageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    const barcode = normalizeBarcodeString(req.body?.barcode || '');
    const fileName = String(req.body?.fileName || `StockPro_${barcode || 'producto'}_${Date.now()}.jpg`).trim();
    const deviceId = String(req.body?.deviceId || '').trim() || 'ANDROID-REMOTE';
    const deviceName = String(req.body?.deviceName || '').trim() || 'Teléfono Android Wi-Fi';
    const ip =
      String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'LAN')
        .replace('::ffff:', '')
        .split(',')[0]
        .trim();

    const existing = remoteDevices.get(deviceId);
    if (existing?.blocked) {
      res.status(403).json({
        accepted: false,
        blocked: true,
        fileName: null,
        message: 'Teléfono desconectado manualmente.',
      });
      return;
    }

    if (!imageDataUrl.startsWith('data:image/') || imageDataUrl.length > 4_500_000) {
      res.status(400).json({
        accepted: false,
        blocked: false,
        fileName: null,
        message: 'Fotografía inválida o excede el límite de 4 MB.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const updated: RemoteAndroidDevice = {
      deviceId,
      deviceName,
      ip,
      connected: true,
      blocked: false,
      lastCode: barcode || existing?.lastCode || null,
      lastSeenAt: nowIso,
      lastScanAt: existing?.lastScanAt ?? null,
    };
    remoteDevices.set(deviceId, updated);

    broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
    broadcastSse('photo', {
      imageDataUrl,
      fileName,
      barcode: barcode || null,
      deviceId,
      deviceName,
      timestamp: nowIso,
    });

    res.json({
      accepted: true,
      blocked: false,
      fileName,
      canAcceptPhoto: desktopPhotoContext.canAcceptPhoto,
      targetLabel: desktopPhotoContext.targetLabel,
      message: 'Foto enviada a la PC para confirmación.',
    });
  });

  router.post('/disconnect', (req, res) => {
    const deviceId = String(req.body?.deviceId || '').trim();
    const existing = remoteDevices.get(deviceId);
    if (!existing) {
      res.status(404).json({ ok: false, message: 'Dispositivo remoto no encontrado.' });
      return;
    }
    const updated: RemoteAndroidDevice = {
      ...existing,
      connected: false,
      blocked: true,
    };
    remoteDevices.set(deviceId, updated);
    broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
    broadcastSse('disconnect', { deviceId });
    res.json({ ok: true, device: updated });
  });

  router.post('/reconnect', (req, res) => {
    const deviceId = String(req.body?.deviceId || '').trim();
    const existing = remoteDevices.get(deviceId);
    if (!existing) {
      res.status(404).json({ ok: false, message: 'Dispositivo remoto no encontrado.' });
      return;
    }
    const updated: RemoteAndroidDevice = {
      ...existing,
      connected: false,
      blocked: false,
      lastSeenAt: new Date().toISOString(),
    };
    remoteDevices.set(deviceId, updated);
    broadcastSse('devices', { devices: Array.from(remoteDevices.values()) });
    res.json({ ok: true, device: updated });
  });

  router.post('/ping', (req, res) => {
    const deviceId = String(req.body?.deviceId || '').trim();
    const message = String(req.body?.message || 'Ping de prueba desde StockPro');
    broadcastSse('ping', { deviceId, message, timestamp: new Date().toISOString() });
    res.json({ ok: true });
  });

  router.post('/stock-alert', (req, res) => {
    const validKinds = new Set(['out_of_stock', 'limit_exceeded', 'max_reached', 'low_stock']);
    const rawKind = String(req.body?.kind || 'low_stock');
    const kind = validKinds.has(rawKind) ? rawKind : 'low_stock';
    const severity = req.body?.severity === 'danger' ? 'danger' : 'warning';
    const title = String(req.body?.title || 'Aviso de stock').trim();
    const message = String(req.body?.message || '').trim();
    const productName = String(req.body?.productName || '').trim();
    const barcode = normalizeBarcodeString(req.body?.barcode || '');

    if (!message) {
      res.status(400).json({ ok: false, message: 'Mensaje de alerta vacío.' });
      return;
    }

    const payload = {
      kind,
      severity,
      title,
      message,
      productName,
      barcode,
      stockActual: Math.max(0, Number(req.body?.stockActual) || 0),
      stockMinimo: Math.max(0, Number(req.body?.stockMinimo) || 0),
      enCarrito: Math.max(0, Number(req.body?.enCarrito) || 0),
      stockRestante: Math.max(0, Number(req.body?.stockRestante) || 0),
      timestamp: typeof req.body?.timestamp === 'string' ? req.body.timestamp : new Date().toISOString(),
    };

    broadcastSse('stock-alert', payload);
    res.json({ ok: true, alert: payload });
  });

  return router;
}
