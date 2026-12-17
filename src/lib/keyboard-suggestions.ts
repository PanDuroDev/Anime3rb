/*
 * The words above the phone keyboard's letters, as on the iPhone: what is
 * being typed, and the two likeliest ways to finish it. They come from the
 * words typed since the app was opened, the titles in the person's lists, and
 * a short list of common words. What is typed is never saved or sent.
 */
import { ACCOUNT_CHANGE_EVENT } from "./accounts";
import { capitals, type KeyboardLanguage } from "./keyboard-layouts";
import { readPersonalLibrary } from "./personal-library";

/** Ordinary words first, then those of well-known titles. */
const COMMON: Partial<Record<KeyboardLanguage, string>> = {
  en: "the and you that was for are with his they this have from one had word but not what all were when your can said there use each which she how their will other about out many then them these some her would make like him into time has look two more write see number way could people my than first water been call who now find long down day did get come made may part over new sound take only little work know place year live back give most very after thing our just name good sentence man think say great where help through much before line right too mean old any same tell boy follow came want show also around form three small set put end does another well large must big even such because turn here why ask went men read need land different home move try kind hand picture again change off play spell air away animal house point page letter mother answer found study still learn should world high every near add food between own below country plant last school father keep tree never start city earth eye light thought head under story saw left few while along might close something seem next hard open example begin life always those both paper together got group often run important until children side feet car mile night walk white sea began grow took river four carry state once book hear stop without second later miss idea enough eat face watch far really almost let above girl sometimes mountain cut young talk soon list song being leave family hello thanks please tomorrow today yesterday morning evening love friend music movie movies film films series season seasons episode episodes anime manga trailer subtitle subtitles dubbed english arabic japanese korean turkish action adventure comedy drama fantasy horror romance mystery thriller sports supernatural magic demon slayer attack titan piece naruto shippuden bleach dragon ball hunter jujutsu kaisen academia hero death note fullmetal alchemist brotherhood tokyo ghoul revengers spy chainsaw haikyuu black clover blue lock solo leveling frieren vinland saga sword online monster evangelion cowboy bebop steins gate code geass gintama fairy tail punch mob psycho reincarnated slime overlord konosuba shield promised neverland parasyte violet evergarden your april weathering spirited howl castle princess mononoke totoro detective conan inazuma captain tsubasa pokemon digimon doraemon sailor moon kingdom baki berserk dandadan kaiju oshi apothecary diaries ranma game thrones breaking better walking dead stranger things dark knight interstellar inception batman superman spider avengers marvel star wars harry potter rings hobbit matrix godfather fight club joker gladiator titanic avatar",
  ar: "في من على إلى عن مع هذا هذه ذلك التي الذي ما لا هل كيف متى أين لماذا كان كانت يكون هو هي أنا أنت نحن هم كل بعض بعد قبل بين تحت فوق عند حتى إذا لكن أو ثم قد لم لن ليس أيضا فقط جدا الآن اليوم أمس غدا صباح مساء الخير السلام عليكم شكرا مرحبا أهلا نعم الله الحمد إن شاء ماشاء محمد أحمد علي حسن خالد سارة فاطمة مريم بيت مدرسة جامعة عمل وقت يوم شهر سنة ساعة دقيقة أول ثاني ثالث أخير آخر جديد قديم كبير صغير طويل قصير جميل حلو ممتاز أفضل أحسن أكثر أقل كثير قليل أريد أحب أعرف أشوف ابغى ليش مرة شيء ناس أخ أخت أب أم ابن بنت صديق حب حياة قلب عين يد ماء طعام مشاهدة تحميل بحث فيلم أفلام مسلسل مسلسلات حلقة حلقات الحلقة الموسم موسم أنمي كرتون مانجا مترجم مترجمة مدبلج مدبلجة عربي عربية تركي تركية كوري كورية ياباني أجنبي أكشن مغامرات كوميدي دراما رعب رومانسي خيال علمي غموض رياضة تاريخي وثائقي أغنية أغاني موسيقى شارة ناروتو شيبودن بليتش ون بيس هجوم العمالقة القناص هنتر دراغون بول كونان المحقق قاتل الشياطين جوجوتسو كايسن أكاديمية بطلي مذكرة الموت الخيميائي طوكيو غول ريفنجرز كلوفر بلو لوك سولو ليفلينق فريرن فينلاند ساغا هايكيو كابتن ماجد سلام دانك بوكيمون ديجيمون عهد الأصدقاء ريمي الهيبة باب الحارة قيامة أرطغرل المؤسس عثمان الحفرة وادي الذئاب بريكنق باد صراع العروش فارس الظلام باتمان سبايدرمان سوبرمان حرب النجوم هاري بوتر سيد الخواتم",
};

const LEARNED_LIMIT = 300;
/** Words typed since the app was opened, the last one first. */
let learned: readonly string[] = [];

const LETTER = /[\p{L}\p{M}'’]/u;
const ARABIC = /[؀-ۿ]/;
const CYRILLIC = /[Ѐ-ӿ]/;

/** The same for every way people write a letter: "أ" and "ا", "é" and "e". */
export function wordKey(word: string): string {
  return word.toLowerCase()
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/[ىی]/g, "ي").replace(/ک/g, "ك").replace(/’/g, "'")
    .normalize("NFD").replace(/\p{M}/gu, "");
}

/** The word that ends where the text does; empty after a space. */
export function wordBefore(text: string): string {
  const letters = Array.from(text);
  let from = letters.length;
  while (from > 0 && LETTER.test(letters[from - 1])) from -= 1;
  return letters.slice(from).join("");
}

export function learnWord(word: string): void {
  if (Array.from(word).length < 3) return;
  const key = wordKey(word);
  learned = [word, ...learned.filter((entry) => wordKey(entry) !== key)].slice(0, LEARNED_LIMIT);
}

export function forgetWords(): void {
  learned = [];
}

/** One profile's words are not offered to the next. Returns a function that stops. */
export function startSuggestions(): () => void {
  window.addEventListener(ACCOUNT_CHANGE_EVENT, forgetWords);
  return () => window.removeEventListener(ACCOUNT_CHANGE_EVENT, forgetWords);
}

/** Whether a word is written in the letters of a language's keys. */
function belongs(word: string, language: KeyboardLanguage): boolean {
  if (language === "ar" || language === "fa" || language === "ur") return ARABIC.test(word);
  if (language === "ru") return CYRILLIC.test(word);
  return !ARABIC.test(word) && !CYRILLIC.test(word);
}

/** Every word that can be suggested, the likeliest first. */
export function knownWords(language: KeyboardLanguage): readonly string[] {
  let titles: string[] = [];
  try {
    titles = readPersonalLibrary().flatMap((record) => record.name.match(/[\p{L}\p{M}'’]{3,}/gu) ?? []);
  } catch {
    // Without the lists there are still the common words.
  }
  return [
    ...[...learned, ...titles].filter((word) => belongs(word, language)),
    ...(COMMON[language]?.split(" ") ?? []),
  ];
}

/** The word in the capitals the person started it with. */
function inStyle(language: KeyboardLanguage, word: string, typed: string): string {
  const [start, ...more] = Array.from(typed);
  if (more.length && typed !== typed.toLowerCase() && typed === typed.toUpperCase()) return capitals(language, word);
  if (start === start.toLowerCase()) return word;
  const [first, ...rest] = Array.from(word);
  return capitals(language, first) + rest.join("");
}

/** Up to two words that finish what was typed. */
export function completions(known: readonly string[], typed: string, language: KeyboardLanguage): string[] {
  const start = wordKey(typed);
  if (!start) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const word of known) {
    const key = wordKey(word);
    if (!key.startsWith(start) || seen.has(key)) continue;
    const styled = inStyle(language, word, typed);
    // A whole word is worth offering only with its right letters, as "أحمد" for "احمد".
    if (styled.toLowerCase() === typed.toLowerCase()) continue;
    seen.add(key);
    found.push(styled);
    if (found.length === 2) break;
  }
  return found;
}
