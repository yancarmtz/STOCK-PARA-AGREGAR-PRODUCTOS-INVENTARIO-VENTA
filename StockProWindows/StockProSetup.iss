; Script de Inno Setup 6 para crear el instalador StockProWindows_Instalador.exe
; Descarga Inno Setup gratis en: https://jrsoftware.org/isdl.php

[Setup]
AppName=StockPro Windows
AppVersion=1.0.4
AppPublisher=StockPro
AppComments=Sistema de Inventario y Punto de Venta (MXN) con Escáner USB/Bluetooth y Excel
VersionInfoVersion=1.0.4.0
VersionInfoCompany=StockPro
VersionInfoDescription=Instalador oficial de StockPro Windows
VersionInfoProductName=StockPro Windows
SetupIconFile=StockProWindows\Assets\StockProScanner.ico
UninstallDisplayIcon={app}\StockProWindows.exe
UninstallFilesDir={app}
DefaultDirName={userdocs}\StockProWindows
UsePreviousAppDir=no
OutputDir=.\Instalador
OutputBaseFilename=StockProWindows_Instalador
Compression=lzma2
SolidCompression=no
WizardStyle=modern
PrivilegesRequired=lowest

; Instalación limpia en UNA sola carpeta elegida por el usuario:
; 1) Bienvenida, 2) Información previa, 3) Elegir carpeta exacta, 4) Confirmar e instalar
InfoBeforeFile=.\InfoInstalacion.txt
DisableWelcomePage=no
DisableDirPage=no
AlwaysShowDirOnReadyPage=yes
DisableProgramGroupPage=yes
AllowNoIcons=yes
DisableReadyPage=no
ShowLanguageDialog=auto

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Files]
Source: ".\PublicacionInstalador\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Run]
Filename: "{app}\StockProWindows.exe"; Description: "Abrir StockPro Windows al finalizar"; Flags: nowait postinstall skipifsilent
