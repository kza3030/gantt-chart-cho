// ガントチャート帳の動作確認。使い方：
//   cd tests && npm install && node run.mjs                 すべて実行
//   node run.mjs 行 操作                                     名前に含む語で絞る
//   node run.mjs --update-compat                             図の基準（fixtures/互換.json）を今のアプリで作り直す（描き方を意図して変えたとき）
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { boot, ev, load, SUMMARY } from "./harness.mjs";

const here = p => fileURLToPath(new URL(p, import.meta.url));
const APP = here("../app/ガントチャート帳.html");
const FIX = readFileSync(here("fixtures/図の互換_サンプル.yaml"), "utf8");
const COMPAT = here("fixtures/互換.json");

/* ---------- 図の互換：サンプルとひな形は、以前と同じ図・チェックになる ---------- */
async function snapshot(html){
  const { browser, page, errors } = await boot(html);
  const srcs = [["rows無し_サンプル", FIX]];
  for (const k of ["system", "launch", "blank"]) srcs.push(["ひな形:" + k, await ev(page, `(t => typeof t === "function" ? t() : t)(TEMPLATES[${JSON.stringify(k)}])`)]);
  const out = {};
  for (const [name, text] of srcs){
    await load(page, text);
    const r = await ev(page, `({ rows: ${SUMMARY}, svg: renderSvg(L, { export: true }), checks: issues.map(i => i.level + ":" + i.msg) })`);
    out[name] = { rows: r.rows, svg: createHash("sha256").update(r.svg).digest("hex"), checks: r.checks };
  }
  await browser.close();
  if (errors.length) throw new Error("ページのエラー：" + errors.join(" / "));
  return out;
}
const SUITES = {};
SUITES["図の互換"] = async t => {
  const want = JSON.parse(readFileSync(COMPAT, "utf8")), got = await snapshot(APP);
  for (const name of Object.keys(want)) for (const k of ["rows", "svg", "checks"]) t.eq(`${name} の ${k} が以前と同じ`, got[name]?.[k], want[name][k]);
};

// 構成の要約：グループ名: 行名@担当[タスク] …
const STRUCT = `sch.groups.map(g => g.name + ":" + g.rows.map(r => r.name + (r.owner ? "@" + r.owner : "") + "[" + r.tasks.map(t => t.id).join(",") + "]").join(" "))`;

/* ---------- 読み書き ---------- */
const RW_SRC = `name: 読み書き確認
view: { scale: month, start: 2026-04, end: 2027-03, today: none }
groups:
  - name: 開発
    color: indigo
    rows:
      - name: 開発工程
        owner: 開発ベンダー
        tasks:
          - { id: d1, label: 要件定義, start: 2026-04, end: 2026-06 }
          - { id: d2, label: 設計, after: d1, duration: 2m, owner: 社内 }
      - name: 空の行
      - name: 保守
        tasks:
          - { id: d9, label: 保守, start: 2027-01, end: 2027-03 }
      - tasks:
          - { label: 名前なし1, start: 2026-09, end: 2026-10 }
          - { label: 名前なし2, start: 2026-11, end: 2026-12 }
      - tasks: []
  - 業務
`;
SUITES["読み書き"] = async (t, page) => {
  await load(page, RW_SRC);
  t.eq("グループ → 行 → タスクの順に並び、タスクのない行も残る", await ev(page, SUMMARY), [
    "開発 | 開発工程 | 開発ベンダー | true | d1,d2",
    "開発 | 空の行 |  | false | ",
    "開発 | 保守 |  | false | d9",
    "開発 | 名前なし1 |  | true | t1,t2",
  ]);
  t.eq("担当が空のタスクだけ行の担当を受け継ぐ", await ev(page, `["d1", "d2", "d9"].map(id => effOwner(taskById(id)))`), ["開発ベンダー", "社内", ""]);
  t.eq("名前のない行は最初のタスクの名前で名付け、名前もタスクもない行は捨てる。id のないタスクには t 連番", await ev(page, STRUCT), ["開発:開発工程@開発ベンダー[d1,d2] 空の行[] 保守[d9] 名前なし1[t1,t2]", "業務:"]);
  t.eq("チェック：中グループのないグループ", await ev(page, `issues.map(i => i.level + ":" + i.msg)`), ["info:グループ「業務」には中グループがありません（図には出しません）。"]);
  t.eq("書き出す YAML：以前のキー rows で読んでも subgroups で書く。どのタスクも中グループの tasks の下", await ev(page, `jsyaml.load(toYaml(sch)).groups`), [
    { name: "開発", color: "indigo", subgroups: [
      { name: "開発工程", owner: "開発ベンダー", tasks: [{ id: "d1", label: "要件定義", start: "2026-04", end: "2026-06" }, { id: "d2", label: "設計", duration: "2m", after: "d1", owner: "社内" }] },
      { name: "空の行" },
      { name: "保守", tasks: [{ id: "d9", label: "保守", start: "2027-01", end: "2027-03" }] },
      { name: "名前なし1", tasks: [{ id: "t1", label: "名前なし1", start: "2026-09", end: "2026-10" }, { id: "t2", label: "名前なし2", start: "2026-11", end: "2026-12" }] },
    ] },
    { name: "業務" },
  ]);
  t.eq("書き出した YAML を読み直しても同じ", await ev(page, `toYaml(parseYaml(toYaml(sch))) === toYaml(sch)`), true);
  t.eq("以前の書き方（先頭の tasks:）は読めないと知らせる", await ev(page, `(() => { try { parseYaml("name: x\\ngroups: []\\ntasks: []"); return ""; } catch (e){ return e.message.slice(0, 6); } })()`), "以前の書き方");
  t.eq("subgroups にタスクを直接書いたら知らせる（中グループにはならない）", await ev(page, `(f => [f.notes.map(n => n.msg.startsWith("「g」の中グループ「A」に label・start があります")), f.groups[0].rows.length])(parseYaml("name: x\\ngroups:\\n  - name: g\\n    subgroups:\\n      - { id: a, label: A, start: 2026-04 }"))`), [[true], 0]);
  t.eq("形状：shape を読み、以前の style も読む。知らない値は矢羽根。書き出しは shape", await ev(page, `(f => [f.tasks.map(t => t.style), jsyaml.load(toYaml(f)).groups[0].subgroups[0].tasks.map(t => t.shape ?? null)])(parseYaml("name: x\\ngroups:\\n  - name: g\\n    subgroups:\\n      - name: A\\n        tasks:\\n          - { id: a, label: A, start: 2026-04, shape: pentagon }\\n          - { id: b, label: B, start: 2026-05, style: bar }\\n          - { id: c, label: C, start: 2026-06, shape: star }"))`), [["pentagon", "bar", ""], ["pentagon", "bar", null]]);
  t.eq("今日の線：以前の today: none は show.today: false として読み、書き出しは show.today", await ev(page, `(f => [f.view.today, f.view.show.today, layout(f).todayN, jsyaml.load(toYaml(f)).view])(parseYaml("name: x\\nview: { start: 2026-04, end: 2027-03, today: none }\\ngroups: []"))`), ["auto", false, null, { scale: "month", start: "2026-04", end: "2027-03", show: { today: false } }]);
  t.eq("今日の線：show.today を切っても指定した日付は残し、入れると線を出す", await ev(page, `["false", "true"].map(on => (f => [f.view.today, layout(f).todayN != null])(parseYaml("name: x\\nview: { start: 2026-04, end: 2027-03, today: 2026-10-15, show: { today: " + on + " } }\\ngroups: []")))`), [["2026-10-15", false], ["2026-10-15", true]]);
  t.eq("表示の設定に「本日の線」のチェックがあり、入れると今日の線を出し、外すと消して日付の選択を止める", await ev(page, `(() => { renderSetup(); const tog = on => { const c = document.querySelector('#tab-setup [data-show="today"]'); c.checked = on; c.dispatchEvent(new Event("change", { bubbles: true })); return [sch.view.show.today, L.todayN === todayN(), document.querySelector('#tab-setup [data-view="todaySel"]').disabled]; }; const c = document.querySelector('#tab-setup [data-show="today"]'); return [[c.checked, c.parentElement.textContent], tog(true), tog(false)]; })()`), [[false, "本日の線"], [true, true, false], [false, false, true]]);
  t.eq("五角形：左に切り込みがなく、先端は終了日で止める", await ev(page, `(L => { const it = L.items.get("a"); return [it.flat, Math.round(itemEnd(it) - it.x1), /L[\\d.]+,[\\d.]+L[\\d.]+,[\\d.]+Z$/.test(shapePath(it))]; })(layout(parseYaml("name: x\\nview: { start: 2026-01, end: 2026-12 }\\ngroups:\\n  - name: g\\n    subgroups:\\n      - name: A\\n        tasks:\\n          - { id: a, label: A, start: 2026-04, end: 2026-06, shape: pentagon }")))`), [true, 0, true]);
  t.eq("グループの名前がなければグループの列を出さない", await ev(page, `layout(parseYaml("name: x\\ngroups:\\n  - rows:\\n      - { name: A, tasks: [{ id: a, label: A, start: 2026-04 }] }")).groupColW`), 0);
};

/* ---------- 構成タブ：グループ → 中グループ → タスクの木（見出しで一覧を開け閉め、✎ で編集） ---------- */
const OPS_SRC = `name: 構成の操作
view: { scale: month, start: 2026-04, end: 2027-03, today: none }
groups:
  - name: 開発
    rows:
      - name: 開発工程
        owner: 開発ベンダー
        tasks:
          - { id: d1, label: 要件定義, start: 2026-04, end: 2026-06 }
          - { id: d2, label: 設計, after: d1, duration: 2m, owner: 社内 }
      - name: 空の行
      - name: 保守
        tasks:
          - { id: d9, label: 保守, start: 2027-01, end: 2027-03 }
  - name: 業務
    rows:
      - name: 業務整理
        tasks:
          - { id: b1, label: 業務整理, start: 2026-04, end: 2026-06, owner: 業務部 }
      - name: 受入
        tasks:
          - { id: b2, label: 受入, after: d2, duration: 1m }
`;
const helpers = page => ({
  struct: () => ev(page, STRUCT),
  click: sel => ev(page, `document.querySelector(${JSON.stringify(sel)}).click()`),
  input: (sel, v) => ev(page, `(i => { i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); })(document.querySelector(${JSON.stringify(sel)}))`),
  change: (sel, v) => ev(page, `(i => { i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event("change", { bubbles: true })); })(document.querySelector(${JSON.stringify(sel)}))`),
  rowLab: label => ev(page, `L.rows.findIndex(r => r.label === ${JSON.stringify(label)})`),
  // 構成タブに出ているもの：[グループの見出し, 中グループの見出し, タスク]の数
  shown: () => ev(page, `["tog-group", "tog-row", "select"].map(a => document.querySelectorAll('#tab-edit [data-act="' + a + '"]').length)`),
});
SUITES["構成タブ"] = async (t, page) => {
  const h = helpers(page);
  await load(page, OPS_SRC);
  t.eq("何も選んでいないときは、グループの見出しだけ", await h.shown(), [2, 0, 0]);
  await h.click('[data-act="tog-group"][data-gi="1"]');
  t.eq("グループの見出しを押すと、選ばずに中グループの一覧だけ開く", [await h.shown(), await ev(page, `curGrp()`), !!(await ev(page, `document.getElementById("gf-name")`))], [[2, 2, 0], null, false]);
  await h.click('[data-act="tog-group"][data-gi="1"]');
  t.eq("もう一度押すと閉じる", await h.shown(), [2, 0, 0]);
  await h.click('[data-act="sel-group"][data-gi="0"]');
  t.eq("グループの ✎ を押すと、グループの欄を出し、中グループの一覧も開く", [await h.shown(), !!(await ev(page, `document.getElementById("gf-name")`))], [[2, 3, 0], true]);
  await h.click('[data-act="sel-row"][data-gi="0"][data-ri="0"]');
  t.eq("中グループの ✎ を押すと、図でもその中グループを選び、中グループの欄とタスクの一覧を出す", [await ev(page, `[curRow()?.name, L.rows.findIndex(r => r.src === curRow()), !!document.getElementById("rf-name")]`), await h.shown()], [["開発工程", 0, true], [2, 3, 2]]);
  await h.input("#rf-name", "開発"); await h.input("#rf-owner", "ベンダーB");
  t.eq("中グループの名前と担当", (await h.struct())[0], "開発:開発@ベンダーB[d1,d2] 空の行[] 保守[d9]");
  await h.input("#rf-name", "  ");
  t.eq("中グループの名前は空にできない", [(await h.struct())[0], await ev(page, `document.getElementById("toast").textContent`)], ["開発:開発@ベンダーB[d1,d2] 空の行[] 保守[d9]", "中グループの名前は空にできません"]);
  await h.click('[data-act="sel-row"][data-gi="0"][data-ri="0"]');
  t.eq("編集中の中グループの ✎ をもう一度押すと、編集欄だけ閉じる（一覧は開いたまま）", [await ev(page, `curRow()`), !!(await ev(page, `document.getElementById("rf-name")`)), await h.shown()], [null, false, [2, 3, 2]]);
  await h.click('[data-act="sel-group"][data-gi="0"]'); await h.click('[data-act="sel-group"][data-gi="0"]');
  t.eq("グループの ✎ をもう一度押すと、編集欄だけ閉じる（一覧は開いたまま）", [await ev(page, `curGrp()`), await h.shown()], [null, [2, 3, 2]]);
  await h.click('[data-act="tog-group"][data-gi="1"]');
  t.eq("一覧はいくつでも同時に開ける", await h.shown(), [2, 5, 2]);
  await h.click('[data-act="close-all"]');
  t.eq("すべて閉じる", await h.shown(), [2, 0, 0]);
  await ev(page, `selectRow(sch.groups[0].rows[0])`);
  await h.click('[data-act="row-add"]');
  t.eq("＋ 下に中グループ：すぐ下に作って選び、名前の欄にフォーカス", [(await h.struct())[0], await ev(page, `[curRow()?.name, document.activeElement?.id]`)], ["開発:開発@ベンダーB[d1,d2] 新しい中グループ[] 空の行[] 保守[d9]", ["新しい中グループ", "rf-name"]]);
  await h.click('[data-act="row-down"]'); await h.click('[data-act="row-down"]');
  t.eq("中グループを下へ", (await h.struct())[0], "開発:開発@ベンダーB[d1,d2] 空の行[] 保守[d9] 新しい中グループ[]");
  await h.click('[data-act="row-down"]');
  t.eq("グループの端を越えると、次のグループの最初へ", await h.struct(), ["開発:開発@ベンダーB[d1,d2] 空の行[] 保守[d9]", "業務:新しい中グループ[] 業務整理[b1] 受入[b2]"]);
  await h.click('[data-act="row-del"]');
  t.eq("タスクのない中グループはすぐ消える", (await h.struct())[1], "業務:業務整理[b1] 受入[b2]");
  await ev(page, `selectRow(sch.groups[0].rows[0])`);
  await h.click('[data-act="row-del"]');
  t.eq("タスクのある中グループは 1 回では消えない", (await h.struct())[0], "開発:開発@ベンダーB[d1,d2] 空の行[] 保守[d9]");
  await h.click('[data-act="row-del"]');
  t.eq("2 回目で中グループとタスクが消え、消えたタスクに続くタスクは日付を保つ", [(await h.struct())[0], await ev(page, `(t => [t.after, t.start])(taskById("b2"))`)], ["開発:空の行[] 保守[d9]", [[], "2026-09-01"]]);
  await ev(page, `undo()`);
  await ev(page, `selectGroup(sch.groups[1])`);
  await h.input("#gf-name", "業務部門"); await h.change("#gf-color", "teal");
  t.eq("グループの名前と色", await ev(page, `[sch.groups[1].name, sch.groups[1].color]`), ["業務部門", "teal"]);
  await h.click('[data-act="group-up"]');
  t.eq("グループを上へ", (await h.struct()).map(s => s.split(":")[0]), ["業務部門", "開発"]);
  await h.click('[data-act="group-add-below"]');
  t.eq("＋ 下にグループ：中グループを 1 つ持つグループを作って選び、名前の欄にフォーカス", [(await h.struct()).map(s => s.split(":")[0]), await ev(page, `[curGrp()?.name, document.activeElement?.id]`)], [["業務部門", "新しいグループ", "開発"], ["新しいグループ", "gf-name"]]);
  await h.click('[data-act="group-row-add"]');
  t.eq("グループの ＋ 中グループは最後に足し、その中グループを選ぶ", [(await h.struct())[1], await ev(page, `document.activeElement?.id`)], ["新しいグループ:新しい中グループ[] 新しい中グループ[]", "rf-name"]);
  await ev(page, `selectGroup(sch.groups[2])`);
  await h.click('[data-act="group-del"]');
  t.eq("タスクのあるグループは 1 回では消えない", (await h.struct()).length, 3);
  await h.click('[data-act="group-del"]');
  t.eq("2 回目でタスクごと消える", (await h.struct()).map(s => s.split(":")[0]), ["業務部門", "新しいグループ"]);
  const yaml = await ev(page, `toYaml(sch)`);
  await ev(page, `undo(); undo();`);
  t.eq("元に戻すとグループも戻る", (await h.struct()).length, 3);
  await ev(page, `undo(true); undo(true);`);
  t.eq("やり直すと同じ YAML", await ev(page, `toYaml(sch)`), yaml);
  // タスク
  await ev(page, `setAllOpen(false); selectRow(sch.groups[0].rows[0])`);
  await h.click('#tab-edit [data-act="select"][data-id="b1"]');
  t.eq("タスクの見出しを押すと、その場でタスクの欄を開く（タスクの ✎ はボタンではなく飾り）", [await ev(page, `selected`), !!(await ev(page, `document.querySelector('[data-card="b1"] #tf-label')`)), await ev(page, `document.querySelectorAll('[data-card="b1"] > .step-head button').length`)], ["b1", true, 1]);
  await h.click('#tab-edit [data-act="select"][data-id="b1"]');
  t.eq("もう一度押すと閉じる（中グループは開いたまま）", [await ev(page, `selected`), await h.shown()], [null, [2, 2, 1]]);
  await ev(page, `select("b2")`);
  t.eq("図でタスクを選ぶと、そのグループと中グループを開く（開いていたものは開いたまま）", await ev(page, `[...document.querySelectorAll('#tab-edit [aria-expanded="true"]')].map(b => b.querySelector(".lb").textContent)`), ["業務部門", "業務整理", "受入", "受入"]);
  // タスクの欄：よく使う項目を上に、あまり使わない項目は「詳細」にたたむ
  t.eq("タスクの欄の並び", await ev(page, `[...document.querySelectorAll('[data-card="b2"] .step-body > .field > label, [data-card="b2"] .step-body > div > .field > label')].map(l => l.textContent.split("（")[0])`), ["名前", "種類", "形状", "中グループ", "色", "担当", "開始", "終了", "期間"]);
  t.eq("詳細は最初たたんであり、入っているものを見出しに出す", await ev(page, `(d => [d.open, d.querySelector(".more-sum").textContent, ["#tf-progress", "#tf-note", "#tf-issue"].every(s => d.contains(document.querySelector(s))), !!d.querySelector('[data-tf="after-add"]')])(document.querySelector('[data-card="b2"] [data-more]'))`), [false, "前のタスク 1", true, true]);
  await ev(page, `document.querySelector('[data-card="b2"] [data-more]').open = true`); await page.waitForTimeout(50);
  await ev(page, `select("b1")`);
  t.eq("詳細を開くと、ほかのタスクに替えても開いたまま", await ev(page, `document.querySelector('[data-card="b1"] [data-more]').open`), true);
  await h.input("#tf-progress", "30");
  t.eq("入力すると詳細の見出しも変わる", await ev(page, `document.querySelector('[data-card="b1"] .more-sum').textContent`), "進捗 30%");
};

/* ---------- タスクの中グループ ---------- */
SUITES["タスクの中グループ"] = async (t, page) => {
  const h = helpers(page);
  await load(page, OPS_SRC);
  await ev(page, `moveToRow(taskById("d9"), L.rows[0]); commit({ form: true });`);
  t.eq("別の行へ移る。タスクがなくなった行も残る", (await h.struct())[0], "開発:開発工程@開発ベンダー[d1,d2,d9] 空の行[] 保守[]");
  t.eq("担当が空のタスクは行先の行の担当になる（知らせる）", [await ev(page, `effOwner(taskById("d9"))`), await ev(page, `document.getElementById("toast").textContent`)], ["開発ベンダー", "「開発工程」へ移しました（担当：開発ベンダー＝中グループの担当）"]);
  await ev(page, `select("d9")`);
  await h.change("#tf-row", "0:1");
  t.eq("行の欄で選んだ行へ移る", (await h.struct())[0], "開発:開発工程@開発ベンダー[d1,d2] 空の行[d9] 保守[]");
  await ev(page, `moveToRow(taskById("d2"), L.rows[${await h.rowLab("業務整理")}]); commit({ form: true });`);
  t.eq("ほかのグループの行へも移せる。行の中は開始日の順", (await h.struct())[1], "業務:業務整理[b1,d2] 受入[b2]");
  t.eq("明示した担当は変わらない", await ev(page, `effOwner(taskById("d2"))`), "社内");
  await ev(page, `select("d2")`);
  await h.change("#tf-row", "0:new");
  t.eq("ほかのグループの「新しい行」は最後に、タスクの名前で作る", await h.struct(), ["開発:開発工程@開発ベンダー[d1] 空の行[d9] 保守[] 設計[d2]", "業務:業務整理[b1] 受入[b2]"]);
  await ev(page, `select("d1")`);
  await h.change("#tf-row", "0:new");
  t.eq("同じグループならすぐ下に作る", (await h.struct())[0], "開発:開発工程@開発ベンダー[] 要件定義[d1] 空の行[d9] 保守[] 設計[d2]");
  await ev(page, `addAt(L.rows[${await h.rowLab("保守")}], L.ax.start + 40)`);
  t.eq("図の行でダブルクリックして追加すると、その行に入る", (await h.struct())[0], "開発:開発工程@開発ベンダー[] 要件定義[d1] 空の行[d9] 保守[d3] 設計[d2]");
  await ev(page, `addAfter(taskById("d2"))`);
  t.eq("＋ 続くタスクは、同じ行のすぐ後ろ", (await h.struct())[0], "開発:開発工程@開発ベンダー[] 要件定義[d1] 空の行[d9] 保守[d3] 設計[d2,d4]");
  await ev(page, `selectRow(sch.groups[0].rows[2])`); await h.click('#tab-edit [data-act="ms-add"]');
  t.eq("行を選んで ＋ マイルストーン：その行の最後のタスクに続ける", await ev(page, `(t => [t.type, locOf(t).r.name, t.date])(curTask())`), ["milestone", "空の行", "2027-03-31"]);
  await ev(page, `deleteTask("d3"); commit({ form: true })`);
  t.eq("タスクを消しても行は残る", (await h.struct())[0], "開発:開発工程@開発ベンダー[] 要件定義[d1] 空の行[d9,d5] 保守[] 設計[d2,d4]");
  await ev(page, `select("d1")`);
  await h.input("#tf-label", "要件定義2");
  t.eq("1 タスクの行で行の名前＝タスクの名前なら、タスクの名前を変えると行の名前も変わる", (await h.struct())[0], "開発:開発工程@開発ベンダー[] 要件定義2[d1] 空の行[d9,d5] 保守[] 設計[d2,d4]");
  await ev(page, `select("d2")`);
  await h.input("#tf-label", "設計X");
  t.eq("タスクが 2 件以上の行は変わらない", (await h.struct())[0], "開発:開発工程@開発ベンダー[] 要件定義2[d1] 空の行[d9,d5] 保守[] 設計[d2,d4]");
};

/* ---------- 図の上での操作（実際のマウスとキーボード） ---------- */
async function center(page, sel){ const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; }
const labSel = async (page, label) => `[data-rowlab="${await ev(page, `L.rows.findIndex(r => r.label === ${JSON.stringify(label)})`)}"] .lab-hit`;
async function dragY(page, sel, toY){
  const [x, y] = await center(page, sel);
  await page.mouse.move(x, y); await page.mouse.down();
  for (let k = 1; k <= 6; k++) await page.mouse.move(x, y + (toY - y) * k / 6);
  await page.mouse.up();
}
// 図の座標 y（SVG）を画面の y に
const screenY = (page, y) => ev(page, `new DOMPoint(0, ${y}).matrixTransform(document.querySelector("#canvas svg.sheet").getScreenCTM()).y`);
SUITES["図の上での操作"] = async (t, page) => {
  const h = helpers(page);
  await load(page, OPS_SRC);
  await page.waitForTimeout(200);
  await ev(page, `setTab("setup")`);
  await page.locator(await labSel(page, "開発工程")).click();
  t.eq("項目名をクリックで行を選び、構成タブで開く", await ev(page, `[curRow()?.name, tab, !!document.getElementById("rf-name")]`), ["開発工程", "edit", true]);
  await page.locator(await labSel(page, "開発工程")).dblclick();
  t.eq("ダブルクリックで名前の入力欄が出る", await ev(page, `document.activeElement?.className`), "inline-edit");
  await page.keyboard.press("Control+A"); await page.keyboard.type("工程"); await page.keyboard.press("Enter");
  t.eq("Enter で行の名前が変わる", (await h.struct())[0], "開発:工程@開発ベンダー[d1,d2] 空の行[] 保守[d9]");
  await page.locator('[data-add="row"]').click();
  t.eq("＋ で下に行を作り、図の上で名前を打てる", [(await h.struct())[0], await ev(page, `document.activeElement?.className`)], ["開発:工程@開発ベンダー[d1,d2] 新しい中グループ[] 空の行[] 保守[d9]", "inline-edit"]);
  await page.keyboard.type("追加"); await page.keyboard.press("Enter");
  t.eq("打った名前になる", (await h.struct())[0], "開発:工程@開発ベンダー[d1,d2] 追加[] 空の行[] 保守[d9]");
  await page.locator(await labSel(page, "保守")).dblclick();
  await page.keyboard.press("Control+A"); await page.keyboard.type("保守運用"); await page.keyboard.press("Enter");
  t.eq("1 タスクの行でも、項目名のダブルクリックは行の名前を変える", [await ev(page, `taskById("d9").label`), (await h.struct())[0]], ["保守", "開発:工程@開発ベンダー[d1,d2] 追加[] 空の行[] 保守運用[d9]"]);
  await ev(page, `select("d1")`);
  t.eq("タスクを選んでいるときは、行の ＋ を出さない", await ev(page, `!!document.querySelector('[data-add="row"]')`), false);
  // 並べ替え：「空の行」を「工程」の上へ
  const top = await screenY(page, await ev(page, `L.rows[0].y + 3`));
  await dragY(page, await labSel(page, "空の行"), top);
  t.eq("項目名を上下にドラッグで並べ替え", [(await h.struct())[0], await ev(page, `curRow()?.name`)], ["開発:空の行[] 工程@開発ベンダー[d1,d2] 追加[] 保守運用[d9]", "空の行"]);
  // グループをまたぐ：「追加」を「業務整理」の下へ
  const yb = await screenY(page, await ev(page, `(r => r.y + L.rowH - 3)(L.rows.find(r => r.label === "業務整理"))`));
  await dragY(page, await labSel(page, "追加"), yb);
  t.eq("ほかのグループの行のあいだへも移せる", await h.struct(), ["開発:空の行[] 工程@開発ベンダー[d1,d2] 保守運用[d9]", "業務:業務整理[b1] 追加[] 受入[b2]"]);
  await page.keyboard.press("Shift+ArrowUp"); await page.keyboard.press("Shift+ArrowUp");
  t.eq("Shift+↑ で行を上へ（グループの端を越えると前のグループの最後へ）", await h.struct(), ["開発:空の行[] 工程@開発ベンダー[d1,d2] 保守運用[d9] 追加[]", "業務:業務整理[b1] 受入[b2]"]);
  await page.keyboard.press("Delete");
  t.eq("Delete で行を削除", (await h.struct())[0], "開発:空の行[] 工程@開発ベンダー[d1,d2] 保守運用[d9]");
  // グループ
  await page.locator('[data-grplab="1"] .lab-hit').click();
  t.eq("グループ名をクリックでグループを選ぶ", await ev(page, `[curGrp()?.name, !!document.getElementById("gf-name")]`), ["業務", true]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+A"); await page.keyboard.type("業務部門"); await page.keyboard.press("Enter");
  t.eq("Enter で図の上でグループ名を変える", await ev(page, `sch.groups[1].name`), "業務部門");
  await page.locator('[data-add="group"]').click();
  await page.keyboard.type("運用"); await page.keyboard.press("Enter");
  t.eq("グループの ＋ で下にグループを作り、名前を打てる", (await h.struct()).slice(1), ["業務部門:業務整理[b1] 受入[b2]", "運用:新しい中グループ[]"]);
  const g0 = await screenY(page, await ev(page, `L.groups[0].rows[0].y + 3`));
  await dragY(page, '[data-grplab="2"] .lab-hit', g0);
  t.eq("グループ名を上下にドラッグで並べ替え", (await h.struct()).map(s => s.split(":")[0]), ["運用", "開発", "業務部門"]);
  // タスクを別の行へ
  const [tx, ty] = await center(page, '[data-task="b1"] .shape');
  const ry = await screenY(page, await ev(page, `L.rows.find(r => r.label === "工程").cy`));
  await page.mouse.move(tx, ty); await page.mouse.down();
  for (let k = 1; k <= 6; k++) await page.mouse.move(tx, ty + (ry - ty) * k / 6);
  await page.mouse.up();
  t.eq("タスクをドラッグで別の行へ（日付・担当はそのまま）", [await ev(page, `locOf(taskById("b1")).r.name`), await ev(page, `(t => [t.owner, t.start, t.end])(taskById("b1"))`)], ["工程", ["業務部", "2026-04", "2026-06"]]);
  await page.keyboard.press("Shift+ArrowDown");
  t.eq("Shift+↓ でタスクを下の行へ", await ev(page, `rowName(locOf(taskById("b1")).r)`), "保守運用");
  t.eq("書き出す画像には当たり判定や ＋ を入れない", await ev(page, `/data-(rowlab|grplab|add)/.test(renderSvg(L, { export: true }))`), false);
};

/* ---------- YAML の反映待ち（350ms）の間に、図やフォームで編集しても壊れない ---------- */
async function dragToRow(page, id, rowLabel){
  const [x, y] = await center(page, `[data-task="${id}"] .shape`);
  const toY = await screenY(page, await ev(page, `L.rows.find(r => r.label === ${JSON.stringify(rowLabel)}).cy`));
  await page.mouse.move(x, y); await page.mouse.down();
  for (let k = 1; k <= 6; k++) await page.mouse.move(x, y + (toY - y) * k / 6);
  await page.mouse.up();
}
SUITES["YAML の反映待ち"] = async (t, page) => {
  await load(page, FIX);
  await page.waitForTimeout(200);
  const ids = await ev(page, `sch.tasks.map(t => t.id)`);
  const typeYaml = async from => ev(page, `(ta => { ta.value = ta.value.replace(${JSON.stringify(from)}, ${JSON.stringify(from + "X")}); ta.dispatchEvent(new Event("input")); })(document.getElementById("yamlText"))`);
  const rowOf = id => ev(page, `rowName(locOf(taskById(${JSON.stringify(id)})).r)`);
  // YAML を書き換えた直後（反映前）にドラッグする
  await typeYaml("label: 要件定義");
  await dragToRow(page, "b2", "開発工程");
  await page.waitForTimeout(500);
  t.eq("タスクが消えたり重複したりしない", (await ev(page, `sch.tasks.map(t => t.id)`)).slice().sort(), ids.slice().sort());
  t.eq("ドラッグが効いている", await rowOf("b2"), "開発工程");
  t.eq("打っていた YAML の変更も残る", await ev(page, `taskById("d1").label`), "要件定義X");
  t.eq("YAML 欄と図が一致する", await ev(page, `document.getElementById("yamlText").value === yamlSrc && toYaml(sch) === yamlSrc`), true);
  // フォームで編集する
  await typeYaml("label: 基本設計");
  await ev(page, `select("d3")`);
  await ev(page, `(i => { i.value = "詳細設計"; i.dispatchEvent(new Event("input", { bubbles: true })); })(document.getElementById("tf-label"))`);
  await page.waitForTimeout(500);
  t.eq("フォームの編集と、打っていた YAML の両方が残る", await ev(page, `[taskById("d2").label, taskById("d3").label]`), ["基本設計X", "詳細設計"]);
  // 読み取れない YAML のまま図を操作しても、YAML が消えない
  await ev(page, `(ta => { ta.value = ta.value + "\\n  - : : :"; ta.dispatchEvent(new Event("input")); })(document.getElementById("yamlText"))`);
  const broken = await ev(page, `document.getElementById("yamlText").value`), row0 = await rowOf("b3");
  await dragToRow(page, "b3", "開発工程");
  await page.waitForTimeout(500);
  t.eq("読み取れない YAML のときは図の操作をしない", [await rowOf("b3"), await ev(page, `document.getElementById("yamlText").value === ${JSON.stringify(broken)}`)], [row0, true]);
};

/* ---------- 担当の表示 ---------- */
SUITES["担当の表示"] = async (t, page) => {
  await load(page, OPS_SRC);
  t.eq("ツールチップ：受け継いだ担当とタスク固有の担当を区別", await ev(page, `["d1", "d2"].map(id => ownerText(taskById(id)))`), ["開発ベンダー（中グループの担当）", "社内"]);
  await ev(page, `select("d1")`);
  t.eq("担当欄：空なら行の担当を使うと書く", await ev(page, `document.querySelector(".owner-note")?.textContent`), "中グループの担当「開発ベンダー」を使います");
  await ev(page, `select("d2")`);
  t.eq("担当欄：行の担当と違えば優先すると書く", await ev(page, `document.querySelector(".owner-note")?.textContent`), "中グループの担当「開発ベンダー」より優先します");
  t.eq("項目名の右：行の担当。なければ 1 件だけのタスクの担当", await ev(page, `L.rows.map(r => r.owner)`), ["開発ベンダー", "", "", "業務部", ""]);
};

/* ---------- 書き出しの出口 ---------- */
SUITES["書き出しの出口"] = async (t, page) => {
  t.eq("スケジュールがないうちは「スライド用にコピー」を押せない", await ev(page, `document.getElementById("copySlideBtn").disabled`), true);
  await load(page, OPS_SRC);
  t.eq("右上の主ボタン「スライド用にコピー」は、いちばん右にあり、押せる", await ev(page, `(b => [b.textContent.trim(), b.classList.contains("primary"), b.disabled, b.parentElement.lastElementChild === b])(document.getElementById("copySlideBtn"))`), ["スライド用にコピー", true, false, true]);
  t.eq("エクスポートのメニュー：PNG の保存は 1 つにまとめ、画像のコピーは主ボタンへ移す", await ev(page, `[...document.querySelectorAll("#exportMenu [data-exp]")].map(b => b.dataset.exp)`), ["save-png", "save-svg", "copy-yaml", "save-yaml"]);
  t.eq("「YAML をコピー」の説明に、AI に渡す用途を書く", await ev(page, `document.querySelector('#exportMenu [data-exp="copy-yaml"] small').textContent.includes("AI")`), true);
  // テストのページは安全な接続（https）ではないのでクリップボードがない。書き込まれたものを受け取る代わりを置く
  await ev(page, `window.__clip = null; window.ClipboardItem = window.ClipboardItem || class { constructor(o){ this.o = o; } }; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async items => { window.__clip = await items[0].o["image/png"]; } } })`);
  await page.click("#copySlideBtn");
  await page.waitForFunction(() => document.getElementById("toast").textContent.includes("コピーしました"), null, { timeout: 5000 }).catch(() => {});
  t.eq("ボタン 1 つで 3840×2160 の PNG をクリップボードに入れる", await ev(page, `(async () => { const b = window.__clip; if (!b) return null; const bmp = await createImageBitmap(b); return [b.type, bmp.width, bmp.height, document.getElementById("toast").textContent]; })()`), ["image/png", 3840, 2160, "PNG 画像（3840×2160）をコピーしました。スライドに貼り付けてください"]);
  t.eq("画像をコピーできないブラウザでは「PNG で保存」を案内する", await ev(page, `(async () => { const w = navigator.clipboard.write; navigator.clipboard.write = undefined; await copyPng(); navigator.clipboard.write = w; return document.getElementById("toast").textContent; })()`), "このブラウザでは画像をコピーできません。「エクスポート」→「PNG で保存」をお使いください");
  t.eq("PNG で保存は 3840×2160 で、名前に @2x を付けない", await ev(page, `(async () => { let got; const sf = saveFile; saveFile = async (n, b) => { got = [n, b]; }; await savePng(); saveFile = sf; return got && [got[0], (await createImageBitmap(got[1])).width]; })()`), ["構成の操作.png", 3840]);
};

/* ---------- 日付の欄 ---------- */
SUITES["日付の欄"] = async (t, page) => {
  const h = helpers(page);
  await load(page, OPS_SRC);
  await ev(page, `select("d2")`);
  t.eq("見出しに start・end・duration の英語を出さず、期間は日本語の例で示す", await ev(page, `[["tf-start", "tf-end", "tf-dur"].map(id => document.querySelector('label[for="' + id + '"]').textContent.split("（")[0]), document.getElementById("tf-dur").placeholder, document.getElementById("tf-start").placeholder]`), [["開始", "終了", "期間"], "例：3週・2か月", "前のタスクの翌日"]);
  t.eq("開始・終了の横にカレンダーのボタンがある（期間にはない）", await ev(page, `[...document.querySelectorAll('[data-card="d2"] [data-act="pick-date"]')].map(b => b.dataset.f)`), ["start", "end"]);
  // 前のタスクから決まった開始日（d1 の翌日）で開く
  await page.click('[data-card="d2"] [data-act="pick-date"][data-f="start"]');
  t.eq("カレンダーは、今の決まった日付で開く（前のタスクから決まった日付も）", await ev(page, `document.querySelector('[data-pick-for="start"]').value`), "2026-07-01");
  await h.change('[data-pick-for="start"]', "2026-07-15");
  t.eq("カレンダーで選んだ開始日を入れ、欄にも出す", await ev(page, `[taskById("d2").start, document.getElementById("tf-start").value, fmt(L.res.map.get("d2").s)]`), ["2026-07-15", "2026-07-15", "2026-07-15"]);
  await page.click('[data-card="d2"] [data-act="pick-date"][data-f="end"]');
  t.eq("終了のカレンダーは、期間から決まった終了日で開く", await ev(page, `document.querySelector('[data-pick-for="end"]').value`), "2026-09-14");
  await h.change('[data-pick-for="end"]', "2026-10-31");
  t.eq("終了日を選ぶと期間は外す", await ev(page, `(t => [t.end, t.duration, document.getElementById("tf-dur").value])(taskById("d2"))`), ["2026-10-31", "", ""]);
  await ev(page, `undo()`);
  t.eq("Ctrl+Z で選ぶ前に戻せる", await ev(page, `(t => [t.end, t.duration])(taskById("d2"))`), ["", "2m"]);
  await h.change('[data-pick-for="end"]', "");
  t.eq("カレンダーで日付を消しても、今の日付は変えない", await ev(page, `(t => [t.end, t.duration])(taskById("d2"))`), ["", "2m"]);
  // 手入力（省略形）も引き続き使える
  await ev(page, `select("d1")`);
  await h.input("#tf-end", "2026-07");
  t.eq("手入力の省略形（2026-07）も使え、月末になる", await ev(page, `[taskById("d1").end, fmt(L.res.map.get("d1").e)]`), ["2026-07", "2026-07-31"]);
  await page.click('[data-card="d1"] [data-act="pick-date"][data-f="end"]');
  t.eq("省略形の日付でも、決まった日付でカレンダーを開く", await ev(page, `document.querySelector('[data-pick-for="end"]').value`), "2026-07-31");
  // マイルストーン
  await ev(page, `select("d9")`);
  await h.change("#tf-type", "milestone");
  t.eq("マイルストーンの日付も、見出しは「日付」でカレンダーから選べる", await ev(page, `[document.querySelector('label[for="tf-date"]').textContent, [...document.querySelectorAll('[data-card="d9"] [data-act="pick-date"]')].map(b => b.dataset.f)]`), ["日付", ["date"]]);
  await h.change('[data-pick-for="date"]', "2027-02-10");
  t.eq("マイルストーンの日付を選ぶ", await ev(page, `[taskById("d9").date, fmt(L.res.map.get("d9").s)]`), ["2027-02-10", "2027-02-10"]);
  t.eq("期間を読み取れないときの例も日本語", await ev(page, `(f => layout(f).res.errs.get("a"))(parseYaml("name: x\\ngroups:\\n  - name: g\\n    subgroups:\\n      - name: A\\n        tasks:\\n          - { id: a, label: A, start: 2026-04, duration: abc }"))`), "期間「abc」を読み取れません（例：10日・3週・2か月）");
};

/* ---------- 実行 ---------- */
async function main(){
  const args = process.argv.slice(2);
  if (args[0] === "--update-compat"){
    writeFileSync(COMPAT, JSON.stringify(await snapshot(APP), null, 1) + "\n");
    console.log("図の基準を作り直しました：" + COMPAT); return;
  }
  const names = Object.keys(SUITES).filter(n => !args.length || args.some(a => n.includes(a)));
  let fails = 0;
  for (const name of names){
    console.log(`\n■ ${name}`);
    const t = { eq(label, got, want){ const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) console.log("  OK  " + label); else { fails++; console.log("  NG  " + label + "\n      結果：" + a + "\n      期待：" + b); } } };
    if (name === "図の互換"){ try { await SUITES[name](t); } catch (e){ fails++; console.log("  NG  " + e.message); } continue; }
    const { browser, page, errors } = await boot(APP);
    try { await SUITES[name](t, page); } catch (e){ fails++; console.log("  NG  止まりました：" + e.message.split("\n")[0]); }
    if (errors.length){ fails++; console.log("  NG  ページのエラー：" + errors.join(" / ")); }
    await browser.close();
  }
  console.log(fails ? `\n失敗 ${fails} 件` : "\nすべて OK");
  process.exitCode = fails ? 1 : 0;
}
main();
