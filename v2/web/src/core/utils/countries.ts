// The same file is used in v2/api/src/common/utils and v2/web/src/core/utils; a test in the web project compares them.

export interface Country {
  /** Two letters (ISO 3166). */
  code: string;
  /** Calling code without "+". */
  dial: string;
  /** Time zone of the capital, or of most people. */
  timezone: string;
  /** Middle of the country, for the map. */
  lat: number;
  lng: number;
  name: string;
}

const table = `
EG 20 Africa/Cairo 26.8 30.8 مصر
SA 966 Asia/Riyadh 24.0 45.0 السعودية
AE 971 Asia/Dubai 24.0 54.0 الإمارات
KW 965 Asia/Kuwait 29.3 47.6 الكويت
QA 974 Asia/Qatar 25.3 51.2 قطر
BH 973 Asia/Bahrain 26.0 50.5 البحرين
OM 968 Asia/Muscat 21.0 57.0 عُمان
JO 962 Asia/Amman 31.2 36.5 الأردن
LB 961 Asia/Beirut 33.9 35.9 لبنان
SY 963 Asia/Damascus 35.0 38.5 سوريا
IQ 964 Asia/Baghdad 33.2 43.7 العراق
PS 970 Asia/Gaza 31.9 35.2 فلسطين
YE 967 Asia/Aden 15.6 48.0 اليمن
SD 249 Africa/Khartoum 15.6 30.2 السودان
LY 218 Africa/Tripoli 27.0 17.0 ليبيا
TN 216 Africa/Tunis 34.0 9.6 تونس
DZ 213 Africa/Algiers 28.0 2.6 الجزائر
MA 212 Africa/Casablanca 31.8 -7.1 المغرب
MR 222 Africa/Nouakchott 20.3 -10.3 موريتانيا
SO 252 Africa/Mogadishu 5.2 46.2 الصومال
DJ 253 Africa/Djibouti 11.7 42.6 جيبوتي
KM 269 Indian/Comoro -11.7 43.3 جزر القمر
TR 90 Europe/Istanbul 39.0 35.2 تركيا
IR 98 Asia/Tehran 32.4 53.7 إيران
PK 92 Asia/Karachi 30.4 69.3 باكستان
AF 93 Asia/Kabul 33.9 67.7 أفغانستان
IN 91 Asia/Kolkata 22.0 79.0 الهند
BD 880 Asia/Dhaka 23.7 90.4 بنغلاديش
LK 94 Asia/Colombo 7.9 80.8 سريلانكا
NP 977 Asia/Kathmandu 28.4 84.1 نيبال
MV 960 Indian/Maldives 3.2 73.2 المالديف
ID 62 Asia/Jakarta -2.5 118.0 إندونيسيا
MY 60 Asia/Kuala_Lumpur 4.2 102.0 ماليزيا
SG 65 Asia/Singapore 1.35 103.8 سنغافورة
PH 63 Asia/Manila 12.9 121.8 الفلبين
TH 66 Asia/Bangkok 15.9 101.0 تايلاند
VN 84 Asia/Ho_Chi_Minh 16.0 107.8 فيتنام
CN 86 Asia/Shanghai 35.9 104.2 الصين
HK 852 Asia/Hong_Kong 22.3 114.2 هونغ_كونغ
JP 81 Asia/Tokyo 36.2 138.3 اليابان
KR 82 Asia/Seoul 36.5 127.9 كوريا_الجنوبية
KZ 77 Asia/Almaty 48.0 67.0 كازاخستان
UZ 998 Asia/Tashkent 41.4 64.6 أوزبكستان
AZ 994 Asia/Baku 40.1 47.6 أذربيجان
AM 374 Asia/Yerevan 40.1 45.0 أرمينيا
GE 995 Asia/Tbilisi 42.3 43.4 جورجيا
RU 7 Europe/Moscow 61.5 95.0 روسيا
UA 380 Europe/Kyiv 48.4 31.2 أوكرانيا
BY 375 Europe/Minsk 53.7 28.0 بيلاروسيا
MD 373 Europe/Chisinau 47.4 28.4 مولدوفا
GB 44 Europe/London 54.0 -2.0 المملكة_المتحدة
IE 353 Europe/Dublin 53.4 -8.2 أيرلندا
FR 33 Europe/Paris 46.6 2.4 فرنسا
DE 49 Europe/Berlin 51.2 10.4 ألمانيا
IT 39 Europe/Rome 42.8 12.6 إيطاليا
ES 34 Europe/Madrid 40.2 -3.7 إسبانيا
PT 351 Europe/Lisbon 39.6 -8.0 البرتغال
NL 31 Europe/Amsterdam 52.2 5.3 هولندا
BE 32 Europe/Brussels 50.6 4.7 بلجيكا
LU 352 Europe/Luxembourg 49.8 6.1 لوكسمبورغ
CH 41 Europe/Zurich 46.8 8.2 سويسرا
AT 43 Europe/Vienna 47.6 14.1 النمسا
SE 46 Europe/Stockholm 62.0 15.0 السويد
NO 47 Europe/Oslo 61.5 9.0 النرويج
DK 45 Europe/Copenhagen 56.0 9.5 الدنمارك
FI 358 Europe/Helsinki 64.0 26.0 فنلندا
IS 354 Atlantic/Reykjavik 65.0 -18.6 آيسلندا
PL 48 Europe/Warsaw 52.1 19.4 بولندا
CZ 420 Europe/Prague 49.8 15.5 التشيك
SK 421 Europe/Bratislava 48.7 19.7 سلوفاكيا
HU 36 Europe/Budapest 47.2 19.5 المجر
RO 40 Europe/Bucharest 45.9 25.0 رومانيا
BG 359 Europe/Sofia 42.7 25.5 بلغاريا
GR 30 Europe/Athens 39.1 22.9 اليونان
CY 357 Asia/Nicosia 35.1 33.4 قبرص
MT 356 Europe/Malta 35.9 14.4 مالطا
RS 381 Europe/Belgrade 44.0 20.9 صربيا
HR 385 Europe/Zagreb 45.1 15.5 كرواتيا
SI 386 Europe/Ljubljana 46.1 14.8 سلوفينيا
BA 387 Europe/Sarajevo 44.2 17.8 البوسنة_والهرسك
AL 355 Europe/Tirane 41.1 20.1 ألبانيا
MK 389 Europe/Skopje 41.6 21.7 مقدونيا_الشمالية
ME 382 Europe/Podgorica 42.8 19.2 الجبل_الأسود
XK 383 Europe/Belgrade 42.6 20.9 كوسوفو
LT 370 Europe/Vilnius 55.3 23.9 ليتوانيا
LV 371 Europe/Riga 56.9 24.9 لاتفيا
EE 372 Europe/Tallinn 58.7 25.5 إستونيا
US 1 America/New_York 39.8 -98.6 الولايات_المتحدة
CA 1 America/Toronto 56.1 -106.3 كندا
MX 52 America/Mexico_City 23.6 -102.6 المكسيك
BR 55 America/Sao_Paulo -10.8 -52.9 البرازيل
AR 54 America/Argentina/Buenos_Aires -35.4 -65.2 الأرجنتين
CL 56 America/Santiago -35.7 -71.5 تشيلي
CO 57 America/Bogota 4.1 -73.1 كولومبيا
PE 51 America/Lima -9.2 -75.0 بيرو
VE 58 America/Caracas 7.1 -66.2 فنزويلا
EC 593 America/Guayaquil -1.4 -78.8 الإكوادور
AU 61 Australia/Sydney -25.3 133.8 أستراليا
NZ 64 Pacific/Auckland -41.5 172.8 نيوزيلندا
ZA 27 Africa/Johannesburg -29.0 25.1 جنوب_أفريقيا
NG 234 Africa/Lagos 9.1 8.7 نيجيريا
GH 233 Africa/Accra 7.9 -1.2 غانا
KE 254 Africa/Nairobi 0.2 37.9 كينيا
ET 251 Africa/Addis_Ababa 9.1 40.5 إثيوبيا
ER 291 Africa/Asmara 15.4 38.8 إريتريا
UG 256 Africa/Kampala 1.3 32.3 أوغندا
TZ 255 Africa/Dar_es_Salaam -6.4 34.9 تنزانيا
RW 250 Africa/Kigali -1.9 29.9 رواندا
SS 211 Africa/Juba 7.3 30.3 جنوب_السودان
TD 235 Africa/Ndjamena 15.5 18.7 تشاد
NE 227 Africa/Niamey 17.6 8.1 النيجر
ML 223 Africa/Bamako 17.6 -4.0 مالي
SN 221 Africa/Dakar 14.5 -14.5 السنغال
CI 225 Africa/Abidjan 7.5 -5.5 ساحل_العاج
CM 237 Africa/Douala 5.7 12.7 الكاميرون
`;

export const COUNTRIES: Country[] = table.trim().split('\n').map((line) => {
  const [code, dial, timezone, lat, lng, name] = line.split(' ');
  return { code, dial, timezone, lat: Number(lat), lng: Number(lng), name: name.replaceAll('_', ' ') };
});

/** Longer calling codes first, so that "20" does not take the numbers of "249". */
const byDial = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);
const englishNames = new Intl.DisplayNames(['en'], { type: 'region' });
const key = (text: string) =>
  text.trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/[\u064B-\u0652]/g, '').replace(/ة/g, 'ه').replace(/^ال/, '');
const otherNames: Record<string, string> = {
  usa: 'US', uk: 'GB', uae: 'AE', ksa: 'SA', امريكا: 'US', بريطانيا: 'GB', انجلترا: 'GB', 'المملكه العربيه السعوديه': 'SA', 'مملكه العربيه السعوديه': 'SA',
  'امارات العربيه المتحده': 'AE',
};

export const englishName = (country: Country): string => englishNames.of(country.code) ?? country.code;

/** A country by its code or by its name in Arabic or English. */
export function findCountry(text?: string | null): Country | undefined {
  if (!text?.trim()) return undefined;
  const wanted = key(text);
  const code = otherNames[wanted] ?? wanted.toUpperCase();
  return (
    COUNTRIES.find((country) => country.code === code) ??
    COUNTRIES.find((country) => key(country.name) === wanted || key(englishName(country)) === wanted)
  );
}

export const countryName = (code?: string | null): string => findCountry(code)?.name ?? code ?? '';

/** Digits of a number as typed, with Arabic digits turned into Latin ones. */
export const phoneDigits = (phone?: string | null): string =>
  (phone ?? '')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');

/** The country of an international number. A number in North America counts as one of the United States. */
export function countryOfPhone(phone?: string | null): Country | undefined {
  const digits = phoneDigits(phone).replace(/^00/, '');
  return digits.length < 8 ? undefined : byDial.find(({ dial }) => digits.startsWith(dial));
}

/**
 * A number with "+" and its country code. One without them is a number of `home`:
 * "01001234567" and "1001234567" become "+201001234567" for Egypt.
 */
export function internationalPhone(phone: string, home?: string | null): string {
  const digits = phoneDigits(phone);
  if (phone.trim().startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  const dial = findCountry(home)?.dial;
  const local = digits.startsWith('0') || digits.length < 11;
  if (!dial || !local || digits.length < 7) return `+${digits}`;
  return `+${dial}${digits.replace(/^0/, '')}`;
}
