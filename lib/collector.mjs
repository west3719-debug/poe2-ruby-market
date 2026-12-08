// 카카오 PoE2 거래소에서 루비 옵션별 즉시구매 시세를 수집하는 공통 로직
// Netlify 예약 함수(netlify/functions/collect.mjs)와 로컬 스크립트(scripts/collect-local.mjs)가 함께 사용

import { MODS, BUNDLES, GROUP_LABELS, JEWELS, bandsFor, jobsFor } from './mods.mjs';

export const LEAGUE = process.env.LEAGUE || 'Standard';
export const TRADE_ORIGIN = process.env.TRADE_ORIGIN || 'https://poe.kakaogames.com';
const USER_AGENT = process.env.USER_AGENT || 'poe2-ruby-market/1.0 (personal price checker)';
const LISTINGS_PER_JOB = 10; // 최저가 순 상위 10개 매물로 최저가/중앙값 계산
const SEARCH_GAP_MS = Number(process.env.SEARCH_GAP_MS) || 2600; // 검색 사이 간격 (거래소 한도 맞춤)
const HISTORY_HOURS = 36; // 시세 변화 계산용 기록 보관 시간
// 기록용 중앙값 계산에만 쓰는 화폐 환산 (페이지 표시는 사용자가 입력한 환산값 사용)
// 화폐 환산 (엑잘 기준). 수집할 때마다 거래소 화폐 교환 시세로 자동 갱신, 실패하면 이전 값 유지
const DEFAULT_RATES = { exalted: 1, divine: Number(process.env.DIVINE_IN_EX) || 530, chaos: Number(process.env.CHAOS_IN_EX) || 72 };
let RATES = { ...DEFAULT_RATES };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function emptyState() {
  return { version: 2, league: LEAGUE, cursor: 0, cycle: 1, pausedUntil: 0, results: {}, history: {} };
}

function statsGroup(job) {
  if (job.kind === 'combo') {
    // 조합: 묶음 옵션 중 "좋은 수치"인 것이 N개 이상
    const b = BUNDLES.find((x) => x.key === job.bundleKey);
    return {
      type: 'count',
      value: { min: job.count },
      filters: b.members.map((m) => ({ id: m.id, value: { min: m.good } })),
    };
  }
  const mod = MODS.find((m) => m.key === job.modKey);
  return {
    type: 'and',
    filters: mod.filters.map((f, i) => {
      const v = job.band.values[i];
      return v == null ? { id: f.id } : { id: f.id, value: { min: v } };
    }),
  };
}

export function buildQuery(job) {
  const jewel = job.kind === 'combo' ? BUNDLES.find((b) => b.key === job.bundleKey).jewel : MODS.find((m) => m.key === job.modKey).jewel;
  return {
    query: {
      status: { option: 'securable' }, // 즉시구매 매물만
      type: JEWELS[jewel].type,
      stats: [statsGroup(job)],
    },
    sort: { price: 'asc' },
  };
}

// 화폐 교환소에서 "엑잘을 내고 want를 받는" 매물들의 비율 → want 1개당 엑잘
// 오래된 1:1 미끼 매물이 섞여 있어서 싼 쪽 30%는 버리고 나머지의 중앙값을 씀
async function exchangeRate(want) {
  const { body } = await call(`/api/trade2/exchange/poe2/${encodeURIComponent(LEAGUE)}`, {
    method: 'POST',
    body: JSON.stringify({ query: { status: { option: 'any' }, have: ['exalted'], want: [want] }, sort: { have: 'asc' }, engine: 'new' }),
  });
  const ratios = Object.values(body.result || {})
    .flatMap((r) => r.listing?.offers || [])
    .filter((o) => o.exchange?.currency === 'exalted' && o.item?.currency === want && o.item.amount > 0)
    .map((o) => o.exchange.amount / o.item.amount)
    .sort((a, b) => a - b);
  if (ratios.length < 5) return null;
  const top = ratios.slice(Math.floor(ratios.length * 0.3));
  return top[top.length >> 1];
}
// poe.ninja 화폐 시세 (1순위). core.rates = 1디바인당 각 화폐 개수
async function ninjaRates() {
  const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(LEAGUE)}&type=Currency`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`poe.ninja ${res.status}`);
  const d = await res.json();
  const r = d.core?.rates || {};
  if (d.core?.primary !== 'divine' || !(r.exalted > 0) || !(r.chaos > 0)) throw new Error('poe.ninja 응답 형식이 달라짐');
  return { divine: Math.round(r.exalted * 10) / 10, chaos: Math.round((r.exalted / r.chaos) * 10) / 10 };
}

export async function updateRates(state) {
  RATES = { ...DEFAULT_RATES, ...(state.rates || {}) };
  try {
    const n = await ninjaRates();
    RATES = { ...RATES, ...n };
    state.rates = { ...RATES };
    state.ratesAt = new Date().toISOString();
    state.ratesSource = 'poe.ninja';
    console.log(`환산 (poe.ninja): 1디바인 ${n.divine}엑, 1카오스 ${n.chaos}엑`);
    return;
  } catch (e) {
    console.log('poe.ninja 시세 실패, 거래소 교환소로 대신 조회:', e.message);
  }
  state.ratesSource = 'trade-exchange';
  for (const c of ['divine', 'chaos']) {
    try {
      const v = await exchangeRate(c);
      // 터무니없는 값(이전 값의 1/4 미만, 4배 초과)은 무시
      if (v && v > RATES[c] / 4 && v < RATES[c] * 4) RATES[c] = Math.round(v * 10) / 10;
      console.log(`환산 ${c}: ${v ?? '조회 실패'} → 사용 ${RATES[c]}엑`);
    } catch (e) {
      console.log(`환산 ${c} 조회 실패: ${e.message}`);
    }
    await sleep(4000);
  }
  state.rates = { ...RATES };
  state.ratesAt = new Date().toISOString();
}

export function medianEx(listings) {
  const v = listings.map((l) => (RATES[l.c] ? l.a * RATES[l.c] : null)).filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  const h = v.length >> 1;
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
}

export function tradeUrl(queryId) {
  return `${TRADE_ORIGIN}/trade2/search/poe2/${encodeURIComponent(LEAGUE)}/${queryId}`;
}

// X-Rate-Limit-Ip: "5:10:60,15:60:300,..." (최대:기간초:제재초)
// X-Rate-Limit-Ip-State: "1:10:0,1:60:0,..." (사용:기간초:남은제재초)
function rateInfo(res) {
  const out = { restrictedFor: 0, nearLimitWait: 0 };
  for (const kind of ['ip', 'account']) {
    const rules = res.headers.get(`x-rate-limit-${kind}`);
    const state = res.headers.get(`x-rate-limit-${kind}-state`);
    if (!rules || !state) continue;
    const r = rules.split(',').map((x) => x.split(':').map(Number));
    const s = state.split(',').map((x) => x.split(':').map(Number));
    r.forEach(([max, period], i) => {
      const [hits, , restricted] = s[i] || [0, period, 0];
      if (restricted > 0) out.restrictedFor = Math.max(out.restrictedFor, restricted);
      if (hits >= max - 1) out.nearLimitWait = Math.max(out.nearLimitWait, period);
    });
  }
  return out;
}

async function call(path, init = {}) {
  const res = await fetch(`${TRADE_ORIGIN}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      ...(process.env.POESESSID ? { Cookie: `POESESSID=${process.env.POESESSID}` } : {}),
      ...(init.headers || {}),
    },
  });
  const rate = rateInfo(res);
  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after')) || rate.restrictedFor || 120;
    const err = new Error(`거래소 요청 한도 초과 (${retry}초 대기)`);
    err.retryAfter = retry;
    throw err;
  }
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`거래소 응답 오류 ${res.status}: ${text.slice(0, 120)}`);
  }
  if (!res.ok || body.error) throw new Error(`거래소 오류 ${res.status}: ${body.error?.message || text.slice(0, 120)}`);
  return { body, rate };
}

export async function collectJob(job) {
  const mod = job.kind === 'mod' ? MODS.find((m) => m.key === job.modKey) : null;
  const search = await call(`/api/trade2/search/poe2/${encodeURIComponent(LEAGUE)}`, {
    method: 'POST',
    body: JSON.stringify(buildQuery(job)),
  });
  const { id: queryId, total = 0, result = [] } = search.body;
  const ids = result.slice(0, LISTINGS_PER_JOB);
  let listings = [];
  let fetchRate = { nearLimitWait: 0, restrictedFor: 0 };
  if (ids.length) {
    const fetched = await call(`/api/trade2/fetch/${ids.join(',')}?query=${queryId}`);
    fetchRate = fetched.rate;
    listings = (fetched.body.result || [])
      .filter(Boolean)
      .map((r) => ({
        a: r.listing?.price?.amount ?? null,
        c: r.listing?.price?.currency ?? null,
        // 실제 수치 (예: 방어도 18% → 18) — 최저가 매물이 어떤 수치인지 표시용
        v: mod
          ? (r.item?.explicitMods || [])
              .filter((m) => mod.filters.some((f) => m.hash === `stat.${f.id}`))
              .map((m) => (m.description.match(/[\d.]+/) || [null])[0])
              .join('/')
          : undefined,
      }))
      .filter((l) => l.a != null && l.c);
  }
  return {
    result: {
      total,
      queryId,
      listings,
      updatedAt: new Date().toISOString(),
    },
    rate: {
      restrictedFor: Math.max(search.rate.restrictedFor, fetchRate.restrictedFor),
      nearLimitWait: Math.max(search.rate.nearLimitWait, fetchRate.nearLimitWait),
    },
  };
}

// budgetMs 안에서 maxJobs 개까지 수집하고 state를 갱신해서 돌려줌
export async function runBatch(state, { budgetMs = 22000, maxJobs = 7, onProgress } = {}) {
  const started = Date.now();
  const jobs = jobsFor();
  if (state.league !== LEAGUE) Object.assign(state, emptyState());
  state.history ||= {};
  migrate(state, jobs);
  if (Date.now() < (state.pausedUntil || 0)) {
    return { state, done: 0, skipped: `대기 중 (${new Date(state.pausedUntil).toISOString()}까지)` };
  }
  let done = 0, attempts = 0;
  while (done < maxJobs && attempts++ < maxJobs) { // 오류가 나도 maxJobs 번까지만 시도
    if (Date.now() - started > budgetMs - SEARCH_GAP_MS - 4000) break;
    const job = jobs[state.cursor % jobs.length];
    try {
      const { result, rate } = await collectJob(job);
      state.results[job.id] = result;
      addHistory(state, job.id, result);
      state.lastError = null;
      done++;
      onProgress?.(job, result);
      if (rate.restrictedFor) {
        state.pausedUntil = Date.now() + rate.restrictedFor * 1000;
        state.cursor++;
        break;
      }
      // 긴 기간 한도(5분/6시간)에 거의 닿았으면 이번 실행은 여기서 멈춤
      if (rate.nearLimitWait > 30) {
        state.pausedUntil = Date.now() + Math.min(rate.nearLimitWait, 900) * 1000;
        state.cursor++;
        break;
      }
    } catch (err) {
      state.lastError = { message: err.message, job: job.id, at: new Date().toISOString() };
      if (err.retryAfter) {
        state.pausedUntil = Date.now() + err.retryAfter * 1000;
        break;
      }
      // 개별 옵션 오류는 건너뛰고 다음 옵션으로
    }
    state.cursor++;
    if (state.cursor % jobs.length === 0) state.cycle = (state.cycle || 1) + 1;
    await sleep(SEARCH_GAP_MS);
  }
  state.lastRunAt = new Date().toISOString();
  state.jobCount = jobs.length;
  return { state, done };
}

// 예전 형식(최소/중간/최대) 결과를 새 수치 지점으로 옮기고, 목록에서 빠진 결과는 정리
function migrate(state, jobs) {
  const valid = new Set(jobs.map((j) => j.id));
  // 주얼 3종 지원 전의 루비 키(prefix:..., suffix:...) → ruby:prefix:...
  for (const bag of [state.results || {}, state.history]) {
    for (const id of Object.keys(bag)) {
      if (/^(prefix|suffix):/.test(id) && !bag['ruby:' + id]) { bag['ruby:' + id] = bag[id]; delete bag[id]; }
    }
  }
  for (const [id, res] of Object.entries(state.results || {})) {
    if (valid.has(id)) continue;
    const m = id.match(/^(.*)@(최소|중간|최대|보유)$/);
    const mod = m && MODS.find((x) => x.key === m[1]);
    if (mod) {
      const f = mod.filters[0];
      const v = m[2] === '보유' ? f.min : m[2] === '최소' ? f.min : m[2] === '최대' ? f.max : Math.ceil(f.min + (f.max - f.min) / 2);
      const nid = `${mod.key}@${v}`;
      if (valid.has(nid) && !state.results[nid]) state.results[nid] = res;
    }
    delete state.results[id];
  }
  for (const id of Object.keys(state.history)) if (!valid.has(id)) delete state.history[id];
  // 작업 목록이 바뀌면 가장 중요한 것(최대 수치·조합)부터 다시 수집
  if (state.jobCount && state.jobCount !== jobs.length) state.cursor = 0;
}

function addHistory(state, id, result) {
  const now = Math.floor(Date.now() / 1000);
  const h = (state.history[id] ||= []);
  const med = medianEx(result.listings);
  h.push([now, result.total, med == null ? null : Math.round(med * 10) / 10]);
  const cutoff = now - HISTORY_HOURS * 3600;
  while (h.length && h[0][0] < cutoff) h.shift();
}

// 페이지에 내려줄 데이터
export function publicData(state) {
  const validIds = new Set(jobsFor().map((j) => j.id));
  return {
    schemaVersion: 1,
    league: LEAGUE,
    tradeOrigin: TRADE_ORIGIN,
    lastRunAt: state.lastRunAt || null,
    cycle: state.cycle || 1,
    cursor: state.cursor || 0,
    pausedUntil: state.pausedUntil || 0,
    lastError: state.lastError || null,
    rates: state.rates || DEFAULT_RATES,
    ratesSource: state.ratesSource || null,
    ratesAt: state.ratesAt || null,
    jobCount: jobsFor().length,
    jewels: JEWELS,
    groups: Object.fromEntries(Object.entries(GROUP_LABELS).filter(([g]) => MODS.some((m) => m.group === g))),
    mods: MODS.map((m) => ({ ...m, bands: bandsFor(m) })),
    bundles: BUNDLES,
    results: Object.fromEntries(Object.entries(state.results || {}).filter(([id]) => validIds.has(id))),
    history: Object.fromEntries(Object.entries(state.history || {}).filter(([id]) => validIds.has(id))),
  };
}
