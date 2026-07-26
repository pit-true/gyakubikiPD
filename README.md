# 逆引きPD

プロキオン・デネブ用の技逆引きWebアプリです。
[gyakubikiVega](https://github.com/pit-true/gyakubikiVega) と同じ3つの検索に加えて、
技情報（タイプ・分類・威力・命中・範囲・接触・特殊仕様）とROM内の技説明文を表示します。

公開URL: https://pit-true.github.io/gyakubikiPD/

## 起動（ローカル）

JSONを読み込むため、ローカルHTTPサーバーから開きます。

```powershell
python -m http.server 8765
```

ブラウザで `http://127.0.0.1:8765/` を開いてください。

## 機能

### 技名 → 覚えるポケモン

技名を2文字以上入力すると、その技の技情報カード（技名・タイプ・分類・威力・命中・範囲・接触・
特殊仕様・ROM内説明文）と、覚えるポケモンの一覧を表示します。
部分一致が複数ある場合は候補チップが並び、クリックで切り替えられます。

### 技AND検索 → 両方覚えるポケモン

2つの技を入力すると、両方の技情報カードと、両方を覚えるポケモンの一覧を表示します。

### ポケモン名 → 覚える技

ポケモン名を入力すると、タイプ・特性・体重・種族値と覚える技の一覧を表示します。
各技は「分類 / 威力 / 命中」の要約つきで並び、クリックすると技情報カードと説明文が開きます。
一覧はさらに技名・ローマ字・タイプで絞り込めます。

### 入力について

- 技名・ポケモン名は カタカナ / ひらがな / ローマ字 のどれでも検索できます
  （`エナジーボール` = `えなじーぼーる`、`げきりん` = `gekirin`）
- 2文字以上の入力、300msの入力停止後に検索します
- 完全一致 → 前方一致 → 部分一致 の順に候補を並べます

## 技情報の表示ルール

| 表示 | 元データ |
| --- | --- |
| 威力 `—` | `power` が 0（変化技など） |
| 命中 `必中` | `accuracy` が 0（命中判定なし） |
| 威力 `20` / `レベル依存` | 固定ダメージ技は `fixed_value` を表示 |
| 範囲 `相手2体` | `target` が 2（ダブルの全体技） |
| 仕様 `2〜5回攻撃` など | `class` が `standard` 以外のとき補足を表示 |

## ポケモンのリンク

検索結果のポケモン名は
[攻略情報PD/種族値一覧](https://w.atwiki.jp/altair1/pages/670.html)
の一覧表から抽出した個別ページ（`攻略情報PD/ポケモン図鑑PD/<ポケモン名>`）へリンクします。

一覧表を再取得して `pokemon_links.json` を作り直す場合:

```powershell
python tools/build_pokemon_links.py
```

一覧表のリンクには実在ページ（`pages/<id>.html`）と未作成ページの赤リンク（`?page=...`）があり、
実在ページのみを採用します。2026年7月時点で313体中286体にリンクが付き、残りは
リンクなし（点線の下線）で表示されます。

- 個別ページ未作成（13体）: リープン、ルナトーン、ソルロック、アスリスク、プラネム、キャンペル、
  ガレキダマ、ワラコゾウ、ジーランス、セルシィ、プレシオン、ラプラス、コータス
- 一覧表に未掲載（14体）: リーティン、リーテイル、アクタシ、レクオレ、タテボーシ、ホムロソク、
  ワラガシラ、ダンカンス、シャーモン、ドサーモン、セルディー、デリバード、プレゼンタ、ストータス

## テスト

Node.js 20以降で実行します。

```powershell
npm install
npm test
```

jsdomで `index.html` と `app.js` を実際に読み込み、検索・技情報表示・リンク生成・
データ整合性を `node:test` で検証しています。

## 構成

- `index.html`: 画面
- `searchmove_style.css`: レイアウト
- `app.js`: 検索と表示
- `all_pokemon_data.json`: ポケモンデータ313体（種族値・タイプ・特性・体重・習得技）
- `pokemon_moves.json`: 技データ652件（タイプ・分類・威力・命中・範囲・接触・ROM内説明文）
- `pokemon_links.json`: ポケモン名 → wiki個別ページURL
- `tools/build_pokemon_links.py`: `pokemon_links.json` の生成スクリプト
- `test/ui.test.js`: jsdomによる表示テスト

## データ出典

- ポケモン・技データ: [pit-true/katinukiPD](https://github.com/pit-true/katinukiPD)
  の `all_pokemon_data.json` / `pokemon_moves.json`
- ポケモンのリンク先: [攻略情報PD/種族値一覧](https://w.atwiki.jp/altair1/pages/670.html)
- 画面構成の参照元: [pit-true/gyakubikiVega](https://github.com/pit-true/gyakubikiVega)
