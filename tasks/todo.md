# LoGeek Qiita 通知Bot

- [x] プロジェクト作成・依存インストール（wrangler 4.170, fast-xml-parser 5.12）
- [x] Worker 実装（フィード取得・URL重複除去・KV・Discord Embed）
- [x] 型チェック
- [x] モック Webhook でローカル動作確認
- [x] README
- [x] KV 作成・secret 登録・デプロイ（Cloudflare アカウントで実施）

## Review
- 1回目の Cron: 既存4件を KV に登録、通知0件
- KV から2件を削除して2回目: 2件だけ通知（アドカレ記事は🎄、Organizationのみの記事は📝のラベル）
- 3回目: 再通知なし
