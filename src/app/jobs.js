// 오래 걸리는 일을 하나씩 맡아 돌리고, 어디까지 했는지 화면에 알려 준다.
import { redact, safeReason } from '../core/redact.js';
import { AppError } from './server.js';

const MAX_LINES = 400;

export function createJobs() {
  const jobs = new Map();

  return {
    isRunning: (name) => Boolean(name ? jobs.get(name)?.running : [...jobs.values()].some((job) => job.running)),
    read(name) {
      const job = jobs.get(name);
      if (!job) return null;
      const { running, startedAt, finishedAt, ok, stages, lines } = job;
      return { running, ok, seconds: Math.round(((finishedAt ?? Date.now()) - startedAt) / 1000), stages, lines: lines.slice(-MAX_LINES) };
    },
    // work({log, stage})는 끝 코드를 돌려준다. 0이면 잘 끝난 것이다.
    start(name, work) {
      if (jobs.get(name)?.running) throw new AppError('이미 하고 있습니다. 끝날 때까지 기다려 주세요.', { status: 409 });
      const job = { running: true, startedAt: Date.now(), finishedAt: null, ok: null, stages: [], lines: [] };
      jobs.set(name, job);
      const write = (mark) => (text = '') => {
        for (const line of redact(text).split('\n')) job.lines.push(`${mark}${line}`);
      };
      const log = { info: write(''), ok: write('[정상] '), warn: write('[주의] '), error: write('[오류] ') };
      // 단계의 이름과 상태(doing, done, failed, skipped)를 적는다. 여러 단계가 함께 돌 수 있다.
      // run이 받는 tell(글)로 그 단계에서 지금 하는 일을 적는다.
      // 오류 없이 끝났어도 얻은 것이 없으면 마쳤다고 하지 않도록, endOf(결과)가 끝난 상태를 정한다.
      const stage = async (label, run, endOf = () => 'done') => {
        const item = { label, state: 'doing', detail: '' };
        job.stages.push(item);
        try {
          const value = await run((text) => { item.detail = redact(text); });
          item.state = endOf(value);
          return value;
        } catch (error) {
          item.state = 'failed';
          throw error;
        } finally {
          item.detail = '';
        }
      };
      job.finished = (async () => {
        try {
          job.ok = (await work({ log, stage })) === 0;
        } catch (error) {
          job.ok = false;
          log.error(safeReason(error));
        } finally {
          job.running = false;
          job.finishedAt = Date.now();
        }
      })();
      return job.finished;
    },
  };
}
