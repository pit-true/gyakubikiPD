// プロキオン・デネブ 技逆引き
// all_pokemon_data.json / pokemon_moves.json は katinukiPD のデータ、
// pokemon_links.json は 攻略情報PD/種族値一覧 (pages/670.html) から抽出したもの。

let pokemonData = [];
let moveList = [];
let moveById = new Map();
let duplicateMoveNames = new Set();
let pokemonLinks = {};
let learnersCache = new Map();

// 表示対象のバージョン。both は「プロキオン版・デネブ版のどちらかで覚える」。
// プロキオン版とデネブ版では習得技が違うポケモンがいるため、版をまたいだ技の
// 組み合わせをそのまま出さないよう、判定は必ず版ごとに行う。
const VERSIONS = ["procyon", "deneb"];
const VERSION_LABEL = { procyon: "プロキオン", deneb: "デネブ" };
let versionMode = "both";

const CATEGORY_LABEL = { Physical: "物理", Special: "特殊", Status: "変化" };

// 技データの class 別の仕様メモ（威力・命中欄だけでは分からないもの）
const CLASS_LABEL = {
  two_hit: "2回攻撃",
  multi_hit: "2〜5回攻撃",
  two_fold: "条件を満たすと威力2倍",
  variable: "威力が変動する",
  fixed: "固定ダメージ",
  pinch_up: "自分のHPが少ないほど高威力",
  pinch_down: "自分のHPが多いほど高威力",
  weather_ball: "天候でタイプと威力が変化",
  solarbeam: "天候で溜めと威力が変化",
  jibaku: "使用後 自分はひんしになる",
  b_harf: "使用後 自分はひんしになる",
  harf: "相手の残りHPの半分のダメージ",
  noroi: "自分のタイプで効果が変わる",
  itamiwake: "おたがいのHPを分け合う",
  // 第3世代の威力30〜70の変動はプロキオン・デネブでは撤廃済み。
  // ROMの WS_MEZAMERUPOWER (0x0802AE50) はタイプしか計算せず、威力は技データの60固定。
  awaken_power: "個体値でタイプが変化",
  absolute: "2ターン後に攻撃",
  special_case: "ためこんだ回数で威力が変化",
};

const TYPE_COLOR = {
  ノーマル: "#9099a1", ほのお: "#ff9d55", みず: "#4d90d5", でんき: "#f4d23c",
  くさ: "#63bc5a", こおり: "#73cec0", かくとう: "#ce4069", どく: "#ab6ac8",
  じめん: "#d97845", ひこう: "#8fa9de", エスパー: "#fa7179", むし: "#90c12c",
  いわ: "#c7b78b", ゴースト: "#5269ac", ドラゴン: "#0b6dc3", あく: "#5a5465",
  はがね: "#5a8ea1", フェアリー: "#ec8fe6",
};

// ==============================
// 検索用の文字列正規化
// ==============================
function toHiragana(s) {
  return s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

function norm(s) {
  return toHiragana(String(s || "").trim().toLowerCase());
}

// ==============================
// データ読み込み
// ==============================
Promise.all([
  fetch("all_pokemon_data.json").then(r => r.json()),
  fetch("pokemon_moves.json").then(r => r.json()),
  fetch("pokemon_links.json").then(r => r.json()),
])
  .then(([pData, mData, links]) => {
    pokemonData = pData;
    moveList = mData;
    pokemonLinks = links;
    moveById = new Map(moveList.map(m => [m.id, m]));
    const moveNameCounts = new Map();
    moveList.forEach(m => moveNameCounts.set(m.name, (moveNameCounts.get(m.name) || 0) + 1));
    duplicateMoveNames = new Set(
      [...moveNameCounts].filter(([, count]) => count > 1).map(([name]) => name)
    );
    pokemonData.forEach(p => {
      p._n = norm(p.name);
      p._h = norm(p.hiragana);
      p._r = norm(p.romaji);
      const moves = Array.isArray(p.move_ids) ? p.move_ids : [];
      const procyonOnly = new Set(p.procyon_only_ids || []);
      const denebOnly = new Set(p.deneb_only_ids || []);
      p._moves = {
        both: moves,
        procyon: moves.filter(id => !denebOnly.has(id)),
        deneb: moves.filter(id => !procyonOnly.has(id)),
      };
      p._moveSets = {
        both: new Set(p._moves.both),
        procyon: new Set(p._moves.procyon),
        deneb: new Set(p._moves.deneb),
      };
      // その技を片方の版でしか覚えないなら、その版名を持たせる
      p._exclusive = new Map();
      procyonOnly.forEach(id => p._exclusive.set(id, "procyon"));
      denebOnly.forEach(id => p._exclusive.set(id, "deneb"));
    });
    moveList.forEach(m => {
      m._n = norm(m.name);
      m._r = norm(m.romaji);
    });
    console.log(`Loaded ${pokemonData.length} Pokemon / ${moveList.length} moves / ${Object.keys(pokemonLinks).length} links`);
  })
  .catch(err => {
    console.error("Failed to load data:", err);
    ["moveResult", "andResult", "pokemonResult"].forEach(id => {
      document.getElementById(id).innerHTML = "<li>データ読み込みエラー（ローカルHTTPサーバーから開いてください）</li>";
    });
  });

// ==============================
// 検索ロジック
// ==============================
function findMoves(word) {
  const w = norm(word);
  if (w.length < 2) return [];
  const exact = [];
  const prefix = [];
  const partial = [];
  moveList.forEach(m => {
    if (m._n === w || m._r === w) exact.push(m);
    else if (m._n.startsWith(w) || m._r.startsWith(w)) prefix.push(m);
    else if (m._n.includes(w) || m._r.includes(w)) partial.push(m);
  });
  return [...exact, ...prefix, ...partial];
}

function findPokemon(word) {
  const w = norm(word);
  if (w.length < 2) return [];
  const exact = [];
  const prefix = [];
  const partial = [];
  pokemonData.forEach(p => {
    if (p._n === w || p._h === w || p._r === w) exact.push(p);
    else if (p._n.startsWith(w) || p._h.startsWith(w) || p._r.startsWith(w)) prefix.push(p);
    else if (p._n.includes(w) || p._h.includes(w) || p._r.includes(w)) partial.push(p);
  });
  return [...exact, ...prefix, ...partial];
}

// 指定の技をすべて「同じ版で」覚える版の一覧。
// both 表示でも版をまたいだ組み合わせは成立させない。
function versionsKnowingAll(p, moveIds) {
  return VERSIONS.filter(v => moveIds.every(id => p._moveSets[v].has(id)));
}

// 指定の技をすべて覚えるポケモンと、その成立版
function learnersOf(moveIds) {
  const key = [versionMode, ...moveIds].join("|");
  if (learnersCache.has(key)) return learnersCache.get(key);
  const hit = [];
  pokemonData.forEach(p => {
    const versions = versionsKnowingAll(p, moveIds);
    if (versionMode === "both") {
      if (versions.length) hit.push({ pokemon: p, versions });
    } else if (versions.includes(versionMode)) {
      hit.push({ pokemon: p, versions: [versionMode] });
    }
  });
  learnersCache.set(key, hit);
  return hit;
}

function learners(moveId) {
  return learnersOf([moveId]);
}

// ==============================
// 描画パーツ
// ==============================
// 「プロキオンのみ」「デネブのみ」バッジ。both表示のとき、片方の版でしか
// 覚えない技・ポケモンに付けて、実機と食い違って見えないようにする。
function versionBadge(version) {
  const span = document.createElement("span");
  span.className = "ver-badge ver-" + version;
  span.textContent = VERSION_LABEL[version] + "のみ";
  return span;
}

function typeBadge(type) {
  const span = document.createElement("span");
  span.className = "type-badge";
  span.textContent = type;
  span.style.background = TYPE_COLOR[type] || "#888";
  return span;
}

function powerText(move) {
  if (move.class === "fixed") {
    if (move.fixed_value === "level") return "レベル依存";
    if (typeof move.fixed_value === "number") return String(move.fixed_value);
  }
  return move.power > 0 ? String(move.power) : "—";
}

function accuracyText(move) {
  return move.accuracy > 0 ? String(move.accuracy) : "必中";
}

function targetText(move) {
  return move.target === 2 ? "相手2体" : "一体選択";
}

function moveCandidateLabel(move) {
  if (!duplicateMoveNames.has(move.name)) return move.name;
  const category = CATEGORY_LABEL[move.category] || move.category;
  return `${move.name}（${move.type}・${category} / ID ${move.id}）`;
}

// 技情報カード（技名 + 各項目 + ROM内説明文）
function moveInfoCard(move, opts = {}) {
  const card = document.createElement("div");
  card.className = "move-card";

  const head = document.createElement("div");
  head.className = "move-card-head";
  const title = document.createElement("span");
  title.className = "move-card-name";
  title.textContent = move.name;
  head.appendChild(title);
  head.appendChild(typeBadge(move.type));
  const cat = document.createElement("span");
  cat.className = "cat-badge cat-" + move.category.toLowerCase();
  cat.textContent = CATEGORY_LABEL[move.category] || move.category;
  head.appendChild(cat);
  if (duplicateMoveNames.has(move.name)) {
    const id = document.createElement("span");
    id.className = "move-id-badge";
    id.textContent = `技ID ${move.id}`;
    head.appendChild(id);
  }
  if (opts.learnerCount !== undefined) {
    const n = document.createElement("span");
    n.className = "learner-count";
    n.textContent = `${opts.learnerCount}体が習得`;
    head.appendChild(n);
  }
  card.appendChild(head);

  const stats = document.createElement("div");
  stats.className = "move-stats";
  const rows = [
    ["威力", powerText(move)],
    ["命中", accuracyText(move)],
    ["範囲", targetText(move)],
    ["接触", move.contact ? "する" : "しない"],
  ];
  rows.forEach(([k, v]) => {
    const cell = document.createElement("div");
    cell.className = "stat";
    const key = document.createElement("span");
    key.className = "stat-key";
    key.textContent = k;
    const val = document.createElement("span");
    val.className = "stat-val";
    val.textContent = v;
    cell.appendChild(key);
    cell.appendChild(val);
    stats.appendChild(cell);
  });
  card.appendChild(stats);

  if (CLASS_LABEL[move.class]) {
    const spec = document.createElement("div");
    spec.className = "move-spec";
    spec.textContent = "仕様: " + CLASS_LABEL[move.class];
    card.appendChild(spec);
  }

  if (move.description) {
    const desc = document.createElement("div");
    desc.className = "move-desc";
    desc.textContent = move.description;
    card.appendChild(desc);
  }

  return card;
}

// 技1行のまとめ（ポケモン → 技 の一覧用。タイプはバッジで出すので省く）
function moveSummaryText(move) {
  const parts = [
    CATEGORY_LABEL[move.category] || move.category,
    "威力" + powerText(move),
    "命中" + accuracyText(move),
  ];
  return parts.join(" / ");
}

function pokemonListItem(p, versions) {
  const li = document.createElement("li");
  const url = pokemonLinks[p.name];
  if (url) {
    const a = document.createElement("a");
    a.href = url;
    a.textContent = p.name;
    a.className = "pokemon-link";
    a.target = "_blank";
    a.rel = "noopener";
    li.appendChild(a);
  } else {
    const span = document.createElement("span");
    span.className = "pokemon-nolink";
    span.textContent = p.name;
    span.title = "wikiの個別ページが未作成のためリンクなし";
    li.appendChild(span);
  }
  const types = document.createElement("span");
  types.className = "inline-types";
  (p.type || []).forEach(t => types.appendChild(typeBadge(t)));
  li.appendChild(types);
  if (versionMode === "both" && Array.isArray(versions) && versions.length === 1) {
    li.appendChild(versionBadge(versions[0]));
  }
  return li;
}

// 候補チップ（複数ヒット時の選択用）
function renderCandidates(container, items, current, labelOf, onPick) {
  container.innerHTML = "";
  if (items.length <= 1) return;
  const shown = items.slice(0, 30);
  shown.forEach(item => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (item === current ? " active" : "");
    chip.textContent = labelOf(item);
    chip.addEventListener("click", () => onPick(item));
    container.appendChild(chip);
  });
  if (items.length > shown.length) {
    const more = document.createElement("span");
    more.className = "chip-more";
    more.textContent = `他${items.length - shown.length}件`;
    container.appendChild(more);
  }
}

function setMessage(el, text) {
  el.innerHTML = "";
  if (text) {
    const li = document.createElement("li");
    li.className = "message";
    li.textContent = text;
    el.appendChild(li);
  }
}

function debounce(fn, ms) {
  let timer = null;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}

function dataReady(resultEl) {
  if (pokemonData.length === 0) {
    setMessage(resultEl, "データ読み込み中...");
    return false;
  }
  return true;
}

// ==============================
// 技名 → 覚えるポケモン
// ==============================
const moveInput = document.getElementById("moveInput");
const moveCandidates = document.getElementById("moveCandidates");
const moveInfo = document.getElementById("moveInfo");
const moveCount = document.getElementById("moveCount");
const moveResult = document.getElementById("moveResult");
let moveMatches = [];
let currentMove = null;

function showMove(move) {
  currentMove = move;
  moveInfo.innerHTML = "";
  moveResult.innerHTML = "";
  moveCount.textContent = "";
  renderCandidates(moveCandidates, moveMatches, move, moveCandidateLabel, showMove);

  const hit = learners(move.id);
  moveInfo.appendChild(moveInfoCard(move, { learnerCount: hit.length }));

  if (hit.length === 0) {
    setMessage(moveResult, "この技を覚えるポケモンはいません");
    return;
  }
  moveCount.textContent = `覚えるポケモン ${hit.length}体`;
  hit.forEach(h => moveResult.appendChild(pokemonListItem(h.pokemon, h.versions)));
}

const runMoveSearch = debounce(function (word) {
  moveCandidates.innerHTML = "";
  moveInfo.innerHTML = "";
  moveCount.textContent = "";
  moveResult.innerHTML = "";
  currentMove = null;
  if (norm(word).length < 2) return;
  if (!dataReady(moveResult)) return;

  moveMatches = findMoves(word);
  if (moveMatches.length === 0) {
    setMessage(moveResult, `候補なし（${moveList.length}技中0件）`);
    return;
  }
  showMove(moveMatches[0]);
}, 300);

moveInput.addEventListener("input", function () {
  runMoveSearch(this.value);
});

// ==============================
// 技AND検索
// ==============================
const andMove1 = document.getElementById("andMove1");
const andMove2 = document.getElementById("andMove2");
const andCandidates1 = document.getElementById("andCandidates1");
const andCandidates2 = document.getElementById("andCandidates2");
const andInfo = document.getElementById("andInfo");
const andCount = document.getElementById("andCount");
const andResult = document.getElementById("andResult");
let andMatches = [[], []];
let andPicked = [null, null];

function renderAnd() {
  andInfo.innerHTML = "";
  andCount.textContent = "";
  andResult.innerHTML = "";
  renderCandidates(andCandidates1, andMatches[0], andPicked[0], moveCandidateLabel, m => {
    andPicked[0] = m;
    renderAnd();
  });
  renderCandidates(andCandidates2, andMatches[1], andPicked[1], moveCandidateLabel, m => {
    andPicked[1] = m;
    renderAnd();
  });

  const [m1, m2] = andPicked;
  if (!m1 || !m2) {
    if (m1) andInfo.appendChild(moveInfoCard(m1, { learnerCount: learners(m1.id).length }));
    if (m2) andInfo.appendChild(moveInfoCard(m2, { learnerCount: learners(m2.id).length }));
    return;
  }

  andInfo.appendChild(moveInfoCard(m1, { learnerCount: learners(m1.id).length }));
  andInfo.appendChild(moveInfoCard(m2, { learnerCount: learners(m2.id).length }));

  const hit = learnersOf([m1.id, m2.id]);
  if (hit.length === 0) {
    setMessage(andResult, "両方を覚えるポケモンはいません");
    return;
  }
  andCount.textContent = `両方覚えるポケモン ${hit.length}体`;
  hit.forEach(h => andResult.appendChild(pokemonListItem(h.pokemon, h.versions)));
}

const runAndSearch = debounce(function () {
  const words = [andMove1.value, andMove2.value];
  if (!dataReady(andResult)) return;
  andMatches = words.map(w => (norm(w).length >= 2 ? findMoves(w) : []));
  andPicked = andMatches.map(list => list[0] || null);
  andCandidates1.innerHTML = "";
  andCandidates2.innerHTML = "";
  andInfo.innerHTML = "";
  andCount.textContent = "";
  andResult.innerHTML = "";
  if (andMatches.some((list, i) => norm(words[i]).length >= 2 && list.length === 0)) {
    setMessage(andResult, "候補なし（存在しない技名があります）");
    return;
  }
  renderAnd();
}, 300);

andMove1.addEventListener("input", runAndSearch);
andMove2.addEventListener("input", runAndSearch);

// ==============================
// ポケモン名 → 覚える技
// ==============================
const pokemonInput = document.getElementById("pokemonInput");
const pokemonCandidates = document.getElementById("pokemonCandidates");
const pokemonProfile = document.getElementById("pokemonProfile");
const moveFilter = document.getElementById("moveFilter");
const pokemonCount = document.getElementById("pokemonCount");
const pokemonResult = document.getElementById("pokemonResult");
let pokemonMatches = [];
let pickedPokemon = null;

const STAT_LABELS = ["HP", "攻撃", "防御", "特攻", "特防", "素早さ"];

function renderProfile(p) {
  pokemonProfile.innerHTML = "";
  const head = document.createElement("div");
  head.className = "profile-head";
  const url = pokemonLinks[p.name];
  if (url) {
    const a = document.createElement("a");
    a.href = url;
    a.className = "pokemon-link profile-name";
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = p.name;
    head.appendChild(a);
  } else {
    const span = document.createElement("span");
    span.className = "profile-name";
    span.textContent = p.name;
    head.appendChild(span);
  }
  (p.type || []).forEach(t => head.appendChild(typeBadge(t)));
  pokemonProfile.appendChild(head);

  const meta = document.createElement("div");
  meta.className = "profile-meta";
  const stats = (p.basestats || []).map((v, i) => `${STAT_LABELS[i]} ${v}`).join(" / ");
  const total = (p.basestats || []).reduce((a, b) => a + b, 0);
  meta.textContent = `特性: ${(p.ability || []).join(" / ") || "—"}　体重: ${p.weight}kg`;
  pokemonProfile.appendChild(meta);
  const statLine = document.createElement("div");
  statLine.className = "profile-meta";
  statLine.textContent = `種族値: ${stats}（合計 ${total}）`;
  pokemonProfile.appendChild(statLine);
}

function renderPokemonMoves() {
  pokemonResult.innerHTML = "";
  pokemonCount.textContent = "";
  if (!pickedPokemon) return;

  const all = pickedPokemon._moves[versionMode];
  if (all.length === 0) {
    setMessage(pokemonResult, "技データなし");
    return;
  }
  const f = norm(moveFilter.value);
  const shown = f
    ? all.filter(moveId => {
        const m = moveById.get(moveId);
        return m && (norm(m.name).includes(f) || m._r.includes(f) || norm(m.type).includes(f));
      })
    : all;

  pokemonCount.textContent = f
    ? `覚える技 ${shown.length} / ${all.length}件`
    : `覚える技 ${all.length}件`;

  if (shown.length === 0) {
    setMessage(pokemonResult, "絞り込み条件に合う技なし");
    return;
  }

  shown.forEach(moveId => {
    const li = document.createElement("li");
    const move = moveById.get(moveId);
    const row = document.createElement("span");
    row.className = "move-name";
    const label = document.createElement("span");
    label.className = "move-label";
    label.textContent = move ? move.name : `技ID ${moveId}`;
    row.appendChild(label);

    if (!move) {
      row.appendChild(document.createTextNode(" （技データなし）"));
      li.appendChild(row);
      pokemonResult.appendChild(li);
      return;
    }

    row.appendChild(typeBadge(move.type));
    const exclusive = pickedPokemon._exclusive.get(moveId);
    if (versionMode === "both" && exclusive) row.appendChild(versionBadge(exclusive));
    const summary = document.createElement("span");
    summary.className = "move-summary";
    summary.textContent = moveSummaryText(move);
    row.appendChild(summary);
    row.className += " expandable";
    row.title = "クリックで技情報と説明文を表示";

    const detail = document.createElement("div");
    detail.className = "move-detail";
    detail.appendChild(moveInfoCard(move));

    row.addEventListener("click", () => detail.classList.toggle("show"));
    li.appendChild(row);
    li.appendChild(detail);
    pokemonResult.appendChild(li);
  });
}

function showPokemon(p) {
  pickedPokemon = p;
  renderCandidates(pokemonCandidates, pokemonMatches, p, x => x.name, showPokemon);
  renderProfile(p);
  renderPokemonMoves();
}

const runPokemonSearch = debounce(function (word) {
  pokemonCandidates.innerHTML = "";
  pokemonProfile.innerHTML = "";
  pokemonResult.innerHTML = "";
  pokemonCount.textContent = "";
  pickedPokemon = null;
  if (norm(word).length < 2) return;
  if (!dataReady(pokemonResult)) return;

  pokemonMatches = findPokemon(word);
  if (pokemonMatches.length === 0) {
    setMessage(pokemonResult, `候補なし（${pokemonData.length}体中0体）`);
    return;
  }
  showPokemon(pokemonMatches[0]);
}, 300);

pokemonInput.addEventListener("input", function () {
  runPokemonSearch(this.value);
});
moveFilter.addEventListener("input", debounce(renderPokemonMoves, 200));

// ==============================
// バージョン切り替え
// ==============================
const versionSelect = document.getElementById("versionSelect");
const versionNote = document.getElementById("versionNote");

const VERSION_NOTE = {
  both: "プロキオン版・デネブ版のどちらかで覚える技を表示します。片方だけの技には版名を付けます。",
  procyon: "プロキオン版で覚える技だけを表示します。",
  deneb: "デネブ版で覚える技だけを表示します。",
};

function applyVersion(mode) {
  if (!VERSION_NOTE[mode] || mode === versionMode) return;
  versionMode = mode;
  versionNote.textContent = VERSION_NOTE[mode];
  if (currentMove) showMove(currentMove);
  if (andPicked[0] || andPicked[1]) renderAnd();
  if (pickedPokemon) showPokemon(pickedPokemon);
}

versionSelect.addEventListener("change", function (event) {
  if (event.target && event.target.name === "version") applyVersion(event.target.value);
});
versionNote.textContent = VERSION_NOTE[versionMode];
