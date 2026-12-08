import JSZip from 'jszip';
import { MovimientoVenta, Producto } from '../types/inventory';

export interface BackupPayload {
  version: string;
  exportedAt: string;
  productos: Producto[];
  movimientos: MovimientoVenta[];
}

export async function createInventoryBackupZip(
  productos: Producto[],
  movimientos: MovimientoVenta[]
): Promise<void> {
  const zip = new JSZip();
  const payload: BackupPayload = {
    version: '1.0',
    exportedAt: new Date().toISOString(),
    productos,
    movimientos,
  };

  zip.file('inventario.json', JSON.stringify(payload, null, 2));

  const imgFolder = zip.folder('ImagenesProductos');
  if (imgFolder) {
    for (const prod of productos) {
      if (!prod.rutaFoto) continue;
      try {
        if (prod.rutaFoto.startsWith('data:image/')) {
          const [meta, base64] = prod.rutaFoto.split(',');
          const ext = meta.includes('png') ? 'png' : meta.includes('webp') ? 'webp' : 'jpg';
          imgFolder.file(`${prod.codigoBarras}.${ext}`, base64, { base64: true });
        } else {
          const res = await fetch(prod.rutaFoto);
          if (res.ok) {
            const blob = await res.blob();
            imgFolder.file(`${prod.codigoBarras}.jpg`, blob);
          }
        }
      } catch {
        // Omitir imagen inaccesible
      }
    }
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  a.href = url;
  a.download = `StockPro_Respaldo_${stamp}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}
