import { ScannerDeviceInfo } from '../types/scanner';

export type DetectedScannerCategory =
  | 'usb'
  | 'bluetooth'
  | 'serial'
  | 'wifi-mobile'
  | 'hid-active';

export interface DetectedScannerSummary {
  id: string;
  name: string;
  category: DetectedScannerCategory;
  typeLabel: string;
  status: string;
}

export interface WebHidDeviceLike {
  productName?: string;
  vendorId: number;
  productId: number;
}

export interface WebSerialPortLike {
  usbVendorId?: number;
  usbProductId?: number;
  bluetoothServiceClassId?: string | number;
}

export interface WebUsbDeviceLike {
  productName?: string;
  manufacturerName?: string;
  vendorId: number;
  productId: number;
}

export interface WebBluetoothDeviceLike {
  id?: string;
  name?: string;
  gatt?: { connected?: boolean };
}

export interface RemoteMobileDeviceLike {
  deviceId: string;
  deviceName?: string;
  ip?: string;
  connected?: boolean;
  blocked?: boolean;
  lastSeenAt?: string;
}

export interface EvaluateScannerDetectionInput {
  hubDevices?: ScannerDeviceInfo[];
  webHidDevices?: WebHidDeviceLike[];
  webSerialPorts?: WebSerialPortLike[];
  webUsbDevices?: WebUsbDeviceLike[];
  webBluetoothDevices?: WebBluetoothDeviceLike[];
  remoteMobileDevices?: RemoteMobileDeviceLike[];
  nowMs?: number;
  staleMobileTimeoutMs?: number;
}

export interface ScannerDetectionResult {
  hasConnectedScanner: boolean;
  activeScanners: DetectedScannerSummary[];
  counts: {
    usb: number;
    bluetooth: number;
    serial: number;
    wifiMobile: number;
    hidActive: number;
    total: number;
  };
  statusMessage: string;
}

const DEFAULT_STALE_MOBILE_MS = 40_000;

function isBluetoothText(text?: string | null): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return (
    lower.includes('bluetooth') ||
    lower.includes('bth') ||
    lower.includes('bt-') ||
    lower.includes('bt ') ||
    lower.includes('ble')
  );
}

export function isRemoteMobileActive(
  dev: RemoteMobileDeviceLike,
  nowMs: number,
  staleMobileTimeoutMs: number
): boolean {
  if (!dev.connected || dev.blocked) return false;
  if (!dev.lastSeenAt) return true;
  const seenMs = Date.parse(dev.lastSeenAt);
  if (!Number.isFinite(seenMs)) return true;
  return nowMs - seenMs <= staleMobileTimeoutMs;
}

export function evaluateScannerDetection(
  input: EvaluateScannerDetectionInput
): ScannerDetectionResult {
  const nowMs = input.nowMs ?? Date.now();
  const staleMobileTimeoutMs = input.staleMobileTimeoutMs ?? DEFAULT_STALE_MOBILE_MS;

  const activeMap = new Map<string, DetectedScannerSummary>();
  const addUnique = (item: DetectedScannerSummary) => {
    if (!activeMap.has(item.id)) {
      activeMap.set(item.id, item);
    }
  };

  // 1. Dispositivos WebHID (USB HID o Bluetooth HID emparejados al navegador)
  for (const [idx, d] of (input.webHidDevices ?? []).entries()) {
    const isBt = isBluetoothText(d.productName);
    const vid = d.vendorId.toString(16).toUpperCase().padStart(4, '0');
    const pid = d.productId.toString(16).toUpperCase().padStart(4, '0');
    addUnique({
      id: `webhid-${vid}-${pid}-${idx}`,
      name: d.productName || `Escáner HID (${vid}:${pid})`,
      category: isBt ? 'bluetooth' : 'usb',
      typeLabel: isBt ? 'Bluetooth HID' : 'USB HID',
      status: 'Conectado',
    });
  }

  // 2. Dispositivos WebUSB físicos conectados
  for (const [idx, d] of (input.webUsbDevices ?? []).entries()) {
    const vid = d.vendorId.toString(16).toUpperCase().padStart(4, '0');
    const pid = d.productId.toString(16).toUpperCase().padStart(4, '0');
    const isAlreadyInHid = Array.from(activeMap.keys()).some((k) =>
      k.startsWith(`webhid-${vid}-${pid}-`)
    );
    if (isAlreadyInHid) continue;
    const label = [d.manufacturerName, d.productName].filter(Boolean).join(' ').trim();
    addUnique({
      id: `webusb-${vid}-${pid}-${idx}`,
      name: label || `Escáner USB (${vid}:${pid})`,
      category: 'usb',
      typeLabel: 'USB Físico',
      status: 'Conectado',
    });
  }

  // 3. Puertos serie WebSerial (USB-COM o Bluetooth SPP)
  for (const [idx, port] of (input.webSerialPorts ?? []).entries()) {
    const isBt = Boolean(port.bluetoothServiceClassId);
    const vid = port.usbVendorId
      ? port.usbVendorId.toString(16).toUpperCase().padStart(4, '0')
      : null;
    addUnique({
      id: `webserial-${isBt ? 'bt' : 'com'}-${vid ?? idx}-${idx}`,
      name: isBt
        ? `Escáner Bluetooth SPP #${idx + 1}`
        : vid
          ? `Lector USB-COM / Bluetooth SPP (VID ${vid})`
          : `Puerto Serie COM #${idx + 1}`,
      category: isBt ? 'bluetooth' : 'serial',
      typeLabel: isBt ? 'Bluetooth SPP (COM)' : 'Puerto Serie (COM)',
      status: 'Conectado',
    });
  }

  // 4. Dispositivos WebBluetooth vinculados
  for (const [idx, bt] of (input.webBluetoothDevices ?? []).entries()) {
    addUnique({
      id: `webbt-${bt.id || idx}`,
      name: bt.name || `Escáner Bluetooth #${idx + 1}`,
      category: 'bluetooth',
      typeLabel: 'Bluetooth',
      status: bt.gatt?.connected ? 'Conectado' : 'Emparejado',
    });
  }

  // 5. Dispositivos remotos de celular por QR (Wi-Fi LAN o Red Bluetooth PAN) reportados por el servidor
  const remoteMobileIds = new Set<string>();
  for (const mobile of input.remoteMobileDevices ?? []) {
    if (!mobile.deviceId) continue;
    remoteMobileIds.add(mobile.deviceId);
    if (isRemoteMobileActive(mobile, nowMs, staleMobileTimeoutMs)) {
      const isBtPan = isBluetoothText(mobile.ip) || isBluetoothText(mobile.deviceName);
      addUnique({
        id: `mobile-${mobile.deviceId}`,
        name: `Celular QR (${mobile.deviceName || mobile.deviceId})`,
        category: 'wifi-mobile',
        typeLabel: isBtPan ? 'Celular QR (Red Bluetooth)' : 'Celular QR (Wi-Fi)',
        status: 'Conectado',
      });
    }
  }

  // 6. Dispositivos registrados y activos en UniversalScannerHub
  for (const dev of input.hubDevices ?? []) {
    // Excluir entradas de prueba manual o entrada escrita por teclado en POS
    if (dev.id === 'POS-SCANNER') continue;

    // Si es un celular remoto y ya lo evaluamos con el estado fresco del servidor, respetar el estado del servidor
    if (dev.type === 'android-wifi' || dev.isRemote) {
      if (remoteMobileIds.has(dev.id)) continue;
      if (dev.status === 'Conectado') {
        addUnique({
          id: `mobile-${dev.id}`,
          name: `Celular QR (${dev.name})`,
          category: 'wifi-mobile',
          typeLabel: 'Celular QR (Wi-Fi / Bluetooth)',
          status: 'Conectado',
        });
      }
      continue;
    }

    if (dev.status === 'Desconectado') continue;

    // El receptor pasivo HID-UNIVERSAL solo cuenta como escáner físico confirmado
    // si ya recibió al menos una ráfaga real de escáner en la sesión actual.
    if (dev.id === 'HID-UNIVERSAL') {
      if (dev.lastScanAt || dev.lastCode) {
        const isBt = isBluetoothText(dev.connectionMethod) || isBluetoothText(dev.detail);
        addUnique({
          id: 'hid-universal-active',
          name: 'Escáner Físico HID (USB / Bluetooth activo)',
          category: isBt ? 'bluetooth' : 'hid-active',
          typeLabel: isBt ? 'Bluetooth HID (Teclado)' : 'USB / Bluetooth HID',
          status: 'Activo (lectura confirmada)',
        });
      }
      continue;
    }

    // Evitar duplicar dispositivos WebHID / WebSerial que ya agregamos arriba
    if (dev.id.startsWith('USB-HID-')) {
      const parts = dev.id.split('-');
      const vidHex = Number(parts[2]).toString(16).toUpperCase().padStart(4, '0');
      const pidHex = Number(parts[3]).toString(16).toUpperCase().padStart(4, '0');
      if (
        Array.from(activeMap.keys()).some(
          (k) => k.startsWith(`webhid-${vidHex}-${pidHex}-`) || k.startsWith(`webusb-${vidHex}-${pidHex}-`)
        )
      ) {
        continue;
      }
    }
    if (dev.id.startsWith('COM-PORT-') && (input.webSerialPorts?.length ?? 0) > 0) {
      continue;
    }

    const isBt =
      dev.type === 'bluetooth-hid' ||
      dev.type === 'bluetooth-spp' ||
      isBluetoothText(dev.name) ||
      isBluetoothText(dev.connectionMethod);

    const category: DetectedScannerCategory = isBt
      ? 'bluetooth'
      : dev.type === 'usb-com'
        ? 'serial'
        : 'usb';

    const typeLabel =
      dev.type === 'bluetooth-spp'
        ? 'Bluetooth SPP (COM)'
        : dev.type === 'bluetooth-hid'
          ? 'Bluetooth HID'
          : dev.type === 'usb-com'
            ? 'Puerto Serie (COM)'
            : 'USB HID';

    addUnique({
      id: `hub-${dev.id}`,
      name: dev.name,
      category,
      typeLabel,
      status: dev.status,
    });
  }

  const activeScanners = Array.from(activeMap.values());
  const counts = {
    usb: activeScanners.filter((s) => s.category === 'usb').length,
    bluetooth: activeScanners.filter((s) => s.category === 'bluetooth').length,
    serial: activeScanners.filter((s) => s.category === 'serial').length,
    wifiMobile: activeScanners.filter((s) => s.category === 'wifi-mobile').length,
    hidActive: activeScanners.filter((s) => s.category === 'hid-active').length,
    total: activeScanners.length,
  };

  if (counts.total === 0) {
    return {
      hasConnectedScanner: false,
      activeScanners: [],
      counts,
      statusMessage: 'NO SE ENCONTRÓ ESCÁNER CONECTADO',
    };
  }

  const parts: string[] = [];
  if (counts.usb > 0) parts.push(`${counts.usb} USB`);
  if (counts.bluetooth > 0) parts.push(`${counts.bluetooth} Bluetooth`);
  if (counts.serial > 0) parts.push(`${counts.serial} COM/Serial`);
  if (counts.hidActive > 0) parts.push(`${counts.hidActive} HID activo`);
  if (counts.wifiMobile > 0) parts.push(`${counts.wifiMobile} Celular QR`);

  return {
    hasConnectedScanner: true,
    activeScanners,
    counts,
    statusMessage: `${counts.total} escáner(es) conectado(s): ${parts.join(', ')}.`,
  };
}
