import { useCallback, useEffect, useState } from 'react';
import JSZip from 'jszip';
import { HelpTooltip } from './HelpTooltip';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FolderOpen,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { MovimientoVenta, Producto } from '../types/inventory';
import { ScannerConfig } from '../types/scanner';

const BACKUP_HISTORY_KEY = 'stockpro_backups_history_v1';
const BACKUP_CONFIG_KEY = 'stockpro_backup_config_v1';
const APP_VERSION = '1.1.0';

export interface BackupManifestWeb {
  appVersion: string;
  createdAtIso: string;
  createdAtLocal: string;
  backupType: 'Manual' | 'Automatico' | 'PreRestauracion';
  productCount: number;
  saleCount: number;
  dataSha256: string;
}

export interface StoredBackupSnapshot {
  id: string;
  fileName: string;
  createdAtIso: string;
  backupType: 'Manual' | 'Automatico' | 'PreRestauracion';
  productCount: number;
  saleCount: number;
  sizeBytes: number;
  dataSha256: string;
  productos: Producto[];
  movimientos: MovimientoVenta[];
  scannerConfig: ScannerConfig;
}

export interface WebBackupConfig {
  autoBackupEnabled: boolean;
  frequencyHours: number;
  maxVersions: number;
  lastAutoBackupIso: string | null;
}

const DEFAULT_BACKUP_CONFIG: WebBackupConfig = {
  autoBackupEnabled: true,
  frequencyHours: 24,
  maxVersions: 7,
  lastAutoBackupIso: null,
};

interface RespaldosViewProps {
  productos: Producto[];
  movimientos: MovimientoVenta[];
  scannerConfig: ScannerConfig;
  onRestoreBackup: (payload: {
    productos: Producto[];
    movimientos: MovimientoVenta[];
    scannerConfig?: Partial<ScannerConfig>;
    summaryMessage: string;
  }) => void;
}

interface PendingRestorePreview {
  sourceLabel: string;
  fileName: string;
  createdAtLabel: string;
  productCount: number;
  saleCount: number;
  dataSha256: string;
  productos: Producto[];
  movimientos: MovimientoVenta[];
  scannerConfig?: Partial<ScannerConfig>;
}

async function computeSha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `FNV1A-${(hash >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatTimestampForFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(
    date.getHours()
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function saveSnapshotsSafely(list: StoredBackupSnapshot[]) {
  let candidate = [...list];
  while (candidate.length > 0) {
    try {
      localStorage.setItem(BACKUP_HISTORY_KEY, JSON.stringify(candidate));
      return;
    } catch {
      candidate.pop();
    }
  }
}

export function RespaldosView({
  productos,
  movimientos,
  scannerConfig,
  onRestoreBackup,
}: RespaldosViewProps) {
  const [config, setConfig] = useState<WebBackupConfig>(() => {
    try {
      const raw = localStorage.getItem(BACKUP_CONFIG_KEY);
      if (raw) {
        return { ...DEFAULT_BACKUP_CONFIG, ...(JSON.parse(raw) as Partial<WebBackupConfig>) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_BACKUP_CONFIG;
  });

  const [snapshots, setSnapshots] = useState<StoredBackupSnapshot[]>(() => {
    try {
      const raw = localStorage.getItem(BACKUP_HISTORY_KEY);
      if (raw) {
        return JSON.parse(raw) as StoredBackupSnapshot[];
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestorePreview | null>(null);

  const persistConfig = useCallback((next: WebBackupConfig) => {
    const normalized: WebBackupConfig = {
      autoBackupEnabled: next.autoBackupEnabled,
      frequencyHours: Math.max(1, Math.min(720, Number(next.frequencyHours) || 24)),
      maxVersions: Math.max(1, Math.min(30, Number(next.maxVersions) || 7)),
      lastAutoBackupIso: next.lastAutoBackupIso,
    };
    setConfig(normalized);
    try {
      localStorage.setItem(BACKUP_CONFIG_KEY, JSON.stringify(normalized));
    } catch {
      // ignore quota
    }
    return normalized;
  }, []);

  const buildBackupPackage = useCallback(
    async (backupType: 'Manual' | 'Automatico' | 'PreRestauracion') => {
      const now = new Date();
      const productosJson = JSON.stringify(productos, null, 2);
      const movimientosJson = JSON.stringify(movimientos, null, 2);
      const scannerJson = JSON.stringify(scannerConfig, null, 2);
      const dataSha256 = await computeSha256Hex(`${productosJson}\n${movimientosJson}`);

      const manifest: BackupManifestWeb = {
        appVersion: APP_VERSION,
        createdAtIso: now.toISOString(),
        createdAtLocal: now.toLocaleString('es-MX'),
        backupType,
        productCount: productos.length,
        saleCount: movimientos.length,
        dataSha256,
      };

      const zip = new JSZip();
      zip.file('manifest.json', JSON.stringify(manifest, null, 2));
      zip.file('datos/productos.json', productosJson);
      zip.file('datos/movimientos.json', movimientosJson);
      zip.file('datos/scanner_config.json', scannerJson);

      const blob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      const fileName = `StockPro_${backupType}_${formatTimestampForFilename(now)}.zip`;
      const snapshot: StoredBackupSnapshot = {
        id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
        fileName,
        createdAtIso: now.toISOString(),
        backupType,
        productCount: productos.length,
        saleCount: movimientos.length,
        sizeBytes: blob.size,
        dataSha256,
        productos,
        movimientos,
        scannerConfig,
      };

      return { blob, fileName, snapshot, manifest };
    },
    [productos, movimientos, scannerConfig]
  );

  const registerSnapshot = useCallback(
    (snapshot: StoredBackupSnapshot, maxVersions: number) => {
      setSnapshots((prev) => {
        const next = [snapshot, ...prev];
        const autos = next.filter((s) => s.backupType === 'Automatico');
        const trimmedAutos = new Set(autos.slice(maxVersions).map((s) => s.id));
        const filtered = next.filter((s) => !trimmedAutos.has(s.id)).slice(0, 20);
        saveSnapshotsSafely(filtered);
        return filtered;
      });
    },
    []
  );

  // Respaldo automático local según frecuencia configurada
  useEffect(() => {
    if (!config.autoBackupEnabled || productos.length === 0) return;

    const lastMs = config.lastAutoBackupIso ? Date.parse(config.lastAutoBackupIso) : 0;
    const elapsedHours = (Date.now() - lastMs) / (1000 * 60 * 60);
    if (lastMs > 0 && elapsedHours < config.frequencyHours) return;

    let cancelled = false;
    (async () => {
      try {
        const { snapshot } = await buildBackupPackage('Automatico');
        if (cancelled) return;
        registerSnapshot(snapshot, config.maxVersions);
        persistConfig({
          ...config,
          lastAutoBackupIso: snapshot.createdAtIso,
        });
      } catch {
        // No bloquear si falla en segundo plano
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [config, productos.length, buildBackupPackage, registerSnapshot, persistConfig]);

  const downloadBlob = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCreateManualBackup = async (downloadFile: boolean) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const { blob, fileName, snapshot } = await buildBackupPackage('Manual');
      registerSnapshot(snapshot, config.maxVersions);
      if (downloadFile) {
        downloadBlob(blob, fileName);
      }
      setStatusMsg({
        text: `Respaldo verificado creado: ${fileName} (${snapshot.productCount} productos, ${snapshot.saleCount} ventas, SHA-256: ${snapshot.dataSha256.slice(0, 12)}...).`,
        isError: false,
      });
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : 'No se pudo generar el respaldo .zip.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadSnapshot = async (snap: StoredBackupSnapshot) => {
    setBusy(true);
    try {
      const productosJson = JSON.stringify(snap.productos, null, 2);
      const movimientosJson = JSON.stringify(snap.movimientos, null, 2);
      const scannerJson = JSON.stringify(snap.scannerConfig, null, 2);
      const manifest: BackupManifestWeb = {
        appVersion: APP_VERSION,
        createdAtIso: snap.createdAtIso,
        createdAtLocal: new Date(snap.createdAtIso).toLocaleString('es-MX'),
        backupType: snap.backupType,
        productCount: snap.productCount,
        saleCount: snap.saleCount,
        dataSha256: snap.dataSha256,
      };
      const zip = new JSZip();
      zip.file('manifest.json', JSON.stringify(manifest, null, 2));
      zip.file('datos/productos.json', productosJson);
      zip.file('datos/movimientos.json', movimientosJson);
      zip.file('datos/scanner_config.json', scannerJson);
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      downloadBlob(blob, snap.fileName);
    } finally {
      setBusy(false);
    }
  };

  const parseAndVerifyZip = async (
    file: File
  ): Promise<{
    valid: boolean;
    message: string;
    preview?: PendingRestorePreview;
  }> => {
    try {
      const zip = await JSZip.loadAsync(file);
      const prodEntry = zip.file('datos/productos.json');
      const movEntry = zip.file('datos/movimientos.json');
      const manifestEntry = zip.file('manifest.json');
      const scannerEntry = zip.file('datos/scanner_config.json');

      if (!prodEntry || !movEntry) {
        return {
          valid: false,
          message:
            'El archivo .zip no tiene la estructura esperada de StockPro (faltan datos/productos.json o datos/movimientos.json).',
        };
      }

      const productosText = await prodEntry.async('string');
      const movimientosText = await movEntry.async('string');
      const calculatedHash = await computeSha256Hex(`${productosText}\n${movimientosText}`);

      let manifest: BackupManifestWeb | null = null;
      if (manifestEntry) {
        manifest = JSON.parse(await manifestEntry.async('string')) as BackupManifestWeb;
        if (
          manifest.dataSha256 &&
          manifest.dataSha256.toUpperCase() !== calculatedHash.toUpperCase()
        ) {
          return {
            valid: false,
            message:
              'La firma SHA-256 no coincide con el manifiesto. El respaldo pudo alterarse o dañarse.',
          };
        }
      }

      const parsedProductos = JSON.parse(productosText) as Producto[];
      const parsedMovimientos = JSON.parse(movimientosText) as MovimientoVenta[];
      if (!Array.isArray(parsedProductos) || !Array.isArray(parsedMovimientos)) {
        return {
          valid: false,
          message: 'Los datos de productos o ventas dentro del respaldo no son válidos.',
        };
      }

      const invalidCode = parsedProductos.find(
        (p) => !p.codigoBarras || typeof p.nombre !== 'string' || p.stockActual < 0
      );
      if (invalidCode) {
        return {
          valid: false,
          message: `Producto inválido detectado en el respaldo: ${invalidCode.nombre || 'sin nombre'}.`,
        };
      }

      const seenCodes = new Set<string>();
      for (const p of parsedProductos) {
        const key = String(p.codigoBarras).trim().toLowerCase();
        if (seenCodes.has(key)) {
          return {
            valid: false,
            message: `Código de barras duplicado detectado en el respaldo: ${p.codigoBarras}.`,
          };
        }
        seenCodes.add(key);
      }

      const parsedScanner = scannerEntry
        ? (JSON.parse(await scannerEntry.async('string')) as Partial<ScannerConfig>)
        : undefined;

      return {
        valid: true,
        message: `Respaldo verificado correctamente (${parsedProductos.length} productos, ${parsedMovimientos.length} ventas, SHA-256 OK).`,
        preview: {
          sourceLabel: 'Archivo .zip externo',
          fileName: file.name,
          createdAtLabel: manifest?.createdAtLocal || new Date(file.lastModified).toLocaleString('es-MX'),
          productCount: parsedProductos.length,
          saleCount: parsedMovimientos.length,
          dataSha256: calculatedHash,
          productos: parsedProductos,
          movimientos: parsedMovimientos,
          scannerConfig: parsedScanner,
        },
      };
    } catch (err) {
      return {
        valid: false,
        message:
          err instanceof Error
            ? `Archivo .zip inválido o corrupto: ${err.message}`
            : 'No se pudo leer el archivo .zip.',
      };
    }
  };

  const handleZipFileVerifyOnly = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    const res = await parseAndVerifyZip(file);
    setBusy(false);
    setStatusMsg({ text: res.message, isError: !res.valid });
  };

  const handleZipFileRestorePrompt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    const res = await parseAndVerifyZip(file);
    setBusy(false);

    if (!res.valid || !res.preview) {
      setStatusMsg({ text: res.message, isError: true });
      return;
    }

    setPendingRestore(res.preview);
  };

  const handleVerifySnapshot = async (snap: StoredBackupSnapshot) => {
    const hash = await computeSha256Hex(
      `${JSON.stringify(snap.productos, null, 2)}\n${JSON.stringify(snap.movimientos, null, 2)}`
    );
    const ok = hash.toUpperCase() === snap.dataSha256.toUpperCase();
    setStatusMsg({
      text: ok
        ? `Versión '${snap.fileName}' íntegra (SHA-256 verificado, ${snap.productCount} productos, ${snap.saleCount} ventas).`
        : `La versión '${snap.fileName}' presenta diferencias de checksum.`,
      isError: !ok,
    });
  };

  const confirmRestoreNow = async () => {
    if (!pendingRestore) return;
    setBusy(true);
    try {
      const { snapshot: safetySnap } = await buildBackupPackage('PreRestauracion');
      registerSnapshot(safetySnap, config.maxVersions);

      const msg = `Respaldo '${pendingRestore.fileName}' restaurado (${pendingRestore.productCount} productos, ${pendingRestore.saleCount} ventas). Se creó un punto previo de seguridad (${safetySnap.fileName}).`;
      onRestoreBackup({
        productos: pendingRestore.productos,
        movimientos: pendingRestore.movimientos,
        scannerConfig: pendingRestore.scannerConfig,
        summaryMessage: msg,
      });

      setStatusMsg({ text: msg, isError: false });
      setPendingRestore(null);
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : 'Error al restaurar respaldo.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSnapshot = (id: string) => {
    setSnapshots((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveSnapshotsSafely(next);
      return next;
    });
  };

  const lastSnap = snapshots[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Encabezado y acciones */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Respaldos y Restauración Segura
            </h1>
            <HelpTooltip
              title="Respaldos"
              description="Crea una copia de seguridad completa en archivo .zip con verificación de integridad para que nunca pierdas tus productos, ventas ni configuraciones si cambias de computadora."
              example="Cada viernes creas un respaldo .zip y lo guardas en una memoria USB; si la PC falla, restauras ese archivo y recuperas todo tal como estaba."
            />
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Protege tu catálogo, existencias e historial de ventas en paquetes .zip verificados con SHA-256.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer transition-colors">
            <ShieldCheck className="w-4 h-4 text-[#0F6CBD]" />
            Verificar archivo .zip
            <input
              type="file"
              accept=".zip"
              onChange={handleZipFileVerifyOnly}
              disabled={busy}
              className="hidden"
            />
          </label>

          <label className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer transition-colors">
            <Upload className="w-4 h-4 text-[#0F6CBD]" />
            Restaurar desde .zip...
            <input
              type="file"
              accept=".zip"
              onChange={handleZipFileRestorePrompt}
              disabled={busy}
              className="hidden"
            />
          </label>

          <button
            type="button"
            disabled={busy}
            onClick={() => handleCreateManualBackup(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] disabled:opacity-50 rounded-md transition-colors"
          >
            <Download className="w-4 h-4" />
            Crear y Descargar Respaldo (.zip)
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            statusMsg.isError
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {statusMsg.isError ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Tarjetas resumen */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F6CBD]">
            <FolderOpen className="w-4 h-4" />
            <span>Ubicación de datos en Windows</span>
          </div>
          <div className="font-mono text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 break-all">
            %LocalAppData%\StockProWindows\Datos
          </div>
          <p className="text-[11px] text-slate-500">
            En la app de escritorio, inventario.db, fotos y respaldos viven fuera de la carpeta del programa para sobrevivir actualizaciones y desinstalación.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1.5">
          <div className="text-xs font-semibold text-slate-500">Última versión guardada</div>
          <div className="text-sm font-bold text-slate-900">
            {lastSnap
              ? `${new Date(lastSnap.createdAtIso).toLocaleString('es-MX')}`
              : 'Aún no hay respaldos guardados'}
          </div>
          <div className="text-xs text-slate-600 tabular-nums">
            {lastSnap
              ? `${lastSnap.backupType} · ${lastSnap.productCount} productos · ${lastSnap.saleCount} ventas`
              : `${productos.length} productos actuales listos para respaldar`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1.5">
          <div className="text-xs font-semibold text-slate-500">Versiones almacenadas</div>
          <div className="text-2xl font-bold text-[#0F6CBD] tabular-nums">{snapshots.length}</div>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleCreateManualBackup(false)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F6CBD] hover:underline"
          >
            <Archive className="w-3.5 h-3.5" />
            Guardar punto rápido ahora sin descargar
          </button>
        </div>
      </div>

      {/* Programación de respaldo automático */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5">
          <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoBackupEnabled}
              onChange={(e) => persistConfig({ ...config, autoBackupEnabled: e.target.checked })}
              className="rounded border-slate-300 text-[#0F6CBD] focus:ring-[#0F6CBD]"
            />
            Respaldo automático periódico
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <span>Cada (horas):</span>
            <input
              type="number"
              min={1}
              max={720}
              value={config.frequencyHours}
              onChange={(e) =>
                persistConfig({ ...config, frequencyHours: Number(e.target.value) || 24 })
              }
              className="w-20 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums"
            />
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <span>Conservar versiones automáticas:</span>
            <input
              type="number"
              min={1}
              max={30}
              value={config.maxVersions}
              onChange={(e) =>
                persistConfig({ ...config, maxVersions: Number(e.target.value) || 7 })
              }
              className="w-20 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums"
            />
          </label>
        </div>

        <span className="text-xs text-slate-500">
          Antes de cualquier restauración se crea un punto automático <span className="font-mono">PreRestauracion</span>.
        </span>
      </div>

      {/* Tabla de versiones guardadas */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Historial de copias de seguridad ({snapshots.length})
          </h2>
          <span className="text-xs text-slate-500">
            Integridad verificable por SHA-256
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Archivo</th>
                <th className="py-2.5 px-4 font-semibold">Tipo</th>
                <th className="py-2.5 px-4 font-semibold">Fecha y hora</th>
                <th className="py-2.5 px-4 font-semibold text-right">Productos</th>
                <th className="py-2.5 px-4 font-semibold text-right">Ventas</th>
                <th className="py-2.5 px-4 font-semibold text-right">Tamaño</th>
                <th className="py-2.5 px-4 font-semibold text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {snapshots.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Todavía no hay puntos guardados. Haz clic en &ldquo;Crear y Descargar Respaldo (.zip)&rdquo; para generar el primero.
                  </td>
                </tr>
              ) : (
                snapshots.map((snap) => (
                  <tr key={snap.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-medium text-slate-900">
                      {snap.fileName}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{snap.backupType}</td>
                    <td className="py-3 px-4 text-slate-600 tabular-nums">
                      {new Date(snap.createdAtIso).toLocaleString('es-MX')}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {snap.productCount}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {snap.saleCount}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-600">
                      {formatBytes(snap.sizeBytes)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleVerifySnapshot(snap)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200"
                        >
                          Verificar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSnapshot(snap)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200"
                        >
                          Descargar .zip
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingRestore({
                              sourceLabel: 'Versión guardada',
                              fileName: snap.fileName,
                              createdAtLabel: new Date(snap.createdAtIso).toLocaleString('es-MX'),
                              productCount: snap.productCount,
                              saleCount: snap.saleCount,
                              dataSha256: snap.dataSha256,
                              productos: snap.productos,
                              movimientos: snap.movimientos,
                              scannerConfig: snap.scannerConfig,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restaurar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSnapshot(snap.id)}
                          title="Eliminar de esta lista"
                          className="p-1 text-slate-400 hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de confirmación explícita de restauración */}
      {pendingRestore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-md bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Confirmar restauración de respaldo
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Estás a punto de reemplazar el inventario y el historial de ventas actuales con este respaldo verificado.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs space-y-1.5">
              <div>
                <span className="font-semibold text-slate-700">Archivo:</span>{' '}
                <span className="font-mono text-slate-900">{pendingRestore.fileName}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-700">Fecha del respaldo:</span>{' '}
                {pendingRestore.createdAtLabel}
              </div>
              <div>
                <span className="font-semibold text-slate-700">Contenido:</span>{' '}
                {pendingRestore.productCount} productos · {pendingRestore.saleCount} movimientos de venta
              </div>
              <div className="font-mono text-[11px] text-slate-500 truncate">
                SHA-256: {pendingRestore.dataSha256}
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Antes de aplicar la restauración, StockPro guardará automáticamente un punto de seguridad <span className="font-mono font-semibold">PreRestauracion</span> del estado actual.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingRestore(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={confirmRestoreNow}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
              >
                Sí, respaldar estado actual y restaurar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
