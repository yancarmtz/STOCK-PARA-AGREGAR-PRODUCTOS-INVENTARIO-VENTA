import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import { createScannerRouter } from './scannerServer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const WPF_ROOT = path.resolve(__dirname, 'StockProWindows');

interface WpfFileEntry {
  path: string;
  content: string;
  buffer: Buffer;
  isBinary: boolean;
  size: number;
}

const BINARY_EXTENSIONS = new Set(['.ico', '.png', '.jpg', '.jpeg', '.bmp', '.exe', '.dll', '.pdb', '.js']);

function collectWpfFiles(dir: string, baseDir: string): WpfFileEntry[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: WpfFileEntry[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'bin' || entry.name === 'obj') continue;
      results.push(...collectWpfFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      const isBinary = BINARY_EXTENSIONS.has(ext);
      const buffer = fs.readFileSync(fullPath);
      const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      results.push({
        path: relPath,
        content: isBinary ? '' : buffer.toString('utf-8'),
        buffer,
        isBinary,
        size: buffer.byteLength,
      });
    }
  }

  return results.sort((a, b) => a.path.localeCompare(b.path));
}

function simplifyCategory(raw?: string): string {
  if (!raw) return 'General';
  const parts = raw
    .split(/[>,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const picked = parts[parts.length - 1] || raw.trim();
  return picked.length > 36 ? picked.slice(0, 36).trim() : picked;
}

async function downloadImageAsDataUrl(imageUrl?: string): Promise<string | null> {
  if (!imageUrl || !imageUrl.startsWith('http')) return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(imageUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'StockProWindows/1.0 (+https://stockpro.local)' },
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return null;
    const arrayBuffer = await res.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString('base64');
    return `data:${contentType};base64,${base64}`;
  } catch {
    return null;
  }
}

async function lookupBarcodeCascade(code: string) {
  const cleanCode = code.trim();
  const headers = {
    'User-Agent': 'StockProWindows/1.0 (+https://stockpro.local)',
    Accept: 'application/json',
  };

  // 1. Primera consulta: UPCitemdb (productos generales, vasos, plásticos, papelería, hogar)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7500);
    const upcRes = await fetch(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(cleanCode)}`,
      { signal: controller.signal, headers }
    );
    clearTimeout(timeout);

    if (upcRes.ok) {
      const data = (await upcRes.json()) as {
        items?: Array<{
          brand?: string;
          title?: string;
          category?: string;
          images?: string[];
        }>;
      };
      const item = data.items?.[0];
      if (item && (item.title || item.brand)) {
        const brand = (item.brand || '').trim();
        const title = (item.title || '').trim();
        const nombre =
          brand && !title.toLowerCase().startsWith(brand.toLowerCase())
            ? `${brand} ${title}`.trim()
            : title || brand;
        const categoria = simplifyCategory(item.category);
        const imageDataUrl = await downloadImageAsDataUrl(item.images?.[0]);

        return {
          found: true,
          source: 'UPCitemdb',
          nombre,
          categoria,
          imageDataUrl,
          message: 'Producto encontrado en UPCitemdb.',
        };
      }
    }
  } catch {
    // Continuar en cascada a OpenFoodFacts
  }

  // 2. Segunda consulta: OpenFoodFacts v3.6 (alimentos y bebidas)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7500);
    const offRes = await fetch(
      `https://world.openfoodfacts.org/api/v3.6/product/${encodeURIComponent(cleanCode)}.json`,
      { signal: controller.signal, headers }
    );
    clearTimeout(timeout);

    if (offRes.ok) {
      const data = (await offRes.json()) as {
        product?: {
          brands?: string;
          product_name?: string;
          product_name_es?: string;
          categories?: string;
          image_front_url?: string;
          image_url?: string;
        };
      };
      const p = data.product;
      const rawName = (p?.product_name_es || p?.product_name || '').trim();
      const brand = (p?.brands || '').split(',')[0].trim();

      if (p && (rawName || brand)) {
        const nombre =
          brand && !rawName.toLowerCase().startsWith(brand.toLowerCase())
            ? `${brand} ${rawName}`.trim()
            : rawName || brand;
        const categoria = simplifyCategory(p.categories || 'Alimentos y Bebidas');
        const imgUrl = p.image_front_url || p.image_url;
        const imageDataUrl = await downloadImageAsDataUrl(imgUrl);

        return {
          found: true,
          source: 'OpenFoodFacts',
          nombre,
          categoria,
          imageDataUrl,
          message: 'Producto encontrado en OpenFoodFacts.',
        };
      }
    }
  } catch {
    // Sin conexión o código inexistente
  }

  return {
    found: false,
    source: 'Sin resultados',
    nombre: '',
    categoria: 'General',
    imageDataUrl: null,
    message: 'No encontrado en internet, ingrésalo manualmente.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  const setNoStoreHeaders = (res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  };
  app.use('/mobile-scanner', (_req, res, next) => {
    setNoStoreHeaders(res);
    next();
  });
  app.use((req, res, next) => {
    if (req.path === '/' || req.path === '/index.html') {
      setNoStoreHeaders(res);
    }
    next();
  });
  app.use('/api/scanner', createScannerRouter());

  // Endpoint cascada UPCitemdb -> OpenFoodFacts + descarga local de imagen
  app.get('/api/barcode-lookup/:code', async (req, res) => {
    const code = req.params.code || '';
    if (!code.trim()) {
      res.status(400).json({ found: false, message: 'Código inválido' });
      return;
    }
    const result = await lookupBarcodeCascade(code);
    res.json(result);
  });

  // Listar archivos del proyecto .NET 8 WPF
  app.get('/api/wpf-project/files', (_req, res) => {
    const files = collectWpfFiles(WPF_ROOT, WPF_ROOT)
      .filter((f) => !f.isBinary)
      .map(({ path: filePath, content, size }) => ({ path: filePath, content, size }));
    res.json({ files });
  });

  // Descargar solución completa .NET 8 WPF en .zip
  app.get('/api/wpf-project/download', async (_req, res) => {
    try {
      const files = collectWpfFiles(WPF_ROOT, WPF_ROOT);
      const zip = new JSZip();
      for (const file of files) {
        zip.file(file.path, file.buffer);
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="StockProWindows-NET8-WPF.zip"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: 'No se pudo empaquetar la solución .NET 8.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StockPro Windows server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
