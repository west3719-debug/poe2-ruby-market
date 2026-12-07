// 5분마다 실행되는 예약 함수: 루비 옵션 시세를 몇 개씩 수집해서 Netlify Blobs에 저장
import { getStore } from '@netlify/blobs';
import { emptyState, runBatch } from '../../lib/collector.mjs';

export default async () => {
  const store = getStore('ruby-market');
  const state = (await store.get('state', { type: 'json' })) || emptyState();
  const { done, skipped } = await runBatch(state, {
    budgetMs: 24000,
    maxJobs: Number(process.env.JOBS_PER_RUN) || 7,
  });
  await store.setJSON('state', state);
  console.log(`collected ${done}`, skipped || '', state.lastError?.message || '');
};

export const config = {
  schedule: '*/5 * * * *',
};
