// Run with node --import tsx from MemoryCore.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { LocalSkillAgentTaskQueue } from '../src/core/skill/conversation-add/agent-task-queue.ts';
import { SkillWorkerPool } from '../src/core/skill/conversation-add/worker-pool.ts';

// Match the concurrent workers seen during the CLI run. Only the instance
// changes between the failing Agent and the control.
const queue = new LocalSkillAgentTaskQueue();
const agent = { instance_id: 'one', space_id: 'space', user_id: 'user', team_id: 'team', agent_id: 'agent' };
const attempts = { one: 0, two: 0 };
let now = 0;
let errors = 0;
const pool = new SkillWorkerPool({
  concurrency: 60,
  brpopBlockMs: 10,
  suppressAgentTtlMs: 200,
  now: () => now,
  queue,
  logger: { info() {}, warn() {}, error() { errors++; } },
  resolveBuffer: async () => ({ readTasks: async () => ({ tasks: [] }) }),
  resolveSink: async () => ({}),
  resolveExtractor: async (id) => {
    attempts[id]++;
    if (id === 'one' && now === 0) throw Error('offline');
    return {};
  },
});

async function until(check) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail('Worker pool did not converge. Attempts ' + JSON.stringify(attempts));
}
await queue.enqueueAgent(agent);
await queue.enqueueAgent({ ...agent, instance_id: 'two' });
pool.start();
try {
  await until(async () => errors && (await queue.scanAgentSet()).length === 1);
  assert.deepEqual(attempts, { one: 1, two: 1 });
  assert.equal(errors, 1);
  now = 200;
  await until(async () => (await queue.scanAgentSet()).length === 0);
  assert.equal(attempts.one, 2);
  // A successful attempt must not delay the next job.
  await queue.enqueueAgent(agent);
  await until(async () => (await queue.scanAgentSet()).length === 0);
  assert.deepEqual(attempts, { one: 3, two: 1 });
  assert.equal(errors, 1);
  console.log('PASS 60 workers, one failure per window, independent instances and recovery');
} finally {
  await pool.stop();
}
