#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <shobjidl.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <shellapi.h>
#include <compressapi.h>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "comctl32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "uuid.lib")
#pragma comment(lib, "cabinet.lib")
#pragma comment(lib, "shlwapi.lib")
#pragma comment(lib, "advapi32.lib")

#define IDI_APPICON 101
#define IDR_PAYLOAD 201

#define IDC_EDIT_PATH    1001
#define IDC_BTN_BROWSE   1002
#define IDC_PROGRESS     1003
#define IDC_LBL_STATUS   1004
#define IDC_CHK_DESKTOP  1005
#define IDC_CHK_LAUNCH   1006
#define IDC_BTN_INSTALL  1007
#define IDC_BTN_CANCEL   1008
#define IDC_BTN_OPENDIR  1009

#define WM_APP_PROGRESS  (WM_APP + 1)
#define WM_APP_DONE      (WM_APP + 2)

static const wchar_t* kAppVersion = L"1.1.0";
static const wchar_t* kUninstallRegKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\StockProWindows";

struct AppState {
    HWND hwnd = NULL;
    HWND hEditPath = NULL;
    HWND hBtnBrowse = NULL;
    HWND hProgress = NULL;
    HWND hLblStatus = NULL;
    HWND hChkDesktop = NULL;
    HWND hChkLaunch = NULL;
    HWND hBtnInstall = NULL;
    HWND hBtnCancel = NULL;
    HWND hBtnOpenDir = NULL;

    HFONT hFontTitle = NULL;
    HFONT hFontSubtitle = NULL;
    HFONT hFontBold = NULL;
    HFONT hFontBody = NULL;
    HICON hIconLarge = NULL;
    HBRUSH hBrushWhite = NULL;
    HBRUSH hBrushBg = NULL;

    int dpi = 96;
    bool installing = false;
    bool installed = false;
    bool isUpgrade = false;
    bool createDesktopShortcut = true;
    std::wstring installDir;
    std::wstring errorText;
    std::wstring backupInfoText;
};

static AppState g_app;

static int S(int px) {
    return MulDiv(px, g_app.dpi, 96);
}

static std::wstring NormalizeDir(std::wstring path) {
    for (auto& ch : path) {
        if (ch == L'/') ch = L'\\';
    }
    while (path.size() > 3 && path.back() == L'\\') {
        path.pop_back();
    }
    return path;
}

static std::wstring GetExistingInstallLocation() {
    HKEY hKey = NULL;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, kUninstallRegKey, 0, KEY_READ, &hKey) != ERROR_SUCCESS) {
        return L"";
    }
    wchar_t buf[1024] = {};
    DWORD cb = sizeof(buf);
    DWORD type = 0;
    std::wstring result;
    if (RegQueryValueExW(hKey, L"InstallLocation", NULL, &type, reinterpret_cast<LPBYTE>(buf), &cb) == ERROR_SUCCESS &&
        (type == REG_SZ || type == REG_EXPAND_SZ)) {
        result = NormalizeDir(buf);
    }
    RegCloseKey(hKey);
    return result;
}

static std::wstring GetDefaultInstallPath() {
    std::wstring existing = GetExistingInstallLocation();
    if (!existing.empty() && PathFileExistsW(existing.c_str())) {
        return existing;
    }

    PWSTR localApp = NULL;
    std::wstring base;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, NULL, &localApp)) && localApp) {
        base = localApp;
        CoTaskMemFree(localApp);
    } else {
        PWSTR docs = NULL;
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Documents, 0, NULL, &docs)) && docs) {
            base = docs;
            CoTaskMemFree(docs);
        } else {
            base = L"C:\\StockPro";
        }
    }
    base = NormalizeDir(base);
    if (!base.empty() && base.back() != L'\\') base += L'\\';
    base += L"Programs\\StockProWindows";
    return base;
}

static std::wstring GetBusinessDataRoot() {
    PWSTR localApp = NULL;
    std::wstring base;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, NULL, &localApp)) && localApp) {
        base = localApp;
        CoTaskMemFree(localApp);
    } else {
        wchar_t buf[MAX_PATH] = {};
        if (GetEnvironmentVariableW(L"LOCALAPPDATA", buf, MAX_PATH) > 0) {
            base = buf;
        } else {
            base = L"C:\\ProgramData";
        }
    }
    base = NormalizeDir(base);
    if (!base.empty() && base.back() != L'\\') base += L'\\';
    return base + L"StockProWindows\\Datos";
}

static bool CheckSystemRequirements(const std::wstring& targetDir, std::wstring& outReason) {
    SYSTEM_INFO sysInfo = {};
    GetNativeSystemInfo(&sysInfo);
    if (sysInfo.wProcessorArchitecture != PROCESSOR_ARCHITECTURE_AMD64) {
        outReason = L"StockPro Windows requiere Windows de 64 bits (x64).";
        return false;
    }

    typedef LONG(WINAPI* RtlGetVersionFn)(PRTL_OSVERSIONINFOW);
    HMODULE hNtdll = GetModuleHandleW(L"ntdll.dll");
    if (hNtdll) {
        RtlGetVersionFn pRtlGetVersion = reinterpret_cast<RtlGetVersionFn>(
            reinterpret_cast<void*>(GetProcAddress(hNtdll, "RtlGetVersion")));
        if (pRtlGetVersion) {
            RTL_OSVERSIONINFOW osvi = {};
            osvi.dwOSVersionInfoSize = sizeof(osvi);
            if (pRtlGetVersion(&osvi) == 0 && osvi.dwMajorVersion < 10) {
                outReason = L"StockPro Windows requiere Windows 10 o Windows 11 (64 bits).";
                return false;
            }
        }
    }

    std::wstring rootPath = targetDir.substr(0, 3);
    ULARGE_INTEGER freeBytes = {};
    if (GetDiskFreeSpaceExW(rootPath.c_str(), &freeBytes, NULL, NULL)) {
        const ULONGLONG minRequiredBytes = 120ULL * 1024ULL * 1024ULL;
        if (freeBytes.QuadPart < minRequiredBytes) {
            outReason = L"Espacio insuficiente en el disco seleccionado. Se requieren al menos 120 MB libres.";
            return false;
        }
    }

    return true;
}

static std::wstring BrowseForInstallFolder(HWND owner, const std::wstring& currentPath) {
    std::wstring selected;
    IFileOpenDialog* pDlg = NULL;
    HRESULT hr = CoCreateInstance(CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&pDlg));
    if (FAILED(hr) || !pDlg) return selected;

    DWORD opts = 0;
    pDlg->GetOptions(&opts);
    pDlg->SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
    pDlg->SetTitle(L"Elige la carpeta donde instalar StockPro Windows");

    std::wstring initial = NormalizeDir(currentPath);
    if (!PathFileExistsW(initial.c_str())) {
        wchar_t parentBuf[MAX_PATH] = {};
        wcsncpy_s(parentBuf, initial.c_str(), _TRUNCATE);
        PathRemoveFileSpecW(parentBuf);
        if (PathFileExistsW(parentBuf)) initial = parentBuf;
    }

    IShellItem* pInitItem = NULL;
    if (SUCCEEDED(SHCreateItemFromParsingName(initial.c_str(), NULL, IID_PPV_ARGS(&pInitItem))) && pInitItem) {
        pDlg->SetFolder(pInitItem);
        pInitItem->Release();
    }

    if (SUCCEEDED(pDlg->Show(owner))) {
        IShellItem* pResult = NULL;
        if (SUCCEEDED(pDlg->GetResult(&pResult)) && pResult) {
            PWSTR pszPath = NULL;
            if (SUCCEEDED(pResult->GetDisplayName(SIGDN_FILESYSPATH, &pszPath)) && pszPath) {
                selected = NormalizeDir(pszPath);
                CoTaskMemFree(pszPath);
            }
            pResult->Release();
        }
    }
    pDlg->Release();

    if (selected.size() == 3 && selected[1] == L':' && selected[2] == L'\\') {
        selected += L"StockProWindows";
    }
    return selected;
}

static bool EnsureParentDirectory(const std::wstring& filePath, std::wstring& lastDir) {
    size_t pos = filePath.find_last_of(L'\\');
    if (pos == std::wstring::npos) return true;
    std::wstring dir = filePath.substr(0, pos);
    if (dir == lastDir) return true;
    int res = SHCreateDirectoryExW(NULL, dir.c_str(), NULL);
    if (res == ERROR_SUCCESS || res == ERROR_ALREADY_EXISTS || res == ERROR_FILE_EXISTS) {
        lastDir = dir;
        return true;
    }
    return false;
}

static void CopyDirectoryContentsRecursive(const std::wstring& srcDir, const std::wstring& dstDir, bool skipData = false) {
    if (!PathFileExistsW(srcDir.c_str())) return;
    SHCreateDirectoryExW(NULL, dstDir.c_str(), NULL);

    WIN32_FIND_DATAW fd = {};
    HANDLE hFind = FindFirstFileW((srcDir + L"\\*").c_str(), &fd);
    if (hFind == INVALID_HANDLE_VALUE) return;

    do {
        std::wstring name = fd.cFileName;
        if (name == L"." || name == L"..") continue;
        std::wstring srcItem = srcDir + L"\\" + name;
        std::wstring dstItem = dstDir + L"\\" + name;

        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            if (_wcsicmp(name.c_str(), L"Respaldos") == 0) continue;
            if (skipData && _wcsicmp(name.c_str(), L"ImagenesProductos") == 0) continue;
            CopyDirectoryContentsRecursive(srcItem, dstItem, skipData);
        } else {
            if (skipData && _wcsnicmp(name.c_str(), L"inventario.db", 13) == 0) continue;
            CopyFileW(srcItem.c_str(), dstItem.c_str(), FALSE);
        }
    } while (FindNextFileW(hFind, &fd));

    FindClose(hFind);
}

static void DeleteDirectoryRecursive(const std::wstring& dir) {
    if (!PathFileExistsW(dir.c_str())) return;
    WIN32_FIND_DATAW fd = {};
    HANDLE hFind = FindFirstFileW((dir + L"\\*").c_str(), &fd);
    if (hFind != INVALID_HANDLE_VALUE) {
        do {
            std::wstring name = fd.cFileName;
            if (name == L"." || name == L"..") continue;
            std::wstring full = dir + L"\\" + name;
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
                DeleteDirectoryRecursive(full);
            } else {
                SetFileAttributesW(full.c_str(), FILE_ATTRIBUTE_NORMAL);
                DeleteFileW(full.c_str());
            }
        } while (FindNextFileW(hFind, &fd));
        FindClose(hFind);
    }
    SetFileAttributesW(dir.c_str(), FILE_ATTRIBUTE_NORMAL);
    RemoveDirectoryW(dir.c_str());
}

static std::wstring CreatePreUpgradeBackup(const std::wstring& installDir) {
    std::wstring dataRoot = GetBusinessDataRoot();
    bool hasModernData = PathFileExistsW((dataRoot + L"\\inventario.db").c_str());
    bool hasLegacyData = PathFileExistsW((installDir + L"\\inventario.db").c_str()) ||
                         PathFileExistsW((installDir + L"\\ImagenesProductos").c_str());

    if (!hasModernData && !hasLegacyData) {
        return L"";
    }

    SYSTEMTIME st = {};
    GetLocalTime(&st);
    wchar_t stamp[64] = {};
    swprintf_s(stamp, L"PreActualizacion_%04u%02u%02u_%02u%02u%02u",
        st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);

    std::wstring backupDir = dataRoot + L"\\Respaldos\\" + stamp;
    SHCreateDirectoryExW(NULL, backupDir.c_str(), NULL);

    if (hasModernData) {
        CopyFileW((dataRoot + L"\\inventario.db").c_str(), (backupDir + L"\\inventario.db").c_str(), FALSE);
        CopyFileW((dataRoot + L"\\inventario.db-wal").c_str(), (backupDir + L"\\inventario.db-wal").c_str(), FALSE);
        CopyFileW((dataRoot + L"\\inventario.db-shm").c_str(), (backupDir + L"\\inventario.db-shm").c_str(), FALSE);
        CopyDirectoryContentsRecursive(dataRoot + L"\\ImagenesProductos", backupDir + L"\\ImagenesProductos");
        CopyDirectoryContentsRecursive(dataRoot + L"\\Configuracion", backupDir + L"\\Configuracion");
    }

    if (hasLegacyData) {
        if (!PathFileExistsW((backupDir + L"\\inventario.db").c_str())) {
            CopyFileW((installDir + L"\\inventario.db").c_str(), (backupDir + L"\\inventario.db").c_str(), FALSE);
        }
        CopyDirectoryContentsRecursive(installDir + L"\\ImagenesProductos", backupDir + L"\\ImagenesProductos");
    }

    return backupDir;
}

static bool WriteFileBytes(const std::wstring& path, const uint8_t* data, size_t size, DWORD& outErr) {
    SetFileAttributesW(path.c_str(), FILE_ATTRIBUTE_NORMAL);
    HANDLE hFile = CreateFileW(path.c_str(), GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hFile == INVALID_HANDLE_VALUE) {
        outErr = GetLastError();
        return false;
    }
    size_t offset = 0;
    while (offset < size) {
        DWORD chunk = static_cast<DWORD>((size - offset) > (4 * 1024 * 1024) ? (4 * 1024 * 1024) : (size - offset));
        DWORD written = 0;
        if (!WriteFile(hFile, data + offset, chunk, &written, NULL) || written == 0) {
            outErr = GetLastError();
            CloseHandle(hFile);
            return false;
        }
        offset += written;
    }
    CloseHandle(hFile);
    return true;
}

static bool CreateWindowsShortcut(const std::wstring& lnkPath, const std::wstring& targetPath,
                                  const std::wstring& workingDir, const std::wstring& description,
                                  const std::wstring& iconPath) {
    IShellLinkW* psl = NULL;
    HRESULT hr = CoCreateInstance(CLSID_ShellLink, NULL, CLSCTX_INPROC_SERVER, IID_IShellLinkW, reinterpret_cast<void**>(&psl));
    if (FAILED(hr) || !psl) return false;

    psl->SetPath(targetPath.c_str());
    psl->SetWorkingDirectory(workingDir.c_str());
    psl->SetDescription(description.c_str());
    psl->SetIconLocation(iconPath.c_str(), 0);

    IPersistFile* ppf = NULL;
    hr = psl->QueryInterface(IID_IPersistFile, reinterpret_cast<void**>(&ppf));
    bool ok = false;
    if (SUCCEEDED(hr) && ppf) {
        ok = SUCCEEDED(ppf->Save(lnkPath.c_str(), TRUE));
        ppf->Release();
    }
    psl->Release();
    return ok;
}

static void CreateAppShortcuts(const std::wstring& installDir, bool createDesktop) {
    std::wstring exePath = installDir + L"\\StockProWindows.exe";
    std::wstring uninstPath = installDir + L"\\DesinstalarStockPro.exe";

    PWSTR programsDir = NULL;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Programs, 0, NULL, &programsDir)) && programsDir) {
        std::wstring menuDir = std::wstring(programsDir) + L"\\StockPro Windows";
        CoTaskMemFree(programsDir);
        SHCreateDirectoryExW(NULL, menuDir.c_str(), NULL);

        CreateWindowsShortcut(
            menuDir + L"\\StockPro Windows.lnk",
            exePath,
            installDir,
            L"Sistema de Inventarios y Punto de Venta (MXN)",
            exePath);

        CreateWindowsShortcut(
            menuDir + L"\\Desinstalar StockPro Windows.lnk",
            uninstPath,
            installDir,
            L"Desinstalar StockPro Windows",
            uninstPath);
    }

    if (createDesktop) {
        PWSTR desktopDir = NULL;
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Desktop, 0, NULL, &desktopDir)) && desktopDir) {
            std::wstring deskLnk = std::wstring(desktopDir) + L"\\StockPro Windows.lnk";
            CoTaskMemFree(desktopDir);
            CreateWindowsShortcut(
                deskLnk,
                exePath,
                installDir,
                L"StockPro Windows — Inventario y Punto de Venta",
                exePath);
        }
    }
}

static void RegisterInControlPanel(const std::wstring& installDir, uint64_t totalBytes) {
    HKEY hKey = NULL;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, kUninstallRegKey, 0, NULL, REG_OPTION_NON_VOLATILE, KEY_WRITE, NULL, &hKey, NULL) != ERROR_SUCCESS) {
        return;
    }

    auto setSz = [&](const wchar_t* name, const std::wstring& val) {
        DWORD cb = static_cast<DWORD>((val.size() + 1) * sizeof(wchar_t));
        RegSetValueExW(hKey, name, 0, REG_SZ, reinterpret_cast<const BYTE*>(val.c_str()), cb);
    };
    auto setDword = [&](const wchar_t* name, DWORD val) {
        RegSetValueExW(hKey, name, 0, REG_DWORD, reinterpret_cast<const BYTE*>(&val), sizeof(val));
    };

    SYSTEMTIME st = {};
    GetLocalTime(&st);
    wchar_t dateBuf[16] = {};
    swprintf_s(dateBuf, L"%04u%02u%02u", st.wYear, st.wMonth, st.wDay);

    std::wstring exePath = installDir + L"\\StockProWindows.exe";
    std::wstring uninstPath = installDir + L"\\DesinstalarStockPro.exe";
    std::wstring uninstCmd = L"\"" + uninstPath + L"\"";
    std::wstring quietCmd = L"\"" + uninstPath + L"\" /S";
    DWORD sizeKb = static_cast<DWORD>(totalBytes / 1024ULL);
    if (sizeKb == 0) sizeKb = 1024;

    setSz(L"DisplayName", L"StockPro Windows");
    setSz(L"DisplayVersion", kAppVersion);
    setSz(L"Publisher", L"StockPro");
    setSz(L"DisplayIcon", exePath + L",0");
    setSz(L"InstallLocation", installDir);
    setSz(L"InstallDate", dateBuf);
    setSz(L"Comments", L"Sistema Profesional de Inventarios y Punto de Venta (MXN)");
    setSz(L"UninstallString", uninstCmd);
    setSz(L"QuietUninstallString", quietCmd);
    setDword(L"EstimatedSize", sizeKb);
    setDword(L"NoModify", 1);
    setDword(L"NoRepair", 1);

    RegCloseKey(hKey);
}

static DWORD WINAPI InstallWorkerProc(LPVOID param) {
    (void)param;
    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);

    HINSTANCE hInst = GetModuleHandleW(NULL);
    HRSRC hRes = FindResourceW(hInst, MAKEINTRESOURCEW(IDR_PAYLOAD), RT_RCDATA);
    if (!hRes) {
        g_app.errorText = L"No se encontró el paquete de instalación interno.";
        CoUninitialize();
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    DWORD resSize = SizeofResource(hInst, hRes);
    HGLOBAL hGlob = LoadResource(hInst, hRes);
    const uint8_t* basePtr = hGlob ? static_cast<const uint8_t*>(LockResource(hGlob)) : NULL;
    if (!basePtr || resSize < 8 || std::memcmp(basePtr, "STKP", 4) != 0) {
        g_app.errorText = L"El paquete interno del instalador está dañado.";
        CoUninitialize();
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    // Verificar si la aplicación ya está ejecutándose en la carpeta destino
    std::wstring targetExe = g_app.installDir + L"\\StockProWindows.exe";
    if (PathFileExistsW(targetExe.c_str())) {
        HANDLE hLockTest = CreateFileW(targetExe.c_str(), GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
        if (hLockTest == INVALID_HANDLE_VALUE && GetLastError() == ERROR_SHARING_VIOLATION) {
            g_app.errorText = L"StockPro Windows está abierto actualmente. Ciérralo antes de instalar o actualizar.";
            CoUninitialize();
            PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
            return 1;
        }
        if (hLockTest != INVALID_HANDLE_VALUE) CloseHandle(hLockTest);
    }

    int dirRes = SHCreateDirectoryExW(NULL, g_app.installDir.c_str(), NULL);
    if (dirRes != ERROR_SUCCESS && dirRes != ERROR_ALREADY_EXISTS && dirRes != ERROR_FILE_EXISTS) {
        g_app.errorText = L"No se pudo crear la carpeta elegida. Verifica permisos o selecciona otra ubicación.";
        CoUninitialize();
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    // Respaldo automático de datos previos antes de actualizar
    g_app.backupInfoText = CreatePreUpgradeBackup(g_app.installDir);

    // Snapshot temporal de recuperación por si falla la actualización a mitad del proceso
    wchar_t tempBase[MAX_PATH] = {};
    GetTempPathW(MAX_PATH, tempBase);
    std::wstring rollbackBinDir = std::wstring(tempBase) + L"StockPro_Rollback_" + std::to_wstring(GetTickCount64());
    bool hasRollbackBins = false;
    if (PathFileExistsW(targetExe.c_str())) {
        CopyDirectoryContentsRecursive(g_app.installDir, rollbackBinDir, true);
        hasRollbackBins = true;
    }

    DECOMPRESSOR_HANDLE hDecomp = NULL;
    if (!CreateDecompressor(COMPRESS_ALGORITHM_LZMS, NULL, &hDecomp)) {
        g_app.errorText = L"No se pudo iniciar el descompresor nativo de Windows.";
        if (hasRollbackBins) DeleteDirectoryRecursive(rollbackBinDir);
        CoUninitialize();
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    size_t cursor = 4;
    uint32_t fileCount = 0;
    std::memcpy(&fileCount, basePtr + cursor, sizeof(fileCount));
    cursor += sizeof(fileCount);

    std::wstring lastParent;
    std::vector<uint8_t> decompBuf;
    uint64_t totalInstalledBytes = 0;

    auto failAndRollback = [&](const std::wstring& errMsg) -> DWORD {
        g_app.errorText = errMsg;
        CloseDecompressor(hDecomp);
        if (hasRollbackBins) {
            CopyDirectoryContentsRecursive(rollbackBinDir, g_app.installDir);
            DeleteDirectoryRecursive(rollbackBinDir);
        }
        CoUninitialize();
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    };

    for (uint32_t i = 0; i < fileCount; ++i) {
        if (cursor + sizeof(uint32_t) > resSize) {
            return failAndRollback(L"Archivo de instalación incompleto.");
        }
        uint32_t pathChars = 0;
        std::memcpy(&pathChars, basePtr + cursor, sizeof(pathChars));
        cursor += sizeof(pathChars);

        size_t pathBytes = static_cast<size_t>(pathChars) * sizeof(wchar_t);
        if (cursor + pathBytes + sizeof(uint64_t) * 2 + 1 > resSize) {
            return failAndRollback(L"Datos inválidos dentro del paquete de instalación.");
        }

        std::wstring relPath(reinterpret_cast<const wchar_t*>(basePtr + cursor), pathChars);
        cursor += pathBytes;

        uint64_t rawSize = 0;
        uint64_t storedSize = 0;
        uint8_t isCompressed = 0;
        std::memcpy(&rawSize, basePtr + cursor, sizeof(rawSize));
        cursor += sizeof(rawSize);
        std::memcpy(&storedSize, basePtr + cursor, sizeof(storedSize));
        cursor += sizeof(storedSize);
        isCompressed = basePtr[cursor];
        cursor += 1;

        if (cursor + storedSize > resSize) {
            return failAndRollback(L"Paquete truncado al leer archivo.");
        }

        const uint8_t* payloadData = basePtr + cursor;
        cursor += static_cast<size_t>(storedSize);

        std::wstring targetPath = g_app.installDir;
        if (!targetPath.empty() && targetPath.back() != L'\\') targetPath += L'\\';
        targetPath += relPath;

        if (!EnsureParentDirectory(targetPath, lastParent)) {
            return failAndRollback(L"No se pudo crear una subcarpeta dentro de la ruta de instalación.");
        }

        const uint8_t* writePtr = payloadData;
        size_t writeSize = static_cast<size_t>(rawSize);

        if (isCompressed && rawSize > 0) {
            decompBuf.resize(static_cast<size_t>(rawSize));
            SIZE_T outSize = 0;
            if (!Decompress(hDecomp, payloadData, static_cast<SIZE_T>(storedSize), decompBuf.data(), static_cast<SIZE_T>(rawSize), &outSize) || outSize != rawSize) {
                return failAndRollback(L"Error al descomprimir archivo: " + relPath);
            }
            writePtr = decompBuf.data();
        }

        DWORD writeErr = 0;
        if (!WriteFileBytes(targetPath, writePtr, writeSize, writeErr)) {
            if (writeErr == ERROR_SHARING_VIOLATION) {
                return failAndRollback(L"StockPro Windows está abierto en esa carpeta. Ciérralo e inténtalo de nuevo.");
            }
            return failAndRollback(L"No se pudo escribir el archivo: " + relPath);
        }

        totalInstalledBytes += rawSize;
        PostMessageW(g_app.hwnd, WM_APP_PROGRESS, static_cast<WPARAM>(i + 1), static_cast<LPARAM>(fileCount));
    }

    CloseDecompressor(hDecomp);
    if (hasRollbackBins) {
        DeleteDirectoryRecursive(rollbackBinDir);
    }

    // Asegurar estructura de datos comerciales en %LocalAppData%\StockProWindows\Datos
    std::wstring dataRoot = GetBusinessDataRoot();
    SHCreateDirectoryExW(NULL, (dataRoot + L"\\Respaldos").c_str(), NULL);
    SHCreateDirectoryExW(NULL, (dataRoot + L"\\ImagenesProductos").c_str(), NULL);
    SHCreateDirectoryExW(NULL, (dataRoot + L"\\Configuracion").c_str(), NULL);
    SHCreateDirectoryExW(NULL, (dataRoot + L"\\Logs").c_str(), NULL);

    if (!PathFileExistsW(targetExe.c_str())) {
        g_app.errorText = L"La verificación posterior falló: no se encontró StockProWindows.exe.";
        CoUninitialize();
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    CreateAppShortcuts(g_app.installDir, g_app.createDesktopShortcut);
    RegisterInControlPanel(g_app.installDir, totalInstalledBytes);

    CoUninitialize();
    PostMessageW(g_app.hwnd, WM_APP_DONE, 1, 0);
    return 0;
}

static bool LaunchInstalledApp() {
    std::wstring exePath = g_app.installDir;
    if (!exePath.empty() && exePath.back() != L'\\') exePath += L'\\';
    exePath += L"StockProWindows.exe";
    HINSTANCE res = ShellExecuteW(g_app.hwnd, L"open", exePath.c_str(), NULL, g_app.installDir.c_str(), SW_SHOWNORMAL);
    return reinterpret_cast<INT_PTR>(res) > 32;
}

static void StartInstallation() {
    if (g_app.installing) return;

    wchar_t buf[1024] = {};
    GetWindowTextW(g_app.hEditPath, buf, 1024);
    std::wstring rawInput = buf;
    while (!rawInput.empty() && (rawInput.front() == L' ' || rawInput.front() == L'"')) rawInput.erase(rawInput.begin());
    while (!rawInput.empty() && (rawInput.back() == L' ' || rawInput.back() == L'"')) rawInput.pop_back();
    std::wstring chosen = NormalizeDir(rawInput);
    if (chosen.size() < 4 || chosen[1] != L':') {
        MessageBoxW(g_app.hwnd,
                    L"Indica una ruta válida donde instalar (por ejemplo: C:\\Users\\TuUsuario\\AppData\\Local\\Programs\\StockProWindows).",
                    L"Carpeta inválida", MB_OK | MB_ICONWARNING);
        return;
    }

    std::wstring reqErr;
    if (!CheckSystemRequirements(chosen, reqErr)) {
        MessageBoxW(g_app.hwnd, reqErr.c_str(), L"Requisitos del sistema", MB_OK | MB_ICONERROR);
        return;
    }

    g_app.installDir = chosen;
    g_app.isUpgrade = PathFileExistsW((chosen + L"\\StockProWindows.exe").c_str());
    g_app.createDesktopShortcut = (SendMessageW(g_app.hChkDesktop, BM_GETCHECK, 0, 0) == BST_CHECKED);
    g_app.installing = true;
    g_app.installed = false;
    g_app.errorText.clear();
    g_app.backupInfoText.clear();

    EnableWindow(g_app.hEditPath, FALSE);
    EnableWindow(g_app.hBtnBrowse, FALSE);
    EnableWindow(g_app.hChkDesktop, FALSE);
    EnableWindow(g_app.hBtnInstall, FALSE);
    EnableWindow(g_app.hBtnCancel, FALSE);
    SetWindowTextW(g_app.hLblStatus, g_app.isUpgrade
        ? L"Creando respaldo previo y actualizando StockPro Windows..."
        : L"Instalando archivos de StockPro Windows...");
    SendMessageW(g_app.hProgress, PBM_SETPOS, 0, 0);

    HANDLE hThread = CreateThread(NULL, 0, InstallWorkerProc, NULL, 0, NULL);
    if (hThread) {
        CloseHandle(hThread);
    } else {
        g_app.installing = false;
        EnableWindow(g_app.hEditPath, TRUE);
        EnableWindow(g_app.hBtnBrowse, TRUE);
        EnableWindow(g_app.hChkDesktop, TRUE);
        EnableWindow(g_app.hBtnInstall, TRUE);
        EnableWindow(g_app.hBtnCancel, TRUE);
        MessageBoxW(g_app.hwnd, L"No se pudo iniciar la instalación.", L"Error", MB_OK | MB_ICONERROR);
    }
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
    case WM_CREATE: {
        g_app.hwnd = hwnd;
        HDC hdc = GetDC(hwnd);
        g_app.dpi = hdc ? GetDeviceCaps(hdc, LOGPIXELSY) : 96;
        if (hdc) ReleaseDC(hwnd, hdc);

        g_app.hBrushWhite = CreateSolidBrush(RGB(255, 255, 255));
        g_app.hBrushBg = CreateSolidBrush(RGB(248, 250, 252));

        g_app.hFontTitle = CreateFontW(-S(19), 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE,
            DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
        g_app.hFontSubtitle = CreateFontW(-S(12), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
            DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
        g_app.hFontBold = CreateFontW(-S(13), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE,
            DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
        g_app.hFontBody = CreateFontW(-S(12), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
            DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, L"Segoe UI");

        g_app.hIconLarge = static_cast<HICON>(LoadImageW(GetModuleHandleW(NULL), MAKEINTRESOURCEW(IDI_APPICON),
            IMAGE_ICON, S(48), S(48), LR_DEFAULTCOLOR));

        HWND hTitle = CreateWindowW(L"STATIC", L"Instalador de StockPro Windows v1.1.0",
            WS_CHILD | WS_VISIBLE, S(86), S(20), S(460), S(26), hwnd, NULL, NULL, NULL);
        SendMessageW(hTitle, WM_SETFONT, (WPARAM)g_app.hFontTitle, TRUE);

        HWND hSub = CreateWindowW(L"STATIC", L"Inventarios y Punto de Venta (MXN)  •  Windows 10 / 11 (64 bits)",
            WS_CHILD | WS_VISIBLE, S(86), S(48), S(460), S(20), hwnd, NULL, NULL, NULL);
        SendMessageW(hSub, WM_SETFONT, (WPARAM)g_app.hFontSubtitle, TRUE);

        HWND hInfo = CreateWindowW(L"STATIC",
            L"El programa se instalará en la carpeta elegida (autocontenido, no requiere instalar .NET aparte). Tu base de datos, fotos y respaldos se protegerán en %LocalAppData%\\StockProWindows\\Datos.",
            WS_CHILD | WS_VISIBLE, S(24), S(100), S(536), S(46), hwnd, NULL, NULL, NULL);
        SendMessageW(hInfo, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        HWND hLblFolder = CreateWindowW(L"STATIC", L"Carpeta de instalación del programa:",
            WS_CHILD | WS_VISIBLE, S(24), S(156), S(536), S(20), hwnd, NULL, NULL, NULL);
        SendMessageW(hLblFolder, WM_SETFONT, (WPARAM)g_app.hFontBold, TRUE);

        std::wstring defPath = GetDefaultInstallPath();
        bool detectedExisting = PathFileExistsW((defPath + L"\\StockProWindows.exe").c_str());

        g_app.hEditPath = CreateWindowExW(WS_EX_CLIENTEDGE, L"EDIT", defPath.c_str(),
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | ES_AUTOHSCROLL,
            S(24), S(182), S(428), S(28), hwnd, (HMENU)IDC_EDIT_PATH, NULL, NULL);
        SendMessageW(g_app.hEditPath, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        g_app.hBtnBrowse = CreateWindowW(L"BUTTON", L"Examinar...",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
            S(460), S(181), S(100), S(30), hwnd, (HMENU)IDC_BTN_BROWSE, NULL, NULL);
        SendMessageW(g_app.hBtnBrowse, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        g_app.hProgress = CreateWindowW(PROGRESS_CLASSW, NULL,
            WS_CHILD | WS_VISIBLE | PBS_SMOOTH,
            S(24), S(228), S(536), S(20), hwnd, (HMENU)IDC_PROGRESS, NULL, NULL);
        SendMessageW(g_app.hProgress, PBM_SETRANGE, 0, MAKELPARAM(0, 100));

        g_app.hLblStatus = CreateWindowW(L"STATIC",
            detectedExisting
                ? L"Instalación previa detectada: al actualizar se creará un respaldo automático de tus datos."
                : L"Listo para instalar. Se crearán accesos directos en Escritorio y Menú Inicio.",
            WS_CHILD | WS_VISIBLE, S(24), S(256), S(536), S(20), hwnd, (HMENU)IDC_LBL_STATUS, NULL, NULL);
        SendMessageW(g_app.hLblStatus, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        g_app.hChkDesktop = CreateWindowW(L"BUTTON", L"Crear acceso directo en el Escritorio",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX,
            S(24), S(288), S(320), S(22), hwnd, (HMENU)IDC_CHK_DESKTOP, NULL, NULL);
        SendMessageW(g_app.hChkDesktop, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);
        SendMessageW(g_app.hChkDesktop, BM_SETCHECK, BST_CHECKED, 0);

        g_app.hChkLaunch = CreateWindowW(L"BUTTON", L"Abrir StockPro Windows al finalizar",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX,
            S(24), S(316), S(320), S(22), hwnd, (HMENU)IDC_CHK_LAUNCH, NULL, NULL);
        SendMessageW(g_app.hChkLaunch, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);
        SendMessageW(g_app.hChkLaunch, BM_SETCHECK, BST_CHECKED, 0);

        g_app.hBtnOpenDir = CreateWindowW(L"BUTTON", L"Abrir carpeta",
            WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON,
            S(24), S(358), S(124), S(34), hwnd, (HMENU)IDC_BTN_OPENDIR, NULL, NULL);
        SendMessageW(g_app.hBtnOpenDir, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        g_app.hBtnInstall = CreateWindowW(L"BUTTON",
            detectedExisting ? L"Actualizar ahora" : L"Instalar aquí",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
            S(310), S(358), S(142), S(34), hwnd, (HMENU)IDC_BTN_INSTALL, NULL, NULL);
        SendMessageW(g_app.hBtnInstall, WM_SETFONT, (WPARAM)g_app.hFontBold, TRUE);

        g_app.hBtnCancel = CreateWindowW(L"BUTTON", L"Cancelar",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
            S(460), S(358), S(100), S(34), hwnd, (HMENU)IDC_BTN_CANCEL, NULL, NULL);
        SendMessageW(g_app.hBtnCancel, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);
        return 0;
    }

    case WM_PAINT: {
        PAINTSTRUCT ps;
        HDC hdc = BeginPaint(hwnd, &ps);
        RECT rc;
        GetClientRect(hwnd, &rc);

        RECT rcHeader = { 0, 0, rc.right, S(86) };
        FillRect(hdc, &rcHeader, g_app.hBrushWhite);

        RECT rcBody = { 0, S(86), rc.right, rc.bottom };
        FillRect(hdc, &rcBody, g_app.hBrushBg);

        HPEN hPen = CreatePen(PS_SOLID, 1, RGB(226, 232, 240));
        HPEN hOld = (HPEN)SelectObject(hdc, hPen);
        MoveToEx(hdc, 0, S(86), NULL);
        LineTo(hdc, rc.right, S(86));
        SelectObject(hdc, hOld);
        DeleteObject(hPen);

        if (g_app.hIconLarge) {
            DrawIconEx(hdc, S(24), S(19), g_app.hIconLarge, S(48), S(48), 0, NULL, DI_NORMAL);
        }
        EndPaint(hwnd, &ps);
        return 0;
    }

    case WM_CTLCOLORSTATIC: {
        HDC hdc = (HDC)wParam;
        HWND hCtl = (HWND)lParam;
        RECT rCtl;
        GetWindowRect(hCtl, &rCtl);
        POINT pt = { rCtl.left, rCtl.top };
        ScreenToClient(hwnd, &pt);
        SetBkMode(hdc, TRANSPARENT);
        if (pt.y < S(86)) {
            SetTextColor(hdc, RGB(15, 23, 42));
            return (LRESULT)g_app.hBrushWhite;
        }
        SetTextColor(hdc, RGB(51, 65, 85));
        return (LRESULT)g_app.hBrushBg;
    }

    case WM_COMMAND: {
        int id = LOWORD(wParam);
        if (id == IDC_BTN_BROWSE && !g_app.installing) {
            wchar_t cur[1024] = {};
            GetWindowTextW(g_app.hEditPath, cur, 1024);
            std::wstring picked = BrowseForInstallFolder(hwnd, cur);
            if (!picked.empty()) {
                SetWindowTextW(g_app.hEditPath, picked.c_str());
            }
        } else if (id == IDC_BTN_INSTALL) {
            if (!g_app.installed) {
                StartInstallation();
            } else {
                LaunchInstalledApp();
                DestroyWindow(hwnd);
            }
        } else if (id == IDC_BTN_OPENDIR && g_app.installed) {
            ShellExecuteW(hwnd, L"open", g_app.installDir.c_str(), NULL, NULL, SW_SHOWNORMAL);
        } else if (id == IDC_BTN_CANCEL && !g_app.installing) {
            DestroyWindow(hwnd);
        }
        return 0;
    }

    case WM_APP_PROGRESS: {
        uint32_t done = static_cast<uint32_t>(wParam);
        uint32_t total = static_cast<uint32_t>(lParam);
        int pct = total > 0 ? static_cast<int>((done * 100ULL) / total) : 0;
        SendMessageW(g_app.hProgress, PBM_SETPOS, pct, 0);
        wchar_t status[160] = {};
        swprintf_s(status, L"Instalando archivos del programa (%u de %u)...", done, total);
        SetWindowTextW(g_app.hLblStatus, status);
        return 0;
    }

    case WM_APP_DONE: {
        g_app.installing = false;
        EnableWindow(g_app.hBtnCancel, TRUE);
        if (wParam == 1) {
            g_app.installed = true;
            SendMessageW(g_app.hProgress, PBM_SETPOS, 100, 0);
            SetWindowTextW(g_app.hLblStatus, g_app.isUpgrade
                ? L"¡Actualización verificada! Datos respaldados y conservados en %LocalAppData%\\StockProWindows\\Datos."
                : L"¡Instalación completada! Accesos directos y registro de Windows creados.");
            SetWindowTextW(g_app.hBtnInstall, L"Abrir StockPro");
            SetWindowTextW(g_app.hBtnCancel, L"Cerrar");
            EnableWindow(g_app.hBtnInstall, TRUE);
            ShowWindow(g_app.hBtnOpenDir, SW_SHOW);
            ShowWindow(g_app.hChkDesktop, SW_HIDE);
            ShowWindow(g_app.hChkLaunch, SW_HIDE);
            if (SendMessageW(g_app.hChkLaunch, BM_GETCHECK, 0, 0) == BST_CHECKED) {
                if (LaunchInstalledApp()) {
                    DestroyWindow(hwnd);
                }
            }
        } else {
            EnableWindow(g_app.hEditPath, TRUE);
            EnableWindow(g_app.hBtnBrowse, TRUE);
            EnableWindow(g_app.hChkDesktop, TRUE);
            EnableWindow(g_app.hBtnInstall, TRUE);
            SetWindowTextW(g_app.hLblStatus, L"No se pudo completar la instalación.");
            MessageBoxW(hwnd, g_app.errorText.c_str(), L"Error de instalación", MB_OK | MB_ICONERROR);
        }
        return 0;
    }

    case WM_CLOSE:
        if (!g_app.installing) DestroyWindow(hwnd);
        return 0;

    case WM_DESTROY:
        if (g_app.hFontTitle) DeleteObject(g_app.hFontTitle);
        if (g_app.hFontSubtitle) DeleteObject(g_app.hFontSubtitle);
        if (g_app.hFontBold) DeleteObject(g_app.hFontBold);
        if (g_app.hFontBody) DeleteObject(g_app.hFontBody);
        if (g_app.hBrushWhite) DeleteObject(g_app.hBrushWhite);
        if (g_app.hBrushBg) DeleteObject(g_app.hBrushBg);
        if (g_app.hIconLarge) DestroyIcon(g_app.hIconLarge);
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int nCmdShow) {
    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    INITCOMMONCONTROLSEX icex = { sizeof(INITCOMMONCONTROLSEX), ICC_PROGRESS_CLASS | ICC_STANDARD_CLASSES };
    InitCommonControlsEx(&icex);

    WNDCLASSEXW wc = {};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInstance;
    wc.lpszClassName = L"StockProCleanInstallerWnd";
    wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
    wc.hIcon = static_cast<HICON>(LoadImageW(hInstance, MAKEINTRESOURCEW(IDI_APPICON), IMAGE_ICON, 0, 0, LR_DEFAULTSIZE));
    wc.hIconSm = static_cast<HICON>(LoadImageW(hInstance, MAKEINTRESOURCEW(IDI_APPICON), IMAGE_ICON, 16, 16, LR_DEFAULTCOLOR));
    RegisterClassExW(&wc);

    HDC screenDc = GetDC(NULL);
    int dpi = screenDc ? GetDeviceCaps(screenDc, LOGPIXELSY) : 96;
    if (screenDc) ReleaseDC(NULL, screenDc);

    int w = MulDiv(596, dpi, 96);
    int h = MulDiv(450, dpi, 96);
    int sw = GetSystemMetrics(SM_CXSCREEN);
    int sh = GetSystemMetrics(SM_CYSCREEN);

    DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
    HWND hwnd = CreateWindowExW(0, wc.lpszClassName, L"Instalador de StockPro Windows",
        style, (sw - w) / 2, (sh - h) / 2, w, h, NULL, NULL, hInstance, NULL);

    if (!hwnd) {
        CoUninitialize();
        return 1;
    }

    ShowWindow(hwnd, nCmdShow);
    UpdateWindow(hwnd);

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        if (!IsDialogMessageW(hwnd, &msg)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    CoUninitialize();
    return static_cast<int>(msg.wParam);
}
