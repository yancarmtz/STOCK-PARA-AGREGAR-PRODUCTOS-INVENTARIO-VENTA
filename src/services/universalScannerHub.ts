import {
  ScannerConfig,
  ScannerDeviceInfo,
  ScannerDeviceStatus,
  ScannerDeviceType,
  ScannerLogEntry,
  ScannerTerminator,
  ScanReading,
} from '../types/scanner';
import {
  isValidBarcodeFormat,
  validateBarcodeFormat,
} from '../utils/barcodeMatch';

export type ScanHandler = (reading: ScanReading) => Promise<void> | void;

export const DEFAULT_SCANNER_CONFIG: ScannerConfig = {
  terminator: 'enter-or-tab',
  duplicateWaitMs: 350,
  pauseTimeoutMs: 135,
  maxHidInterKeyMs: 120,
  wifiServerEnabled: true,
};

export function normalizeBarcodePreserveZeros(raw: string): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const code = raw.charCodeAt(i);
    if (ch === '\r' || ch === '\n' || ch === '\t' || code < 32) {
      continue;
    }
    out += ch;
  }
  return out.trim();
}

export function matchesTerminator(
  key: string,
  terminator: ScannerTerminator
): boolean {
  const isEnter = key === 'Enter' || key === 'Return';
  const isTab = key === 'Tab';
  switch (terminator) {
    case 'enter':
      return isEnter;
    case 'tab':
      return isTab;
    case 'enter-or-tab':
    case 'pause':
    default:
      return isEnter || isTab;
  }
}

export class UniversalScannerHub {
  private config: ScannerConfig = { ...DEFAULT_SCANNER_CONFIG };
  private devices = new Map<string, ScannerDeviceInfo>();
  private blockedDevices = new Set<string>();
  private lastScanByKey = new Map<string, number>();
  private serialBuffers = new Map<
    string,
    { buffer: string; deviceName: string; isBluetooth: boolean }
  >();
  private hidBuffers = new Map<string, string>();
  private logs: ScannerLogEntry[] = [];
  private scanHandler: ScanHandler | null = null;
  private stateListeners = new Set<() => void>();
  private processingTail: Promise<void> = Promise.resolve();
  private seqCounter = 0;

  constructor(initialConfig?: Partial<ScannerConfig>) {
    if (initialConfig) {
      this.updateConfig(initialConfig);
    }
  }

  public subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitState() {
    this.stateListeners.forEach((fn) => fn());
  }

  public setScanHandler(handler: ScanHandler | null) {
    this.scanHandler = handler;
  }

  public getConfig(): ScannerConfig {
    return { ...this.config };
  }

  public updateConfig(next: Partial<ScannerConfig>) {
    this.config = {
      terminator: next.terminator ?? this.config.terminator,
      duplicateWaitMs: Math.max(
        0,
        Math.min(5000, next.duplicateWaitMs ?? this.config.duplicateWaitMs)
      ),
      pauseTimeoutMs: Math.max(
        60,
        Math.min(500, next.pauseTimeoutMs ?? this.config.pauseTimeoutMs)
      ),
      maxHidInterKeyMs: Math.max(
        40,
        Math.min(250, next.maxHidInterKeyMs ?? this.config.maxHidInterKeyMs)
      ),
      wifiServerEnabled: next.wifiServerEnabled ?? this.config.wifiServerEnabled,
    };
    this.emitState();
  }

  public getDevices(): ScannerDeviceInfo[] {
    return Array.from(this.devices.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'es-MX')
    );
  }

  public getLogs(): ScannerLogEntry[] {
    return [...this.logs];
  }

  public clearLogs() {
    this.logs = [];
    this.emitState();
  }

  public addLog(
    device: string,
    origin: string,
    message: string,
    level: 'Info' | 'Advertencia' | 'Error' = 'Error'
  ) {
    this.seqCounter += 1;
    const entry: ScannerLogEntry = {
      id: `log-${Date.now()}-${this.seqCounter}`,
      timestamp: new Date().toISOString(),
      device,
      origin,
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 150) {
      this.logs.length = 150;
    }
    this.emitState();
  }

  public isDeviceBlocked(deviceId: string): boolean {
    return this.blockedDevices.has(deviceId);
  }

  public upsertDevice(
    device: Omit<ScannerDeviceInfo, 'lastCode' | 'lastScanAt'> & {
      lastCode?: string | null;
      lastScanAt?: string | null;
    }
  ): ScannerDeviceInfo {
    const existing = this.devices.get(device.id);
    const blocked = this.blockedDevices.has(device.id);
    const merged: ScannerDeviceInfo = {
      ...device,
      status: blocked ? 'Desconectado' : device.status,
      lastCode: device.lastCode ?? existing?.lastCode ?? null,
      lastScanAt: device.lastScanAt ?? existing?.lastScanAt ?? null,
    };
    this.devices.set(device.id, merged);
    this.emitState();
    return merged;
  }

  public setDeviceStatus(
    deviceId: string,
    status: ScannerDeviceStatus,
    detail?: string
  ) {
    const dev = this.devices.get(deviceId);
    if (!dev) return;
    this.devices.set(deviceId, {
      ...dev,
      status: this.blockedDevices.has(deviceId) ? 'Desconectado' : status,
      detail: detail ?? dev.detail,
    });
    this.emitState();
  }

  public toggleDeviceConnection(deviceId: string): ScannerDeviceInfo | null {
    const dev = this.devices.get(deviceId);
    if (!dev) {
      this.addLog(deviceId, 'Dispositivos', 'Dispositivo no encontrado.');
      return null;
    }

    if (dev.status === 'Conectado') {
      this.blockedDevices.add(deviceId);
      const updated: ScannerDeviceInfo = {
        ...dev,
        status: 'Desconectado',
      };
      this.devices.set(deviceId, updated);
      this.addLog(
        dev.name,
        dev.connectionMethod,
        `Dispositivo '${dev.name}' desconectado manualmente.`,
        'Info'
      );
      this.emitState();
      return updated;
    }

    this.blockedDevices.delete(deviceId);
    const nextStatus: ScannerDeviceStatus =
      dev.type === 'android-wifi' ? 'Esperando conexión' : 'Conectado';
    const updated: ScannerDeviceInfo = {
      ...dev,
      status: nextStatus,
    };
    this.devices.set(deviceId, updated);
    this.addLog(
      dev.name,
      dev.connectionMethod,
      `Dispositivo '${dev.name}' reconectado.`,
      'Info'
    );
    this.emitState();
    return updated;
  }

  public testDevice(deviceId: string): { ok: boolean; message: string } {
    const dev = this.devices.get(deviceId);
    if (!dev) {
      const msg = 'Dispositivo no encontrado.';
      this.addLog(deviceId, 'Prueba', msg);
      return { ok: false, message: msg };
    }
    if (this.blockedDevices.has(deviceId) || dev.status === 'Desconectado') {
      const msg = `El dispositivo '${dev.name}' está desconectado o no disponible. Conéctalo primero.`;
      this.addLog(dev.name, dev.connectionMethod, msg, 'Advertencia');
      return { ok: false, message: msg };
    }
    const msg = `Canal listo para '${dev.name}' (${dev.connectionMethod}). Escanea un código para comprobar lectura.`;
    this.addLog(dev.name, dev.connectionMethod, msg, 'Info');
    return { ok: true, message: msg };
  }

  public receiveExternalCode(params: {
    rawCode: string;
    deviceId: string;
    deviceName: string;
    deviceType: ScannerDeviceType;
    connectionMethod: string;
    format?: string;
    nowMs?: number;
    bypassDuplicateWait?: boolean;
  }): { accepted: boolean; reason?: string; reading?: ScanReading } {
    const {
      rawCode,
      deviceId,
      deviceName,
      deviceType,
      connectionMethod,
      format = 'BARCODE',
      nowMs = Date.now(),
      bypassDuplicateWait = false,
    } = params;

    if (this.blockedDevices.has(deviceId)) {
      const reason = `Lectura rechazada: el dispositivo '${deviceName}' está desconectado.`;
      this.addLog(deviceName, connectionMethod, reason, 'Advertencia');
      return { accepted: false, reason };
    }

    const validation = validateBarcodeFormat(rawCode, format);
    if (!validation.valid) {
      const reason = `Lectura descartada: '${rawCode}' no es un código de barras válido (${validation.reason}).`;
      this.addLog(deviceName, connectionMethod, reason, 'Advertencia');
      return { accepted: false, reason };
    }
    const code = validation.normalizedCode;

    const debounceMs = this.config.duplicateWaitMs;
    if (!bypassDuplicateWait && debounceMs > 0) {
      const key = `${deviceId}||${code}`;
      const prev = this.lastScanByKey.get(key);
      if (prev !== undefined && nowMs - prev < debounceMs) {
        const reason = `Lectura duplicada bloqueada (${code}) dentro de ${debounceMs} ms.`;
        this.addLog(deviceName, connectionMethod, reason, 'Info');
        return { accepted: false, reason };
      }
      this.lastScanByKey.set(key, nowMs);
    }

    const isoNow = new Date(nowMs).toISOString();
    const existing = this.devices.get(deviceId);
    this.devices.set(deviceId, {
      id: deviceId,
      type: deviceType,
      name: deviceName,
      connectionMethod,
      status: 'Conectado',
      lastCode: code,
      lastScanAt: isoNow,
      detail: existing?.detail,
      canToggleConnection: existing?.canToggleConnection ?? true,
      isRemote: deviceType === 'android-wifi',
    });

    this.seqCounter += 1;
    const reading: ScanReading = {
      id: `scan-${nowMs}-${this.seqCounter}`,
      code,
      deviceId,
      deviceName,
      deviceType,
      connectionMethod,
      format: format.toUpperCase(),
      timestamp: isoNow,
    };

    this.enqueueScan(reading);
    this.emitState();
    return { accepted: true, reading };
  }

  public feedHidKey(params: {
    deviceId: string;
    deviceName: string;
    isBluetooth: boolean;
    key: string;
    deltaMs: number;
  }): { accepted: boolean; reading?: ScanReading; reason?: string } {
    const { deviceId, deviceName, isBluetooth, key, deltaMs } = params;
    const isTerminator = matchesTerminator(key, this.config.terminator);
    let current = this.hidBuffers.get(deviceId) ?? '';

    if (isTerminator) {
      this.hidBuffers.set(deviceId, '');
      if (current.length >= 6 && deltaMs <= 300 && isValidBarcodeFormat(current)) {
        return this.receiveExternalCode({
          rawCode: current,
          deviceId,
          deviceName,
          deviceType: isBluetooth ? 'bluetooth-hid' : 'usb-hid',
          connectionMethod: isBluetooth
            ? 'Bluetooth HID (Teclado)'
            : 'USB HID (Teclado)',
        });
      }
      return { accepted: false };
    }

    if (key === 'Enter' || key === 'Return' || key === 'Tab') {
      this.hidBuffers.set(deviceId, '');
      return { accepted: false };
    }

    if (key.length === 1) {
      if (deltaMs > this.config.maxHidInterKeyMs && current.length > 0) {
        current = '';
      }
      current += key;
      this.hidBuffers.set(deviceId, current);
    }

    return { accepted: false };
  }

  public flushHidPause(params: {
    deviceId: string;
    deviceName: string;
    isBluetooth: boolean;
  }): { accepted: boolean; reading?: ScanReading; reason?: string } {
    const current = this.hidBuffers.get(params.deviceId) ?? '';
    this.hidBuffers.set(params.deviceId, '');
    if (current.length < 6 || !isValidBarcodeFormat(current)) return { accepted: false };
    return this.receiveExternalCode({
      rawCode: current,
      deviceId: params.deviceId,
      deviceName: params.deviceName,
      deviceType: params.isBluetooth ? 'bluetooth-hid' : 'usb-hid',
      connectionMethod: params.isBluetooth
        ? 'Bluetooth HID (Sin sufijo)'
        : 'USB HID (Sin sufijo)',
    });
  }

  public feedSerialChunk(params: {
    deviceId: string;
    deviceName: string;
    isBluetooth: boolean;
    chunk: string;
  }): ScanReading[] {
    const state = this.serialBuffers.get(params.deviceId) ?? {
      buffer: '',
      deviceName: params.deviceName,
      isBluetooth: params.isBluetooth,
    };

    const emitted: ScanReading[] = [];
    for (let i = 0; i < params.chunk.length; i += 1) {
      const ch = params.chunk[i];
      if (ch === '\r' || ch === '\n' || ch === '\t') {
        if (state.buffer.length >= 6 && isValidBarcodeFormat(state.buffer)) {
          const res = this.receiveExternalCode({
            rawCode: state.buffer,
            deviceId: params.deviceId,
            deviceName: state.deviceName,
            deviceType: state.isBluetooth ? 'bluetooth-spp' : 'usb-com',
            connectionMethod: state.isBluetooth
              ? `Bluetooth SPP (${params.deviceId})`
              : `USB-COM (${params.deviceId})`,
          });
          if (res.accepted && res.reading) emitted.push(res.reading);
        }
        state.buffer = '';
      } else if (ch.charCodeAt(0) >= 32) {
        state.buffer += ch;
      }
    }

    this.serialBuffers.set(params.deviceId, state);
    return emitted;
  }

  public flushSerialBuffer(deviceId: string): ScanReading | null {
    const state = this.serialBuffers.get(deviceId);
    if (!state || state.buffer.length < 6 || !isValidBarcodeFormat(state.buffer)) return null;
    const raw = state.buffer;
    state.buffer = '';
    const res = this.receiveExternalCode({
      rawCode: raw,
      deviceId,
      deviceName: state.deviceName,
      deviceType: state.isBluetooth ? 'bluetooth-spp' : 'usb-com',
      connectionMethod: state.isBluetooth
        ? `Bluetooth SPP (${deviceId})`
        : `USB-COM (${deviceId})`,
    });
    return res.accepted && res.reading ? res.reading : null;
  }

  private enqueueScan(reading: ScanReading) {
    this.processingTail = this.processingTail
      .then(async () => {
        if (this.scanHandler) {
          await this.scanHandler(reading);
        }
      })
      .catch((err) => {
        this.addLog(
          reading.deviceName,
          reading.connectionMethod,
          err instanceof Error
            ? err.message
            : 'Error inesperado procesando lectura.'
        );
      });
  }

  public async waitForIdle(): Promise<void> {
    await this.processingTail;
  }
}
