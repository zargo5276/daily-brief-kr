// 관리 화면 검사의 준비물. 임시 폴더에 서버를 켜고, 인터넷과 AI와 보내기는 모두 가짜로 바꾼다.
import { request } from 'node:http';
import { ENV_SPEC } from '../../src/core/env.js';
import { startApp } from '../../src/app/index.js';
import { captureLog, tempDir, withEnv } from '../core/helpers.js';

// 실제로 없는 값이다. 글자 모양만 맞췄다.
export const KEY = 'sampleGov24Key+for/tests==';
export const DISCORD = 'https://discord.com/api/webhooks/1234567890/sample-Discord_webhook-part';

const refuse = (name) => async () => { throw new Error(`검사에서 ${name}을(를) 부르면 안 된다`); };

// 머리말을 마음대로 바꿔 보낼 수 있게 fetch 대신 node:http를 쓴다.
export function send(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, method, path, headers: { Host: `127.0.0.1:${port}`, ...headers }, setHost: false }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: response.statusCode, headers: response.headers, text, json: () => JSON.parse(text) });
      });
      response.on('error', reject);
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

export async function openApp(t, { env = {}, deps = {}, home = tempDir(t) } = {}) {
  const clean = Object.fromEntries(ENV_SPEC.map(({ key }) => [key, undefined]));
  withEnv(t, { ...clean, BRIEF_HOME: home, BRIEF_NOW: '2026-12-17T09:20+09:00', ...env });
  const log = captureLog();
  const app = await startApp({
    log, port: 0,
    deps: {
      http: { getJson: refuse('인터넷') }, inspect: refuse('Claude'), fetch: refuse('보내기'), kakaoLogin: refuse('카카오 로그인'), openFile: () => {},
      ...deps,
      // 청년 프로그램은 사이트를 읽으므로 늘 가짜로 둔다. 검사가 따로 준 모듈은 그 위에 얹는다.
      modules: { collectBenefits: refuse('지원금 받기'), collectModels: refuse('소식 받기'), buildSite: async () => ({ files: [] }), collectPrograms: async () => ({ status: 'off', sources: [], items: [], closed: 0, elsewhere: [] }), ...deps.modules },
    },
  });
  t.after(() => app.stop());
  const origin = app.address();
  const port = Number(new URL(origin).port);
  const json = { Origin: origin, 'Content-Type': 'application/json' };
  const enter = (code, headers = {}) => send(port, { method: 'POST', path: '/api/enter', headers: { ...json, ...headers }, body: JSON.stringify({ code }) });
  const { token } = (await enter(new URL(app.entryUrl()).hash.slice(1))).json();
  return {
    app, log, home, port, origin, token, json, enter,
    raw: (options) => send(port, options),
    get: async (path) => send(port, { path: `/api/${path}`, headers: { 'X-Brief-Token': token } }),
    post: async (path, body = {}) => send(port, { method: 'POST', path: `/api/${path}`, headers: { ...json, 'X-Brief-Token': token }, body: JSON.stringify(body) }),
  };
}

export async function until(check, { tries = 100 } = {}) {
  for (let i = 0; i < tries; i += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('기다리던 일이 일어나지 않았다');
}
