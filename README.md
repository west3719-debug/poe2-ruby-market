# POE2 주얼(루비·사파이어·에메랄드) 옵션 시세 (스탠다드)

카카오 PoE2 거래소에서 루비 옵션마다 **최소 / 중간 / 최대 수치** 가격대별 즉시구매 매물을 검색하고,
최저가 10개 매물의 중앙값을 보여주는 사이트예요.

- 옵션 180개: 드랍으로 붙는 기본 접두·접미 (루비 50 · 사파이어 58 · 에메랄드 72, 액체 감정·훼손·타락 제외)
  - 사파이어·에메랄드 옵션 목록은 `lib/jewels-data.mjs`
- 수치별 가격: 옵션마다 범위의 절반 · 3/4 · 최대 3지점 (503건)
- 빌드 조합 14개(루비만): 같은 빌드 옵션이 좋은 수치로 2개·3개 이상 붙은 루비 (28건, `lib/mods.mjs`의 BUNDLES)
- 24시간 변화: 수집할 때마다 중앙값·매물 수를 36시간 동안 기록
- GitHub Actions가 1시간마다 95건씩 수집 → 531건 한 바퀴에 약 5시간 30분
  - 결과는 이 저장소의 `data` 브랜치(`market-data.json`)에 저장되고, 페이지가 그걸 읽어요
  - 넷리파이는 페이지만 보여줘서 무료 크레딧(월 300)을 거의 안 써요. main에 올릴 때마다 배포 1번에 15크레딧이 드니 수정은 모아서 올리세요
  - 수동 실행: GitHub 저장소 → Actions → "루비 시세 수집" → Run workflow
  (거래소 검색 한도가 6시간에 600회라서 이보다 빠르게는 못 돌려요)
- 최대 수치 가격대부터 먼저 수집해요.

## 폴더 구조

```
public/index.html              페이지 (화폐 시세·강조 기준은 브라우저에 저장)
netlify/functions/market-data.mjs  /market-data 로 시세 데이터 제공
lib/mods.mjs                   루비 옵션 목록 + 거래소 stat ID + 가격대 규칙
lib/collector.mjs              거래소 검색/매물 조회/한도 처리
scripts/collect-gh.mjs         GitHub Actions 수집 스크립트 (.github/workflows/collect.yml)
scripts/collect-local.mjs      (선택) 내 PC에서 한 바퀴 수집 → public/data/snapshot.json
```

## 사이트 주소

https://west3719-debug.github.io/poe2-ruby-market/ (GitHub Pages, `public/`이 main에 올라가면 자동 배포)

## (예전) 넷리파이 배포

1. Node.js 18 이상 설치
2. 이 폴더에서:
   ```
   npm install
   npx netlify-cli login
   npx netlify-cli deploy --prod
   ```
   처음이면 "Create & configure a new project"를 고르고 사이트 이름을 정하면 돼요.
3. 배포 후 5분 안에 첫 수집이 시작돼요. Netlify 대시보드 → Logs → Functions → `collect` 에서 실행 기록을 볼 수 있어요.

GitHub에 올려서 Netlify에서 "Import from Git"으로 연결해도 똑같이 동작해요.
(사이트 파일을 드래그해서 올리는 방식은 함수가 빠져서 수집이 안 돼요.)

## 설정 (선택, Netlify → Site configuration → Environment variables)

| 이름 | 기본값 | 설명 |
|---|---|---|
| `LEAGUE` | `Standard` | 리그 이름 (바꾸면 수집이 처음부터 다시 시작돼요). 기본값은 lib/collector.mjs |
| `JOBS_PER_RUN` | `7` | 5분마다 수집할 개수. 올리면 거래소 한도에 걸려요 |
| `POESESSID` | 없음 | 거래소가 로그인을 요구할 때만 넣으세요 |

## 다음 리그 / 옵션이 바뀌었을 때

`lib/mods.mjs`의 옵션 목록과 stat ID를 고치면 돼요.
stat ID는 https://poe.kakaogames.com/api/trade2/data/stats 에서 옵션 문구로 찾을 수 있어요.
