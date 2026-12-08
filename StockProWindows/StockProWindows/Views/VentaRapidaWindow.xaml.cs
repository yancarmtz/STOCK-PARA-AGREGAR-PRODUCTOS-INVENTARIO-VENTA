using StockProWindows.ViewModels;
using Wpf.Ui.Controls;

namespace StockProWindows.Views;

public partial class VentaRapidaWindow : FluentWindow
{
    public VentaRapidaWindow(VentaRapidaModalViewModel viewModel)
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
