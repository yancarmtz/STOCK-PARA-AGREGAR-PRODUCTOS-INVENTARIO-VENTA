#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shlwapi.h>
#include <string>
#include <vector>

#pragma comment(lib, "user32.lib")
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

static bool IsUserDataEntry(const std::wstring& name) {
    return _wcsicmp(name.c_str(), L"inventario.db") == 0 ||
           _wcsicmp(name.c_str(), L"inventario.db-wal") == 0 ||
           _wcsicmp(name.c_str(), L"inventario.db-shm") == 0 ||
           _wcsicmp(name.c_str(), L"scanners_aprendidos.json") == 0 ||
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
        if (_wcsicmp(full.c_str(), selfExePath.c_str()) == 0) continue;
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
    bool silent = (lpCmdLine && wcsstr(lpCmdLine, L"/S") != NULL);

    std::wstring selfExe;
    std::wstring installDir = GetDirectoryOfExe(selfExe);
    if (installDir.size() < 4) return 1;

    // Protección: verificar que realmente sea una carpeta de instalación de StockPro Windows
    std::wstring appExe = installDir + L"\\StockProWindows.exe";
    std::wstring appDll = installDir + L"\\StockProWindows.dll";
    if (!PathFileExistsW(appExe.c_str()) && !PathFileExistsW(appDll.c_str())) {
        if (!silent) {
            MessageBoxW(NULL,
                L"No se encontró StockProWindows.exe en esta carpeta.",
                L"Desinstalar StockPro Windows", MB_OK | MB_ICONWARNING);
        }
        return 1;
    }

    if (!silent) {
        std::wstring msg = L"¿Deseas desinstalar StockPro Windows de:\n\n" + installDir + L"?";
        int ans = MessageBoxW(NULL, msg.c_str(), L"Desinstalar StockPro Windows",
                              MB_YESNO | MB_ICONQUESTION);
        if (ans != IDYES) return 0;
    }

    // Verificar si StockProWindows.exe está abierto antes de borrar nada
    if (PathFileExistsW(appExe.c_str())) {
        HANDLE hTest = CreateFileW(appExe.c_str(), GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
        if (hTest == INVALID_HANDLE_VALUE && GetLastError() == ERROR_SHARING_VIOLATION) {
            if (!silent) {
                MessageBoxW(NULL,
                    L"StockPro Windows está abierto actualmente. Ciérralo primero e inténtalo de nuevo.",
                    L"Desinstalar StockPro Windows", MB_OK | MB_ICONWARNING);
            }
            return 1;
        }
        if (hTest != INVALID_HANDLE_VALUE) CloseHandle(hTest);
    }

    bool deleteUserData = false;
    std::wstring dbPath = installDir + L"\\inventario.db";
    std::wstring imgsPath = installDir + L"\\ImagenesProductos";
    if (!silent && (PathFileExistsW(dbPath.c_str()) || PathFileExistsW(imgsPath.c_str()))) {
        int dataAns = MessageBoxW(NULL,
            L"¿Deseas borrar también tu base de datos (inventario.db) y tus fotos guardadas?\n\n"
            L"• Sí = Borrar todo por completo (programa + inventario + fotos).\n"
            L"• No = Desinstalar solo el programa y conservar tu base de datos y fotos.",
            L"Conservar o borrar datos", MB_YESNOCANCEL | MB_ICONQUESTION);
        if (dataAns == IDCANCEL) return 0;
        deleteUserData = (dataAns == IDYES);
    }

    DeleteDirectoryContents(installDir, selfExe, deleteUserData);
    RemoveControlPanelRegistration();

    if (!silent) {
        MessageBoxW(NULL,
            deleteUserData
                ? L"StockPro Windows y sus datos se desinstalaron correctamente."
                : L"StockPro Windows se desinstaló correctamente. Tu base de datos e imágenes se conservaron en la carpeta.",
            L"Desinstalación completada", MB_OK | MB_ICONINFORMATION);
    }

    ScheduleSelfDelete(selfExe, installDir);
    return 0;
}
