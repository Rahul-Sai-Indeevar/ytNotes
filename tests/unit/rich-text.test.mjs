import assert from "node:assert/strict";
import test from "node:test";
import {
  htmlToMarkdown,
  htmlToPlainText,
  isBlankHtml,
  noteToHtml,
  plainTextToHtml,
  sanitizeHtml,
} from "../../src/shared/rich-text.js";

test("plain text round-trips through safe HTML", () => {
  const html = plainTextToHtml("one < two\nthree & four");
  assert.equal(html, "one &lt; two<br>three &amp; four");
  assert.equal(htmlToPlainText(html), "one < two\nthree & four");
});

test("sanitizeHtml keeps highlights and removes scripts and attributes", () => {
  const html = sanitizeHtml(
    '<script>alert("x")</script><mark data-ytn-color="green" onclick="bad()">safe</mark>' +
      '<img src="x" onerror="bad()"><div style="color:red">line</div>',
  );
  assert.equal(
    html,
    '<mark data-ytn-color="green" style="background-color: #c8f3c8; color: #111820;">safe</mark><div>line</div>',
  );
});

test("highlight colors survive rgb styles and invalid colors are dropped", () => {
  assert.equal(
    sanitizeHtml('<mark style="background-color: rgb(255, 229, 138)">a</mark>'),
    '<mark data-ytn-color="yellow" style="background-color: #ffe58a; color: #111820;">a</mark>',
  );
  assert.equal(sanitizeHtml("<mark>plain</mark>"), "<mark>plain</mark>");
});

test("HTML conversion preserves line structure and markdown highlights", () => {
  const html = '<div>one</div><mark data-ytn-color="blue">two</mark><br>three';
  assert.equal(htmlToPlainText(html), "one\ntwo\nthree");
  assert.equal(
    htmlToMarkdown(html),
    'one\n<mark data-ytn-color="blue" style="background-color: #b8ddff;">two</mark>\nthree',
  );
});

test("noteToHtml migrates plain notes and prefers rich markup", () => {
  assert.equal(noteToHtml({ content: "a\nb" }), "a<br>b");
  assert.equal(
    noteToHtml({ content: "ignored", html: "<mark>kept</mark>" }),
    "<mark>kept</mark>",
  );
  assert.equal(isBlankHtml("<div><br></div>"), true);
});
