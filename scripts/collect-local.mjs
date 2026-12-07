// 내 PC에서 한 바퀴 전체를 수집해서 public/data/snapshot.json 으로 저장
// (배포 직후 빈 화면 대신 바로 보여줄 초기 데이터, 또는 넷리파이 없이 쓰고 싶을 때)
//
// 사용법:  node scripts/collect-local.mjs
// 중간에 꺼도 다음 실행 때 이어서 수집합니다.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { emptyState, runBatch, publicData } from '../lib/collector.mjs';
import { jobsFor } from '../lib/mods.mjs';

const STATE_FILE = new URL('../.local-state.json', import.meta.url);
const OUT_FILE = new URL('../public/data/snapshot.json', import.meta.url);

let state;
try {
  state = JSON.parse(await readFile(STATE_FILE, 'utf8'));
} catch {
  state = emptyState();
}
const total = jobsFor().length;
const startCycle = state.cycle || 1;

while ((state.cycle || 1) === startCycle) {
  const wait = (state.pausedUntil || 0) - Date.now();
  if (wait > 0) {
    console.log(`거래소 한도 때문에 ${Math.ceil(wait / 1000)}초 대기...`);
    await new Promise((r) => setTimeout(r, wait + 1000));
  }
  await runBatch(state, {
    budgetMs: 60000,
    maxJobs: 5,
    onProgress: (job, r) => console.log(`[${(state.cursor % total) + 1}/${total}] ${job.id} → 매물 ${r.total}개`),
  });
  if (state.lastError) console.log('오류:', state.lastError.message);
  await writeFile(STATE_FILE, JSON.stringify(state));
  await mkdir(new URL('../public/data/', import.meta.url), { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(publicData(state)));
  // 6시간 600회 한도를 넘지 않도록 5개마다 쉼 (시간당 약 90회)
  await new Promise((r) => setTimeout(r, 200000));
}
console.log('한 바퀴 수집 완료 →', OUT_FILE.pathname);
