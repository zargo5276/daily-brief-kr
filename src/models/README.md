# AI 소식 (src/models)

새 모델, 가격, 점수, 공식 소식, 출시 예정, 용도별 추천을 모아 값 하나로 돌려준다.

## 쓰는 법

```js
import { collectModels, toPublicModels, saveModelsState, collectDemoModels } from './models/index.js';

const models = await collectModels({ settings, claude, issues, now });  // config, stores, http는 안 주면 기본값
const forPublicPage = toPublicModels(models);   // 공개 페이지에는 반드시 이것을 쓴다
saveModelsState(models.nextState);              // 알림을 보낸 뒤에만 부른다
const demo = await collectDemoModels({ now });  // 인터넷과 AI 없이 demo/models.json으로
```

- `nextState`에는 마지막으로 확인한 시각과 가격이 들어 있다. 알림보다 먼저 저장하면, 보내기에 실패한 날의 새 모델이 다음 실행에서 사라진다. `null`이면 저장하지 않는다(`saveModelsState`가 알아서 건너뛴다).
- `stores`는 `{ modelsState, modelsCache }`이고 둘 다 `openStore`가 돌려주는 모양이다. 안 주면 `data/models-state.json`, `data/models-cache.json`을 쓴다. 캐시는 다시 받으면 되는 것이라 실행 중에 바로 적는다.
- 자료를 받지 못한 이유는 `issues`에, AI가 답하지 못한 이유는 `claude.failures`와 `claude.blocked`에 남는다.

## 돌려주는 값

아래 이름과 수치는 모두 지어낸 예다.

```js
{
  status: 'ok',              // 'ok' | 'stale'(오늘 목록을 못 받아 전의 목록을 씀) | 'failed'(모델 목록이 없음. 소식은 있을 수 있음)
  date: '2030-01-02', asOf: '2030-01-02',   // asOf는 모델 목록을 받은 날. failed면 null
  firstRun: false,           // true면 견줄 기록이 없어 newModels와 가격 변동이 비어 있다. recentModels를 보여 준다
  digest: ['첫 줄', '둘째 줄', '셋째 줄'], digestBy: 'ai',   // 'ai' | 'rule'

  newest: Model | null,      // 가장 최근 주요 모델. 새 모델이 없는 날에도 있다
  newModels: [Model],        // 지난 실행 뒤에 나온 것. 주요 모델 먼저
  recentModels: [Model],     // 최근 7일
  featured: [{ company, models: [Model] }],   // 회사별 주요 모델. 주요 회사 3개, 그 밖의 회사 1개

  best: Pick | null, value: Pick | null,      // 가장 좋은 모델, 가성비 모델
  publicPicks: { best, value },               // 공개할 수 있는 점수로만 고른 것. toPublicModels가 best와 value에 넣는다

  prices: {
    changes: [{ id, name, company, releasedAt, price, link, before: { input: 5, output: 25 }, after: { input: 4, output: 20 } }],
    fx: { krwPerUsd: 1300, date: '2030-01-01', source: 'frankfurter', stale: false } | null   // null이면 달러만 보인다
  },
  retiring: [{ id, name, company, releasedAt, price, link, expiresAt: '2030-01-20', daysLeft: 18 }],   // 30일 안에 없어지는 모델

  upcoming: {
    status: 'ok',            // 'ok' | 'saved'(이번에 못 찾아 전에 찾은 것) | 'off'(AI 꺼짐) | 'failed'
    asOf: '2030-01-02',      // 찾은 날. 웹 검색은 사흘에 한 번 한다
    items: [{ company, name: 'Alpha 5', when: '다음 달', change: '음성 대화를 지원합니다.', url, published: '2029-12-28', kind: 'official', verified: true, foundOn: '2030-01-02' }]
    // kind: 'official' 회사 사이트 | 'press' 언론사.  when은 모르면 '아직 모름', change는 빈 글일 수 있다
    // verified: 근거 글을 직접 열어 모델 이름을 확인했는지
  },

  news: [{ title: 'Introducing Alpha 4', titleKo: '알파 4 공개' | null, short: '알파 4 공개', summary, company, source, date: '2030-01-01', url, importance: 3, by: 'ai' }],
  // 중요한 것 먼저. 화면에는 titleKo ?? title, 좁은 알림에는 short. importance 3 큰 출시, 2 쓰는 사람에게 영향, 1 그 밖
  newsStatus: 'ok',          // 'ok' | 'partial'(일부 사이트를 못 읽음) | 'failed'. 빈 news와 구별한다

  scores: {
    columns: [{ key: 'overall', label: '종합', name, explain, source: 'epoch', publicOk: true, unit: '점' }],   // 표의 칸. 이 순서로 보인다
    indexVersion: 5, versionChanged: false,    // 지수의 버전이 바뀐 날은 changes가 비고 versionChanged가 true
    changes: [{ id, name, before: 60, after: 62, source: 'aa', publicOk: false }]
  },

  recommend: {
    by: 'ai',                // 'ai' | 'rule'. 화면에 누가 골랐는지 적는다
    tasks: [{ key: 'daily', label: '일상 질문', desc: '궁금한 것, 아이디어', kind: 'text', picks: [{ id, name, company, releasedAt, reason, price, monthly, link }] }],
    assumption: { perDay: 20, days: 30, inputTokens: 1000, outputTokens: 500 }   // 한 달 어림값의 전제. failed면 null
  },                         // kind가 'image'면 price와 monthly는 null

  unmatched: [{ name, key, company: 'openai', releasedAt, scores: [{ label: '추론', publicOk: true }] }],   // 모델에 잇지 못한 점수. config/models.json의 aliases에 더한다
  attributions: [{ key, name, text, url, publicOk }],   // 화면 아래에 적을 출처
  nextState: { … } | null,
  demo: true                 // 예시 실행일 때만
}

Model = {
  id: 'acme/alpha-4', name: 'Alpha 4', company: { key: 'acme', name: 'Acme', tier: 'main' },   // tier: 'main' | 'other'
  releasedAt: '2030-01-02', listedAt: '2030-01-02T01:00:00.000Z',
  price: { input: 4, output: 20 },             // 100만 토큰의 달러. 모르면 null
  monthly: { usd: 8.4, level: 'mid' } | null,  // level: 'free' | 'cheap' | 'mid' | 'high'
  scores: { overall: { value: 170.1, source: 'epoch', publicOk: true } },   // 키는 columns의 key. 없는 점수는 키가 없다(0이 아니다)
  context: 1000000, openWeight: false, expiresAt: null,
  major: true,        // 주요 회사이거나 그에 버금가는 모델
  special: false,     // 특정 분야용
  editionOf: null,    // 같은 날 같은 값으로 나온 다른 판이면 원래 모델의 id
  link: 'https://openrouter.ai/acme/alpha-4'   // 예시 실행에서는 빈 글
}
Pick = { id, name, company, releasedAt, price, monthly, link, score: { value, source, publicOk }, scoreKey: 'overall', reason: '1위와 7점 차이, 값은 12분의 1쯤입니다.' }
```

점수의 `source`는 `epoch`(Epoch AI), `aa`(Artificial Analysis), `company`(회사가 발표한 값. `url`에 원문이 있고 화면에 "회사가 잰 값"이라고 적는다)이다.

## 공개 페이지

다시 내놓아도 되는 점수만 싣는다. 나머지에는 `publicOk: false`가 붙어 있고 `toPublicModels`가 모두 뺀다.

| 점수 | 공개 | 이유 |
|---|---|---|
| 종합(Epoch Capabilities Index) | 실음 | Epoch AI가 여러 시험을 합쳐 계산해 내놓는 지수. 출처를 적으면 쓸 수 있다(CC BY 4.0) |
| 추론(GPQA Diamond), 지식(SimpleQA Verified), 코딩(MirrorCode) | 실음 | Epoch AI가 직접 잰 값. 조건은 위와 같다 |
| 코딩(Cursor)(CursorBench) | 뺌 | Cursor가 잰 값을 Epoch AI가 모은 것. Epoch AI는 밖에서 가져온 자료에는 원래 주인의 이용 조건이 그대로 남는다고 안내하고, CursorBench의 조건은 확인되지 않았다 |
| 종합(Artificial Analysis) | 뺌 | 이용 조건이 받은 수치를 표나 파일로 다시 내놓는 것을 막는다 |

- 시험을 공개하려면 `config/models.json`의 `scores.benchmarks`에 `"public": true`를 적는다. 적지 않으면 공개하지 않는다. 파일 이름이 `_external.csv`로 끝나는 시험은 밖에서 가져온 자료라서 `true`라고 적어도 공개하지 않는다. 같은 파일에 출처(`Source`)가 적힌 줄이 섞여 있으면 공개하는 시험에서는 그 줄을 쓰지 않는다.
- 이 값이 표의 칸(`columns`), 모델의 점수, 회사 발표문에서 찾은 점수, `unmatched`에 똑같이 붙는다.
- MirrorCode는 원본 코드를 보지 않고 프로그램을 똑같이 다시 만들게 하는 시험이다. 문제 수가 적어 오차가 10점 안팎이므로 몇 점 차이로 순서를 가리지 않는다.
- 용도별 추천은 공개되는 글이라 공개할 수 있는 점수만 근거로 쓴다. 일에 맞는 점수를 가진 모델이 셋보다 적으면 종합 점수로 고르고 이유도 그렇게 적는다. 세 줄 요약과 가장 최근 모델은 점수를 쓰지 않는다.
- 최고와 가성비, 점수 변화에는 공개할 수 없는 점수가 쓰이므로 원래 값을 공개 페이지에 바로 쓰지 않는다.

## 고르는 규칙

| 무엇 | 규칙 |
|---|---|
| 새 모델 | 지난 기록에 없던 번호이고, 발표한 지 30일 안인 것. `:free`처럼 파는 방식만 다른 번호와 별칭은 뺀다 |
| 가격 변동 | 5%보다 많이 바뀐 것. 여러 업체가 파는 공개 모델은 최저가가 날마다 흔들려 뺀다 |
| 가장 좋은 모델 | 종합 점수가 가장 높은 것. Artificial Analysis가 있으면 그것, 없으면 Epoch AI |
| 가성비 모델 | 점수가 1위의 80% 이상(Epoch는 10점 안쪽)이고 1위보다 싼 것 가운데 점수를 한 달 어림값으로 나눈 값이 가장 큰 것 |
| 이름 잇기 | 번호, 이름, 추론 세기를 뗀 이름 순서로 정확히 같을 때만. 비슷한 이름에 붙이지 않는다 |

숫자는 `config/models.json`의 `limits`에서 바꾼다. 회사, 점수 시험, 용도, 믿는 사이트도 그 파일에, 소식 주소는 `config/feeds.json`에 있다.

## AI가 하는 일과 확인

AI는 한국어 제목과 중요도, 세 줄 요약, 용도별 추천, 출시 예정 검색, 발표문의 점수 찾기만 한다. 답에 자료에 없는 숫자가 있으면 버리고, 표에 없는 모델 이름도 버린다. 출시 예정은 근거 사이트가 목록에 있고 그 글에 모델 이름이 실제로 있을 때만 남긴다(사이트가 접속을 막으면 `verified: false`로 남기고 숫자를 지운다). AI가 꺼져 있으면 한국어 제목과 출시 예정이 빠지고 나머지는 규칙으로 만든다.

하루에 부르는 횟수는 소식, 추천, 요약이 한 번씩이고 사흘에 한 번 웹 검색이 더해진다. 점수가 빈 새 모델의 발표문이 있으면 세 번까지 더 부른다. 자료가 같으면 저장한 답을 쓴다.

## 파일

| 파일 | 하는 일 |
|---|---|
| `index.js` | 전체 흐름, 공개용 걸러 내기, 예시 실행 |
| `openrouter.js` | 모델 목록과 가격, 지난 실행과 견주기 |
| `scores.js`, `zip.js` | 점수와 환율 받기, 모델에 붙이기 |
| `match.js` | 자료마다 다른 이름 잇기 |
| `selfreport.js` | 회사 발표문에서 점수 찾기 |
| `news.js` | 공식 소식과 한국어 제목 |
| `upcoming.js` | 출시 예정 |
| `pick.js`, `recommend.js` | 최고와 가성비, 용도별 추천 |
| `digest.js` | 세 줄 요약 |
| `cache.js`, `text.js` | 받은 자료 보관, 글 다루기 |
