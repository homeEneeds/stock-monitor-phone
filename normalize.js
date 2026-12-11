// Arabic search normalization. Must stay identical to app/textnorm.py (shared cases: normalize_cases.json).
const NORM_MAP = { "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9" };
export function normalize(text) {
  return String(text ?? "")
    .replace(/[أإآٱةى٠-٩]/g, (c) => NORM_MAP[c])
    .replace(/[ً-ْٰـ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
