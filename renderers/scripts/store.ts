// Makes the pictures for app stores from screenshots of the app: bun scripts/store.ts ANDROID [IPHONE IPAD]
// Each is a folder with the pictures the tests take (artifacts android-screens-files, ios-screens-looks, ios-screens-ipad).
import { chromium } from "playwright";

const [android, iphone, ipad] = process.argv.slice(2);
const out = `${import.meta.dir}/../../fastlane/metadata/android/en-US/images`;
const ios = `${import.meta.dir}/../../fastlane/screenshots/en-US`;
const data = async (path: string, type: string) => `data:${type};base64,${Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64")}`;
const font = await data(`${import.meta.dir}/../../android/app/src/main/res/font/google_sans_flex.ttf`, "font/ttf");
const base = `<style>@font-face{font-family:Flex;src:url(${font})}*{box-sizing:border-box;margin:0}body{font-family:Flex;overflow:hidden}</style>`;
// The same drawing as ic_launcher_foreground.xml.
const mark = `<g transform="translate(512 512) scale(.95) translate(-512 -512)"><path fill="#fff" fill-rule="evenodd" d="M512,812A300,300 0,0 1,512 212H632L812,392V512A300,300 0,0 1,512 812Z M512,662A150,150 0,1 0,512 362A150,150 0,1 0,512 662Z"/><path fill="#A9D0FF" d="M632,212V352A40,40 0,0 0,672 392H812Z"/></g>`;

const browser = await chromium.launch();
async function draw(html: string, width: number, height: number, path: string) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(base + html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path });
  await page.close();
}

// Play rounds the corners itself.
await draw(`<body style="background:#007AFF"><svg width="512" height="512" viewBox="0 0 1024 1024">${mark}</svg></body>`, 512, 512, `${out}/icon.png`);

const line = (name: string, place: string, shade: number) =>
  `<div style="display:flex;align-items:baseline;gap:12px;font-size:27px;color:rgba(255,255,255,${shade});margin-top:17px"><span>${name}</span><span style="flex:1;border-bottom:3px dotted rgba(255,255,255,.4);transform:translateY(-6px)"></span><span style="font-feature-settings:'tnum'">${place}</span></div>`;
await draw(
  `<body style="background:#007AFF;color:#fff;padding:58px 150px"><div style="font-size:92px;letter-spacing:-3px;line-height:1">Octavo</div><div style="font-size:30px;margin:14px 0 30px;color:#D6E8FF">Opens almost any file.</div>${line("Lease agreement.pdf", "12 of 40", 1)}${line("Household budget.xlsx", "Sheet 2", 1)}${line("Letter to the council.docx", "3 of 5", 1)}${line("Holiday photos.zip", "214 files", 0.8)}</body>`,
  1024, 500, `${out}/featureGraphic.png`,
);

type Shot = [file: string, words: string, dark?: boolean];
/** Screenshots under a few words, in a size a store asks for. */
async function pictures(folder: string, list: Shot[], to: string, width: number, height: number) {
  const tall = height / width > 1.5;
  const unit = width / 1080;
  const words = tall ? 250 * unit : 200 * unit;
  for (const [i, [file, text, dark]] of list.entries()) {
    const picture = await data(`${folder}/${file}.png`, "image/png");
    await draw(
      `<body style="background:${dark ? "#10131A" : "#E9F1FC"};color:${dark ? "#E3E8F2" : "#0B2545"};display:flex;flex-direction:column;align-items:center"><div style="font-size:${62 * unit}px;letter-spacing:-1px;line-height:1.12;text-align:center;height:${words}px;flex:none;display:flex;align-items:center;padding:0 ${90 * unit}px;text-wrap:balance">${text}</div><img src="${picture}" style="width:${(tall ? 812 : 880) * unit}px;border-radius:${(tall ? 52 : 30) * unit}px;box-shadow:0 0 0 ${10 * unit}px ${dark ? "#2A2F3A" : "#fff"},0 ${30 * unit}px ${70 * unit}px rgba(10,40,90,.22)"></body>`,
      width, height, `${to}/${i + 1}.png`,
    );
  }
}

if (android) await pictures(android, [
  ["home", "Every file, and the place you stopped"],
  ["octavo.pdf", "PDF, filling the screen"],
  ["history.docx", "Word"],
  ["budget.xlsx", "Excel"],
  ["slides.pptx", "PowerPoint"],
  ["pdf-draw", "Draw, highlight, sign"],
  ["bundle.zip", "Look inside zip files"],
  ["dark-home", "Dark when your phone is", true],
], `${out}/phoneScreenshots`, 1080, 1920);
// Sizes from Apple's list for the iPhone 17 Pro and the 13-inch iPad.
const apple: Shot[] = [
  ["home", "Every file, and the place you stopped"],
  ["pdf-draw", "Draw, highlight, sign"],
  ["dark-history.docx", "Word, as it was laid out", true],
  ["dark-budget.xlsx", "Excel", true],
  ["dark-bundle.zip", "Look inside zip files", true],
];
if (iphone) await pictures(iphone, apple, `${ios}/iPhone`, 1206, 2622);
if (ipad) await pictures(ipad, apple, `${ios}/iPad`, 2064, 2752);
await browser.close();
