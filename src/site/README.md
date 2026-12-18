# 화면의 바탕

결과 페이지(`src/site`)와 관리 화면(`src/app`)이 함께 쓰는 모양과 조각입니다.

## 화면 한 장 만들기

```js
import { page, html, section, notice, verdictTag } from '../site/layout.js';

const text = page({
  title: '처음 설정', root: '/', nav: [{ key: 'setup', href: '/setup', label: '설정' }], current: 'setup',
  body: html`<div class="lead"><h1>키 두 개를 넣으면 지원금을 찾을 수 있습니다</h1></div>
    ${section({ title: '지원금 자료', body: html`...` })}`,
  scripts: ['app.js'],
  policy: { 'connect-src': "'self'", 'form-action': "'self'" },
});
```

- `html`에 넣은 값은 저절로 이스케이프됩니다. 자료에서 온 글을 문자열 더하기로 HTML에 넣지 않습니다.
- 바깥 주소는 `outLink(주소, 글)`로만 씁니다. http와 https가 아니면 링크가 되지 않습니다.
- 인라인 스크립트와 `style` 속성은 Content-Security-Policy가 막습니다. 동작은 파일로, 모양은 클래스로 씁니다.
- `assets/`에 있어야 하는 파일은 `ASSETS`(`src/site/assets.js`)에 이름과 자리가 적혀 있습니다. 서버는 그 목록에 있는 것만 내주면 됩니다.

## 지난 날짜

하루치 요약은 `data/days-private.json`과 `data/days-public.json`에 따로 쌓입니다(`history.js`). 공개용 파일에는 내 조건과 판정이 들어가지 않습니다. 90일 또는 4MB를 넘으면 오래된 날부터 지웁니다. 보관함(`tools/vault.js`)이 이 두 파일을 함께 옮기므로 GitHub의 새 컴퓨터에서도 이어집니다. 예시 실행은 읽지도 쓰지도 않습니다.

## 지금 소식 받기

`client/live.js`와 `assets/live.css`는 공개 페이지이고 `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`가 둘 다 있을 때만 복사됩니다. 없으면 페이지에 관련 코드와 바깥 주소가 하나도 없습니다. 준비하는 법은 [`supabase/README.md`](../../supabase/README.md)에 있습니다.

## 조각

| 이름 | 쓰는 곳 |
|---|---|
| `section({id, title, note, body, action})` | 제목이 있는 구역. 제목은 결론을 말하는 문장 |
| `notice({tone, title, text, next, command})` | 상태 안내. tone은 `info`, `warn`, `bad`. next에는 다음에 할 일 |
| `verdictTag('match' \| 'check' \| 'no')`, `tag(글, 종류)` | 꼬리표 |
| `deadlineWords(지원금)` | 남은 날을 쓰는 말. 상시와 읽지 못한 것을 나눈다 |
| 클래스 `primary`, `danger`, `plain` | 단추의 종류. 한 화면에 `primary`는 하나 |
| 클래스 `field`, `hint`, `error`, `choices`, `choice` | 입력칸 묶음, 도움말, 틀린 값 안내, 고르는 단추 |
| 클래스 `tier-title`, `fold`, `fold-body`, `inner`, `reason` | 지원금을 쓸모와 뺀 까닭으로 나눈 묶음. 첫 묶음은 펼치고 나머지는 `details`로 접는다 |
| 클래스 `rows`와 `row`, 표의 `stack`, `cells` | 지원금 목록 한 줄, 좁은 화면에서 묶음으로 바뀌는 표(칸이 다섯 개를 넘으면 `cells`) |

## 색

색은 뜻이 있을 때만 씁니다. `--link` 누를 수 있는 것, `--ok` 해당, `--check` 확인 필요, `--bad` 마감이 가까운 것과 실패. 값은 `assets/site.css` 맨 위에 밝은 화면과 어두운 화면이 나란히 있습니다. `npm test`가 글자와 바탕의 명암비(4.5:1)를 확인합니다.

## 글꼴

Pretendard 400, 600, 700(SIL Open Font License 1.1). 라이선스는 `assets/fonts/OFL-Pretendard.txt`에 있습니다.
