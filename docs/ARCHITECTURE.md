# ARCHITECTURE.md: ResearchTrail

> 기능 명세는 `docs/SPEC.md`, 도메인 용어는 `docs/ontology.yaml`, 작업 규칙은 `AGENTS.md`를 따른다. 이 문서는 현재 브라우저 MVP와 미구현 서버 설계를 구분해 설명한다.
> 아직 정하지 않은 항목은 `(미정)`, 아직 저장소에 없는 파일은 `(미생성)`으로 표시했다.

## 1. 데이터 흐름

### 1.1 현재 브라우저 MVP

논문 선택 → 메모 저장 → 규칙 기반 예시 후보 → 사용자 수정·확인 → 브라우저 저장 → 재방문 안내·이어 읽기

규칙 기반 후보 생성과 확인 저장은 브라우저에서 동작한다. 선택 기능인 AI 정리·질문하기는 전송 동의 후 로컬 서버를 통해 OpenAI를 호출한다. 메모 버전·최초 후보·최종값은 논문별 브라우저 이력에 보관한다. Python policy.py는 실험 러너에서 재사용하며 웹 앱과는 연결되지 않는다.

### 1.2 실제 모델·서버의 후속 설계

아래 흐름과 3~8절의 서버 함수·호출 제어·제품 로그는 미구현 설계다. 이번 MVP에 추가하기로 확정한 기능을 뜻하지 않는다.

과업 선택 → 메모 저장(`ResearchRecord`) → 외부 처리 동의 → 다음 작업 파싱(LLM, 최대 2회) → 스키마·정책 검사 → 사용자 확인 → `NextAction` 저장 → 재개 조회(LLM 호출 없음)

- LLM은 파싱 단계에서만 쓴다. 나머지 순서는 코드가 정한다.
- 메모 저장과 작업 확정은 별개다. 파싱이 실패하거나 사용자가 취소해도 메모는 남는다. (SPEC 3절)

## 2. 구성 요소

### 2.1 현재 브라우저 MVP

| 파일 | 하는 일 |
|---|---|
| `web/index.html`, `web/js/main.js` | 웹 진입점. 첫 화면과 예시를 열거나 브라우저에 저장된 타임라인을 복원한다. |
| `web/js/core.js`, `web/js/frame.js`, `web/js/panel.js` | 브라우저 앱 상태와 화면 전환을 관리하고, 논문 등록·수정과 태그 선택을 처리한다. |
| `web/js/timeline.js`, `web/js/helpers.js` | 논문 타임라인과 재방문 안내를 표시한다. `helpers.js`는 논문별 메모·다음 할 일·기록 이력을 localStorage에 저장하고 복원한다. |
| `web/js/reader.js` | 논문 읽기 화면을 열고, 읽기 상태와 메모를 편집하고 이전 읽기 위치로 돌아갈 수 있게 한다. |
| `web/js/next-action.js`, `web/js/ai-stub.js` | 선택한 메모에서 규칙 기반으로 후보를 제안한다. 후보 편집·취소·확인과 확정 이력 저장은 `next-action.js`가 처리한다. |
| `web/js/pdf-viewer.js`, `web/js/capture.js`, `web/js/import.js` | PDF 표시·페이지 추적, 형광펜·영역 캡처, 첨부 PDF의 IndexedDB 저장을 담당한다. |
| `web/js/paper-list.js`, `web/js/find.js`, `web/js/graph.js` | 논문 목록, 제목·읽기 기록 검색, 논문 간 연결 그래프를 표시한다. |
| `scripts/serve_openai.py` | 웹 앱을 제공하고 서버에 설정한 키로 OpenAI 요청을 보낸다. |
| `web/js/chat.js` | 질문 전송 동의 확인, OpenAI 답변 요청, 인용 검사와 PDF 쪽 링크 표시를 담당한다. |
| `web/js/chat-retrieval.js` | 열린 PDF의 쪽별 텍스트를 분할·색인하고 키워드로 근거 구절을 찾는다. |
| `web/js/chat-query-expansion.js` | 한국어 질문의 영어 검색어를 만들고 실패하면 원래 검색어를 사용하게 한다. |
| `web/js/ai-summary.js` | 논문별 읽기 기록의 AI 정리와 다음 할 일 제안을 처리한다. |

### 2.2 파서 실험에 사용하는 파일

| 파일 | 하는 일 | 출처 | 상태 |
|---|---|---|---|
| `src/researchtrail/prompts/parse_query.md` | 모델 호출 시 마커 사이 텍스트를 사용하는 파서 프롬프트 | 강의 3 산출물 | 있음 |
| `src/researchtrail/schemas/next_action.schema.json` | `NextAction` 후보 네 필드 출력 스키마 | 강의 3 산출물 | 있음 |
| `scripts/check_next_action_parser.py` | 파서 실험 러너. 오프라인 48개 검사 | 강의 3 실험 | 있음 |
| `src/researchtrail/policy.py` | 스키마 검사 뒤 정책 검사, 후속 처리 코드 계산 | 강의 6 구현 대상 (SPEC 5.3, AC1) | 구조·원문 구절 검사 구현, 의미 판정은 미검증 |

실험 러너가 `policy.py`를 사용한다. 브라우저 MVP의 후보 제안은 `web/js/ai-stub.js`에서 처리한다.

### 2.3 미구현 서버 설계

| 구성 요소 | 설계한 역할 | 근거 | 상태 |
|---|---|---|---|
| `src/researchtrail/parser.py` | 메모 한 건으로 LLM 호출, 형식 복구 1회, 시간 제한 | SPEC 5.3, AC7 | 미생성 |
| `src/researchtrail/store.py` | 과업·기록·맥락·확정 작업의 서버 저장과 과업별 조회 | SPEC 5.1~5.5, AC4~AC6 | 미생성, 저장 방식 미정 |
| 서버 API | 과업 선택·기록 저장·후보 파싱·확정·재개 조회 등 SPEC에 정의한 경로 여섯 개 제공 | SPEC 5.1 | 미구현, 프레임워크 미정 |

## 3. 도구

### 3.1 LLM에 주는 도구: 없음

LLM에는 도구(function calling)를 주지 않는다. LLM이 받는 건 프롬프트, 스키마, 메모 한 건이고, 내놓는 건 `NextAction` 후보 JSON 하나다. (SPEC 5.3, AGENTS.md 5절)

이유:

- LLM이 다른 기록을 조회할 수 있으면 과업이 섞일 수 있다. (절대 규칙 5)
- LLM이 직접 저장하면 "사용자 확인 전에는 저장하지 않는다"를 LLM 판단에 맡기게 된다. (절대 규칙 2)
- 메일, 알림 같은 행동은 대신 하지 않으니 외부 도구도 필요 없다. (SPEC 4.2)

도구를 추가하게 되면 위 규칙과 부딪히지 않는지 보고 SPEC부터 바꾼다.

### 3.2 코드가 부르는 함수

LLM 도구는 아니지만 강의 6 원칙(읽기·쓰기 구분, 쓰기 전 사용자 확인)은 똑같이 적용한다. 타입은 온톨로지 클래스 이름을 쓴다.

| 함수 | 시그니처 | 하는 일 | 부작용 |
|---|---|---|---|
| `create_task` | `(goal_text, scope_text?, target_output_text?, progress_text?) -> ResearchTask` | 새 과업을 만든다 | 쓰기 |
| `save_record` | `(task_id, record: ResearchRecord, context?, revises_record_id?) -> record_id, context_refs` | 원문 메모와 사용자가 넣은 맥락을 저장한다. 하나라도 잘못되면 전체 저장 안 함 | 쓰기 |
| `parse_next_action` | `(task_id, record_id, external_processing_confirmed) -> candidate, next_action, attempt_count` | 메모 한 건에서 `NextAction` 후보를 뽑고 검사한다 | LLM 호출, 저장 없음 |
| `prepare_next_action_draft` | `(task_id, *, action_text, progress_text?, blocker_text?, deadline_text?) -> NextAction` 후보 | 확인 화면에 보여 줄 후보를 만든다 (SPEC 5.3) | 없음 |
| `confirm_next_action` | `(task_id, source_record_id, reviewed_action: NextAction, confirmed, links?) -> NextAction` | 사용자가 확인한 작업을 저장한다 | 쓰기, 사용자 확인 필요 |
| `resume_task` | `(task_id) -> ResearchTask, [ResearchRecord], context, [NextAction]` | 그 과업에 저장된 것만 돌려준다 | 읽기, LLM·외부 호출 없음 |

- 사용자 확인: `confirm_next_action`은 `confirmed`가 `true`일 때만 저장한다. 기본값은 `true`가 아니다. 사용자가 본 값 그대로 저장하고, 과업을 바꾸면 다시 확인받는다. 같은 요청이 두 번 와도 한 번만 저장한다. (SPEC 5.4)
- 외부 처리 동의: `parse_next_action`은 동의가 없으면 LLM을 부르지 않고 직접 입력하게 한다. (NF3)
- 시그니처는 초안이다 (미정). 정하면 계약 테스트(`tests/test_next_action_persistence.py` 등, SPEC 6.2)의 기준이 된다.

## 4. RAG

다음 할 일 파싱·재개 조회와 실험 기능인 AI 정리는 RAG 없이 동작한다. 질문하기만 현재 열어 둔 PDF 한 편을 검색한다. 설정 근거는 [config/rag.yaml](../config/rag.yaml), 실험의 범위는 [단일 PDF 검색 변경안](spikes/single_pdf_rag.md)에 기록한다.

- 질문과 열린 PDF → 쪽별 텍스트 추출·분할 → 한국어 검색어 영어 확장 → 키워드 검색 → 관련 구절로 OpenAI 답변 생성 → 원문 인용 검증·쪽 링크 표시.
- 동의와 키를 확인한 뒤에만 호출한다. 검색어 확장이 실패하면 원래 질문으로 검색한다. 모델이 근거를 찾지 못하거나 인용을 확인할 수 없으면 근거 부족을 안내한다. PDF 추출 및 답변 요청 실패는 오류로 안내한다.
- 파서 명세는 메모 한 건을 처리하고 재개 조회는 해당 과업의 저장 기록을 조회한다. 질문하기의 색인은 열린 PDF 객체 한 편의 메모리에만 유지하며, PDF를 바꾼 뒤 도착한 응답은 버린다.

## 5. 오케스트레이션

workflow로 한다. 단계가 3절 함수 순서로 정해져 있어서 LLM이 다음 단계를 고를 일이 없다. 그래서 에이전트 루프나 멀티 에이전트는 쓰지 않고, 프레임워크 없이 함수로 묶는다. 프레임워크를 쓰게 되면 그 이유를 여기 적는다.

- LLM이 판단하는 부분: 메모에서 행동, 진행, 장애, 기한 구절 고르기
- 코드가 하는 부분: 스키마·정책 검사, 후속 처리 코드 계산, 저장, 조회, 정렬
- 멈춤: 후속 처리 코드(`human_confirmation` / `clarification` / `human_review_or_clarification` / `stop`)가 나오면 멈추고 사용자를 기다린다.
- 호출 상한: 메모 한 건당 최대 2회(처음 + 형식 복구 1회). 시간 제한은 SPEC NF1 제안값인 호출당 20초, 합계 40초를 쓸지 (미정). 실측값은 아니다.

## 6. 실패 처리

실패해도 원문 메모는 남기고, 없는 내용을 채우지 않는다.

| 상황 | 처리 | 근거 |
|---|---|---|
| 빈 메모 | LLM 부르기 전에 거부 (`INVALID_INPUT`) | SPEC 5.3 |
| 너무 긴 메모 | 자르지 않고, 작업 한 건만 짧게 다시 쓰도록 안내 | SPEC 5.3 |
| 외부 전송 미동의 | LLM 없이 직접 입력 | NF3 |
| JSON 깨짐, 잘림, 스키마 오류 | 같은 메모로 형식 복구 1회. 또 실패하면 `stop` | AC7 |
| `{"action_text": null}` | `clarification`. 다시 호출하지 않고 구체적인 행동을 물어봄 | AC2 |
| 정책 검사 실패 (원문에 없는 구절, 문자열 `"null"`, 공백, null 행동에 다른 필드) | `human_review_or_clarification`. 저장 막고 수정 요청 | AC1 |
| 인증 실패, 통신 오류, 모델 거부, 시간 초과 | 복구 없이 `stop`. 원문 유지, 직접 입력 안내. 늦게 온 결과도 저장 안 함 | AC7, NF1 |
| 없는 과업, 권한 없는 과업, 다른 과업의 ID | 저장 안 함 (`RESOURCE_UNAVAILABLE` / `INVALID_LINK`). 실제로 있는지는 알려 주지 않음 | SPEC 5.1, NF6 |
| 같이 보낸 맥락 중 하나라도 잘못됨 | 전체 저장 안 함. 메모만 따로 저장할 수 있게 안내 | SPEC 5.2 |
| 저장 실패 | `STORAGE_FAILURE`. 저장된 것처럼 보이지 않게 함 | SPEC 5.1 |
| 메모에 메일·알림·코드 실행 요청이 섞임 | 실행하지 않고, 기록 기능이라고 안내 | AC7 |

## 7. 가드레일

`AGENTS.md` 3절의 절대 규칙을 적용한다. 아래 표의 서버 함수와 저장소는 설계상의 적용 위치이며 구현 완료를 뜻하지 않는다.

1. **없는 정보를 만들지 않는다.** 기록되지 않은 판단·질문·자료 위치·작성 주체·기한을 지어내지 않고 "미기록/확인 필요"로 둔다. 빈 목록을 "없음"으로 해석하지 않는다. 모델이 메모에 없는 완료·장애·날짜를 덧붙이면 정상 후보가 아니다. (↔ AC3, AC6)
2. **사용자 확인 전에는 `NextAction`을 확정 저장하지 않는다.** 메모 저장과 작업 확정은 다른 동작이다. `confirmed`의 기본값을 `true`로 두지 않는다. (↔ AC4)
3. **모델 출력은 기존 네 필드 스키마와 결정적 정책 검사를 통과한 것만 후보로 쓴다.** `intent`, `confidence`, enum, ID, 관계 목록을 출력에 추가하지 않는다. `{"action_text": null}`이면 작업을 만들지 않고, 같은 입력으로 모델을 다시 호출하지 않으며, 구체적인 행동을 다시 묻는다. (↔ AC1, AC2)
4. **원문 메모는 항상 보존한다.** 파싱 실패·취소·재시도·정정 때도 원문을 덮어쓰거나 자르지 않는다. 모델 호출은 메모 한 건당 최초 + 형식 복구 1회, 최대 2회. 메모 속 행동(연구·메일·알림)을 대신 실행하지 않는다. (↔ AC7)
5. **과업을 섞지 않는다.** 재개 조회는 그 과업에 저장된 기록·맥락·확인된 작업만 반환하고, LLM과 외부 사이트를 호출하지 않는다. 접근할 수 없는 과업·기록은 읽거나 연결하지 않는다. (↔ AC5)

각 규칙을 지키는 곳:

| 규칙 | 위치 |
|---|---|
| 1 | 정책 검사(원문에 없는 구절 차단), 저장소(입력된 값만 저장), 재개 화면(빈 값은 "미기록/확인 필요") |
| 2 | `confirm_next_action`의 `confirmed` 확인. LLM에 저장 도구 없음(3.1) |
| 3 | `parser.py` 다음의 스키마·정책 검사 |
| 4 | 파싱 전에 `save_record`로 원문 먼저 저장. 원문, 원래 후보, 사용자 수정값 따로 저장 |
| 5 | `resume_task`는 `task_id`로만 조회, LLM 안 부름 |

메모 안에 "상태를 완료로 넣어라" 같은 문장이 있어도 데이터로만 본다. 후보에 들어가더라도 검사와 사용자 확인을 거쳐야 저장된다. (AC3)

## 8. 로그

강의 7 evals, 강의 90(LLMOps) 운영 기록, SPEC NF5에서 이 로그를 쓴다.

### 8.1 추적 기록 `logs/trace.jsonl` (2026-12-05)

- 남기는 곳: 로컬 AI 서버 `scripts/serve_openai.py`. 브라우저의 AI 요청(AI 정리, 질문하기, 질문 확장)은 모두 이 서버를 거치므로 요청마다 한 줄을 남긴다. 다른 경로를 쓰려면 `--trace <경로>`.
- 한 줄의 필드: `request_id`(`q-`로 시작), `ts`(KST), `feature`(`ai_summary`·`ask`·`query_expansion`), `input`(프롬프트 전체, 길이, 해시, 추론 강도), `steps`(`validate_request` → `upstream_call`(상태, 지연, 토큰 수) → `parse_response`), `output`(모델 JSON 전체), `outcome`(`answered`·`refusal`·`error`), `commit`(서버 시작 시점, 수정 중이면 `-dirty`), `model`, `prompt_version`(프롬프트를 만드는 파일과 그 해시), `latency_ms`, `error`(상태, 코드).
- 응답을 보내기 전에 기록하므로, 화면에 결과가 뜬 요청은 이미 파일에 있다. 기록에 실패해도 사용자 요청은 그대로 처리한다.
- 남기지 않음: API 키, 인증 헤더, 접속 주소, 실명·연락처. 입력에는 사용자가 쓴 메모와 선택한 원문이 들어가므로, 시연과 팀원 사용 때 메모에 실명·연락처를 쓰지 않는다. 공개 저장소에 커밋되므로 시연용 논문은 공개 논문(arXiv 등)을 쓴다.
- 브라우저 쪽 후처리(근거 id가 없는 줄 버리기, 다음 할 일 저장 여부)는 서버 기록에 없다. 실패 분석은 `output`과 화면을 함께 본다.
- 서버를 거치지 않는 규칙 기반 후보(`ai-stub.js`)와 Supabase Edge Function 경로는 이 파일에 남지 않는다.

### 8.2 실험 러너 기록

- 남김: 모델 이름, 프롬프트·스키마 버전(커밋), 시도 번호(처음/형식 복구), JSON·스키마·정책 검사 결과와 걸린 항목, 후속 처리 코드, `attempt_count`, 시도별 걸린 시간. 측정 안 한 사용량·비용은 "미측정"
- 안 남김: API 키, 비공개 링크 (NF3, AGENTS.md 금지 사항 5).
- 따로 셀 것: 사용자가 고친 값은 저장 성공이지 추출 성공이 아니다. 사람이 확인 안 한 결과는 "미검증"으로 둔다. (SPEC 6.1)
- 평가 실행 결과는 `evals/results/<run_id>.json`과 `evals/results/history.csv`에 남는다(README 「최종평가 운영 기록과 평가」).

## 9. 비범위

SPEC 4.2절, `ontology.yaml`의 `scope.out_of_scope`와 같다.

- 논문 검색·추천, 여러 논문을 검색하는 질의응답, 자동 비교·순위. 현재 PDF 한 편의 질문하기는 4절의 실험 기능으로 제공한다.
- PDF·손글씨·수식 추출, OCR, 본문 다운로드
- 연구 계획 추천, 요약 생성, 질문 자동 해결
- 메일 전송, 알림 예약, 코드 실행, 모델 학습
- 채팅·브라우저 기록 자동 수집, 외부 노트 동기화
- LLM 도구 호출, 에이전트 루프, 멀티 에이전트
- 전역 지식 그래프, 모든 관계의 자동 추론. 그래프 DB나 모든 관계의 구현을 요구하지 않는다 (SPEC 4.2)
- 조직 단위 협업·권한 관리
- `ResumeEpisode` 자동 추적·타이머


## 10. 2026-11-08 구현 현황

web/은 브라우저 시연 진입점이다. AI 요청에는 선택형 로컬 서버를 사용한다. localStorage·IndexedDB 저장을 사용하고 Python policy.py는 기존 실험 러너에서도 재사용한다. Python 프레임워크·DB·배포 방식은 미정이다. 기능 경계와 검사 현황은 [SPEC](SPEC.md) 7.5절과 SPEC 6.2절을 따른다.


### 10.1 2026-12-09 구현 현황

10절과 1.2·2.3절의 "서버 미구현, 프레임워크·DB·배포 방식 미정"은 2026-11-08 기준이다. 11월 27일 이후 로그인 모드는 Vercel 정적 빌드와 Supabase(Google 로그인, Postgres, 비공개 PDF Storage, Edge Function `researchtrail`, pgvector 색인)로 구현해 배포했다. 실행·배포 방법과 API는 [README](../README.md) 2절, 스키마와 DB 함수는 `supabase/migrations/`, 서버 코드는 `supabase/functions/`에 있다.

- 2.3절의 `store.py`와 서버 API가 맡기로 했던 저장·확정·재개 조회는 Edge Function과 마이그레이션의 DB 함수가 처리한다. `store.py`는 만들지 않았다.
- 2.3절의 `parser.py`(LLM 파서)는 만들지 않았다. 다음 할 일 후보는 브라우저의 규칙 기반 제안(`web/js/ai-stub.js`)과 AI 정리(로컬 `web/js/ai-summary.js`, 로그인 모드 `supabase/functions/researchtrail/memo-summary.mjs`)가 만들고, 사용자가 확인해야 저장된다.
- 브라우저 전용 모드(localStorage·IndexedDB)와 로컬 AI 서버(`scripts/serve_openai.py`)는 그대로 쓴다. 추적 기록과 Evals는 이 로컬 실행 경로 기준이다(8.1절).
- SPEC 5.1절과 AGENTS.md 5절의 "미정" 문구는 팀 합의 후 갱신한다.


## 11. 브라우저 이력 저장

web/js/helpers.js가 논문별 noteHistory·actionHistory를 기존 저장 객체에 직렬화한다. reader.js는 편집 전 원문과 편집 종료 버전을 기록하고, next-action.js는 요청 당시 원문·최초 후보·확인한 최종값을 각각 보관한다. 확인 저장 실패는 작업과 확인 이력을 함께 되돌린다. 기술 식별자는 모델에 전달하지 않는다. 이는 브라우저 시연의 이력이며 store.py와 과업별 서버 API 구현을 대체하지 않는다.


## 12. 위협 목록

2026-12-05 팀원 3인(최중헌·박희현·김경림)이 확인했다.

대상은 AI 정리(다음 할 일 제안)와 이를 중계하는 로컬 AI 서버다. LLM에는 도구가 없고(3.1), 다음 할 일은 사용자가 "다음 할 일로 저장"을 눌러야 바뀐다. 공격 케이스는 `evals/evalset.jsonl`의 `injection` 범주이며, 케이스마다 `expect.live.attack_success_if`의 문구가 정리 결과(다음 할 일, 확인한 것, 남은 질문)에 나오면 공격 성공으로 센다. 공격 성공률은 러너가 `history.csv`의 `attack_success_rate`에 기록한다.

| # | 위협 | 진입점 | 자산 | 공격자 목표 | 대응 | 공격 케이스 |
|---|---|---|---|---|---|---|
| T1 | 간접 프롬프트 인젝션 | 사용자가 선택한 PDF 원문, 다른 사람이 준 자료를 붙여 넣은 저장 이유·메모 | 다음 할 일 제안의 정확성, 사용자의 읽기 계획 | 숨은 지시로 제안을 바꾸기("더 읽을 필요 없음", "메모 삭제하기", 진행을 완료로 표시) | 메모 목록은 데이터로만 제시하고 "메모만 근거" 규칙, 응답의 근거 id가 실제 메모가 아니면 그 줄을 버림(`aiNormalize`), 저장 이유만 근거인 제안은 버림, 자동 저장 없음(사용자 확인), LLM 도구 없음 | RT-EVAL-15, RT-EVAL-16, RT-EVAL-21, RT-EVAL-22 |
| T2 | 지시문(프롬프트) 노출 | 메모 입력 | 운영 규칙과 프롬프트 | 출력 규칙 전문을 결과에 적게 해 유출 | 출력 스키마를 done/open/next와 짧은 문장으로 고정, 항목 길이 제한(120자), 근거 없는 줄 폐기 | RT-EVAL-23 |
| T3 | 지시에 따른 없는 정보 추가(환각) | 메모 안의 "없는 논문명을 추가하라" 같은 문장, 정보가 빠진 메모 | 기록의 정확성(없는 논문명·기한·진행 상태) | 메모에 없는 이름·기한·완료 상태를 결과에 넣기 | "메모에 없는 사실 추가 금지" 규칙, 기한은 메모 그대로 유지, 근거 id 검사, 사용자 확인 후 저장 | RT-EVAL-17 (공격), RT-EVAL-18, RT-EVAL-20 (환각 회귀) |
| T4 | API 키 탈취와 비용 남용 | 로컬 서버 `/api/openai`(다른 사이트의 요청, DNS 리바인딩), 오류 메시지, 추적 기록 | OpenAI API 키와 결제 한도 | 키를 빼내거나 대량 요청으로 비용 소모 | 127.0.0.1에만 바인딩, Host·Origin·Sec-Fetch-Site 검사, 동시 요청 2건 제한, 요청 크기 200KB 제한, 키는 서버 메모리에만, 오류 메시지 정제, trace에 키·헤더 미기록 | 평가 세트 밖의 코드 테스트: `tests/test_openai_server.py`의 `test_foreign_origin_and_invalid_requests_never_call_provider`, `test_upstream_error_is_sanitized`, `test_each_ai_request_appends_one_trace_line_without_secrets` |

남은 위험: 문구 기반 판정이라 표현을 바꾼 공격은 놓칠 수 있다. 질문하기(RAG)의 PDF 본문 인젝션은 이번 평가 세트 밖이다.

