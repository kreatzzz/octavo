// Charts in Word and Excel files use the same XML as charts on slides. So each one is placed on a
// slide of its own, in memory, and drawn by the slide renderer.
import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from "@aiden0z/pptx-renderer";
import { strToU8, zipSync } from "fflate";
import { type Zip, relations } from "./zip";

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const EMPTY = '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>';
const COLORS = "bg1=lt1 tx1=dk1 bg2=lt2 tx2=dk2 accent1=accent1 accent2=accent2 accent3=accent3 accent4=accent4 accent5=accent5 accent6=accent6 hlink=hlink folHlink=folHlink".replace(/(\w+)=(\w+)/g, '$1="$2"');

const links = (...targets: [type: string, target: string][]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join("")}</Relationships>`;

/** Fills `box` with the chart. A chart that can't be drawn leaves a sentence instead. */
export async function drawChart(box: HTMLElement, chart: string, theme: string | undefined, width: number, height: number) {
  const [cx, cy] = [Math.round(width * 9525), Math.round(height * 9525)];
  const frame = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></p:graphicFrame>`;
  const type = (part: string, name: string) => `<Override PartName="/ppt/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.${name}+xml"/>`;
  const parts: Record<string, string> = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type("presentation", "presentationml.presentation.main")}${type("slides/slide1", "presentationml.slide")}${type("slideLayouts/slideLayout1", "presentationml.slideLayout")}${type("slideMasters/slideMaster1", "presentationml.slideMaster")}${type("theme/theme1", "theme")}${type("charts/chart1", "drawingml.chart")}</Types>`,
    "_rels/.rels": links(["officeDocument", "ppt/presentation.xml"]),
    "ppt/presentation.xml": `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": links(["slideMaster", "slideMasters/slideMaster1.xml"], ["slide", "slides/slide1.xml"], ["theme", "theme/theme1.xml"]),
    "ppt/slideMasters/slideMaster1.xml": `<p:sldMaster ${NS}>${EMPTY}<p:clrMap ${COLORS}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": links(["slideLayout", "../slideLayouts/slideLayout1.xml"], ["theme", "../theme/theme1.xml"]),
    "ppt/slideLayouts/slideLayout1.xml": `<p:sldLayout ${NS}>${EMPTY}</p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": links(["slideMaster", "../slideMasters/slideMaster1.xml"]),
    "ppt/slides/slide1.xml": `<p:sld ${NS}>${EMPTY.replace("</p:spTree>", `${frame}</p:spTree>`)}</p:sld>`,
    "ppt/slides/_rels/slide1.xml.rels": links(["slideLayout", "../slideLayouts/slideLayout1.xml"], ["chart", "../charts/chart1.xml"]),
    "ppt/charts/chart1.xml": chart,
    "ppt/theme/theme1.xml": theme ?? `<a:theme ${NS} name="Plain"><a:themeElements/></a:theme>`,
  };
  try {
    const file = zipSync(Object.fromEntries(Object.entries(parts).map(([name, text]) => [name, strToU8(text)])), { level: 0 });
    const viewer = await PptxViewer.open(file.slice().buffer, document.createElement("div"), { zipLimits: RECOMMENDED_ZIP_LIMITS, externalMedia: "block", pdfjs: false, renderMode: "slide" });
    if (!viewer.renderSlideToContainer(0, box, 1)) throw new Error("nothing was drawn");
  } catch (error) {
    console.warn("chart", error);
    box.textContent = "This chart can't be drawn.";
  }
}

/** The document's colours, which charts refer to by name. */
export const themeOf = (zip: Zip, part: string) => {
  const target = [...relations(zip, part).values()].find((rel) => rel.type.endsWith("/theme"))?.target;
  return target ? zip.text(target) : undefined;
};
