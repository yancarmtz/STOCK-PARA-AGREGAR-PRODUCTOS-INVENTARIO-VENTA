using System.IO;
using System.Text;
using StockProWindows.Data;

namespace StockProWindows.Services;

public static class SystemLogService
{
    private static readonly object LogLock = new();

    public static void Info(string modulo, string mensaje) =>
        Escribir("INFO", modulo, mensaje, null);

    public static void Advertencia(string modulo, string mensaje) =>
        Escribir("WARN", modulo, mensaje, null);

    public static void Error(string modulo, string mensaje, Exception? ex = null) =>
        Escribir("ERROR", modulo, mensaje, ex);

    private static void Escribir(string nivel, string modulo, string mensaje, Exception? ex)
    {
        try
        {
            AppStoragePaths.AsegurarEstructuraDirectorios();
            var sb = new StringBuilder();
            sb.Append('[').Append(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff")).Append("] ");
            sb.Append('[').Append(nivel).Append("] ");
            sb.Append('[').Append(modulo).Append("] ");
            sb.AppendLine(mensaje);

            if (ex is not null)
            {
                sb.Append("  Excepción: ").Append(ex.GetType().FullName).Append(" - ").AppendLine(ex.Message);
                if (ex.InnerException is not null)
                    sb.Append("  Interna: ").AppendLine(ex.InnerException.Message);
            }

            lock (LogLock)
            {
                File.AppendAllText(AppStoragePaths.ErrorLogFilePath, sb.ToString(), Encoding.UTF8);
            }
        }
        catch
        {
            // Evitar cascada de fallos si el disco está bloqueado
        }
    }
}
