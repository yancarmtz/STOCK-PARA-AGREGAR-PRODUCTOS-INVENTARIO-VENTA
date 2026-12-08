import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Barcode,
  CheckCircle2,
  Code2,
  FileSpreadsheet,
  HelpCircle,
  Home,
  Package,
  ScanBarcode,
  Search,
  ShieldCheck,
} from 'lucide-react';

export type AyudaDestino = 'inicio' | 'inventario' | 'pos' | 'reportes' | 'dotnet';

interface AyudaViewProps {
  onNavigate: (section: AyudaDestino) => void;
}

type TopicId =
  | 'todas'
  | 'escaner'
  | 'inicio'
  | 'inventario'
  | 'pos'
  | 'reportes'
  | 'sistema';

interface GuiaPaso {
  titulo: string;
  detalle: string;
}

interface GuiaSeccion {
  id: Exclude<TopicId, 'todas'>;
  numero: string;
  titulo: string;
  resumen: string;
  icon: typeof Home;
  destino?: AyudaDestino;
  destinoLabel?: string;
  pasos: GuiaPaso[];
  ejemplo: string;
  consejo: string;
}

const SECCIONES_GUIA: GuiaSeccion[] = [
  {
    id: 'escaner',
    numero: '01',
    titulo: 'Escáner Rápido (Barra Superior)',
    resumen:
      'Sirve para cobrar o registrar un producto al instante desde cualquier pantalla sin cambiar de pestaña.',
    icon: ScanBarcode,
    destino: 'pos',
    destinoLabel: 'Probar en Punto de Venta',
    pasos: [
      {
        titulo: 'Conecta tu lector USB o Bluetooth',
        detalle:
          'Enchufa tu pistola de código de barras a la computadora. No necesitas instalar drivers raros: funciona como un teclado rápido.',
      },
      {
        titulo: 'Apunta y presiona el gatillo',
        detalle:
          'En cualquier pantalla puedes disparar el lector directo (sin dar clic en "Escanear"), o escribir el código y presionar Enter.',
      },
      {
        titulo: 'Si el producto ya existe',
        detalle:
          'Se abre la ventana de Cobro Rápido para venderlo al instante (o se suma directo al carrito si desmarcaste "Pantalla al escanear").',
      },
      {
        titulo: 'Si el producto es nuevo',
        detalle:
          'Aparece la ventana para buscar su nombre y foto en internet o escribirlos manualmente y guardarlo sin perder tiempo.',
      },
    ],
    ejemplo:
      'Imagina que estás viendo tus ganancias en Inicio y llega un cliente con un paquete de servilletas. Solo pasas el lector por el código 7502234100812: el sistema pita, abre el cobro rápido, confirmas 1 pieza y listo.',
    consejo:
      'Si estás dentro de la pantalla Inventario, el escáner detecta si el producto ya está dado de alta para que no lo registres dos veces.',
  },
  {
    id: 'inicio',
    numero: '02',
    titulo: 'Inicio (Resumen del Negocio y Corte)',
    resumen:
      'Es tu tablero principal: muestra cuánto vendiste hoy, cuánto llevas en el mes, qué te falta surtir y tu ganancia real.',
    icon: Home,
    destino: 'inicio',
    destinoLabel: 'Ir a Inicio',
    pasos: [
      {
        titulo: 'Revisa los 4 cuadros superiores',
        detalle:
          'De un vistazo ves: Ventas del Día, Ventas del Mes, Valor del Inventario (dinero invertido en mercancía) y Ganancia Neta Total.',
      },
      {
        titulo: 'Busca o filtra productos en "Inventario Actual"',
        detalle:
          'Escribe cualquier palabra o código en el buscador, elige una categoría o marca "Solo stock bajo" para ver qué debes volver a comprar.',
      },
      {
        titulo: 'Lee los colores de alerta',
        detalle:
          'Verde significa "En existencia" (hay suficiente). Rojo significa "Stock bajo" (llegó o bajó del mínimo que tú configuraste).',
      },
      {
        titulo: 'Consulta el "Corte de Ventas"',
        detalle:
          'Cambia a la pestaña Corte de Ventas y elige Hoy, Este Mes o Todo para revisar cada venta realizada con fecha, hora y ganancia.',
      },
    ],
    ejemplo:
      'Al cerrar tu tienda en la noche, entras a Inicio → Corte de Ventas → Hoy. Ahí ves que vendiste $850.00 MXN y que tu ganancia limpia (ya quitando lo que te costó la mercancía) fue de $310.00 MXN.',
    consejo:
      'Marca la casilla "Solo stock bajo" antes de ir a surtir con tu proveedor para sacar rápido la lista de lo que te hace falta.',
  },
  {
    id: 'inventario',
    numero: '03',
    titulo: 'Inventario (Registrar, Editar y Catálogo A–Z)',
    resumen:
      'Aquí das de alta productos nuevos, cambias precios o existencias, agregas fotos y revisas tu catálogo ordenado de la A a la Z.',
    icon: Package,
    destino: 'inventario',
    destinoLabel: 'Ir a Inventario',
    pasos: [
      {
        titulo: 'Registra un producto nuevo',
        detalle:
          'Escanea o escribe el código de barras. Si tienes internet, presiona "Buscar en Internet" para llenar nombre, categoría y foto automáticamente. Si el producto no tiene código (como bolsas a granel), presiona "Generar código interno".',
      },
      {
        titulo: 'Qué pasa si el código buscado ya existe',
        detalle:
          'Solo cuando buscas o escaneas un código que ya está registrado, el sistema pita, baja a esa fila en el Catálogo Local, la marca con un recuadro azul y muestra la etiqueta "Ya registrado" más el aviso abajo. Si presionas "Limpiar" o cambias el código, la marca desaparece.',
      },
      {
        titulo: 'Coloca precios y límites de stock',
        detalle:
          'Escribe Precio Costo (lo que pagas), Precio Venta (lo que cobras), Stock Inicial, Stock Mínimo (cuándo avisa en rojo) y Stock Máximo.',
      },
      {
        titulo: 'Agrega o cambia fotografía',
        detalle:
          'Haz clic en el cuadro "Agregar imagen" del formulario o directamente sobre la miniatura de cualquier fila en el Catálogo Local para subir una foto desde tu PC.',
      },
      {
        titulo: 'Edita un producto existente con el lápiz',
        detalle:
          'En la columna Acciones del Catálogo Local, presiona el botón del lápiz (Editar). La pantalla sube sola hasta el formulario con los datos cargados; corrige lo que quieras y presiona "Actualizar Producto".',
      },
      {
        titulo: 'Borra o limpia cuando lo necesites',
        detalle:
          'El bote de basura elimina un producto. El botón "Limpiar" (o "Cancelar") deja las casillas en blanco para capturar otro artículo desde cero.',
      },
    ],
    ejemplo:
      'Compras una caja nueva de vasos térmicos que te cuesta $24.00 cada paquete y lo vendes en $42.00. Escribes su código, pones Costo 24, Venta 42, Stock Inicial 30 y Stock Mínimo 10. Cuando vendas 20 paquetes y queden 10, se pondrá en rojo para avisarte.',
    consejo:
      'Todos los productos del Catálogo Local se acomodan automáticamente en orden alfabético de la A a la Z para que los encuentres más fácil.',
  },
  {
    id: 'pos',
    numero: '04',
    titulo: 'Punto de Venta (Cobrar y Reabastecer)',
    resumen:
      'Es tu caja registradora: arma cuentas de varios productos, calcula el cambio exacto en pesos (MXN) y descuenta el stock al instante.',
    icon: Barcode,
    destino: 'pos',
    destinoLabel: 'Ir a Punto de Venta',
    pasos: [
      {
        titulo: 'Elige "Modo Venta" para cobrar clientes',
        detalle:
          'Escanea los productos uno por uno o escríbelos en la caja de lector + Enter. En la lista del carrito puedes sumar (+), restar (-) o quitar (X) piezas.',
      },
      {
        titulo: 'Usa "Pantalla al escanear" a tu gusto',
        detalle:
          'Si está marcada, al escanear se abre una ventana grande con foto, precio y botones para cobrar rápido. Si la desmarcas, cada escaneo mete 1 pieza directo al carrito sin abrir ventanas.',
      },
      {
        titulo: 'Calcula el cambio y cobra',
        detalle:
          'En el cuadro derecho escribe con cuánto te paga el cliente en "Efectivo recibido" (por ejemplo 200). El sistema calcula el Cambio automático y al dar clic en "Completar Venta y Cobrar" registra la venta.',
      },
      {
        titulo: 'Cambia a "Modo Reabastecer" cuando llegue mercancía',
        detalle:
          'Cuando surtas tu tienda, activa "Modo Reabastecer": cada producto que escanees sumará unidades a tu inventario en vez de cobrarlas.',
      },
    ],
    ejemplo:
      'Un cliente lleva 2 paquetes de servilletas ($34.00 c/u = $68.00) y 1 vaso térmico ($42.00). El total a pagar es $110.00. Escribes 200 en Efectivo recibido; la pantalla te marca Cambio: $90.00 MXN. Presionas Completar Venta y listo.',
    consejo:
      'Si intentas vender más piezas de las que tienes en existencia, el sistema te avisa para evitar errores en tu inventario.',
  },
  {
    id: 'reportes',
    numero: '05',
    titulo: 'Reportes Excel y Respaldos (.xlsx)',
    resumen:
      'Descarga toda tu tienda en un archivo Excel real, edita muchos productos rápido en tu computadora y vuelve a subir el archivo para actualizar todo.',
    icon: FileSpreadsheet,
    destino: 'reportes',
    destinoLabel: 'Ir a Reportes Excel',
    pasos: [
      {
        titulo: 'Descarga tu respaldo Excel (.xlsx)',
        detalle:
          'Presiona "Descargar Respaldo Excel (.xlsx)" (arriba en Reportes o abajo en el menú izquierdo). Se genera un archivo con Resumen General, Historial Ventas y una pestaña por cada producto.',
      },
      {
        titulo: 'Modifica precios o existencias en Excel (opcional)',
        detalle:
          'Abre el archivo en Excel, cambia costos, precios de venta, stock mínimo/máximo o agrega filas nuevas al final, y guarda el archivo.',
      },
      {
        titulo: 'Sube el Excel modificado',
        detalle:
          'Presiona "Subir Excel Modificado (.xlsx)" y elige tu archivo guardado. El sistema lee los cambios y actualiza tu base de datos en segundos.',
      },
    ],
    ejemplo:
      'Tu proveedor subió el precio de 15 productos desechables. En lugar de editar uno por uno, descargas el Excel, cambias las 15 celdas en la tabla, guardas y presionas "Subir Excel Modificado": todos los precios quedan al día.',
    consejo:
      'Descarga un respaldo Excel al final de cada semana y guárdalo en una carpeta segura o USB como copia de seguridad de tu negocio.',
  },
  {
    id: 'sistema',
    numero: '06',
    titulo: 'Pantalla de Inicio Seguro y Versión Windows (.exe)',
    resumen:
      'Al abrir el sistema se revisa que todo esté sano en 5 segundos sin cambiar tus cantidades, y en la vista web puedes descargar el proyecto para Windows.',
    icon: ShieldCheck,
    destino: 'dotnet',
    destinoLabel: 'Ver Proyecto .NET 8 WPF',
    pasos: [
      {
        titulo: 'Revisión automática de 5 segundos al abrir',
        detalle:
          'Cada vez que arranca StockPro Windows, revisa en modo solo lectura que la base de datos, los códigos, los precios y todas las pantallas carguen bien. Nunca borra ni cambia tus existencias.',
      },
      {
        titulo: 'Proyecto .NET 8 WPF para tu programa .exe',
        detalle:
          'En la sección "Código .NET 8 WPF" de esta vista web puedes consultar o descargar la carpeta del programa de escritorio en C# para compilar tu ejecutable nativo en Windows con SQLite.',
      },
    ],
    ejemplo:
      'Si ayer cerraste la computadora rápido, al abrir StockPro hoy la pantalla de carga verifica durante 5 segundos que tus productos, ventas e inventario estén íntegros antes de mostrarte el menú.',
    consejo:
      'Cuando compiles tu archivo .exe final en Windows, el programa funciona 100% sin internet guardando todo en su base de datos local SQLite.',
  },
];

const PREGUNTAS_FRECUENTES = [
  {
    pregunta: '¿La pantalla de carga de 5 segundos modifica mis precios o cantidades?',
    respuesta:
      'No. Únicamente revisa en modo lectura que los registros, la base de datos, los escáneres y las pantallas funcionen bien antes de abrir el sistema.',
  },
  {
    pregunta: '¿Por qué en Inventario salió un recuadro azul con "Ya registrado"?',
    respuesta:
      'Aparece solo cuando buscas o escaneas un código de barras que ya existe en tu catálogo al estar en modo de registro nuevo. Así evitas duplicar productos. Si presionas "Limpiar" o cambias el código, el recuadro se quita.',
  },
  {
    pregunta: '¿Cómo pongo un producto que no trae código de barras impreso?',
    respuesta:
      'En Inventario presiona el botón "Generar código interno". El sistema crea un código válido único para ese artículo y luego puedes imprimirlo o buscarlo por su nombre.',
  },
  {
    pregunta: '¿Qué significan los colores verde y rojo en las tablas?',
    respuesta:
      'Verde significa que tienes suficientes piezas arriba de tu límite. Rojo significa que el producto llegó o bajó de tu "Stock Mínimo" y conviene resurtirlo pronto.',
  },
];

const FILTROS_TEMAS: { id: TopicId; label: string }[] = [
  { id: 'todas', label: 'Todo el manual' },
  { id: 'escaner', label: 'Escáner Rápido' },
  { id: 'inicio', label: 'Inicio' },
  { id: 'inventario', label: 'Inventario' },
  { id: 'pos', label: 'Punto de Venta' },
  { id: 'reportes', label: 'Reportes Excel' },
  { id: 'sistema', label: 'Arranque y .exe' },
];

export function AyudaView({ onNavigate }: AyudaViewProps) {
  const [temaActivo, setTemaActivo] = useState<TopicId>('todas');
  const [busqueda, setBusqueda] = useState('');

  const seccionesFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return SECCIONES_GUIA.filter((sec) => {
      if (temaActivo !== 'todas' && sec.id !== temaActivo) {
        return false;
      }
      if (!q) return true;
      const textoCompleto = [
        sec.titulo,
        sec.resumen,
        sec.ejemplo,
        sec.consejo,
        ...sec.pasos.map((p) => `${p.titulo} ${p.detalle}`),
      ]
        .join(' ')
        .toLowerCase();
      return textoCompleto.includes(q);
    });
  }, [temaActivo, busqueda]);

  const faqsFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return PREGUNTAS_FRECUENTES;
    return PREGUNTAS_FRECUENTES.filter(
      (f) => f.pregunta.toLowerCase().includes(q) || f.respuesta.toLowerCase().includes(q)
    );
  }, [busqueda]);

  return (
    <div className="space-y-6">
      {/* Encabezado y buscador de ayuda */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F6CBD]">
              <HelpCircle className="w-4 h-4 shrink-0" />
              <span>Centro de Ayuda · Guía paso a paso</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Cómo usar StockPro Windows (explicado con manzanitas)
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Aquí tienes explicado de forma sencilla, paso a paso y con ejemplos de tienda, para qué
              sirve cada botón y pantalla del sistema.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('dotnet')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Code2 className="w-4 h-4 text-[#0F6CBD]" />
            Ver código .NET 8 WPF
          </button>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-3 pt-2 border-t border-slate-200">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Busca cualquier duda (ej. cambio, lápiz, ya registrado, excel, código interno)..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {FILTROS_TEMAS.map((tema) => {
              const active = temaActivo === tema.id;
              return (
                <button
                  key={tema.id}
                  type="button"
                  onClick={() => setTemaActivo(tema.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tema.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Guía por módulo */}
      {seccionesFiltradas.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center space-y-3">
          <p className="text-sm font-medium text-slate-700">
            No encontramos coincidencias para &quot;{busqueda}&quot;.
          </p>
          <button
            type="button"
            onClick={() => {
              setBusqueda('');
              setTemaActivo('todas');
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors"
          >
            Mostrar toda la guía
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {seccionesFiltradas.map((sec) => {
            const Icon = sec.icon;
            return (
              <section
                key={sec.id}
                className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
                  <div className="space-y-1 max-w-3xl">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#0F6CBD]">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>Sección {sec.numero}</span>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900">{sec.titulo}</h2>
                    <p className="text-sm text-slate-600 leading-relaxed">{sec.resumen}</p>
                  </div>

                  {sec.destino && sec.destinoLabel && (
                    <button
                      type="button"
                      onClick={() => onNavigate(sec.destino!)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F6CBD] hover:bg-[#0c5aa1] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>{sec.destinoLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Paso a paso */}
                  <div className="lg:col-span-7 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-500">Paso a paso</h3>
                    <ol className="space-y-3">
                      {sec.pasos.map((paso, idx) => (
                        <li key={paso.titulo} className="flex items-start gap-3">
                          <span className="w-6 h-6 rounded-full bg-blue-50 text-[#0F6CBD] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                            {idx + 1}
                          </span>
                          <div className="space-y-0.5">
                            <div className="text-sm font-semibold text-slate-900">
                              {paso.titulo}
                            </div>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              {paso.detalle}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>

                  {/* Ejemplo con manzanitas + Consejo práctico */}
                  <div className="lg:col-span-5 flex flex-col justify-between gap-4 bg-slate-50 rounded-lg p-4">
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-slate-900">
                        Ejemplo con manzanitas
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">{sec.ejemplo}</p>
                    </div>

                    <div className="pt-3 border-t border-slate-200 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <p className="text-xs text-slate-600 leading-relaxed">
                        <strong className="text-slate-800">Tip práctico: </strong>
                        {sec.consejo}
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Dudas rápidas */}
      {faqsFiltradas.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="pb-3 border-b border-slate-200">
            <h2 className="text-base font-bold text-slate-900">Preguntas frecuentes</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Respuestas directas a las dudas más comunes del día a día.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {faqsFiltradas.map((faq) => (
              <div key={faq.pregunta} className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900">{faq.pregunta}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{faq.respuesta}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
