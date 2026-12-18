# 지금 소식 받기 (선택)

공개 페이지에서 로그인한 사람이 단추를 누르면, 그 순간의 AI 소식 세 줄을 만들어 보여 줍니다. 이 기능이 없어도 매일 아침 소식은 그대로 옵니다.

```
페이지의 단추 → Supabase 서버 함수 → GitHub 실행(live.yml) → 서버 함수 → 요청 표 → 페이지
               로그인·허용·횟수 확인    소식 세 줄 만들기      결과 저장
```

**누를 때마다 내 Claude 사용량과 GitHub 실행 시간이 나갑니다.** 그래서 처음에는 아무도 쓸 수 없고, 내가 적어 둔 사람만 쓸 수 있습니다.

## 먼저 있어야 하는 것

- [ ] GitHub에서 매일 실행이 돌고 있을 것 (`node src/cli.js cloud-setup`)
- [ ] 공개 페이지가 열릴 것 (`.env`의 `PUBLISH=1`, `PAGES_BASE_URL`). 무료 GitHub 요금제에서는 비공개 저장소의 Pages를 켤 수 없어, 유료 요금제나 다른 정적 호스팅이 필요합니다.

## 준비하는 차례

여섯 단계입니다. 1번을 마친 뒤 `node src/cli.js live-setup`을 실행하면 아래에 넣을 값이 내 것으로 채워져 나오고, 어디까지 됐는지도 확인합니다.

### 1. Supabase 프로젝트

1. <https://supabase.com/dashboard>에서 프로젝트를 만듭니다. 다른 일에 쓰던 프로젝트와 섞지 않는 편이 안전합니다.
2. 위쪽의 **Connect**에서 프로젝트 주소와 Publishable key를 복사해 `.env`의 `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`에 적습니다. 공개되어도 되는 값입니다. `sb_secret_`으로 시작하는 키는 적지 않습니다.

### 2. 표와 권한

**SQL Editor**에 [`setup.sql`](setup.sql)을 통째로 붙여 넣고 실행합니다. 이어서 내 GitHub 아이디를 허용합니다.

```sql
insert into public.live_allowed (login) values ('내-깃허브-아이디');
```

### 3. GitHub 로그인

1. <https://github.com/settings/applications/new>에서 OAuth 앱을 만듭니다. Homepage URL은 공개 페이지 주소, Authorization callback URL은 `https://프로젝트.supabase.co/auth/v1/callback`입니다.
2. Supabase의 **Authentication > Sign In / Providers > GitHub**를 켜고 Client ID와 Client Secret을 넣습니다.

### 4. 로그인한 뒤 돌아올 주소

**Authentication > URL Configuration**의 Site URL과 Redirect URLs에 공개 페이지 주소를 끝의 `/`까지 똑같이 적습니다. `*`을 쓰면 그 모양에 맞는 다른 주소로도 로그인 정보가 갈 수 있으니 정확한 주소 하나만 적습니다.

### 5. GitHub 실행을 시작할 토큰

[세분화된 토큰](https://github.com/settings/personal-access-tokens/new)을 만듭니다. `live-setup`이 보여 주는 주소로 열면 이름과 권한이 채워져 있습니다.

- Repository access: **Only select repositories**에서 내 비공개 저장소 하나
- Permissions: **Actions**를 Read and write (Metadata 읽기는 저절로 붙습니다)
- 만료일을 적어 두세요. 지나면 단추를 눌러도 시작되지 않습니다.

### 6. 서버 함수

1. **Edge Functions > Deploy a new function > Via Editor**에서 이름을 `live`로 하고 [`functions/live/index.js`](functions/live/index.js)를 통째로 붙여 넣어 올립니다. Supabase CLI를 쓴다면 `supabase functions deploy live`입니다.
2. **Edge Functions > Secrets**에 두 값을 넣습니다.

| 이름 | 값 |
|---|---|
| `LIVE_REPO` | `주인/비공개저장소` |
| `LIVE_GITHUB_TOKEN` | 5에서 만든 토큰 |

기본 가지가 `main`이 아니면 `LIVE_BRANCH`도 넣습니다.

마지막으로 `node src/cli.js cloud-setup`을 다시 실행해 `.env`의 두 값을 GitHub에 옮깁니다. 다음에 페이지가 만들어질 때 단추가 나타납니다.

## 쓰는 사람과 횟수 바꾸기

**Table Editor**에서 고칩니다. 바로 적용됩니다.

| 하고 싶은 것 | 고칠 곳 |
|---|---|
| 한 사람 더 허용 | `live_allowed`에 줄을 더하고 `login`에 GitHub 아이디만 적기 |
| 허용 취소 | `live_allowed`에서 그 줄 지우기 |
| 횟수 바꾸기 | `live_settings`의 `wait_seconds`(90초), `per_person_day`(20번), `everyone_day`(80번) |
| 잠시 멈추기 | `live_settings`의 `everyone_day`를 0으로 |
| 누구나 쓰게 열기 | `live_settings`의 `open_to_everyone` 켜기 |

누구나 쓰게 열면 GitHub 계정이 있는 모르는 사람도 내 사용량을 씁니다. 하루 전체 횟수를 먼저 낮추세요.

## 드는 것

- **Claude**: 한 번에 haiku를 한 번 부르고, 시험했을 때 약 4,300토큰이었습니다. `AI=claude`가 아니면 AI 없이 규칙으로 세 줄을 만듭니다.
- **GitHub 실행 시간**: 1분 단위로 올려 셉니다. 한 번에 1~2분으로 잡으면 하루 80번을 매일 채울 때 한 달 2,400~4,800분입니다. 무료 계정의 몫은 한 달 12달러어치(표준 리눅스로 2,000분)라 넘습니다. 매일 아침 실행과 같은 몫을 나눠 씁니다.
- **Supabase**: 무료 요금제로 됩니다. 일주일쯤 쓰지 않으면 프로젝트가 쉬므로, 단추가 먹지 않으면 대시보드에서 다시 켭니다.

## 무엇을 막고 있나

| 걱정 | 막는 곳 |
|---|---|
| 남의 요청과 결과 읽기 | 표의 줄 단위 권한(RLS). 자기 줄만 읽고 아무것도 쓰지 못합니다 |
| 로그인하지 않고 부르기 | 서버 함수가 로그인 토큰을 Supabase에 물어 확인합니다 |
| 동시에 여러 번 눌러 횟수 넘기기 | 데이터베이스가 자물쇠를 잡고 한 번에 하나씩 확인하며 적습니다 |
| 허용한 사람의 옛 아이디를 다른 사람이 가져가기 | 처음 쓸 때 GitHub 계정 번호를 함께 적어 둡니다 |
| 결과를 지어내 보내기 | GitHub가 서명한 실행 신분증(OIDC)으로 내 비공개 저장소의 `live.yml`인지 확인합니다 |
| 요청 번호나 결과에 명령, 스크립트 넣기 | 번호는 UUID만 받고, 결과는 정해 둔 칸만 글자로 옮깁니다 |
| 로그인한 뒤 다른 주소로 보내기 | 돌아올 주소는 늘 지금 페이지이고, Supabase도 적어 둔 주소만 받습니다 |

비밀 값은 서버 함수의 비밀 칸에만 있습니다. GitHub에는 Supabase의 관리자 키를 두지 않습니다. 로그인한 사람의 GitHub 아이디와 메일 주소는 Supabase의 Authentication에 저장되고, 요청 기록은 30일 뒤 다음 요청이 올 때 지워집니다.

## 안 될 때

| 화면에 나오는 말 | 볼 곳 |
|---|---|
| 허락되지 않았습니다 | `live_allowed`의 `login`. 아이디를 바꾼 뒤 다른 사람이 쓰던 줄이면 지우고 다시 적습니다 |
| 만드는 일을 시작하지 못했습니다 | `LIVE_REPO`, `LIVE_GITHUB_TOKEN`의 만료와 권한. 이유는 Edge Functions > live > Logs |
| 소식을 만들지 못했습니다 | GitHub 저장소의 Actions > 지금 소식 |
| 로그인을 마치지 못했습니다 | 3번의 callback 주소, 4번의 돌아올 주소 |

끄려면 `.env`의 두 값을 지우고 `cloud-setup`을 다시 실행합니다. GitHub의 Variables에 남아 있으면 그것도 지웁니다. 페이지에서 단추와 관련 코드가 모두 사라집니다.
