'use strict';
/* ---------- AI 누적 정리 (실험 기능, 기본 꺼짐) ----------
   켜면 이 논문의 메모만 OpenAI로 보내 "확인한 것 · 남은 질문 · 다음 할 일"로 정리한다.
   - API 키는 로컬 서버에만 두며, 브라우저에는 전송 동의와 켜짐 상태만 저장한다.
   - 모델이 돌려준 각 줄은 실제 메모 id를 근거로 달아야 화면에 남는다. 근거가 없는 줄은 버린다.
   - 다음 할 일은 자동 저장하지 않는다. 사용자가 "다음 할 일로 저장"을 눌러야 p.todo가 바뀐다. */
var AI_KEY='researchtrail.ai.openai';
var AI_ENDPOINT='/api/openai';
var AI_MODEL='gpt-6-luna';
var AI_FALLBACK_MODEL=AI_MODEL;
var AI_TIMEOUT_MS=45000;
var AI_RETRY_DELAY_MS=1000;
var AI_RT={pid:null,st:'idle',err:'',token:0,timer:null,setup:false,requestHash:null,todoEdit:null,recentMemo:null};

function aiAccountMode(){return typeof S!=='undefined' && S.source==='account'}
function aiCfg(){
  if(aiAccountMode()){
    var saved=typeof accountWorkspace!=='undefined' && accountWorkspace?.extra('project',S.taskId);
    var consent=saved?.memoSummaryConsent==='openai-v1';
    return {on:saved?.memoSummaryEnabled===true,key:'account',model:consent?AI_MODEL:'규칙 기반',consent};
  }
  try{var o=JSON.parse(localStorage.getItem(AI_KEY)||'null');if(o&&typeof o==='object')return {on:!!o.on,key:'server',model:AI_MODEL,consent:!!o.consent}}catch(e){}
  return {on:false,key:'server',model:AI_MODEL,consent:false};
}
// Retain the exact request and timestamp if an acknowledgement is lost.
var aiAccountWrites=new Map();
function aiWriteKey(target,id,version){return JSON.stringify([accountWorkspace.projectUrl,accountWorkspace.accountId,S.taskId,target,id,version]);}
function aiSaveAccountExtra(target,id,patch,version,requestId){
  const owner=accountWorkspace, key=aiWriteKey(target,id,version);
  let job=aiAccountWrites.get(key);
  if(!job){job={id:requestId||crypto.randomUUID(),patch};aiAccountWrites.set(key,job);}
  const done=()=>{if(aiAccountWrites.get(key)===job)aiAccountWrites.delete(key);};
  return owner.patchExtra(target,id,job.patch,{request_id:job.id,label:'메모 정리',onAck:done}).then(()=>{done();return job.patch;});
}
function aiSaveCfg(c){
  if(aiAccountMode())return aiSaveAccountExtra('project',S.taskId,
    {memoSummaryEnabled:!!c.on,memoSummaryConsent:c.on&&c.consent?'openai-v1':null},'enabled:'+!!c.on+':'+!!c.consent);
  try{localStorage.setItem(AI_KEY,JSON.stringify({on:!!c.on,consent:!!c.consent}));return true}catch(e){return false}}

function aiOn(){var c=aiCfg();return c.on&&!!c.key&&(aiAccountMode()||c.consent)}

/* 정리에 쓸 메모 모음. id는 화면의 기록 id와 같다. */
function aiSources(p){
  var out=[];
  if(p.memo&&String(p.memo).trim())out.push({id:'reason',label:'저장 이유',page:null,memo:String(p.memo).trim(),quote:''});
  if(p.note&&String(p.note).trim())out.push({id:'legacy-note',label:'논문 메모',page:null,memo:String(p.note).trim(),quote:''});
  (p.hl||[]).forEach(function(h){
    var memo=String(h.mine||'').trim();if(!memo)return;
    var page=Number.isSafeInteger(+h.page)&&+h.page>0?+h.page:null;
    out.push({id:String(h.id),label:(page?'p.'+page+' ':'')+'메모',page:page,memo:memo,quote:h.type==='note'||h.img?'':String(h.text||'').slice(0,240)});
  });
  var notes=new Map(out.filter(function(x){return x.id!=='reason'}).map(function(x){return [x.id,x]}));
  var latest=null,latestAt=-Infinity;
  (p.noteHistory||[]).forEach(function(entry){
    var note=notes.get(entry.source_highlight_id||'legacy-note');
    if(note&&Number.isFinite(entry.created_at)&&entry.created_at>=latestAt){
      latest=note;latestAt=entry.created_at;
    }
  });
  var pending=AI_RT.recentMemo;
  if(pending&&pending.pid===p.id&&pending.at>=latestAt)latest=notes.get(pending.id)||latest;
  if(latest)latest.recent=true;
  return out;
}
function aiHash(sources,todo){
  var s=JSON.stringify([sources.map(function(x){return [x.id,x.memo,x.quote]}),todo||'']),h=5381;
  for(var i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))|0;
  return 'h4_'+(h>>>0).toString(36)+'_'+s.length;
}
function aiMemoHash(sources){return aiHash(sources.filter(function(s){return s.id!=='reason'}),'')}
function aiLastSavedAction(p){
  return (p.actionHistory||[]).slice().reverse().find(function(entry){return 'final_action' in entry});
}
function aiSameTodo(a,b){
  function comparable(value){
    return String(value||'').normalize('NFKC').toLowerCase()
      .replace(/\p{P}/gu,function(mark,index,text){
        return /\d/.test(text[index-1]||'')&&/\d/.test(text[index+1]||'')?mark:' ';
      })
      .replace(/([을를])\s+보면서(?=\s|$)/g,'$1')
      .split(/\s+/)
      .map(function(word){return word.replace(/([가-힣a-z0-9]{2,})(?:에서|에게|으로|을|를|은|는|에|의|와|과|로)$/u,'$1')})
      .join('');
  }
  var left=comparable(a),right=comparable(b);
  return !!left&&left===right;
}

function aiPrompt(p,sources){
  var lines=sources.map(function(x){
    return '- id: '+x.id+' | '+x.label+(x.recent?' | 가장 최근 메모':'')+(x.quote?' | 원문: "'+x.quote.replace(/\s+/g,' ')+'"':'')+' | 메모: '+x.memo.replace(/\s+/g,' ');
  }).join('\n');
  return [
    '너는 학생이 논문 읽기를 멈췄다 돌아왔을 때 바로 이어 갈 수 있게 메모를 정리하는 도우미다.',
    '아래 메모만 근거로 쓴다. 메모에 없는 사실, 논문 내용, 추측은 절대 추가하지 않는다.',
    '',
    '논문 제목: '+(p.title||'(제목 없음)'),
    '현재 저장된 다음 할 일 (참고용): '+(p.todo?p.todo:'(없음)'),
    '메모 목록:',
    lines,
    '',
    '출력 규칙:',
    '1. done: 읽기 메모에서 학생이 이미 확인했거나 이해했다고 명시한 것. 저장 이유와 선택한 원문은 확인한 기록으로 세지 않는다. 최대 3개.',
    '2. open: 모든 읽기 메모를 함께 읽고, 같은 개념이나 목표를 다루는 질문은 쉬운 말 한 문장으로 묶는다. 이미 해결한 내용은 빼고, 연결 근거가 약한 질문은 따로 남긴다. 최대 3개.',
    '3. next: 메모를 종합했을 때 다시 읽으며 바로 확인할 수 있는 행동 한 가지를 쓴다. 관련 질문이 여럿이면 서로 어떤 관계인지 확인할 수 있는 작업을 제안하고 관련 메모 id를 모두 단다. 사용자가 다음에 할 일을 명시했다면 그 의도를 우선한다.',
    '   메모에 "먼저", "부터", "다음엔", "우선"처럼 순서를 직접 적었으면, 현재 저장된 다음 할 일보다 그 메모의 할 일을 next에 우선한다. 우선순위가 충돌하면 가장 최근 메모를 따른다. 명시된 우선 작업을 open에만 넣지 않는다.',
    '   현재 저장된 다음 할 일은 참고용이다. 메모가 바뀌지 않았을 때만 그대로 유지하고, 저장된 할 일을 말만 바꿔 새로 제안하지 않는다.',
    '   새 메모에 궁금한 점이나 이해하기 어려운 부분이 적혀 있으면, 순서를 따로 쓰지 않아도 그 부분을 다시 확인하는 행동 한 가지를 next에 제안한다. 메모가 짧으면 그 메모의 쪽 번호와 선택한 원문을 단서로 쓴다.',
    '4. 예를 들어 한 메모에 논문이 답하려는 큰 질문의 뜻이 궁금하다고 쓰고 다른 메모에 Leiden을 왜 쓰는지 적었다면, 두 곳을 함께 읽고 논문의 목표와 Leiden 단계가 어떻게 연결되는지 확인하는 작업을 제안한다. 두 내용의 실제 관계를 단정하거나 메모에 없는 쪽을 추가하지 않는다.',
    '5. 사용자가 우선순위를 직접 정하지 않았고 open에 남은 질문이 있으면 그 종합 결과를 바탕으로 next를 쓴다. 관련된 메모 한 건만 있다면 그 기록을 근거로 쓰고, 남은 작업이나 질문이 없으면 next.text를 비운다. 논문 저장 이유만으로는 작업을 제안하지 않는다.',
    '6. 모든 항목의 sources에는 근거가 된 메모 id를 위 목록에서 그대로 적는다. 근거 없는 항목은 만들지 않는다.',
    '7. 한국어, 각 항목은 60자 이내의 짧은 문장. 메모에 적힌 기한(예: 금요일까지)은 그대로 유지한다. done의 설명은 해요체로 쓰고, next.text와 open은 할 일 목록처럼 "~하기"로 끝낸다(예: "4쪽에서 Leiden 설명 확인하기"). "~한다", "~이다"로 끝내지 않는다.'
  ].join('\n');
}
var AI_SCHEMA={type:'OBJECT',properties:{
  done:{type:'ARRAY',items:{type:'OBJECT',properties:{text:{type:'STRING'},sources:{type:'ARRAY',items:{type:'STRING'}}},required:['text','sources']}},
  open:{type:'ARRAY',items:{type:'OBJECT',properties:{text:{type:'STRING'},sources:{type:'ARRAY',items:{type:'STRING'}}},required:['text','sources']}},
  next:{type:'OBJECT',properties:{text:{type:'STRING'},sources:{type:'ARRAY',items:{type:'STRING'}}},required:['text','sources']}
},required:['done','open','next']};

/* 모델 응답 검증: 근거 id가 실제 메모에 없으면 그 줄을 버린다. */
function aiNormalize(raw,validIds){
  var ok={};(validIds||[]).forEach(function(id){ok[String(id)]=true});
  function item(x){
    if(!x||typeof x!=='object')return null;
    var text=typeof x.text==='string'?x.text.replace(/\s+/g,' ').trim():'';
    if(!text)return null;if(text.length>120)text=text.slice(0,119)+'…';
    var src=(Array.isArray(x.sources)?x.sources:[]).map(String).filter(function(id,i,a){return ok[id]&&a.indexOf(id)===i});
    if(!src.length)return null;
    return {text:text,sources:src};
  }
  function list(a){return (Array.isArray(a)?a:[]).map(item).filter(Boolean).slice(0,3)}
  var o=raw&&typeof raw==='object'?raw:{};
  var next=item(o.next);
  if(next&&!next.sources.some(function(id){return id!=='reason'}))next=null;
  return {done:list(o.done),open:list(o.open),next:next};
}
function aiParseText(text){
  var t=String(text||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/```\s*$/,'');
  return JSON.parse(t);
}

function aiFetch(url,opts,timeoutMs){
  if(aiAccountMode())return Promise.reject(new Error('계정 작업공간의 인증된 서버 연결이 필요해요.'));
  var ctl=typeof AbortController==='function'?new AbortController():null,timer;
  if(ctl){opts.signal=ctl.signal;timer=setTimeout(function(){ctl.abort()},timeoutMs||AI_TIMEOUT_MS)}
  return fetch(url,opts).then(function(r){
    return r.text().then(function(body){
      if(timer)clearTimeout(timer);
      if(!r.ok){var msg='';try{msg=JSON.parse(body).error.message}catch(e){}var err=new Error(msg||('HTTP '+r.status));err.status=r.status;throw err}
      return body?JSON.parse(body):{};
    });
  }).catch(function(e){if(timer)clearTimeout(timer);if(e&&e.name==='AbortError'){var t=new Error('TIMEOUT');t.timeout=true;throw t}throw e});
}
function aiCheckModel(){
  return aiFetch(AI_ENDPOINT+'/models/'+encodeURIComponent(AI_MODEL),{}).then(function(status){
    if(!status.configured)throw new Error('SERVER_KEY_MISSING');
    AI_MODEL=status.model||AI_MODEL;
    return status;
  });
}
function aiPickModel(){
  return aiCheckModel().then(function(){return AI_MODEL});
}
// The local server converts the existing structured envelope to OpenAI Responses.
function aiThinking(){return null}
function aiCall(cfg,prompt,stillCurrent){
  var model=AI_MODEL;
  function send(thinking){
    var gen={temperature:0.2,responseMimeType:'application/json',responseSchema:AI_SCHEMA};
    if(thinking)gen.thinkingConfig=thinking;
    return aiFetch(AI_ENDPOINT+'/models/'+encodeURIComponent(model)+':generateContent',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:gen})
    });
  }
  var thinking=aiThinking(model);
  return send(thinking).catch(function(e){
    if(!stillCurrent())throw e;
    if(e&&e.status===503){
      return new Promise(function(resolve){setTimeout(resolve,AI_RETRY_DELAY_MS)}).then(function(){
        if(!stillCurrent())throw e;
        return send(thinking);
      });
    }
    if(thinking&&e&&e.status===400&&/think/i.test(e.message||''))return send(null);
    throw e;
  }).then(function(j){
    var parts=(((j.candidates||[])[0]||{}).content||{}).parts||[];
    var text=parts.map(function(x){return x.text||''}).join('');
    if(!text)throw new Error('EMPTY');
    return aiParseText(text);
  });
}

function aiErrorText(e){
  if(e&&e.message==='SERVER_KEY_MISSING')return '서버를 시작할 때 OpenAI API 키를 입력해 주세요.';
  if(e&&(e.status===504||e.timeout))return 'OpenAI 응답이 45초 안에 오지 않았어요. 잠시 뒤 "다시 정리"를 눌러 주세요.';
  if(e&&e.status===503)return 'OpenAI가 일시적으로 응답할 수 없어요. 잠시 뒤 "다시 정리"를 눌러 주세요.';
  if(e&&(e.status===400||e.status===401||e.status===403||e.status===429))return e.message||'서버의 OpenAI 설정을 확인해 주세요.';
  if(e&&e.status===404)return 'OpenAI 서버를 먼저 켜 주세요. python3 scripts/serve_openai.py 명령을 사용해 주세요.';
  if(e instanceof SyntaxError||(e&&e.message==='EMPTY'))return '정리 결과를 읽지 못했어요. 다시 정리해 주세요.';
  return 'OpenAI 서버 연결을 확인해 주세요. python3 scripts/serve_openai.py로 실행한 화면에서 다시 시도해 주세요.';
}

/* 보정 요청: 첫 정리의 next가 가장 최근 메모의 확인할 점을 놓쳤거나 저장된 할 일을 되풀이하면
   next만 한 번 더 묻는다. 화면(aiRun)과 평가 러너(evals/adapters/live_ai_summary.cjs)가 이 두 함수를 함께 쓴다. */
function aiCorrectionPlan(p,sources,sum,last,unchanged){
  var recent=sources.find(function(x){return x.recent});
  if(!recent||unchanged)return null;
  /* 첫 정리가 가장 최근 메모를 이미 끝낸 일(done)로 보았으면 다시 묻지 않는다.
     '→ 확인 결과 …'처럼 해결을 적은 메모의 '확인'에 반응해 끝낸 일을 다시 제안하던 문제(RT-EVAL-25). */
  if(sum.done.some(function(item){return item.sources.indexOf(recent.id)!==-1}))return null;
  var priority=/먼저|부터|우선|다음[엔에은]|다음 할 일/.test(recent.memo);
  var pending=priority||/모르|몰라|궁금|헷갈|이해.*(?:안|못)|확인|다시 보|찾아/.test(recent.memo)||
    sum.open.some(function(item){return item.sources.indexOf(recent.id)!==-1});
  var duplicate=sum.next&&(aiSameTodo(sum.next.text,p.todo)||(last&&last.final_action===p.todo&&aiSameTodo(sum.next.text,last.original_candidate)));
  var missedLatest=sum.next&&sum.next.sources.indexOf(recent.id)===-1;
  if(!pending||(sum.next&&!duplicate&&!missedLatest))return null;
  return {recent:recent.id,dropNext:!!(priority&&missedLatest),prompt:aiPrompt({title:p.title},sources)+'\n이번에는 가장 최근 메모(id: '+recent.id+
    ')를 중심으로 next만 다시 제안한다. 그 메모의 확인할 점을 바로 실행할 수 있는 행동 한 가지로 바꾸고, sources에 이 메모 id를 넣는다. 다른 메모는 뜻을 이해하는 데 참고하고, 확인할 점이 정말 없으면 비운다. done과 open은 빈 배열로 둔다.'};
}
function aiCorrectionAccepts(p,plan,next,last){
  return !!(next&&next.sources.indexOf(plan.recent)!==-1&&!aiSameTodo(next.text,p.todo)&&
    !(last&&last.final_action===p.todo&&aiSameTodo(next.text,last.original_candidate)));
}
function aiRun(p,force){
  if(!p||!aiOn())return;
  var cfg=aiCfg(),sources=aiSources(p),hash=aiHash(sources,p.todo);
  if(!sources.length){AI_RT.st='idle';AI_RT.err='';aiRender(p);return}
  if(AI_RT.st==='busy'&&AI_RT.pid===p.id&&AI_RT.requestHash===hash)return;
  var memoHash=aiMemoHash(sources),last=aiLastSavedAction(p);
  if(!aiAccountMode()&&last&&last.kind==='ai'&&!last.source_memo_hash&&last.final_action===p.todo&&
    p.aiSum&&p.aiSum.hash===hash&&p.aiSum.next&&p.aiSum.next.text===last.original_candidate){
    last.source_memo_hash=memoHash;save();
  }
  if(!force&&p.aiSum&&p.aiSum.hash===hash&&(!aiAccountMode()||!cfg.consent||p.aiSum.provider==='openai')&&
      (!aiAccountMode()||!accountWorkspace.pendingSummary?.(p.artifactId?'artifact':'paper',p.artifactId||p.id))){aiRender(p);return}
  var token=++AI_RT.token;AI_RT.pid=p.id;AI_RT.requestHash=hash;AI_RT.st='busy';AI_RT.err='';aiRender(p);
  function stillCurrent(){
    return token===AI_RT.token&&aiOn()&&S.reader===p.id&&hash===aiHash(aiSources(p),p.todo);
  }
  var ids=sources.map(function(x){return x.id}),recent=sources.find(function(x){return x.recent});
  var unchanged=last&&last.kind==='ai'&&last.final_action===p.todo&&last.source_memo_hash===memoHash;
  function improveNext(sum){
    var plan=aiCorrectionPlan(p,sources,sum,last,unchanged);
    if(!plan)return sum;
    if(plan.dropNext)sum.next=null;
    return aiCall(cfg,plan.prompt,stillCurrent).then(function(raw){
      if(!stillCurrent())return sum;
      var next=aiNormalize(raw,ids).next;
      if(aiCorrectionAccepts(p,plan,next,last))sum.next=next;
      return sum;
    }).catch(function(){return sum});
  }
  if(aiAccountMode())return aiAccountRun(p,{cfg,sources,hash,force,stillCurrent});

  aiCall(cfg,aiPrompt(p,sources),stillCurrent).then(function(raw){
    if(!stillCurrent())return;
    return improveNext(aiNormalize(raw,ids));
  }).then(function(sum){
    if(!sum||!stillCurrent())return;
    p.aiSum={hash:hash,at:Date.now(),model:AI_MODEL,done:sum.done,open:sum.open,next:sum.next};
    save();AI_RT.st='idle';aiRender(p);
  }).catch(function(e){
    if(!stillCurrent())return;
    AI_RT.st='error';AI_RT.err=aiErrorText(e);aiRender(p);
  }).finally(function(){
    if(token===AI_RT.token&&AI_RT.st==='busy')AI_RT.st='idle';
  });
}
// Send only canonical record IDs. The account function reads the selected edition
// under the user's session and returns its source record IDs for the shared UI.
async function aiAccountRun(p,{cfg,sources,hash,force,stillCurrent}){
  const owner=accountWorkspace,task=S.taskId,edition=p.artifactId,target=edition?'artifact':'paper',id=edition||p.id;
  const version=hash+(cfg.consent?':openai':':rules');
  const current=()=>owner===accountWorkspace && (!owner.current||owner.current()) && S.taskId===task && p.artifactId===edition && cfg.consent===aiCfg().consent && stillCurrent();
  const recovered=owner.pendingSummary?.(target,id);
  const cached=aiAccountWrites.get(aiWriteKey(target,id,version));
  let patch=recovered?.edit.patch||cached?.patch;
  try {
    if (patch && !force) throw Error('이전 정리 결과의 계정 저장을 확인하지 못했어요. 다시 정리를 눌러 저장을 재시도해 주세요.');
    if (!patch && cfg.consent) {
      const cards=(p.hl||[]).filter(h=>h.mine?.trim()),recordCards=new Map();
      if (!cards.length) {AI_RT.st='idle';aiRender(p);return;}
      for (const card of cards) {
        const record=card.latestRecordId||card.record_id;
        if (!record || card.mine!==card.savedMemo) {
          AI_RT.st='waiting';aiRender(p);return;
        }
        recordCards.set(record,card.id);
      }
      const result=await owner.write('/tasks/'+task+'/papers/'+p.id+'/memo-summary',
        {consent:true,artifact_id:edition||null,record_ids:[...recordCards.keys()]});
      if (!current()) return;
      const remap=item=>item && {...item,sources:item.sources.map(record=>recordCards.get(record)).filter(Boolean)};
      const verified=aiNormalize({done:result.done.map(remap),open:result.open.map(remap),next:remap(result.next)},[...recordCards.values()]);
      patch={memoSummary:{...verified,hash,at:Date.now(),model:result.model,provider:'openai'}};
    }
    if (!patch) {
      const candidates=sources.filter(x=>x.id!=='reason').map(source=>({source,action:pickAction(source.memo).action})).filter(x=>x.action);
      const selected=candidates.length===1?candidates[0]:candidates.find(x=>x.source.recent);
      patch={memoSummary:{hash,at:Date.now(),model:'규칙 기반',done:aiConfirmedNotes(sources),
        open:sources.filter(x=>x.id!=='reason' && /[?？]|궁금|의문/.test(x.memo)).slice(-3).map(x=>({text:x.memo,sources:[x.id]})),
        next:selected?{text:selected.action,sources:[selected.source.id]}:null}};
    }
    const saveVersion=patch.memoSummary.hash+(patch.memoSummary.provider==='openai'?':openai':':rules');
    const confirmed=await aiSaveAccountExtra(target,id,patch,saveVersion,recovered?.id);
    if (!current()) return;
    p.aiSum=confirmed.memoSummary;AI_RT.st='idle';aiRender(p);
    if (p.aiSum.hash!==hash || (cfg.consent && p.aiSum.provider!=='openai')) aiSchedule(p,300);
  } catch(error){
    if(!current())return;
    AI_RT.st='error';
    AI_RT.err=patch?'정리 결과의 계정 저장을 확인하지 못했어요. 다시 정리를 눌러 저장을 재시도해 주세요.':
      error.status===400?'이 판본에 연결된 저장 메모와 전송 동의를 다시 확인해 주세요.':
      '메모를 정리하지 못했어요. 계정 연결과 서버의 AI 설정을 확인하고 다시 정리를 눌러 주세요.';
    aiRender(p);
  }
}
function aiSchedule(p,delay){
  if(!p||!aiOn())return;
  clearTimeout(AI_RT.timer);
  AI_RT.timer=setTimeout(function(){if(S.reader===p.id)aiRun(p,false)},delay==null?1500:delay);
}

function aiSourceLabel(p,id){
  var x=aiSources(p).filter(function(s){return s.id===id})[0];
  return x?x.label:'삭제된 메모';
}
function aiChips(p,ids){
  /* 근거는 쪽 번호만, 같은 쪽은 한 번만. 3개가 넘으면 "외 N쪽"을 눌러 펼친다. */
  var seen={},chips=[];
  (ids||[]).forEach(function(id){
    var l=aiSourceLabel(p,id),m=l.match(/^p\.(\d+)/),key=m?'p'+m[1]:'id:'+id;
    if(seen[key])return;seen[key]=true;
    chips.push({id:id,label:m?m[1]+'쪽':l.replace(/ 메모$/,'')||'메모',title:l,n:m?+m[1]:1e9});
  });
  chips.sort(function(a,b){return a.n-b.n});
  function b(c){return '<button type="button" class="ai-chip" data-ai-src="'+esc(c.id)+'" title="'+esc(c.title)+' 보기">'+esc(c.label)+'</button>'}
  var head=chips.slice(0,3).map(b).join(''),rest=chips.slice(3);
  return '<span class="ai-src">'+head+(rest.length?'<button type="button" class="ai-more" aria-expanded="false">외 '+rest.length+'쪽</button><span class="ai-rest" hidden>'+rest.map(b).join('')+'</span>':'')+'</span>';
}
function aiConfirmedNotes(sources){
  return sources.filter(function(source){
    if(source.id==='reason')return false;
    var memo=source.memo.replace(/[\s.!?。…]+/g,'');
    return /(?:확인했음|확인했다|확인했어요|확인함|이해했음|이해했다|이해했어요|이해함)$/.test(memo)&&
      !/(?:못(?:확인|이해)|(?:아직|안|못)(?:확인|이해)|이해(?:가|는)?안|모르겠)/.test(memo);
  }).slice(-3).map(function(source){return {text:source.memo,sources:[source.id]}});
}
function aiEditTodo(p,field){
  if(!aiOn())return false;
  AI_RT.todoEdit={pid:p.id,value:field.value,suggestion:field.aiSuggestion};
  aiRender(p);
  return true;
}

function aiSetupHtml(c){
  return '<div class="ai-setup">'+
    '<p class="reader-hint">'+(aiAccountMode()?'이 프로젝트에서 메모 정리를 켜면 읽기 화면의 저장된 메모를 정리하고 결과를 계정에 저장해요. 언제든 설정에서 끌 수 있어요.':'OpenAI 키는 서버에 설정해요. 서버를 켠 뒤 전송에 동의하면 사용할 수 있어요.')+'</p>'+
    '<label class="ai-consent"><input type="checkbox" id="aiConsent"'+(c.consent?' checked':'')+'> '+(aiAccountMode()?'정리할 때마다 이 논문의 제목과 저장 이유, 열어 둔 판본의 메모·연결된 원문 구절과 다음 할 일을 OpenAI로 전송하는 데 동의해요.':'정리할 때마다 이 논문의 메모와 제목이 OpenAI로 전송되는 것에 동의해요.')+'</label>'+
    '<div class="ai-row"><button type="button" class="btn pri sm" id="aiSave">동의하고 켜기</button><button type="button" class="btn sm" id="aiCancel">취소</button></div>'+
    '<p class="ai-msg" id="aiMsg" role="status"></p></div>';
}

function aiRender(p){
  var box=$('#rAi'),reader=$('#reader');if(!box||!p)return;
  var details=$('#aiSummaryDetails'),expanded=details&&details.open;
  var c=aiCfg(),on=aiOn(),field=$('#rTodo');
  if(reader)reader.classList.toggle('ai-on',on);
  if(!on&&field&&field.aiDraft){
    field.value=p.todo||'';field.aiDraft=false;field.aiSuggestion=null;
    resizeReaderTodo();
  }
  if(!on||AI_RT.setup){
    box.innerHTML='<div class="ai-head"><h3>AI 정리 <em class="ai-badge">실험</em></h3>'+(AI_RT.setup?'':'<button type="button" class="record-add" id="aiOpen">켜기</button>')+'</div>'+
      (AI_RT.setup?aiSetupHtml(c):'');
    aiWireSetup(p);return;
  }
  var s=p.aiSum,sources=aiSources(p),stale=!s||s.hash!==aiHash(sources,p.todo);
  var n=stale?null:s.next;
  var saved=p.todo||'',edit=AI_RT.todoEdit&&AI_RT.todoEdit.pid===p.id?AI_RT.todoEdit:null;
  var last=aiLastSavedAction(p),memoHash=aiMemoHash(sources);
  if(n&&(aiSameTodo(n.text,saved)||(last&&last.final_action===saved&&
    (aiSameTodo(last.original_candidate,n.text)||(last.kind==='ai'&&last.source_memo_hash===memoHash)))))n=null;
  if(n)n=Object.assign({},n,{memoHash:memoHash});
  var suggestion=edit?edit.suggestion:n;
  var value=edit?edit.value:n?n.text:saved;
  var changed=value.trim()!==saved;
  if(field){
    if(field.value!==value)field.value=value;
    field.aiDraft=true;field.aiSuggestion=suggestion;
    resizeReaderTodo();
    /* AI가 채운 칸에는 글자 대신 반짝이 아이콘을 칸 오른쪽 위에 붙인다. */
    var wrap=field.parentNode,mark=wrap&&wrap.querySelector('.ai-mark');
    if(wrap&&!mark){mark=document.createElement('span');mark.className='ai-mark';mark.setAttribute('role','img');mark.setAttribute('aria-label','AI가 메모를 보고 제안했어요. 눌러서 고칠 수 있어요');mark.setAttribute('data-tip','AI가 메모를 보고 제안했어요 · 눌러서 고칠 수 있어요');mark.tabIndex=0;
      mark.innerHTML='<svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M10 1.5c.4 3.9 2.6 6.1 6.5 6.5-3.9.4-6.1 2.6-6.5 6.5-.4-3.9-2.6-6.1-6.5-6.5 3.9-.4 6.1-2.6 6.5-6.5Z"/><path d="M16 12.5c.2 1.7 1.1 2.6 2.8 2.8-1.7.2-2.6 1.1-2.8 2.8-.2-1.7-1.1-2.6-2.8-2.8 1.7-.2 2.6-1.1 2.8-2.8Z" opacity=".7"/></svg>';
      wrap.appendChild(mark)}
    var isAi=changed&&!edit;
    if(mark)mark.hidden=!isAi;
    if(wrap)wrap.classList.toggle('ai-draft',isAi);
  }
  var busy=AI_RT.st==='busy'&&AI_RT.pid===p.id;
  var body='';
  if(changed){
    body='<div class="ai-row">'+(edit?'<span class="ai-status">저장 전</span>':'')+'<button type="button" class="btn pri sm" id="aiUse">'+(edit?'저장':'이걸로 저장')+'</button></div>';
  }
  var summary=suggestion?'<p class="ai-basis">참고한 메모 '+aiChips(p,suggestion.sources)+'</p>':'';
  function section(title,items){
    if(!items.length)return '';
    return '<div class="ai-sec"><h4>'+title+'</h4><ul>'+items.map(function(x){
      return '<li>'+esc(x.text)+' '+aiChips(p,x.sources)+'</li>';
    }).join('')+'</ul></div>';
  }
  summary+=section('확인했다고 적은 메모',aiConfirmedNotes(sources));
  if(s&&!stale)summary+=section('아직 궁금한 점',s.open||[]);
  box.innerHTML=body+(busy?'<p class="ai-status" role="status">정리 중…</p>':'')+
    (AI_RT.st==='waiting'&&AI_RT.pid===p.id?'<p class="ai-status" role="status">편집을 마치고 계정에 저장한 메모부터 정리해요.</p>':'')+
    (AI_RT.st==='error'&&AI_RT.pid===p.id?'<p class="ai-err" role="alert">'+esc(AI_RT.err)+'</p>':'')+
    '<details id="aiSummaryDetails" class="reader-extra"'+(expanded?' open':'')+'><summary>AI 정리 보기'+(aiAccountMode()&&!c.consent?' · 규칙 기반':'')+'</summary><div class="ai-setup">'+summary+
    '<div class="ai-tools"><button type="button" class="record-add" id="aiRedo"'+(busy?' disabled':'')+'>다시 정리</button>'+(aiAccountMode()&&!c.consent?'<button type="button" class="record-add" id="aiConsentSettings">OpenAI 전송 설정</button>':'')+'<button type="button" class="record-add ai-off" id="aiSettings">설정</button></div></div></details>';
  /* 저장 버튼을 할 일 칸 안 오른쪽 아래로 옮겨, 칸과 한 덩어리로 보이게 한다. */
  var fw=field&&field.parentNode;
  if(fw){$$('.ai-use-in,.ai-edit-hint',fw).forEach(function(x){x.remove()});fw.classList.remove('has-save')}
  var useBtn=$('#aiUse');
  if(useBtn&&fw){var row=useBtn.parentNode;useBtn.className='ai-use-in';useBtn.textContent='저장';fw.appendChild(useBtn);fw.classList.add('has-save');if(row&&row.classList.contains('ai-row'))row.remove()}
  if(typeof resizeReaderTodo==='function')resizeReaderTodo();
  aiWireView(p,suggestion);
}
function aiWireSetup(p){
  var open=$('#aiOpen');if(open)open.addEventListener('click',function(){AI_RT.setup=true;aiRender(p);var k=$('#aiKey');if(k)k.focus()});
  var cancel=$('#aiCancel');if(cancel)cancel.addEventListener('click',function(){AI_RT.setup=false;aiRender(p)});
  var sv=$('#aiSave');if(!sv)return;
  sv.addEventListener('click',function(){
    var msg=$('#aiMsg');
    if(aiAccountMode()){
      const owner=accountWorkspace,task=S.taskId,edition=p.artifactId;
      if(!$('#aiConsent')?.checked){msg.textContent='메모 전송에 동의해야 켤 수 있어요.';return;}
      sv.disabled=true;msg.textContent='설정을 계정에 저장하는 중이에요.';
      aiSaveCfg({on:true,consent:true}).then(()=>{
        if(owner!==accountWorkspace || S.taskId!==task || S.reader!==p.id || p.artifactId!==edition)return;
        AI_RT.setup=false;aiRender(p);aiRun(p,true);
      }).catch(()=>{sv.disabled=false;msg.textContent='메모 정리 설정을 계정에 저장하지 못했어요. 다시 눌러 주세요.';});
      return;
    }
    var key='server',consent=$('#aiConsent').checked;
    if(!key){msg.textContent='API 키를 넣어 주세요.';return}
    if(!consent){msg.textContent='메모 전송에 동의해야 켤 수 있어요.';return}
    sv.disabled=true;msg.textContent='OpenAI 연결을 확인하는 중…';
    aiCheckModel(key).then(function(){
      if(!aiSaveCfg({on:true,key:key,model:AI_MODEL,consent:true})){msg.textContent='설정을 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.';sv.disabled=false;return}
      AI_RT.setup=false;aiRender(p);aiRun(p,true);
    }).catch(function(e){sv.disabled=false;msg.textContent=aiErrorText(e)});
  });
}
function aiWireView(p,n){
  const consent=$('#aiConsentSettings');if(consent)consent.onclick=()=>{AI_RT.setup=true;aiRender(p);};
  var redo=$('#aiRedo');if(redo)redo.addEventListener('click',function(){aiRun(p,true)});
  var st=$('#aiSettings');if(st)st.addEventListener('click',function(){
    ask('AI 정리를 끌까요?',aiAccountMode()?'이 프로젝트의 전송 동의가 해제되고 자동 정리가 멈춰요.':'끄면 메모가 더 이상 전송되지 않고, 메모마다 "다음 할 일 찾기" 버튼이 다시 보여요. 전송 동의도 해제해요.','끄기',function(){
      const task=S.taskId;
      Promise.resolve(aiSaveCfg({on:false,key:'',model:'',consent:false})).then(()=>{
        if(aiAccountMode() && (S.taskId!==task || S.reader!==p.id))return;
        ++AI_RT.token;AI_RT.st='idle';AI_RT.err='';AI_RT.todoEdit=null;aiRender(p);
      }).catch(()=>{AI_RT.st='error';AI_RT.err='계정에 설정을 저장하지 못했어요.';aiRender(p);});
    },true);
  });
  var use=$('#aiUse');if(use)use.addEventListener('click',function(){
    var field=$('#rTodo'),value=field.value.trim();
    if(aiAccountMode()){
      const sourceId=n?.sources?.[0] || RR.selected || 'legacy-note';
      const source=readingSource(p,sourceId);
      use.disabled=true;
      const task=S.taskId,edition=p.artifactId;
      accountReaderConfirmAction(p,{sourceId,sourceText:source?.text||'',original:n?.text||null,
        reviewed:value,key:'summary-'+sourceId+'-'+(p.aiSum?.hash||'manual')+'-'+value}).then(()=>{
        if(S.taskId!==task || S.reader!==p.id || p.artifactId!==edition)return;
        p.todo=value;p.todoSrc=n?'confirmed':'manual';AI_RT.todoEdit=null;aiRender(p);
        renderHistory(p);renderRbar();
      }).catch(error=>{
        if(S.taskId!==task || S.reader!==p.id || p.artifactId!==edition)return;
        AI_RT.st='error';AI_RT.err=error.message||'다음 할 일 저장을 확인하지 못했어요. 다시 눌러 주세요.';aiRender(p);
      });
      return;
    }
    var oldTodo=p.todo,oldSrc=p.todoSrc;
    p.todo=value;p.todoSrc=n?'ai':'manual';
    var oldLen=Array.isArray(p.actionHistory)?p.actionHistory.length:0;
    var entry={kind:p.todoSrc,final_action:value};
    if(n)Object.assign(entry,{original_candidate:n.text,source_record_ids:n.sources.slice(),source_memo_hash:n.memoHash,model:p.aiSum.model});
    rememberAction(p,entry);
    if(!save()&&!S.example){p.todo=oldTodo;p.todoSrc=oldSrc;if(Array.isArray(p.actionHistory))p.actionHistory.length=oldLen;AI_RT.st='error';AI_RT.pid=p.id;AI_RT.err='다음 할 일을 저장하지 못했어요. 다시 눌러 주세요.';aiRender(p);return}
    if(p.aiSum&&p.aiSum.hash===aiHash(aiSources(p),oldTodo))p.aiSum.hash=aiHash(aiSources(p),p.todo);
    AI_RT.todoEdit=null;
    save();
    if(typeof renderHistory==='function')renderHistory(p);
    if(typeof renderRbar==='function')renderRbar();
    aiRender(p);
  });
  $$('.ai-more').forEach(function(m){m.addEventListener('click',function(e){e.preventDefault();var r=m.nextElementSibling;if(r){r.hidden=false;m.remove()}})});
  $$('[data-ai-src]',$('#rAi')).forEach(function(b){b.addEventListener('click',function(){
    var id=b.dataset.aiSrc;
    if(id==='reason'){var d=$('.reader-extra');if(d){d.open=true;d.scrollIntoView({block:'nearest'})}return}
    if(typeof chooseReadingRecord==='function')chooseReadingRecord(p,id);
    var card=$('.reading-card[data-rid="'+(window.CSS&&CSS.escape?CSS.escape(id):id)+'"]');
    if(card){
      if(typeof rcSetOpen==='function')rcSetOpen(card,true);
      card.scrollIntoView({block:'nearest',behavior:'smooth'});
    }
    var x=aiSources(p).filter(function(s){return s.id===id})[0];
    if(x&&x.page){if(typeof PV!=='undefined'&&PV&&typeof pvGo==='function')pvGo(x.page,true);else if(typeof readerSrc==='function')readerSrc(p,x.page)}
  })});
}
/* 입력이 잠시 멈추면 메모 칸에 포커스가 남아 있어도 정리한다. */
function aiWirePanel(p){
  var el=$('#rdnotes');if(!el||el._aiWired===p.id)return;
  el._aiWired=p.id;
  function scheduleMemo(e){
    if(e.isComposing||!e.target.matches('#rNote,#rMemo,textarea[data-hm]')||!aiOn())return;
    var current=paperBy(S.reader);
    if(!current)return;
    if(e.target.id!=='rMemo')AI_RT.recentMemo={pid:current.id,id:e.target.dataset.hm||'legacy-note',at:Date.now()};
    var field=$('#rTodo');
    if(field&&field.aiSuggestion)aiRender(current);
    aiSchedule(current,1200);
  }
  el.addEventListener('input',scheduleMemo);
  el.addEventListener('compositionend',scheduleMemo);
  el.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('[data-hd]'))aiSchedule(paperBy(S.reader),1200)});
}
function aiInit(p){
  if(aiAccountMode()){
    const key=JSON.stringify([accountWorkspace.projectUrl,accountWorkspace.accountId,S.taskId,p.id,p.artifactId||null]);
    if(AI_RT.scope!==key){
      AI_RT.scope=key;AI_RT.token++;AI_RT.todoEdit=null;AI_RT.recentMemo=null;AI_RT.setup=false;AI_RT.st='idle';AI_RT.err='';
    }
    p.aiSum=accountWorkspace.extra(p.artifactId?'artifact':'paper',p.artifactId||p.id)?.memoSummary || null;
  }
  var box=$('#rAi'),saved=$('#rTodoSaved');
  if(box&&saved){
    var panel=saved.parentElement;
    if(box.parentElement!==panel){
      box.before(panel);
      saved.after(box);
      box.classList.remove('reader-section','reader-ai');
      box.classList.add('ai-setup');
    }
  }
  if(AI_RT.pid!==p.id){AI_RT.pid=p.id;AI_RT.st='idle';AI_RT.err='';AI_RT.setup=false}
  aiRender(p);aiWirePanel(p);
  if(aiOn())aiSchedule(p,300);
}
if(typeof module!=='undefined'&&module.exports)module.exports={aiThinking:aiThinking,aiNormalize:aiNormalize,aiSources:aiSources,aiHash:aiHash,aiPrompt:aiPrompt,aiParseText:aiParseText,aiSameTodo:aiSameTodo,aiCorrectionPlan:aiCorrectionPlan,aiCorrectionAccepts:aiCorrectionAccepts};
