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

dotnet publish StockProWindows\StockProWindows.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o .\Publicacion\
if errorlevel 1 (
  echo Error al compilar el ejecutable.
  pause
  exit /b 1
)

echo.
echo Listo: .\Publicacion\StockProWindows.exe generado correctamente.

if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" (
  echo Generando instalador con Inno Setup 6...
  "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" StockProSetup.iss
  echo Instalador listo en .\Instalador\StockProWindows_Instalador.exe
) else (
  echo Si deseas crear el instalador Setup.exe, instala Inno Setup 6 y compila StockProSetup.iss.
)

pause
