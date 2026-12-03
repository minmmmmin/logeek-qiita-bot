# logeek-qiita-bot

LoGeek の Qiita 記事（アドカレ + Organization）が投稿されたら Discord に通知する Cloudflare Worker。

## 構成

```
Cron Trigger (5分ごと)
  → Worker: アドカレフィード + Organizationフィードを取得
  → 記事URLで重複除去 → KVで通知済み判定
  → Discord Webhook に Embed 投稿 → KV に記録
```

- 監視フィードは `src/index.ts` の `FEEDS` で管理（来年のアドカレはここに1行追加）
- アドカレに載っている記事は「🎄 LoGeek Advent Calendar」、それ以外は「📝 LoGeek 新着記事」として通知
- 初回実行時は既存記事を通知済みとして登録するだけで、通知はしない
- 通知に成功した記事だけを記録するので、失敗した記事は次の Cron で再送される
- フィードの取得に1つでも失敗したら、その回は何もしない

## セットアップ

```bash
npm install
npx wrangler login
npx wrangler kv namespace create NOTIFIED_ARTICLES   # 出力された id を wrangler.jsonc に貼る
npx wrangler secret put DISCORD_WEBHOOK_URL          # Webhook URL を入力
npm run deploy
```

## ローカル開発

```bash
cp .dev.vars.example .dev.vars   # Webhook URL を書く（Git には入れない）
npm run dev
curl "http://localhost:8787/__scheduled"   # Cron を手動で発火
```

1回目は初期化だけで、2回目以降に新着があれば通知される。初期化をやり直すときは、ローカルの KV を消す（`rm -rf .wrangler/state`）。

## 運用

- ログ: `npx wrangler tail`
- 通知済み記録のリセット（本番）: `meta:initialized` と `article:*` のキーを `wrangler kv key delete --binding NOTIFIED_ARTICLES --remote` で削除
