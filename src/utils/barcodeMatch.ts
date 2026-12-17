export function normalizeBarcodeForLookup(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\r' && ch !== '\n' && ch !== '\t' && raw.charCodeAt(i) >= 32) {
      out += ch;
    }
  }
  return out.trim();
}

/**
 * Validates standard GTIN/EAN/UPC check digits (EAN-8, UPC-A 12, EAN-13, GTIN-14).
 * Returns true for non-GTIN lengths/alphanumeric codes (e.g. Code 128, Code 39, QR).
 */
export function isValidGtinCheckDigit(code: string): boolean {
  if (!/^\d+$/.test(code)) return true;
  if (![8, 12, 13, 14].includes(code.length)) return true;

  const digits = code.split('').map((d) => Number(d));
  const checkDigit = digits[digits.length - 1];
  let sum = 0;
  // Standard GS1 weighting from right to left (excluding check digit): 3, 1, 3, 1, ...
  for (let i = digits.length - 2, pos = 0; i >= 0; i -= 1, pos += 1) {
    sum += digits[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === checkDigit;
}

/**
 * Generates ordered equivalent barcode candidates to handle real-world
 * UPC-A (12) <-> EAN-13 (0+12) <-> GTIN-14 (0+13 / 00+12) differences
 * between phone cameras (ZXing / BarcodeDetector) and USB laser scanners.
 */
export function getEquivalentBarcodeCandidates(rawCode: string): string[] {
  const clean = normalizeBarcodeForLookup(rawCode);
  if (!clean) return [];

  const candidates: string[] = [clean];
  const pushUnique = (val: string) => {
    if (val && !candidates.includes(val)) {
      candidates.push(val);
    }
  };

  // Compact whitespace variant if accidental spaces were read
  const noSpaces = clean.replace(/\s+/g, '');
  if (noSpaces !== clean) {
    pushUnique(noSpaces);
  }

  if (/^\d+$/.test(noSpaces)) {
    // 13-digit EAN-13 starting with '0' is equivalent to 12-digit UPC-A
    if (noSpaces.length === 13 && noSpaces.startsWith('0')) {
      pushUnique(noSpaces.slice(1));
    }
    // 12-digit UPC-A is equivalent to 13-digit EAN-13 with leading '0'
    if (noSpaces.length === 12) {
      pushUnique(`0${noSpaces}`);
    }
    // 14-digit GTIN-14 starting with '0' / '00'
    if (noSpaces.length === 14 && noSpaces.startsWith('0')) {
      pushUnique(noSpaces.slice(1));
      if (noSpaces.startsWith('00')) {
        pushUnique(noSpaces.slice(2));
      }
    }
  }

  return candidates;
}

/**
 * Finds a registered product by barcode with strict priority:
 * 1. Exact case-insensitive normalized match (preserves leading zeros when distinct products exist)
 * 2. Equivalent UPC-A / EAN-13 / GTIN-14 match
 * 3. Unique numeric leading-zero-stripped fallback (only when length >= 6 and exactly 1 item matches)
 */
export function findByEquivalentBarcode<T>(
  items: readonly T[],
  getBarcode: (item: T) => string,
  rawCode: string
): T | undefined {
  const candidates = getEquivalentBarcodeCandidates(rawCode);
  if (candidates.length === 0) return undefined;

  // 1 & 2: Check candidates in strict priority order (exact match first)
  for (const cand of candidates) {
    const lowerCand = cand.toLowerCase();
    const match = items.find((item) => normalizeBarcodeForLookup(getBarcode(item)).toLowerCase() === lowerCand);
    if (match) return match;
  }

  // 3: Numeric leading-zero fallback ONLY if unambiguous (1 match) and >= 6 digits
  const numericOnly = candidates[0].replace(/\s+/g, '');
  if (/^\d{6,}$/.test(numericOnly)) {
    const stripped = numericOnly.replace(/^0+/, '');
    if (stripped.length >= 6) {
      const strippedMatches = items.filter((item) => {
        const itemCode = normalizeBarcodeForLookup(getBarcode(item)).replace(/\s+/g, '');
        return /^\d{6,}$/.test(itemCode) && itemCode.replace(/^0+/, '') === stripped;
      });
      if (strippedMatches.length === 1) {
        return strippedMatches[0];
      }
    }
  }

  return undefined;
}

/**
 * Finds a catalog entry in a Map<lowerCaseBarcode, T> using the same
 * priority order (exact -> UPC-A/EAN-13/GTIN-14 -> unique stripped numeric).
 */
export function lookupInBarcodeMap<T>(
  map: ReadonlyMap<string, T>,
  rawCode: string
): T | undefined {
  const candidates = getEquivalentBarcodeCandidates(rawCode);
  if (candidates.length === 0) return undefined;

  for (const cand of candidates) {
    const hit = map.get(cand.toLowerCase());
    if (hit !== undefined) return hit;
  }

  const numericOnly = candidates[0].replace(/\s+/g, '');
  if (/^\d{6,}$/.test(numericOnly)) {
    const stripped = numericOnly.replace(/^0+/, '');
    if (stripped.length >= 6) {
      let matchedVal: T | undefined;
      let matchCount = 0;
      for (const [key, val] of map.entries()) {
        const cleanKey = key.replace(/\s+/g, '');
        if (/^\d{6,}$/.test(cleanKey) && cleanKey.replace(/^0+/, '') === stripped) {
          matchedVal = val;
          matchCount += 1;
          if (matchCount > 1) return undefined;
        }
      }
      if (matchCount === 1) return matchedVal;
    }
  }

  return undefined;
}

export interface CameraConsensusOptions {
  requiredFrames?: number;
  windowMs?: number;
  cooldownMs?: number;
}

export interface CameraConsensusFilter {
  /**
   * Feeds a live camera decode frame. Returns the confirmed clean code ONLY
   * when the decode passes GTIN checksum validation and reaches multi-frame
   * consensus within `windowMs`, preventing single-frame blurry misreads.
   */
  feed: (rawCode: string, format?: string, nowMs?: number) => string | null;
  reset: () => void;
}

function isGtinFormatName(format?: string): boolean {
  if (!format) return false;
  const f = format.toUpperCase();
  return (
    f.includes('EAN_13') ||
    f.includes('EAN-13') ||
    f === '13' ||
    f === '8' ||
    f.includes('EAN_8') ||
    f.includes('EAN-8') ||
    f.includes('UPC_A') ||
    f.includes('UPC-A') ||
    f === '14'
  );
}

export function createCameraConsensusFilter(
  options: CameraConsensusOptions = {}
): CameraConsensusFilter {
  const requiredFrames = Math.max(1, options.requiredFrames ?? 2);
  const windowMs = options.windowMs ?? 750;
  const cooldownMs = options.cooldownMs ?? 1200;

  let candidateCode = '';
  let candidateCount = 0;
  let candidateLastAt = 0;
  let lastAcceptedCode = '';
  let lastAcceptedAt = 0;

  return {
    feed(rawCode: string, format?: string, nowMs: number = Date.now()): string | null {
      const clean = normalizeBarcodeForLookup(rawCode);
      if (clean.length < 3) return null;

      // Reject corrupt 1D GTIN decodes whose check digit does not verify
      if (
        (isGtinFormatName(format) || (/^\d+$/.test(clean) && [8, 12, 13, 14].includes(clean.length))) &&
        !isValidGtinCheckDigit(clean)
      ) {
        return null;
      }

      if (clean === candidateCode && nowMs - candidateLastAt <= windowMs) {
        candidateCount += 1;
      } else {
        candidateCode = clean;
        candidateCount = 1;
      }
      candidateLastAt = nowMs;

      if (candidateCount < requiredFrames) {
        return null;
      }

      // Confirmed by consensus; apply cooldown so holding the camera steady doesn't double-fire
      if (clean === lastAcceptedCode && nowMs - lastAcceptedAt < cooldownMs) {
        return null;
      }

      lastAcceptedCode = clean;
      lastAcceptedAt = nowMs;
      candidateCount = 0;
      return clean;
    },
    reset() {
      candidateCode = '';
      candidateCount = 0;
      candidateLastAt = 0;
    },
  };
}
