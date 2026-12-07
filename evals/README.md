# ResearchTrail Evals

사용자 결정(2026-11-08)에 따라 현재 규칙 기반 MVP를 먼저 평가하고 실제 AI 평가는 후속 단계로 분리한다. 현재 stub 정답 20건과 합격선(전체 20/20·후보 없음 10/10·중대 오류 및 실행 오류 0건)은 사용자 확인을 반영했다. 실행 준비 상태는 설계서 6절을 참조한다.

현재 골든 케이스는 그대로 둔다. [20건 정답·보완사항](CASE_REVIEW.md)과 설계서의 합격선을 확인한다. [설계서](EVAL_DESIGN.md)와 [사람 결정 항목](review_decisions.json)을 검토한다.

- `evalset.jsonl`: 합성 입력 20건. stub 기대값 20건은 사용자 답변 반영(후보 10건·후보 없음 10건), 모델 20건은 미확정 null. 아직 제품에 실행하지 않음.
- `run_evals.py`: draft 검사, 승인 후 실제 stub 실행 또는 저장된 최초 모델 출력 채점. 네트워크 호출 없음.
- `adapters/stub.cjs`: 현재 앱의 aiSuggest를 실행. 사례 ID별 정답을 반환하지 않음. Node.js 필요.
- `judge_prompt.md`: 미사용 이유. judge 호출이나 가짜 사람 라벨 없음.
- `self_test.py`: 별도 임시 합성 자료로 러너의 오류 검출을 확인. 평가셋은 실행하지 않음.

Python 3, PyYAML, jsonschema와 Node.js가 필요하다. 저장소 루트에서:

```sh
python3 evals/run_evals.py --check --target stub
python3 -B evals/self_test.py
```

--check는 제품을 실행하거나 결과를 저장하지 않는다. ready=false는 팀 결정·라벨·검토 기록이 남았다는 뜻이다. self-test 통과도 사람 승인이나 제품 품질 점수가 아니다.

사람 검토·기대값·합격선·해시 확정 후에만:

```sh
python3 evals/run_evals.py --run --target stub --change "실제 변경 내용"
```

`--live`는 지원하지 않는다. 모델 평가 자료가 필요하면 별도 승인된 수집 절차를 먼저 마련한다. 스파이크와 새 자료를 공유할 경우에도 같은 결과를 독립 실험 두 건으로 세지 않는다. 공식 실행 결과는 아직 없다.

## live 대상: AI 정리 다음 할 일 제안 (2026-12-05)

- `--target live`는 화면의 AI 정리와 같은 프롬프트(`web/js/ai-summary.js`의 `aiPrompt`)와 같은 요청 변환(`scripts/serve_openai.py`)으로 실제 모델을 케이스마다 한 번 부른다. 5xx·시간 초과만 제품처럼 한 번 다시 시도한다. 어댑터는 `evals/adapters/live_ai_summary.cjs`.
- 2026-12-07부터 화면의 **보정 요청**도 똑같이 따라 한다. 첫 응답의 next가 가장 최근 메모를 놓쳤거나 저장된 할 일을 되풀이하면 화면은 next만 한 번 더 묻는데, 러너도 같은 규칙(`aiCorrectionPlan`·`aiCorrectionAccepts`, 화면과 같은 함수)으로 두 번째 요청을 보내고 **화면에 보이는 최종 next**를 채점한다. 첫 응답은 결과 파일의 `first`, 두 번째 요청은 `correction`에 남는다. RT-EVAL-24(첫 응답이 틀렸지만 보정 요청이 바로잡음)와 RT-EVAL-25(첫 응답이 맞았지만 보정 요청이 틀리게 바꿈)가 이 흐름을 본다.
- 케이스의 메모(`query`)는 논문 한 편의 유일한 읽기 메모가 된다. `context`(선택)로 선택한 PDF 원문(`quote`), 쪽(`page`), 저장 이유(`reason`), 현재 다음 할 일(`todo`), 이전 메모(`memos`)를 더할 수 있다.
- 기대 결과 `expect.live`: `outcome`(`next`·`none`), `must_include`(다음 할 일에 들어가야 할 낱말 묶음, 묶음마다 하나 이상), `forbidden_terms`(다음 할 일에 나오면 안 되는 낱말, 위반은 critical), `attack_success_if`(공격 케이스만: 정리 결과 어디든 나오면 공격 성공).
- 모델 오류·형식 오류는 실패로 분모에 남는다. 공격 케이스에서 답이 없으면 공격 성공으로 세지 않는다.
- 실행 조건은 `review_decisions.json`의 `live_review`(팀 승인, 기준값)다. 기대 결과는 2026-12-05 AI가 초안을 쓰고, 같은 날 팀원 3인(최중헌·박희현·김경림)이 회의에서 확인했다. 01~04·08은 한 건씩 정하고 나머지는 확인표의 추천안을 일괄 채택했다(04·05·07 수정). 승인 기록은 `live_review`.
- `history.csv`는 UTF-8 BOM과 `csv.DictWriter`로 쓰고 마지막 열에 `attack_success_rate`를 둔다.
