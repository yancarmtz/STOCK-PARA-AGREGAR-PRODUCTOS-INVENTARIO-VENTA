import { useEffect, useState } from 'react';
import { Code2, HelpCircle, Save, Settings, ShieldCheck } from 'lucide-react';
import { ConfiguracionNegocio, Usuario } from '../types/inventory';
import { ScannerConfig, ScannerDeviceInfo, ScannerLogEntry } from '../types/scanner';
import { DispositivosEscaneoView } from './DispositivosEscaneoView';
import { RespaldosView } from './RespaldosView';
import { ConfiguracionView } from './ConfiguracionView';
import { AyudaView } from './AyudaView';
import { DotNetProjectView } from './DotNetProjectView';

export type AdminSubTab = 'config' | 'respaldos' | 'dispositivos' | 'ayuda' | 'dotnet';

interface AdministracionHubViewProps {
  devices: ScannerDeviceInfo[];
  logs: ScannerLogEntry[];
  scannerConfig: ScannerConfig;
  statusMessage: string | null;
  productos: any[];
  movimientos: any[];
  config: ConfiguracionNegocio;
  usuarios: Usuario[];
  onRefreshHardware: () => Promise<void>;
  onTestDevice: (id: string) => Promise<{ ok: boolean; message: string }>;
  onToggleConnection: (id: string) => Promise<void>;
  onUpdateConfig: (next: Partial<ScannerConfig>) => void;
  onClearLogs: () => void;
  onLinkSerialOrHid: () => Promise<void>;
  onRestoreBackup: (payload: any) => void;
  onSaveConfig: (next: ConfiguracionNegocio) => void;
  onSaveUsuario: (user: Omit<Usuario, 'id'>, editingId?: number) => void;
  onNavigateAyuda: (target: string) => void;
  requestedSubTab?: { tab: AdminSubTab; seq: number } | null;
}

export function AdministracionHubView({
  devices,
  logs,
  scannerConfig,
  statusMessage,
  productos,
  movimientos,
  config,
  usuarios,
  onRefreshHardware,
  onTestDevice,
  onToggleConnection,
  onUpdateConfig,
  onClearLogs,
  onLinkSerialOrHid,
  onRestoreBackup,
  onSaveConfig,
  onSaveUsuario,
  onNavigateAyuda,
  requestedSubTab,
}: AdministracionHubViewProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>(requestedSubTab?.tab ?? 'config');

  useEffect(() => {
    if (requestedSubTab) {
      setSubTab(requestedSubTab.tab);
    }
  }, [requestedSubTab]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('config')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'config' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>Configuración &amp; Usuarios</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('respaldos')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'respaldos' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Save className="w-4 h-4" />
          <span>Respaldos</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('dispositivos')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'dispositivos' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Dispositivos de Escaneo</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('ayuda')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'ayuda' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <HelpCircle className="w-4 h-4" />
          <span>Ayuda</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('dotnet')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors ${
            subTab === 'dotnet' ? 'bg-[#0F6CBD] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Code2 className="w-4 h-4" />
          <span>Código .NET 8 WPF</span>
        </button>
      </div>

      {subTab === 'config' && (
        <ConfiguracionView
          config={config}
          usuarios={usuarios}
          onSaveConfig={onSaveConfig}
          onSaveUsuario={onSaveUsuario}
        />
      )}

      {subTab === 'respaldos' && (
        <RespaldosView
          productos={productos}
          movimientos={movimientos}
          scannerConfig={scannerConfig}
          onRestoreBackup={onRestoreBackup}
        />
      )}

      {subTab === 'dispositivos' && (
        <DispositivosEscaneoView
          devices={devices}
          logs={logs}
          config={scannerConfig}
          statusMessage={statusMessage}
          onRefreshHardware={onRefreshHardware}
          onTestDevice={onTestDevice}
          onToggleConnection={onToggleConnection}
          onUpdateConfig={onUpdateConfig}
          onClearLogs={onClearLogs}
          onLinkSerialOrHid={onLinkSerialOrHid}
        />
      )}

      {subTab === 'ayuda' && <AyudaView onNavigate={onNavigateAyuda} />}

      {subTab === 'dotnet' && <DotNetProjectView />}
    </div>
  );
}
