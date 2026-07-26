// jsdom で index.html + app.js を実際に読み込み、表示結果を検証する。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");

// ---- ページを1度だけ組み立てる -------------------------------------------
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", err => {
  throw err;
});

const dom = new JSDOM(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"), {
  runScripts: "outside-only",
  virtualConsole,
  url: "http://localhost/",
});
const { window } = dom;

// fetch はローカルファイル読み込みに差し替える
window.fetch = url =>
  Promise.resolve({
    json: () => Promise.resolve(JSON.parse(fs.readFileSync(path.join(ROOT, url), "utf8"))),
  });

window.eval(fs.readFileSync(path.join(ROOT, "app.js"), "utf8"));

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const $ = sel => window.document.querySelector(sel);
const all = sel => [...window.document.querySelectorAll(sel)];
const txt = sel => ($(sel) ? $(sel).textContent.replace(/\s+/g, " ").trim() : "");
const flat = sel => txt(sel).replace(/\s+/g, "");

// 入力 → デバウンス(300ms)待ち
async function type(sel, value) {
  const el = $(sel);
  el.value = value;
  el.dispatchEvent(new window.Event("input", { bubbles: true }));
  await wait(400);
}

function click(el) {
  el.dispatchEvent(new window.Event("click", { bubbles: true }));
}

test.before(async () => {
  await wait(300); // JSON読み込み完了待ち
});

// ---- 技名 → 覚えるポケモン ----------------------------------------------
test("技名検索: 技情報・説明文・習得ポケモンのリンクが出る", async () => {
  await type("#moveInput", "げきりん");

  const info = flat("#moveInfo");
  assert.match(info, /^げきりん/);
  assert.ok(info.includes("ドラゴン") && info.includes("物理"));
  assert.ok(info.includes("威力120"));
  assert.ok(info.includes("命中100"));
  assert.ok(info.includes("範囲一体選択"));
  assert.ok(info.includes("接触する"));
  assert.ok($("#moveInfo .move-desc").textContent.includes("あばれ"), "ROM内説明文が出る");

  const items = all("#moveResult li");
  assert.equal(items.length, 24);
  assert.match(txt("#moveCount"), /覚えるポケモン 24体/);

  const link = $("#moveResult a.pokemon-link");
  assert.match(link.href, /^https:\/\/w\.atwiki\.jp\/altair1\/pages\/\d+\.html$/);
  assert.equal(link.target, "_blank");
});

test("技名検索: ローマ字・ひらがな入力でもカタカナ技に当たる", async () => {
  await type("#moveInput", "えなじーぼーる");
  assert.match(flat("#moveInfo"), /^エナジーボール/);

  await type("#moveInput", "gekirin");
  assert.match(flat("#moveInfo"), /^げきりん/);
});

test("技名検索: 部分一致は候補チップで切り替えられる", async () => {
  await type("#moveInput", "ぼーる");
  const chips = all("#moveCandidates .chip");
  assert.ok(chips.length > 1, "複数候補が並ぶ");

  const target = chips.find(c => c.textContent === "エナジーボール");
  assert.ok(target, "候補にエナジーボールがある");
  click(target);
  assert.match(flat("#moveInfo"), /^エナジーボール/);
  assert.equal($("#moveCandidates .chip.active").textContent, "エナジーボール");
});

test("技名検索: 威力・命中0は — と必中で表示する", async () => {
  await type("#moveInput", "みがわり");
  const info = flat("#moveInfo");
  assert.ok(info.includes("威力—"));
  assert.ok(info.includes("命中必中"));
  assert.ok(info.includes("変化"));
});

test("技名検索: 固定ダメージ技は固定値と仕様を表示する", async () => {
  await type("#moveInput", "ソニックブーム");
  const info = flat("#moveInfo");
  assert.ok(info.includes("威力20"), "fixed_valueを威力欄に出す");
  assert.ok(info.includes("固定ダメージ"));
});

test("技名検索: 全体技は範囲を相手2体と表示する", async () => {
  await type("#moveInput", "じしん");
  assert.ok(flat("#moveInfo").includes("範囲相手2体"));
});

test("技名検索: 存在しない技名は候補なし", async () => {
  await type("#moveInput", "そんなわざはない");
  assert.match(txt("#moveResult"), /候補なし/);
  assert.equal(txt("#moveInfo"), "");
});

test("技名検索: 1文字では検索しない", async () => {
  await type("#moveInput", "あ");
  assert.equal(txt("#moveResult"), "");
  assert.equal(txt("#moveInfo"), "");
  assert.equal(txt("#moveCount"), "");
});

// ---- 技AND検索 -----------------------------------------------------------
test("AND検索: 両方の技情報と積集合を出す", async () => {
  await type("#andMove1", "げきりん");
  await type("#andMove2", "つるぎのまい");

  const cards = all("#andInfo .move-card");
  assert.equal(cards.length, 2);
  assert.match(cards[0].textContent, /げきりん/);
  assert.match(cards[1].textContent, /つるぎのまい/);

  const items = all("#andResult li");
  assert.equal(items.length, 15);
  assert.match(txt("#andCount"), /両方覚えるポケモン 15体/);

  // 積集合であることをデータ側からも確認する
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, "all_pokemon_data.json"), "utf8"));
  const expected = data
    .filter(p => p.moves.includes("げきりん") && p.moves.includes("つるぎのまい"))
    .map(p => p.name);
  assert.deepEqual(items.map(li => li.textContent.trim().replace(/(くさ|ほのお|みず|でんき|こおり|かくとう|どく|じめん|ひこう|エスパー|むし|いわ|ゴースト|ドラゴン|あく|はがね|フェアリー|ノーマル)+$/, "")), expected);
});

test("AND検索: 片方が存在しない技名なら候補なし", async () => {
  await type("#andMove1", "げきりん");
  await type("#andMove2", "そんなわざはない");
  assert.match(txt("#andResult"), /候補なし/);
});

// ---- ポケモン名 → 覚える技 ----------------------------------------------
test("ポケモン検索: プロフィールと覚える技一覧を出す", async () => {
  await type("#pokemonInput", "ばじーる");

  const profile = txt("#pokemonProfile");
  assert.match(profile, /^バジール/);
  assert.match(profile, /特性: しんりょく \/ せいでんき/);
  assert.match(profile, /体重: 6.3kg/);
  assert.match(profile, /種族値: HP 50 .* 素早さ 59（合計 308）/);
  assert.match($("#pokemonProfile a.pokemon-link").href, /pages\/681\.html$/);

  const items = all("#pokemonResult li");
  assert.equal(items.length, 71);
  assert.match(txt("#pokemonCount"), /覚える技 71件/);
  assert.match($("#pokemonResult .move-summary").textContent, /物理 \/ 威力90 \/ 命中85/);
});

test("ポケモン検索: 技をクリックすると技情報と説明文が開く", async () => {
  await type("#pokemonInput", "ばじーる");

  const row = $("#pokemonResult .move-name.expandable");
  const detail = row.parentElement.querySelector(".move-detail");
  assert.ok(!detail.classList.contains("show"), "初期状態は閉じている");

  click(row);
  assert.ok(detail.classList.contains("show"), "クリックで開く");
  assert.ok(detail.querySelector(".move-desc"), "説明文が含まれる");
  assert.ok(detail.textContent.replace(/\s+/g, "").includes("威力90"), "技情報が含まれる");

  click(row);
  assert.ok(!detail.classList.contains("show"), "もう1度クリックで閉じる");
});

test("ポケモン検索: 覚える技をタイプで絞り込める", async () => {
  await type("#pokemonInput", "ばじーる");
  await type("#moveFilter", "でんき");

  const items = all("#pokemonResult li");
  assert.ok(items.length > 0 && items.length < 71);
  assert.match(txt("#pokemonCount"), new RegExp(`覚える技 ${items.length} / 71件`));
  items.forEach(li => assert.match(li.textContent, /でんき/));

  await type("#moveFilter", "");
  assert.equal(all("#pokemonResult li").length, 71);
});

test("ポケモン検索: wikiに個別ページが無いポケモンはリンクを張らない", async () => {
  await type("#pokemonInput", "ルナトーン");
  assert.match(txt("#pokemonProfile"), /^ルナトーン/);
  assert.equal($("#pokemonProfile a.pokemon-link"), null);
  assert.ok(all("#pokemonResult li").length > 0, "技一覧は出る");
});

test("ポケモン検索: 存在しない名前は候補なし", async () => {
  await type("#pokemonInput", "そんなポケモンはいない");
  assert.match(txt("#pokemonResult"), /候補なし/);
});

// ---- データ整合性 --------------------------------------------------------
test("データ: 習得技がすべて技データに存在する", () => {
  const pokemon = JSON.parse(fs.readFileSync(path.join(ROOT, "all_pokemon_data.json"), "utf8"));
  const moves = JSON.parse(fs.readFileSync(path.join(ROOT, "pokemon_moves.json"), "utf8"));
  const known = new Set(moves.map(m => m.name));
  const missing = new Set();
  pokemon.forEach(p => p.moves.forEach(n => known.has(n) || missing.add(n)));
  assert.deepEqual([...missing], []);
});

test("データ: 技はすべて説明文を持つ", () => {
  const moves = JSON.parse(fs.readFileSync(path.join(ROOT, "pokemon_moves.json"), "utf8"));
  assert.deepEqual(moves.filter(m => !m.description).map(m => m.name), []);
});

test("データ: リンク表のURLと名前が想定どおり", () => {
  const pokemon = JSON.parse(fs.readFileSync(path.join(ROOT, "all_pokemon_data.json"), "utf8"));
  const links = JSON.parse(fs.readFileSync(path.join(ROOT, "pokemon_links.json"), "utf8"));
  const names = new Set(pokemon.map(p => p.name));
  Object.entries(links).forEach(([name, url]) => {
    assert.ok(names.has(name), `${name} はポケモンデータに存在する`);
    assert.match(url, /^https:\/\/w\.atwiki\.jp\/altair1\/pages\/\d+\.html$/);
  });
  assert.ok(Object.keys(links).length >= 280, "大半のポケモンにリンクがある");
});
