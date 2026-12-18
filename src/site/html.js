// HTML을 만드는 작은 도구.
//
// html`...`의 ${} 자리에 들어간 글은 늘 이스케이프된다. 자료에 <script>가 들어 있어도 글자로만 보인다.
// html`...`끼리는 그대로 이어지고, null과 false는 빈 글이 된다.
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (letter) => ENTITIES[letter]);

class Safe {
  constructor(text) { this.text = text; }

  toString() { return this.text; }
}

const render = (value) => {
  if (value instanceof Safe) return value.text;
  if (Array.isArray(value)) return value.map(render).join('');
  if (value === null || value === undefined || value === false || value === true) return '';
  return esc(value);
};

export function html(parts, ...values) {
  let text = parts[0];
  for (let i = 0; i < values.length; i += 1) text += render(values[i]) + parts[i + 1];
  return new Safe(text);
}

// http와 https 주소만 링크로 쓴다. javascript:, data:, 파일 주소, 아이디가 든 주소는 빈 글이 된다.
export function safeUrl(value) {
  const text = String(value ?? '').trim();
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return '';
  const url = new URL(text);
  return url.username || url.password ? '' : url.href;
}

// 새 창으로 여는 바깥 링크. 주소를 쓸 수 없으면 글만 남긴다.
export function outLink(url, label, { className = '' } = {}) {
  const href = safeUrl(url);
  if (!href) return html`${label}`;
  return html`<a class="out ${className}" href="${href}" target="_blank" rel="noopener noreferrer">${label}<span class="sr"> (새 창)</span></a>`;
}

// 스크립트 파일에 자료를 싣는다. 자료 글에 </script>나 줄 바꿈 문자가 있어도 코드가 깨지지 않는다.
// json은 이미 글로 만든 JSON이다. 바꾸는 글자들은 JSON에서 따옴표 안에만 나올 수 있다.
export function dataScriptFromJson(name, json) {
  const safe = json.replace(/[<>&\u2028\u2029]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `(globalThis.BRIEF_DATA ??= {})[${JSON.stringify(name)}] = ${safe};\n`;
}
export const dataScript = (name, value) => dataScriptFromJson(name, JSON.stringify(value));
