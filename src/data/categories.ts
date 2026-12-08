export interface CategoryGroup {
  grupo: string;
  items: string[];
}

export const GRUPOS_CATEGORIAS: CategoryGroup[] = [
  {
    grupo: 'Vasos y Copas',
    items: [
      'Vasos Desechables',
      'Vasos Térmicos y Café',
      'Vasos PET, Copas y Shots',
    ],
  },
  {
    grupo: 'Platos y Charolas',
    items: [
      'Platos Desechables',
      'Platos Hondos y Pozoleros',
      'Charolas y Biodegradables',
    ],
  },
  {
    grupo: 'Cubiertos y Popotes',
    items: [
      'Cubiertos y Popotes',
      'Palillos, Brochetas y Agitadores',
    ],
  },
  {
    grupo: 'Contenedores, Domos y Salseros',
    items: [
      'Contenedores Bisagra (Unicel / Plástico)',
      'Contenedores Herméticos y Domos',
      'Salseros y Aderezos',
      'Moldes y Charolas de Aluminio',
    ],
  },
  {
    grupo: 'Bolsas y Empaque',
    items: [
      'Bolsas Camiseta y en Rollo',
      'Bolsas para Basura',
      'Bolsas Celofán, Kraft y Dulceros',
    ],
  },
  {
    grupo: 'Aluminio, Encerado y Película',
    items: [
      'Papel Aluminio',
      'Papel Encerado y Antigrasa',
      'Vitafilm y Playo Adherible',
    ],
  },
  {
    grupo: 'Servilletas y Papel Higiénico',
    items: [
      'Servilletas Taqueras y Económicas',
      'Servilletas de Mesa y Banquete',
      'Servitoallas y Papel Higiénico',
    ],
  },
  {
    grupo: 'Artículos para Fiestas y Repostería',
    items: [
      'Manteles y Cubremanteles',
      'Globos y Decoración de Fiestas',
      'Velas, Piñatas y Cotillón',
      'Repostería y Bases para Pastel',
    ],
  },
  {
    grupo: 'Otros',
    items: ['Abarrotes y General'],
  },
];

export const TODAS_LAS_CATEGORIAS: string[] = GRUPOS_CATEGORIAS.flatMap((g) => g.items);

export function mapInternetCategory(raw?: string): string {
  if (!raw) return 'Abarrotes y General';
  const lower = raw.toLowerCase();

  if (lower.includes('cup') || lower.includes('vaso') || lower.includes('tumbler'))
    return 'Vasos Desechables';
  if (lower.includes('plate') || lower.includes('plato'))
    return 'Platos Desechables';
  if (
    lower.includes('cutlery') ||
    lower.includes('fork') ||
    lower.includes('spoon') ||
    lower.includes('straw') ||
    lower.includes('cubierto')
  )
    return 'Cubiertos y Popotes';
  if (lower.includes('foil') || lower.includes('aluminio'))
    return 'Papel Aluminio';
  if (lower.includes('wax') || lower.includes('parchment') || lower.includes('encerado'))
    return 'Papel Encerado y Antigrasa';
  if (lower.includes('wrap') || lower.includes('cling') || lower.includes('film'))
    return 'Vitafilm y Playo Adherible';
  if (lower.includes('napkin') || lower.includes('servilleta'))
    return 'Servilletas de Mesa y Banquete';
  if (lower.includes('towel') || lower.includes('tissue') || lower.includes('toilet'))
    return 'Servitoallas y Papel Higiénico';
  if (lower.includes('trash') || lower.includes('garbage'))
    return 'Bolsas para Basura';
  if (lower.includes('bag') || lower.includes('bolsa'))
    return 'Bolsas Camiseta y en Rollo';
  if (lower.includes('container') || lower.includes('box') || lower.includes('clamshell'))
    return 'Contenedores Herméticos y Domos';
  if (
    lower.includes('balloon') ||
    lower.includes('party') ||
    lower.includes('fiesta') ||
    lower.includes('decor')
  )
    return 'Globos y Decoración de Fiestas';
  if (lower.includes('candle') || lower.includes('vela') || lower.includes('piñata'))
    return 'Velas, Piñatas y Cotillón';
  if (lower.includes('tablecloth') || lower.includes('mantel'))
    return 'Manteles y Cubremanteles';
  if (lower.includes('baking') || lower.includes('cake') || lower.includes('repost'))
    return 'Repostería y Bases para Pastel';

  return 'Abarrotes y General';
}
