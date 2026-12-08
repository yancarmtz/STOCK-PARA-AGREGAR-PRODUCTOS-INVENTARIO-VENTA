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
#pragma comment(lib, "cabinet.lib")
#pragma comment(lib, "shlwapi.lib")
#pragma comment(lib, "advapi32.lib")

#define IDI_APPICON 101
#define IDR_PAYLOAD 201

#define IDC_EDIT_PATH    1001
#define IDC_BTN_BROWSE   1002
#define IDC_PROGRESS     1003
#define IDC_LBL_STATUS   1004
#define IDC_CHK_LAUNCH   1005
#define IDC_BTN_INSTALL  1006
#define IDC_BTN_CANCEL   1007
#define IDC_BTN_OPENDIR  1008

#define WM_APP_PROGRESS  (WM_APP + 1)
#define WM_APP_DONE      (WM_APP + 2)

struct AppState {
    HWND hwnd = NULL;
    HWND hEditPath = NULL;
    HWND hBtnBrowse = NULL;
    HWND hProgress = NULL;
    HWND hLblStatus = NULL;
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
    std::wstring installDir;
    std::wstring errorText;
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

static std::wstring GetDefaultInstallPath() {
    PWSTR docs = NULL;
    std::wstring base;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Documents, 0, NULL, &docs)) && docs) {
        base = docs;
        CoTaskMemFree(docs);
    } else {
        wchar_t buf[MAX_PATH] = {};
        if (GetEnvironmentVariableW(L"USERPROFILE", buf, MAX_PATH) > 0) {
            base = std::wstring(buf) + L"\\Documents";
        } else {
            base = L"C:";
        }
    }
    base = NormalizeDir(base);
    if (!base.empty() && base.back() != L'\\') base += L'\\';
    base += L"StockProWindows";
    return base;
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

    // Si eligió una raíz de disco (ej. D:\), sugerir subcarpeta StockProWindows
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

static void RegisterInControlPanel(const std::wstring& installDir, uint64_t totalBytes) {
    HKEY hKey = NULL;
    const wchar_t* subKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\StockProWindows";
    if (RegCreateKeyExW(HKEY_CURRENT_USER, subKey, 0, NULL, REG_OPTION_NON_VOLATILE, KEY_WRITE, NULL, &hKey, NULL) != ERROR_SUCCESS) {
        return;
    }

    auto setSz = [&](const wchar_t* name, const std::wstring& val) {
        DWORD cb = static_cast<DWORD>((val.size() + 1) * sizeof(wchar_t));
        RegSetValueExW(hKey, name, 0, REG_SZ, reinterpret_cast<const BYTE*>(val.c_str()), cb);
    };
    auto setDword = [&](const wchar_t* name, DWORD val) {
        RegSetValueExW(hKey, name, 0, REG_DWORD, reinterpret_cast<const BYTE*>(&val), sizeof(val));
    };

    std::wstring exePath = installDir + L"\\StockProWindows.exe";
    std::wstring uninstPath = installDir + L"\\DesinstalarStockPro.exe";
    std::wstring uninstCmd = L"\"" + uninstPath + L"\"";
    std::wstring quietCmd = L"\"" + uninstPath + L"\" /S";
    DWORD sizeKb = static_cast<DWORD>(totalBytes / 1024ULL);
    if (sizeKb == 0) sizeKb = 1024;

    setSz(L"DisplayName", L"StockPro Windows");
    setSz(L"DisplayVersion", L"1.0.5");
    setSz(L"Publisher", L"StockPro");
    setSz(L"DisplayIcon", exePath + L",0");
    setSz(L"InstallLocation", installDir);
    setSz(L"UninstallString", uninstCmd);
    setSz(L"QuietUninstallString", quietCmd);
    setDword(L"EstimatedSize", sizeKb);
    setDword(L"NoModify", 1);
    setDword(L"NoRepair", 1);

    RegCloseKey(hKey);
}

static DWORD WINAPI InstallWorkerProc(LPVOID param) {
    (void)param;
    HINSTANCE hInst = GetModuleHandleW(NULL);
    HRSRC hRes = FindResourceW(hInst, MAKEINTRESOURCEW(IDR_PAYLOAD), RT_RCDATA);
    if (!hRes) {
        g_app.errorText = L"No se encontró el paquete de instalación interno.";
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    DWORD resSize = SizeofResource(hInst, hRes);
    HGLOBAL hGlob = LoadResource(hInst, hRes);
    const uint8_t* basePtr = hGlob ? static_cast<const uint8_t*>(LockResource(hGlob)) : NULL;
    if (!basePtr || resSize < 8 || std::memcmp(basePtr, "STKP", 4) != 0) {
        g_app.errorText = L"El paquete interno del instalador está dañado.";
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    int dirRes = SHCreateDirectoryExW(NULL, g_app.installDir.c_str(), NULL);
    if (dirRes != ERROR_SUCCESS && dirRes != ERROR_ALREADY_EXISTS && dirRes != ERROR_FILE_EXISTS) {
        g_app.errorText = L"No se pudo crear la carpeta elegida. Verifica permisos o elige otra carpeta (por ejemplo Documentos\\StockProWindows).";
        PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
        return 1;
    }

    DECOMPRESSOR_HANDLE hDecomp = NULL;
    if (!CreateDecompressor(COMPRESS_ALGORITHM_LZMS, NULL, &hDecomp)) {
        g_app.errorText = L"No se pudo iniciar el descompresor de Windows.";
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

    for (uint32_t i = 0; i < fileCount; ++i) {
        if (cursor + sizeof(uint32_t) > resSize) {
            g_app.errorText = L"Archivo de instalación incompleto.";
            CloseDecompressor(hDecomp);
            PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
            return 1;
        }
        uint32_t pathChars = 0;
        std::memcpy(&pathChars, basePtr + cursor, sizeof(pathChars));
        cursor += sizeof(pathChars);

        size_t pathBytes = static_cast<size_t>(pathChars) * sizeof(wchar_t);
        if (cursor + pathBytes + sizeof(uint64_t) * 2 + 1 > resSize) {
            g_app.errorText = L"Datos inválidos dentro del paquete.";
            CloseDecompressor(hDecomp);
            PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
            return 1;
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
            g_app.errorText = L"Paquete truncado al leer archivo.";
            CloseDecompressor(hDecomp);
            PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
            return 1;
        }

        const uint8_t* payloadData = basePtr + cursor;
        cursor += static_cast<size_t>(storedSize);

        std::wstring targetPath = g_app.installDir;
        if (!targetPath.empty() && targetPath.back() != L'\\') targetPath += L'\\';
        targetPath += relPath;

        if (!EnsureParentDirectory(targetPath, lastParent)) {
            g_app.errorText = L"No se pudo crear una subcarpeta dentro de la carpeta destino.";
            CloseDecompressor(hDecomp);
            PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
            return 1;
        }

        const uint8_t* writePtr = payloadData;
        size_t writeSize = static_cast<size_t>(rawSize);

        if (isCompressed && rawSize > 0) {
            decompBuf.resize(static_cast<size_t>(rawSize));
            SIZE_T outSize = 0;
            if (!Decompress(hDecomp, payloadData, static_cast<SIZE_T>(storedSize), decompBuf.data(), static_cast<SIZE_T>(rawSize), &outSize) || outSize != rawSize) {
                g_app.errorText = L"Error al descomprimir archivo: " + relPath;
                CloseDecompressor(hDecomp);
                PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
                return 1;
            }
            writePtr = decompBuf.data();
        }

        DWORD writeErr = 0;
        if (!WriteFileBytes(targetPath, writePtr, writeSize, writeErr)) {
            if (writeErr == ERROR_SHARING_VIOLATION) {
                g_app.errorText = L"StockPro Windows está abierto en esa carpeta. Ciérralo e inténtalo de nuevo.";
            } else {
                g_app.errorText = L"No se pudo escribir el archivo: " + relPath;
            }
            CloseDecompressor(hDecomp);
            PostMessageW(g_app.hwnd, WM_APP_DONE, 0, 0);
            return 1;
        }

        totalInstalledBytes += rawSize;
        PostMessageW(g_app.hwnd, WM_APP_PROGRESS, static_cast<WPARAM>(i + 1), static_cast<LPARAM>(fileCount));
    }

    CloseDecompressor(hDecomp);
    RegisterInControlPanel(g_app.installDir, totalInstalledBytes);
    PostMessageW(g_app.hwnd, WM_APP_DONE, 1, 0);
    return 0;
}

static void LaunchInstalledApp() {
    std::wstring exePath = g_app.installDir;
    if (!exePath.empty() && exePath.back() != L'\\') exePath += L'\\';
    exePath += L"StockProWindows.exe";
    ShellExecuteW(g_app.hwnd, L"open", exePath.c_str(), NULL, g_app.installDir.c_str(), SW_SHOWNORMAL);
}

static void StartInstallation() {
    if (g_app.installing) return;

    wchar_t buf[1024] = {};
    GetWindowTextW(g_app.hEditPath, buf, 1024);
    std::wstring chosen = NormalizeDir(buf);
    if (chosen.size() < 4 || chosen[1] != L':') {
        MessageBoxW(g_app.hwnd,
                    L"Indica una ruta válida donde instalar (por ejemplo: C:\\Users\\TuUsuario\\Documents\\StockProWindows).",
                    L"Carpeta inválida", MB_OK | MB_ICONWARNING);
        return;
    }

    g_app.installDir = chosen;
    g_app.installing = true;
    g_app.installed = false;
    g_app.errorText.clear();

    EnableWindow(g_app.hEditPath, FALSE);
    EnableWindow(g_app.hBtnBrowse, FALSE);
    EnableWindow(g_app.hBtnInstall, FALSE);
    EnableWindow(g_app.hBtnCancel, FALSE);
    SetWindowTextW(g_app.hLblStatus, L"Instalando archivos directamente en tu carpeta...");
    SendMessageW(g_app.hProgress, PBM_SETPOS, 0, 0);

    HANDLE hThread = CreateThread(NULL, 0, InstallWorkerProc, NULL, 0, NULL);
    if (hThread) {
        CloseHandle(hThread);
    } else {
        g_app.installing = false;
        EnableWindow(g_app.hEditPath, TRUE);
        EnableWindow(g_app.hBtnBrowse, TRUE);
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

        // Header labels (painted white background)
        HWND hTitle = CreateWindowW(L"STATIC", L"Instalador de StockPro Windows",
            WS_CHILD | WS_VISIBLE, S(86), S(20), S(460), S(26), hwnd, NULL, NULL, NULL);
        SendMessageW(hTitle, WM_SETFONT, (WPARAM)g_app.hFontTitle, TRUE);

        HWND hSub = CreateWindowW(L"STATIC", L"Inventario y Punto de Venta (MXN)  •  Instalación en una sola carpeta",
            WS_CHILD | WS_VISIBLE, S(86), S(48), S(460), S(20), hwnd, NULL, NULL, NULL);
        SendMessageW(hSub, WM_SETFONT, (WPARAM)g_app.hFontSubtitle, TRUE);

        // Info note
        HWND hInfo = CreateWindowW(L"STATIC",
            L"Todos los archivos del programa, tu base de datos (inventario.db) y las fotos se guardarán ÚNICAMENTE dentro de la carpeta que elijas abajo. No se crean archivos temporales ni carpetas en otros lados.",
            WS_CHILD | WS_VISIBLE, S(24), S(104), S(524), S(44), hwnd, NULL, NULL, NULL);
        SendMessageW(hInfo, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        // Folder label
        HWND hLblFolder = CreateWindowW(L"STATIC", L"¿Dónde deseas instalar StockPro Windows?",
            WS_CHILD | WS_VISIBLE, S(24), S(162), S(524), S(20), hwnd, NULL, NULL, NULL);
        SendMessageW(hLblFolder, WM_SETFONT, (WPARAM)g_app.hFontBold, TRUE);

        std::wstring defPath = GetDefaultInstallPath();
        g_app.hEditPath = CreateWindowExW(WS_EX_CLIENTEDGE, L"EDIT", defPath.c_str(),
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | ES_AUTOHSCROLL,
            S(24), S(188), S(416), S(28), hwnd, (HMENU)IDC_EDIT_PATH, NULL, NULL);
        SendMessageW(g_app.hEditPath, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        g_app.hBtnBrowse = CreateWindowW(L"BUTTON", L"Examinar...",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
            S(448), S(187), S(100), S(30), hwnd, (HMENU)IDC_BTN_BROWSE, NULL, NULL);
        SendMessageW(g_app.hBtnBrowse, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        // Progress bar + status
        g_app.hProgress = CreateWindowW(PROGRESS_CLASSW, NULL,
            WS_CHILD | WS_VISIBLE | PBS_SMOOTH,
            S(24), S(236), S(524), S(20), hwnd, (HMENU)IDC_PROGRESS, NULL, NULL);
        SendMessageW(g_app.hProgress, PBM_SETRANGE, 0, MAKELPARAM(0, 100));

        g_app.hLblStatus = CreateWindowW(L"STATIC", L"Elige la carpeta y presiona \"Instalar aquí\".",
            WS_CHILD | WS_VISIBLE, S(24), S(264), S(524), S(20), hwnd, (HMENU)IDC_LBL_STATUS, NULL, NULL);
        SendMessageW(g_app.hLblStatus, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        g_app.hChkLaunch = CreateWindowW(L"BUTTON", L"Abrir StockPro Windows al finalizar",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX,
            S(24), S(296), S(300), S(22), hwnd, (HMENU)IDC_CHK_LAUNCH, NULL, NULL);
        SendMessageW(g_app.hChkLaunch, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);
        SendMessageW(g_app.hChkLaunch, BM_SETCHECK, BST_CHECKED, 0);

        // Bottom buttons
        g_app.hBtnOpenDir = CreateWindowW(L"BUTTON", L"Abrir carpeta",
            WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON,
            S(24), S(340), S(124), S(34), hwnd, (HMENU)IDC_BTN_OPENDIR, NULL, NULL);
        SendMessageW(g_app.hBtnOpenDir, WM_SETFONT, (WPARAM)g_app.hFontBody, TRUE);

        g_app.hBtnInstall = CreateWindowW(L"BUTTON", L"Instalar aquí",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
            S(310), S(340), S(130), S(34), hwnd, (HMENU)IDC_BTN_INSTALL, NULL, NULL);
        SendMessageW(g_app.hBtnInstall, WM_SETFONT, (WPARAM)g_app.hFontBold, TRUE);

        g_app.hBtnCancel = CreateWindowW(L"BUTTON", L"Cancelar",
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
            S(448), S(340), S(100), S(34), hwnd, (HMENU)IDC_BTN_CANCEL, NULL, NULL);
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
        swprintf_s(status, L"Instalando archivos en tu carpeta (%u de %u)...", done, total);
        SetWindowTextW(g_app.hLblStatus, status);
        return 0;
    }

    case WM_APP_DONE: {
        g_app.installing = false;
        EnableWindow(g_app.hBtnCancel, TRUE);
        if (wParam == 1) {
            g_app.installed = true;
            SendMessageW(g_app.hProgress, PBM_SETPOS, 100, 0);
            SetWindowTextW(g_app.hLblStatus, L"¡Instalación completada! Todo quedó dentro de la carpeta elegida.");
            SetWindowTextW(g_app.hBtnInstall, L"Abrir StockPro");
            SetWindowTextW(g_app.hBtnCancel, L"Cerrar");
            EnableWindow(g_app.hBtnInstall, TRUE);
            ShowWindow(g_app.hBtnOpenDir, SW_SHOW);
            ShowWindow(g_app.hChkLaunch, SW_HIDE);
            if (SendMessageW(g_app.hChkLaunch, BM_GETCHECK, 0, 0) == BST_CHECKED) {
                LaunchInstalledApp();
                DestroyWindow(hwnd);
            }
        } else {
            EnableWindow(g_app.hEditPath, TRUE);
            EnableWindow(g_app.hBtnBrowse, TRUE);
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

    int w = MulDiv(584, dpi, 96);
    int h = MulDiv(430, dpi, 96);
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
