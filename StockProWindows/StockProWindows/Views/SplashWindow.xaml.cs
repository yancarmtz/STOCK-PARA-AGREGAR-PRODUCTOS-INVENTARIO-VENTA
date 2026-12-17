using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace StockProWindows.Views;

public partial class SplashWindow : Window
{
    private static readonly SolidColorBrush BrushPendiente = new(Color.FromRgb(0xCB, 0xD5, 0xE1));
    private static readonly SolidColorBrush BrushActivo = new(Color.FromRgb(0x0F, 0x6C, 0xBD));
    private static readonly SolidColorBrush BrushOk = new(Color.FromRgb(0x10, 0xB9, 0x81));
    private static readonly SolidColorBrush BrushTextoOk = new(Color.FromRgb(0x06, 0x5F, 0x46));
    private static readonly SolidColorBrush BrushTextoActivo = new(Color.FromRgb(0x0F, 0x17, 0x2A));
    private static readonly SolidColorBrush BrushTextoGris = new(Color.FromRgb(0x64, 0x74, 0x8B));
    private static readonly SolidColorBrush BrushFondoOk = new(Color.FromRgb(0xEC, 0xFD, 0xF5));
    private static readonly SolidColorBrush BrushBordeOk = new(Color.FromRgb(0xA7, 0xF3, 0xD0));
    private static readonly SolidColorBrush BrushFondoAzul = new(Color.FromRgb(0xEF, 0xF6, 0xFF));
    private static readonly SolidColorBrush BrushBordeAzul = new(Color.FromRgb(0xBF, 0xDB, 0xFE));
    private static readonly SolidColorBrush BrushFondoNeutro = new(Color.FromRgb(0xF8, 0xFA, 0xFC));
    private static readonly SolidColorBrush BrushBordeNeutro = new(Color.FromRgb(0xE2, 0xE8, 0xF0));

    private bool _isClosed;

    public SplashWindow()
    {
        InitializeComponent();
        Closed += (_, _) => _isClosed = true;
    }

    public void ActualizarResumenEscaneres(
        int usbDetectados,
        string? primerUsb,
        int wifiConectados,
        bool redWifiActiva,
        int bluetoothDetectados,
        string? primerBluetooth,
        bool celularQrListo)
    {
        if (_isClosed) return;
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(() =>
                ActualizarResumenEscaneres(
                    usbDetectados,
                    primerUsb,
                    wifiConectados,
                    redWifiActiva,
                    bluetoothDetectados,
                    primerBluetooth,
                    celularQrListo));
            return;
        }

        // USB físico
        if (usbDetectados > 0)
        {
            CardUsb.Background = BrushFondoOk;
            CardUsb.BorderBrush = BrushBordeOk;
            TextoUsb.Text = usbDetectados == 1 && !string.IsNullOrWhiteSpace(primerUsb)
                ? $"✓ {primerUsb}"
                : $"✓ {usbDetectados} conectado(s)";
            TextoUsb.Foreground = BrushTextoOk;
        }
        else
        {
            CardUsb.Background = BrushFondoNeutro;
            CardUsb.BorderBrush = BrushBordeNeutro;
            TextoUsb.Text = "Sin USB (HID listo)";
            TextoUsb.Foreground = BrushTextoGris;
        }

        // Wi-Fi físico / red
        if (wifiConectados > 0)
        {
            CardWifi.Background = BrushFondoOk;
            CardWifi.BorderBrush = BrushBordeOk;
            TextoWifi.Text = $"✓ {wifiConectados} en línea";
            TextoWifi.Foreground = BrushTextoOk;
        }
        else if (redWifiActiva)
        {
            CardWifi.Background = BrushFondoAzul;
            CardWifi.BorderBrush = BrushBordeAzul;
            TextoWifi.Text = "Red lista";
            TextoWifi.Foreground = BrushActivo;
        }
        else
        {
            CardWifi.Background = BrushFondoNeutro;
            CardWifi.BorderBrush = BrushBordeNeutro;
            TextoWifi.Text = "Sin red";
            TextoWifi.Foreground = BrushTextoGris;
        }

        // Bluetooth físico
        if (bluetoothDetectados > 0)
        {
            CardBluetooth.Background = BrushFondoOk;
            CardBluetooth.BorderBrush = BrushBordeOk;
            TextoBluetooth.Text = bluetoothDetectados == 1 && !string.IsNullOrWhiteSpace(primerBluetooth)
                ? $"✓ {primerBluetooth}"
                : $"✓ {bluetoothDetectados} conectado(s)";
            TextoBluetooth.Foreground = BrushTextoOk;
        }
        else
        {
            CardBluetooth.Background = BrushFondoNeutro;
            CardBluetooth.BorderBrush = BrushBordeNeutro;
            TextoBluetooth.Text = "Sin detectar";
            TextoBluetooth.Foreground = BrushTextoGris;
        }

        // Celular mediante QR (flujo existente)
        if (celularQrListo)
        {
            CardCelularQr.Background = BrushFondoAzul;
            CardCelularQr.BorderBrush = BrushBordeAzul;
            TextoCelularQr.Text = "✓ QR listo";
            TextoCelularQr.Foreground = BrushActivo;
        }
        else
        {
            CardCelularQr.Background = BrushFondoNeutro;
            CardCelularQr.BorderBrush = BrushBordeNeutro;
            TextoCelularQr.Text = "En espera";
            TextoCelularQr.Foreground = BrushTextoGris;
        }
    }

    public void ActualizarProgreso(int porcentaje, string mensaje)
    {
        if (_isClosed) return;
        int clamped = Math.Clamp(porcentaje, 0, 100);
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(() => ActualizarProgreso(clamped, mensaje));
            return;
        }

        BarraProgreso.Value = clamped;
        TextoPorcentaje.Text = $"{clamped}%";
        TextoEstado.Text = mensaje;
    }

    public void ActualizarPaso(int numeroPaso, string estado, string? detalle = null)
    {
        if (_isClosed) return;
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(() => ActualizarPaso(numeroPaso, estado, detalle));
            return;
        }

        (Border badge, TextBlock icono, TextBlock texto) = numeroPaso switch
        {
            1 => (BadgePaso1, IconoPaso1, TextoPaso1),
            2 => (BadgePaso2, IconoPaso2, TextoPaso2),
            3 => (BadgePaso3, IconoPaso3, TextoPaso3),
            _ => (BadgePaso4, IconoPaso4, TextoPaso4),
        };

        if (!string.IsNullOrWhiteSpace(detalle))
            texto.Text = detalle;

        switch (estado)
        {
            case "activo":
                badge.Background = BrushActivo;
                icono.Text = "•";
                texto.Foreground = BrushTextoActivo;
                texto.FontWeight = FontWeights.SemiBold;
                break;
            case "ok":
                badge.Background = BrushOk;
                icono.Text = "✓";
                texto.Foreground = BrushTextoOk;
                texto.FontWeight = FontWeights.SemiBold;
                break;
            default:
                badge.Background = BrushPendiente;
                icono.Text = "•";
                texto.Foreground = BrushTextoGris;
                texto.FontWeight = FontWeights.Normal;
                break;
        }
    }

    public async Task CerrarConDesvanecimientoAsync()
    {
        if (_isClosed) return;
        if (!IsLoaded)
        {
            try { Close(); } catch { }
            return;
        }

        var tcs = new TaskCompletionSource();
        var fade = new DoubleAnimation(1.0, 0.0, TimeSpan.FromMilliseconds(180));
        fade.Completed += (_, _) => tcs.TrySetResult();
        BeginAnimation(OpacityProperty, fade);
        await Task.WhenAny(tcs.Task, Task.Delay(350));
        if (!_isClosed)
        {
            try { Close(); } catch { }
        }
    }
}
