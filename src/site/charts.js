// 그림 두 가지: 값과 점수를 함께 보는 점 그림, 값만 보는 막대.
// 말하려는 것만 색을 주고 나머지는 회색으로 둔다. 이름은 점 옆에 바로 붙이고, 모든 값은 같은 화면의 표에도 있다.
import { dollars, html } from './layout.js';

// 글자가 화면 폭에 따라 줄어들면 휴대폰에서 읽을 수 없다. 폭 세 가지를 따로 그리고 CSS가 하나만 보인다.
const SIZES = [{ kind: 'wide', width: 1120, height: 440 }, { kind: 'middle', width: 720, height: 420 }, { kind: 'narrow', width: 360, height: 420 }];
const PAD = { left: 44, right: 16, top: 20, bottom: 44 };

// 글자 폭의 어림값. 한글은 글자 크기만큼, 영문은 그 절반 남짓이다.
const widthOf = (text) => [...text].reduce((sum, letter) => sum + (/[가-힣]/.test(letter) ? 15 : 8.6), 0);
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const round = (value) => Math.round(value * 10) / 10;

function steps(low, high, count) {
  const raw = (high - low) / count;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((one) => one * unit).find((one) => one >= raw);
  const list = [];
  for (let at = Math.ceil(low / step) * step; at <= high; at += step) list.push(Math.round(at * 100) / 100);
  return list;
}

function draw(points, label, { kind, width, height }) {
  const xs = points.map((point) => Math.log10(point.x));
  const ys = points.map((point) => point.y);
  const spread = Math.max(1, Math.max(...ys) - Math.min(...ys));
  const [x0, x1] = [Math.min(...xs) - 0.12, Math.max(...xs) + 0.12];
  const [y0, y1] = [Math.min(...ys) - spread * 0.1, Math.max(...ys) + spread * 0.14];
  const px = (value) => PAD.left + ((Math.log10(value) - x0) / (x1 - x0)) * (width - PAD.left - PAD.right);
  const py = (value) => height - PAD.bottom - ((value - y0) / (y1 - y0)) * (height - PAD.top - PAD.bottom);
  const scale = kind !== 'narrow' ? [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200] : [0.1, 0.3, 1, 3, 10, 30, 100];
  const marks = scale.filter((value) => Math.log10(value) >= x0 && Math.log10(value) <= x1);

  // 이름표는 겹치지 않는 자리를 찾아 붙이고, 없으면 뺀다. 고른 모델이 먼저 자리를 잡는다.
  const taken = points.map((point) => ({ x: px(point.x) - 10, y: py(point.y) - 10, w: 20, h: 20 }));
  const dots = [...points].sort((a, b) => Number(b.pick) - Number(a.pick) || b.y - a.y).map((point) => {
    const [x, y, w] = [px(point.x), py(point.y), widthOf(point.name)];
    const spot = [
      { x: x + 14, y: y - 10, anchor: 'start', tx: x + 14, ty: y + 5 }, { x: x - 14 - w, y: y - 10, anchor: 'end', tx: x - 14, ty: y + 5 },
      { x: x - w / 2, y: y - 34, anchor: 'middle', tx: x, ty: y - 16 }, { x: x - w / 2, y: y + 12, anchor: 'middle', tx: x, ty: y + 27 },
    ].find((one) => one.x > PAD.left && one.x + w < width && one.y > 0 && one.y + 20 < height - PAD.bottom && !taken.some((other) => overlaps({ ...one, w, h: 20 }, other)));
    if (spot) taken.push({ x: spot.x, y: spot.y, w, h: 20 });
    return html`<g><title>${point.name} (${point.company}): ${label} ${point.y.toFixed(1)}점, 한 달 ${dollars(point.x)}쯤</title><circle class="hit" cx="${round(x)}" cy="${round(y)}" r="16"/><circle class="dot${point.pick && ' pick'}" cx="${round(x)}" cy="${round(y)}" r="${point.pick ? 9 : 7}"/>${spot && html`<text class="${point.pick && 'name'}" x="${round(spot.tx)}" y="${round(spot.ty)}" text-anchor="${spot.anchor}">${point.name}</text>`}</g>`;
  });
  return html`<svg class="${kind}" viewBox="0 0 ${width} ${height}" role="img" aria-label="모델마다의 한 달 값과 ${label} 점수. 같은 값이 아래 표에 있습니다.">
${steps(y0, y1, 4).map((value) => html`<line class="grid" x1="${PAD.left}" x2="${width - PAD.right}" y1="${round(py(value))}" y2="${round(py(value))}"/><text x="${PAD.left - 10}" y="${round(py(value) + 5)}" text-anchor="end">${value}</text>`)}
${marks.map((value) => html`<text x="${round(px(value))}" y="${height - 14}" text-anchor="middle">$${value}</text>`)}
${dots.reverse()}</svg>`;
}

// points: [{name, company, x: 한 달 달러, y: 점수, pick}]
export const valueMap = (points, { label }) => html`${SIZES.map((size) => draw(points, label, size))}`;

// 가장 큰 값이 100%. 아주 작은 값도 2%는 그려 있다는 것을 보인다.
export function priceBars(rows) {
  const top = Math.max(...rows.map((row) => row.value));
  return html`<ul class="bars">${rows.map((row) => html`<li class="${row.pick && 'pick'}${row.company && ` co-${String(row.company.key).replace(/[^\w-]/g, '')}`}"><b>${row.name}${row.company && html` <span class="muted small">${row.company.name}</span>`}</b><svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 100 16"><rect width="${Math.max(2, round((row.value / top) * 100))}" height="16"/></svg><span class="value">${row.text}${row.sub && html` <span class="muted small">${row.sub}</span>`}</span></li>`)}</ul>`;
}
