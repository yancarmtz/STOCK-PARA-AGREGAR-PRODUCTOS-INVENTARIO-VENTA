@echo off
echo ===================================================
echo   Compilando StockPro Windows (.NET 8 x64)
echo ===================================================

dotnet restore StockProWindows.sln
if errorlevel 1 (
  echo Error: Verifica que tengas instalado el .NET 8 SDK.
  pause
  exit /b 1
)

dotnet publish StockProWindows\StockProWindows.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=false -o .\PublicacionInstalador\
if errorlevel 1 (
  echo Error al compilar la aplicacion.
  pause
  exit /b 1
)

echo.
echo Listo: .\PublicacionInstalador\StockProWindows.exe generado correctamente.
echo Generando instalador limpio sin carpetas temporales...

call InstallerSrc\BuildInstaller.bat
if errorlevel 1 (
  echo No se pudo compilar el instalador nativo (requiere Visual Studio C++).
  echo Puedes usar directamente la carpeta .\PublicacionInstalador\.
) else (
  echo Instalador listo en .\Instalador\StockProWindows_Instalador.exe
)

pause
