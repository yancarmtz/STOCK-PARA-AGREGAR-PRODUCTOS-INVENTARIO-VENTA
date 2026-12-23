import { useState } from 'react';
import { Building2, CheckCircle2, Shield, Users } from 'lucide-react';
import { ConfiguracionNegocio, Usuario } from '../types/inventory';
import { HelpTooltip } from './HelpTooltip';

interface ConfiguracionViewProps {
  config: ConfiguracionNegocio;
  usuarios: Usuario[];
  onSaveConfig: (next: ConfiguracionNegocio) => void;
  onSaveUsuario: (user: Omit<Usuario, 'id'>, editingId?: number) => void;
}

export function ConfiguracionView({
  config,
  usuarios,
  onSaveConfig,
  onSaveUsuario,
}: ConfiguracionViewProps) {
  const [nombreEmpresa, setNombreEmpresa] = useState(config.nombreEmpresa);
  const [rfc, setRfc] = useState(config.rfc);
  const [direccion, setDireccion] = useState(config.direccion);
  const [telefono, setTelefono] = useState(config.telefono);
  const [mensajeTicket, setMensajeTicket] = useState(config.mensajeTicket);
  const [ivaPorcentaje, setIvaPorcentaje] = useState(String(config.ivaPorcentaje));

  const [nombreUser, setNombreUser] = useState('');
  const [username, setUsername] = useState('');
  const [rol, setRol] = useState<'Administrador' | 'Cajero' | 'Almacenista'>('Cajero');
  const [editingUserId, setEditingUserId] = useState<number | undefined>(undefined);

  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const handleConfigSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ivaNum = Number(ivaPorcentaje);
    if (!Number.isFinite(ivaNum) || ivaNum < 0 || ivaNum > 100) {
      setMsg({ text: 'El IVA debe ser un porcentaje válido entre 0% y 100%.', isError: true });
      return;
    }
    onSaveConfig({
      nombreEmpresa: nombreEmpresa.trim() || 'StockPro Windows',
      rfc: rfc.trim().toUpperCase(),
      direccion: direccion.trim(),
      telefono: telefono.trim(),
      mensajeTicket: mensajeTicket.trim(),
      ivaPorcentaje: ivaNum,
    });
    setMsg({ text: 'Configuración del negocio y tickets guardada correctamente.', isError: false });
  };

  const handleUserSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nombreUser.trim();
    const cleanLogin = username.trim().toLowerCase();
    if (!cleanName || !cleanLogin) {
      setMsg({ text: 'El nombre y nombre de usuario son obligatorios.', isError: true });
      return;
    }
    const loginDuplicate = usuarios.some(
      (u) => u.usuario.trim().toLowerCase() === cleanLogin && u.id !== editingUserId
    );
    if (loginDuplicate) {
      setMsg({ text: `Ya existe otro usuario registrado con el login '@${cleanLogin}'.`, isError: true });
      return;
    }
    onSaveUsuario(
      {
        nombre: cleanName,
        usuario: cleanLogin,
        rol,
        activo: true,
      },
      editingUserId
    );
    setNombreUser('');
    setUsername('');
    setRol('Cajero');
    setEditingUserId(undefined);
    setMsg({ text: 'Usuario guardado correctamente.', isError: false });
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Configuración del Negocio y Usuarios
          </h1>
          <HelpTooltip
            title="Configuración"
            description="Personaliza el nombre de tu negocio, RFC, dirección, teléfono, mensaje del ticket e IVA, además de administrar los usuarios y roles que usan el sistema."
            example="Cambias el nombre comercial a 'Desechables San José' y el pie de ticket a '¡Gracias por su preferencia!' para que aparezca en tus comprobantes."
          />
        </div>
        <p className="text-sm text-slate-500 mt-0.5">
          Personaliza los datos de tu empresa, el formato de tickets de venta y el control de usuarios con roles y permisos.
        </p>
      </div>

      {msg && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            msg.isError ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Datos del Negocio & Ticket */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#0F6CBD]" />
            <span>Datos Fiscales y Ticket de Venta</span>
          </h2>

          <form onSubmit={handleConfigSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nombre Comercial / Empresa</label>
              <input
                type="text"
                value={nombreEmpresa}
                onChange={(e) => setNombreEmpresa(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">RFC</label>
                <input
                  type="text"
                  value={rfc}
                  onChange={(e) => setRfc(e.target.value)}
                  className="w-full px-3 py-2 text-xs uppercase font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Teléfono</label>
                <input
                  type="text"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Dirección</label>
              <input
                type="text"
                value={direccion}
                onChange={(e) => setDireccion(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mensaje de Agradecimiento en Ticket</label>
              <input
                type="text"
                value={mensajeTicket}
                onChange={(e) => setMensajeTicket(e.target.value)}
                placeholder="¡Gracias por su compra! Visítenos nuevamente."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">IVA por defecto (%)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={ivaPorcentaje}
                onChange={(e) => setIvaPorcentaje(e.target.value)}
                className="w-32 px-3 py-2 text-xs border border-slate-300 rounded-md tabular-nums"
              />
            </div>

            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
            >
              Guardar Configuración
            </button>
          </form>
        </div>

        {/* Control de Usuarios y Roles */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0F6CBD]" />
            <span>Usuarios y Roles del Sistema ({usuarios.length})</span>
          </h2>

          <form onSubmit={handleUserSubmit} className="space-y-3 bg-slate-50 p-3.5 rounded-md border border-slate-200">
            <div className="text-xs font-semibold text-slate-800">
              {editingUserId ? 'Editar Usuario' : 'Registrar Nuevo Usuario'}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Nombre</label>
                <input
                  type="text"
                  value={nombreUser}
                  onChange={(e) => setNombreUser(e.target.value)}
                  placeholder="Juan Pérez"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Usuario / Login</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="jperez"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Rol de Permisos</label>
              <select
                value={rol}
                onChange={(e) => setRol(e.target.value as 'Administrador' | 'Cajero' | 'Almacenista')}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white font-semibold"
              >
                <option value="Administrador">Administrador (Acceso total)</option>
                <option value="Cajero">Cajero (Punto de Venta y Caja)</option>
                <option value="Almacenista">Almacenista (Inventario y Compras)</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md"
              >
                {editingUserId ? 'Actualizar' : 'Agregar Usuario'}
              </button>
              {editingUserId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingUserId(undefined);
                    setNombreUser('');
                    setUsername('');
                    setRol('Cajero');
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancelar
                </button>
              )}
            </div>
          </form>

          <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
            {usuarios.map((u) => (
              <div key={u.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{u.nombre} (@{u.usuario})</div>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                    <Shield className="w-3 h-3 text-[#0F6CBD]" />
                    {u.rol}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingUserId(u.id);
                    setNombreUser(u.nombre);
                    setUsername(u.usuario);
                    setRol(u.rol);
                  }}
                  className="px-2.5 py-1 font-medium text-[#0F6CBD] bg-blue-50 hover:bg-blue-100 rounded"
                >
                  Editar
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
