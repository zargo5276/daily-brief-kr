// 자료마다 다르게 적힌 모델 이름을 잇는다.
// 비슷해 보인다고 붙이지 않는다. 틀린 점수를 보이는 것보다 빈칸이 낫고, 못 이은 이름은 따로 알린다.
import { tidy } from './text.js';

const EFFORT = /-(?:max|xhigh|high|medium|low|minimal|thinking|adaptive|reasoning|non-reasoning|persistent)$/;

// "OpenAI: Alpha 2.1 (High)"와 "openai/alpha2.1"을 같은 "alpha-2-1"로 만든다.
export function nameKey(text) {
  return tidy(text)
    .toLowerCase()
    .replace(/^[^:()]{1,40}:\s+/, '')
    .replace(/^~?[\w.-]+\//, '')
    // 괄호 속은 추론 세기 같은 설명이라 뗀다. 숫자뿐이면 출시일로 나눈 다른 모델이므로 남긴다.
    .replace(/\((\d+)\)/g, '-$1')
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    // "Alpha3"과 "Alpha 3"처럼 띄어 쓰는 버릇이 자료마다 달라, 글자와 숫자 사이를 늘 나눈다.
    .replace(/([a-z])(?=\d)|(\d)(?=[a-z])/g, '$1$2-')
    .replace(/^-+|-+$/g, '');
}

export function withoutEffort(key) {
  return key.replace(EFFORT, '');
}

export function createMatcher(models, aliases = {}) {
  const byId = new Map(models.map((model) => [model.id, model]));
  const byHand = new Map(Object.entries(aliases).filter(([name]) => !name.startsWith('_')).map(([name, id]) => [nameKey(name), id]));
  const byKey = new Map();
  // 번호가 이름보다 정확하므로 번호를 먼저 넣고, 비어 있는 자리에만 이름을 넣는다.
  for (const model of models) if (!byKey.has(nameKey(model.id))) byKey.set(nameKey(model.id), model);
  for (const model of models) if (!byKey.has(nameKey(model.name))) byKey.set(nameKey(model.name), model);

  const exact = (key) => byId.get(byHand.get(key)) ?? byKey.get(key) ?? null;

  // names는 같은 모델을 가리키는 이름들(이름, 짧은 이름)을 정확한 것부터.
  function find(...names) {
    const keys = names.filter(Boolean).map(nameKey);
    // "qwen4-max"처럼 이름이 원래 max로 끝나는 모델이 있어, 그대로 찾아본 뒤에만 끝을 뗀다.
    for (const step of [(key) => key, withoutEffort]) {
      for (const [i, key] of keys.entries()) {
        const hit = exact(step(key));
        if (!hit) continue;
        // 짧은 이름이 옛 모델과 같은 일이 있다(새 이름 끝에만 날짜가 붙음). 이름에만 있는 숫자가 있으면 다른 모델이다.
        if (i > 0 && hasExtraNumber(keys[0], step(key))) continue;
        return hit;
      }
    }
    return null;
  }
  return { find };
}

function hasExtraNumber(nameKeyText, slugKey) {
  const rest = slugKey.split('-');
  return nameKeyText.split('-').some((part) => {
    const at = rest.indexOf(part);
    if (at >= 0) { rest.splice(at, 1); return false; }
    return /^\d+$/.test(part);
  });
}
