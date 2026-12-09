#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <string>
#include <vector>

#pragma comment(lib, "user32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "shlwapi.lib")

static std::wstring GetDirectoryOfExe(std::wstring& outExePath) {
    wchar_t buf[MAX_PATH] = {};
    DWORD len = GetModuleFileNameW(NULL, buf, MAX_PATH);
    outExePath.assign(buf, len);
    size_t pos = outExePath.find_last_of(L'\\');
    if (pos == std::wstring::npos) return L"";
    return outExePath.substr(0, pos);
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
            return L"";
        }
    }
    while (!base.empty() && base.back() == L'\\') base.pop_back();
    return base + L"\\StockProWindows\\Datos";
}

static bool IsUserDataEntry(const std::wstring& name) {
    return _wcsicmp(name.c_str(), L"inventario.db") == 0 ||
           _wcsicmp(name.c_str(), L"inventario.db-wal") == 0 ||
           _wcsicmp(name.c_str(), L"inventario.db-shm") == 0 ||
           _wcsicmp(name.c_str(), L"scanner_config.json") == 0 ||
           _wcsicmp(name.c_str(), L"scanners_aprendidos.json") == 0 ||
           _wcsicmp(name.c_str(), L"StockProLocalCert.pfx") == 0 ||
           _wcsicmp(name.c_str(), L"ImagenesProductos") == 0;
}

static bool DeleteDirectoryContents(const std::wstring& dir, const std::wstring& selfExePath, bool deleteUserData) {
    std::wstring pattern = dir + L"\\*";
    WIN32_FIND_DATAW fd = {};
    HANDLE hFind = FindFirstFileW(pattern.c_str(), &fd);
    if (hFind == INVALID_HANDLE_VALUE) return true;

    bool allOk = true;
    do {
        std::wstring name = fd.cFileName;
        if (name == L"." || name == L"..") continue;

        std::wstring full = dir + L"\\" + name;
        if (!selfExePath.empty() && _wcsicmp(full.c_str(), selfExePath.c_str()) == 0) continue;
        if (!deleteUserData && IsUserDataEntry(name)) continue;

        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            if (!DeleteDirectoryContents(full, selfExePath, deleteUserData)) {
                allOk = false;
            }
            SetFileAttributesW(full.c_str(), FILE_ATTRIBUTE_NORMAL);
            RemoveDirectoryW(full.c_str());
        } else {
            SetFileAttributesW(full.c_str(), FILE_ATTRIBUTE_NORMAL);
            if (!DeleteFileW(full.c_str())) {
                allOk = false;
            }
        }
    } while (FindNextFileW(hFind, &fd));

    FindClose(hFind);
    return allOk;
}

static void RemoveAppShortcuts() {
    PWSTR desktopDir = NULL;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Desktop, 0, NULL, &desktopDir)) && desktopDir) {
        std::wstring deskLnk = std::wstring(desktopDir) + L"\\StockPro Windows.lnk";
        CoTaskMemFree(desktopDir);
        SetFileAttributesW(deskLnk.c_str(), FILE_ATTRIBUTE_NORMAL);
        DeleteFileW(deskLnk.c_str());
    }

    PWSTR programsDir = NULL;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Programs, 0, NULL, &programsDir)) && programsDir) {
        std::wstring menuDir = std::wstring(programsDir) + L"\\StockPro Windows";
        CoTaskMemFree(programsDir);
        if (PathFileExistsW(menuDir.c_str())) {
            DeleteDirectoryContents(menuDir, L"", true);
            SetFileAttributesW(menuDir.c_str(), FILE_ATTRIBUTE_NORMAL);
            RemoveDirectoryW(menuDir.c_str());
        }
    }
}

static void RemoveControlPanelRegistration() {
    RegDeleteTreeW(HKEY_CURRENT_USER,
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\StockProWindows");
}

static void ScheduleSelfDelete(const std::wstring& selfExePath, const std::wstring& installDir) {
    wchar_t sysDir[MAX_PATH] = {};
    if (GetSystemDirectoryW(sysDir, MAX_PATH) == 0) {
        wcscpy_s(sysDir, L"C:\\Windows\\System32");
    }
    std::wstring cmdExe = std::wstring(sysDir) + L"\\cmd.exe";
    std::wstring cmdLine = L"\"" + cmdExe + L"\" /c ping 127.0.0.1 -n 2 > nul & del /f /q \"" +
                           selfExePath + L"\" & rmdir \"" + installDir + L"\"";

    std::vector<wchar_t> mutableCmd(cmdLine.begin(), cmdLine.end());
    mutableCmd.push_back(L'\0');

    STARTUPINFOW si = {};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi = {};

    if (CreateProcessW(cmdExe.c_str(), mutableCmd.data(), NULL, NULL, FALSE,
                       CREATE_NO_WINDOW, NULL, sysDir, &si, &pi)) {
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR lpCmdLine, int) {
    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    bool silent = (lpCmdLine && wcsstr(lpCmdLine, L"/S") != NULL);

    std::wstring selfExe;
    std::wstring installDir = GetDirectoryOfExe(selfExe);
    if (installDir.size() < 4) {
        CoUninitialize();
        return 1;
    }

    std::wstring appExe = installDir + L"\\StockProWindows.exe";
    std::wstring appDll = installDir + L"\\StockProWindows.dll";
    if (!PathFileExistsW(appExe.c_str()) && !PathFileExistsW(appDll.c_str())) {
        if (!silent) {
            MessageBoxW(NULL,
                L"No se encontró StockProWindows.exe en esta carpeta.",
                L"Desinstalar StockPro Windows", MB_OK | MB_ICONWARNING);
        }
        CoUninitialize();
        return 1;
    }

    if (!silent) {
        std::wstring msg = L"¿Deseas desinstalar el programa StockPro Windows de:\n\n" + installDir +
            L"\n\nTus productos, inventarios, ventas, respaldos y fotografías comerciales se conservarán intactos.";
        int ans = MessageBoxW(NULL, msg.c_str(), L"Desinstalar StockPro Windows",
                              MB_YESNO | MB_ICONQUESTION);
        if (ans != IDYES) {
            CoUninitialize();
            return 0;
        }
    }

    if (PathFileExistsW(appExe.c_str())) {
        HANDLE hTest = CreateFileW(appExe.c_str(), GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
        if (hTest == INVALID_HANDLE_VALUE && GetLastError() == ERROR_SHARING_VIOLATION) {
            if (!silent) {
                MessageBoxW(NULL,
                    L"StockPro Windows está abierto actualmente. Ciérralo primero e inténtalo de nuevo.",
                    L"Desinstalar StockPro Windows", MB_OK | MB_ICONWARNING);
            }
            CoUninitialize();
            return 1;
        }
        if (hTest != INVALID_HANDLE_VALUE) CloseHandle(hTest);
    }

    // Siempre conservar datos por defecto; nunca eliminar datos comerciales automáticamente
    DeleteDirectoryContents(installDir, selfExe, false);
    RemoveAppShortcuts();
    RemoveControlPanelRegistration();

    std::wstring dataRoot = GetBusinessDataRoot();
    bool hasModernData = !dataRoot.empty() && PathFileExistsW(dataRoot.c_str());
    bool hasLegacyData = PathFileExistsW((installDir + L"\\inventario.db").c_str()) ||
                         PathFileExistsW((installDir + L"\\ImagenesProductos").c_str());

    bool deletedBusinessData = false;
    if (!silent && (hasModernData || hasLegacyData)) {
        std::wstring dataMsg =
            L"El programa y sus accesos directos fueron desinstalados correctamente.\n\n"
            L"Tus datos comerciales (productos, inventarios, ventas, respaldos y fotos) siguen conservados en:\n" +
            (hasModernData ? dataRoot : installDir) +
            L"\n\nOPCIÓN INDEPENDIENTE: ¿Deseas ELIMINAR PERMANENTEMENTE también todos tus datos comerciales y respaldos?\n"
            L"(Elige 'No' para conservar tu información segura si planeas reinstalar después.)";

        int wipeAns = MessageBoxW(NULL, dataMsg.c_str(), L"Conservar o eliminar datos del negocio",
                                  MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2);
        if (wipeAns == IDYES) {
            if (hasModernData) {
                DeleteDirectoryContents(dataRoot, L"", true);
                SetFileAttributesW(dataRoot.c_str(), FILE_ATTRIBUTE_NORMAL);
                RemoveDirectoryW(dataRoot.c_str());
            }
            if (hasLegacyData) {
                DeleteDirectoryContents(installDir, selfExe, true);
            }
            deletedBusinessData = true;
        }
    }

    if (!silent) {
        std::wstring finalNotice = deletedBusinessData
            ? std::wstring(L"StockPro Windows y los datos comerciales seleccionados se eliminaron correctamente.")
            : (L"StockPro Windows se desinstaló correctamente.\n\nTus datos comerciales e historial permanecen seguros en:\n" +
               (hasModernData ? dataRoot : installDir));
        MessageBoxW(NULL, finalNotice.c_str(), L"Desinstalación completada", MB_OK | MB_ICONINFORMATION);
    }

    ScheduleSelfDelete(selfExe, installDir);
    CoUninitialize();
    return 0;
}
