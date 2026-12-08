using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using StockProWindows.Services;
using StockProWindows.ViewModels;
using Wpf.Ui.Controls;

namespace StockProWindows;

public partial class MainWindow : FluentWindow
{
    private readonly IBarcodeScannerService _scannerService;
    private readonly MainViewModel _viewModel;
    private HwndSource? _hwndSource;

    public MainWindow(MainViewModel viewModel, IBarcodeScannerService scannerService)
    {
        InitializeComponent();
        _viewModel = viewModel;
        _scannerService = scannerService;
        DataContext = viewModel;

        SourceInitialized += MainWindow_SourceInitialized;
        PreviewTextInput += MainWindow_PreviewTextInput;
        PreviewKeyDown += MainWindow_PreviewKeyDown;
    }

    private void MainWindow_SourceInitialized(object? sender, EventArgs e)
    {
        var helper = new WindowInteropHelper(this);
        _hwndSource = HwndSource.FromHwnd(helper.Handle);
        if (_hwndSource is not null)
        {
            _hwndSource.AddHook(WndProc);
            _scannerService.RegistrarRawInput(helper.Handle);
        }
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (_scannerService.ProcesarMensajeVentana(msg, wParam, lParam))
            handled = true;
        return IntPtr.Zero;
    }

    private void MainWindow_PreviewTextInput(object sender, TextCompositionEventArgs e)
    {
        // Escucha global en toda la app cuando no se escribe manualmente en un TextBox
        if (Keyboard.FocusedElement is not System.Windows.Controls.TextBox)
        {
            _scannerService.ProcesarTeclaHidGlobal(e.Text, esTerminador: false);
        }
    }

    private void MainWindow_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (Keyboard.FocusedElement is not System.Windows.Controls.TextBox &&
            (e.Key == Key.Return || e.Key == Key.Enter || e.Key == Key.Tab))
        {
            if (_scannerService.ProcesarTeclaHidGlobal(null, esTerminador: true))
                e.Handled = true;
        }
    }
}
