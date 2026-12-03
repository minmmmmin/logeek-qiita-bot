import { XMLParser } from "fast-xml-parser";

export interface Env {
  NOTIFIED_ARTICLES: KVNamespace;
  DISCORD_WEBHOOK_URL: string;
}

type FeedKind = "advent" | "org";

/** 監視するフィード。来年のアドカレなどはここに1行足せばよい */
const FEEDS: { kind: FeedKind; url: string }[] = [
  { kind: "advent", url: "https://qiita.com/advent-calendar/2026/logeek/feed" },
  { kind: "org", url: "https://qiita.com/organizations/logeek/activities.atom" },
];

const INITIALIZED_KEY = "meta:initialized";
const ARTICLE_KEY_PREFIX = "article:";

interface Article {
  url: string;
  title: string;
  author: string;
  published: string;
  summary: string;
  kinds: Set<FeedKind>;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  isArray: (name) => name === "entry" || name === "link",
});

const text = (v: unknown): string =>
  typeof v === "object" && v !== null ? String((v as Record<string, unknown>)["#text"] ?? "") : String(v ?? "");

async function fetchFeed(url: string): Promise<Omit<Article, "kinds">[]> {
  const res = await fetch(url, { headers: { "User-Agent": "logeek-qiita-bot (Cloudflare Workers)" } });
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  const entries: any[] = parser.parse(await res.text())?.feed?.entry ?? [];

  return entries.flatMap((e) => {
    const link = (e.link ?? []).find((l: any) => (l["@_rel"] ?? "alternate") === "alternate");
    const articleUrl: string | undefined = link?.["@_href"];
    if (!articleUrl) return [];
    return [
      {
        url: articleUrl,
        title: text(e.title),
        author: text(e.author?.name),
        published: text(e.published),
        summary: text(e.content),
      },
    ];
  });
}

/** 全フィードを取得し、記事URLで重複除去する（どのフィードに載っていたかは kinds に残す） */
async function collectArticles(): Promise<Article[]> {
  // 1つでも取得に失敗したら今回は何もしない（ラベルの誤判定や取りこぼしを防ぐ。次のCronで再試行）
  const results = await Promise.all(FEEDS.map(async (f) => ({ kind: f.kind, entries: await fetchFeed(f.url) })));

  const byUrl = new Map<string, Article>();
  for (const { kind, entries } of results) {
    for (const e of entries) {
      const existing = byUrl.get(e.url);
      if (existing) existing.kinds.add(kind);
      else byUrl.set(e.url, { ...e, kinds: new Set([kind]) });
    }
  }
  // 古い順に通知する
  return [...byUrl.values()].sort((a, b) => a.published.localeCompare(b.published));
}

function truncate(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function buildPayload(a: Article) {
  const isAdvent = a.kinds.has("advent");
  return {
    username: "LoGeek Qiita",
    // 記事タイトルなどに含まれる @everyone 等でメンションが飛ばないようにする
    allowed_mentions: { parse: [] },
    embeds: [
      {
        author: { name: isAdvent ? "🎄 LoGeek Advent Calendar 2026 が投稿されました！" : "📝 LoGeek 新着記事 が投稿されました！" },
        title: truncate(a.title, 256),
        url: a.url,
        description: truncate(a.summary, 300),
        color: isAdvent ? 0xc0392b : 0x55c500,
        fields: [{ name: "著者", value: `[@${a.author}](https://qiita.com/${a.author})`, inline: true }],
        timestamp: a.published ? new Date(a.published).toISOString() : undefined,
        footer: { text: "Qiita" },
      },
    ],
  };
}

async function postToDiscord(webhookUrl: string, payload: unknown): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) return;
    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((r) => setTimeout(r, Math.ceil((body.retry_after ?? 1) * 1000)));
      continue;
    }
    throw new Error(`Discord webhook failed: ${res.status} ${await res.text()}`);
  }
  throw new Error("Discord webhook failed: rate limited too many times");
}

export async function run(env: Env): Promise<{ initialized: boolean; notified: string[] }> {
  const articles = await collectArticles();
  const isFirstRun = (await env.NOTIFIED_ARTICLES.get(INITIALIZED_KEY)) === null;

  // 初回は既存記事を通知済みとして登録するだけ（過去記事が一気に流れるのを防ぐ）
  if (isFirstRun) {
    await Promise.all(articles.map((a) => env.NOTIFIED_ARTICLES.put(ARTICLE_KEY_PREFIX + a.url, a.published)));
    await env.NOTIFIED_ARTICLES.put(INITIALIZED_KEY, new Date().toISOString());
    console.log(`Initialized with ${articles.length} existing articles`);
    return { initialized: true, notified: [] };
  }

  const notified: string[] = [];
  for (const a of articles) {
    const key = ARTICLE_KEY_PREFIX + a.url;
    if ((await env.NOTIFIED_ARTICLES.get(key)) !== null) continue;
    await postToDiscord(env.DISCORD_WEBHOOK_URL, buildPayload(a));
    // 通知に成功してから記録する（失敗したら次のCronで再送される）
    await env.NOTIFIED_ARTICLES.put(key, a.published);
    notified.push(a.url);
    console.log(`Notified: ${a.title} ${a.url}`);
  }
  return { initialized: false, notified };
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(run(env));
  },
} satisfies ExportedHandler<Env>;
