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
    }

    private void InventarioView_DataContextChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        if (_vmSuscrito is not null)
        {
            _vmSuscrito.ProductoResaltadoSolicitado -= OnProductoResaltadoSolicitado;
            _vmSuscrito.EdicionSolicitada -= OnEdicionSolicitada;
        }

        if (e.NewValue is InventarioViewModel vm)
        {
            _vmSuscrito = vm;
            vm.ProductoResaltadoSolicitado += OnProductoResaltadoSolicitado;
            vm.EdicionSolicitada += OnEdicionSolicitada;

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
