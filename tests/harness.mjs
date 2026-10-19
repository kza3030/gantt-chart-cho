// ガントチャート帳をヘッドレス Chromium で開くための下回り。
// アプリは即時関数の中にあるので、配信するときだけ末尾に eval の口（window.__ev）を差し込み、内部の関数や変数を触れるようにする（アプリのファイルは変えない）
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// 今日の線やひな形の日付がぶれないよう、時計を止める
export const NOW = new Date("2026-10-15T10:00:00+09:00");

export async function boot(htmlPath, opts = {}){
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: opts.viewport || { width: 1700, height: 1000 } });
  await page.clock.setFixedTime(NOW);
  // 差し込んだ口は CSP（埋め込みスクリプトのハッシュ・eval の禁止）に止められるので、テストで配信するときだけ CSP の meta を外す
  const html = readFileSync(htmlPath, "utf8").replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "").replace(/\n\}\)\(\);\n<\/script>/, "\nwindow.__ev = s => eval(s);\n})();\n</script>");
  if (!html.includes("window.__ev")) throw new Error("テスト用の口を差し込めませんでした（アプリの末尾の形が変わった？）");
  await page.route("**/*", route => {
    const u = route.request().url();
    // 同梱のライブラリ（app/lib/）は、アプリの隣のファイルをそのまま返す
    if (u.startsWith("http://app.test/lib/")) return route.fulfill({ body: readFileSync(new URL(u.slice("http://app.test/".length), pathToFileURL(htmlPath))), contentType: "application/javascript" });
    if (u.startsWith("http://app.test/")) return route.fulfill({ body: html, contentType: "text/html; charset=utf-8" });
    return route.abort(); // フォントなど外部への読み込みはしない
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("http://app.test/index.html");
  await page.waitForFunction(() => typeof window.__ev === "function");
  await ev(page, `folderAction("memory")`);
  return { browser, page, errors };
}
// アプリの中でコードを評価する（Promise なら待つ）
export const ev = (page, code) => page.evaluate(c => window.__ev(c), code);
// YAML を新しいスケジュールとして開く
export async function load(page, text){
  await page.evaluate(t => { window.__src = t; }, text);
  await ev(page, `create(window.__src)`);
}
// 図の要約：行ごとに グループ名・項目名・担当・1 タスク 1 行か・タスク
export const SUMMARY = `L.rows.map(r => [r.g.name, r.label, r.owner, r.multi, r.items.map(t => t.id).join(",")].join(" | "))`;
