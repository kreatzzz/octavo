import { expect, test } from "bun:test";
import { FIELD, fieldLinks } from "./wordPrepare";

const field = (instruction: string, words: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${instruction}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${words}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const words = "<w:r><w:t>words</w:t></w:r>";

test("fields become links", () => {
  expect(fieldLinks(`<w:p>${field(' HYPERLINK \\l "here" ', words)}</w:p>`)).toContain(`<w:hyperlink w:anchor="here">${words}</w:hyperlink>`);
  expect(fieldLinks(`<w:p>${field(" PAGEREF _Toc1 \\h ", words)}</w:p>`)).toContain(`<w:hyperlink w:anchor="_Toc1">${words}</w:hyperlink>`);
  expect(fieldLinks(`<w:p>${field(" HYPERLINK &quot;https://a.b/?x=1&amp;y=2&quot; ", words)}</w:p>`)).toContain(`w:anchor="${FIELD.slice(1)}${encodeURIComponent("https://a.b/?x=1&y=2")}"`);
  expect(fieldLinks(`<w:p><w:fldSimple w:instr=" REF here \\h ">${words}</w:fldSimple></w:p>`)).toBe(`<w:p><w:hyperlink w:anchor="here">${words}</w:hyperlink></w:p>`);
});

test("other fields and links inside links stay as they are", () => {
  for (const xml of [
    `<w:p>${field(" PAGE ", words)}</w:p>`,
    `<w:p>${field(" REF here ", words)}</w:p>`,
    `<w:p><w:hyperlink w:anchor="a">${field(" PAGEREF a \\h ", words)}</w:hyperlink></w:p>`,
    `<w:p>${field(' HYPERLINK \\l "a" ', `${words}</w:p><w:p>${words}`)}</w:p>`,
  ])
    expect(fieldLinks(xml)).toBe(xml);
});

test("a field in a field keeps the document whole", () => {
  const out = fieldLinks(`<w:p>${field(' HYPERLINK \\l "a" ', field(" PAGEREF b \\h ", words))}</w:p>`);
  expect(out.match(/<w:hyperlink /g)?.length).toBe(1);
  expect(out.replace(/<\/?w:hyperlink[^>]*>/g, "")).toBe(`<w:p>${field(' HYPERLINK \\l "a" ', field(" PAGEREF b \\h ", words))}</w:p>`);
});
