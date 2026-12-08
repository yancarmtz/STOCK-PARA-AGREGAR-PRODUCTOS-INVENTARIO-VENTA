using StockProWindows.ViewModels;
using Wpf.Ui.Controls;

namespace StockProWindows.Views;

public partial class NuevoProductoWindow : FluentWindow
{
    public NuevoProductoWindow(NuevoProductoModalViewModel viewModel)
    {
        InitializeComponent();
        DataContext = viewModel;
        viewModel.CerrarSolicitado += ok =>
        {
            DialogResult = ok;
            Close();
        };
    }
}
