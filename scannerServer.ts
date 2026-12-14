import express, { Router } from 'express';
import os from 'os';
import type { Response } from 'express';

export interface CatalogLookupItem {
  codigoBarras: string;
  nombre: string;
  precioVenta: number;
  stockActual: number;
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
  const remoteDevices = new Map<string, RemoteAndroidDevice>();
  const catalogIndex = new Map<string, CatalogLookupItem>();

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

  router.get('/network-info', (req, res) => {
    const { ips, bluetoothIps } = getLocalNetworkInfo();
    const port = req.socket?.localPort || 3000;
    const protocol = req.protocol || 'http';
    const hostHeader = req.get('host') || `localhost:${port}`;
    const lanUrls = ips.map((ip) => `http://${ip}:${port}/mobile-scanner`);
    const bluetoothUrls = bluetoothIps.map((ip) => `http://${ip}:${port}/mobile-scanner`);
    const originUrl = `${protocol}://${hostHeader}/mobile-scanner`;

    res.json({
      ips,
      lanUrls,
      bluetoothUrls,
      originUrl,
      primaryUrl: lanUrls[0] || originUrl,
    });
  });

  router.get('/devices', (_req, res) => {
    res.json({
      devices: Array.from(remoteDevices.values()),
    });
  });

  router.post('/catalog-sync', (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    catalogIndex.clear();
    for (const item of items) {
      const code = normalizeBarcodeString(item?.codigoBarras);
      if (!code) continue;
      catalogIndex.set(code, {
        codigoBarras: code,
        nombre: String(item.nombre || ''),
        precioVenta: Number(item.precioVenta || 0),
        stockActual: Number(item.stockActual || 0),
      });
    }
    res.json({ ok: true, count: catalogIndex.size });
  });

  router.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(
      `event: devices\ndata: ${JSON.stringify({ devices: Array.from(remoteDevices.values()) })}\n\n`
    );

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
    });
  });

  router.post('/register', (req, res) => {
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

    res.json({ ok: true, blocked: false, device: updated });
  });

  router.post('/push', (req, res) => {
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

    const match = catalogIndex.get(code);
    if (match) {
      res.json({
        accepted: true,
        blocked: false,
        found: true,
        codigo: code,
        nombre: match.nombre,
        precioVenta: match.precioVenta,
        stockActual: match.stockActual,
        message: `${match.nombre} ($${match.precioVenta.toFixed(2)} MXN)`,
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
      message: `Código ${code} enviado al inventario.`,
    });
  });

  router.post('/push-photo', (req, res) => {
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
      message: 'Foto guardada en celular y agregada automáticamente en la PC.',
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

  return router;
}
