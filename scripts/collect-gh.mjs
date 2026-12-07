// GitHub Actions에서 1시간마다 실행되는 수집 스크립트
// - 이전 상태(state.json)를 읽어서 이어서 수집하고
// - state.json(수집 상태) + market-data.json(페이지가 읽는 데이터)을 저장
//   → 워크플로가 이 두 파일을 data 브랜치에 올림 (main이 아니라서 넷리파이 배포가 일어나지 않음)
//
// 사용법: node scripts/collect-gh.mjs <폴더>

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { emptyState, runBatch, publicData, updateRates } from '../lib/collector.mjs';

const DIR = process.argv[2] || 'data-out';
const MAX_JOBS = Number(process.env.JOBS_PER_RUN) || 84; // 거래소 한도 6시간 600회 → 시간당 100회 미만
const MAX_MS = (Number(process.env.MAX_MINUTES) || 25) * 60000;
const SEED_URL = process.env.SEED_URL || 'https://poe2-ruby-market.netlify.app/market-data';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadState() {
  try {
    return JSON.parse(await readFile(`${DIR}/state.json`, 'utf8'));
  } catch {}
  // 처음 한 번: 넷리파이에서 모아둔 시세를 가져와 이어서 수집
  try {
    const d = await (await fetch(SEED_URL)).json();
    const s = emptyState();
    Object.assign(s, {
      results: d.results || {}, history: d.history || {}, cursor: d.cursor || 0,
      cycle: d.cycle || 1, lastRunAt: d.lastRunAt || null, jobCount: d.jobCount,
    });
    console.log(`넷리파이 데이터로 시작: 결과 ${Object.keys(s.results).length}건`);
    return s;
  } catch (e) {
    console.log('이전 데이터 없음, 처음부터 수집:', e.message);
    return emptyState();
  }
}

async function save(state) {
  await mkdir(DIR, { recursive: true });
  await writeFile(`${DIR}/state.json`, JSON.stringify(state));
  await writeFile(`${DIR}/market-data.json`, JSON.stringify({ ...publicData(state), collector: 'github-actions' }));
}

const state = await loadState();
await updateRates(state); // 화폐 환산 자동 갱신
const started = Date.now();
let done = 0;
while (done < MAX_JOBS && Date.now() - started < MAX_MS) {
  const wait = (state.pausedUntil || 0) - Date.now();
  if (wait > 0) {
    if (Date.now() - started + wait > MAX_MS) break;
    console.log(`거래소 한도 대기 ${Math.ceil(wait / 1000)}초`);
    await sleep(wait + 1000);
  }
  const r = await runBatch(state, {
    budgetMs: 10 * 60000,
    maxJobs: Math.min(10, MAX_JOBS - done),
    onProgress: (job, res) => console.log(`${job.id} → 매물 ${res.total}`),
  });
  done += r.done;
  await save(state);
  if (state.lastError) console.log('오류:', state.lastError.message);
  // 한 건도 못 모았고 한도 대기도 아니면(접속 차단 등) 더 돌지 않음
  if (r.done === 0 && !((state.pausedUntil || 0) > Date.now())) break;
}
await save(state);
console.log(`이번 실행 수집 ${done}건, 커서 ${state.cursor}`);
