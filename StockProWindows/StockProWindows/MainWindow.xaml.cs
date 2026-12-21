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
    private bool _isClosing;

    public MainWindow(MainViewModel viewModel, IBarcodeScannerService scannerService)
    {
        InitializeComponent();
        _viewModel = viewModel;
        _scannerService = scannerService;
        DataContext = viewModel;

        SourceInitialized += MainWindow_SourceInitialized;
        StateChanged += MainWindow_StateChanged;
        Closing += MainWindow_Closing;
        Closed += MainWindow_Closed;
        PreviewTextInput += MainWindow_PreviewTextInput;
        PreviewKeyDown += MainWindow_PreviewKeyDown;
    }

    private void MainWindow_StateChanged(object? sender, EventArgs e)
    {
        if (_isClosing) return;
        // Evitar que la barra de título quede recortada por el borde invisible de Windows al maximizar
        if (WindowState == WindowState.Maximized)
        {
            RootLayoutGrid.Margin = new Thickness(6, 6, 6, 0);
        }
        else if (WindowState == WindowState.Normal)
        {
            RootLayoutGrid.Margin = new Thickness(0);
        }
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
        MainWindow_StateChanged(this, EventArgs.Empty);
    }

    private void MainWindow_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        _isClosing = true;
        _viewModel.DetenerEnCierre();
    }

    private void MainWindow_Closed(object? sender, EventArgs e)
    {
        _isClosing = true;
        try
        {
            _hwndSource?.RemoveHook(WndProc);
        }
        catch
        {
            // Ignorar al cerrar ventana
        }
        finally
        {
            _hwndSource = null;
        }
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (_isClosing || WindowState == WindowState.Minimized) return IntPtr.Zero;
        if (_scannerService.ProcesarMensajeVentana(msg, wParam, lParam))
            handled = true;
        return IntPtr.Zero;
    }

    private static bool EsCajaDeTextoDedicadaAEscaneo()
    {
        if (Keyboard.FocusedElement is not System.Windows.Controls.TextBox tb)
            return false;

        return tb.Name is "ScannerInputBox" or "CodigoBox";
    }

    private void MainWindow_PreviewTextInput(object sender, TextCompositionEventArgs e)
    {
        if (_isClosing || WindowState == WindowState.Minimized) return;
        bool hayTextBoxEnfocado = Keyboard.FocusedElement is System.Windows.Controls.TextBox;

        // Si el foco está en un TextBox NO destinado a escaneo (ej. buscador o efectivo recibido),
        // interceptamos únicamente si el dispositivo físico reconocido/calibrado es un escáner.
        if (hayTextBoxEnfocado)
        {
            if (!EsCajaDeTextoDedicadaAEscaneo() && _scannerService.UltimaTeclaFueDeEscanerReconocido)
            {
                _scannerService.ProcesarTeclaHidGlobal(e.Text, esTerminador: false);
                e.Handled = true;
            }
            return;
        }

        _scannerService.ProcesarTeclaHidGlobal(e.Text, esTerminador: false);
    }

    private void MainWindow_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (_isClosing || WindowState == WindowState.Minimized) return;
        bool esEnter = e.Key == Key.Return || e.Key == Key.Enter;
        bool esTab = e.Key == Key.Tab;

        if (!esEnter && !esTab)
            return;

        if (!_scannerService.EsTerminadorConfigurado(esEnter, esTab))
        {
            _scannerService.ProcesarTeclaHidGlobal(null, esTerminador: false);
            return;
        }

        bool hayTextBoxEnfocado = Keyboard.FocusedElement is System.Windows.Controls.TextBox;
        if (hayTextBoxEnfocado)
        {
            if (!EsCajaDeTextoDedicadaAEscaneo() && _scannerService.UltimaTeclaFueDeEscanerReconocido)
            {
                if (_scannerService.ProcesarTeclaHidGlobal(null, esTerminador: true))
                    e.Handled = true;
            }
            return;
        }

        if (_scannerService.ProcesarTeclaHidGlobal(null, esTerminador: true))
            e.Handled = true;
    }
}
