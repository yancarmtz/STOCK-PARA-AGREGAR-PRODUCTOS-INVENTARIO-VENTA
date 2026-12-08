using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Wpf.Ui.Controls;

namespace StockProWindows.ViewModels;

public class GuiaPasoItem
{
    public string Numero { get; init; } = string.Empty;
    public string Titulo { get; init; } = string.Empty;
    public string Detalle { get; init; } = string.Empty;
}

public class GuiaSeccionItem
{
    public string Id { get; init; } = string.Empty;
    public string Numero { get; init; } = string.Empty;
    public string Titulo { get; init; } = string.Empty;
    public string Resumen { get; init; } = string.Empty;
    public string? Destino { get; init; }
    public string? DestinoLabel { get; init; }
    public bool TieneDestino => !string.IsNullOrWhiteSpace(Destino);
    public List<GuiaPasoItem> Pasos { get; init; } = [];
    public string Ejemplo { get; init; } = string.Empty;
    public string Consejo { get; init; } = string.Empty;
}

public class FaqItem
{
    public string Pregunta { get; init; } = string.Empty;
    public string Respuesta { get; init; } = string.Empty;
}

public partial class AyudaViewModel : ObservableObject
{
    private readonly List<GuiaSeccionItem> _todasLasSecciones;
    private readonly List<FaqItem> _todasLasFaqs;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(TemaTodasAppearance))]
    [NotifyPropertyChangedFor(nameof(TemaEscanerAppearance))]
    [NotifyPropertyChangedFor(nameof(TemaInicioAppearance))]
    [NotifyPropertyChangedFor(nameof(TemaInventarioAppearance))]
    [NotifyPropertyChangedFor(nameof(TemaPosAppearance))]
    [NotifyPropertyChangedFor(nameof(TemaReportesAppearance))]
    [NotifyPropertyChangedFor(nameof(TemaSistemaAppearance))]
    private string temaActivo = "Todas";

    public ControlAppearance TemaTodasAppearance => TemaActivo == "Todas" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TemaEscanerAppearance => TemaActivo == "escaner" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TemaInicioAppearance => TemaActivo == "inicio" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TemaInventarioAppearance => TemaActivo == "inventario" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TemaPosAppearance => TemaActivo == "pos" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TemaReportesAppearance => TemaActivo == "reportes" ? ControlAppearance.Primary : ControlAppearance.Secondary;
    public ControlAppearance TemaSistemaAppearance => TemaActivo == "sistema" ? ControlAppearance.Primary : ControlAppearance.Secondary;

    [ObservableProperty]
    private string textoBusqueda = string.Empty;

    public ObservableCollection<GuiaSeccionItem> SeccionesFiltradas { get; } = [];
    public ObservableCollection<FaqItem> FaqsFiltradas { get; } = [];

    public bool SinResultados => SeccionesFiltradas.Count == 0;

    public event Func<string, Task>? SolicitarNavegacion;

    public AyudaViewModel()
    {
        _todasLasSecciones =
        [
            new GuiaSeccionItem
            {
                Id = "escaner",
                Numero = "01",
                Titulo = "Escáner Rápido (Barra Superior)",
                Resumen = "Sirve para cobrar o registrar un producto al instante desde cualquier pantalla sin cambiar de pestaña.",
                Destino = "POS",
                DestinoLabel = "Ir a Punto de Venta",
                Pasos =
                [
                    new GuiaPasoItem
                    {
                        Numero = "1",
                        Titulo = "Conecta tu lector USB o Bluetooth",
                        Detalle = "Enchufa tu lector de código de barras a Windows. No necesitas drivers especiales: funciona como un teclado rápido."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "2",
                        Titulo = "Apunta y presiona el gatillo",
                        Detalle = "Desde cualquier pantalla puedes disparar el lector directo (sin dar clic en 'Escanear'), o escribir el código y presionar Enter."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "3",
                        Titulo = "Si el producto ya existe",
                        Detalle = "Se abre la ventana de Cobro Rápido para venderlo al instante (o se suma directo al carrito si desmarcaste 'Pantalla al escanear')."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "4",
                        Titulo = "Si el producto es nuevo",
                        Detalle = "Se abre la ventana para buscar su nombre e imagen en internet o escribirlos manualmente y guardarlo en SQLite."
                    }
                ],
                Ejemplo = "Imagina que estás viendo tus ventas del día en Inicio y llega un cliente con unas servilletas. Solo pasas el lector por el código 7502234100812: el sistema pita, abre la ventana de cobro rápido, confirmas 1 pieza y listo.",
                Consejo = "Si estás dentro de Inventario, el escáner revisa si el producto ya está dado de alta para que no lo registres dos veces."
            },
            new GuiaSeccionItem
            {
                Id = "inicio",
                Numero = "02",
                Titulo = "Inicio (Resumen del Negocio y Corte)",
                Resumen = "Es tu tablero principal: muestra cuánto vendiste hoy, cuánto llevas en el mes, qué te falta surtir y tu ganancia real.",
                Destino = "Inicio",
                DestinoLabel = "Ir a Inicio",
                Pasos =
                [
                    new GuiaPasoItem
                    {
                        Numero = "1",
                        Titulo = "Revisa los 4 cuadros superiores",
                        Detalle = "Ves de inmediato: Ventas del Día (MXN), Ventas del Mes (MXN), Valor Inventario (MXN) y Ganancia Neta Total."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "2",
                        Titulo = "Busca o filtra en 'Inventario Actual'",
                        Detalle = "Escribe cualquier palabra o código en el buscador, elige una categoría o marca 'Solo stock bajo' para ver qué debes surtir."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "3",
                        Titulo = "Lee los colores de alerta",
                        Detalle = "Verde indica 'En existencia'. Rojo indica 'Stock bajo' (llegó o bajó del Stock Mínimo que configuraste)."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "4",
                        Titulo = "Consulta 'Corte de Ventas Recientes'",
                        Detalle = "Cambia a la pestaña de corte y filtra por Hoy, Este Mes o Todo para revisar cada venta con fecha, hora y ganancia."
                    }
                ],
                Ejemplo = "Al cerrar tu tienda en la noche, entras a Inicio y revisas las tarjetas y el corte de Hoy. Ahí ves exactamente cuánto entró de dinero y cuánto ganaste descontando el costo.",
                Consejo = "Marca 'Solo stock bajo' antes de hacer pedido a tu proveedor para ver en segundos qué artículos se están agotando."
            },
            new GuiaSeccionItem
            {
                Id = "inventario",
                Numero = "03",
                Titulo = "Inventario (Registrar, Editar y Catálogo A–Z)",
                Resumen = "Aquí agregas productos nuevos, cambias precios o existencias, pones fotos y ves todo tu catálogo ordenado de la A a la Z.",
                Destino = "Inventario",
                DestinoLabel = "Ir a Inventario",
                Pasos =
                [
                    new GuiaPasoItem
                    {
                        Numero = "1",
                        Titulo = "Registra un producto nuevo",
                        Detalle = "Escanea o escribe el código de barras. Con internet puedes presionar 'Buscar en Internet' para llenar nombre, categoría y foto; si no tiene código, usa 'Generar código interno'."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "2",
                        Titulo = "Si el código buscado ya existe",
                        Detalle = "Solo cuando buscas o escaneas un código que ya existe al registrar un producto nuevo, el sistema pita, baja a esa fila en el Catálogo Local, la marca con un recuadro azul, muestra 'Ya registrado' y el aviso abajo. Al presionar 'Limpiar' o cambiar el código, la marca desaparece."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "3",
                        Titulo = "Coloca precios y límites de stock",
                        Detalle = "Captura Precio Costo (lo que pagas), Precio Venta (lo que cobras), Stock Inicial, Stock Mínimo (alerta roja) y Stock Máximo."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "4",
                        Titulo = "Agrega o cambia fotografía",
                        Detalle = "Haz clic en el cuadro '+ Agregar imagen' o sobre la foto de cualquier fila en el Catálogo Local para elegir una imagen desde tu PC."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "5",
                        Titulo = "Edita o elimina un producto",
                        Detalle = "Presiona el botón 'Editar' en la columna Acciones: el formulario sube solo con sus datos listos para corregir y guardar. Usa 'Eliminar' para borrar o 'Limpiar' para vaciar las casillas."
                    }
                ],
                Ejemplo = "Compras un paquete nuevo de vasos que te cuesta $24.00 y lo vendes en $42.00. Escribes su código, pones Costo 24, Venta 42, Stock Inicial 30 y Stock Mínimo 10. Cuando queden 10 o menos, la fila se pondrá roja.",
                Consejo = "Todos los productos del Catálogo Local se acomodan automáticamente en orden alfabético de la A a la Z."
            },
            new GuiaSeccionItem
            {
                Id = "pos",
                Numero = "04",
                Titulo = "Punto de Venta (Cobrar y Reabastecer)",
                Resumen = "Es tu caja registradora: arma cuentas de varios productos, calcula el cambio exacto en MXN y descuenta el stock al instante.",
                Destino = "POS",
                DestinoLabel = "Ir a Punto de Venta",
                Pasos =
                [
                    new GuiaPasoItem
                    {
                        Numero = "1",
                        Titulo = "Escanea productos para cobrar",
                        Detalle = "En modo normal escanea los artículos o escríbelos + Enter. En el carrito puedes usar + para sumar, - para restar o X para quitar un producto."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "2",
                        Titulo = "Usa 'Pantalla al escanear' a tu gusto",
                        Detalle = "Si está marcada, abre la ventana rápida con foto y botones de cobro. Si la desmarcas, cada escaneo agrega 1 pieza directo al carrito para cobrar más rápido."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "3",
                        Titulo = "Calcula el cambio y cobra",
                        Detalle = "En el panel derecho escribe cuánto entrega el cliente en Efectivo recibido (ej. 200). El programa calcula el Cambio exacto y al presionar 'Completar Venta y Cobrar' descuenta el stock."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "4",
                        Titulo = "Usa 'Modo Reabastecer' cuando llegue mercancía",
                        Detalle = "Marca la casilla 'Modo Reabastecer' cuando recibas mercancía nueva; cada producto escaneado sumará existencias a tu inventario en vez de venderse."
                    }
                ],
                Ejemplo = "Un cliente lleva 2 paquetes de servilletas ($34.00 c/u = $68.00) y 1 vaso térmico ($42.00). El total es $110.00. Escribes 200 en efectivo recibido; ves Cambio: $90.00 MXN, cobras y listo.",
                Consejo = "El sistema nunca te deja cobrar más piezas de las disponibles en inventario para evitar errores de conteo."
            },
            new GuiaSeccionItem
            {
                Id = "reportes",
                Numero = "05",
                Titulo = "Reportes Excel y Respaldos (.xlsx)",
                Resumen = "Descarga todo tu inventario y ventas en Excel, haz cambios masivos cómodamente y vuelve a subir el archivo para actualizar SQLite.",
                Destino = "Reportes",
                DestinoLabel = "Ir a Reportes Excel",
                Pasos =
                [
                    new GuiaPasoItem
                    {
                        Numero = "1",
                        Titulo = "Descarga tu respaldo Excel (.xlsx)",
                        Detalle = "Presiona 'Descargar Respaldo Excel (.xlsx)' (arriba en Reportes o abajo en la barra lateral). Se guarda un libro con Resumen General, Historial Ventas y una hoja por cada producto."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "2",
                        Titulo = "Edita precios o existencias en Excel (opcional)",
                        Detalle = "Abre el archivo en Excel, actualiza costos, precios de venta, stock mínimo/máximo o agrega filas nuevas al final, y guarda los cambios."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "3",
                        Titulo = "Sube el Excel modificado",
                        Detalle = "Presiona 'Subir Excel Modificado (.xlsx)' y elige tu archivo guardado. El sistema actualiza automáticamente tu base de datos SQLite."
                    }
                ],
                Ejemplo = "Subió el precio de 15 productos desechables. Descargas el Excel, cambias las 15 celdas de precio, guardas y presionas 'Subir Excel Modificado (.xlsx)': todo queda actualizado al instante.",
                Consejo = "Guarda un respaldo Excel cada semana en una memoria USB o carpeta segura como copia de seguridad de tu tienda."
            },
            new GuiaSeccionItem
            {
                Id = "sistema",
                Numero = "06",
                Titulo = "Revisión Automática al Abrir (Solo Lectura)",
                Resumen = "Al iniciar StockPro Windows, la pantalla de carga revisa durante 5 segundos que tu base de datos SQLite y todas las opciones funcionen bien.",
                Destino = null,
                DestinoLabel = null,
                Pasos =
                [
                    new GuiaPasoItem
                    {
                        Numero = "1",
                        Titulo = "Chequeo de integridad SQLite sin alterar datos",
                        Detalle = "Verifica el archivo local inventario.db y revisa en modo solo lectura que no falten nombres, códigos o montos válidos. Nunca modifica tus cantidades ni precios."
                    },
                    new GuiaPasoItem
                    {
                        Numero = "2",
                        Titulo = "Detección de escáneres y carga de módulos",
                        Detalle = "Comprueba los lectores USB/COM en Windows y deja precargadas todas las vistas (Inicio, Inventario, Punto de Venta, Reportes Excel y Ayuda) antes de mostrar el menú."
                    }
                ],
                Ejemplo = "Si ayer cerraste la computadora de golpe, al abrir StockPro hoy la pantalla de carga comprueba durante 5 segundos que tu base de datos SQLite esté íntegra antes de dejarte trabajar.",
                Consejo = "Todo tu negocio funciona 100% sin internet; solo se usa conexión si decides presionar 'Buscar en Internet' al registrar un código nuevo."
            }
        ];

        _todasLasFaqs =
        [
            new FaqItem
            {
                Pregunta = "¿La pantalla de carga de 5 segundos modifica mis precios o cantidades?",
                Respuesta = "No. Únicamente revisa en modo solo lectura que la base de datos SQLite, los escáneres y las pantallas carguen correctamente."
            },
            new FaqItem
            {
                Pregunta = "¿Por qué en Inventario salió un recuadro azul con 'Ya registrado'?",
                Respuesta = "Aparece solo cuando buscas o escaneas un código que ya existe en tu catálogo estando en modo de registro nuevo. Así evitas duplicar artículos. Al presionar 'Limpiar' o cambiar el código, se quita."
            },
            new FaqItem
            {
                Pregunta = "¿Cómo registro un producto que no trae código de barras impreso?",
                Respuesta = "En Inventario presiona el botón 'Generar código interno'. Se crea un código EAN-13 válido único para ese producto."
            },
            new FaqItem
            {
                Pregunta = "¿Qué significan los colores verde y rojo en las tablas?",
                Respuesta = "Verde significa que hay existencias suficientes arriba de tu límite. Rojo significa que el producto llegó o bajó de su 'Stock Mínimo' y conviene resurtirlo."
            }
        ];

        AplicarFiltro();
    }

    partial void OnTemaActivoChanged(string value) => AplicarFiltro();

    partial void OnTextoBusquedaChanged(string value) => AplicarFiltro();

    [RelayCommand]
    public void SeleccionarTema(string tema)
    {
        TemaActivo = string.IsNullOrWhiteSpace(tema) ? "Todas" : tema;
    }

    [RelayCommand]
    public void MostrarTodo()
    {
        TemaActivo = "Todas";
        TextoBusqueda = string.Empty;
    }

    [RelayCommand]
    public async Task IrASeccionAsync(string? destino)
    {
        if (string.IsNullOrWhiteSpace(destino) || SolicitarNavegacion is null)
            return;

        await SolicitarNavegacion.Invoke(destino);
    }

    private void AplicarFiltro()
    {
        string q = TextoBusqueda.Trim();

        SeccionesFiltradas.Clear();
        foreach (var sec in _todasLasSecciones)
        {
            if (!string.Equals(TemaActivo, "Todas", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(sec.Id, TemaActivo, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (!string.IsNullOrWhiteSpace(q))
            {
                bool match =
                    sec.Titulo.Contains(q, StringComparison.CurrentCultureIgnoreCase) ||
                    sec.Resumen.Contains(q, StringComparison.CurrentCultureIgnoreCase) ||
                    sec.Ejemplo.Contains(q, StringComparison.CurrentCultureIgnoreCase) ||
                    sec.Consejo.Contains(q, StringComparison.CurrentCultureIgnoreCase) ||
                    sec.Pasos.Any(p =>
                        p.Titulo.Contains(q, StringComparison.CurrentCultureIgnoreCase) ||
                        p.Detalle.Contains(q, StringComparison.CurrentCultureIgnoreCase));

                if (!match) continue;
            }

            SeccionesFiltradas.Add(sec);
        }

        FaqsFiltradas.Clear();
        foreach (var faq in _todasLasFaqs)
        {
            if (string.IsNullOrWhiteSpace(q) ||
                faq.Pregunta.Contains(q, StringComparison.CurrentCultureIgnoreCase) ||
                faq.Respuesta.Contains(q, StringComparison.CurrentCultureIgnoreCase))
            {
                FaqsFiltradas.Add(faq);
            }
        }

        OnPropertyChanged(nameof(SinResultados));
    }
}
