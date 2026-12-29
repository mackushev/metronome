import { stemmer as english } from '@orama/stemmers/english';
import { stemmer as russian } from '@orama/stemmers/russian';
import { driveId } from './backing';

export interface ScoreRef { id: string; page: number }
export interface Score {
  id: string;
  name: string;
  pages: number;
  index: string[];
  cover?: string;
  archived?: boolean;
  searchVersion?: number;
}

// Bound both indexing work and the size of one private Firestore document.
export const searchVersion = 2;
export const maxPages = 2000;
export const pageLimit = (pages: number) => Math.min(256, Math.floor(180000 / pages));

export function scoreKey({ name, pages }: Pick<Score, 'name' | 'pages'>) {
  return pages + ':' + name.normalize('NFC').trim().toLowerCase();
}

export function validScore(score: Score) {
  return !!score && typeof score.id === 'string' && driveId.test(score.id) &&
    typeof score.name === 'string' && !!score.name.trim() && score.name.length <= 240 &&
    Number.isInteger(score.pages) && score.pages > 0 && score.pages <= maxPages &&
    Array.isArray(score.index) && score.index.length === score.pages &&
    score.index.every(s => typeof s === 'string' && s.length <= pageLimit(score.pages)) &&
    (score.archived === undefined || typeof score.archived === 'boolean');
}

export function validRefs(refs: ScoreRef[]) {
  return Array.isArray(refs) && refs.every(r => r && typeof r.id === 'string' && driveId.test(r.id) &&
    Number.isInteger(r.page) && r.page > 0 && r.page <= maxPages) &&
    new Set(refs.map(r => r.id + ':' + r.page)).size === refs.length;
}

const stopWords = new Set('a an the of at on in to for by with and or from и а в во на из к ко от у за по для с со о об'.split(' '));

function words(s: string): string[] {
  return s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[’'ʼ\u00ad\u200b]/g, '').replace(/-\s*\n\s*/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

function stem(word: string) {
  if (word.length < 4 || word.length > 64) return word;
  if (/^[a-z]+$/.test(word)) return english(word);
  if (/^[а-я]+$/.test(word)) return russian(word);
  return word;
}

function terms(text: string, normalize = stem) {
  const raw = words(text);
  const tokens = raw.filter(t => !stopWords.has(t));
  return { raw, tokens, stems: tokens.map(normalize), compact: raw.join('') };
}
type Terms = ReturnType<typeof terms>;

function searchTerms(text: string) {
  const parsed = terms(text);
  return { ...parsed, significant: parsed.tokens.join('') };
}

// Reuse the tokenized page text between keystrokes, scoped to this catalog snapshot.
const indexed = new WeakMap<string[], Terms[]>();
function pages(index: string[]) {
  let parsed = indexed.get(index);
  if (!parsed) {
    // Notation books repeat the same headings and exercise vocabulary.
    // Release the vocabulary after indexing this book.
    const stems = new Map<string, string>();
    const normalize = (token: string) => {
      let value = stems.get(token);
      if (value === undefined) {
        value = stem(token);
        stems.set(token, value);
      }
      return value;
    };
    parsed = index.map(text => terms(text, normalize));
    indexed.set(index, parsed);
  }
  return parsed;
}

// One edit or an adjacent transposition in a longer word.
function near(a: string, b: string) {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length && a[i] === b[i + 1] && a[i + 1] === b[i] &&
      a.slice(i + 2) === b.slice(i + 2)) return true;
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

function phrase(tokens: string[], query: string[]) {
  let start = tokens.indexOf(query[0]);
  while (start >= 0 && start + query.length <= tokens.length) {
    if (query.every((word, i) => tokens[start + i] === word)) return true;
    start = tokens.indexOf(query[0], start + 1);
  }
  return false;
}

function match(query: ReturnType<typeof searchTerms>, page: Terms) {
  if (!query.raw.length || !page.raw.length) return 0;
  // A title made entirely of common words can still be found as an exact phrase.
  if (!query.tokens.length) return phrase(page.raw, query.raw) ? 1 : 0;
  if (phrase(page.tokens, query.tokens)) return 3;
  if (phrase(page.stems, query.stems)) return 2.7;
  // PDF text runs sometimes split individual letters or join adjacent words.
  if (query.significant.length >= 6 && (page.compact.includes(query.significant) ||
      page.compact.includes(query.compact))) return 2.4;
  let weight = 0;
  for (const [i, word] of query.tokens.entries()) {
    if (page.tokens.includes(word)) weight += 1;
    else if (page.stems.includes(query.stems[i])) weight += 0.9;
    else if ((word.length >= 2 || query.tokens.length > 1) && page.tokens.some(t => t.startsWith(word))) weight += 0.8;
    else if (page.tokens.some(t => near(word, t))) weight += 0.7;
  }
  const score = weight / query.tokens.length;
  return score >= 0.6 ? score : 0;
}

export function findPages(books: Score[], title: string, artist = '') {
  const query = searchTerms(title.trim() || artist);
  const by = searchTerms(artist);
  const hits: (ScoreRef & { name: string; excerpt: string; rank: number })[] = [];
  if (!query.raw.length) return hits;
  for (const book of books) {
    const { id, name } = book;
    const file = terms(name);
    const filename = match(query, file);
    const artistName = match(by, file);
    let found = false;
    pages(book.index).forEach((page, i) => {
      const excerpt = book.index[i];
      const score = match(query, page);
      if (!score) return;
      const rank = score + 0.2 * (filename + artistName + match(by, page));
      hits.push({ id, name, page: i + 1, excerpt, rank });
      found = true;
    });
    if (!found && filename) hits.push({ id, name, page: 1, excerpt: '', rank: filename * 0.8 + artistName * 0.2 });
  }
  return hits.sort((a, b) => b.rank - a.rank);
}
