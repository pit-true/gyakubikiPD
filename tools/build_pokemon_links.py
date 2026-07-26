"""ポケモン名 -> wiki個別ページURL の対応表 (pokemon_links.json) を生成する。

取得元は「攻略情報PD/種族値一覧」:
    https://w.atwiki.jp/altair1/pages/670.html

一覧表のリンクには2種類ある。
  * pages/<id>.html … 実在する個別ページ
  * ?page=<title>   … まだ作成されていないページ (赤リンク)
実在ページのみを採用し、未作成のポケモンはリンクなしとして扱う。

使い方:
    python tools/build_pokemon_links.py
"""

import json
import os
import re
import urllib.request

SOURCE_URL = "https://w.atwiki.jp/altair1/pages/670.html"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, "pokemon_links.json")
POKEMON_PATH = os.path.join(ROOT, "all_pokemon_data.json")
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)


def fetch(url):
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ja,en-US;q=0.9,en;q=0.8",
        },
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read().decode("utf-8", errors="replace")


def extract_links(html):
    start = html.find('id="wikibody"')
    end = html.find('id="wikifooter"')
    body = html[start:end if end > start else len(html)]

    real, unwritten = {}, {}
    for url, label in re.findall(r'<a\s+[^>]*href="([^"]+)"[^>]*>(.*?)</a>', body, re.S):
        name = re.sub("<[^>]+>", "", label).replace("&amp;", "&").strip()
        if not name or name == "ページを更新":
            continue
        absolute = ("https:" + url) if url.startswith("//") else url
        if re.search(r"pages/\d+\.html$", url):
            real.setdefault(name, absolute)
        elif "?page=" in url:
            unwritten.setdefault(name, absolute)
    return real, unwritten


def main():
    html = fetch(SOURCE_URL)
    real, unwritten = extract_links(html)

    with open(POKEMON_PATH, encoding="utf-8") as f:
        names = [p["name"] for p in json.load(f)]

    linked = [n for n in names if n in real]
    page_missing = [n for n in names if n not in real and n in unwritten]
    not_listed = [n for n in names if n not in real and n not in unwritten]

    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(real, f, ensure_ascii=False, indent=1, sort_keys=True)

    print(f"{SOURCE_URL} から {len(real)}件のリンクを抽出")
    print(f"ポケモン {len(names)}体 -> リンクあり {len(linked)}体 / "
          f"個別ページ未作成 {len(page_missing)}体 / 一覧表に未掲載 {len(not_listed)}体")
    if page_missing:
        print("個別ページ未作成:", "、".join(page_missing))
    if not_listed:
        print("一覧表に未掲載:", "、".join(not_listed))
    print(f"書き出し: {OUT_PATH}")


if __name__ == "__main__":
    main()
