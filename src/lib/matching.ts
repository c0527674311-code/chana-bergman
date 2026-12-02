import {
  EXPERIENCE_YEARS,
  PROGRAMMING_LANGUAGES,
  REGIONS,
  SENIORITY,
  SPOKEN_LANGUAGES,
  TECHNOLOGIES,
} from "@/lib/data/options";
import { CONCEPTS, CONCEPT_TERMS, EXTRA_TECHNOLOGIES, EXTRA_TERMS } from "@/lib/data/tech-terms";
import {
  asksForExperience,
  yearsFromExperience,
  earliestWorkYear,
  studyStartYear,
  yearsSinceGraduation,
  SECTION_WEIGHT,
  splitCvSections,
  type CvSection,
} from "@/lib/cv-sections";
import type { Candidate, MatchEvidence, MatchResult } from "@/lib/types";

/**
 * Requirement matching — "איתור מיידי של מועמדת מתאימה לפי דרישה".
 *
 * Chana pastes the employer's requirement text exactly as it arrived. We pull
 * the requirements out of it and rank the whole database against them.
 *
 * The extraction is deliberately deterministic (dictionary + alias matching)
 * rather than a model call: it is instant, free, works offline, and — most
 * importantly — is explainable, so every result can state *why* it matched.
 */

/** Aliases so "נודג'יאס", "node js" and "NodeJS" all resolve to "Node.js". */
const ALIASES: Record<string, string> = {
  "node js": "Node.js",
  nodejs: "Node.js",
  node: "Node.js",
  "react native": "React Native",
  reactjs: "React",
  react: "React",
  "next js": "Next.js",
  nextjs: "Next.js",
  "vue js": "Vue",
  vuejs: "Vue",
  angularjs: "Angular",
  "asp net": "ASP.NET",
  aspnet: "ASP.NET",
  "dot net": ".NET",
  dotnet: ".NET",
  "net core": ".NET Core",
  "c sharp": "C#",
  csharp: "C#",
  "cpp": "C++",
  "c plus plus": "C++",
  js: "JavaScript",
  "java script": "JavaScript",
  ts: "TypeScript",
  py: "Python",
  postgres: "PostgreSQL",
  psql: "PostgreSQL",
  mssql: "SQL Server",
  sqlserver: "SQL Server",
  mongo: "MongoDB",
  k8s: "Kubernetes",
  "ci cd": "CI/CD",
  cicd: "CI/CD",
  ml: "Machine Learning",
  ai: "Machine Learning",
  qa: "QA Automation",
  // Hebrew spellings Chana actually receives. The .NET family matters most:
  // it is the stack the seminaries teach, and "דוט נט" matched nothing before.
  "דוט נט": ".NET",
  "דוטנט": ".NET",
  "דוט נט קור": ".NET Core",
  "נט קור": ".NET Core",
  "איי אס פי": "ASP.NET",
  "סי שארפ": "C#",
  "סישארפ": "C#",
  "סיאשארפ": "C#",
  "סי אשארפ": "C#",
  "סי פלוס פלוס": "C++",
  "סיפלוספלוס": "C++",
  "נוד": "Node.js",
  "נוד ג'יאס": "Node.js",
  "טייפסקריפט": "TypeScript",
  "טייפ סקריפט": "TypeScript",
  "ג'אווה סקריפט": "JavaScript",
  "וויו": "Vue",
  "אס קיו אל": "SQL",
  "סיקוול": "SQL",
  "אס קיו אל סרבר": "SQL Server",
  "ריאקט נייטיב": "React Native",
  "נקסט": "Next.js",
  "ג׳נגו": "Django",
  "ג'נגו": "Django",
  "דוקר": "Docker",
  "קוברנטיס": "Kubernetes",
  "יוניטי": "Unity",
  "וורדפרס": "WordPress",
  "אוטומציה": "QA Automation",
  golang: "Go",
  "גולנג": "Go",
  "סקאלה": "Scala",
  "דארט": "Dart",
  "ראסט": "Rust",
  "פי אייץ פי": "PHP",
  "סיי שארפ": "C#",
  es6: "JavaScript",
  vb: "VB.NET",
  "ויזואל בייסיק": "VB.NET",
  shell: "Bash",
  "web api": "REST API",
  webapi: "REST API",
  swagger: "REST API",
  openapi: "REST API",
  restful: "REST API",
  devops: "DevOps",
  "סייבר": "Cyber Security",
  "אנדרואיד": "Android",
  "ריאקט": "React",
  "אנגולר": "Angular",
  "ג׳אווה": "Java",
  "ג'אווה": "Java",
  "ג׳אווהסקריפט": "JavaScript",
  "ג'אווהסקריפט": "JavaScript",
  "פייתון": "Python",
  "נודג׳יאס": "Node.js",
};

const SENIORITY_HINTS: Array<[RegExp, string]> = [
  [/ראש(ת|י)?\s*צוות|team\s*lead|tech\s*lead/i, "ראשת צוות"],
  [/ארכיטקט/i, "ארכיטקטית"],
  [/ג['׳]וניור|junior|מתחיל|ללא\s*ניסיון/i, "ג'וניורית"],
  // "מתמחה" is also the verb "specialises": "מתמחה ב-React" is a skill, not
  // an intern, and used to file every such requirement under מתמחה.
  [/סטודנט|מתמח(?:ה|ות|ים|ת)?(?!\p{L})(?!\s*[-־]?\s*ב)/iu, "מתמחה"],
  [/בכיר|senior|סניור/i, "בכירה"],
  [/מנוס/i, "מנוסה"],
];

/** Canonical form of a vocabulary term, for comparing terms with each other. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[֑-ׇ]/g, "") // strip Hebrew niqqud
    .replace(/[.\-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalise free text before searching it for terms. Same as norm(), except a
 * hyphen between two Latin letters/digits survives: "go-to" stays one token,
 * so the language Go is not read out of it. A hyphen or maqaf next to Hebrew
 * ("ב-React", "ה־SQL") still separates.
 */
function normText(s: string): string {
  return s
    .toLowerCase()
    .replace(/־/g, " ") // maqaf, before the niqqud range swallows it
    .replace(/[֑-ׇ]/g, "")
    .replace(/(?<![a-z0-9])-|-(?![a-z0-9])/g, " ")
    .replace(/[._/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const HEBREW = /[֐-׿]/;

/**
 * Whole-token containment.
 *
 * Subtleties this has to get right:
 *  - `#` and `+` count as part of the token, otherwise the language "C"
 *    matches inside "C#" and "C++" and every C# CV looks like a C CV.
 *  - `&` joins a token too ("R&D" is not the language R), and for one- and
 *    two-letter terms so does a Latin hyphen ("go-to" is not Go, "C-level" is
 *    not C). Longer terms keep matching in compounds like "React-based".
 *  - Hebrew glues one-letter prefixes (ו/ה/ב/כ/ל/מ/ש) onto the next word, up
 *    to two of them, and onto Latin terms as well: "אזור המרכז" must match the
 *    region "מרכז", and "בReact", "וJava", "ולפייתון" must match their skill.
 */
function termPattern(needle: string): RegExp | null {
  const n = norm(needle);
  if (!n) return null;
  const escaped = n
    .split(" ")
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\s-]+");
  const joiners = !HEBREW.test(n) && n.length <= 2 ? "&\\-" : "&";
  // PDF text often arrives with the spaces gone ("מפתחתcobolבבנק"), so a Latin
  // term only needs to be clear of other Latin letters, not of Hebrew ones.
  const edge = HEBREW.test(n) ? `\\p{L}\\p{N}#+${joiners}` : `a-z0-9#+${joiners}`;
  const notBefore = NOT_BEFORE[n] ? `(?!${NOT_BEFORE[n]})` : "";
  return new RegExp(`(?<![${edge}])(?:[הבלמושכ]{1,2})?${escaped}(?![${edge}])${notBefore}`, "giu");
}

/**
 * A term that is the first word of a different skill. "java script" is how a
 * good share of the CVs write JavaScript, and each of them counted as Java.
 */
const NOT_BEFORE: Record<string, string> = {
  java: "[\\s-]*script",
  // Hebrew too: "ג'אווה סקריפט" is JavaScript, and counting it as Java put
  // front-end developers in front of an employer who asked for a Java server.
  "ג'אווה": "[\\s-]*סקריפט",
  "ג׳אווה": "[\\s-]*סקריפט",
  "גאווה": "[\\s-]*סקריפט",
  "ג'אוה": "[\\s-]*סקריפט",
  "ג׳אוה": "[\\s-]*סקריפט",
};

/**
 * `word` is `term` with one letter added, dropped, or two neighbours swapped —
 * "cobole", "pyhton", "פיתון". A changed letter is deliberately not accepted:
 * that is how "reach" becomes React and "string" becomes Spring.
 */
function isTypoOf(word: string, term: string): boolean {
  if (word === term) return false;
  const [short, long] = word.length <= term.length ? [word, term] : [term, word];
  if (long.length - short.length > 1) return false;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  if (long.length === short.length) {
    return (
      i < short.length - 1 &&
      short[i] === long[i + 1] &&
      short[i + 1] === long[i] &&
      short.slice(i + 2) === long.slice(i + 2)
    );
  }
  return short.slice(i) === long.slice(i + 1);
}

function mentions(haystack: string, needle: string): boolean {
  const re = termPattern(needle);
  return re ? re.test(haystack) : false;
}

/**
 * Blank out every occurrence of `needle`, keeping the text length so
 * neighbouring terms still match. Used to let a longer term consume its own
 * text before shorter ones are tested against what is left.
 */
function blankTerm(haystack: string, needle: string): string {
  const re = termPattern(needle);
  if (!re) return haystack;
  return haystack.replace(re, (m) => " ".repeat(m.length));
}

export type ExtractedRequirement = {
  technologies: string[];
  programmingLanguages: string[];
  /**
   * Words from the requirement we have no vocabulary for. They are searched
   * for inside the CVs, so a technology missing from our lists still finds the
   * candidates who wrote it — finding one is a bonus, missing one costs
   * nothing, because the word may be an ordinary word in the sentence.
   */
  unknownTerms: string[];
  /** Spoken languages the requirement asks for ("דוברת אנגלית"). */
  spokenLanguages: string[];
  /** Those of them it wants at native level ("אנגלית שפת אם"). */
  nativeLanguages: string[];
  /** The text asks for hands-on experience ("ניסיון ב-", "מנוסה"), not just knowledge. */
  experienceRequested: boolean;
  /** The text asks for DiversiTech practicum graduates. */
  practicum: boolean;
  seniority: string | null;
  /** Every region the requirement names — "בשרון או במרכז" is both. */
  regions: string[];
  minYears: number | null;
  /** "בין שנתיים לחמש", "עד 3 שנים" — the top of the range she will consider. */
  maxYears: number | null;
  /** "פרקטיקום 2026" — that cohort only. */
  practicumYear: number | null;
  /** "גם קובול וגם ג'אווה" — she means both, not either. */
  requireAll: boolean;
};

/** Hebrew number words written before "שנים"/"שנות". */
const YEAR_WORDS: Record<string, number> = {
  שתי: 2,
  שלוש: 3,
  ארבע: 4,
  חמש: 5,
  שש: 6,
  שבע: 7,
  שמונה: 8,
  תשע: 9,
  עשר: 10,
};

/**
 * Minimum years of experience the text asks for, or null.
 *
 * Every phrasing below is collected and the earliest one in the text wins —
 * "לפחות 5 שנות ניסיון, מתוכן שנתיים בניהול" asks for 5, not 2.
 */
/**
 * The range of experience the requirement will accept.
 *
 * "בין שנתיים לחמש", "עד 3 שנים", "לא מעל 5" — Chana has roles that cannot pay
 * for ten years, so the top of the range matters as much as the bottom.
 */
function extractYearRange(text: string): { min: number | null; max: number | null } {
  const t = text.replace(/[\u0591-\u05C7]/g, "");
  const WORD: Record<string, number> = { שנה: 1, שנתיים: 2, שלוש: 3, שלש: 3, ארבע: 4, חמש: 5, שש: 6, שבע: 7, שמונה: 8, תשע: 9, עשר: 10 };
  const num = (raw: string) => (/^\d/.test(raw) ? Number(raw) : WORD[raw.replace(/^[לבמ]/, "")] ?? NaN);
  const N = "(\\d+(?:\\.\\d+)?|שנה|שנתיים|שלוש|שלש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר)";

  let min: number | null = null;
  let max: number | null = null;

  // "בין שנתיים לחמש", "בין 2 ל-5 שנים"
  const between = new RegExp(`בין\\s*${N}\\s*(?:שנים|שנות ני?סיון)?\\s*(?:ל|לבין|עד)[-\\s]*${N}`, "iu").exec(t);
  if (between) {
    const a = num(between[1]);
    const b = num(between[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      min = Math.min(a, b);
      max = Math.max(a, b);
    }
  }

  // "2-5 שנים", "2 עד 5 שנים"
  if (max == null) {
    const range = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:[-–—]|עד)\s*(\d+(?:\.\d+)?)\s*(?:שנות|שנים|years?)/iu.exec(t);
    if (range) {
      min = Math.min(Number(range[1]), Number(range[2]));
      max = Math.max(Number(range[1]), Number(range[2]));
    }
  }

  // The word first: "שנים 7 עד 10", "שנות ניסיון: 7-10". Not read, the search
  // kept only the ceiling and returned everyone with up to ten years.
  if (max == null) {
    const lead = /(?:שנים|שנות(?:\s*ני?סיון)?|ני?סיון|ותק)(?:\s*של)?\s*:?\s*(\d+(?:\.\d+)?)\s*(?:[-–—]|עד|ל-?)\s*(\d+(?:\.\d+)?)(?![\d.])/iu.exec(t);
    if (lead) {
      min = Math.min(Number(lead[1]), Number(lead[2]));
      max = Math.max(Number(lead[1]), Number(lead[2]));
    }
  }

  // Just the numbers, "7-10": a range with no unit is still a range.
  if (max == null) {
    const bare = /^\s*(\d+(?:\.\d+)?)\s*(?:[-–—]|עד)\s*(\d+(?:\.\d+)?)\s*$/.exec(t);
    if (bare) {
      min = Math.min(Number(bare[1]), Number(bare[2]));
      max = Math.max(Number(bare[1]), Number(bare[2]));
    }
  }

  // "עד 3 שנים", "לא מעל 3 שנים", "מקסימום 4", "לכל היותר 5"
  if (max == null) {
    const upper = new RegExp(`(?:עד|לא\\s*(?:מעל|יותר\\s*מ-?)|מקסימום|לכל\\s*היותר|max(?:imum)?|up\\s*to|under)\\s*:?\\s*${N}\\s*(?:שנות|שנים|years?)?`, "iu").exec(t);
    if (upper && !/עד\s*היום|עד\s*כה/.test(upper[0])) {
      const v = num(upper[1]);
      if (Number.isFinite(v)) max = v;
    }
  }

  // "עד 3 שנים" names one number, and it is the ceiling — not also the floor.
  const floor = extractMinYears(t);
  if (min == null && floor != null && (max == null || floor < max)) min = floor;

  // "שנתיים ניסיון" is a size, not a floor: a ten-year developer is not what
  // she meant. Only an explicit open end ("לפחות", "מעל", "5+", "ומעלה")
  // leaves the top open; otherwise a year or two of slack above the number.
  const openEnded = /לפחות|מינימום|מעל|יותר\s*מ|ומעלה|ויותר|\d\s*\+|\+\s*\d|at\s*least|minimum|\bmin\b|more\s*than|or\s*more/i.test(t);
  if (max == null && min != null && !openEnded) max = min + (min >= 5 ? 2 : 1);
  return { min, max };
}

function extractMinYears(text: string): number | null {
  // Percentages are job scope ("80% משרה"), never experience. Removed first so
  // no pattern below can read the number.
  const t = text
    .replace(/[֑-ׇ]/g, "")
    .replace(/\d+(?:[.,]\d+)?\s*(?:%|אחוז(?:ים)?)/g, " ");

  const hits: Array<{ index: number; years: number }> = [];
  const collect = (re: RegExp, years: (m: RegExpExecArray) => number) => {
    for (const m of t.matchAll(re)) {
      const y = years(m);
      if (Number.isFinite(y) && y <= 50) hits.push({ index: m.index, years: y });
    }
  };

  // "3 שנים", "2+ שנים", "+2 שנים", "לפחות 3 שנים", "3.5 years". A range
  // ("3-5 שנות ניסיון", "3 עד 5 שנים") asks for its lower bound.
  collect(
    /(?<![\d.])(\d+(?:\.\d+)?)(?:\s*(?:[-–—]|עד)\s*\d+(?:\.\d+)?)?\s*\+?\s*(?:שנות|שנים|שנה|שנ['׳]|years?|yrs?)(?!\p{L})/giu,
    (m) => Number(m[1]),
  );
  // "minimum 4" without a unit — but not "לפחות 3 ימים בשבוע".
  collect(
    /(?:לפחות|מינימום|(?<!\p{L})(?:minimum|min|at\s+least))\s*:?\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:חודש|ימ|יום|שעות|שעה|עובד|months?|days?|hours?))/giu,
    (m) => Number(m[1]),
  );
  collect(/(?<!\p{L})חצי\s*שנ(?:ה|ת)(?!\p{L})/gu, () => 0.5);
  // "שנתיים", "משנתיים" (than two years) — but not "לשנתיים" (for two years).
  collect(/(?<!\p{L})[ובכמ]?שנתיים(?!\p{L})/gu, () => 2);
  collect(
    /(?<!\p{L})(שתי|שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר)\s+שנ(?:ות|ים)(?!\p{L})/gu,
    (m) => YEAR_WORDS[m[1]],
  );
  // A single year needs context — "שנה" alone is also "השנה", "שנה א'".
  collect(
    /(?<!\p{L})(?:(?:לפחות|מינימום|מעל|יותר\s*מ-?|ני?סיון\s+של)\s*)שנ(?:ה|ת)(?:\s+אחת)?(?!\p{L})/gu,
    () => 1,
  );
  collect(/(?<!\p{L})[ובכ]?שנ(?:ה|ת)(?:\s+אחת)?\s+(?:ני?סיון|לפחות)(?!\p{L})/gu, () => 1);

  if (!hits.length) return null;
  return hits.reduce((first, h) => (h.index < first.index ? h : first)).years;
}

const isTechnology = (canonical: string): boolean =>
  (TECHNOLOGIES as readonly string[]).includes(canonical) ||
  EXTRA_TECHNOLOGIES.includes(canonical) ||
  CONCEPT_TERMS.includes(canonical);

/** Pull structured requirements out of a free-text job description. */
export function extractRequirement(text: string): ExtractedRequirement {
  const h = normText(text);

  const technologies: string[] = [];
  const programmingLanguages: string[] = [];

  // One longest-first pass over the vocabulary and the aliases together, each
  // match consuming the span it matched. Without the consumption step "SQL
  // Server" also reported a bare "SQL" — the word boundary falls on the space —
  // so every candidate who actually had SQL Server was listed as *missing* SQL
  // and scored down for it. Longest-first also means an alias can never shadow
  // a more specific real term.
  const vocabulary: { needle: string; canonical: string }[] = [
    ...TECHNOLOGIES.map((t) => ({ needle: t, canonical: t })),
    ...PROGRAMMING_LANGUAGES.map((l) => ({ needle: l, canonical: l })),
    // Stacks the form's dropdowns don't offer, so they exist only in CV text.
    ...EXTRA_TERMS.flatMap(({ term, aliases }) => [
      { needle: term, canonical: term },
      ...(aliases ?? []).map((needle) => ({ needle, canonical: term })),
    ]),
    // Ideas rather than products ("צד שרת", "ניהול גרסאות"): see CONCEPTS.
    ...CONCEPTS.flatMap(({ term, phrases }) => [
      { needle: term, canonical: term },
      ...phrases.map((needle) => ({ needle, canonical: term })),
    ]),
    ...Object.entries(ALIASES).map(([needle, canonical]) => ({ needle, canonical })),
  ].sort((a, b) => norm(b.needle).length - norm(a.needle).length);

  let unconsumed = h;
  for (const { needle, canonical } of vocabulary) {
    if (!mentions(unconsumed, needle)) continue;
    unconsumed = blankTerm(unconsumed, needle);
    if (isTechnology(canonical)) {
      if (!technologies.includes(canonical)) technologies.push(canonical);
    } else if (!programmingLanguages.includes(canonical)) {
      programmingLanguages.push(canonical);
    }
  }

  // What is left may be a skill with a slip of the keyboard: "cobole" found
  // nobody, though twenty-five CVs say COBOL.
  for (const word of unconsumed.split(/[\s,.;:()[\]{}"'`|/\\]+/)) {
    const forms = [word, word.replace(HEBREW_PREFIX, "")].filter((f) => f.length >= 5 && !STOPWORDS.has(f));
    const hit = vocabulary.find(({ needle }) => {
      const n = norm(needle);
      return n.length >= 5 && !n.includes(" ") && forms.some((f) => isTypoOf(f, n));
    });
    if (!hit) continue;
    unconsumed = unconsumed.replace(word, " ".repeat(word.length));
    const isTech = isTechnology(hit.canonical);
    const list = isTech ? technologies : programmingLanguages;
    if (!list.includes(hit.canonical)) list.push(hit.canonical);
  }

  let seniority: string | null = null;
  for (const [re, value] of SENIORITY_HINTS) {
    if (re.test(text)) {
      seniority = value;
      break;
    }
  }

  // All of them: taking the first hit in list order turned "בשרון או במרכז"
  // into a מרכז-only search, and a candidate in the שרון lost the points.
  const regions = REGIONS.filter((r) => mentions(h, r));

  const { min: minYears, max: maxYears } = extractYearRange(text);

  // "דוברת אנגלית שפת אם" is a requirement like any other, and nothing looked
  // at spoken languages at all — the search came back empty.
  const spokenLanguages = SPOKEN_LANGUAGES.filter((l) => spokenNames(l).some((n) => mentions(h, n)));
  const nativeLanguages = spokenLanguages.filter((l) => nativeMention(h, l));

  return {
    technologies,
    programmingLanguages,
    spokenLanguages,
    nativeLanguages,
    experienceRequested: asksForExperience(text),
    // Chana types "פרקטיקום" into the same box; it was read as an ordinary word.
    requireAll: /(?<![\p{L}])גם[^\n]{0,40}וגם(?![\p{L}])|both\s+[^\n]{0,40}\sand\s/iu.test(text),
    practicum: PRACTICUM_ASKED.test(text),
    practicumYear: PRACTICUM_ASKED.test(text)
      ? (text.match(/(?:פרקטיקום|פרקטיקות|diversitech|דיברסיטק)[^\n]{0,20}?((?:20)\d{2})/i)?.[1] ??
         text.match(/((?:20)\d{2})[^\n]{0,20}?(?:פרקטיקום|פרקטיקות|diversitech|דיברסיטק)/i)?.[1] ??
         null) as unknown as number | null
      : null,
    unknownTerms:
      technologies.length || programmingLanguages.length || spokenLanguages.length
        ? []
        : unknownTerms(unconsumed),
    seniority,
    regions,
    minYears,
    maxYears,
  };
}

/**
 * Ordinary words of a Hebrew or English job description. Anything left after
 * these is a candidate for "a technology we have never heard of".
 */
const STOPWORDS = new Set(
  `דרוש דרושה דרושים דרושות מפתח מפתחת מפתחים מפתחות מתכנת מתכנתת עבור חברה חברת משרה משרת
   מלאה חלקית ניסיון נסיון תעסוקתי מקצועי שנות שנים שנה לפחות מעל יתרון חובה ידע הכרות היכרות עבודה עובדת צוות
   בצוות סביבת סביבה תחום בתחום אזור באזור מרחוק היברידי משרדי בעלת יכולת ראש יסודיות אנגלית
   עברית תואר הנדסאית הנדסאי בוגרת בוגר קורס לימודים תפקיד התפקיד כולל וכן וגם עם על של את
   אנחנו אנו מחפשים מחפשות למשרה למשרד לחברה גדולה מובילה צומחת בתל אביב ירושלים מרכז
   בחורה חורה מישהי אישה אשה מועמדת עובד שעבדה עבדה עבד שיודעת יודעת שולטת שליטה מתמחה
   רצוי נדרש נדרשת נדרשים דרישות תנאי תנאים כישורים מיומנויות אחריות משימות תיאור מחפשת
   required requirement requirements experience years year developer development engineer team
   lead senior junior full stack fullstack backend frontend back front end web software company
   position role job knowledge strong good excellent must have with and the for our you your
   work working remote hybrid office advantage plus min minimum maximum degree student graduate`
    .split(/\s+/)
    .filter(Boolean),
);

const HEBREW_PREFIX = /^[ובלכמהש]{1,2}(?=[֐-׿]{3,})/;

/** English names of the spoken languages, as CVs and requirements write them. */
const SPOKEN_ALIASES: Record<string, string[]> = {
  עברית: ["hebrew"],
  אנגלית: ["english"],
  רוסית: ["russian"],
  צרפתית: ["french"],
  ספרדית: ["spanish"],
  ערבית: ["arabic"],
  יידיש: ["yiddish"],
  אמהרית: ["amharic"],
  גרמנית: ["german"],
  פורטוגזית: ["portuguese"],
};

function spokenNames(language: string): string[] {
  return [language, ...(SPOKEN_ALIASES[language] ?? [])];
}

/**
 * "אנגלית שפת אם", "native English" — the language and the level next to each
 * other. The gap deliberately excludes commas: almost every Hebrew CV reads
 * "עברית שפת אם, אנגלית ברמה טובה", and a loose window read that as native
 * English for nearly everyone in the pool.
 */
const GAP = "[ \\t\\-–—:()\\[\\]\"'|]{0,6}";

/** Marks a language matched at the level the requirement asked for. */
const NATIVE_SUFFIX = " — שפת אם";

function nativeMention(text: string, language: string): boolean {
  // Language first, level after: "אנגלית ברמת שפת אם". Safe on its own.
  const forward: string[] = [];
  // Level first, language after: "שפת אם | אנגלית". In a CV list this is how
  // the *previous* language's level runs into the next language's name
  // ("עברית שפת אם | אנגלית טובה"), so it only counts when no other language
  // stands right before the level.
  const reverse: string[] = [];
  for (const name of spokenNames(language)) {
    const n = norm(name);
    forward.push(
      // "שפת אם", "ברמת שפת אם", "ברמה של שפת אם", "כשפת אם", "שפת האם"
      `${n}${GAP}(?:ב?רמ(?:ת|ה)${GAP}(?:של${GAP})?|כ)?שפת${GAP}ה?אם`,
      // "שפה ראשונה", "ילידית" — the same level in other words
      `${n}${GAP}(?:ב?רמת${GAP})?(?:כ?שפה${GAP}ראשונה|ילידי(?:ת)?)`,
      `${n}${GAP}(?:native|mother${GAP}tongue)`,
    );
    reverse.push(
      `שפת${GAP}ה?אם${GAP}ב?${n}`,
      `ילידי(?:ת)?${GAP}${n}`,
      `native${GAP}(?:level${GAP}|speaker${GAP}(?:of${GAP})?)?${n}`,
      `mother${GAP}tongue${GAP}${n}`,
    );
  }
  const others = SPOKEN_LANGUAGES.filter((l) => l !== language).flatMap(spokenNames).map(norm);
  // Level words that can sit between a language and its "שפת אם":
  // "עברית ברמת שפת אם", "עבריתברמת שפת אם" (CVs lose spaces too).
  const LEVEL_TAIL = new RegExp(`(?:ב?רמ(?:ת|ה)|של|כ|ב)?[^\\p{L}\\p{N}]*$`, "u");
  /** Is another language the one standing against the level, just before `index`? */
  const ownedByOther = (index: number): boolean => {
    const before = text.slice(Math.max(0, index - 24), index).replace(LEVEL_TAIL, "").replace(/[^\p{L}\p{N}]+$/u, "");
    return others.some((o) => before.endsWith(o));
  };

  const forwardHit = forward.some((p) => {
    const re = new RegExp(p, "ig");
    for (let m = re.exec(text); m; m = re.exec(text)) {
      // "עברית אנגלית | שפת אם רמה טובה": a row of languages above a row of
      // levels, read right to left — the level is not the English's.
      const inverted = m[0].includes("|") && ownedByOther(m.index);
      if (!inverted) return true;
    }
    return false;
  });
  if (forwardHit) return true;

  return reverse.some((p) => {
    const re = new RegExp(p, "ig");
    for (let m = re.exec(text); m; m = re.exec(text)) {
      // Another language standing right against the level owns it:
      // "עברית שפת אם | אנגלית", "עבריתברמת שפת אם אנגלית". A level phrase in
      // between ("שפת אם, שפת אם אנגלית") means this one is the English's own.
      if (!ownedByOther(m.index)) return true;
    }
    return false;
  });
}

function unknownTerms(text: string): string[] {
  const words = text.split(/[\s,.;:()[\]{}"'`|/\\]+/).filter(Boolean);
  // A couple of words is a name or a phone number, not a job description.
  if (words.length < 3) return [];

  const out: string[] = [];
  for (const word of words) {
    const token = word.replace(/^[-+]+|[-+]+$/g, "");
    if (!token || STOPWORDS.has(token)) continue;
    if (/^\d+$/.test(token)) continue;
    if (token.length < 3 && !/[#+]/.test(token)) continue;
    for (const form of [token, token.replace(HEBREW_PREFIX, "")]) {
      if (form.length >= 3 && !STOPWORDS.has(form) && !out.includes(form)) out.push(form);
    }
    if (out.length >= 8) break;
  }
  return out;
}

const PRACTICUM_ASKED = /פרקטיקום|פרקטיקם|פרקטיקות|diversi\s*te(ch|ck)|דיברסיטק|דייברסיטק/i;

/**
 * "מנוסה" and "בכירה" are floors: a senior developer satisfies "מנוסה ב-PHP".
 * Matching the label exactly gave a 14-year senior 0 of 3 seniority points
 * (67% for a requirement she fully met). Other levels stay exact — a team
 * lead is not what "ג'וניורית" asks for.
 */
function meetsSeniority(have: string | null | undefined, asked: string): boolean {
  if (!have) return false;
  if (have === asked) return true;
  if (asked !== "מנוסה" && asked !== "בכירה") return false;
  const order = SENIORITY as readonly string[];
  const h = order.indexOf(have);
  return h >= 0 && h >= order.indexOf(asked);
}

/** Lower bound of an experience bucket, for comparing against minYears. */
function bucketFloor(bucket: string | null): number {
  if (!bucket) return 0;
  const m = bucket.match(/(\d+)/);
  if (bucket.includes("ללא")) return 0;
  // Some experience, under a year — enough for "חצי שנה", not for "שנה".
  if (bucket.includes("עד שנה")) return 0.5;
  return m ? Number(m[1]) : 0;
}

/** Upper bound of an experience bucket: "5-7 שנים" is 7, "עד שנה" is 1, "10+" has none. */
function bucketCeiling(bucket: string | null): number | null {
  if (!bucket || bucket.includes("ללא")) return null;
  if (bucket.includes("עד שנה")) return 1;
  if (bucket.includes("+")) return Infinity;
  const nums = bucket.match(/\d+/g)?.map(Number);
  return nums?.length ? Math.max(...nums) : null;
}

const WEIGHTS = { tech: 5, lang: 6, spoken: 4, seniority: 3, region: 2, years: 3, freshness: 1 };

const CV_ONLY_SPELLINGS: Record<string, string[]> = {
  // "visual basic" and "vb6" are the same family as VB.NET to an employer.
  "VB.NET": ["visual basic", "vb6", "vba"],
  Bash: ["shell scripts", "shell script", "סקריפטים"],
  "REST API": ["restful", "rest apis", "web api", "webapi", "swagger", "openapi"],
  "QA Automation": [
    "בדיקות אוטומטיות",
    "בדיקות אוטומטי",
    "בדיקה אוטומטית",
    "תסריטי בדיקה אוטומטיים",
    "תסריטי בדיקה אוטומטים",
    "בדיקות אוטומציה",
    "automated test",
    "automated tests",
    "automated testing",
    "test automation",
    "automation testing",
    "selenium",
    "cypress",
    "playwright",
    "appium",
  ],
};

/**
 * Every spelling that means the same skill, so a CV written as "ריאקט",
 * "nodejs" or "as400" still matches the canonical term.
 */
const SPELLINGS = (() => {
  const map = new Map<string, string[]>();
  const add = (canonical: string, needle: string) => {
    const list = map.get(canonical) ?? [];
    if (!list.includes(needle)) list.push(needle);
    map.set(canonical, list);
  };
  for (const [needle, canonical] of Object.entries(ALIASES)) add(canonical, needle);
  for (const { term, aliases } of EXTRA_TERMS) for (const a of aliases ?? []) add(term, a);
  // How a CV says it without using the requirement's own word. Kept out of
  // ALIASES so typing "Selenium" still asks for Selenium, not for all of QA.
  for (const [canonical, needles] of Object.entries(CV_ONLY_SPELLINGS)) {
    for (const n of needles) add(canonical, n);
  }
  for (const { term, phrases, tools } of CONCEPTS) {
    for (const n of [...phrases, ...(tools ?? [])]) add(term, n);
  }
  return map;
})();

function spellings(term: string): string[] {
  return [term, ...(SPELLINGS.get(term) ?? [])];
}

/** The first required region the candidate is available in, if any. */
function matchingRegion(c: Candidate, req: ExtractedRequirement): string | null {
  return req.regions.find((r) => (c.preferred_regions ?? []).includes(r) || c.city === r) ?? null;
}

/**
 * Score one candidate against an extracted requirement.
 * Returns null when there is no signal at all, so the caller can drop her.
 */
export function scoreCandidate(
  candidate: Candidate,
  req: ExtractedRequirement,
): MatchResult | null {
  const skills = new Set(
    [...(candidate.technologies ?? []), ...(candidate.programming_languages ?? [])].map(norm),
  );
  // Her CV text, which search_text carries. The scan can only put values from
  // the form's lists into the fields, so a COBOL or Priority developer has
  // nothing in her lists to match — the words are in the CV itself.
  const cvText = normText(candidate.search_text ?? "");
  const has = (term: string) =>
    skills.has(norm(term)) || spellings(term).some((s) => mentions(cvText, s));

  // Which part of the CV a term sits in decides what it is worth: every
  // graduate studied Java, so "מנוסה ב-Java" has to mean the employment
  // history, not the course list.
  const sections = splitCvSections(candidate.search_text ?? "");
  const sectionText = {
    experience: normText(sections.experience),
    practicum: normText(sections.practicum),
    skills: normText(sections.skills),
    other: normText(sections.other),
    projects: normText(sections.projects),
    education: normText(sections.education),
  } satisfies Record<CvSection, string>;
  const SECTION_ORDER: CvSection[] = ["experience", "skills", "other", "practicum", "projects", "education"];

  /** Where a term appears, how often in the employment history, and a quote. */
  const locate = (needles: string[]) => {
    let best: CvSection | null = null;
    let quote: string | undefined;
    let times = 0;
    for (const section of SECTION_ORDER) {
      const text = sectionText[section];
      if (!text) continue;
      for (const needle of needles) {
        const re = termPattern(needle);
        if (!re) continue;
        const hits = text.match(re);
        if (!hits?.length) continue;
        if (section === "experience") times += hits.length;
        if (best) continue;
        best = section;
        const m = termPattern(needle)?.exec(text);
        if (m) {
          const start = Math.max(0, m.index - 70);
          const end = Math.min(text.length, m.index + m[0].length + 70);
          quote = `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
        }
      }
    }
    return { section: best, quote, times };
  };

  // Chana sends these lists to employers, so every match must show its
  // source: which part of the CV it came from, or her card — never a bare score.
  const evidence: MatchEvidence[] = [];
  // A card that says "ללא ניסיון" has no employment history, whatever heading
  // the final project was written under.
  // A practicum graduate whose card still says "ללא ניסיון" or "עד שנה" has
  // not held a job: the final project under her "ניסיון" heading is the
  // practicum, even when she did not write the word.
  const band = candidate.experience_years ?? "";
  const neverWorked =
    band.includes("ללא") || (isPracticumGraduate(candidate) && (!band || band.includes("עד שנה")));
  /** How many of the skills asked for appear in a job she held. */
  let experienceTerms = 0;

  /** Records the match and returns what it is worth, 0–1, by where it sits. */
  const cite = (term: string, listed: boolean, needles: string[]): number => {
    const found = locate(needles);
    const { quote, times } = found;
    const section = found.section === "experience" && neverWorked ? "practicum" : found.section;
    if (section === "experience") experienceTerms += 1;
    if (section) {
      evidence.push({ term, source: "cv", quote, section });
      // A technology named again and again in the jobs she held is her trade,
      // not a line on a list.
      return Math.min(1, SECTION_WEIGHT[section] + (times >= 3 ? 0.15 : 0));
    }
    // On her card but nowhere in the CV text: real, but nothing says it comes
    // from a job she held.
    evidence.push({ term, source: "fields" });
    return listed ? SECTION_WEIGHT.skills : SECTION_WEIGHT.education;
  };

  const matchedTechnologies = req.technologies.filter(has);
  const missingTechnologies = req.technologies.filter((t) => !matchedTechnologies.includes(t));
  const matchedLangs = req.programmingLanguages.filter(has);
  const missingLangs = req.programmingLanguages.filter((l) => !matchedLangs.includes(l));
  // Words with no entry in our vocabulary: shown when found, never held
  // against her when not — a miss may just be an ordinary word.
  const matchedUnknown = req.unknownTerms.filter(has);

  // Each match is worth what its place in the CV says it is worth.
  const langValue = matchedLangs.reduce((sum, l) => sum + cite(l, skills.has(norm(l)), spellings(l)), 0);
  const techValue = matchedTechnologies.reduce(
    (sum, t) => sum + cite(t, skills.has(norm(t)), spellings(t)),
    0,
  );
  const unknownValue = matchedUnknown.reduce((sum, t) => sum + cite(t, false, [t]), 0);
  // Counted here, before spoken languages are cited: "אנגלית" in a job
  // description is not the experience the employer asked about.
  const skillsInExperience = experienceTerms;
  // Unknown words only count as a skill when the text is not a years search:
  // beside "10 שנות ניסיון" they are filler ("שיביא לי"), not something to
  // find in a job she held.
  const yearsSearch = req.minYears != null || req.maxYears != null;
  const skillsAsked =
    req.programmingLanguages.length + req.technologies.length + (req.unknownTerms.length && !yearsSearch ? 1 : 0);

  let score = 0;
  let max = 0;

  if (req.technologies.length) {
    max += WEIGHTS.tech * req.technologies.length;
    score += WEIGHTS.tech * techValue;
  }
  if (req.programmingLanguages.length) {
    max += WEIGHTS.lang * req.programmingLanguages.length;
    score += WEIGHTS.lang * langValue;
  }

  if (req.unknownTerms.length) {
    max += WEIGHTS.tech;
    if (matchedUnknown.length) score += WEIGHTS.tech * Math.min(1, unknownValue);
  }

  // Spoken languages. "שפת אם" is a level the fields don't hold, so it is read
  // from the CV text; knowing the language without that level is half a point.
  const spokenList = new Set((candidate.spoken_languages ?? []).map(norm));
  const matchedSpoken: string[] = [];
  for (const language of req.spokenLanguages) {
    max += WEIGHTS.spoken;
    const knows =
      spokenList.has(norm(language)) || spokenNames(language).some((n) => mentions(cvText, n));
    const native = nativeMention(cvText, language);
    if (req.nativeLanguages.includes(language)) {
      if (native) {
        score += WEIGHTS.spoken;
        matchedSpoken.push(`${language}${NATIVE_SUFFIX}`);
        cite(`${language}${NATIVE_SUFFIX}`, false, ["שפת אם", "native", "mother tongue"]);
      } else if (knows) {
        score += WEIGHTS.spoken / 2;
        matchedSpoken.push(language);
        cite(language, spokenList.has(norm(language)), spokenNames(language));
      }
    } else if (knows) {
      score += WEIGHTS.spoken;
      matchedSpoken.push(language);
      cite(language, spokenList.has(norm(language)), spokenNames(language));
    }
  }

  if (req.practicum) {
    max += WEIGHTS.tech;
    if (isPracticumGraduate(candidate, req.practicumYear)) {
      score += WEIGHTS.tech;
      evidence.push({
        term: candidate.diversitech_year ? `פרקטיקום DiversiTech ${candidate.diversitech_year}` : "פרקטיקום DiversiTech",
        source: "fields",
      });
    }
  }

  if (req.seniority) {
    max += WEIGHTS.seniority;
    if (meetsSeniority(candidate.seniority, req.seniority)) {
      score += WEIGHTS.seniority;
      // Shown as the level she asked for, not the card's label: "מנוסה" met by a
      // senior card must not read as if the requirement said "בכירה".
      evidence.push({ term: req.seniority, source: "fields" });
    }
  }

  const region = matchingRegion(candidate, req);
  if (req.regions.length) {
    max += WEIGHTS.region;
    if (region) {
      score += WEIGHTS.region;
      evidence.push({ term: `אזור ${region}`, source: "fields" });
    }
  }

  // Two accounts of her seniority, and they disagree in both directions: a
  // band stored three years ago understates her, and a CV whose dates did not
  // survive the PDF understates her too. The higher of the two is the honest
  // answer — and it is what a ceiling must be measured against, or a "10+
  // שנים" candidate slips into a search for "עד 5 שנים".
  const datedYears = neverWorked ? 0 : yearsFromExperience(sections.experience);
  const bandYears = neverWorked ? 0 : bucketFloor(candidate.experience_years);
  // No job on record at all: the clock runs from when she finished studying.
  // With a job, the years of work are what count.
  const hasWorked = !neverWorked && (datedYears ?? 0) + bandYears > 0;
  const graduation = hasWorked
    ? null
    : yearsSinceGraduation(sections.education, [candidate.diversitech_year, candidate.cohort_year]);
  let years = hasWorked ? Math.max(datedYears ?? 0, bandYears) : graduation?.years ?? 0;
  // A degree begun in the last three years, and no job dated before it: she
  // cannot have more years than the degree has run, whatever the band says
  // (a band the parser filled in wrongly outranked the dates before this).
  const thisYear = new Date().getFullYear();
  const studyStart = studyStartYear(sections.education);
  const workStart = earliestWorkYear(sections.experience);
  if (studyStart != null && studyStart >= thisYear - 3 && (workStart == null || workStart >= studyStart)) {
    years = Math.min(years, thisYear - studyStart);
  }
  const yearsLabel = graduation
    ? `ללא ניסיון תעסוקתי — ${graduation.years} שנים מסיום הלימודים (${graduation.year})`
    : datedYears != null && datedYears >= bandYears
      ? `ותק לפי התאריכים בקו״ח: ${datedYears} שנים`
      : `ניסיון: ${candidate.experience_years}`;
  const yearsFromCv = !graduation && datedYears != null;

  if (req.minYears != null) {
    max += WEIGHTS.years;
    if (years >= req.minYears) {
      score += WEIGHTS.years;
      evidence.push({ term: yearsLabel, source: yearsFromCv || graduation ? "cv" : "fields", section: yearsFromCv ? "experience" : graduation ? "education" : undefined });
    }
  }
  if (req.maxYears != null) {
    max += WEIGHTS.years;
    // Over the ceiling she will not pay for; under it is what she asked for.
    if (years <= req.maxYears) {
      score += WEIGHTS.years;
      if (req.minYears == null) {
        evidence.push({ term: yearsLabel, source: yearsFromCv || graduation ? "cv" : "fields", section: yearsFromCv ? "experience" : graduation ? "education" : undefined });
      }
    }
  }

  // The two accounts of her seniority disagree by a lot: Chana should see
  // both, not just the larger number that decided the match.
  const bandTop = bucketCeiling(candidate.experience_years);
  if (!neverWorked && datedYears != null && bandTop != null && datedYears > bandTop + 2) {
    evidence.push({
      term: `סתירה בוותק: לפי התאריכים בקו״ח ${datedYears} שנים, לפי הסימון בכרטיס ${candidate.experience_years}`,
      source: "cv",
      section: "experience",
    });
  }

  // Nothing in the requirement to measure against — not a match, just noise.
  if (max === 0) return null;

  // A recently-updated profile wins a tie, but it is not a criterion: adding it
  // to the total meant a candidate who met every requirement still read 99%.
  const monthsOld =
    (Date.now() - new Date(candidate.updated_at).getTime()) / (1000 * 60 * 60 * 24 * 30);
  const freshness = monthsOld < 12 ? 1 - monthsOld / 12 : 0;

  const pct = Math.min(100, Math.round((score / max) * 100 + freshness * 0.4));
  if (pct <= 0) return null;

  return {
    candidate,
    score: pct,
    reason: buildReason(
      candidate,
      matchedLangs,
      [...matchedTechnologies, ...matchedUnknown, ...matchedSpoken],
      missingLangs.concat(missingTechnologies),
      req,
      region,
    ),
    matchedTechnologies: [...matchedLangs, ...matchedTechnologies, ...matchedUnknown, ...matchedSpoken],
    missingTechnologies: [...missingLangs, ...missingTechnologies],
    evidence,
    // The skills asked for appear in a job she held: one of them when one or
    // two were asked, a third of them when the requirement lists many.
    // With no skill asked ("10 שנות ניסיון") there is nothing to find in a job
    // she held, and the match screen hides every row where this is false when
    // the text says "ניסיון" — which emptied the list for every years search.
    experienceMatch:
      skillsAsked === 0 || skillsInExperience >= Math.max(1, skillsAsked <= 2 ? 1 : Math.ceil(skillsAsked / 3)),
    experienceTerms: skillsInExperience,
    datedYears,
    years,
  };
}

/**
 * Marked on her card, or filed under the practicum before that field existed.
 * A year narrows it to that cohort — "כל הבוגרות האחרונות" is 2026.
 */
function isPracticumGraduate(c: Candidate, year: number | null = null): boolean {
  const graduate = Boolean(c.diversitech_practicum) || c.institution === "פרקטיקום";
  if (!graduate) return false;
  if (year == null) return true;
  if (c.diversitech_year) return c.diversitech_year === Number(year);
  // No year on her card: the CV may still say it next to the practicum.
  return new RegExp(`(?:פרקטיקום|פרקטיקות|diversi)[^\\n]{0,30}${year}|${year}[^\\n]{0,30}(?:פרקטיקום|פרקטיקות|diversi)`, "i")
    .test(c.search_text ?? "");
}

/** One human-readable line explaining the match — shown next to every result. */
function buildReason(
  c: Candidate,
  matchedLangs: string[],
  matchedTech: string[],
  missing: string[],
  req: ExtractedRequirement,
  region: string | null,
): string {
  const parts: string[] = [];
  const hits = [...matchedLangs, ...matchedTech];
  if (hits.length) parts.push(hits.join(", "));
  if (c.experience_years) {
    // The bucket labels are not uniform: "3-5 שנים" needs the word appended,
    // "ללא ניסיון" already carries it and became "ללא ניסיון ניסיון".
    parts.push(
      c.experience_years.includes("ניסיון")
        ? c.experience_years
        : `${c.experience_years} ניסיון`,
    );
  }
  if (req.seniority && c.seniority === req.seniority) parts.push(c.seniority);
  if (region) parts.push("אזור " + region);
  let line = parts.length ? parts.join(" · ") : "התאמה חלקית";
  if (missing.length) line += ` · חסר: ${missing.slice(0, 3).join(", ")}`;
  return line;
}

/**
 * Worth showing, as opposed to merely ranked.
 *
 * Every candidate who scored above zero used to come back — with hundreds of
 * CVs in the pool that is a list of everyone who happens to live in the right
 * area, and the answer to "who fits this requirement" drowns in it.
 *
 * When the requirement names skills, a candidate must actually have one of
 * them; when it names many, a third of them. When it names none (region,
 * seniority or experience only), only a high score counts.
 */
function isRelevant(result: MatchResult, req: ExtractedRequirement): boolean {
  const asked = req.programmingLanguages.length + req.technologies.length;
  // "בוגרת פרקטיקום" is a yes or no, not a point on a scale.
  if (req.practicum && !isPracticumGraduate(result.candidate, req.practicumYear)) return false;

  // A ceiling is a decision, not a preference: a role that cannot pay for ten
  // years should not be shown ten years. Measured against the higher of her
  // two accounts, so a missing date in the CV is not a way through.
  if (req.maxYears != null && result.years != null && result.years > req.maxYears) return false;
  if (req.minYears != null && result.years != null && result.years + 0.5 < req.minYears) return false;

  // "אנגלית שפת אם" asks for the level, not just the language: knowing English
  // is a near miss, not a match — beside other skills too ("PHP ואנגלית שפת
  // אם" used to keep everyone who knew PHP and spoke English at any level).
  for (const language of req.nativeLanguages) {
    if (!result.matchedTechnologies.includes(`${language}${NATIVE_SUFFIX}`)) return false;
  }
  if (!asked && req.nativeLanguages.length) return true;
  // A years requirement with ordinary words around it ("שיביא לי מעל 10 שנות
  // ניסיון") — the filler lands in unknownTerms, and demanding a matched
  // technology for it dropped every candidate. The years were already enforced
  // above, so they are what decides.
  if (!asked && !req.spokenLanguages.length && (req.minYears != null || req.maxYears != null)) return true;
  // Only unknown words or a spoken language to go on: she must have one.
  if (!asked && (req.unknownTerms.length || req.spokenLanguages.length)) {
    return result.matchedTechnologies.length > 0;
  }
  if (!asked) return req.practicum || result.score >= 60;
  // Skills she was asked for — a matched spoken language is not one of them,
  // or "PHP ואנגלית" kept everyone who merely spoke English.
  const spoken = new Set(req.spokenLanguages.flatMap((l) => [l, `${l}${NATIVE_SUFFIX}`]));
  const hits = result.matchedTechnologies.filter((t) => !spoken.has(t)).length;
  if (!hits) return false;
  // "גם קובול וגם ג'אווה" is an and, not an or.
  if (req.requireAll) return result.missingTechnologies.length === 0;
  return asked <= 2 || hits >= Math.ceil(asked / 3);
}

/** Did the text say anything we can rank against? */
function hasSignals(req: ExtractedRequirement): boolean {
  return Boolean(
    req.technologies.length ||
      req.programmingLanguages.length ||
      req.unknownTerms.length ||
      req.spokenLanguages.length ||
      req.regions.length ||
      req.seniority ||
      req.practicum ||
      req.minYears != null ||
      req.maxYears != null,
  );
}

/**
 * A name, a phone number, an ID — Chana types those into the same box as a
 * requirement, and got "no candidates" because nothing there is a technology.
 * Anything short enough to be a detail rather than a job description is looked
 * up as it was typed, across everything we hold about a candidate: her fields
 * and the text of her CV.
 */
function directLookup(candidates: Candidate[], text: string): MatchResult[] {
  const q = text.trim();
  if (!q || q.length > 60 || q.includes("\n")) return [];
  const digits = q.replace(/\D/g, "");
  const byNumber = digits.length >= 5;
  const needle = normText(q);

  const hits: MatchResult[] = [];
  for (const c of candidates) {
    const identity = normText(
      [c.first_name, c.last_name, c.email, c.phone].filter(Boolean).join(" "),
    );
    const cv = normText(c.search_text ?? "");
    const inIdentity = byNumber
      ? identity.replace(/\D/g, "").includes(digits)
      : identity.includes(needle);
    const inCv = byNumber ? cv.replace(/\D/g, "").includes(digits) : cv.includes(needle);
    if (!inIdentity && !inCv) continue;
    let quote: string | undefined;
    if (!inIdentity) {
      const i = byNumber ? -1 : cv.indexOf(needle);
      if (i >= 0) quote = `…${cv.slice(Math.max(0, i - 70), i + needle.length + 70).replace(/\s+/g, " ").trim()}…`;
    }
    hits.push({
      candidate: c,
      score: inIdentity ? 100 : 70,
      reason: inIdentity
        ? `נמצאה לפי ${byNumber ? "מספר" : "שם"} במאגר`
        : "הפרט שחיפשת מופיע בתוך קורות החיים",
      matchedTechnologies: [],
      missingTechnologies: [],
      evidence: [inIdentity ? { term: q, source: "fields" } : { term: q, source: "cv", quote }],
      experienceMatch: false,
      experienceTerms: 0,
      datedYears: null,
      years: null,
    });
  }
  return hits.sort((a, b) => b.score - a.score);
}

/** Rank the whole database against a pasted requirement, and keep the matches. */
/**
 * The closest few when nobody fits. The years she asked for still hold: a
 * search for "2 שנות ניסיון" that found no one is not helped by showing the
 * candidate with six, labelled as near.
 */
function nearest(ranked: MatchResult[], req: ExtractedRequirement): MatchResult[] {
  return ranked
    .filter(
      (r) =>
        r.years == null ||
        ((req.maxYears == null || r.years <= req.maxYears) && (req.minYears == null || r.years + 0.5 >= req.minYears)),
    )
    .slice(0, 5);
}

export function matchCandidates(
  candidates: Candidate[],
  requirementText: string,
  limit = 50,
): {
  requirement: ExtractedRequirement;
  results: MatchResult[];
  /** How many candidates matched, before the display limit. */
  relevantCount: number;
  /** True when nobody matched and the nearest few are shown instead. */
  fallback: boolean;
  /** True when the text was a detail (name / phone / ID), not a requirement. */
  lookup: boolean;
} {
  const requirement = extractRequirement(requirementText);

  // Nothing to rank against: treat what she typed as a detail to look up.
  if (!hasSignals(requirement)) {
    const found = directLookup(candidates, requirementText);
    return {
      requirement,
      results: found.slice(0, limit),
      relevantCount: found.length,
      fallback: false,
      lookup: true,
    };
  }
  const ranked = candidates
    .map((c) => scoreCandidate(c, requirement))
    .filter((r): r is MatchResult => r !== null)
    // When experience was asked for, the ones who worked with it come first —
    // otherwise the display limit could cut them off in favour of a fresher
    // profile that only studied it.
    .sort(
      (a, b) =>
        (requirement.experienceRequested
          ? Number(b.experienceMatch) - Number(a.experienceMatch) || b.experienceTerms - a.experienceTerms
          : 0) || b.score - a.score,
    );

  const relevant = ranked.filter((r) => isRelevant(r, requirement));
  const fallback = relevant.length === 0 && ranked.length > 0;
  return {
    requirement,
    results: (fallback ? nearest(ranked, requirement) : relevant).slice(0, limit),
    relevantCount: relevant.length,
    fallback,
    lookup: false,
  };
}

export const EXPERIENCE_BUCKETS = EXPERIENCE_YEARS;
export const SENIORITY_LEVELS = SENIORITY;
