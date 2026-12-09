export type ScannerDeviceType =
  | 'usb-hid'
  | 'usb-com'
  | 'bluetooth-hid'
  | 'bluetooth-spp'
  | 'android-wifi';

export type ScannerDeviceStatus =
  | 'Conectado'
  | 'Desconectado'
  | 'Esperando conexión';

export type ScannerTerminator = 'enter-or-tab' | 'enter' | 'tab' | 'pause';

export interface ScannerConfig {
  terminator: ScannerTerminator;
  duplicateWaitMs: number;
  pauseTimeoutMs: number;
  maxHidInterKeyMs: number;
  wifiServerEnabled: boolean;
}

export interface ScanReading {
  id: string;
  code: string;
  deviceId: string;
  deviceName: string;
  deviceType: ScannerDeviceType;
  connectionMethod: string;
  format: string;
  timestamp: string;
}

export interface ScannerDeviceInfo {
  id: string;
  type: ScannerDeviceType;
  name: string;
  connectionMethod: string;
  status: ScannerDeviceStatus;
  lastCode: string | null;
  lastScanAt: string | null;
  detail?: string;
  canToggleConnection: boolean;
  isRemote?: boolean;
}

export interface ScannerLogEntry {
  id: string;
  timestamp: string;
  device: string;
  origin: string;
  level: 'Info' | 'Advertencia' | 'Error';
  message: string;
}

export const DEVICE_TYPE_LABELS: Record<ScannerDeviceType, string> = {
  'usb-hid': 'USB HID',
  'usb-com': 'USB-COM / Serial',
  'bluetooth-hid': 'Bluetooth HID',
  'bluetooth-spp': 'Bluetooth SPP',
  'android-wifi': 'Teléfono Android',
};
