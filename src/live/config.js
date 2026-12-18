// "지금 소식 받기"를 켤지 정하는 두 값(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)을 확인한다.
// 이 두 값은 공개 페이지에 그대로 실리므로, 모양이 다르거나 비밀 키이면 쓰지 않는다.

const URL_SHAPE = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.supabase\.co$/;

// 예전 키는 JWT라는 글자이고, 가운데 토막에 권한(role)이 적혀 있다.
function roleOf(key) {
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role ?? '';
  } catch {
    return '';
  }
}

// 문제가 없으면 null, 있으면 무엇이 틀렸는지. 값은 글에 넣지 않는다.
export function checkSupabaseUrl(value) {
  return URL_SHAPE.test(value.replace(/\/+$/, '')) ? null : 'https://영문과숫자.supabase.co 모양의 주소만 쓸 수 있습니다. 뒤에 /rest/v1 같은 것을 붙이지 않습니다.';
}

export function checkSupabaseKey(value) {
  if (/^sb_secret_/i.test(value) || roleOf(value) === 'service_role') return '비밀 키입니다. 페이지에 실리면 누구나 자료를 고칠 수 있습니다. sb_publishable_로 시작하는 공개 키를 넣어 주세요.';
  return /^sb_publishable_[\w-]{10,}$/.test(value) || roleOf(value) === 'anon' ? null : 'sb_publishable_로 시작하는 공개 키를 넣어 주세요.';
}

// {url, key} 또는 null. 하나라도 비었거나 틀리면 기능을 켜지 않는다.
export function readLiveConfig({ SUPABASE_URL: url = '', SUPABASE_PUBLISHABLE_KEY: key = '' } = {}) {
  if (!url || !key || checkSupabaseUrl(url) || checkSupabaseKey(key)) return null;
  return { url: url.replace(/\/+$/, ''), key };
}
