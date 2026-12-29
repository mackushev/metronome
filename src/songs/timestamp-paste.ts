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

function parse(text: string, { video, duration, loops }: Context) {
  if (!video || !duration) throw new Error('Play the track once to load its duration.');
  text = text.trim().replace(/^```(?:text|plaintext)?\s*\n([\s\S]*?)\n```$/i, '$1');
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  if (!text.trim()) throw new Error('One time and name per line. The last section ends with the track.');
  if (lines.length > 150) throw new Error('Use up to 150 timestamps.');
  const result: SongLoop[] = [];
  for (const [i, line] of lines.entries()) {
    const match = line.trim().match(/^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:[.,](\d{1,3}))?\s+(?:[-–—]\s+)?(.+)$/);
    if (!match || (match[1] && +match[2] >= 60) || match[5].length > 80) {
      throw new Error('Check line ' + (i + 1) + '. Use 0:32 Verse and a name up to 80 characters.');
    }
    const a = Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) +
      Number('0.' + (match[4] ?? '0'));
    const previous = result.at(-1);
    const ticks = Math.round(a * 10);
    if (Math.round(duration * 10) - ticks < 2 || (previous && ticks - Math.round(previous.a * 10) < 2)) {
      throw new Error('Check the time on line ' + (i + 1) + '. Keep times in order and inside the track.');
    }
    if (previous) previous.b = a;
    result.push({ video, a, b: duration, name: match[5] });
  }
  return result.filter(item => !loops.some(loop => loop.a === item.a && loop.b === item.b));
}

export function bindTimestampPaste(context: () => Context, save?: (items: Record<string, SongLoop>) => Promise<boolean>) {
  const container = document.getElementById('chapter-import')!;
  const link = document.querySelector<HTMLAnchorElement>('#chapter-gpt')!;
  const copy = document.querySelector<HTMLButtonElement>('#chapter-copy')!;
  const prompt = document.querySelector<HTMLTextAreaElement>('#chapter-prompt')!;
  const panel = document.querySelector<HTMLDetailsElement>('#chapter-paste')!;
  const input = document.querySelector<HTMLTextAreaElement>('#chapter-lines')!;
  const button = document.querySelector<HTMLButtonElement>('#chapter-add')!;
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
    button.disabled = true;
    message.textContent = '';
  }
  function preview() {
    const state = context();
    if (!panel.open || input.disabled) return;
    button.disabled = true;
    try {
      const items = parse(input.value, state);
      button.disabled = !items.length;
      message.textContent = items.length ? 'New sections · ' + items.length : 'All sections already saved.';
      return items;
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
  button.onclick = async () => {
    const items = preview();
    if (!items?.length || !save) return;
    const token = session;
    input.disabled = button.disabled = true;
    message.textContent = 'Saving…';
    const ok = await save(Object.fromEntries(items.map(item => [newPracticeId(), item]))).catch(() => false);
    if (token !== session) return;
    if (ok) reset();
    else {
      input.disabled = button.disabled = false;
      message.textContent = 'Could not save sections. Check your connection and retry.';
    }
  };
  return { preview, reset };
}
