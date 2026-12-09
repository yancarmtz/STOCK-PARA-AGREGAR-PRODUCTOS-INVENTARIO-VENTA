# StockPro Windows v1.1.0 (.NET 8 WPF + Fluent UI)

Sistema comercial para Windows de Gestión de Inventarios y Punto de Venta (POS) **100% offline** en **Pesos Mexicanos (MXN)** con SQLite (WAL + integridad referencial), sistema universal de escáneres (USB HID, Bluetooth HID/SPP y Android Wi-Fi), exportación editable a Excel (.xlsx), respaldos `.zip` verificados con SHA-256 e instalador/desinstalador nativo Win32.

## Almacenamiento seguro de datos

Los datos comerciales se guardan fuera de la carpeta del programa en:

```text
%LocalAppData%\StockProWindows\Datos\
  ├── inventario.db
  ├── ImagenesProductos\
  ├── Configuracion\
  ├── Respaldos\
  ├── Logs\
  └── Exportaciones\
```

Al iniciar por primera vez una actualización desde versiones `<= 1.0.5`, los datos heredados junto al `.exe` se migran automáticamente sin sobrescribir información existente.

## Requisitos para compilar y generar los ejecutables (`.exe`)

1. Instalar [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) y Visual Studio Build Tools C++ (MSVC x64) en Windows 10/11.
2. Ejecutar `Compilar.bat` desde la raíz de `StockProWindows\`:
   - Genera `Publicacion\StockProWindows.exe` (aplicación autocontenida win-x64).
   - Compila `DesinstalarStockPro.exe` y `Instalador\StockProWindows_Instalador.exe` desde `InstallerSrc\`.
3. O usar el workflow de GitHub Actions `.github/workflows/build-windows-exe.yml` para compilar los ejecutables `.exe` en Windows en la nube.
