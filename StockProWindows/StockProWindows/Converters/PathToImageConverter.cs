using System.Collections.Concurrent;
using System.Globalization;
using System.IO;
using System.Windows.Data;
using System.Windows.Media.Imaging;
using StockProWindows.Data;

namespace StockProWindows.Converters;

public class PathToImageConverter : IValueConverter
{
    private const int MaxCacheEntries = 150;
    private static readonly ConcurrentDictionary<string, (long LastWriteTicks, BitmapImage Bitmap)> Cache =
        new(StringComparer.OrdinalIgnoreCase);

    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        if (value is not string path || string.IsNullOrWhiteSpace(path))
            return null;

        try
        {
            var resolved = AppStoragePaths.ResolverRutaImagen(path);

            if (string.IsNullOrWhiteSpace(resolved) || !File.Exists(resolved))
                return null;

            long ticks = File.GetLastWriteTimeUtc(resolved).Ticks;
            if (Cache.TryGetValue(resolved, out var cached) && cached.LastWriteTicks == ticks)
                return cached.Bitmap;

            byte[] imageBytes = File.ReadAllBytes(resolved);
            if (imageBytes.Length == 0)
                return null;

            using var ms = new MemoryStream(imageBytes);
            var bitmap = new BitmapImage();
            bitmap.BeginInit();
            bitmap.CacheOption = BitmapCacheOption.OnLoad;
            bitmap.CreateOptions = BitmapCreateOptions.IgnoreImageCache;
            bitmap.DecodePixelWidth = 500;
            bitmap.StreamSource = ms;
            bitmap.EndInit();
            bitmap.Freeze();

            if (Cache.Count >= MaxCacheEntries)
                Cache.Clear();
            Cache[resolved] = (ticks, bitmap);

            return bitmap;
        }
        catch
        {
            return null;
        }
    }

    public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture)
        => Binding.DoNothing;
}
