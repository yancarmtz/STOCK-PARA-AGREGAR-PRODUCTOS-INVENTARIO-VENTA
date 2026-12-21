using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using StockProWindows.ViewModels;

namespace StockProWindows.Views;

public partial class PosView : UserControl
{
    private readonly Stopwatch _inputStopwatch = new();
    private readonly DispatcherTimer _quietFlushTimer;
    private int _rapidKeyCount;

    public PosView()
    {
        InitializeComponent();
        _quietFlushTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(150) };
        _quietFlushTimer.Tick += async (_, _) =>
        {
            _quietFlushTimer.Stop();
            _rapidKeyCount = 0;
            if (!IsLoaded) return;
            if (DataContext is PosViewModel vm && vm.CodigoEscaneado.Trim().Length >= 6)
            {
                await vm.ProcesarCodigoEscaneadoCommand.ExecuteAsync(null);
                if (IsLoaded)
                    ScannerInputBox.Focus();
            }
        };
        Unloaded += PosView_Unloaded;
        IsVisibleChanged += PosView_IsVisibleChanged;
    }

    private void PosView_Loaded(object sender, RoutedEventArgs e)
    {
        if (IsVisible)
            ScannerInputBox.Focus();
    }

    private void PosView_IsVisibleChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        if (!IsVisible)
        {
            _quietFlushTimer.Stop();
            _rapidKeyCount = 0;
        }
        else if (IsLoaded)
        {
            Dispatcher.BeginInvoke(DispatcherPriority.Input, () =>
            {
                if (IsVisible && IsLoaded)
                    ScannerInputBox.Focus();
            });
        }
    }

    private void PosView_Unloaded(object sender, RoutedEventArgs e)
    {
        _quietFlushTimer.Stop();
        _rapidKeyCount = 0;
    }

    private async void ScannerInputBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (DataContext is not PosViewModel vm) return;

        bool esEnter = e.Key == Key.Enter || e.Key == Key.Return;
        bool esTab = e.Key == Key.Tab && vm.CodigoEscaneado.Trim().Length >= 4;
        if (vm.EsTerminadorValido(esEnter, esTab))
        {
            e.Handled = true;
            _quietFlushTimer.Stop();
            _rapidKeyCount = 0;
            await vm.ProcesarCodigoEscaneadoCommand.ExecuteAsync(null);
            ScannerInputBox.Focus();
            return;
        }

        long elapsed = _inputStopwatch.IsRunning ? _inputStopwatch.ElapsedMilliseconds : long.MaxValue;
        _inputStopwatch.Restart();

        _rapidKeyCount = elapsed <= 95 ? _rapidKeyCount + 1 : 1;

        _quietFlushTimer.Interval = TimeSpan.FromMilliseconds(vm.TiempoPausaSinTerminadorMs);
        _quietFlushTimer.Stop();
        if (_rapidKeyCount >= 6)
            _quietFlushTimer.Start();
    }
}
