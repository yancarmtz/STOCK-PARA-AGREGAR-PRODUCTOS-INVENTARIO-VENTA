import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderTree, Terminal } from 'lucide-react';
import { WpfFileEntry } from '../types/inventory';
import { HelpTooltip } from './HelpTooltip';

export function DotNetProjectView() {
  const [files, setFiles] = useState<WpfFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch('/api/wpf-project/files')
      .then((res) => res.json())
      .then((data: { files: WpfFileEntry[] }) => {
        setFiles(data.files || []);
        const defaultFile =
          data.files.find((f) => f.path.endsWith('StockProWindows.csproj')) || data.files[0];
        if (defaultFile) setSelectedPath(defaultFile.path);
      })
      .finally(() => setLoading(false));
  }, []);

  const selectedFile = files.find((f) => f.path === selectedPath);

  const handleCopy = async () => {
    if (!selectedFile) return;
    await navigator.clipboard.writeText(selectedFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Solución .NET 8 WPF (C# / Fluent UI)
            </h1>
            <HelpTooltip
              title="Proyecto Windows"
              description="Te permite consultar y descargar el código fuente completo de la aplicación de escritorio para Windows (compilable en .NET 8 con SQLite local)."
              example="Cuando quieras generar el instalador en tu PC con Windows, descargas el proyecto desde aquí y ejecutas el script de compilación."
            />
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Código fuente completo v1.1.0 MVVM, SQLite (WAL + FK), respaldos .zip verificados, detección de escáneres Windows (HID/COM), precios en MXN, ClosedXML e instalador nativo Win32.
          </p>
        </div>

        <a
          href="/api/wpf-project/download"
          download="StockProWindows-NET8-WPF.zip"
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          Descargar Solución .NET 8 (.zip)
        </a>
      </div>

      {/* Instrucciones de compilación a .exe */}
      <div className="bg-slate-900 text-slate-100 rounded-lg p-4 border border-slate-800 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <Terminal className="w-4 h-4 text-blue-400" />
          <span>Generar StockProWindows.exe y StockProWindows_Instalador.exe</span>
        </div>
        <p className="text-xs text-slate-300">
          Opción 1 (Local en Windows 10/11): Descomprime el .zip y ejecuta <span className="font-mono text-emerald-300">Compilar.bat</span> (requiere .NET 8 SDK y Visual Studio Build Tools C++).
          Opción 2 (En la nube con GitHub Actions): Sube el proyecto a GitHub y ejecuta el flujo <span className="font-mono text-emerald-300">.github/workflows/build-windows-exe.yml</span> para descargar ambos <span className="font-mono">.exe</span> listos.
        </p>
        <pre className="text-xs font-mono text-emerald-300 overflow-x-auto leading-relaxed">
{`dotnet restore
dotnet publish StockProWindows\\StockProWindows.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o .\\Publicacion\\`}
        </pre>
      </div>

      {/* Explorador de archivos + Visor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-lg overflow-hidden min-h-[560px]">
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2 text-xs font-semibold text-slate-700">
            <FolderTree className="w-4 h-4 text-[#0F6CBD]" />
            <span>Estructura del Proyecto ({files.length} archivos)</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {loading ? (
              <p className="p-4 text-xs text-slate-500">Cargando archivos...</p>
            ) : (
              files.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`w-full text-left px-4 py-2.5 text-xs font-mono flex items-center justify-between gap-2 transition-colors ${
                    selectedPath === file.path
                      ? 'bg-blue-50 text-[#0F6CBD] font-semibold'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="truncate">{file.path}</span>
                  <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                    {(file.size / 1024).toFixed(1)} KB
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-8 flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
            <div className="flex items-center gap-2 text-xs font-mono text-slate-700 truncate">
              <FileCode2 className="w-4 h-4 text-slate-500 shrink-0" />
              <span className="truncate">{selectedFile?.path || 'Selecciona un archivo'}</span>
            </div>
            {selectedFile && (
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copiado' : 'Copiar código'}
              </button>
            )}
          </div>

          <pre className="flex-1 p-4 text-xs font-mono text-slate-800 bg-slate-50/60 overflow-auto max-h-[540px] leading-relaxed">
            {selectedFile?.content || ''}
          </pre>
        </div>
      </div>
    </div>
  );
}
