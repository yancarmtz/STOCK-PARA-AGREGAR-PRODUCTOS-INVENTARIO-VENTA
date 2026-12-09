@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" (
  echo Error: No se encontro vswhere.exe para ubicar Visual Studio C++.
  exit /b 1
)

for /f "usebackq tokens=*" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do (
  set "VSINSTALL=%%i"
)

if not defined VSINSTALL (
  echo Error: No se encontraron las herramientas VC++ x64.
  exit /b 1
)

set "VSCMD_START_DIR=%~dp0"
call "%VSINSTALL%\VC\Auxiliary\Build\vcvars64.bat"
if errorlevel 1 exit /b 1
cd /d "%~dp0"

if not exist "..\Instalador" mkdir "..\Instalador"

echo [1/5] Compilando desinstalador nativo (Panel de control)...
rc /nologo uninstaller.rc
if errorlevel 1 exit /b 1
cl /nologo /O2 /EHsc /std:c++17 /utf-8 /MT /DUNICODE /D_UNICODE /D_CRT_SECURE_NO_WARNINGS StockProUninstaller.cpp uninstaller.res /Fe:..\PublicacionInstalador\DesinstalarStockPro.exe /link /SUBSYSTEM:WINDOWS user32.lib shell32.lib ole32.lib advapi32.lib shlwapi.lib
if errorlevel 1 exit /b 1

echo [2/5] Compilando empaquetador nativo...
cl /nologo /O2 /EHsc /std:c++17 /utf-8 /DUNICODE /D_UNICODE /D_CRT_SECURE_NO_WARNINGS PackPayload.cpp /Fe:PackPayload.exe /link cabinet.lib
if errorlevel 1 exit /b 1

echo [3/5] Empaquetando archivos de la app con compresion nativa de Windows (LZMS)...
PackPayload.exe "..\PublicacionInstalador" "payload.pak"
if errorlevel 1 exit /b 1

echo [4/5] Compilando icono y recursos del instalador...
rc /nologo installer.rc
if errorlevel 1 exit /b 1

echo [5/5] Compilando StockProWindows_Instalador.exe (nativo Win32 sin archivos Temp)...
cl /nologo /O2 /EHsc /std:c++17 /utf-8 /MT /DUNICODE /D_UNICODE /D_CRT_SECURE_NO_WARNINGS StockProInstaller.cpp installer.res /Fe:..\Instalador\StockProWindows_Instalador.exe /link /SUBSYSTEM:WINDOWS user32.lib gdi32.lib comctl32.lib shell32.lib ole32.lib uuid.lib cabinet.lib shlwapi.lib advapi32.lib
if errorlevel 1 exit /b 1

del /q PackPayload.exe PackPayload.obj StockProInstaller.obj StockProUninstaller.obj installer.res uninstaller.res payload.pak 2>nul
echo Listo: ..\Instalador\StockProWindows_Instalador.exe generado correctamente.
exit /b 0
