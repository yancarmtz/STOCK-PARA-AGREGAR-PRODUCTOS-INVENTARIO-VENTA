#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <compressapi.h>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <string>
#include <vector>

#pragma comment(lib, "cabinet.lib")

namespace fs = std::filesystem;

static bool ReadWholeFile(const fs::path& p, std::vector<uint8_t>& out) {
    FILE* f = _wfopen(p.c_str(), L"rb");
    if (!f) return false;
    if (_fseeki64(f, 0, SEEK_END) != 0) {
        fclose(f);
        return false;
    }
    int64_t sz = _ftelli64(f);
    if (sz < 0) {
        fclose(f);
        return false;
    }
    _fseeki64(f, 0, SEEK_SET);
    out.resize(static_cast<size_t>(sz));
    size_t readTotal = 0;
    while (readTotal < out.size()) {
        size_t n = fread(out.data() + readTotal, 1, out.size() - readTotal, f);
        if (n == 0) break;
        readTotal += n;
    }
    fclose(f);
    return readTotal == out.size();
}

static bool WriteAll(FILE* f, const void* data, size_t size) {
    if (size == 0) return true;
    const uint8_t* ptr = static_cast<const uint8_t*>(data);
    size_t written = 0;
    while (written < size) {
        size_t n = fwrite(ptr + written, 1, size - written, f);
        if (n == 0) return false;
        written += n;
    }
    return true;
}

int wmain(int argc, wchar_t** argv) {
    if (argc < 3) {
        fwprintf(stderr, L"Uso: PackPayload.exe <CarpetaOrigen> <ArchivoSalida.pak>\n");
        return 1;
    }

    fs::path rootDir = fs::absolute(argv[1]);
    fs::path outFile = fs::absolute(argv[2]);

    if (!fs::exists(rootDir) || !fs::is_directory(rootDir)) {
        fwprintf(stderr, L"No existe la carpeta origen: %ls\n", rootDir.c_str());
        return 1;
    }

    struct Entry {
        fs::path fullPath;
        std::wstring relPath;
    };
    std::vector<Entry> entries;

    for (const auto& it : fs::recursive_directory_iterator(rootDir)) {
        if (!it.is_regular_file()) continue;
        std::wstring rel = fs::relative(it.path(), rootDir).wstring();
        for (auto& ch : rel) {
            if (ch == L'/') ch = L'\\';
        }
        // Evitar incluir datos locales de usuario si existieran en la carpeta
        if (_wcsicmp(rel.c_str(), L"inventario.db") == 0 ||
            _wcsicmp(rel.c_str(), L"scanners_aprendidos.json") == 0 ||
            _wcsnicmp(rel.c_str(), L"ImagenesProductos\\", 18) == 0) {
            continue;
        }
        entries.push_back({ it.path(), rel });
    }

    COMPRESSOR_HANDLE hComp = NULL;
    if (!CreateCompressor(COMPRESS_ALGORITHM_LZMS, NULL, &hComp)) {
        fwprintf(stderr, L"Error CreateCompressor: %lu\n", GetLastError());
        return 1;
    }

    FILE* out = _wfopen(outFile.c_str(), L"wb");
    if (!out) {
        CloseCompressor(hComp);
        fwprintf(stderr, L"No se pudo crear archivo: %ls\n", outFile.c_str());
        return 1;
    }

    const char magic[4] = { 'S', 'T', 'K', 'P' };
    uint32_t count = static_cast<uint32_t>(entries.size());
    if (!WriteAll(out, magic, 4) || !WriteAll(out, &count, sizeof(count))) {
        fclose(out);
        CloseCompressor(hComp);
        return 1;
    }

    uint64_t totalRaw = 0;
    uint64_t totalStored = 0;

    for (const auto& e : entries) {
        std::vector<uint8_t> raw;
        if (!ReadWholeFile(e.fullPath, raw)) {
            fwprintf(stderr, L"Error leyendo: %ls\n", e.fullPath.c_str());
            fclose(out);
            CloseCompressor(hComp);
            return 1;
        }

        uint64_t rawSize = raw.size();
        uint64_t storedSize = rawSize;
        uint8_t isCompressed = 0;
        std::vector<uint8_t> comp;

        if (rawSize > 64) {
            SIZE_T needed = 0;
            BOOL ok = Compress(hComp, raw.data(), static_cast<SIZE_T>(rawSize), NULL, 0, &needed);
            if (!ok && GetLastError() == ERROR_INSUFFICIENT_BUFFER && needed > 0) {
                comp.resize(needed);
                SIZE_T actual = 0;
                if (Compress(hComp, raw.data(), static_cast<SIZE_T>(rawSize), comp.data(), needed, &actual) && actual < rawSize) {
                    storedSize = actual;
                    isCompressed = 1;
                }
            }
        }

        uint32_t pathChars = static_cast<uint32_t>(e.relPath.size());
        if (!WriteAll(out, &pathChars, sizeof(pathChars)) ||
            !WriteAll(out, e.relPath.data(), pathChars * sizeof(wchar_t)) ||
            !WriteAll(out, &rawSize, sizeof(rawSize)) ||
            !WriteAll(out, &storedSize, sizeof(storedSize)) ||
            !WriteAll(out, &isCompressed, sizeof(isCompressed))) {
            fclose(out);
            CloseCompressor(hComp);
            return 1;
        }

        const uint8_t* writePtr = isCompressed ? comp.data() : raw.data();
        if (!WriteAll(out, writePtr, static_cast<size_t>(storedSize))) {
            fclose(out);
            CloseCompressor(hComp);
            return 1;
        }

        totalRaw += rawSize;
        totalStored += storedSize;
    }

    fclose(out);
    CloseCompressor(hComp);
    wprintf(L"Empaquetados %u archivos (%llu MB -> %llu MB).\n",
            count,
            static_cast<unsigned long long>(totalRaw / (1024 * 1024)),
            static_cast<unsigned long long>(totalStored / (1024 * 1024)));
    return 0;
}
