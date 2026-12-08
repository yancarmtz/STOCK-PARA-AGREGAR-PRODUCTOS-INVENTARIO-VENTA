# StockPro Windows (.NET 8 WPF + Fluent UI)

Aplicación de escritorio para Windows de Gestión de Inventario y Punto de Venta offline-first en **Pesos Mexicanos (MXN)** con SQLite, detección automática de escáneres de códigos de barras en Windows (USB HID Plug & Play y Puerto COM Serial), autocompletado automático por internet y exportación avanzada a Excel (.xlsx).

## Requisitos para compilar y generar el `.exe`

1. Instalar [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) en Windows 10/11.
2. Abrir terminal en la carpeta raíz de la solución y ejecutar:

```powershell
dotnet restore
dotnet build -c Release
```

3. Para generar un único ejecutable `.exe` autocontenido (no requiere que el cliente tenga .NET 8 instalado):

```powershell
dotnet publish StockProWindows\StockProWindows.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o .\Publicacion\
```

El ejecutable `StockProWindows.exe` quedará listo en la carpeta `Publicacion\`. Al iniciarse creará automáticamente `inventario.db` y la carpeta `ImagenesProductos\` junto al ejecutable.
