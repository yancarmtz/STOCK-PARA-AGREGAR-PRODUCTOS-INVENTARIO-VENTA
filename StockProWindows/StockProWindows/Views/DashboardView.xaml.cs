using System.Windows.Controls;
using System.Windows.Input;
using StockProWindows.Models;
using StockProWindows.ViewModels;

namespace StockProWindows.Views;

public partial class DashboardView : UserControl
{
    public DashboardView()
    {
        InitializeComponent();
    }

    private async void FilaProducto_PreviewMouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        if (sender is DataGridRow row &&
            row.Item is Producto prod &&
            DataContext is DashboardViewModel vm)
        {
            await vm.SeleccionarProductoParaInventarioAsync(prod);
        }
    }
}
