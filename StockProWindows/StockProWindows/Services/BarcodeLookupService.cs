using System.IO;
using System.Net.Http;
using System.Text.Json;
using StockProWindows.Data;

namespace StockProWindows.Services;

public record BarcodeLookupResult(
    bool Encontrado,
    string Fuente,
    string Nombre,
    string Categoria,
    string? RutaImagenLocal,
    string Mensaje);

public interface IBarcodeLookupService
{
    Task<BarcodeLookupResult> BuscarProductoAsync(string codigoBarras, CancellationToken ct = default);
    Task<string?> CopiarImagenLocalAsync(string archivoOrigen, string codigoBarras);
    string GenerarCodigoInterno();
}

public class BarcodeLookupService : IBarcodeLookupService
{
    private readonly HttpClient _httpClient;

    public BarcodeLookupService()
    {
        _httpClient = new HttpClient
        {
            Timeout = TimeSpan.FromSeconds(10)
        };
        _httpClient.DefaultRequestHeaders.UserAgent.ParseAdd("StockProWindows/1.0 (+https://stockpro.local)");
    }

    public string GenerarCodigoInterno()
    {
        // Prefijo GS1 200 (uso interno en tienda) + 9 dígitos aleatorios + dígito verificador EAN-13
        var random = Random.Shared;
        string base12 = "200" + random.Next(100000000, 999999999).ToString();
        int sum = 0;
        for (int i = 0; i < 12; i++)
        {
            int digit = base12[i] - '0';
            sum += (i % 2 == 0) ? digit : digit * 3;
        }
        int checkDigit = (10 - (sum % 10)) % 10;
        return base12 + checkDigit;
    }

    public async Task<BarcodeLookupResult> BuscarProductoAsync(string codigoBarras, CancellationToken ct = default)
    {
        string codigo = codigoBarras.Trim();
        if (string.IsNullOrWhiteSpace(codigo))
            return new BarcodeLookupResult(false, "Ninguna", string.Empty, "General", null, "Código vacío.");

        try
        {
            // 1. Primera consulta: UPCitemdb (productos generales, plásticos, papelería, hogar)
            var upcResult = await ConsultarUpcItemDbAsync(codigo, ct);
            if (upcResult is not null)
                return upcResult;

            // 2. Segunda consulta en cascada: OpenFoodFacts v3.6 (alimentos y bebidas)
            var offResult = await ConsultarOpenFoodFactsAsync(codigo, ct);
            if (offResult is not null)
                return offResult;

            return new BarcodeLookupResult(
                false,
                "Sin resultados",
                string.Empty,
                "General",
                null,
                "No encontrado en internet, ingrésalo manualmente.");
        }
        catch (Exception)
        {
            return new BarcodeLookupResult(
                false,
                "Sin conexión",
                string.Empty,
                "General",
                null,
                "Sin conexión o tiempo agotado. No encontrado en internet, ingrésalo manualmente.");
        }
    }

    private async Task<BarcodeLookupResult?> ConsultarUpcItemDbAsync(string codigo, CancellationToken ct)
    {
        try
        {
            string url = $"https://api.upcitemdb.com/prod/trial/lookup?upc={Uri.EscapeDataString(codigo)}";
            using var response = await _httpClient.GetAsync(url, ct);
            if (!response.IsSuccessStatusCode)
                return null;

            string json = await response.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);

            if (!doc.RootElement.TryGetProperty("items", out var items) ||
                items.ValueKind != JsonValueKind.Array ||
                items.GetArrayLength() == 0)
            {
                return null;
            }

            var item = items[0];
            string brand = item.TryGetProperty("brand", out var b) ? b.GetString()?.Trim() ?? "" : "";
            string title = item.TryGetProperty("title", out var t) ? t.GetString()?.Trim() ?? "" : "";
            string category = item.TryGetProperty("category", out var c) ? c.GetString()?.Trim() ?? "General" : "General";

            string nombreCompleto = string.IsNullOrWhiteSpace(brand)
                ? title
                : title.StartsWith(brand, StringComparison.OrdinalIgnoreCase) ? title : $"{brand} {title}";

            if (string.IsNullOrWhiteSpace(nombreCompleto))
                return null;

            string? imageUrl = null;
            if (item.TryGetProperty("images", out var images) &&
                images.ValueKind == JsonValueKind.Array &&
                images.GetArrayLength() > 0)
            {
                imageUrl = images[0].GetString();
            }

            string? rutaLocal = await DescargarImagenAsync(imageUrl, codigo, ct);
            string categoriaLimpia = SimplificarCategoria(category);

            return new BarcodeLookupResult(
                true,
                "UPCitemdb",
                nombreCompleto.Trim(),
                categoriaLimpia,
                rutaLocal,
                "Producto encontrado en UPCitemdb.");
        }
        catch
        {
            return null;
        }
    }

    private async Task<BarcodeLookupResult?> ConsultarOpenFoodFactsAsync(string codigo, CancellationToken ct)
    {
        try
        {
            string url = $"https://world.openfoodfacts.org/api/v3.6/product/{Uri.EscapeDataString(codigo)}.json";
            using var response = await _httpClient.GetAsync(url, ct);
            if (!response.IsSuccessStatusCode)
                return null;

            string json = await response.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);

            if (!doc.RootElement.TryGetProperty("product", out var product) ||
                product.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            string brand = product.TryGetProperty("brands", out var b) ? b.GetString()?.Split(',')[0].Trim() ?? "" : "";
            string name = product.TryGetProperty("product_name", out var n) ? n.GetString()?.Trim() ?? "" : "";
            if (string.IsNullOrWhiteSpace(name) && product.TryGetProperty("product_name_es", out var nes))
                name = nes.GetString()?.Trim() ?? "";

            string category = product.TryGetProperty("categories", out var c) ? c.GetString()?.Split(',')[0].Trim() ?? "Alimentos" : "Alimentos";

            string nombreCompleto = string.IsNullOrWhiteSpace(brand)
                ? name
                : name.StartsWith(brand, StringComparison.OrdinalIgnoreCase) ? name : $"{brand} {name}";

            if (string.IsNullOrWhiteSpace(nombreCompleto))
                return null;

            string? imageUrl = null;
            if (product.TryGetProperty("image_front_url", out var frontImg))
                imageUrl = frontImg.GetString();
            if (string.IsNullOrWhiteSpace(imageUrl) && product.TryGetProperty("image_url", out var fallbackImg))
                imageUrl = fallbackImg.GetString();

            string? rutaLocal = await DescargarImagenAsync(imageUrl, codigo, ct);
            string categoriaLimpia = SimplificarCategoria(category);

            return new BarcodeLookupResult(
                true,
                "OpenFoodFacts",
                nombreCompleto.Trim(),
                string.IsNullOrWhiteSpace(categoriaLimpia) ? "Alimentos y Bebidas" : categoriaLimpia,
                rutaLocal,
                "Producto encontrado en OpenFoodFacts.");
        }
        catch
        {
            return null;
        }
    }

    private async Task<string?> DescargarImagenAsync(string? imageUrl, string codigoBarras, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(imageUrl) || !Uri.TryCreate(imageUrl, UriKind.Absolute, out _))
            return null;

        try
        {
            Directory.CreateDirectory(AppDbContext.ImagesFolderPath);
            using var imgResponse = await _httpClient.GetAsync(imageUrl, ct);
            if (!imgResponse.IsSuccessStatusCode)
                return null;

            byte[] bytes = await imgResponse.Content.ReadAsByteArrayAsync(ct);
            if (bytes.Length == 0)
                return null;

            string ext = ".jpg";
            var mediaType = imgResponse.Content.Headers.ContentType?.MediaType;
            if (mediaType?.Contains("png", StringComparison.OrdinalIgnoreCase) == true)
                ext = ".png";
            else if (mediaType?.Contains("webp", StringComparison.OrdinalIgnoreCase) == true)
                ext = ".webp";

            string safeCode = LimpiarNombreArchivo(codigoBarras);
            string fileName = $"{safeCode}_{DateTime.Now:yyyyMMddHHmmss}{ext}";
            string fullPath = Path.Combine(AppDbContext.ImagesFolderPath, fileName);

            await File.WriteAllBytesAsync(fullPath, bytes, ct);
            return Path.Combine("ImagenesProductos", fileName);
        }
        catch
        {
            return null;
        }
    }

    public async Task<string?> CopiarImagenLocalAsync(string archivoOrigen, string codigoBarras)
    {
        if (!File.Exists(archivoOrigen))
            return null;

        Directory.CreateDirectory(AppDbContext.ImagesFolderPath);
        string ext = Path.GetExtension(archivoOrigen);
        if (string.IsNullOrWhiteSpace(ext)) ext = ".jpg";

        string safeCode = LimpiarNombreArchivo(string.IsNullOrWhiteSpace(codigoBarras) ? "IMG" : codigoBarras);
        string fileName = $"{safeCode}_{DateTime.Now:yyyyMMddHHmmss}{ext}";
        string destPath = Path.Combine(AppDbContext.ImagesFolderPath, fileName);

        await using var src = File.OpenRead(archivoOrigen);
        await using var dst = File.Create(destPath);
        await src.CopyToAsync(dst);

        return Path.Combine("ImagenesProductos", fileName);
    }

    private static string SimplificarCategoria(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return "General";

        var parts = raw.Split('>', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        string last = parts.Length > 0 ? parts[^1] : raw;
        return last.Length > 40 ? last[..40].Trim() : last;
    }

    private static string LimpiarNombreArchivo(string input)
    {
        foreach (char c in Path.GetInvalidFileNameChars())
            input = input.Replace(c, '_');
        return input;
    }
}
