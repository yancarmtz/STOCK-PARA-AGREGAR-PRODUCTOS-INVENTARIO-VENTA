using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using QRCoder;
using StockProWindows.Data;
using StockProWindows.Models;

namespace StockProWindows.Services;

public sealed record DesktopPhotoContextInfo(
    bool CanAcceptPhoto,
    string TargetType,
    string TargetLabel,
    string Barcode,
    string ProductName,
    bool HasPhoto);

public interface IMobileWifiScannerService : IDisposable
{
    bool EstaActivo { get; }
    bool HttpsActivo { get; }
    int PuertoHttp { get; }
    int PuertoHttps { get; }
    string UrlHttpPrincipal { get; }
    string UrlHttpsPrincipal { get; }
    string UrlEmparejamientoHttp { get; }
    string UrlEmparejamientoHttps { get; }
    IReadOnlyList<string> IpsLocales { get; }
    event Action? RedActualizada;

    void Iniciar();
    void Detener();
    byte[] GenerarQrEmparejamientoPng(string url);
    void ActualizarContextoFotoDesktop(
        bool canAcceptPhoto,
        string targetType,
        string targetLabel,
        string barcode,
        string productName,
        bool hasPhoto);
    DesktopPhotoContextInfo ObtenerContextoFotoDesktop();
    void EnviarAlertaStockMovil(
        string kind,
        string severity,
        string title,
        string message,
        string productName,
        string barcode,
        int stockActual,
        int stockMinimo,
        int enCarrito,
        int stockRestante);
}

public class MobileWifiScannerService : IMobileWifiScannerService
{
    private sealed class WsClientSession
    {
        public string DeviceId { get; init; } = string.Empty;
        public Stream Stream { get; init; } = Stream.Null;
        public SemaphoreSlim WriteLock { get; } = new(1, 1);
    }

    private readonly IBarcodeScannerService _scannerService;
    private readonly IServiceProvider _serviceProvider;
    private readonly ConcurrentDictionary<string, WsClientSession> _wsSessions = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, DateTime> _ultimoHeartbeatUtc = new(StringComparer.OrdinalIgnoreCase);

    private TcpListener? _httpListener;
    private TcpListener? _httpsListener;
    private CancellationTokenSource? _cts;
    private X509Certificate2? _localCert;
    private byte[]? _zxingBundleBytes;
    private System.Timers.Timer? _heartbeatTimer;
    private System.Timers.Timer? _networkDebounceTimer;
    private bool _suscritoRed;
    private volatile bool _disposed;
    private volatile string? _ultimoCodigoActivoJson;
    private volatile DesktopPhotoContextInfo _desktopPhotoContext = new(
        false, "none", "Inicio", string.Empty, string.Empty, false);

    public bool EstaActivo { get; private set; }
    public bool HttpsActivo { get; private set; }
    public int PuertoHttp { get; private set; } = 5842;
    public int PuertoHttps { get; private set; } = 5843;
    public IReadOnlyList<string> IpsLocales { get; private set; } = [];
    public event Action? RedActualizada;

    public string UrlHttpPrincipal =>
        IpsLocales.Count > 0 ? $"http://{IpsLocales[0]}:{PuertoHttp}/scanner" : $"http://127.0.0.1:{PuertoHttp}/scanner";

    public string UrlHttpsPrincipal =>
        IpsLocales.Count > 0 ? $"https://{IpsLocales[0]}:{PuertoHttps}/scanner" : $"https://127.0.0.1:{PuertoHttps}/scanner";

    public string UrlEmparejamientoHttp => UrlHttpPrincipal;
    public string UrlEmparejamientoHttps => UrlHttpsPrincipal;

    private static readonly string CertFilePath =
        AppStoragePaths.LocalCertFilePath;

    public MobileWifiScannerService(
        IBarcodeScannerService scannerService,
        IServiceProvider serviceProvider)
    {
        _scannerService = scannerService;
        _serviceProvider = serviceProvider;

        _scannerService.PingDispositivoRemotoSolicitado += OnPingSolicitadoAsync;
        _scannerService.CodigoActivoMovilSolicitado += OnCodigoActivoMovilSolicitadoAsync;
    }

    private async Task OnPingSolicitadoAsync(string deviceId)
    {
        if (_wsSessions.TryGetValue(deviceId, out var session))
        {
            string payload = JsonSerializer.Serialize(new
            {
                type = "ping",
                message = "Prueba de conexión desde StockPro Windows"
            });
            await EnviarTextoWebSocketAsync(session, payload);
        }
    }

    private async Task OnCodigoActivoMovilSolicitadoAsync(string codigo, string nombre, bool existe, bool tieneFoto, bool solicitarFoto, bool fotoEliminada)
    {
        string payload = JsonSerializer.Serialize(new
        {
            type = "active_barcode",
            barcode = codigo,
            nombre = nombre ?? string.Empty,
            found = existe,
            hasPhoto = fotoEliminada ? false : tieneFoto,
            photoRemoved = fotoEliminada,
            requestPhoto = solicitarFoto
        });
        _ultimoCodigoActivoJson = payload;

        foreach (var session in _wsSessions.Values)
        {
            await EnviarTextoWebSocketAsync(session, payload);
        }
    }

    public DesktopPhotoContextInfo ObtenerContextoFotoDesktop() => _desktopPhotoContext;

    public void ActualizarContextoFotoDesktop(
        bool canAcceptPhoto,
        string targetType,
        string targetLabel,
        string barcode,
        string productName,
        bool hasPhoto)
    {
        var next = new DesktopPhotoContextInfo(
            canAcceptPhoto,
            string.IsNullOrWhiteSpace(targetType) ? "none" : targetType.Trim(),
            targetLabel ?? string.Empty,
            (barcode ?? string.Empty).Trim(),
            (productName ?? string.Empty).Trim(),
            hasPhoto);
        _desktopPhotoContext = next;

        string payload = SerializarContextoFotoDesktop(next);
        foreach (var session in _wsSessions.Values)
        {
            _ = EnviarTextoWebSocketAsync(session, payload);
        }
    }

    private static string SerializarContextoFotoDesktop(DesktopPhotoContextInfo ctx) =>
        JsonSerializer.Serialize(new
        {
            type = "photo_context",
            canAcceptPhoto = ctx.CanAcceptPhoto,
            targetType = ctx.TargetType,
            targetLabel = ctx.TargetLabel,
            barcode = ctx.Barcode,
            productName = ctx.ProductName,
            hasPhoto = ctx.HasPhoto
        });

    public void EnviarAlertaStockMovil(
        string kind,
        string severity,
        string title,
        string message,
        string productName,
        string barcode,
        int stockActual,
        int stockMinimo,
        int enCarrito,
        int stockRestante)
    {
        if (string.IsNullOrWhiteSpace(message))
            return;

        string payload = JsonSerializer.Serialize(new
        {
            type = "stock_alert",
            kind = string.IsNullOrWhiteSpace(kind) ? "low_stock" : kind,
            severity = string.Equals(severity, "danger", StringComparison.OrdinalIgnoreCase) ? "danger" : "warning",
            title = string.IsNullOrWhiteSpace(title) ? "Aviso de stock" : title,
            message,
            productName = productName ?? string.Empty,
            barcode = barcode ?? string.Empty,
            stockActual = Math.Max(0, stockActual),
            stockMinimo = Math.Max(0, stockMinimo),
            enCarrito = Math.Max(0, enCarrito),
            stockRestante = Math.Max(0, stockRestante),
            timestamp = DateTime.UtcNow.ToString("O")
        });

        foreach (var session in _wsSessions.Values)
        {
            _ = EnviarTextoWebSocketAsync(session, payload);
        }
    }

    public void Iniciar()
    {
        if (EstaActivo)
            return;

        if (!_scannerService.Configuracion.ServidorWifiHabilitado)
        {
            _scannerService.RegistrarLog("Servidor Wi-Fi", "Android Wi-Fi",
                "El servidor receptor para teléfonos Android está deshabilitado en configuración.", "Info");
            return;
        }

        PuertoHttp = _scannerService.Configuracion.PuertoHttpWifi;
        PuertoHttps = _scannerService.Configuracion.PuertoHttpsWifi;
        IpsLocales = ObtenerIpsLocales();
        _zxingBundleBytes = CargarZxingEmbebido();
        _cts = new CancellationTokenSource();

        try
        {
            _httpListener = new TcpListener(IPAddress.Any, PuertoHttp);
            _httpListener.Start();
            EstaActivo = true;
            _ = Task.Run(() => AcceptLoopAsync(_httpListener, isTls: false, _cts.Token));
        }
        catch (Exception ex)
        {
            EstaActivo = false;
            _scannerService.RegistrarLog("Servidor Wi-Fi HTTP", $"Puerto {PuertoHttp}",
                $"No se pudo iniciar el servidor HTTP para Android en el puerto {PuertoHttp}: {ex.Message}");
        }

        try
        {
            _localCert = ObtenerOCrearCertificadoLocal();
            _httpsListener = new TcpListener(IPAddress.Any, PuertoHttps);
            _httpsListener.Start();
            HttpsActivo = true;
            _ = Task.Run(() => AcceptLoopAsync(_httpsListener, isTls: true, _cts.Token));
        }
        catch (Exception ex)
        {
            HttpsActivo = false;
            _scannerService.RegistrarLog("Servidor Wi-Fi HTTPS", $"Puerto {PuertoHttps}",
                $"No se pudo iniciar HTTPS para cámara web en puerto {PuertoHttps}: {ex.Message}", "Advertencia");
        }

        _heartbeatTimer = new System.Timers.Timer(10_000) { AutoReset = true };
        _heartbeatTimer.Elapsed += (_, _) => RevisarHeartbeats();
        _heartbeatTimer.Start();

        SuscribirCambiosRed();
    }

    private void SuscribirCambiosRed()
    {
        if (_suscritoRed) return;
        _suscritoRed = true;

        _networkDebounceTimer = new System.Timers.Timer(450) { AutoReset = false };
        _networkDebounceTimer.Elapsed += (_, _) => RefrescarIpsRed();

        try
        {
            NetworkChange.NetworkAddressChanged += OnRedCambiada;
            NetworkChange.NetworkAvailabilityChanged += OnDisponibilidadRedCambiada;
        }
        catch
        {
            // Ignorar si el sistema no permite suscripción
        }
    }

    private void OnRedCambiada(object? sender, EventArgs e) => ProgramarRefrescoIps();
    private void OnDisponibilidadRedCambiada(object? sender, NetworkAvailabilityEventArgs e) => ProgramarRefrescoIps();

    private void ProgramarRefrescoIps()
    {
        if (_disposed) return;
        try
        {
            _networkDebounceTimer?.Stop();
            _networkDebounceTimer?.Start();
        }
        catch { }
    }

    private void RefrescarIpsRed()
    {
        if (_disposed) return;
        try
        {
            var nuevas = ObtenerIpsLocales();
            bool cambio = !IpsLocales.SequenceEqual(nuevas, StringComparer.OrdinalIgnoreCase);
            IpsLocales = nuevas;
            if (cambio)
            {
                RedActualizada?.Invoke();
            }
        }
        catch { }
    }

    public void Detener()
    {
        EstaActivo = false;
        HttpsActivo = false;
        if (_suscritoRed)
        {
            _suscritoRed = false;
            try { NetworkChange.NetworkAddressChanged -= OnRedCambiada; } catch { }
            try { NetworkChange.NetworkAvailabilityChanged -= OnDisponibilidadRedCambiada; } catch { }
        }
        try { _networkDebounceTimer?.Stop(); } catch { }
        try { _networkDebounceTimer?.Dispose(); } catch { }
        _networkDebounceTimer = null;

        try { _heartbeatTimer?.Stop(); } catch { }
        try { _heartbeatTimer?.Dispose(); } catch { }
        _heartbeatTimer = null;

        try { _cts?.Cancel(); } catch { }
        try { _httpListener?.Stop(); } catch { }
        try { _httpsListener?.Stop(); } catch { }

        foreach (var kv in _wsSessions)
        {
            try { kv.Value.Stream.Dispose(); } catch { }
        }
        _wsSessions.Clear();

        try { _cts?.Dispose(); } catch { }
        _cts = null;
        _httpListener = null;
        _httpsListener = null;
    }

    public byte[] GenerarQrEmparejamientoPng(string url)
    {
        using var generator = new QRCodeGenerator();
        using var data = generator.CreateQrCode(url, QRCodeGenerator.ECCLevel.M);
        var png = new PngByteQRCode(data);
        return png.GetGraphic(8);
    }

    private void RevisarHeartbeats()
    {
        if (_disposed || !EstaActivo) return;
        var limite = DateTime.UtcNow.AddSeconds(-35);
        foreach (var kv in _ultimoHeartbeatUtc.ToArray())
        {
            if (kv.Value < limite && !_scannerService.EsDispositivoBloqueado(kv.Key) && !_wsSessions.ContainsKey(kv.Key))
            {
                _ultimoHeartbeatUtc.TryRemove(kv.Key, out _);
                _scannerService.MarcarEstadoDispositivo(
                    kv.Key,
                    EstadoDispositivoEscaneo.Desconectado,
                    "App móvil cerrada o sin señal (>35s)");
            }
        }
    }

    private static List<string> ObtenerIpsLocales()
    {
        var ips = new List<string>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up ||
                    ni.NetworkInterfaceType == NetworkInterfaceType.Loopback)
                    continue;

                var props = ni.GetIPProperties();
                foreach (var ua in props.UnicastAddresses)
                {
                    if (ua.Address.AddressFamily == AddressFamily.InterNetwork &&
                        !IPAddress.IsLoopback(ua.Address))
                    {
                        string ipStr = ua.Address.ToString();
                        if (!ipStr.StartsWith("169.254.", StringComparison.Ordinal))
                            ips.Add(ipStr);
                    }
                }
            }
        }
        catch
        {
            // Ignorar interfaces inaccesibles
        }

        return ips.Distinct().ToList();
    }

    private X509Certificate2 ObtenerOCrearCertificadoLocal()
    {
        if (File.Exists(CertFilePath))
        {
            try
            {
                var existing = new X509Certificate2(
                    CertFilePath,
                    "StockProLocal2026",
                    X509KeyStorageFlags.Exportable | X509KeyStorageFlags.PersistKeySet);
                if (existing.NotAfter > DateTime.UtcNow.AddDays(30))
                    return existing;
                existing.Dispose();
            }
            catch
            {
                // Regenerar si el archivo anterior es inválido
            }
        }

        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var req = new CertificateRequest(
            "CN=StockPro-LocalScanner",
            ecdsa,
            HashAlgorithmName.SHA256);

        req.CertificateExtensions.Add(
            new X509BasicConstraintsExtension(false, false, 0, false));
        req.CertificateExtensions.Add(
            new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, false));

        var sanBuilder = new SubjectAlternativeNameBuilder();
        sanBuilder.AddDnsName("localhost");
        sanBuilder.AddIpAddress(IPAddress.Loopback);
        foreach (string ip in IpsLocales)
        {
            if (IPAddress.TryParse(ip, out var parsed))
                sanBuilder.AddIpAddress(parsed);
        }
        req.CertificateExtensions.Add(sanBuilder.Build());

        using var created = req.CreateSelfSigned(
            DateTimeOffset.UtcNow.AddDays(-1),
            DateTimeOffset.UtcNow.AddYears(3));

        byte[] pfxBytes = created.Export(X509ContentType.Pfx, "StockProLocal2026");
        try { File.WriteAllBytes(CertFilePath, pfxBytes); } catch { }

        return new X509Certificate2(
            pfxBytes,
            "StockProLocal2026",
            X509KeyStorageFlags.Exportable | X509KeyStorageFlags.PersistKeySet);
    }

    private static byte[]? CargarZxingEmbebido()
    {
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            string? resName = asm.GetManifestResourceNames()
                .FirstOrDefault(n => n.EndsWith("zxing.min.js", StringComparison.OrdinalIgnoreCase));
            if (resName is null) return null;

            using var stream = asm.GetManifestResourceStream(resName);
            if (stream is null) return null;
            using var ms = new MemoryStream();
            stream.CopyTo(ms);
            return ms.ToArray();
        }
        catch
        {
            return null;
        }
    }

    private async Task AcceptLoopAsync(TcpListener listener, bool isTls, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var client = await listener.AcceptTcpClientAsync(ct);
                _ = Task.Run(() => HandleClientAsync(client, isTls, ct), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch
            {
                // Ignorar error puntual de socket
            }
        }
    }

    private async Task HandleClientAsync(TcpClient client, bool isTls, CancellationToken ct)
    {
        using (client)
        {
            client.ReceiveTimeout = 60_000;
            client.SendTimeout = 15_000;

            Stream stream = client.GetStream();
            SslStream? sslStream = null;
            string remoteIp = (client.Client.RemoteEndPoint as IPEndPoint)?.Address.ToString() ?? "LAN";

            try
            {
                if (isTls && _localCert is not null)
                {
                    sslStream = new SslStream(stream, leaveInnerStreamOpen: false);
                    await sslStream.AuthenticateAsServerAsync(
                        _localCert,
                        clientCertificateRequired: false,
                        enabledSslProtocols: SslProtocols.Tls12 | SslProtocols.Tls13,
                        checkCertificateRevocation: false);
                    stream = sslStream;
                }

                var request = await LeerHttpRequestAsync(stream, ct);
                if (request is null) return;

                if (request.Headers.TryGetValue("Upgrade", out string? upgrade) &&
                    upgrade.Equals("websocket", StringComparison.OrdinalIgnoreCase) &&
                    request.Path.StartsWith("/ws/scan", StringComparison.OrdinalIgnoreCase))
                {
                    await ManejarWebSocketAsync(stream, request, remoteIp, ct);
                    return;
                }

                await ManejarHttpRouteAsync(stream, request, remoteIp);
            }
            catch
            {
                // Desconexión de cliente o handshake TLS cancelado por navegador Android antes de aceptar certificado
            }
            finally
            {
                if (sslStream is not null)
                    await sslStream.DisposeAsync();
            }
        }
    }

    private sealed record HttpRequestData(
        string Method,
        string Path,
        Dictionary<string, string> Query,
        Dictionary<string, string> Headers,
        string Body);

    private static async Task<HttpRequestData?> LeerHttpRequestAsync(Stream stream, CancellationToken ct)
    {
        byte[] buffer = new byte[16384];
        using var headerMs = new MemoryStream();
        int headerEndIndex = -1;

        while (headerMs.Length < 65536)
        {
            int read = await stream.ReadAsync(buffer, ct);
            if (read <= 0) return null;
            headerMs.Write(buffer, 0, read);

            byte[] current = headerMs.ToArray();
            headerEndIndex = BuscarFinCabecera(current);
            if (headerEndIndex >= 0)
            {
                string headerText = Encoding.UTF8.GetString(current, 0, headerEndIndex);
                string[] lines = headerText.Split(["\r\n"], StringSplitOptions.None);
                if (lines.Length == 0) return null;

                string[] reqParts = lines[0].Split(' ');
                if (reqParts.Length < 2) return null;

                string method = reqParts[0].Trim().ToUpperInvariant();
                string rawTarget = reqParts[1].Trim();
                string path = rawTarget;
                var query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

                int qIdx = rawTarget.IndexOf('?');
                if (qIdx >= 0)
                {
                    path = rawTarget[..qIdx];
                    string qStr = rawTarget[(qIdx + 1)..];
                    foreach (string pair in qStr.Split('&', StringSplitOptions.RemoveEmptyEntries))
                    {
                        var kv = pair.Split('=', 2);
                        string k = Uri.UnescapeDataString(kv[0]);
                        string v = kv.Length > 1 ? Uri.UnescapeDataString(kv[1]) : string.Empty;
                        query[k] = v;
                    }
                }

                var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 1; i < lines.Length; i++)
                {
                    int colon = lines[i].IndexOf(':');
                    if (colon > 0)
                        headers[lines[i][..colon].Trim()] = lines[i][(colon + 1)..].Trim();
                }

                int contentLength = 0;
                if (headers.TryGetValue("Content-Length", out string? clStr))
                    int.TryParse(clStr, out contentLength);

                int bodyStart = headerEndIndex + 4;
                int alreadyReadBody = current.Length - bodyStart;
                using var bodyMs = new MemoryStream();
                if (alreadyReadBody > 0)
                    bodyMs.Write(current, bodyStart, alreadyReadBody);

                while (bodyMs.Length < contentLength && bodyMs.Length < 4_194_304)
                {
                    int bRead = await stream.ReadAsync(buffer, ct);
                    if (bRead <= 0) break;
                    bodyMs.Write(buffer, 0, bRead);
                }

                string body = bodyMs.Length > 0
                    ? Encoding.UTF8.GetString(bodyMs.ToArray(), 0, Math.Min((int)bodyMs.Length, contentLength > 0 ? contentLength : (int)bodyMs.Length))
                    : string.Empty;

                return new HttpRequestData(method, path, query, headers, body);
            }
        }

        return null;
    }

    private static int BuscarFinCabecera(byte[] bytes)
    {
        for (int i = 0; i <= bytes.Length - 4; i++)
        {
            if (bytes[i] == '\r' && bytes[i + 1] == '\n' && bytes[i + 2] == '\r' && bytes[i + 3] == '\n')
                return i;
        }
        return -1;
    }

    private async Task ManejarHttpRouteAsync(Stream stream, HttpRequestData req, string remoteIp)
    {
        if (req.Method == "OPTIONS")
        {
            await EnviarRespuestaHttpAsync(stream, "204 No Content", "text/plain", Array.Empty<byte>());
            return;
        }

        if (req.Method == "GET" && (req.Path == "/" || req.Path.Equals("/scanner", StringComparison.OrdinalIgnoreCase)))
        {
            byte[] htmlBytes = Encoding.UTF8.GetBytes(GenerarHtmlEscanerMovil());
            await EnviarRespuestaHttpAsync(stream, "200 OK", "text/html; charset=utf-8", htmlBytes);
            return;
        }

        if (req.Method == "GET" && req.Path.Equals("/manifest.json", StringComparison.OrdinalIgnoreCase))
        {
            string manifestJson = """
            {
              "name": "StockPro Mobile Scanner",
              "short_name": "StockPro Scanner",
              "description": "Escáner móvil y captura de fotos para StockPro Windows",
              "start_url": "/scanner",
              "scope": "/",
              "display": "standalone",
              "orientation": "portrait",
              "background_color": "#0f172a",
              "theme_color": "#0f6cbd"
            }
            """;
            await EnviarRespuestaHttpAsync(stream, "200 OK", "application/manifest+json; charset=utf-8", Encoding.UTF8.GetBytes(manifestJson));
            return;
        }

        if (req.Method == "GET" && req.Path.Equals("/zxing.min.js", StringComparison.OrdinalIgnoreCase))
        {
            if (_zxingBundleBytes is not null)
                await EnviarRespuestaHttpAsync(stream, "200 OK", "application/javascript; charset=utf-8", _zxingBundleBytes);
            else
                await EnviarRespuestaHttpAsync(stream, "404 Not Found", "text/plain", Encoding.UTF8.GetBytes("zxing.min.js not found"));
            return;
        }

        if (req.Method == "GET" && req.Path.Equals("/api/health", StringComparison.OrdinalIgnoreCase))
        {
            string json = JsonSerializer.Serialize(new
            {
                ok = true,
                app = "StockPro Windows",
                httpPort = PuertoHttp,
                httpsPort = PuertoHttps,
                httpsActive = HttpsActivo
            });
            await EnviarRespuestaHttpAsync(stream, "200 OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
            return;
        }

        if (req.Method == "GET" && req.Path.Equals("/api/photo-context", StringComparison.OrdinalIgnoreCase))
        {
            string json = SerializarContextoFotoDesktop(_desktopPhotoContext);
            await EnviarRespuestaHttpAsync(stream, "200 OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
            return;
        }

        if (req.Method == "GET" && req.Path.Equals("/api/active-barcode", StringComparison.OrdinalIgnoreCase))
        {
            string json = _ultimoCodigoActivoJson ?? JsonSerializer.Serialize(new
            {
                type = "active_barcode",
                barcode = string.Empty,
                nombre = string.Empty,
                found = false,
                hasPhoto = false
            });
            await EnviarRespuestaHttpAsync(stream, "200 OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
            return;
        }

        if (req.Method == "POST" && req.Path.Equals("/api/register", StringComparison.OrdinalIgnoreCase))
        {
            var payload = DeserializarJsonSeguro(req.Body);
            string devId = ExtraerCampo(payload, "deviceId", $"ANDROID-{remoteIp}");
            string devName = ExtraerCampo(payload, "deviceName", $"Teléfono Android ({remoteIp})");

            RegistrarTelefono(devId, devName, remoteIp);
            bool bloqueado = _scannerService.EsDispositivoBloqueado(devId);
            string json = JsonSerializer.Serialize(new
            {
                ok = !bloqueado,
                blocked = bloqueado,
                deviceId = devId,
                deviceName = devName
            });
            await EnviarRespuestaHttpAsync(stream, bloqueado ? "403 Forbidden" : "200 OK",
                "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
            return;
        }

        if (req.Method == "POST" && req.Path.Equals("/api/unregister", StringComparison.OrdinalIgnoreCase))
        {
            var payload = DeserializarJsonSeguro(req.Body);
            string devId = ExtraerCampo(payload, "deviceId", $"ANDROID-{remoteIp}");
            _ultimoHeartbeatUtc.TryRemove(devId, out _);
            _wsSessions.TryRemove(devId, out _);
            if (!_scannerService.EsDispositivoBloqueado(devId))
            {
                _scannerService.MarcarEstadoDispositivo(
                    devId,
                    EstadoDispositivoEscaneo.Desconectado,
                    "App móvil cerrada por el usuario");
            }
            string json = JsonSerializer.Serialize(new { ok = true, deviceId = devId });
            await EnviarRespuestaHttpAsync(stream, "200 OK",
                "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
            return;
        }

        if (req.Method == "POST" && req.Path.Equals("/api/scan", StringComparison.OrdinalIgnoreCase))
        {
            var payload = DeserializarJsonSeguro(req.Body);
            string code = ExtraerCampo(payload, "code", "");
            string devId = ExtraerCampo(payload, "deviceId", $"ANDROID-{remoteIp}");
            string devName = ExtraerCampo(payload, "deviceName", $"Teléfono Android ({remoteIp})");
            string format = ExtraerCampo(payload, "format", "BARCODE");

            RegistrarTelefono(devId, devName, remoteIp);
            var resultado = await ProcesarLecturaMovilAsync(code, devId, devName, format);
            string json = JsonSerializer.Serialize(resultado);
            await EnviarRespuestaHttpAsync(stream, "200 OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
            return;
        }

        if (req.Method == "POST" && req.Path.Equals("/api/photo", StringComparison.OrdinalIgnoreCase))
        {
            var payload = DeserializarJsonSeguro(req.Body);
            string imageDataUrl = ExtraerCampo(payload, "imageDataUrl", "");
            string barcode = ExtraerCampo(payload, "barcode", "");
            string devId = ExtraerCampo(payload, "deviceId", $"ANDROID-{remoteIp}");
            string devName = ExtraerCampo(payload, "deviceName", $"Teléfono Android ({remoteIp})");

            RegistrarTelefono(devId, devName, remoteIp);
            if (_scannerService.EsDispositivoBloqueado(devId))
            {
                string blockedJson = JsonSerializer.Serialize(new
                {
                    accepted = false,
                    blocked = true,
                    rutaFoto = (string?)null,
                    message = "Este teléfono fue desconectado desde la PC."
                });
                await EnviarRespuestaHttpAsync(stream, "403 Forbidden", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(blockedJson));
                return;
            }

            bool ok = _scannerService.RecibirFotoMovil(
                imageDataUrl,
                devId,
                devName,
                string.IsNullOrWhiteSpace(barcode) ? null : barcode,
                out string? rutaRelativa);
            string json = JsonSerializer.Serialize(new
            {
                accepted = ok,
                blocked = false,
                rutaFoto = rutaRelativa,
                message = ok
                    ? "Fotografía enviada a la PC para confirmación."
                    : "La fotografía está vacía o supera el tamaño permitido (4 MB)."
            });
            await EnviarRespuestaHttpAsync(stream, ok ? "200 OK" : "400 Bad Request",
                "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
            return;
        }

        await EnviarRespuestaHttpAsync(stream, "404 Not Found", "text/plain", Encoding.UTF8.GetBytes("Not found"));
    }

    private void RegistrarTelefono(string deviceId, string deviceName, string remoteIp)
    {
        _ultimoHeartbeatUtc[deviceId] = DateTime.UtcNow;
        bool bloqueado = _scannerService.EsDispositivoBloqueado(deviceId);

        _scannerService.RegistrarOActualizarDispositivoRemoto(new DispositivoEscaneoInfo
        {
            Id = deviceId,
            TipoDispositivo = TipoDispositivoEscaneo.AndroidWifi,
            PuertoOId = deviceId,
            Nombre = deviceName,
            MetodoConexion = $"Wi-Fi LAN ({remoteIp})",
            Estado = bloqueado ? EstadoDispositivoEscaneo.Desconectado : EstadoDispositivoEscaneo.Conectado,
            DetalleDriver = $"Android Cámara / WebSocket LAN · IP {remoteIp}",
            PuedeConectarDesconectar = true
        });
    }

    private async Task<object> ProcesarLecturaMovilAsync(string rawCode, string deviceId, string deviceName, string format)
    {
        string cleanCode = BarcodeScannerService.LimpiarCodigoConservandoCeros(rawCode);
        if (_scannerService.EsDispositivoBloqueado(deviceId))
        {
            return new
            {
                accepted = false,
                blocked = true,
                found = false,
                codigo = cleanCode,
                message = "Este teléfono fue desconectado desde la PC."
            };
        }

        if (!BarcodeScannerService.EsCodigoBarrasValido(cleanCode, format, out string motivoInvalido))
        {
            return new
            {
                accepted = false,
                blocked = false,
                found = false,
                codigo = cleanCode,
                message = $"Lectura rechazada: '{cleanCode}' no es un código de barras válido ({motivoInvalido})."
            };
        }

        bool accepted = _scannerService.RecibirCodigoExterno(
            cleanCode,
            deviceId,
            deviceName,
            TipoDispositivoEscaneo.AndroidWifi,
            "Wi-Fi LAN (Android)",
            format,
            reproducirBeep: true);

        if (!accepted)
        {
            return new
            {
                accepted = false,
                blocked = false,
                found = false,
                codigo = cleanCode,
                message = "Lectura duplicada omitida por ventana de espera."
            };
        }

        try
        {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var producto = await BarcodeScannerService.BuscarProductoPorCodigoEquivalenteAsync(
                db.Productos.AsNoTracking(),
                cleanCode);

            if (producto is not null)
            {
                return new
                {
                    accepted = true,
                    blocked = false,
                    found = true,
                    hasPhoto = !string.IsNullOrWhiteSpace(producto.RutaFoto),
                    codigo = producto.CodigoBarras,
                    nombre = producto.Nombre,
                    precioVenta = producto.PrecioVenta,
                    stockActual = producto.StockActual,
                    message = $"Enviado a PC: {producto.Nombre} (${producto.PrecioVenta:N2} MXN)"
                };
            }

            return new
            {
                accepted = true,
                blocked = false,
                found = false,
                hasPhoto = false,
                codigo = cleanCode,
                nombre = string.Empty,
                precioVenta = 0m,
                stockActual = 0,
                message = $"Código {cleanCode} enviado a PC (nuevo producto por registrar)."
            };
        }
        catch (Exception ex)
        {
            _scannerService.RegistrarLog(deviceName, "Wi-Fi LAN (Android)", $"Error consultando producto '{cleanCode}': {ex.Message}");
            return new
            {
                accepted = true,
                blocked = false,
                found = false,
                hasPhoto = false,
                codigo = cleanCode,
                message = $"Código {cleanCode} enviado a PC."
            };
        }
    }

    private async Task ManejarWebSocketAsync(Stream stream, HttpRequestData req, string remoteIp, CancellationToken ct)
    {
        if (!req.Headers.TryGetValue("Sec-WebSocket-Key", out string? wsKey) || string.IsNullOrWhiteSpace(wsKey))
            return;

        string acceptKey = Convert.ToBase64String(
            SHA1.HashData(Encoding.UTF8.GetBytes(wsKey.Trim() + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));

        string handshake =
            "HTTP/1.1 101 Switching Protocols\r\n" +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            $"Sec-WebSocket-Accept: {acceptKey}\r\n\r\n";

        byte[] hsBytes = Encoding.ASCII.GetBytes(handshake);
        await stream.WriteAsync(hsBytes, ct);
        await stream.FlushAsync(ct);

        string deviceId = req.Query.TryGetValue("deviceId", out string? qId) && !string.IsNullOrWhiteSpace(qId)
            ? qId
            : $"ANDROID-{remoteIp}-{Guid.NewGuid():N}"[..20];
        string deviceName = req.Query.TryGetValue("deviceName", out string? qName) && !string.IsNullOrWhiteSpace(qName)
            ? qName
            : $"Teléfono Android ({remoteIp})";

        var session = new WsClientSession
        {
            DeviceId = deviceId,
            Stream = stream
        };
        _wsSessions[deviceId] = session;
        RegistrarTelefono(deviceId, deviceName, remoteIp);

        await EnviarTextoWebSocketAsync(session, JsonSerializer.Serialize(new
        {
            type = "welcome",
            deviceId,
            deviceName
        }));

        string? ultimoActivo = _ultimoCodigoActivoJson;
        if (!string.IsNullOrWhiteSpace(ultimoActivo))
        {
            await EnviarTextoWebSocketAsync(session, ultimoActivo);
        }
        await EnviarTextoWebSocketAsync(session, SerializarContextoFotoDesktop(_desktopPhotoContext));

        try
        {
            while (!ct.IsCancellationRequested)
            {
                var (opcode, text) = await LeerFrameWebSocketAsync(stream, ct);
                if (opcode == 0x8) // Close
                    break;
                if (opcode == 0x9) // Ping -> Pong
                {
                    await EnviarFrameControlAsync(session, 0xA, Encoding.UTF8.GetBytes(text ?? ""));
                    continue;
                }
                if (opcode != 0x1 || string.IsNullOrWhiteSpace(text))
                    continue;

                var payload = DeserializarJsonSeguro(text);
                string msgType = ExtraerCampo(payload, "type", "scan");
                string curId = ExtraerCampo(payload, "deviceId", deviceId);
                string curName = ExtraerCampo(payload, "deviceName", deviceName);

                _ultimoHeartbeatUtc[curId] = DateTime.UtcNow;

                if (msgType.Equals("register", StringComparison.OrdinalIgnoreCase) ||
                    msgType.Equals("heartbeat", StringComparison.OrdinalIgnoreCase))
                {
                    RegistrarTelefono(curId, curName, remoteIp);
                    continue;
                }

                if (msgType.Equals("scan", StringComparison.OrdinalIgnoreCase))
                {
                    string code = ExtraerCampo(payload, "code", "");
                    string format = ExtraerCampo(payload, "format", "BARCODE");
                    RegistrarTelefono(curId, curName, remoteIp);
                    var ack = await ProcesarLecturaMovilAsync(code, curId, curName, format);
                    await EnviarTextoWebSocketAsync(session, JsonSerializer.Serialize(new
                    {
                        type = "ack",
                        payload = ack
                    }));
                }
                else if (msgType.Equals("photo", StringComparison.OrdinalIgnoreCase))
                {
                    string imageDataUrl = ExtraerCampo(payload, "imageDataUrl", "");
                    string barcode = ExtraerCampo(payload, "barcode", "");
                    RegistrarTelefono(curId, curName, remoteIp);
                    string? rutaRelativa = null;
                    bool ok = !_scannerService.EsDispositivoBloqueado(curId) &&
                              _scannerService.RecibirFotoMovil(imageDataUrl, curId, curName,
                                  string.IsNullOrWhiteSpace(barcode) ? null : barcode, out rutaRelativa);
                    await EnviarTextoWebSocketAsync(session, JsonSerializer.Serialize(new
                    {
                        type = "photo_ack",
                        accepted = ok,
                        rutaFoto = rutaRelativa
                    }));
                }
            }
        }
        catch
        {
            // Cliente WebSocket desconectado
        }
        finally
        {
            _wsSessions.TryRemove(deviceId, out _);
            if (!_scannerService.EsDispositivoBloqueado(deviceId))
            {
                _scannerService.MarcarEstadoDispositivo(
                    deviceId,
                    EstadoDispositivoEscaneo.Desconectado,
                    "Sesión Wi-Fi cerrada por el teléfono");
            }
        }
    }

    private static async Task<(int Opcode, string? Text)> LeerFrameWebSocketAsync(Stream stream, CancellationToken ct)
    {
        byte[] header = new byte[2];
        if (!await LeerExactoAsync(stream, header, 2, ct))
            return (0x8, null);

        int opcode = header[0] & 0x0F;
        bool masked = (header[1] & 0x80) != 0;
        long len = header[1] & 0x7F;

        if (len == 126)
        {
            byte[] ext = new byte[2];
            if (!await LeerExactoAsync(stream, ext, 2, ct)) return (0x8, null);
            len = (ext[0] << 8) | ext[1];
        }
        else if (len == 127)
        {
            byte[] ext = new byte[8];
            if (!await LeerExactoAsync(stream, ext, 8, ct)) return (0x8, null);
            len = 0;
            for (int i = 0; i < 8; i++)
                len = (len << 8) | ext[i];
        }

        if (len > 4_194_304) return (0x8, null);

        byte[] maskKey = new byte[4];
        if (masked && !await LeerExactoAsync(stream, maskKey, 4, ct))
            return (0x8, null);

        byte[] payload = new byte[len];
        if (len > 0 && !await LeerExactoAsync(stream, payload, (int)len, ct))
            return (0x8, null);

        if (masked)
        {
            for (int i = 0; i < payload.Length; i++)
                payload[i] ^= maskKey[i % 4];
        }

        return (opcode, Encoding.UTF8.GetString(payload));
    }

    private static async Task<bool> LeerExactoAsync(Stream stream, byte[] buf, int count, CancellationToken ct)
    {
        int offset = 0;
        while (offset < count)
        {
            int read = await stream.ReadAsync(buf.AsMemory(offset, count - offset), ct);
            if (read <= 0) return false;
            offset += read;
        }
        return true;
    }

    private static async Task EnviarTextoWebSocketAsync(WsClientSession session, string text)
    {
        await EnviarFrameControlAsync(session, 0x1, Encoding.UTF8.GetBytes(text));
    }

    private static async Task EnviarFrameControlAsync(WsClientSession session, byte opcode, byte[] payload)
    {
        await session.WriteLock.WaitAsync();
        try
        {
            using var ms = new MemoryStream();
            ms.WriteByte((byte)(0x80 | opcode));
            if (payload.Length < 126)
            {
                ms.WriteByte((byte)payload.Length);
            }
            else if (payload.Length <= ushort.MaxValue)
            {
                ms.WriteByte(126);
                ms.WriteByte((byte)((payload.Length >> 8) & 0xFF));
                ms.WriteByte((byte)(payload.Length & 0xFF));
            }
            else
            {
                ms.WriteByte(127);
                long len = payload.Length;
                for (int i = 7; i >= 0; i--)
                    ms.WriteByte((byte)((len >> (8 * i)) & 0xFF));
            }
            ms.Write(payload, 0, payload.Length);
            byte[] frame = ms.ToArray();
            await session.Stream.WriteAsync(frame);
            await session.Stream.FlushAsync();
        }
        catch
        {
            // Ignorar envío fallido si socket cerró
        }
        finally
        {
            session.WriteLock.Release();
        }
    }

    private static async Task EnviarRespuestaHttpAsync(
        Stream stream,
        string status,
        string contentType,
        byte[] body)
    {
        string headers =
            $"HTTP/1.1 {status}\r\n" +
            $"Content-Type: {contentType}\r\n" +
            $"Content-Length: {body.Length}\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type, X-StockPro-Companion-Token\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n";

        byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
        await stream.WriteAsync(headerBytes);
        if (body.Length > 0)
            await stream.WriteAsync(body);
        await stream.FlushAsync();
    }

    private static Dictionary<string, JsonElement> DeserializarJsonSeguro(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(json) ?? [];
        }
        catch
        {
            return [];
        }
    }

    private static string ExtraerCampo(Dictionary<string, JsonElement> map, string key, string fallback)
    {
        if (map.TryGetValue(key, out var el))
        {
            if (el.ValueKind == JsonValueKind.String)
                return el.GetString() ?? fallback;
            if (el.ValueKind == JsonValueKind.Number)
                return el.ToString();
        }
        return fallback;
    }

    private void ActualizarUltimoCodigoActivoConFoto(string? barcode)
    {
        string clean = BarcodeScannerService.LimpiarCodigoConservandoCeros(barcode);
        string nombreActual = string.Empty;
        bool encontradoActual = false;

        if (!string.IsNullOrWhiteSpace(_ultimoCodigoActivoJson))
        {
            var prev = DeserializarJsonSeguro(_ultimoCodigoActivoJson);
            string prevBarcode = ExtraerCampo(prev, "barcode", string.Empty);
            if (string.IsNullOrWhiteSpace(clean))
                clean = prevBarcode;
            if (string.IsNullOrEmpty(prevBarcode) || string.Equals(prevBarcode, clean, StringComparison.OrdinalIgnoreCase))
            {
                nombreActual = ExtraerCampo(prev, "nombre", string.Empty);
                if (prev.TryGetValue("found", out var fEl) && (fEl.ValueKind == JsonValueKind.True || fEl.ValueKind == JsonValueKind.False))
                    encontradoActual = fEl.GetBoolean();
            }
        }

        _ultimoCodigoActivoJson = JsonSerializer.Serialize(new
        {
            type = "active_barcode",
            barcode = clean,
            nombre = nombreActual,
            found = encontradoActual,
            hasPhoto = true,
            requestPhoto = false
        });
    }

    private static string GenerarHtmlEscanerMovil() => """
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<title>Escáner Android Wi-Fi / Red Bluetooth — StockPro Windows</title>
<link rel="manifest" href="/manifest.json" />
<meta name="theme-color" content="#0f6cbd" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<style>
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; background: #0f172a; color: #f8fafc; min-height: 100vh; display: flex; flex-direction: column; }
  header { padding: 14px 16px; background: #1e293b; border-bottom: 1px solid #334155; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  h1 { margin: 0; font-size: 16px; font-weight: 700; }
  .badge { font-size: 12px; padding: 4px 10px; border-radius: 999px; font-weight: 600; background: #334155; color: #e2e8f0; }
  .badge.ok { background: #065f46; color: #d1fae5; }
  .badge.err { background: #7f1d1d; color: #fecaca; }
  main { padding: 14px; display: flex; flex-direction: column; gap: 12px; max-width: 560px; width: 100%; margin: 0 auto; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 12px; }
  label { display: block; font-size: 12px; color: #94a3b8; margin-bottom: 6px; }
  input, button { width: 100%; padding: 11px 12px; border-radius: 8px; border: 1px solid #475569; font-size: 14px; }
  input { background: #0f172a; color: #f8fafc; }
  button { border: none; font-weight: 700; cursor: pointer; background: #0f6cbd; color: #fff; }
  button.sec { background: #334155; color: #f8fafc; }
  button.ok { background: #059669; }
  .row { display: flex; gap: 8px; }
  .row > * { flex: 1; }
  .cam-wrap { position: relative; border-radius: 12px; overflow: hidden; background: #000; aspect-ratio: 4/3; border: 2px solid #334155; }
  video { width: 100%; height: 100%; object-fit: cover; display: block; }
  @keyframes laserSweep {
    0% { transform: translate3d(0, 0%, 0); opacity: 0.9; }
    50% { transform: translate3d(0, 96%, 0); opacity: 1; }
    100% { transform: translate3d(0, 0%, 0); opacity: 0.9; }
  }
  .reticle { position: absolute; inset: 16% 8%; border: 2px solid rgba(56, 189, 248, 0.9); border-radius: 12px; box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.35); pointer-events: none; overflow: hidden; }
  .laser-track { position: absolute; inset: 6% 4%; pointer-events: none; will-change: transform; transform: translate3d(0, 0%, 0); animation: laserSweep 1.6s ease-in-out infinite; }
  .laser { position: absolute; left: 0; right: 0; top: 0; height: 2.5px; background: #ef4444; box-shadow: 0 0 12px 3px rgba(239, 68, 68, 0.95); }
  .flash { padding: 12px; border-radius: 10px; font-size: 14px; font-weight: 600; display: none; }
  .flash.show { display: block; }
  .flash.found { background: #064e3b; border: 1px solid #10b981; color: #ecfdf5; }
  .flash.new { background: #78350f; border: 1px solid #f59e0b; color: #fef3c7; }
  .flash.err { background: #7f1d1d; border: 1px solid #ef4444; color: #fee2e2; }
  .meta { font-size: 11px; color: #94a3b8; line-height: 1.4; }
  .modal-backdrop { position: fixed; inset: 0; background: rgba(2, 6, 23, 0.85); display: none; align-items: center; justify-content: center; padding: 16px; z-index: 9999; }
  .modal-backdrop.show { display: flex; }
  .modal-card { width: 100%; max-width: 440px; max-height: 92vh; background: #1e293b; border: 1px solid #475569; border-radius: 16px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
  .modal-card h2 { margin: 0; font-size: 16px; color: #f8fafc; }
  .modal-card p { margin: 0; font-size: 13px; color: #cbd5e1; line-height: 1.45; }
  .modal-card img { width: 100%; max-height: 55vh; min-height: 220px; object-fit: contain; border-radius: 10px; background: #0f172a; border: 1px solid #334155; }
</style>
</head>
<body>
<header>
  <div>
    <h1 id="headerTitle">Escáner Android (Wi-Fi / Bluetooth)</h1>
    <div id="devIdLabel" class="meta"></div>
  </div>
  <span id="connBadge" class="badge">Conectando...</span>
</header>

<main>
  <div id="photoModeProductBanner" class="card" style="display:none;">
    <div class="meta" style="margin-bottom:4px;">Producto seleccionado en PC</div>
    <div id="photoModeProductName" style="font-size:15px; font-weight:700; color:#fff;"></div>
    <div id="photoModeProductBarcode" class="meta" style="font-family:Consolas, monospace; color:#38bdf8; margin-top:2px;"></div>
  </div>

  <div id="activeBarcodeCard" class="card">
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
      <label style="margin:0;">Código de barras activo / registrado</label>
      <span id="activeBarcodeStatus" class="badge">Sin código</span>
    </div>
    <div id="activeBarcodeBody" class="meta">Escanea un código con el celular o desde la PC para asociar su fotografía.</div>
  </div>

  <div id="deviceNameCard" class="card">
    <label>Nombre identificador de este teléfono</label>
    <div class="row">
      <input id="deviceName" type="text" placeholder="Ej. Android Caja 1" />
      <button id="saveNameBtn" type="button" class="sec" style="max-width: 115px;">Guardar</button>
    </div>
  </div>

  <div id="scannerCamWrap" class="cam-wrap">
    <video id="video" playsinline muted autoplay></video>
    <div class="reticle"><div class="laser-track"><div class="laser"></div></div></div>
  </div>

  <div id="scannerCamControls" class="row">
    <button id="startCamBtn" type="button" class="ok">Activar Cámara Trasera</button>
    <button id="torchBtn" type="button" class="sec" style="display:none;">Linterna</button>
  </div>

  <div id="httpCameraNotice" class="card meta" style="display:none; border-color:#f59e0b; color:#fde68a;">
    Android bloquea video en vivo sin HTTPS. Puedes abrir la versión HTTPS (acepta el aviso local una vez) o usar captura de foto directa:
    <div style="margin-top:8px;" class="row">
      <button id="openHttpsBtn" type="button">Abrir HTTPS (Cámara en Vivo)</button>
    </div>
    <div id="photoCaptureFallbackWrap" style="margin-top:8px;">
      <input id="photoCaptureInput" type="file" accept="image/*" capture="environment" />
    </div>
  </div>

  <div id="productPhotoCard" class="card">
    <label id="productPhotoCardLabel">Foto de producto (el visor superior es solo para escanear códigos)</label>
    <div class="row">
      <button id="cameraProductPhotoBtn" type="button">Cámara</button>
      <button id="galleryProductPhotoBtn" type="button" class="sec">Galería</button>
    </div>
    <input id="cameraProductPhotoUpload" type="file" accept="image/*" capture="environment" style="display:none;" />
    <input id="galleryProductPhotoUpload" type="file" accept="image/*" style="display:none;" />
    <div id="productPhotoPreviewWrap" style="display:none; margin-top:10px;">
      <img id="productPhotoPreview" alt="Vista previa" style="width:100%; max-height:180px; object-fit:contain; border-radius:8px; background:#0f172a; border:1px solid #334155;" />
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:6px;">
        <span id="productPhotoName" class="meta"></span>
        <a id="productPhotoDownloadLink" href="#" download="producto.jpg" style="color:#38bdf8; font-size:12px; font-weight:700; text-decoration:none;">Descargar copia</a>
      </div>
    </div>
  </div>

  <div id="feedback" class="flash"></div>

  <div id="manualCard" class="card">
    <label>Envío manual / comprobación directa (conserva ceros iniciales)</label>
    <form id="manualForm" class="row">
      <input id="manualCode" type="text" inputmode="text" placeholder="Ej. 007501055300075" />
      <button type="submit" style="max-width: 120px;">Enviar</button>
    </form>
  </div>

  <div id="scannerFooterCard" class="card meta">
    Formatos soportados: EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39 y QR.<br />
    Funciona por Wi-Fi local o Red Bluetooth (Anclaje Bluetooth). Cada lectura o fotografía se envía automáticamente a StockPro Windows.
  </div>
</main>

<div id="inAppPhotoCamModal" class="modal-backdrop" role="dialog" aria-modal="true" style="padding:0; background:#000;">
  <div style="width:100%; height:100%; display:flex; flex-direction:column; background:#000;">
    <div style="display:flex; justify-content:space-between; align-items:center; padding:12px 16px; background:#0f172a; border-bottom:1px solid #334155;">
      <div>
        <div style="font-size:14px; font-weight:700; color:#fff;">Tomar foto del producto</div>
        <div class="meta" style="color:#6ee7b7;">Captura en memoria · No guarda ni descarga fotos en tu celular</div>
      </div>
      <button id="inAppPhotoCloseBtn" type="button" class="sec" style="width:auto; padding:8px 14px;">Cerrar</button>
    </div>
    <div style="flex:1; position:relative; display:flex; align-items:center; justify-content:center; overflow:hidden; background:#000;">
      <video id="inAppPhotoVideo" playsinline muted autoplay style="width:100%; height:100%; object-fit:contain;"></video>
    </div>
    <div style="padding:16px; background:#0f172a; border-top:1px solid #334155; display:flex; gap:10px; justify-content:center;">
      <button id="inAppPhotoCancelBtn" type="button" class="sec" style="max-width:130px;">Cancelar</button>
      <button id="inAppPhotoShutterBtn" type="button" style="max-width:200px; background:#fff; color:#0f172a; border-radius:999px;">Tomar Foto</button>
    </div>
  </div>
</div>

<div id="photoConfirmModal" class="modal-backdrop" role="dialog" aria-modal="true">
  <div class="modal-card">
    <h2 id="photoConfirmTitle">¿Deseas agregar esta imagen?</h2>
    <p id="photoConfirmMsg">Revisa cómo salió la foto. ¿Deseas agregar esta imagen nueva?</p>
    <div id="photoConfirmDest" class="meta" style="color:#38bdf8; display:none;"></div>
    <img id="photoConfirmPreview" alt="Vista previa de nueva foto" />
    <div class="row">
      <button id="photoConfirmNoBtn" type="button" class="sec">No</button>
      <button id="photoConfirmYesBtn" type="button">Sí, agregar</button>
    </div>
  </div>
</div>

<div id="stockAlertModal" class="modal-backdrop" role="dialog" aria-modal="true" style="z-index:10020;">
  <div class="modal-card">
    <div id="stockAlertTag" style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:#fcd34d;">Aviso de inventario</div>
    <h2 id="stockAlertTitle">Aviso de stock</h2>
    <div style="background:#0f172a; border:1px solid #334155; border-radius:10px; padding:10px; display:flex; flex-direction:column; gap:6px;">
      <div id="stockAlertProduct" style="font-size:14px; font-weight:700; color:#fff;"></div>
      <div id="stockAlertBarcode" class="meta" style="font-family:Consolas, monospace;"></div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-top:4px; font-size:12px;">
        <div style="background:#1e293b; border:1px solid #334155; border-radius:8px; padding:6px 8px;">
          <div class="meta" style="font-size:10px;">En inventario</div>
          <div id="stockAlertActual" style="font-weight:700; color:#fff;">0 uds.</div>
        </div>
        <div style="background:#1e293b; border:1px solid #334155; border-radius:8px; padding:6px 8px;">
          <div class="meta" style="font-size:10px;">En esta venta</div>
          <div id="stockAlertCart" style="font-weight:700; color:#38bdf8;">0 uds.</div>
        </div>
        <div style="background:#1e293b; border:1px solid #334155; border-radius:8px; padding:6px 8px;">
          <div class="meta" style="font-size:10px;">Restantes en stock</div>
          <div id="stockAlertRemaining" style="font-weight:700; color:#fcd34d;">0 uds.</div>
        </div>
        <div style="background:#1e293b; border:1px solid #334155; border-radius:8px; padding:6px 8px;">
          <div class="meta" style="font-size:10px;">Límite mínimo</div>
          <div id="stockAlertMin" style="font-weight:700; color:#e2e8f0;">0 uds.</div>
        </div>
      </div>
    </div>
    <p id="stockAlertMessage"></p>
    <button id="stockAlertAcceptBtn" type="button">Aceptar</button>
  </div>
</div>

<script src="/zxing.min.js"></script>
<script>
(function() {
  const urlModeParam = new URLSearchParams(location.search).get('mode');
  const posScanOnly = urlModeParam === 'pos';
  const photoOnlyUrlMode = urlModeParam === 'photo';
  const storageKeyId = 'stockpro_android_device_id';
  const storageKeyName = 'stockpro_android_device_name';
  let deviceId = localStorage.getItem(storageKeyId);
  if (!deviceId) {
    deviceId = 'ANDROID-' + Math.random().toString(36).slice(2, 8).toUpperCase();
    localStorage.setItem(storageKeyId, deviceId);
  }
  const devNameInput = document.getElementById('deviceName');
  devNameInput.value = localStorage.getItem(storageKeyName) || ('Teléfono ' + deviceId.slice(-4));
  document.getElementById('devIdLabel').textContent = 'ID: ' + deviceId;

  let desktopPhotoCtxInitialized = false;
  let pendingUnregisteredPhoto = false;
  let desktopPhotoCtx = { canAcceptPhoto: false, targetType: 'none', targetLabel: '', barcode: '', productName: '', hasPhoto: false };
  let currentProductCode = '';
  let currentProductName = '';
  let currentProductFound = false;
  let currentProductHasPhoto = false;

  function isPhotoOnlyModeNow() {
    if (photoOnlyUrlMode) return true;
    return Boolean(desktopPhotoCtxInitialized && desktopPhotoCtx && desktopPhotoCtx.targetType === 'inventario-modal');
  }

  function canShowPhotoControlsNow() {
    if (isPhotoOnlyModeNow()) return true;
    const pcAllows = desktopPhotoCtxInitialized
      ? Boolean(desktopPhotoCtx && desktopPhotoCtx.canAcceptPhoto && desktopPhotoCtx.targetType !== 'venta-rapida')
      : !posScanOnly;
    return pcAllows || pendingUnregisteredPhoto;
  }

  function stopBarcodeScanner() {
    scanningLoopActive = false;
    try {
      if (zxingReader && zxingReader.reset) zxingReader.reset();
    } catch {}
    if (activeStream) {
      try { activeStream.getTracks().forEach(t => t.stop()); } catch {}
      activeStream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
    if (startCamBtn) startCamBtn.textContent = 'Activar Cámara Trasera';
    if (torchBtn) torchBtn.style.display = 'none';
    torchOn = false;
  }

  function updatePhotoCardVisibility() {
    const photoOnly = isPhotoOnlyModeNow();
    const showPhoto = canShowPhotoControlsNow();
    const photoCard = document.getElementById('productPhotoCard');
    const photoCardLabel = document.getElementById('productPhotoCardLabel');
    const photoFallbackWrap = document.getElementById('photoCaptureFallbackWrap');
    const headerTitle = document.getElementById('headerTitle');
    const devIdLabel = document.getElementById('devIdLabel');
    const photoModeProductBanner = document.getElementById('photoModeProductBanner');
    const photoModeProductName = document.getElementById('photoModeProductName');
    const photoModeProductBarcode = document.getElementById('photoModeProductBarcode');
    const scannerOnlyIds = [
      'activeBarcodeCard',
      'deviceNameCard',
      'scannerCamWrap',
      'scannerCamControls',
      'manualCard',
      'scannerFooterCard'
    ];

    if (photoOnly) {
      stopBarcodeScanner();
      scannerOnlyIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
      if (httpCameraNotice) httpCameraNotice.style.display = 'none';
      if (devIdLabel) devIdLabel.style.display = 'none';
      if (headerTitle) headerTitle.textContent = 'Cámara y Galería — StockPro';
      if (photoCard) photoCard.style.display = '';
      if (photoCardLabel) photoCardLabel.textContent = 'Modo solo cámara (escáner deshabilitado): usa Cámara o Galería para enviar la foto a la PC';
      const targetName = (desktopPhotoCtx && desktopPhotoCtx.productName) || currentProductName || '';
      const targetCode = (desktopPhotoCtx && desktopPhotoCtx.barcode) || currentProductCode || '';
      if (photoModeProductBanner) {
        if (targetName || targetCode) {
          photoModeProductBanner.style.display = '';
          if (photoModeProductName) photoModeProductName.textContent = targetName || 'Producto seleccionado';
          if (photoModeProductBarcode) photoModeProductBarcode.textContent = targetCode ? ('Código: ' + targetCode) : '';
        } else {
          photoModeProductBanner.style.display = 'none';
        }
      }
      return;
    }

    scannerOnlyIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = '';
    });
    if (devIdLabel) devIdLabel.style.display = '';
    if (headerTitle) headerTitle.textContent = 'Escáner Android (Wi-Fi / Bluetooth)';
    if (photoModeProductBanner) photoModeProductBanner.style.display = 'none';
    if (photoCard) photoCard.style.display = showPhoto ? '' : 'none';
    if (photoCardLabel) photoCardLabel.textContent = 'Foto de producto (el visor superior es solo para escanear códigos)';
    if (photoFallbackWrap) photoFallbackWrap.style.display = showPhoto ? '' : 'none';
  }

  fetch('/api/photo-context?t=' + Date.now(), { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      const ctx = data && data.context ? data.context : data;
      if (!ctx || typeof ctx.canAcceptPhoto === 'undefined') return;
      desktopPhotoCtx = {
        canAcceptPhoto: Boolean(ctx.canAcceptPhoto),
        targetType: ctx.targetType || 'none',
        targetLabel: ctx.targetLabel || '',
        barcode: ctx.barcode || '',
        productName: ctx.productName || '',
        hasPhoto: Boolean(ctx.hasPhoto)
      };
      desktopPhotoCtxInitialized = true;
      updateActiveBarcodeUI(currentProductCode, currentProductName, currentProductFound, currentProductHasPhoto);
    })
    .catch(() => {});

  const connBadge = document.getElementById('connBadge');
  const feedbackEl = document.getElementById('feedback');
  const videoEl = document.getElementById('video');
  const startCamBtn = document.getElementById('startCamBtn');
  const torchBtn = document.getElementById('torchBtn');
  const httpCameraNotice = document.getElementById('httpCameraNotice');
  const openHttpsBtn = document.getElementById('openHttpsBtn');
  const photoCaptureInput = document.getElementById('photoCaptureInput');
  const manualForm = document.getElementById('manualForm');
  const manualCode = document.getElementById('manualCode');

  let ws = null;
  let lastSentCode = '';
  let lastSentTime = 0;
  let activeStream = null;
  let torchOn = false;
  let scanningLoopActive = false;
  let zxingReader = null;

  updatePhotoCardVisibility();

  let audioCtx = null;
  function getAudioCtx() {
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      return audioCtx;
    } catch { return null; }
  }

  function beep(freq, ms) {
    try {
      const ctx = getAudioCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq || 1950, ctx.currentTime);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (ms || 120) / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + (ms || 120) / 1000);
    } catch {}
  }

  function playShutterSound() {
    try {
      const ctx = getAudioCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();
      function triggerClick(offset, dur, freq, peak) {
        const start = ctx.currentTime + offset;
        const count = Math.max(1, Math.floor(ctx.sampleRate * dur));
        const buf = ctx.createBuffer(1, count, ctx.sampleRate);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < count; i++) {
          ch[i] = (Math.random() * 2 - 1) * Math.exp((-i / count) * 6);
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(freq, start);
        filter.Q.setValueAtTime(1.4, start);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(peak, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start(start);
        src.stop(start + dur);
      }
      triggerClick(0, 0.032, 2400, 0.55);
      triggerClick(0.06, 0.038, 1650, 0.45);
    } catch {}
  }

  function showFeedback(type, text, silent) {
    feedbackEl.className = 'flash show ' + type;
    feedbackEl.textContent = text;
    if (navigator.vibrate) navigator.vibrate(type === 'err' ? [120, 60, 120] : 80);
    if (!silent) beep(type === 'err' ? 420 : (type === 'new' ? 980 : 1480), 120);
  }

  function getDeviceName() {
    return (devNameInput.value || '').trim() || ('Teléfono ' + deviceId.slice(-4));
  }

  document.getElementById('saveNameBtn').addEventListener('click', () => {
    localStorage.setItem(storageKeyName, getDeviceName());
    registerDevice();
    showFeedback('found', 'Nombre actualizado: ' + getDeviceName());
  });

  async function registerDevice() {
    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026'
        },
        body: JSON.stringify({
          deviceId,
          deviceName: getDeviceName(),
          companionToken: 'STOCKPRO_COMPANION_2026'
        })
      });
      if (res.ok) {
        connBadge.textContent = 'Wi-Fi Conectado';
        connBadge.className = 'badge ok';
      } else if (res.status === 403) {
        connBadge.textContent = 'Desconectado por PC';
        connBadge.className = 'badge err';
      }
    } catch {
      connBadge.textContent = 'Sin enlace PC';
      connBadge.className = 'badge err';
    }
  }

  function connectWebSocket() {
    try {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = proto + '//' + location.host + '/ws/scan?deviceId=' + encodeURIComponent(deviceId) + '&deviceName=' + encodeURIComponent(getDeviceName());
      ws = new WebSocket(url);
      ws.onopen = () => {
        connBadge.textContent = 'Wi-Fi Conectado';
        connBadge.className = 'badge ok';
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'ping') {
            showFeedback('found', msg.message || 'Ping recibido desde StockPro Windows');
          } else if (msg.type === 'ack' && msg.payload) {
            handleServerAck(msg.payload);
          } else if (msg.type === 'active_barcode') {
            applyActiveBarcodeFromPc(msg);
          } else if (msg.type === 'photo_context') {
            const prevTarget = desktopPhotoCtx && desktopPhotoCtx.targetType;
            const prevCode = (desktopPhotoCtx && desktopPhotoCtx.barcode) || '';
            desktopPhotoCtx = {
              canAcceptPhoto: Boolean(msg.canAcceptPhoto),
              targetType: msg.targetType || 'none',
              targetLabel: msg.targetLabel || '',
              barcode: msg.barcode || '',
              productName: msg.productName || '',
              hasPhoto: Boolean(msg.hasPhoto)
            };
            desktopPhotoCtxInitialized = true;
            pendingUnregisteredPhoto = false;
            if (desktopPhotoCtx.targetType === 'inventario-modal') {
              const ctxCode = String(desktopPhotoCtx.barcode || '').trim();
              const ctxName = String(desktopPhotoCtx.productName || '').trim();
              if (ctxCode && currentProductCode !== ctxCode) {
                hasPreviewPhoto = false;
                pendingPhotoDataUrl = '';
                photoConfirmModal.classList.remove('show');
                productPhotoPreviewWrap.style.display = 'none';
                productPhotoPreview.src = '';
                currentProductCode = ctxCode;
                currentProductName = ctxName;
                currentProductFound = true;
                currentProductHasPhoto = Boolean(desktopPhotoCtx.hasPhoto);
                persistActiveProductState();
              }
              updateActiveBarcodeUI(currentProductCode, currentProductName, currentProductFound, currentProductHasPhoto);
              if (prevTarget !== 'inventario-modal' || prevCode !== ctxCode) {
                const autoMsg = ctxName
                  ? ('Modo solo cámara activo para "' + ctxName + '"' + (ctxCode ? (' (' + ctxCode + ')') : '') + '. Usa Cámara o Galería.')
                  : 'Modo solo cámara activo desde la PC. Usa Cámara o Galería para enviar la foto.';
                showFeedback('found', autoMsg);
                try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
                try {
                  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
                    const n = new Notification('StockPro — Tomar foto de producto', { body: autoMsg, tag: 'stockpro-photo-request' });
                    n.onclick = () => { window.focus(); n.close(); };
                  }
                } catch {}
              }
            } else {
              updateActiveBarcodeUI(currentProductCode, currentProductName, currentProductFound, currentProductHasPhoto);
            }
          } else if (msg.type === 'photo_ack' && pendingWsPhotoResolve) {
            const resolveFn = pendingWsPhotoResolve;
            pendingWsPhotoResolve = null;
            resolveFn(msg);
          } else if (msg.type === 'stock_alert') {
            showStockAlertModal(msg);
          }
        } catch {}
      };
      ws.onclose = () => {
        connBadge.textContent = 'Reconectando...';
        connBadge.className = 'badge';
        setTimeout(connectWebSocket, 3000);
      };
    } catch {}
  }

  const activeBarcodeStatus = document.getElementById('activeBarcodeStatus');
  const activeBarcodeBody = document.getElementById('activeBarcodeBody');
  const sessionScannedCodes = new Set();
  const activeProductStorageKey = 'stockpro_active_product_v1';
  let hasPreviewPhoto = false;
  let pendingPhotoDataUrl = '';
  let pendingWsPhotoResolve = null;
  let stockAlertModalOpen = false;
  const stockAlertModal = document.getElementById('stockAlertModal');
  const stockAlertTag = document.getElementById('stockAlertTag');
  const stockAlertTitle = document.getElementById('stockAlertTitle');
  const stockAlertProduct = document.getElementById('stockAlertProduct');
  const stockAlertBarcode = document.getElementById('stockAlertBarcode');
  const stockAlertActual = document.getElementById('stockAlertActual');
  const stockAlertCart = document.getElementById('stockAlertCart');
  const stockAlertRemaining = document.getElementById('stockAlertRemaining');
  const stockAlertMin = document.getElementById('stockAlertMin');
  const stockAlertMessage = document.getElementById('stockAlertMessage');
  const stockAlertAcceptBtn = document.getElementById('stockAlertAcceptBtn');

  function showStockAlertModal(alertData) {
    if (!alertData || !alertData.message) return;
    stockAlertModalOpen = true;
    const isDanger = alertData.severity === 'danger';
    stockAlertTag.style.color = isDanger ? '#fca5a5' : '#fcd34d';
    stockAlertTag.textContent = alertData.kind === 'out_of_stock'
      ? 'Inventario agotado'
      : (alertData.kind === 'low_stock'
        ? 'Stock por debajo del límite mínimo'
        : (alertData.kind === 'min_reached'
          ? 'Límite de cantidad mínima'
          : 'Límite disponible alcanzado'));
    stockAlertTitle.textContent = alertData.title || 'Aviso de stock';
    stockAlertProduct.textContent = alertData.productName || 'Producto';
    stockAlertBarcode.textContent = alertData.barcode ? ('Código: ' + alertData.barcode) : '';
    stockAlertActual.textContent = (Number(alertData.stockActual) || 0) + ' uds.';
    stockAlertCart.textContent = (Number(alertData.enCarrito) || 0) + ' uds.';
    const rem = Number(alertData.stockRestante) || 0;
    stockAlertRemaining.textContent = rem + ' uds.';
    stockAlertRemaining.style.color = rem <= 0 ? '#fca5a5' : '#fcd34d';
    stockAlertMin.textContent = (Number(alertData.stockMinimo) || 0) + ' uds.';
    stockAlertMessage.textContent = alertData.message;
    stockAlertModal.classList.add('show');
    showFeedback('err', (alertData.title ? (alertData.title + ': ') : '') + alertData.message);
    try { beep(640, 180); } catch {}
  }

  stockAlertAcceptBtn.addEventListener('click', () => {
    stockAlertModalOpen = false;
    stockAlertModal.classList.remove('show');
  });

  function persistActiveProductState() {
    try {
      sessionStorage.setItem(activeProductStorageKey, JSON.stringify({
        code: currentProductCode,
        nombre: currentProductName,
        found: currentProductFound,
        hasPhoto: currentProductHasPhoto
      }));
    } catch {}
  }

  try {
    const savedRaw = sessionStorage.getItem(activeProductStorageKey);
    if (savedRaw) {
      const saved = JSON.parse(savedRaw);
      if (saved && saved.code) {
        currentProductCode = String(saved.code);
        currentProductName = String(saved.nombre || '');
        currentProductFound = Boolean(saved.found);
        currentProductHasPhoto = Boolean(saved.hasPhoto);
        lastSentCode = currentProductCode;
      }
    }
  } catch {}

  function updateActiveBarcodeUI(code, nombre, found, hasPhoto) {
    const showPhoto = canShowPhotoControlsNow();
    updatePhotoCardVisibility();
    if (!code) {
      activeBarcodeStatus.textContent = 'Sin código';
      activeBarcodeStatus.className = 'badge';
      const secLabel = (desktopPhotoCtx && desktopPhotoCtx.targetLabel) || 'Ventas';
      activeBarcodeBody.textContent = showPhoto
        ? 'Productos e Inventario activo en PC: escanea un código o usa Cámara / Galería para enviar su fotografía.'
        : 'PC en ' + secLabel + ': modo escáner activo. Si el producto no existe o cambias a Productos e Inventario, aparecerán Cámara y Galería.';
      return;
    }
    activeBarcodeStatus.textContent = found ? 'Registrado' : 'Nuevo';
    activeBarcodeStatus.className = 'badge ' + (found ? 'ok' : '');
    const nameHtml = nombre ? '<div style="color:#38bdf8;font-size:12px;margin-top:2px;">' + String(nombre).replace(/</g, '&lt;') + '</div>' : '';
    const photoBadge = !showPhoto
      ? ''
      : '<span style="font-size:11px;color:#94a3b8;white-space:nowrap;">' + ((hasPhoto || hasPreviewPhoto) ? 'Con foto' : 'Sin foto') + '</span>';
    activeBarcodeBody.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0f172a;border:1px solid #334155;border-radius:8px;padding:8px 10px;">' +
      '<div style="min-width:0;"><div style="font-family:monospace;font-weight:700;font-size:14px;color:#fff;">' + String(code).replace(/</g, '&lt;') + '</div>' + nameHtml + '</div>' +
      photoBadge + '</div>';
  }

  function applyActiveBarcodeFromPc(msg) {
    const code = String(msg.barcode || '').trim();
    const isPhotoRemoved = Boolean(msg.photoRemoved);
    if (isPhotoRemoved) {
      hasPreviewPhoto = false;
      currentProductHasPhoto = false;
      pendingPhotoDataUrl = '';
      photoConfirmModal.classList.remove('show');
      productPhotoPreviewWrap.style.display = 'none';
      productPhotoPreview.src = '';
      if (!code) {
        persistActiveProductState();
        updateActiveBarcodeUI(currentProductCode, currentProductName, currentProductFound, false);
        return;
      }
    }
    if (!code) {
      const canShowPhoto = canShowPhotoControlsNow();
      if (msg.requestPhoto && canShowPhoto) {
        showFeedback('new', 'Solicitud desde PC: toca "Cámara" o "Galería" para enviar la foto del producto.');
        const camBtn = document.getElementById('cameraProductPhotoBtn');
        if (camBtn) camBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (!currentProductCode && hasPreviewPhoto) {
        return;
      }
      currentProductCode = '';
      currentProductName = '';
      currentProductFound = false;
      currentProductHasPhoto = false;
      hasPreviewPhoto = false;
      pendingPhotoDataUrl = '';
      photoConfirmModal.classList.remove('show');
      productPhotoPreviewWrap.style.display = 'none';
      productPhotoPreview.src = '';
      updateActiveBarcodeUI('', '', false, false);
      return;
    }
    const isSameProduct = currentProductCode && currentProductCode === code;
    if (currentProductCode && currentProductCode !== code) {
      hasPreviewPhoto = false;
      pendingPhotoDataUrl = '';
      photoConfirmModal.classList.remove('show');
      productPhotoPreviewWrap.style.display = 'none';
      productPhotoPreview.src = '';
    }
    lastSentCode = code;
    currentProductCode = code;
    currentProductName = msg.nombre || '';
    currentProductFound = Boolean(msg.found);
    currentProductHasPhoto = isPhotoRemoved
      ? false
      : (Boolean(msg.hasPhoto) || (isSameProduct && (currentProductHasPhoto || hasPreviewPhoto)));
    persistActiveProductState();
    updateActiveBarcodeUI(currentProductCode, currentProductName, currentProductFound, currentProductHasPhoto);
    const canShowPhotoNow = canShowPhotoControlsNow();
    if (msg.requestPhoto && canShowPhotoNow) {
      showFeedback('found', 'Solicitud desde PC: toca "Cámara" o "Galería" para tomar la foto de ' + (currentProductName || code) + '.');
      const camBtn = document.getElementById('cameraProductPhotoBtn');
      if (camBtn) camBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function handleServerAck(ack) {
    if (ack.blocked) {
      showFeedback('err', ack.message || 'Dispositivo desconectado desde la PC.');
      return;
    }
    if (!ack.accepted) return;
    if (ack.codigo && currentProductCode && ack.codigo !== currentProductCode) {
      hasPreviewPhoto = false;
      productPhotoPreviewWrap.style.display = 'none';
      productPhotoPreview.src = '';
    }
    currentProductCode = ack.codigo || currentProductCode;
    currentProductName = ack.nombre || '';
    currentProductFound = Boolean(ack.found);
    currentProductHasPhoto = Boolean(ack.hasPhoto);
    pendingUnregisteredPhoto = !currentProductFound;
    persistActiveProductState();
    updateActiveBarcodeUI(currentProductCode, currentProductName, currentProductFound, currentProductHasPhoto);
    if (ack.found) {
      sessionScannedCodes.add(ack.codigo);
      showFeedback('found', '✓ El código ' + ack.codigo + ' ya fue dado de alta: "' + ack.nombre + '" ($' + Number(ack.precioVenta).toFixed(2) + ' MXN)');
    } else if (sessionScannedCodes.has(ack.codigo)) {
      showFeedback('found', '⚠ El código ' + ack.codigo + ' ya fue registrado (ya se pasó anteriormente en esta sesión).');
    } else {
      sessionScannedCodes.add(ack.codigo);
      showFeedback('new', '✓ Código ' + ack.codigo + ' enviado a la PC (nuevo producto)');
    }
  }

  function isValidBarcodeClient(code) {
    const clean = String(code || '').trim();
    if (clean.length < 6 || clean.length > 64) return false;
    if (/\s/.test(clean)) return false;
    if (/^[$€£¥]/.test(clean) || /^-?\d+[,.]\d+$/.test(clean) || /[%=]/.test(clean)) return false;
    return /^[A-Za-z0-9\-_./+$*#]+$/.test(clean);
  }

  async function sendScan(code, format) {
    if (stockAlertModalOpen || isPhotoOnlyModeNow()) return;
    const clean = String(code || '').trim();
    if (!clean) return;
    if (!isValidBarcodeClient(clean)) {
      showFeedback('err', 'Lectura descartada: "' + clean + '" no es un código de barras válido (mínimo 6 caracteres, sin espacios ni símbolos).');
      return;
    }
    const now = Date.now();
    if (clean === lastSentCode && now - lastSentTime < 900) return;
    lastSentCode = clean;
    lastSentTime = now;

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'scan',
        deviceId,
        deviceName: getDeviceName(),
        code: clean,
        format: format || 'BARCODE'
      }));
      return;
    }

    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026'
        },
        body: JSON.stringify({
          deviceId,
          deviceName: getDeviceName(),
          code: clean,
          format: format || 'BARCODE',
          companionToken: 'STOCKPRO_COMPANION_2026'
        })
      });
      const ack = await res.json();
      handleServerAck(ack);
    } catch {
      showFeedback('err', 'No se pudo enviar el código a la PC.');
    }
  }

  manualForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = manualCode.value;
    manualCode.value = '';
    sendScan(val, 'MANUAL');
  });

  function createZxingHints() {
    if (!window.ZXing) return undefined;
    const hints = new Map();
    const formats = [
      ZXing.BarcodeFormat.EAN_13,
      ZXing.BarcodeFormat.EAN_8,
      ZXing.BarcodeFormat.UPC_A,
      ZXing.BarcodeFormat.UPC_E,
      ZXing.BarcodeFormat.CODE_128,
      ZXing.BarcodeFormat.CODE_39,
      ZXing.BarcodeFormat.QR_CODE
    ];
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, formats);
    hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
    return hints;
  }

  async function startCamera() {
    if (isPhotoOnlyModeNow()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      httpCameraNotice.style.display = 'block';
      showFeedback('err', 'El navegador requiere HTTPS o captura de foto para usar la cámara.');
      return;
    }

    try {
      if (activeStream) {
        activeStream.getTracks().forEach(t => t.stop());
      }
      activeStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      videoEl.srcObject = activeStream;
      await videoEl.play();
      startCamBtn.textContent = 'Cámara Activa';

      const track = activeStream.getVideoTracks()[0];
      const caps = track && track.getCapabilities ? track.getCapabilities() : {};
      if (caps.torch) {
        torchBtn.style.display = 'block';
        torchBtn.onclick = async () => {
          torchOn = !torchOn;
          await track.applyConstraints({ advanced: [{ torch: torchOn }] });
          torchBtn.textContent = torchOn ? 'Apagar Linterna' : 'Linterna';
        };
      }

      function isValidGtinCheckDigit(code) {
        if (!/^\d+$/.test(code)) return true;
        if (code.length !== 8 && code.length !== 12 && code.length !== 13 && code.length !== 14) return true;
        let sum = 0;
        for (let i = code.length - 2, pos = 0; i >= 0; i--, pos++) {
          sum += Number(code[i]) * (pos % 2 === 0 ? 3 : 1);
        }
        const expected = (10 - (sum % 10)) % 10;
        return expected === Number(code[code.length - 1]);
      }

      let consensusCode = '';
      let consensusCount = 0;
      let consensusAt = 0;
      let lastConfirmedCode = '';
      let lastConfirmedAt = 0;

      function confirmCameraFrame(rawVal, fmt) {
        const clean = String(rawVal || '').trim();
        if (!isValidBarcodeClient(clean)) return null;
        const fmtUpper = String(fmt || '').toUpperCase();
        const isGtin = fmtUpper.includes('EAN') || fmtUpper.includes('UPC') || (/^\d+$/.test(clean) && (clean.length === 8 || clean.length === 12 || clean.length === 13 || clean.length === 14));
        if (isGtin && !isValidGtinCheckDigit(clean)) return null;

        const now = Date.now();
        if (clean === consensusCode && now - consensusAt <= 750) {
          consensusCount += 1;
        } else {
          consensusCode = clean;
          consensusCount = 1;
        }
        consensusAt = now;
        if (consensusCount < 2) return null;
        if (clean === lastConfirmedCode && now - lastConfirmedAt < 1100) return null;
        lastConfirmedCode = clean;
        lastConfirmedAt = now;
        consensusCount = 0;
        return clean;
      }

      scanningLoopActive = true;
      if ('BarcodeDetector' in window) {
        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code']
        });
        const tick = async () => {
          if (!scanningLoopActive) return;
          try {
            if (videoEl.readyState >= 2) {
              const codes = await detector.detect(videoEl);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                const fmt = codes[0].format || 'BARCODE';
                const confirmed = confirmCameraFrame(codes[0].rawValue, fmt);
                if (confirmed && !stockAlertModalOpen) {
                  beep(1950, 120);
                  sendScan(confirmed, fmt);
                }
              }
            }
          } catch {}
          setTimeout(tick, 110);
        };
        tick();
      } else if (window.ZXing) {
        zxingReader = new ZXing.BrowserMultiFormatReader(createZxingHints());
        zxingReader.decodeFromVideoElementContinuously(videoEl, (result) => {
          if (result && result.getText && !stockAlertModalOpen) {
            const fmt = String(result.getBarcodeFormat ? result.getBarcodeFormat() : 'ZXING');
            const confirmed = confirmCameraFrame(result.getText(), fmt);
            if (confirmed) {
              beep(1950, 120);
              sendScan(confirmed, fmt);
            }
          }
        });
      }
    } catch (err) {
      httpCameraNotice.style.display = 'block';
      showFeedback('err', 'No se pudo abrir la cámara en vivo: ' + (err.message || err));
    }
  }

  openHttpsBtn.addEventListener('click', () => {
    const httpsPort = Number(location.port || 5842) + 1;
    const modeQuery = photoOnlyUrlMode ? '?mode=photo' : (posScanOnly ? '?mode=pos' : '');
    location.href = 'https://' + location.hostname + ':' + httpsPort + '/scanner' + modeQuery;
  });

  const cameraProductPhotoBtn = document.getElementById('cameraProductPhotoBtn');
  const galleryProductPhotoBtn = document.getElementById('galleryProductPhotoBtn');
  const cameraProductPhotoUpload = document.getElementById('cameraProductPhotoUpload');
  const galleryProductPhotoUpload = document.getElementById('galleryProductPhotoUpload');
  const productPhotoPreviewWrap = document.getElementById('productPhotoPreviewWrap');
  const productPhotoPreview = document.getElementById('productPhotoPreview');
  const productPhotoName = document.getElementById('productPhotoName');
  const productPhotoDownloadLink = document.getElementById('productPhotoDownloadLink');
  const photoConfirmModal = document.getElementById('photoConfirmModal');
  const photoConfirmTitle = document.getElementById('photoConfirmTitle');
  const photoConfirmMsg = document.getElementById('photoConfirmMsg');
  const photoConfirmDest = document.getElementById('photoConfirmDest');
  const photoConfirmPreview = document.getElementById('photoConfirmPreview');
  const photoConfirmYesBtn = document.getElementById('photoConfirmYesBtn');
  const photoConfirmNoBtn = document.getElementById('photoConfirmNoBtn');
  let pendingPhotoIsUpdate = false;
  let activeDownloadObjectUrl = '';

  function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(parts[1] || '');
    const u8 = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) u8[i] = bstr.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }

  function compressToJpegDataUrl(source, srcW, srcH) {
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(srcW || 1, srcH || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((srcW || 640) * scale));
    canvas.height = Math.max(1, Math.round((srcH || 480) * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  async function saveToPhoneAndSendPhoto(dataUrl, showMessages) {
    const activeCode = (desktopPhotoCtx && desktopPhotoCtx.barcode) || currentProductCode || lastSentCode || '';
    const codePart = (activeCode || 'producto').replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = 'StockPro_' + (codePart || 'producto') + '_' + Date.now() + '.jpg';

    hasPreviewPhoto = true;
    productPhotoPreview.src = dataUrl;
    productPhotoName.textContent = fileName;
    if (activeDownloadObjectUrl) {
      try { URL.revokeObjectURL(activeDownloadObjectUrl); } catch {}
      activeDownloadObjectUrl = '';
    }
    let downloadHref = dataUrl;
    try {
      const blob = dataUrlToBlob(dataUrl);
      activeDownloadObjectUrl = URL.createObjectURL(blob);
      downloadHref = activeDownloadObjectUrl;
    } catch {}
    productPhotoDownloadLink.href = downloadHref;
    productPhotoDownloadLink.download = fileName;
    productPhotoPreviewWrap.style.display = 'block';
    if (showMessages) {
      showFeedback('new', 'Enviando foto a StockPro Windows...', true);
    } else {
      feedbackEl.className = 'flash';
      feedbackEl.textContent = '';
    }

    async function postPhotoWithRetry(payloadBody) {
      let lastError = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch('/api/photo?t=' + Date.now() + '_' + attempt, {
            method: 'POST',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              'X-StockPro-Companion-Token': 'STOCKPRO_COMPANION_2026'
            },
            body: payloadBody
          });
          const json = await res.json();
          return { status: res.status, json };
        } catch (err) {
          lastError = err;
          if (attempt < 2) {
            await new Promise(r => setTimeout(r, 350 * (attempt + 1)));
          }
        }
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingWsPhotoResolve = null;
            reject(lastError || new Error('Timeout WS photo'));
          }, 5000);
          pendingWsPhotoResolve = (msg) => {
            clearTimeout(timer);
            resolve({ status: 200, json: msg });
          };
          try {
            ws.send(JSON.stringify({
              type: 'photo',
              deviceId,
              deviceName: getDeviceName(),
              barcode: activeCode,
              imageDataUrl: dataUrl
            }));
          } catch (wsErr) {
            clearTimeout(timer);
            pendingWsPhotoResolve = null;
            reject(wsErr);
          }
        });
      }
      throw lastError || new Error('Network error');
    }

    try {
      const payloadBody = JSON.stringify({
        deviceId,
        deviceName: getDeviceName(),
        barcode: activeCode,
        imageDataUrl: dataUrl,
        companionToken: 'STOCKPRO_COMPANION_2026'
      });
      const { status, json } = await postPhotoWithRetry(payloadBody);
      if (status === 403 || json.blocked) {
        showFeedback('err', json.message || 'Dispositivo desconectado desde la PC.');
        return;
      }
      if (json.accepted) {
        if (showMessages) {
          showFeedback('found', activeCode ? ('✓ Foto enviada para confirmar en la PC (' + activeCode + ').') : '✓ Foto enviada para confirmar en la PC.', true);
        }
      } else {
        showFeedback('err', json.message || 'No se pudo enviar la fotografía a la PC.');
      }
    } catch {
      showFeedback('err', 'Error al enviar fotografía a la PC por Wi-Fi.');
    }
  }

  async function handleCapturedPhoto(dataUrl) {
    let liveCtx = desktopPhotoCtx;
    try {
      const res = await fetch('/api/photo-context?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const ctxJson = await res.json();
        liveCtx = {
          canAcceptPhoto: Boolean(ctxJson.canAcceptPhoto),
          targetType: ctxJson.targetType || 'none',
          targetLabel: ctxJson.targetLabel || '',
          barcode: ctxJson.barcode || '',
          productName: ctxJson.productName || '',
          hasPhoto: Boolean(ctxJson.hasPhoto)
        };
        desktopPhotoCtx = liveCtx;
      }
    } catch {}

    const desktopHasPhoto = Boolean(liveCtx && liveCtx.hasPhoto);
    pendingPhotoIsUpdate = desktopHasPhoto;
    pendingPhotoDataUrl = dataUrl;
    photoConfirmPreview.src = dataUrl;

    const prodLabel = (liveCtx && liveCtx.productName) || currentProductName;
    if (liveCtx && liveCtx.targetLabel) {
      photoConfirmDest.textContent = 'Destino: ' + liveCtx.targetLabel;
      photoConfirmDest.style.display = 'block';
    } else {
      photoConfirmDest.style.display = 'none';
    }

    if (desktopHasPhoto) {
      photoConfirmTitle.textContent = '¿Actualizar la foto del producto?';
      photoConfirmMsg.textContent = prodLabel
        ? 'El producto "' + prodLabel + '" ya tiene una imagen registrada en la PC. ¿Deseas actualizarla por esta nueva foto o dejar la actual tal cual?'
        : 'Ya hay una imagen agregada en el programa de la PC. ¿Deseas actualizarla por esta nueva foto o dejar la actual tal cual?';
      photoConfirmNoBtn.textContent = 'No, conservar actual';
      photoConfirmYesBtn.textContent = 'Sí, actualizar';
    } else {
      photoConfirmTitle.textContent = '¿Deseas agregar esta imagen?';
      photoConfirmMsg.textContent = prodLabel
        ? 'Revisa cómo salió la foto. ¿Deseas agregar esta imagen nueva a "' + prodLabel + '"?'
        : 'Revisa cómo salió la foto. ¿Deseas agregar esta imagen nueva?';
      photoConfirmNoBtn.textContent = 'No';
      photoConfirmYesBtn.textContent = 'Sí, agregar';
    }

    photoConfirmModal.classList.add('show');
  }

  photoConfirmYesBtn.addEventListener('click', () => {
    const dataUrl = pendingPhotoDataUrl;
    const wasUpdate = pendingPhotoIsUpdate;
    pendingPhotoDataUrl = '';
    photoConfirmModal.classList.remove('show');
    if (dataUrl) saveToPhoneAndSendPhoto(dataUrl, wasUpdate);
  });

  photoConfirmNoBtn.addEventListener('click', () => {
    const wasUpdate = pendingPhotoIsUpdate;
    pendingPhotoDataUrl = '';
    photoConfirmModal.classList.remove('show');
    if (wasUpdate) {
      showFeedback('found', 'Se conservó la foto actual del producto tal cual.', true);
    } else {
      feedbackEl.className = 'flash';
      feedbackEl.textContent = '';
    }
  });

  const inAppPhotoCamModal = document.getElementById('inAppPhotoCamModal');
  const inAppPhotoVideo = document.getElementById('inAppPhotoVideo');
  const inAppPhotoShutterBtn = document.getElementById('inAppPhotoShutterBtn');
  const inAppPhotoCancelBtn = document.getElementById('inAppPhotoCancelBtn');
  const inAppPhotoCloseBtn = document.getElementById('inAppPhotoCloseBtn');
  let inAppPhotoStream = null;
  let resumeBarcodeCamAfterPhoto = false;

  function closeInAppPhotoCamera() {
    if (inAppPhotoStream) {
      inAppPhotoStream.getTracks().forEach(t => t.stop());
      inAppPhotoStream = null;
    }
    inAppPhotoVideo.srcObject = null;
    inAppPhotoCamModal.classList.remove('show');
    if (resumeBarcodeCamAfterPhoto && !isPhotoOnlyModeNow()) {
      resumeBarcodeCamAfterPhoto = false;
      startCamera();
    } else {
      resumeBarcodeCamAfterPhoto = false;
    }
  }

  async function openInAppPhotoCamera() {
    getAudioCtx();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraProductPhotoUpload.value = '';
      cameraProductPhotoUpload.click();
      return;
    }
    if (activeStream) {
      resumeBarcodeCamAfterPhoto = true;
      scanningLoopActive = false;
      activeStream.getTracks().forEach(t => t.stop());
      activeStream = null;
      videoEl.srcObject = null;
      startCamBtn.textContent = 'Activar Cámara Trasera';
    }
    inAppPhotoCamModal.classList.add('show');
    try {
      inAppPhotoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        audio: false
      });
      inAppPhotoVideo.srcObject = inAppPhotoStream;
      await inAppPhotoVideo.play();
    } catch {
      closeInAppPhotoCamera();
      cameraProductPhotoUpload.value = '';
      cameraProductPhotoUpload.click();
    }
  }

  inAppPhotoShutterBtn.addEventListener('click', () => {
    if (!inAppPhotoVideo || inAppPhotoVideo.readyState < 2 || !inAppPhotoVideo.videoWidth) return;
    playShutterSound();
    if (navigator.vibrate) navigator.vibrate(45);
    const dataUrl = compressToJpegDataUrl(inAppPhotoVideo, inAppPhotoVideo.videoWidth, inAppPhotoVideo.videoHeight);
    closeInAppPhotoCamera();
    handleCapturedPhoto(dataUrl);
  });

  inAppPhotoCancelBtn.addEventListener('click', closeInAppPhotoCamera);
  inAppPhotoCloseBtn.addEventListener('click', closeInAppPhotoCamera);

  cameraProductPhotoBtn.addEventListener('click', () => {
    openInAppPhotoCamera();
  });

  galleryProductPhotoBtn.addEventListener('click', () => {
    getAudioCtx();
    galleryProductPhotoUpload.value = '';
    galleryProductPhotoUpload.click();
  });

  function decodeAndProcessImageFile(file) {
    function loadFromSrc(src, revokeUrl) {
      const img = new Image();
      img.onload = () => {
        try {
          const dataUrl = compressToJpegDataUrl(img, img.naturalWidth, img.naturalHeight);
          if (revokeUrl) { try { URL.revokeObjectURL(revokeUrl); } catch {} }
          handleCapturedPhoto(dataUrl);
        } catch {
          if (revokeUrl) { try { URL.revokeObjectURL(revokeUrl); } catch {} }
          showFeedback('err', 'No se pudo procesar la fotografía tomada.');
        }
      };
      img.onerror = () => {
        if (revokeUrl) {
          try { URL.revokeObjectURL(revokeUrl); } catch {}
          const reader = new FileReader();
          reader.onload = () => {
            const rawSrc = typeof reader.result === 'string' ? reader.result : '';
            if (rawSrc) loadFromSrc(rawSrc, '');
            else showFeedback('err', 'No se pudo leer la imagen seleccionada.');
          };
          reader.onerror = () => showFeedback('err', 'No se pudo leer la imagen seleccionada.');
          reader.readAsDataURL(file);
        } else {
          showFeedback('err', 'No se pudo leer la imagen seleccionada.');
        }
      };
      img.src = src;
    }

    try {
      const objUrl = URL.createObjectURL(file);
      loadFromSrc(objUrl, objUrl);
    } catch {
      const reader = new FileReader();
      reader.onload = () => {
        const rawSrc = typeof reader.result === 'string' ? reader.result : '';
        if (rawSrc) loadFromSrc(rawSrc, '');
        else showFeedback('err', 'No se pudo leer la imagen seleccionada.');
      };
      reader.onerror = () => showFeedback('err', 'No se pudo leer la imagen seleccionada.');
      reader.readAsDataURL(file);
    }
  }

  function processProductPhotoInput(inputEl, isCamera) {
    const file = inputEl.files && inputEl.files[0];
    inputEl.value = '';
    if (!file) return;
    if (isCamera) {
      playShutterSound();
      if (navigator.vibrate) navigator.vibrate(45);
    }
    decodeAndProcessImageFile(file);
  }

  cameraProductPhotoUpload.addEventListener('change', () => processProductPhotoInput(cameraProductPhotoUpload, true));
  galleryProductPhotoUpload.addEventListener('change', () => processProductPhotoInput(galleryProductPhotoUpload, false));

  photoCaptureInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file || !window.ZXing) return;
    try {
      const url = URL.createObjectURL(file);
      const reader = new ZXing.BrowserMultiFormatReader(createZxingHints());
      const res = await reader.decodeFromImageUrl(url);
      URL.revokeObjectURL(url);
      if (res && res.getText) sendScan(res.getText(), 'PHOTO');
    } catch {
      showFeedback('err', 'No se detectó ningún código en la fotografía.');
    } finally {
      photoCaptureInput.value = '';
    }
  });

  if (!isPhotoOnlyModeNow() && location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    httpCameraNotice.style.display = 'block';
  }

  if (currentProductCode) {
    updateActiveBarcodeUI(currentProductCode, currentProductName, currentProductFound, currentProductHasPhoto);
  } else {
    updateActiveBarcodeUI('', '', false, false);
  }
  startCamBtn.addEventListener('click', startCamera);
  registerDevice();
  connectWebSocket();
  setInterval(registerDevice, 15000);

  function notifyUnload() {
    try {
      const payload = JSON.stringify({
        deviceId,
        companionToken: 'STOCKPRO_COMPANION_2026'
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/unregister', new Blob([payload], { type: 'application/json' }));
      } else {
        fetch('/api/unregister', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true
        }).catch(() => {});
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    } catch {}
  }
  window.addEventListener('beforeunload', notifyUnload);
  window.addEventListener('pagehide', notifyUnload);

  fetch('/api/active-barcode', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(msg => { if (msg && msg.barcode) applyActiveBarcodeFromPc(msg); })
    .catch(() => {});
})();
</script>
</body>
</html>
""";

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try { _scannerService.PingDispositivoRemotoSolicitado -= OnPingSolicitadoAsync; } catch { }
        try { _scannerService.CodigoActivoMovilSolicitado -= OnCodigoActivoMovilSolicitadoAsync; } catch { }
        try { Detener(); } catch { }
        try { _localCert?.Dispose(); } catch { }
    }
}
