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

public interface IMobileWifiScannerService : IDisposable
{
    bool EstaActivo { get; }
    bool HttpsActivo { get; }
    int PuertoHttp { get; }
    int PuertoHttps { get; }
    string UrlHttpPrincipal { get; }
    string UrlHttpsPrincipal { get; }
    IReadOnlyList<string> IpsLocales { get; }

    void Iniciar();
    void Detener();
    byte[] GenerarQrEmparejamientoPng(string url);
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
    private volatile bool _disposed;

    public bool EstaActivo { get; private set; }
    public bool HttpsActivo { get; private set; }
    public int PuertoHttp { get; private set; } = 5842;
    public int PuertoHttps { get; private set; } = 5843;
    public IReadOnlyList<string> IpsLocales { get; private set; } = [];

    public string UrlHttpPrincipal =>
        IpsLocales.Count > 0 ? $"http://{IpsLocales[0]}:{PuertoHttp}/scanner" : $"http://127.0.0.1:{PuertoHttp}/scanner";

    public string UrlHttpsPrincipal =>
        IpsLocales.Count > 0 ? $"https://{IpsLocales[0]}:{PuertoHttps}/scanner" : $"https://127.0.0.1:{PuertoHttps}/scanner";

    private static readonly string CertFilePath =
        AppStoragePaths.LocalCertFilePath;

    public MobileWifiScannerService(
        IBarcodeScannerService scannerService,
        IServiceProvider serviceProvider)
    {
        _scannerService = scannerService;
        _serviceProvider = serviceProvider;

        _scannerService.PingDispositivoRemotoSolicitado += OnPingSolicitadoAsync;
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
    }

    public void Detener()
    {
        EstaActivo = false;
        HttpsActivo = false;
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
        foreach (var kv in _ultimoHeartbeatUtc)
        {
            if (kv.Value < limite && !_scannerService.EsDispositivoBloqueado(kv.Key) && !_wsSessions.ContainsKey(kv.Key))
            {
                _scannerService.MarcarEstadoDispositivo(
                    kv.Key,
                    EstadoDispositivoEscaneo.EsperandoConexion,
                    "Sin actividad reciente (>35s)");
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
                    ? "Fotografía enviada y agregada automáticamente en la PC."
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
            var producto = await db.Productos.AsNoTracking()
                .FirstOrDefaultAsync(p => p.CodigoBarras == cleanCode);

            if (producto is not null)
            {
                return new
                {
                    accepted = true,
                    blocked = false,
                    found = true,
                    codigo = cleanCode,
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
            "Access-Control-Allow-Headers: Content-Type\r\n" +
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

    private static string GenerarHtmlEscanerMovil() => """
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<title>Escáner Android Wi-Fi / Red Bluetooth — StockPro Windows</title>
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
  .reticle { position: absolute; inset: 18% 10%; border: 2px solid rgba(56, 189, 248, 0.85); border-radius: 10px; box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.25); pointer-events: none; }
  .laser { position: absolute; left: 8%; right: 8%; top: 50%; height: 2px; background: #ef4444; box-shadow: 0 0 8px #ef4444; }
  .flash { padding: 12px; border-radius: 10px; font-size: 14px; font-weight: 600; display: none; }
  .flash.show { display: block; }
  .flash.found { background: #064e3b; border: 1px solid #10b981; color: #ecfdf5; }
  .flash.new { background: #78350f; border: 1px solid #f59e0b; color: #fef3c7; }
  .flash.err { background: #7f1d1d; border: 1px solid #ef4444; color: #fee2e2; }
  .meta { font-size: 11px; color: #94a3b8; line-height: 1.4; }
</style>
</head>
<body>
<header>
  <div>
    <h1>Escáner Android (Wi-Fi / Bluetooth)</h1>
    <div id="devIdLabel" class="meta"></div>
  </div>
  <span id="connBadge" class="badge">Conectando...</span>
</header>

<main>
  <div class="card">
    <label>Nombre identificador de este teléfono</label>
    <div class="row">
      <input id="deviceName" type="text" placeholder="Ej. Android Caja 1" />
      <button id="saveNameBtn" type="button" class="sec" style="max-width: 115px;">Guardar</button>
    </div>
  </div>

  <div class="cam-wrap">
    <video id="video" playsinline muted autoplay></video>
    <div class="reticle"><div class="laser"></div></div>
  </div>

  <div class="row">
    <button id="startCamBtn" type="button" class="ok">Activar Cámara Trasera</button>
    <button id="torchBtn" type="button" class="sec" style="display:none;">Linterna</button>
  </div>

  <div id="httpCameraNotice" class="card meta" style="display:none; border-color:#f59e0b; color:#fde68a;">
    Android bloquea video en vivo sin HTTPS. Puedes abrir la versión HTTPS (acepta el aviso local una vez) o usar captura de foto directa:
    <div style="margin-top:8px;" class="row">
      <button id="openHttpsBtn" type="button">Abrir HTTPS (Cámara en Vivo)</button>
    </div>
    <div style="margin-top:8px;">
      <input id="photoCaptureInput" type="file" accept="image/*" capture="environment" />
    </div>
  </div>

  <div class="card">
    <label>Foto de producto (se guarda copia en este celular y se agrega sola en PC)</label>
    <div class="row">
      <button id="takeProductPhotoBtn" type="button" class="ok">Tomar Foto del Producto</button>
      <button id="pickProductPhotoBtn" type="button" class="sec">Cámara / Galería</button>
    </div>
    <input id="productPhotoUpload" type="file" accept="image/*" capture="environment" style="display:none;" />
    <div id="productPhotoPreviewWrap" style="display:none; margin-top:10px;">
      <img id="productPhotoPreview" alt="Vista previa" style="width:100%; max-height:180px; object-fit:contain; border-radius:8px; background:#0f172a; border:1px solid #334155;" />
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:6px;">
        <span id="productPhotoName" class="meta"></span>
        <a id="productPhotoDownloadLink" href="#" download="producto.jpg" style="color:#38bdf8; font-size:12px; font-weight:700; text-decoration:none;">Descargar copia</a>
      </div>
    </div>
  </div>

  <div id="feedback" class="flash"></div>

  <div class="card">
    <label>Envío manual / comprobación directa (conserva ceros iniciales)</label>
    <form id="manualForm" class="row">
      <input id="manualCode" type="text" inputmode="text" placeholder="Ej. 007501055300075" />
      <button type="submit" style="max-width: 120px;">Enviar</button>
    </form>
  </div>

  <div class="card meta">
    Formatos soportados: EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39 y QR.<br />
    Funciona por Wi-Fi local o Red Bluetooth (Anclaje Bluetooth). Cada lectura o fotografía se envía automáticamente a StockPro Windows.
  </div>
</main>

<script src="/zxing.min.js"></script>
<script>
(function() {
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

  function beep(freq, ms) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.value = 0.22;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => { osc.stop(); ctx.close(); }, ms);
    } catch {}
  }

  function showFeedback(type, text) {
    feedbackEl.className = 'flash show ' + type;
    feedbackEl.textContent = text;
    if (navigator.vibrate) navigator.vibrate(type === 'err' ? [120, 60, 120] : 80);
    beep(type === 'err' ? 420 : (type === 'new' ? 980 : 1480), 120);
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, deviceName: getDeviceName() })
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

  function handleServerAck(ack) {
    if (ack.blocked) {
      showFeedback('err', ack.message || 'Dispositivo desconectado desde la PC.');
      return;
    }
    if (!ack.accepted) return;
    if (ack.found) {
      showFeedback('found', '✓ ' + ack.codigo + ' — ' + ack.nombre + ' ($' + Number(ack.precioVenta).toFixed(2) + ' MXN)');
    } else {
      showFeedback('new', '✓ ' + ack.codigo + ' enviado a PC (nuevo producto)');
    }
  }

  async function sendScan(code, format) {
    const clean = String(code || '').trim();
    if (!clean) return;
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          deviceName: getDeviceName(),
          code: clean,
          format: format || 'BARCODE'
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
                await sendScan(codes[0].rawValue, codes[0].format || 'BARCODE');
              }
            }
          } catch {}
          setTimeout(tick, 180);
        };
        tick();
      } else if (window.ZXing) {
        zxingReader = new ZXing.BrowserMultiFormatReader(createZxingHints());
        zxingReader.decodeFromVideoElementContinuously(videoEl, (result) => {
          if (result && result.getText) {
            sendScan(result.getText(), String(result.getBarcodeFormat ? result.getBarcodeFormat() : 'ZXING'));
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
    location.href = 'https://' + location.hostname + ':' + httpsPort + '/scanner';
  });

  const takeProductPhotoBtn = document.getElementById('takeProductPhotoBtn');
  const pickProductPhotoBtn = document.getElementById('pickProductPhotoBtn');
  const productPhotoUpload = document.getElementById('productPhotoUpload');
  const productPhotoPreviewWrap = document.getElementById('productPhotoPreviewWrap');
  const productPhotoPreview = document.getElementById('productPhotoPreview');
  const productPhotoName = document.getElementById('productPhotoName');
  const productPhotoDownloadLink = document.getElementById('productPhotoDownloadLink');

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

  async function saveToPhoneAndSendPhoto(dataUrl) {
    const codePart = (lastSentCode || 'producto').replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = 'StockPro_' + codePart + '_' + Date.now() + '.jpg';

    productPhotoPreview.src = dataUrl;
    productPhotoName.textContent = fileName;
    productPhotoDownloadLink.href = dataUrl;
    productPhotoDownloadLink.download = fileName;
    productPhotoPreviewWrap.style.display = 'block';

    try {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {}

    try {
      const res = await fetch('/api/photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          deviceName: getDeviceName(),
          barcode: lastSentCode || '',
          imageDataUrl: dataUrl
        })
      });
      const json = await res.json();
      if (res.status === 403 || json.blocked) {
        showFeedback('err', json.message || 'Dispositivo desconectado desde la PC.');
        return;
      }
      if (json.accepted) {
        showFeedback('found', '✓ Foto guardada en celular y agregada sola en la PC.');
      } else {
        showFeedback('err', json.message || 'No se pudo enviar la fotografía a la PC.');
      }
    } catch {
      showFeedback('err', 'Error al enviar fotografía a la PC por Wi-Fi.');
    }
  }

  takeProductPhotoBtn.addEventListener('click', () => {
    if (activeStream && videoEl.readyState >= 2) {
      const dataUrl = compressToJpegDataUrl(videoEl, videoEl.videoWidth, videoEl.videoHeight);
      saveToPhoneAndSendPhoto(dataUrl);
    } else {
      productPhotoUpload.click();
    }
  });

  pickProductPhotoBtn.addEventListener('click', () => productPhotoUpload.click());

  productPhotoUpload.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dataUrl = compressToJpegDataUrl(img, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(objUrl);
      saveToPhoneAndSendPhoto(dataUrl);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      showFeedback('err', 'No se pudo leer la imagen seleccionada.');
    };
    img.src = objUrl;
    productPhotoUpload.value = '';
  });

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

  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    httpCameraNotice.style.display = 'block';
  }

  startCamBtn.addEventListener('click', startCamera);
  registerDevice();
  connectWebSocket();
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
        try { Detener(); } catch { }
        try { _localCert?.Dispose(); } catch { }
    }
}
