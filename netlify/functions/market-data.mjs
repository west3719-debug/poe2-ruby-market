// 페이지가 읽는 시세 데이터 (/market-data)
import { getStore } from '@netlify/blobs';
import { emptyState, publicData } from '../../lib/collector.mjs';

export default async () => {
  const store = getStore('ruby-market');
  const state = (await store.get('state', { type: 'json' })) || emptyState();
  return new Response(JSON.stringify(publicData(state)), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=30',
    },
  });
};

export const config = {
  path: '/market-data',
};
