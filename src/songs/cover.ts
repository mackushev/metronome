import { validCover } from './backing';
import { videoId, type Song } from './model';

export function mainBacking(song: Song) {
  const audio = song.extensions?.audio;
  return audio?.find(item => item.id === song.extensions?.mainAudio) ?? audio?.[0];
}

export function songCover(song: Song, track = mainBacking(song)) {
  const audio = song.extensions?.audio ?? [];
  const cover = track?.cover ?? mainBacking(song)?.cover ?? audio.find(item => item.cover)?.cover;
  if (validCover(cover)) return cover;
  const video = song.videos[song.primary]?.id;
  if (video && videoId.test(video)) return 'https://i.ytimg.com/vi/' + video + '/default.jpg';
}

export function coverImage(src: string) {
  const image = document.createElement('img');
  image.alt = '';
  image.className = 'song-cover';
  image.referrerPolicy = 'no-referrer';
  image.loading = 'lazy';
  image.decoding = 'async';
  image.onerror = () => image.remove();
  image.src = src;
  return image;
}
