/** Client + server helpers for the public store (no secrets here). */

export const STORE_CATEGORIES: [string, string][] = [
  ['all', 'الكل'],
  ['kids', 'الأطفال'],
  ['home', 'الدار والعناية'],
  ['car', 'السيارة'],
  ['shoes', 'الأحذية'],
  ['other', 'منتجات أخرى'],
];

export const WILAYAS_AR = ['أدرار','الشلف','الأغواط','أم البواقي','باتنة','بجاية','بسكرة','بشار','البليدة','البويرة','تمنراست','تبسة','تلمسان','تيارت','تيزي وزو','الجزائر','الجلفة','جيجل','سطيف','سعيدة','سكيكدة','سيدي بلعباس','عنابة','قالمة','قسنطينة','المدية','مستغانم','المسيلة','معسكر','ورقلة','وهران','البيض','إليزي','برج بوعريريج','بومرداس','الطارف','تندوف','تيسمسيلت','الوادي','خنشلة','سوق أهراس','تيبازة','ميلة','عين الدفلى','النعامة','عين تموشنت','غرداية','غليزان','تيميمون','برج باجي مختار','أولاد جلال','بني عباس','عين صالح','عين قزام','تقرت','جانت','المغير','المنيعة'];
export const WILAYAS_FR = ['Adrar','Chlef','Laghouat','Oum El Bouaghi','Batna','Béjaïa','Biskra','Béchar','Blida','Bouira','Tamanrasset','Tébessa','Tlemcen','Tiaret','Tizi Ouzou','Alger','Djelfa','Jijel','Sétif','Saïda','Skikda','Sidi Bel Abbès','Annaba','Guelma','Constantine','Médéa','Mostaganem',"M'Sila",'Mascara','Ouargla','Oran','El Bayadh','Illizi','Bordj Bou Arreridj','Boumerdès','El Tarf','Tindouf','Tissemsilt','El Oued','Khenchela','Souk Ahras','Tipaza','Mila','Aïn Defla','Naâma','Aïn Témouchent','Ghardaïa','Relizane','Timimoun','Bordj Badji Mokhtar','Ouled Djellal','Béni Abbès','In Salah','In Guezzam','Touggourt','Djanet',"El M'Ghair",'El Meniaa'];

/** Wrapped in LTR isolates so "5 600 DA" never reads backwards inside Arabic text. */
export const dzd = (n: number) => `\u2066${Math.round(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} DA\u2069`;

/** Images go through a free resizing proxy (webp, right width); the original URL is the fallback. */
export const imgUrl = (u: string, w: number) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=${w}&output=webp&q=62`;

export function normalizePhone(v: string): string {
  let d = (v || '').replace(/\D/g, '');
  if (d.startsWith('00213')) d = d.slice(5);
  if (d.startsWith('213')) d = d.slice(3);
  if (d.length === 9 && /^[567]/.test(d)) d = `0${d}`;
  return d;
}
export const validPhone = (d: string) => /^0[567]\d{8}$/.test(d);

/** Same arithmetic as store_place_order (display only — the server recomputes). */
export function orderSubtotal(price: number, offers: { qty: number; price: number }[], offer: number, qty: number) {
  const o = offer > 0 ? offers[offer - 1] : undefined;
  if (o) return { units: o.qty, amount: o.price };
  return { units: qty, amount: price * qty };
}
