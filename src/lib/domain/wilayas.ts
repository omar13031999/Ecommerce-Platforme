/**
 * The 58 Algerian wilayas (same list as the `wilayas` table) and a resolver
 * from free text, used by the sheet import so the wilaya comes from what the
 * row says ("El Bayadh", "سعيدة", "16 - Alger") instead of the AI's guess.
 */
export const WILAYAS: readonly [number, string, string, ...string[]][] = [
  [1, 'Adrar', 'أدرار'], [2, 'Chlef', 'الشلف', 'Chlef'], [3, 'Laghouat', 'الأغواط', 'Laghwat'], [4, 'Oum El Bouaghi', 'أم البواقي', 'OEB'],
  [5, 'Batna', 'باتنة'], [6, 'Béjaïa', 'بجاية', 'Bejaia', 'Bgayet', 'Bougie'], [7, 'Biskra', 'بسكرة'], [8, 'Béchar', 'بشار'],
  [9, 'Blida', 'البليدة'], [10, 'Bouira', 'البويرة'], [11, 'Tamanrasset', 'تمنراست', 'Tamanghasset'], [12, 'Tébessa', 'تبسة'],
  [13, 'Tlemcen', 'تلمسان'], [14, 'Tiaret', 'تيارت'], [15, 'Tizi Ouzou', 'تيزي وزو', 'Tizi'], [16, 'Alger', 'الجزائر', 'Algiers', 'Alger Centre', 'الجزائر العاصمة', 'العاصمة'],
  [17, 'Djelfa', 'الجلفة'], [18, 'Jijel', 'جيجل'], [19, 'Sétif', 'سطيف'], [20, 'Saïda', 'سعيدة'],
  [21, 'Skikda', 'سكيكدة'], [22, 'Sidi Bel Abbès', 'سيدي بلعباس', 'SBA', 'سيدي بل عباس'], [23, 'Annaba', 'عنابة'], [24, 'Guelma', 'قالمة'],
  [25, 'Constantine', 'قسنطينة'], [26, 'Médéa', 'المدية'], [27, 'Mostaganem', 'مستغانم'], [28, "M'Sila", 'المسيلة', 'Msila'],
  [29, 'Mascara', 'معسكر'], [30, 'Ouargla', 'ورقلة'], [31, 'Oran', 'وهران'], [32, 'El Bayadh', 'البيض'],
  [33, 'Illizi', 'إليزي'], [34, 'Bordj Bou Arréridj', 'برج بوعريريج', 'BBA'], [35, 'Boumerdès', 'بومرداس'], [36, 'El Tarf', 'الطارف'],
  [37, 'Tindouf', 'تندوف'], [38, 'Tissemsilt', 'تيسمسيلت'], [39, 'El Oued', 'الوادي'], [40, 'Khenchela', 'خنشلة'],
  [41, 'Souk Ahras', 'سوق أهراس'], [42, 'Tipaza', 'تيبازة', 'Tipasa'], [43, 'Mila', 'ميلة'], [44, 'Aïn Defla', 'عين الدفلى'],
  [45, 'Naâma', 'النعامة'], [46, 'Aïn Témouchent', 'عين تموشنت'], [47, 'Ghardaïa', 'غرداية'], [48, 'Relizane', 'غليزان'],
  [49, 'Timimoun', 'تيميمون'], [50, 'Bordj Badji Mokhtar', 'برج باجي مختار'], [51, 'Ouled Djellal', 'أولاد جلال'],
  [52, 'Béni Abbès', 'بني عباس'], [53, 'In Salah', 'عين صالح'], [54, 'In Guezzam', 'عين قزام'], [55, 'Touggourt', 'تقرت'],
  [56, 'Djanet', 'جانت'], [57, "El M'Ghair", 'المغير', 'El Meghaier', 'El Mghaier'], [58, 'El Meniaa', 'المنيعة', 'El Menia'],
];

/** Compact comparison key: lower case, no accents, no spaces/punctuation; Arabic letter variants unified. */
export function placeKey(s: string): string {
  return s.normalize('NFKC').replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A')
    .normalize('NFD').replace(/[\u0300-\u036f\u064B-\u0655\u0640]/g, '').toLowerCase()
    .replace(/^(wilaya de|wilaya|\u0648\u0644\u0627\u064A\u0647)\s*/u, '')
    .replace(/[^a-z0-9\u0600-\u06ff]/g, '');
}

const BY_KEY = new Map<string, number>();
for (const [code, ...names] of WILAYAS) for (const n of names) BY_KEY.set(placeKey(n), code);

export const wilayaName = (code: number) => WILAYAS.find((w) => w[0] === code)?.[1] ?? null;

/**
 * Wilaya code from free text: "16", "16 - Alger", "Alger", "الجزائر", "El Bayadh",
 * "الجزائر - باب الزوار" (name followed by the commune). Null when nothing matches.
 */
export function resolveWilaya(text: string | null | undefined): number | null {
  const raw = (text ?? '').trim();
  if (!raw) return null;
  const num = /^(\d{1,2})(?!\d)/.exec(raw);
  if (num) {
    const n = Number(num[1]);
    return n >= 1 && n <= 58 ? n : null;
  }
  const key = placeKey(raw);
  if (!key) return null;
  const exact = BY_KEY.get(key);
  if (exact) return exact;
  // "Name - commune" / "Name, commune" / "Name commune": longest leading run of whole words that is a wilaya name.
  const head = raw.split(/\s*[-–,/|]\s*/)[0] ?? '';
  const words = head.split(/\s+/).filter(Boolean);
  for (let i = words.length; i >= 1; i--) {
    const code = BY_KEY.get(placeKey(words.slice(0, i).join(' ')));
    if (code) return code;
  }
  return null;
}
