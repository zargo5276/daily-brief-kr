// 판정 시험 채점. 미리 정해 둔 정답과 프로그램의 판정을 견준다. 정답은 AI가 공고 글을 읽고 정했고, 근거 문장이 문제마다 적혀 있다.
//   node eval/benefits/score.js          조건표와 글만 보는 판정(AI 없음)
//   node eval/benefits/score.js --ai     남은 것을 AI에게도 물어본 판정(.env의 AI=claude 필요)
//   node eval/benefits/score.js --file holdout-a    다른 문제로 채점(같은 폴더의 holdout-a.json)
//   --verbose                            맞힌 것까지 모두 보여 준다
// 기준(AI를 켰을 때): 받을 수 있는데 "해당 안 됨"이라고 한 것 0건, 전체 일치 90% 이상. 못 미치면 1로 끝난다.
// AI 없이 채점한 점수는 참고로만 보여 준다. 글의 조건을 다 설명하지 못하면 확인 필요로 남겨 AI나 사람에게 넘기기 때문이다.
// 문제에 accept가 있으면 거기 적힌 답은 모두 맞은 것으로 친다.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadEnv, readSettings } from '../../src/core/env.js';
import { createClaude } from '../../src/core/claude.js';
import { createIssues } from '../../src/core/issues.js';
import { validateProfile } from '../../src/core/profile.js';
import { now } from '../../src/core/time.js';
import { buildPerson } from '../../src/benefits/person.js';
import { toBenefit } from '../../src/benefits/gov24.js';
import { judgeByRules } from '../../src/benefits/rules.js';
import { judgeBenefits, verdictOf } from '../../src/benefits/judge.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
// 무엇이 정한 판정인가
const HOW = { ai: '[AI]', guess: '[짐작]', situation: '[겪은 일이 있어야 받음]' };
const LABEL = { match: '해당', check: '확인 필요', no: '해당 안 됨' };
export const PASS_RATE = 0.9;

// 문제 파일의 이름에서 사람 파일을 찾는다. holdout-a.json의 사람은 holdout-people.json에 있다.
function load(file) {
  if (!/^[\w-]+$/.test(file) || !existsSync(new URL(`./${file}.json`, import.meta.url))) throw new Error(`문제 파일 eval/benefits/${file}.json이 없습니다.`);
  const own = `./${file.split('-')[0]}-people.json`;
  return { ...read(`./${file}.json`), people: read(existsSync(new URL(own, import.meta.url)) ? own : './people.json') };
}

export async function score({ ai = false, claude = null, file = 'cases' } = {}) {
  const { cases, people } = load(file);
  const medianIncome = read('../../config/median-income.json');
  const today = now('2026-12-17T07:00:00+09:00');
  const results = [];
  for (const name of [...new Set(cases.map((item) => item.person))]) {
    const { profile } = validateProfile(people[name], { year: today.year });
    const person = buildPerson(profile, { today, medianIncome });
    const mine = cases.filter((item) => item.person === name).map((item) => {
      const benefit = toBenefit(item.service, item.conditions, { level: 'nation', code: '', name: '전국' }, today);
      return { item, benefit, rule: judgeByRules(item.service, item.conditions, person) };
    });
    let judged = new Map();
    if (ai) {
      const issues = createIssues();
      const store = { get: () => ({}), set: () => {} };
      const list = await judgeBenefits({ entries: mine.map(({ benefit, rule }) => ({ benefit, rule })), profile, claude, issues, today, store, medianIncome });
      judged = new Map(list.map((entry) => [entry.id, entry]));
      for (const issue of issues.list) console.error(`${issue.name}: ${issue.reason}`);
    }
    for (const { item, benefit, rule } of mine) {
      const entry = judged.get(benefit.id);
      results.push({
        person: name, title: item.service.서비스명, expected: item.answer, accept: item.accept ?? [item.answer], why: item.why ?? item.evidence,
        got: entry?.verdict ?? verdictOf(rule.status), reason: entry?.reason ?? rule.reasons.join(' / '), by: entry?.by ?? rule.by ?? 'rule',
      });
    }
  }
  return { results, ...summarize(results) };
}

// got에 무엇이 들었든 같은 방법으로 센다. 그래서 "전부 해당 안 됨"이라고 했을 때와도 견줄 수 있다.
function summarize(results) {
  const count = (test) => results.filter(test).length;
  return {
    total: results.length,
    agree: count((r) => r.accept.includes(r.got)),
    lost: count((r) => r.got === 'no' && !r.accept.includes('no')),
    overclaimed: count((r) => r.got === 'match' && !r.accept.includes('match')),
    wrongMatch: count((r) => r.got === 'match' && r.expected === 'no' && !r.accept.includes('match')),
  };
}

function table(results) {
  const kinds = Object.keys(LABEL);
  const lines = ['정답 \\ 판정', ...kinds.map((kind) => LABEL[kind])].join(' | ');
  return [lines, ...kinds.map((expected) => {
    const mine = results.filter((r) => r.expected === expected);
    return [`${LABEL[expected]}(${mine.length})`, ...kinds.map((got) => mine.filter((r) => r.got === got).length)].join(' | ');
  })].join('\n');
}

export async function main(args = process.argv.slice(2)) {
  const ai = args.includes('--ai');
  const verbose = args.includes('--verbose');
  const file = args.includes('--file') ? String(args[args.indexOf('--file') + 1] ?? '').replace(/\.json$/, '') : 'cases';
  let claude = null;
  if (ai) {
    loadEnv();
    claude = createClaude({ settings: readSettings() });
    if (!claude.enabled) {
      console.error('AI가 꺼져 있습니다. .env에 AI=claude를 적거나 --ai 없이 실행해 주세요.');
      return 2;
    }
  }
  const result = await score({ ai, claude, file });
  for (const r of result.results) {
    const right = r.accept.includes(r.got);
    if (!verbose && right) continue;
    console.log(`${right ? '맞음' : '틀림'}  ${r.person} | ${r.title}\n      정답 ${LABEL[r.expected]} (${r.why})\n      판정 ${LABEL[r.got]} (${r.reason}) ${HOW[r.by] ?? ''}`);
  }
  const rate = result.agree / result.total;
  console.log(`\n문제 ${result.total}건, 일치 ${result.agree}건(${(rate * 100).toFixed(0)}%)`);
  console.log(`잘못 뺀 것 ${result.lost}건 (기준 0건), 해당이 아닌데 해당이라고 한 것 ${result.overclaimed}건(그 가운데 받을 수 없는 것 ${result.wrongMatch}건)`);
  const lost = result.results.filter((r) => r.got === 'no' && !r.accept.includes('no'));
  if (lost.length) console.log(`잘못 뺀 것을 정한 곳: 규칙 ${lost.filter((r) => r.by === 'rule').length}, 짐작 ${lost.filter((r) => r.by === 'guess').length}, 겪은 일이 있어야 받는 것으로 따로 둠 ${lost.filter((r) => r.by === 'situation').length}, AI ${lost.filter((r) => r.by === 'ai').length}`);
  console.log(`\n${table(result.results)}`);
  const allNo = summarize(result.results.map((r) => ({ ...r, got: 'no' })));
  console.log(`\n견줄 점수: 전부 "해당 안 됨"이라고 하면 일치 ${allNo.agree}건(${((allNo.agree / allNo.total) * 100).toFixed(0)}%), 잘못 뺀 것 ${allNo.lost}건`);
  if (claude) console.log(`AI 호출 ${claude.usage.calls}번, 읽은 토큰 ${claude.usage.input}, 쓴 토큰 ${claude.usage.output}`);
  if (!ai) {
    console.log('AI 없이 채점한 참고 점수입니다. 기준은 --ai를 붙였을 때만 따집니다.');
    return 0;
  }
  const ok = result.lost === 0 && rate >= PASS_RATE;
  console.log(ok ? '기준을 넘었습니다.' : '기준에 못 미칩니다.');
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
