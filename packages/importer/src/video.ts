// Product videos.
//
// 1. A video URL the network feed supplies (some Awin and CJ merchants do).
// 2. Otherwise the brand's own YouTube channel, through the YouTube Data API.
//    Only a video from a channel whose name matches the brand, and whose title
//    names the product's model, is used, and only through YouTube's embedded
//    player, which YouTube's terms allow for any embeddable video.
import { getJson } from "./http.ts";
import type { Env, ImportedProduct, Video } from "./types.ts";

const YT_ID = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/i;

export function youtubeVideo(id: string, title: string, channel: string | null, provider: string): Video {
  return {
    url: `https://www.youtube.com/watch?v=${id}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    title,
    provider,
    attribution: channel ? `Video: ${channel} on YouTube` : null,
  };
}

/** Video links found in a feed row's values (YouTube, Vimeo or an .mp4 file). */
export function videosFromValues(values: string[], title: string, provider: string): Video[] {
  const out: Video[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    for (const raw of value.split(/[\s,|;]+/)) {
      const yt = raw.match(YT_ID);
      if (yt?.[1] && !seen.has(yt[1])) {
        seen.add(yt[1]);
        out.push(youtubeVideo(yt[1], title, null, provider));
        continue;
      }
      const vimeo = raw.match(/vimeo\.com\/(?:video\/)?(\d{6,})/i);
      if (vimeo?.[1] && !seen.has(vimeo[1])) {
        seen.add(vimeo[1]);
        out.push({ url: `https://vimeo.com/${vimeo[1]}`, embedUrl: `https://player.vimeo.com/video/${vimeo[1]}`, thumbnailUrl: null, title, provider, attribution: null });
        continue;
      }
      if (/^https:\/\/\S+\.(mp4|webm)(\?\S*)?$/i.test(raw) && !seen.has(raw)) {
        seen.add(raw);
        out.push({ url: raw, embedUrl: raw, thumbnailUrl: null, title, provider, attribution: null });
      }
    }
  }
  return out;
}

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const words = (s: string) => s.normalize("NFKD").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** The brand's channel: "Sony", "Sony UK", "Sony | Official", "SonyElectronics". */
export function channelMatchesBrand(channel: string, brand: string): boolean {
  const c = norm(channel);
  const b = norm(brand);
  return b.length >= 2 && (c === b || c.startsWith(b) || (c.includes(b) && b.length >= 4));
}

/** Words that identify the model: anything with a digit, or long title words other than the brand. */
export function modelTokens(title: string, brand: string | null): string[] {
  const brandWords = new Set(words(brand ?? ""));
  const generic = new Set(["with", "for", "and", "the", "new", "black", "white", "silver", "grey", "gray", "blue", "edition", "pack", "inch", "wireless", "bluetooth"]);
  const tokens = words(title).filter((w) => !brandWords.has(w) && !generic.has(w));
  const withDigits = tokens.filter((w) => /\d/.test(w) && w.length >= 2);
  return withDigits.length ? withDigits : tokens.filter((w) => w.length >= 5).slice(0, 3);
}

export function videoMatchesProduct(videoTitle: string, product: Pick<ImportedProduct, "title" | "brand">): boolean {
  const tokens = modelTokens(product.title, product.brand);
  if (!tokens.length) return false;
  const have = new Set(words(videoTitle));
  const joined = norm(videoTitle);
  const hits = tokens.filter((t) => have.has(t) || joined.includes(t)).length;
  return hits >= Math.min(2, tokens.length);
}

interface YtSearch {
  items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }>;
}

export class YouTubeFinder {
  private searches = 0;
  private readonly key: string | undefined;
  private readonly maxSearches: number;

  constructor(env: Env) {
    this.key = env.YOUTUBE_API_KEY;
    // A search costs 100 of the 10,000 free daily quota units.
    this.maxSearches = Number(env.YOUTUBE_MAX_SEARCHES_PER_RUN ?? 20);
  }

  get enabled(): boolean {
    return Boolean(this.key);
  }

  get exhausted(): boolean {
    return this.searches >= this.maxSearches;
  }

  async find(product: Pick<ImportedProduct, "title" | "brand">): Promise<Video | null> {
    if (!this.key || !product.brand || this.exhausted) return null;
    this.searches++;
    const q = [product.brand, ...modelTokens(product.title, product.brand)].join(" ");
    const params = new URLSearchParams({
      part: "snippet", type: "video", videoEmbeddable: "true", safeSearch: "strict",
      maxResults: "10", q, key: this.key,
    });
    const data = await getJson<YtSearch>(`https://www.googleapis.com/youtube/v3/search?${params}`);
    for (const item of data.items ?? []) {
      const id = item.id?.videoId;
      const title = item.snippet?.title ?? "";
      const channel = item.snippet?.channelTitle ?? "";
      if (id && channelMatchesBrand(channel, product.brand) && videoMatchesProduct(title, product)) {
        return youtubeVideo(id, title, channel, "youtube");
      }
    }
    return null;
  }
}
