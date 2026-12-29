import { pageSummary } from './score-index';
import { expect, it } from 'vitest';
import { findPages, validRefs, validScore } from './scores';
import { indexPdf, openPdf, pageThumbnail } from './pdf-reader';
import { validCover } from './backing';

const id = 'private-score-123';

// An original two-page fixture, with an outline destination on the second page.
function fixture() {
  const stream = (text: string) => {
    const data = 'BT /F1 14 Tf 10 120 Td (' + text + ') Tj ET';
    return '<< /Length ' + data.length + ' >>\nstream\n' + data + '\nendstream';
  };
  const page = (n: number) => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents ' + n +
    ' 0 R /Resources << /Font << /F1 7 0 R >> >> >> >>';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    page(5), page(6), stream('Warm up'), stream('Night Paper'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Outlines /First 9 0 R /Last 9 0 R /Count 1 >>',
    '<< /Title (Etude) /Parent 8 0 R /Dest [4 0 R /Fit] >>',
  ];
  let pdf = '%PDF-1.4\n';
  let xref = 'xref\n0 10\n0000000000 65535 f \n';
  objects.forEach((value, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + value + '\nendobj\n';
  });
  return new Blob([pdf, xref, 'trailer\n<< /Size 10 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF']);
}

it('indexes a real PDF by physical page, including bookmarks and page text', async () => {
  const signal = new AbortController().signal;
  const skipped = await indexPdf(fixture(), signal, () => { throw new Error('Already indexed'); }, pages => pages === 2);
  expect(skipped).toBeNull();
  const data = await indexPdf(fixture(), signal, () => {});
  expect(data).toMatchObject({ pages: 2, index: ['Warm up', 'Etude Night Paper'] });
  if (!data) throw new Error('Expected PDF index');
  expect(validCover(data.cover)).toBe(true);
  const book = { id, name: 'Exercises', ...data };
  expect(validScore(book)).toBe(true);
  expect(findPages([book], 'étude')[0]).toMatchObject({ page: 2 });
  expect(findPages([book], 'Nighht Paper')[0]).toMatchObject({ page: 2 });
  expect(findPages([book], 'warm-u')[0]).toMatchObject({ page: 1 });
  const { pdf, close } = await openPdf(fixture(), signal);
  try {
    const second = await pageThumbnail(pdf, 2);
    expect(validCover(second)).toBe(true);
    expect(second).not.toBe(data.cover);
    const page = await pdf.getPage(2);
    const viewport = page.getViewport({ scale: 1 });
    const factory = pdf.canvasFactory as { create(w: number, h: number): { canvas: HTMLCanvasElement } };
    const { canvas } = factory.create(200, 200);
    await page.render({ canvas, viewport }).promise;
    expect(canvas.width).toBe(200);
  } finally { close(); }
});

it('ranks the matching artist higher, supports scans by name, rejects invalid links', () => {
  const book = { id, name: 'Etudes', pages: 2, index: ['Rain Study', 'Rain Study · Ágata'] };
  expect(findPages([book], 'rain study', 'Agata').map(hit => hit.page)).toEqual([2, 1]);
  expect(findPages([{ ...book, index: ['', ''] }], 'etu')[0]).toMatchObject({ page: 1 });
  expect(findPages([book], 'no match')).toEqual([]);
  expect(validScore({ ...book, pages: 3 })).toBe(false);
  expect(validRefs([{ id, page: 1 }, { id, page: 2 }])).toBe(true);
  expect(validRefs([{ id: '../other/id', page: 1 }])).toBe(false);
  expect(validRefs([{ id, page: 1 }, { id, page: 1 }])).toBe(false);
  expect(validRefs([{ id, page: 0 }])).toBe(false);
});

it('matches titles through articles, accents, inflections, PDF spacing and typos', () => {
  const index = [
    'Double Bubble Duchess', 'The Dubble Bubble Duchess', 'The Double Bubbles Duchesses',
    'The DoubleBub ble Duch ess', 'The Double', 'The Bus', 'A different title',
  ];
  const book = { id, name: 'Grades 3–5', pages: index.length, index };
  expect(findPages([book], 'THE DÓUBLE BUBBLE DUCHESS').map(hit => hit.page)).toEqual([1, 3, 4, 2]);
  expect(findPages([book], 'double bubble duchess')[0].page).toBe(1);
  expect(findPages([book], 'duchesses')[0].page).toBe(3);
  expect(findPages([book], 'duchess')).toContainEqual(expect.objectContaining({ page: 3 }));
  expect(findPages([book], 'duchses')).toContainEqual(expect.objectContaining({ page: 1 }));
  expect(findPages([book], 'THE duck')).toEqual([]);
  expect(findPages([book], 'the')).not.toContainEqual(expect.objectContaining({ page: 1 }));
});

it('matches English and Russian word forms and preserves numbers and short titles', () => {
  const index = ['Drumming Studies', 'Этюды для барабанов', 'US', 'No. 42', 'To Be'];
  const book = { id, name: 'Collection', pages: index.length, index };
  for (const [i, query] of ['drum study', 'этюд барабан', 'us', '42', 'to be'].entries()) {
    expect(findPages([book], query)[0]?.page).toBe(i + 1);
  }
});

it('keeps titles at the end of a notation-heavy PDF page in the short index', () => {
  const items = [
    { str: 'Copyright ' + 'publisher '.repeat(60), height: 7, hasEOL: true },
    ...Array.from({ length: 60 }, () => ({ str: 'x x x x x x x x', height: 9, hasEOL: true })),
    { str: 'The Dubble Bubble Duchess', height: 9, hasEOL: true },
    { str: 'The Double', height: 22 },
    { str: 'Bubble Duchess', height: 22, hasEOL: true },
  ];
  const excerpt = pageSummary(items, '', 90);
  expect(excerpt.startsWith('The Double Bubble Duchess')).toBe(true);
  expect(excerpt.length).toBeLessThanOrEqual(90);
  const index = Array(16).fill('');
  index[15] = excerpt;
  expect(findPages([{ id, name: 'Exam pieces', pages: 16, index }], 'the double bubble duchess')[0].page).toBe(16);
});
