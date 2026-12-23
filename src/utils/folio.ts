import { MovimientoVenta } from '../types/inventory';

/**
 * Formats a positive sale sequence number with 2 leading zeros (e.g. 1 -> "V-001", 10 -> "V-010", 100 -> "V-100").
 */
export function formatFolio(sequenceNumber: number): string {
  const safe = Math.max(1, Math.floor(sequenceNumber));
  return `V-${String(safe).padStart(3, '0')}`;
}

/**
 * Extracts the numeric sequence from a folio string such as "V-001" or "V-00001".
 */
export function parseFolioNumber(folio?: string | null): number | null {
  if (!folio) return null;
  const match = folio.trim().match(/^V-(\d+)$/i);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Computes the next available folio for an effective (non-cancelled) sale.
 * Finds the lowest positive integer not currently assigned to an active sale,
 * so cancelling a registered sale releases its folio to be assigned to the next effective sale.
 */
export function getNextEffectiveFolio(movimientos: MovimientoVenta[]): string {
  const usedNumbers = new Set<number>();
  for (const m of movimientos) {
    const parsed = parseFolioNumber(m.folioVenta);
    if (parsed !== null) {
      usedNumbers.add(parsed);
    }
  }

  let candidate = 1;
  while (usedNumbers.has(candidate)) {
    candidate += 1;
  }
  return formatFolio(candidate);
}
