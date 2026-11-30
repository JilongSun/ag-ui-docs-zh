import fs from "node:fs/promises";
import path from "node:path";
import { CONTENT_DIR } from "./config.mjs";
import { headingSlugs, markdownLinks, readText, splitFences, splitFrontmatter } from "./lib.mjs";

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else if (entry.name.endsWith(".md")) files.push(full);
  }
  return files.sort();
}

const files = await walk(CONTENT_DIR);
const slugs = new Map();
const problems = [];

for (const file of files) {
  slugs.set(file, headingSlugs(await readText(file)));
}

for (const file of files) {
  const text = await readText(file);

  // 链接目标里出现空白，Markdown 会把它截断在第一个空格处，整条链接渲染成
  // 字面文本。markdownLinks 的 `[^)\s]+` 遇空格即停，正好会漏掉这类链接，
  // 所以这里单独扫一遍。
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/\]\(([^)]*)\)/g)) {
      if (/\s/.test(match[1])) {
        problems.push(
          `${file}:${index + 1}: 链接目标含空白「${match[1]}」，渲染时会断开 — 锚点应使用标题 slug（如 #绑定binding契约）`,
        );
      }
    }
  });

  for (const rawTarget of markdownLinks(text)) {
    const target = rawTarget.replace(/^<|>$/g, "");
    if (/^(https?:|mailto:)/.test(target)) continue;
    if (target.startsWith("#")) {
      const anchor = decodeURIComponent(target.slice(1));
      if (anchor && !slugs.get(file)?.has(anchor)) {
        problems.push(`${file}: in-page anchor "${target}" not found`);
      }
      continue;
    }
    if (target.startsWith("/")) {
      problems.push(`${file}: absolute site path "${target}" must be rewritten to a relative link or a docs.ag-ui.com URL`);
      continue;
    }
    const [pathPart, anchor] = target.split("#");
    const resolved = path
      .relative(process.cwd(), path.resolve(path.dirname(file), pathPart))
      .split(path.sep)
      .join("/");
    if (!resolved.startsWith(`${CONTENT_DIR}/`)) {
      problems.push(`${file}: link "${target}" escapes ${CONTENT_DIR}/`);
      continue;
    }
    try {
      await fs.access(resolved);
    } catch {
      problems.push(`${file}: link "${target}" -> ${resolved} does not exist`);
      continue;
    }
    if (anchor) {
      const targetSlugs = slugs.get(resolved);
      if (!targetSlugs) {
        problems.push(`${file}: link "${target}" points at a non-markdown target`);
      } else if (!targetSlugs.has(decodeURIComponent(anchor))) {
        problems.push(`${file}: anchor "#${anchor}" not found in ${resolved}`);
      }
    }
  }
}

if (problems.length) {
  console.error(`check-links: ${problems.length} problem(s)\n`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`check-links: ${files.length} file(s) OK.`);
