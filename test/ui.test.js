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

// バージョン切り替え（both / procyon / deneb）
function selectVersion(value) {
  const radio = $(`#versionSelect input[value="${value}"]`);
  radio.checked = true;
  radio.dispatchEvent(new window.Event("change", { bubbles: true }));
}

const pokemonJson = JSON.parse(fs.readFileSync(path.join(ROOT, "all_pokemon_data.json"), "utf8"));
const moveJson = JSON.parse(fs.readFileSync(path.join(ROOT, "pokemon_moves.json"), "utf8"));
const moveById = new Map(moveJson.map(move => [move.id, move]));

// 版ごとの習得技（app.js とは独立にデータから組み立てる）
function movesIn(p, version) {
  if (version === "procyon") return p.moves.filter(n => !p.deneb_only.includes(n));
  if (version === "deneb") return p.moves.filter(n => !p.procyon_only.includes(n));
  return p.moves;
}

function moveIdsIn(p, version) {
  if (version === "procyon") return p.move_ids.filter(id => !p.deneb_only_ids.includes(id));
  if (version === "deneb") return p.move_ids.filter(id => !p.procyon_only_ids.includes(id));
  return p.move_ids;
}

function expectedLearnersById(moveIds, version) {
  const versions = version === "both" ? ["procyon", "deneb"] : [version];
  return pokemonJson
    .filter(p => versions.some(v => moveIds.every(id => moveIdsIn(p, v).includes(id))))
    .map(p => p.name);
}

// 指定の技をすべて「同じ版で」覚えるポケモン名
function expectedLearners(moveNames, version) {
  const versions = version === "both" ? ["procyon", "deneb"] : [version];
  return pokemonJson
    .filter(p => versions.some(v => moveNames.every(n => movesIn(p, v).includes(n))))
    .map(p => p.name);
}

const NAME_OF_ITEM = li =>
  li.textContent
    .trim()
    .replace(/(プロキオン|デネブ)のみ$/, "")
    .replace(/(くさ|ほのお|みず|でんき|こおり|かくとう|どく|じめん|ひこう|エスパー|むし|いわ|ゴースト|ドラゴン|あく|はがね|フェアリー|ノーマル)+$/, "")
    .trim();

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

test("技名検索: 同名のにらみつける2種を技IDで区別する", async () => {
  selectVersion("both");
  await type("#moveInput", "にらみつける");

  const chips = all("#moveCandidates .chip");
  assert.deepEqual(chips.map(chip => chip.textContent), [
    "にらみつける（ノーマル・変化 / ID 43）",
    "にらみつける（どく・変化 / ID 551）",
  ]);
  assert.match(flat("#moveInfo"), /にらみつけるノーマル変化技ID43/);
  assert.deepEqual(all("#moveResult li").map(NAME_OF_ITEM), expectedLearnersById([43], "both"));

  click(chips[1]);
  const info = flat("#moveInfo");
  assert.match(info, /にらみつけるどく変化技ID551/);
  assert.match(info, /いわタイプにする/);
  assert.match(txt("#moveResult"), /この技を覚えるポケモンはいません/);
});

test("技名検索: 同名のウインドミル2種を分類と習得者で区別する", async () => {
  selectVersion("both");
  await type("#moveInput", "ウインドミル");

  const chips = all("#moveCandidates .chip");
  assert.deepEqual(chips.map(chip => chip.textContent), [
    "ウインドミル（くさ・物理 / ID 561）",
    "ウインドミル（くさ・特殊 / ID 566）",
  ]);
  assert.match(flat("#moveInfo"), /ウインドミルくさ物理技ID561/);
  assert.deepEqual(all("#moveResult li").map(NAME_OF_ITEM), expectedLearnersById([561], "both"));

  click(chips[1]);
  const info = flat("#moveInfo");
  assert.match(info, /ウインドミルくさ特殊技ID566/);
  assert.match(info, /あいてのすばやささげて/);
  assert.deepEqual(all("#moveResult li").map(NAME_OF_ITEM), ["フーピー", "フーピャン"]);
});

test("技名検索: 威力・命中0は — と必中で表示する", async () => {
  await type("#moveInput", "みがわり");
  const info = flat("#moveInfo");
  assert.ok(info.includes("威力—"));
  assert.ok(info.includes("命中必中"));
  assert.ok(info.includes("変化"));
});

test("技名検索: めざめるパワーは威力60固定で、変化するのはタイプだけ", async () => {
  await type("#moveInput", "めざめるパワー");
  const info = flat("#moveInfo");
  assert.ok(info.includes("威力60"), "威力は技データどおり60固定");
  assert.ok(info.includes("仕様:個体値でタイプが変化"), "威力変動はROM側で撤廃済み");
  assert.ok(!info.includes("威力が変化"), "威力が変わるとは書かない");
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
  assert.deepEqual(items.map(NAME_OF_ITEM), expectedLearners(["げきりん", "つるぎのまい"], "both"));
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

// ---- バージョン切り替え --------------------------------------------------
test("バージョン: プロキオンを選ぶとROMどおりの習得技だけになる", async () => {
  // ドサーモンはプロキオン版のROM上 教え技7つしか覚えない
  selectVersion("procyon");
  await type("#pokemonInput", "ドサーモン");
  assert.deepEqual(
    all("#pokemonResult li").map(li => li.querySelector(".move-label").textContent),
    ["めざめるパワー", "いびき", "まもる", "ヘドロばくだん", "だいちのちから", "あまごい", "あられ"]
  );
  assert.match(txt("#pokemonCount"), /覚える技 7件/);

  selectVersion("deneb");
  assert.deepEqual(
    all("#pokemonResult li").map(li => li.querySelector(".move-label").textContent),
    ["ねごと", "すなあらし", "ハイドロポンプ", "れいとうビーム", "ぶちこわす"]
  );

  selectVersion("both");
  assert.equal(all("#pokemonResult li").length, 12);
});

test("バージョン: 両方表示では片方の版だけの技に版名が付く", async () => {
  selectVersion("both");
  await type("#pokemonInput", "ドサーモン");

  const rows = all("#pokemonResult li").map(li => ({
    name: li.querySelector(".move-label").textContent,
    badge: li.querySelector(".ver-badge") ? li.querySelector(".ver-badge").textContent : null,
  }));
  assert.equal(rows.find(r => r.name === "めざめるパワー").badge, "プロキオンのみ");
  assert.equal(rows.find(r => r.name === "ハイドロポンプ").badge, "デネブのみ");
  assert.equal(rows.filter(r => r.badge).length, 12, "ドサーモンは全技が版限定");

  // 両版で覚える技にはバッジを付けない
  await type("#pokemonInput", "ばじーる");
  const both = all("#pokemonResult li").filter(li => !li.querySelector(".ver-badge"));
  assert.ok(both.length > 0, "両版共通の技にはバッジが付かない");
});

test("バージョン: 技→ポケモンが選んだ版で絞られる", async () => {
  selectVersion("procyon");
  await type("#moveInput", "いびき");
  const procyon = all("#moveResult li").map(NAME_OF_ITEM);
  assert.deepEqual(procyon, expectedLearners(["いびき"], "procyon"));
  assert.match(txt("#moveCount"), new RegExp(`覚えるポケモン ${procyon.length}体`));

  selectVersion("deneb");
  const deneb = all("#moveResult li").map(NAME_OF_ITEM);
  assert.deepEqual(deneb, expectedLearners(["いびき"], "deneb"));
  assert.ok(deneb.length < procyon.length, "いびきの習得者は版で大きく違う");

  selectVersion("both");
  assert.deepEqual(all("#moveResult li").map(NAME_OF_ITEM), expectedLearners(["いびき"], "both"));
  // 両方表示では片方の版でしか覚えないポケモンに版名が付く
  const badged = all("#moveResult li").filter(li => li.querySelector(".ver-badge"));
  assert.ok(badged.length > 0);
  badged.forEach(li => assert.match(li.querySelector(".ver-badge").textContent, /^(プロキオン|デネブ)のみ$/));
});

test("AND検索: 版をまたいだ技の組み合わせは成立させない", async () => {
  selectVersion("both");
  await type("#andMove1", "めざめるパワー");
  await type("#andMove2", "ハイドロポンプ");

  const names = all("#andResult li").map(NAME_OF_ITEM);
  assert.deepEqual(names, expectedLearners(["めざめるパワー", "ハイドロポンプ"], "both"));

  // ドサーモンはめざめるパワーがプロキオン版のみ、ハイドロポンプがデネブ版のみ。
  // 単純に和集合で見ると引っかかるが、1つの版では両立しないので出してはいけない。
  const naive = pokemonJson
    .filter(p => p.moves.includes("めざめるパワー") && p.moves.includes("ハイドロポンプ"))
    .map(p => p.name);
  assert.ok(naive.includes("ドサーモン"), "和集合なら引っかかる組み合わせ");
  assert.ok(!names.includes("ドサーモン"), "版をまたいだ組み合わせは除外される");
  assert.ok(names.length < naive.length);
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

test("データ: 全習得技をIDで参照し、同名技4件を保持している", () => {
  assert.equal(moveJson.length, 654);
  assert.equal(moveById.size, moveJson.length, "技IDが重複していない");

  pokemonJson.forEach(p => {
    assert.ok(Array.isArray(p.move_ids), `${p.name}にmove_idsがある`);
    assert.ok(Array.isArray(p.procyon_only_ids), `${p.name}にprocyon_only_idsがある`);
    assert.ok(Array.isArray(p.deneb_only_ids), `${p.name}にdeneb_only_idsがある`);
    p.move_ids.forEach(id => assert.ok(moveById.has(id), `${p.name}: 技ID ${id}の詳細がある`));
    assert.deepEqual(
      [...new Set(p.move_ids.map(id => moveById.get(id).name))],
      p.moves,
      `${p.name}: IDから技名を復元できる`,
    );
  });

  assert.deepEqual(moveJson.filter(move => move.name === "にらみつける").map(move => move.id), [43, 551]);
  assert.deepEqual(moveJson.filter(move => move.name === "ウインドミル").map(move => move.id), [561, 566]);
  assert.equal(expectedLearnersById([551], "both").length, 0);
  assert.deepEqual(expectedLearnersById([566], "both"), ["フーピー", "フーピャン"]);
});

test("データ: 版別の習得技が moves の内訳になっている", () => {
  pokemonJson.forEach(p => {
    const union = new Set(p.moves);
    assert.ok(Array.isArray(p.procyon_only) && Array.isArray(p.deneb_only), `${p.name} に版別データがある`);
    p.procyon_only.forEach(n => assert.ok(union.has(n), `${p.name}: ${n} が moves にない`));
    p.deneb_only.forEach(n => assert.ok(union.has(n), `${p.name}: ${n} が moves にない`));
    const overlap = p.procyon_only.filter(n => p.deneb_only.includes(n));
    assert.deepEqual(overlap, [], `${p.name}: 版限定技が両方に入っている`);
    // moves は両版の和集合
    const merged = new Set([...movesIn(p, "procyon"), ...movesIn(p, "deneb")]);
    assert.equal(merged.size, union.size, `${p.name}: moves が和集合になっていない`);
  });
});

test("データ: 習得技の並びがとっくんそうちの一覧順になっている", () => {
  // タイプ順 → 物理/特殊/変化 → 威力降順。秘伝技も末尾ではなく正しい位置に入る
  const procyon = movesIn(pokemonJson.find(p => p.name === "バジール"), "procyon");
  assert.deepEqual(procyon.slice(0, 6),
    ["とっしん", "きりさく", "いあいぎり", "たいあたり", "みねうち", "おんがえし"]);
  assert.equal(procyon.indexOf("いあいぎり"), 2, "秘伝技が末尾に寄せられていない");

  // ヤミクラゲは自身に秘伝互換がなく、進化前から継承して覚える
  const yamikurage = movesIn(pokemonJson.find(p => p.name === "ヤミクラゲ"), "procyon");
  ["いあいぎり", "たきのぼり", "なみのり"].forEach(name =>
    assert.ok(yamikurage.includes(name), `ヤミクラゲが${name}を覚える`));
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
