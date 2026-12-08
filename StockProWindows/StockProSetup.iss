; Script de Inno Setup 6 para crear el instalador StockProWindows_Instalador.exe
; Descarga Inno Setup gratis en: https://jrsoftware.org/isdl.php

[Setup]
AppName=StockPro Windows
AppVersion=1.0.3
AppPublisher=StockPro
AppComments=Sistema de Inventario y Punto de Venta (MXN) con Escáner USB/Bluetooth y Excel
VersionInfoVersion=1.0.3.0
VersionInfoCompany=StockPro
VersionInfoDescription=Instalador oficial de StockPro Windows
VersionInfoProductName=StockPro Windows
DefaultDirName={localappdata}\StockProWindows
DefaultGroupName=StockPro Windows
OutputDir=.\Instalador
OutputBaseFilename=StockProWindows_Instalador
Compression=lzma2
SolidCompression=no
WizardStyle=modern
PrivilegesRequired=lowest

; Pantallas completas del asistente de instalación:
; 1) Bienvenida, 2) Información previa, 3) Elegir carpeta, 4) Menú Inicio, 5) Acceso directo
InfoBeforeFile=.\InfoInstalacion.txt
DisableWelcomePage=no
DisableDirPage=no
DisableProgramGroupPage=no
DisableReadyPage=no
ShowLanguageDialog=auto

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear acceso directo en el Escritorio"; GroupDescription: "Accesos directos:"

[Files]
Source: ".\PublicacionInstalador\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\StockPro Windows"; Filename: "{app}\StockProWindows.exe"
Name: "{group}\Desinstalar StockPro Windows"; Filename: "{uninstallexe}"
Name: "{autodesktop}\StockPro Windows"; Filename: "{app}\StockProWindows.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\StockProWindows.exe"; Description: "Abrir StockPro Windows al finalizar"; Flags: nowait postinstall skipifsilent
