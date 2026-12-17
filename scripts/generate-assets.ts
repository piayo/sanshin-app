/**
 * 画像アセットの生成スクリプト。
 *
 * 入力: assets-src/ にある旧アプリの原画像
 *   - splash.png (640x1096): 木目の背景と「HTML5 三線」のタイトル書体
 *   - neck.png   (640x1200): 三線の棹（演奏画面の背景）
 *
 * 出力: public/ 以下。生成物もリポジトリに含める（ビルドやCIで sharp を必須にしないため）。
 *
 * 実行: pnpm assets
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp, { type Sharp } from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (name: string): string => join(root, 'assets-src', name);
const out = (name: string): string => join(root, 'public', name);

const SPLASH = { width: 640, height: 1096 } as const;
/** splash.png 上のタイトル書体の範囲（白い縁取りを含む） */
const TITLE = { left: 95, top: 330, width: 450, height: 402 } as const;
const TITLE_CX = TITLE.left + TITLE.width / 2;
const TITLE_CY = TITLE.top + TITLE.height / 2;

const PNG = { palette: true, quality: 90, effort: 10, compressionLevel: 9 } as const;

/**
 * splash.png からタイトルを中心にした領域を切り出し、outW x outH に縮小する。
 * 切り出し範囲が画像の外にはみ出す分は、木目を鏡映して補う（木目は縦筋なので継ぎ目が目立たない）。
 *
 * @param titleRatio 出力幅に対してタイトル幅が占める割合
 * @param anchorX    タイトル中心を出力のどの横位置に置くか（0〜1）
 */
async function aroundTitle(
  outW: number,
  outH: number,
  titleRatio: number,
  anchorX = 0.5,
): Promise<Sharp> {
  const k = (outW * titleRatio) / TITLE.width; // 出力 px / 原画 px
  const winW = Math.round(outW / k);
  const winH = Math.round(outH / k);
  const left = Math.round(TITLE_CX - winW * anchorX);
  const top = Math.round(TITLE_CY - winH / 2);

  const pad = {
    left: Math.max(0, -left),
    top: Math.max(0, -top),
    right: Math.max(0, left + winW - SPLASH.width),
    bottom: Math.max(0, top + winH - SPLASH.height),
  };
  const region = {
    left: left + pad.left,
    top: top + pad.top,
    width: winW - pad.left - pad.right,
    height: winH - pad.top - pad.bottom,
  };

  const cropped = await sharp(src('splash.png'))
    .extract(region)
    .extend({ ...pad, extendWith: 'mirror' })
    .png()
    .toBuffer();
  return sharp(cropped).resize(outW, outH, { fit: 'fill', kernel: 'lanczos3' });
}

/** neck.png の上に描き足す高さ（原画 px）。iPhone のステータスバー（最大 62px 程度）を覆える高さにする */
const NECK_HEAD_HEIGHT = 160;

/**
 * neck.png の上端の「続き」を描く。ホーム画面から起動したときに、ステータスバーの裏に棹の頭を見せるため。
 *
 * 原画の上端は、糸倉（枠の中に木目が見える部分）の途中で切れている。
 * 一番上の軸・右上のカラクイ・弦の巻き付けも切れているので、次の順で補う。
 *   1. 土台: 軸も弦も通っていない行（y=110）を上へ延ばす。木目は縦筋なので継ぎ目が出ない
 *   2. 図形: 天（ふた）・一番上の軸・軸の左端・右上のカラクイの頭を、原画と同じ色の単色で描く
 *   3. 弦: 巻き付け（白いジグザグ）の山を、継ぎ目の行の白い線ごとに丸い先端で閉じる。
 *      右の弦（3 本目）は、ほかの 2 本と同じく軸の上まで伸ばし、斜めに折り返して巻き付けにつなぐ
 */
async function neckHead(): Promise<Sharp> {
  const E = NECK_HEAD_HEIGHT;
  const { data, info } = await sharp(src('neck.png'))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width;
  const at = (x: number, y: number): number => (y * W + x) * 3;
  const copyPx = (dst: Buffer, dstOffset: number, sx: number, sy: number): void => {
    data.copy(dst, dstOffset, at(sx, sy), at(sx, sy) + 3);
  };

  // 1. 土台の 1 行
  const row = Buffer.alloc(W * 3);
  for (let x = 0; x < W; x++) copyPx(row, x * 3, x, 110);
  for (let x = 206; x <= 212; x++) copyPx(row, x * 3, x + 8, 110); // 弦 1 → 隣の木目
  for (let x = 317; x <= 323; x++) copyPx(row, x * 3, x + 8, 110); // 弦 2 → 隣の木目
  for (let x = 421; x <= 428; x++) copyPx(row, x * 3, 415, 110); // 弦 3 → 橙の縁
  row.fill(0, 433 * 3, 504 * 3); // 右の枠（黒）
  for (let x = 504; x < W; x++) copyPx(row, x * 3, x, 20); // 枠の右は木目（y=20 は右側が木目だけ）
  const base = Buffer.alloc(W * E * 3);
  for (let y = 0; y < E; y++) row.copy(base, y * W * 3);

  // 3. 継ぎ目の行（原画の y=0）で、巻き付けの白い線が切れている区間を探す（弦 3 の x=421〜428 は除く）
  const STRING3 = { left: 421, right: 428 } as const;
  const coilRuns: Array<[number, number]> = [];
  for (let x = 260, start = -1; x <= STRING3.left; x++) {
    const i = at(x, 0);
    const white = x < STRING3.left && (data[i] ?? 0) > 180 && (data[i + 1] ?? 0) > 180;
    if (white && start < 0) start = x;
    if (!white && start >= 0) {
      coilRuns.push([start, x]);
      start = -1;
    }
  }
  // 白い線の幅を直径にした半円で閉じる（左端から右端へ時計回りの弧は上側を通る）
  const coilCaps = coilRuns
    .map(([a, b]) => `M${a} ${E} A${(b - a) / 2} ${(b - a) / 2} 0 0 1 ${b} ${E} Z`)
    .join(' ');
  const s3x = (STRING3.left + STRING3.right + 1) / 2;
  const s3w = STRING3.right - STRING3.left + 1;
  const lastRun = coilRuns.at(-1) ?? [396, 402];

  // 2. 図形（原画の黒と灰）
  const K = '#000';
  const G = 'rgb(56,58,53)';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${E}">
    <path d="M117 ${E - 78} L117 30 Q117 0 160 0 L460 0 Q503 0 503 30 L503 ${E - 78} Z" fill="${K}"/>
    <path d="M106 ${E} L106 ${E - 20} Q106 ${E - 27} 114 ${E - 27} L190 ${E - 22} L432 ${E - 34} L565 ${E - 40} L565 ${E} Z" fill="${K}"/>
    <path d="M106 ${E} L106 ${E - 20} Q106 ${E - 26} 113 ${E - 26} L121 ${E - 26} L121 ${E} Z" fill="${G}"/>
    <path d="M500 ${E} L500 ${E - 52} Q500 ${E - 70} 520 ${E - 70} L640 ${E - 76} L640 ${E} Z" fill="${K}"/>
    <path d="M565 ${E} Q560 ${E - 30} 600 ${E - 46} L640 ${E - 52} L640 ${E} Z" fill="${G}"/>
    <path d="${coilCaps}" fill="#fff"/>
    <path d="M${s3x} ${E + 1} L${s3x} ${E - 30} L${(lastRun[0] + lastRun[1]) / 2} ${E + 1}"
      fill="none" stroke="#fff" stroke-width="${s3w}" stroke-linejoin="round"/>
  </svg>`;

  const raw = { width: W, height: E, channels: 3 } as const;
  const composed = await sharp(base, { raw })
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
  return sharp(composed);
}

/** PNG 1 枚を格納した ICO ファイルを作る（Windows Vista 以降・主要ブラウザが対応する形式） */
function pngToIco(png: Buffer, size: number): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // 予約
  header.writeUInt16LE(1, 2); // 種類: アイコン
  header.writeUInt16LE(1, 4); // 画像の数
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size % 256, 0); // 幅（256 は 0）
  entry.writeUInt8(size % 256, 1); // 高さ
  entry.writeUInt8(0, 2); // パレット数
  entry.writeUInt8(0, 3); // 予約
  entry.writeUInt16LE(1, 4); // カラープレーン
  entry.writeUInt16LE(32, 6); // ビット数
  entry.writeUInt32LE(png.length, 8); // データの大きさ
  entry.writeUInt32LE(6 + 16, 12); // データの位置
  return Buffer.concat([header, entry, png]);
}

async function main(): Promise<void> {
  await mkdir(out('icons'), { recursive: true });
  await mkdir(out('images'), { recursive: true });

  // PWA アイコン（purpose: any）
  for (const size of [192, 512]) {
    await (await aroundTitle(size, size, 0.86)).png(PNG).toFile(out(`icons/icon-${size}.png`));
  }
  // PWA アイコン（purpose: maskable）。セーフゾーンは中央の直径 80% の円なので小さめに置く
  await (await aroundTitle(512, 512, 0.6)).png(PNG).toFile(out('icons/maskable-512.png'));
  // iOS ホーム画面用（角丸は iOS が付ける）
  await (await aroundTitle(180, 180, 0.86)).png(PNG).toFile(out('icons/apple-touch-icon.png'));
  // ファビコン（PNG 版）
  const favicon = await (await aroundTitle(48, 48, 0.94)).png(PNG).toBuffer();
  await writeFile(out('icons/favicon-48.png'), favicon);
  // /favicon.ico（ブラウザが既定で取りに来る）。PNG をそのまま格納した ICO にする
  const ico = await (await aroundTitle(32, 32, 0.94)).png(PNG).toBuffer();
  await writeFile(out('favicon.ico'), pngToIco(ico, 32));

  // 演奏画面の棹（1 枚）: 上に描き足した頭（640x160）+ 原画（640x1200）= 640x1360。2x 解像度のまま WebP にする。
  // CSS では、頭はステータスバーの裏と上の隙間に、最下段の 4 行は border-image で縦に引き伸ばして棹の下端を延ばす
  const head = await (await neckHead()).png().toBuffer();
  await sharp({
    create: { width: 640, height: NECK_HEAD_HEIGHT + 1200, channels: 3, background: '#000' },
  })
    .composite([
      { input: head, left: 0, top: 0 },
      { input: src('neck.png'), left: 0, top: NECK_HEAD_HEIGHT },
    ])
    .webp({ quality: 82, effort: 6 })
    .toFile(out('images/neck.webp'));
  // 横長の画面で棹の左右に敷く木目。上下に鏡映してつなぎ、縦に繰り返しても継ぎ目が出ないようにする
  const woodHalf = await sharp(src('splash.png'))
    .extract({ left: 0, top: 740, width: 640, height: 356 })
    .png()
    .toBuffer();
  await sharp(woodHalf)
    .extend({ bottom: 356, extendWith: 'mirror' })
    .webp({ quality: 78, effort: 6 })
    .toFile(out('images/wood.webp'));

  // OGP 画像 1200x630: 左にタイトル、右に棹（neck.png の左右にも木目がある）。
  // 両方とも縦筋の木目なので、縦の継ぎ目は板の境目に見える。
  const OG = { width: 1200, height: 630 } as const;
  const neck = await sharp(src('neck.png')).resize({ height: OG.height }).png().toBuffer();
  const neckWidth = (await sharp(neck).metadata()).width ?? 0;
  const leftWidth = OG.width - neckWidth;
  const leftSrcHeight = Math.round((SPLASH.width * OG.height) / leftWidth);
  const left = await sharp(src('splash.png'))
    .extract({
      left: 0,
      top: Math.round(TITLE_CY - leftSrcHeight / 2),
      width: SPLASH.width,
      height: leftSrcHeight,
    })
    .resize(leftWidth, OG.height, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer();
  await sharp({
    create: { ...OG, channels: 3, background: '#000' },
  })
    .composite([
      { input: left, left: 0, top: 0 },
      { input: neck, left: leftWidth, top: 0 },
    ])
    .png(PNG)
    .toFile(out('images/og.png'));

  console.info('assets generated');
}

await main();
