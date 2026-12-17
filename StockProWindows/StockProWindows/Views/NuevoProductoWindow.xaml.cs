using StockProWindows.ViewModels;
using Wpf.Ui.Controls;

namespace StockProWindows.Views;

public partial class NuevoProductoWindow : FluentWindow
{
    private bool _isClosed;

    public NuevoProductoWindow(NuevoProductoModalViewModel viewModel)
    {
        InitializeComponent();
        DataContext = viewModel;
        Closed += (_, _) =>
        {
            _isClosed = true;
            viewModel.DesuscribirEventos();
        };
        viewModel.CerrarSolicitado += ok =>
        {
            if (_isClosed) return;
            _isClosed = true;
            try
            {
                DialogResult = ok;
            }
            catch
            {
                // Ignorar si ya no está abierto como diálogo modal
            }
            try
            {
                Close();
            }
            catch
            {
                // Ignorar si la ventana ya cerró
            }
        };
    }
}
