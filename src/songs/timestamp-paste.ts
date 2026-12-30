import { parseMarks, ranges } from './structure';
import type { Cue } from '../../shared/timestamps';
import { newPracticeId, videoId, videoUrl, type SongLoop } from './model';

interface Context { video?: string; duration: number; loops: SongLoop[] }

function chapterPrompt(id: string) {
  return [
    'Find the existing chapters for this YouTube video, including automatic chapters if available.',
    videoUrl(id),
    'Use only verified timestamps. If you cannot access them, ask me for a screenshot of the chapter list. Never guess.',
    'Return only one plain text code block, one start time and short original title per line in chronological order.',
    'Use MM:SS Title or H:MM:SS Title, preserving fractional seconds if available. No bullets, end times or links.',
    'Keep each title under 80 characters.',
  ].join('\n');
}

export function bindTimestampPaste(context: () => Context, save?: (items: Record<string, SongLoop>) => Promise<boolean>,
  use?: (marks: Cue[]) => void) {
  const container = document.getElementById('chapter-import')!;
  const link = document.querySelector<HTMLAnchorElement>('#chapter-gpt')!;
  const copy = document.querySelector<HTMLButtonElement>('#chapter-copy')!;
  const prompt = document.querySelector<HTMLTextAreaElement>('#chapter-prompt')!;
  const panel = document.querySelector<HTMLDetailsElement>('#chapter-paste')!;
  const input = document.querySelector<HTMLTextAreaElement>('#chapter-lines')!;
  const button = document.querySelector<HTMLButtonElement>('#chapter-add')!;
  const structure = document.querySelector<HTMLButtonElement>('#chapter-use')!;
  structure.hidden = !use;
  const message = document.getElementById('chapter-preview')!;
  let session = 0;
  let openingChat = false;
  link.onclick = () => {
    if (!panel.open) {
      openingChat = true;
      panel.open = true;
    }
  };
  copy.onclick = async () => {
    const token = session;
    try {
      await navigator.clipboard.writeText(prompt.value);
      if (token === session) copy.textContent = 'Copied';
    } catch {
      if (token !== session) return;
      prompt.hidden = false;
      prompt.focus();
      prompt.select();
    }
  };
  function reset() {
    session++;
    openingChat = false;
    const { video } = context();
    container.hidden = !save || !video;
    copy.textContent = 'Copy prompt';
    prompt.hidden = true;
    const youtube = video && videoId.test(video) ? video : undefined;
    link.hidden = !youtube;
    document.getElementById('chapter-help')!.hidden = !youtube;
    prompt.value = youtube ? chapterPrompt(youtube) : '';
    if (youtube) {
      const url = new URL('https://chatgpt.com/');
      url.searchParams.set('q', prompt.value);
      link.href = url.href;
    } else link.removeAttribute('href');
    panel.open = false;
    input.value = '';
    input.disabled = false;
    button.disabled = structure.disabled = true;
    message.textContent = '';
  }
  function preview() {
    const state = context();
    if (!panel.open || input.disabled) return;
    button.disabled = structure.disabled = true;
    try {
      const marks = parseMarks(input.value, state.duration);
      const items = ranges(marks, state.duration).map(({ a, b, name }) => ({ video: state.video!, a, b, name }))
        .filter(item => !state.loops.some(loop => loop.a === item.a && loop.b === item.b));
      structure.disabled = false;
      button.disabled = !items.length;
      message.textContent = items.length ? 'New sections · ' + items.length : 'All sections already saved.';
      return { items, marks };
    } catch (error) {
      message.textContent = (error as Error).message;
    }
  }
  panel.ontoggle = () => {
    if (panel.open) {
      preview();
      if (!openingChat) input.focus();
    }
    openingChat = false;
  };
  input.oninput = () => { preview(); };
  structure.onclick = () => {
    const data = preview();
    if (data && use) {
      use(data.marks);
      panel.open = false;
    }
  };
  button.onclick = async () => {
    const items = preview()?.items;
    if (!items?.length || !save) return;
    const token = session;
    input.disabled = button.disabled = structure.disabled = true;
    message.textContent = 'Saving…';
    const ok = await save(Object.fromEntries(items.map(item => [newPracticeId(), item]))).catch(() => false);
    if (token !== session) return;
    if (ok) reset();
    else {
      input.disabled = button.disabled = structure.disabled = false;
      message.textContent = 'Could not save sections. Check your connection and retry.';
    }
  };
  return { preview, reset };
}
