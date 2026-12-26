// Fixture test for the sideways-scroll check in helpers.md.
// Run: PLAYWRIGHT_CORE=/path/to/playwright-core node --test .agents/skills/verify/sideways.test.mjs
// The old width comparison is kept as OLD so the test shows which cases it cannot see.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const helpers = readFileSync(new URL("./helpers.md", import.meta.url), "utf8");
const match = helpers.match(/^SIDEWAYS='(.*)'$/m);
const SIDEWAYS = match?.[1];
const OLD = () => document.documentElement.scrollWidth > document.documentElement.clientWidth;
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? "playwright-core");

const page = (head, body) => `<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0}${head}</style>${body}`;
const cases = {
  control: [page("", "<p>Normal 390 layout</p><div style='width:100%'>fits</div>"), "scrolled 0px, 0 clipped"],
  wideChild: [page("", "<div style='width:401px;height:20px;background:red'>wide</div>"), null],
  hiddenClip: [page("html,body{overflow-x:hidden}", "<div style='width:401px;height:20px;background:red'>clipped</div>"), "scrolled 0px, 1 clipped"],
  offsetBox: [page("", "<div style='position:absolute;left:380px;width:21px;height:20px;background:red'></div>"), null],
  insideScroller: [page("", "<div style='overflow-x:auto;width:100%'><div style='width:900px;height:10px'></div></div>"), "scrolled 0px, 0 clipped"],
};

test("sideways check is defined in helpers.md", () => assert.ok(SIDEWAYS, "SIDEWAYS='...' line missing"));

test("sideways check", async () => {
  assert.ok(SIDEWAYS);
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const seen = {};
    for (const [name, [html, expected]] of Object.entries(cases)) {
      await p.setContent(html);
      const verdict = await p.evaluate(`(${SIDEWAYS})()`);
      const oldFlags = await p.evaluate(OLD);
      seen[name] = { verdict, oldFlags };
      if (expected) assert.equal(verdict, expected, name);
      else assert.notEqual(verdict, "scrolled 0px, 0 clipped", `${name} must be reported`);
    }
    // the case the width comparison cannot see
    assert.equal(seen.hiddenClip.oldFlags, false, "old check should miss overflow hidden at the root");
    assert.equal(seen.control.verdict, "scrolled 0px, 0 clipped");
    console.log(JSON.stringify(seen));
  } finally {
    await browser.close();
  }
});
