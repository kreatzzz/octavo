import { expect, test } from "bun:test";
import { isMarked, markText, removeParagraph, replaceParagraphText, scanParagraphs, setStyle, splitParagraph } from "./wordEdit";
import { complexLooks } from "./wordPrepare";

const run = (text: string, look = "") => `<w:r>${look && `<w:rPr>${look}</w:rPr>`}<w:t>${text}</w:t></w:r>`;
const doc = (...paragraphs: string[]) => `<w:body>${paragraphs.join("")}<w:sectPr/></w:body>`;
const texts = (xml: string) => scanParagraphs(xml).map((p) => p.text);
const heading = '<w:pPr><w:pStyle w:val="Heading1"/><w:spacing w:after="0"/></w:pPr>';

test("marks part of a run and leaves the rest alone", () => {
  const xml = doc(`<w:p>${run("one two three", '<w:color w:val="FF0000"/>')}</w:p>`);
  expect(markText(xml, 0, 4, 7, "b", true)).toBe(
    doc('<w:p><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve">one </w:t></w:r><w:r><w:rPr><w:b/><w:bCs/><w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve">two</w:t></w:r><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve"> three</w:t></w:r></w:p>'),
  );
});
test("marks across runs, and takes a mark off again", () => {
  const xml = doc(`<w:p>${run("one ")}${run("two", "<w:b/><w:i/>")}</w:p>`);
  const on = markText(xml, 0, 2, 7, "b", true);
  expect(texts(on)).toEqual(["one two"]);
  const off = markText(on, 0, 0, 7, "b", false);
  expect(off).not.toContain("<w:b/>");
  expect(off).toContain('<w:rPr><w:b w:val="0"/><w:bCs w:val="0"/><w:i/></w:rPr>');
});
test("bold in Hindi and Arabic is kept apart from other bold", () => {
  for (const word of ["नमस्ते", "مرحبا"]) {
    const plain = doc(`<w:p>${run(word, "<w:b/>")}</w:p>`);
    expect(isMarked(plain, 0, 0, 3, "b")).toBe(false);
    expect(isMarked(markText(plain, 0, 0, word.length, "b", true), 0, 0, 3, "b")).toBe(true);
    expect(complexLooks(doc(`<w:p>${run(word, "<w:b w:val=\"0\"/><w:bCs/><w:iCs/>")}</w:p>`))).toBe(doc(`<w:p>${run(word, "<w:b/><w:i/>")}</w:p>`));
  }
  const english = doc(`<w:p>${run("hello", "<w:bCs/>")}</w:p>`);
  expect(complexLooks(english)).toBe(english);
});
test("keeps text that shares a run with the marked one", () => {
  const xml = doc('<w:p><w:r w:rsidR="1"><w:t>one</w:t><w:lastRenderedPageBreak/><w:t>two</w:t><w:t>three</w:t></w:r></w:p>');
  const next = markText(xml, 0, 3, 6, "u", true);
  expect(texts(next)).toEqual(["onetwothree"]);
  expect(next).toContain('<w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">two</w:t>');
  expect(next).toContain("lastRenderedPageBreak");
});
test("splits a paragraph with its look", () => {
  const xml = doc(`<w:p w14:paraId="A1">${heading}${run("one ")}${run("two", "<w:b/>")}</w:p>`, `<w:p>${run("next")}</w:p>`);
  const next = splitParagraph(xml, 0, 5, true);
  expect(texts(next)).toEqual(["one t", "wo", "next"]);
  expect(next.match(/paraId/g)).toHaveLength(1);
  expect(next.match(/Heading1/g)).toHaveLength(2);
});
test("after a heading comes ordinary text", () => {
  const next = splitParagraph(doc(`<w:p>${heading}${run("Title")}</w:p>`), 0, 5, true);
  expect(texts(next)).toEqual(["Title", ""]);
  expect(next.match(/Heading1/g)).toHaveLength(1);
});
test("types into an empty paragraph with the look it asks for", () => {
  const xml = doc("<w:p><w:pPr><w:rPr><w:ins w:id=\"1\"/><w:i/></w:rPr></w:pPr></w:p>");
  expect(replaceParagraphText(xml, 0, "hi & bye")).toBe(doc('<w:p><w:pPr><w:rPr><w:ins w:id="1"/><w:i/></w:rPr></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">hi &amp; bye</w:t></w:r></w:p>'));
});
test("removes only empty paragraphs that nothing needs", () => {
  const empty = "<w:p><w:pPr/></w:p>";
  expect(removeParagraph(doc(`<w:p>${run("a")}</w:p>`, empty), 1)).toBe(doc(`<w:p>${run("a")}</w:p>`));
  expect(removeParagraph(doc(`<w:p>${run("a")}</w:p>`), 0)).toBeUndefined();
  expect(removeParagraph(`<w:tc><w:tcPr/>${empty}</w:tc>`, 0)).toBeUndefined();
  expect(removeParagraph(doc(`<w:p>${run("a")}</w:p>`, "<w:p><w:pPr><w:sectPr/></w:pPr></w:p>"), 1)).toBeUndefined();
});
test("changes the style and takes it away", () => {
  const plain = doc(`<w:p>${run("a")}</w:p>`);
  const styled = setStyle(plain, 0, "Heading2");
  expect(styled).toBe(doc(`<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>${run("a")}</w:p>`));
  expect(setStyle(doc(`<w:p>${heading}${run("a")}</w:p>`), 0, undefined)).toBe(doc(`<w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${run("a")}</w:p>`));
});
test("edits text on a slide", () => {
  const xml = '<a:p><a:pPr lvl="1"/><a:r><a:rPr lang="en"/><a:t>Fold it</a:t></a:r><a:endParaRPr/></a:p><a:p><a:fld type="slidenum"><a:t>3</a:t></a:fld></a:p><a:p><a:endParaRPr lang="de"/></a:p>';
  expect(replaceParagraphText(xml, 0, "Fold them", "a")).toContain("<a:t>Fold them</a:t>");
  expect(scanParagraphs(xml, "a").map((p) => p.editable)).toEqual([true, false, true]);
  expect(replaceParagraphText(xml, 2, "New", "a")).toContain('<a:p><a:r><a:rPr lang="de"/><a:t>New</a:t></a:r><a:endParaRPr lang="de"/></a:p>');
});
