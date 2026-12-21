using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using StockProWindows.Models;
using StockProWindows.ViewModels;

namespace StockProWindows.Views;

public partial class InventarioView : UserControl
{
    private InventarioViewModel? _vmSuscrito;

    public InventarioView()
    {
        InitializeComponent();
        DataContextChanged += InventarioView_DataContextChanged;

        CodigoBox.PreviewKeyDown += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.CodigoBarras));
        NombreBox.PreviewKeyDown += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.Nombre));
        CategoriaCombo.AddHandler(System.Windows.Controls.Primitives.TextBoxBase.TextChangedEvent, new TextChangedEventHandler((s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.Categoria))));
        CategoriaCombo.SelectionChanged += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.Categoria));
        PrecioCostoBox.PreviewKeyDown += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.PrecioCosto));
        PrecioVentaBox.PreviewKeyDown += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.PrecioVenta));
        StockActualBox.PreviewKeyDown += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.StockActual));
        StockMinimoBox.PreviewKeyDown += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.StockMinimo));
        StockMaximoBox.PreviewKeyDown += (s, e) => LimpiarErrorSiEscribe(nameof(InventarioViewModel.StockMaximo));
    }

    private void LimpiarErrorSiEscribe(string campo)
    {
        if (DataContext is not InventarioViewModel vm)
            return;

        switch (campo)
        {
            case nameof(InventarioViewModel.CodigoBarras):
                vm.ErrorCodigoBarras = string.Empty;
                break;
            case nameof(InventarioViewModel.Nombre):
                vm.ErrorNombre = string.Empty;
                break;
            case nameof(InventarioViewModel.Categoria):
                vm.ErrorCategoria = string.Empty;
                break;
            case nameof(InventarioViewModel.PrecioCosto):
                vm.ErrorPrecioCosto = string.Empty;
                break;
            case nameof(InventarioViewModel.PrecioVenta):
                vm.ErrorPrecioVenta = string.Empty;
                break;
            case nameof(InventarioViewModel.StockActual):
                vm.ErrorStockActual = string.Empty;
                break;
            case nameof(InventarioViewModel.StockMinimo):
                vm.ErrorStockMinimo = string.Empty;
                break;
            case nameof(InventarioViewModel.StockMaximo):
                vm.ErrorStockMaximo = string.Empty;
                break;
        }
    }

    private void InventarioView_DataContextChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        if (_vmSuscrito is not null)
        {
            _vmSuscrito.ProductoResaltadoSolicitado -= OnProductoResaltadoSolicitado;
            _vmSuscrito.EdicionSolicitada -= OnEdicionSolicitada;
            _vmSuscrito.CampoErrorSolicitado -= OnCampoErrorSolicitado;
        }

        if (e.NewValue is InventarioViewModel vm)
        {
            _vmSuscrito = vm;
            vm.ProductoResaltadoSolicitado += OnProductoResaltadoSolicitado;
            vm.EdicionSolicitada += OnEdicionSolicitada;
            vm.CampoErrorSolicitado += OnCampoErrorSolicitado;

            if (vm.ProductoResaltadoId != 0)
            {
                var prod = vm.Productos.FirstOrDefault(p => p.Id == vm.ProductoResaltadoId);
                if (prod is not null)
                    OnProductoResaltadoSolicitado(prod);
            }
        }
        else
        {
            _vmSuscrito = null;
        }
    }

    private void OnCampoErrorSolicitado(string campo)
    {
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded, () =>
        {
            FrameworkElement? target = campo switch
            {
                nameof(InventarioViewModel.CodigoBarras) => CodigoBox,
                nameof(InventarioViewModel.Nombre) => NombreBox,
                nameof(InventarioViewModel.Categoria) => CategoriaCombo,
                nameof(InventarioViewModel.PrecioCosto) => PrecioCostoBox,
                nameof(InventarioViewModel.PrecioVenta) => PrecioVentaBox,
                nameof(InventarioViewModel.StockActual) => StockActualBox,
                nameof(InventarioViewModel.StockMinimo) => StockMinimoBox,
                nameof(InventarioViewModel.StockMaximo) => StockMaximoBox,
                _ => null
            };
            if (target is not null)
            {
                target.BringIntoView();
                target.Focus();
            }
        });
    }

    private void OnEdicionSolicitada()
    {
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded, () =>
        {
            FormularioScroll.ScrollToTop();
            NombreBox.Focus();
        });
    }

    private void OnProductoResaltadoSolicitado(Producto prod)
    {
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded, () =>
        {
            CatalogoGrid.UpdateLayout();
            CatalogoGrid.ScrollIntoView(prod);
        });
    }

    private async void CodigoBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (DataContext is not InventarioViewModel vm)
            return;

        bool esEnter = e.Key == Key.Enter || e.Key == Key.Return;
        bool esTab = e.Key == Key.Tab;
        if (!vm.EsTerminadorValido(esEnter, esTab))
            return;

        if (esTab && string.IsNullOrWhiteSpace(vm.CodigoBarras))
            return;

        e.Handled = true;
        await vm.ProcesarCodigoEscaneadoInventarioAsync();
    }
}
