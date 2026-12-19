# 브랜드 매출계산 · 서버에서 영수증 읽기 설정

근무짜의 `brand.html`에서 사진을 올리면, 관리자 Claude 계정의 예약 작업 **"근무짜 영수증 읽기"**가 사진을 읽어요. 결과는 Supabase에 저장돼요. 사진을 다 올린 뒤에는 화면을 꺼도 계속 진행돼요.

```
brand.html ──사진──▶ Supabase 저장소(receipts)
     │
     └─▶ receipt-submit 함수 ──▶ Claude 예약 작업 시작 (API 트리거)
                                        │ 사진 내려받아 읽기
receipt_jobs 표 ◀── receipt-result 함수 ◀┘ (결과 저장, 사진 삭제)
     │
brand.html "정리판에 넣기"
```

## 한 번만 하는 설정 (순서대로)

### 1. 표와 사진 저장소 만들기
Supabase 대시보드 > **SQL Editor**에 `supabase/receipt_setup.sql`을 통째로 붙여 넣고 **Run**을 누르세요.

### 2. 서버 함수 두 개 만들기
Supabase 대시보드 > **Edge Functions** > **Deploy a new function** > **Via Editor**로 아래 두 함수를 만드세요.

| 함수 이름 | 붙여 넣을 파일 | Verify JWT(JWT 확인) |
|---|---|---|
| `receipt-submit` | `supabase/functions/receipt-submit/index.ts` | **끔** (함수 안에서 로그인을 직접 확인) |
| `receipt-result` | `supabase/functions/receipt-result/index.ts` | **끔** (함수 설정에서 끄기) |

두 함수 모두 Supabase의 JWT 확인을 꺼요. Supabase의 새 키 방식에서는 이 확인이 정상 로그인도 거절할 수 있어서예요. 대신 `receipt-submit`은 함수 안에서 로그인을 직접 확인하고, `receipt-result`는 작업마다 한 번만 쓰는 비밀 토큰으로 확인해요.

### 3. Claude 예약 작업에 API 트리거 달기
1. 관리자 계정으로 https://claude.ai/code/routines 를 여세요.
2. **근무짜 영수증 읽기**를 열고, 실행 환경이 **geunmuzza**인지 확인하세요. 이 환경은 Supabase 주소를 열 수 있어요.
3. 트리거에서 **API**를 추가한 뒤, 나오는 **API 토큰**을 복사하세요. 토큰은 한 번만 보여요.

### 4. 비밀값 넣기
Supabase 대시보드 > **Edge Functions** > **Secrets**에 두 개를 추가하세요.

| 이름 | 값 |
|---|---|
| `ROUTINE_FIRE_URL` | `https://api.anthropic.com/v1/claude_code/routines/trig_01WyPvnagpWhYVkv4oNqK8EP/fire` |
| `ROUTINE_FIRE_TOKEN` | 3번에서 복사한 API 토큰 |

토큰을 가진 사람은 관리자 계정 사용량으로 작업을 시작할 수 있어요. 그래서 토큰은 이 비밀값에만 넣고, 코드나 채팅에는 붙여 넣지 마세요.

### 5. 쓸 사람 허락하기
관리자 Claude 사용량을 쓰기 때문에, 허락한 계정만 서버로 보낼 수 있어요.
1. 그 사람이 근무짜에 카카오나 Google로 한 번 로그인해요.
2. Supabase > **Authentication** > **Users**에서 그 사람의 **User UID**를 복사해요.
3. SQL Editor에서 아래를 실행해요. `daily_limit`은 24시간에 보낼 수 있는 횟수예요.
   ```sql
   insert into public.receipt_readers (user_id, memo, daily_limit)
   values ('여기에-User-UID', '이름', 4);
   ```

### 6. 확인
근무짜 사이트의 `brand.html`을 열고 로그인한 상태에서 사진 1~2장으로 **서버로 보내기**를 눌러 보세요. 5~10분 안에 "다 읽음"이 뜨면 성공이에요.

## 문제가 생기면
- **"서버 설정이 아직 끝나지 않았어요"**: 4번 비밀값이 없어요.
- **"허락된 계정이 아니에요"**: 5번을 하세요.
- **"읽는 중"에서 오래 멈춤**: claude.ai/code에서 그 작업 세션을 열어 보세요. 실행 환경이 geunmuzza가 아니면 사진을 내려받지 못해요.
- **읽기 규칙을 바꾸려면**: 예약 작업의 프롬프트를 고치세요. 같은 내용이 `docs/receipt-routine-prompt.md`에 있어요.
