import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIssues } from '../../src/core/issues.js';

test('성공하면 결과를, 실패하면 대신할 값을 주고 이유를 모은다', async () => {
  const issues = createIssues();
  assert.equal(await issues.run('가', async () => 1, 0), 1);
  assert.deepEqual(await issues.run('나', async () => { throw new Error('끊김'); }, [], { fix: '다시 실행' }), []);
  assert.equal(await issues.run('다', () => { throw new Error('바로 던짐'); }), null);
  assert.deepEqual(issues.list, [
    { name: '나', reason: '끊김', fix: '다시 실행' },
    { name: '다', reason: '바로 던짐', fix: '' },
  ]);
});

test('오류가 가져온 고치는 법을 앞세우고, 같은 일은 한 번만 적는다', async () => {
  const added = [];
  const issues = createIssues({ onAdd: (item) => added.push(item) });
  const boom = () => { throw Object.assign(new Error('막힘'), { fix: '키를 바꾸기' }); };
  await issues.run('가', boom, null, { fix: '기다리기' });
  await issues.run('가', boom, null, { fix: '기다리기' });
  assert.deepEqual(issues.list, [{ name: '가', reason: '막힘', fix: '키를 바꾸기' }]);
  assert.equal(added.length, 1);
});

test('오류가 아닌 것을 던져도 멈추지 않는다', async () => {
  const issues = createIssues();
  assert.equal(await issues.run('가', () => { throw undefined; }, 'x'), 'x');
  assert.equal(issues.list[0].reason, '이유를 알 수 없음');
});
