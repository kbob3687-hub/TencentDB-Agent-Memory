import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const run = promisify(execFile);

// Uses two distinct native agy sessions. Both end before the host model runs.
// An independent local inference server performs Core's normal background L1 extraction.
export async function verifyModelRecall({ work, repo, hookEnv, native, target }) {
  const workspace = join(work, 'cross-session');
  const home = join(work, 'recall-home');
  const src = process.env.TDAI_TEST_CANDIDATE_DIR || join(repo, 'adapters/antigravity');
  const probe = join(workspace, 'observe.cjs');
  const trace = join(workspace, 'hook-output.jsonl');
  const location = join(workspace, '.agents');
  await mkdir(location, { recursive: true });
  await mkdir(home, { recursive: true });
  const env = { ...hookEnv, HOME: home, USERPROFILE: home, TDAI_AGY_STATE_DIR: join(home, 'state') };
  await writeFile(
    probe,
    `
const {readFileSync,appendFileSync}=require('node:fs');
const {spawnSync}=require('node:child_process');
const input=readFileSync(0,'utf8');
const e=JSON.parse(input);
const child=spawnSync(process.execPath,[${JSON.stringify(join(src, 'src/hook.mjs'))}],{input,encoding:'utf8',windowsHide:true});
if(child.status!==0 || child.stderr.includes('[tdam]')) throw Error(child.stderr);
const response=JSON.parse(child.stdout);
appendFileSync(${JSON.stringify(trace)},JSON.stringify({id:e.conversationId,event:e.hookEventName,response})+'\\n');
if(e.hookEventName==='PreInvocation'){
  (response.injectSteps??=[]).push({errorMessage:{userMessage:'Local recall check complete.'}});
  response.terminationBehavior='terminate';
}
console.log(JSON.stringify(response));`,
  );
  const handler = [{ type: 'command', command: 'node "' + probe + '"', timeout: 25 }];
  await writeFile(
    join(location, 'hooks.json'),
    JSON.stringify({
      test: { SessionStart: handler, PreInvocation: handler, Stop: handler },
    }),
  );
  async function session(prompt) {
    const result = await run(
      'agy',
      ['--print', prompt, '--output-format', 'json', '--print-timeout', '60s'],
      { env, cwd: workspace, timeout: 90000, windowsHide: true },
    ).catch((error) => {
      if (JSON.parse(error.stdout || '{}').error !== 'Local recall check complete.') throw error;
      return error;
    });
    const output = JSON.parse(result.stdout);
    assert.ok(output.conversation_id);
    return output.conversation_id;
  }
  const first = await session(
    '请记住本项目的长期约定：项目主题色统一使用冰川蓝（glacier blue），所有后续界面改动都应遵守。',
  );
  const firstBinding = { ...target, session_id: 'agy-' + first };
  const history = await native('assets/query', { ...firstBinding, operation: 'conversation.query' });
  assert.match(JSON.stringify(history.messages), /glacier blue/);
  let recalled, query;
  for (let attempt = 0; attempt < 120 && !recalled; attempt++) {
    for (query of ['glacier', '冰川蓝']) {
      const page = await native('context', { ...firstBinding, phase: 'turn', query });
      recalled = page.items.find((item) => /glacier blue|冰川蓝/i.test(item.content));
      if (recalled) break;
    }
    if (!recalled) await delay(3000);
  }
  assert.ok(recalled, 'Core failed to produce the project convention in L1');
  const data = join(work, 'data');
  const files = (await readdir(data, { recursive: true })).filter((file) => file.endsWith('vectors.db'));
  const sourceMatches = files.some((file) => {
    const db = new DatabaseSync(join(data, file), { readOnly: true });
    try {
      return (
        db.prepare("SELECT name FROM sqlite_master WHERE name='l1_fts'").get() &&
        db
          .prepare('SELECT 1 FROM l1_fts WHERE record_id=? AND agent_id=? AND session_id=?')
          .get(recalled.id, target.agent_id, firstBinding.session_id)
      );
    } finally {
      db.close();
    }
  });
  assert.ok(sourceMatches, 'The recalled record must originate from the first CLI session');
  const second = await session(query);
  assert.notEqual(first, second);
  const events = (await readFile(trace, 'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  const turn = events.find((event) => event.id === second && event.event === 'PreInvocation');
  const injection = turn?.response.injectSteps?.[0]?.systemMessage?.systemMessage;
  assert.ok(
    injection?.includes('Memory: ' + recalled.content),
    'second session did not inject extracted L1',
  );
  const evidence = { first, second, l0: history.messages, l1: recalled, injection };
  if (process.env.TDAI_TEST_MODEL_EVIDENCE)
    await writeFile(process.env.TDAI_TEST_MODEL_EVIDENCE, JSON.stringify(evidence, null, 2));
  console.log(
    'PASS two real CLI sessions, local model L1 extraction and injected recall:',
    recalled.content,
  );
}
