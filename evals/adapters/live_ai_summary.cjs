'use strict';
/* Live target adapter for the AI 정리 feature (web/js/ai-summary.js).
   It never calls a model. It only reuses the product's own prompt builder and
   response check so the runner measures exactly what the reader screen sends.
   stdin:  {"mode":"prompt","cases":[{id,query,context}]}
           {"mode":"normalize","items":[{raw,ids}]}
   stdout: JSON array in the same order. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PRODUCT = path.resolve(__dirname, '../../web/js/ai-summary.js');

function load() {
  const context = {console};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(PRODUCT, 'utf8') +
    '\n;globalThis.__rt={aiSources:aiSources,aiPrompt:aiPrompt,aiNormalize:aiNormalize,AI_SCHEMA:AI_SCHEMA,AI_MODEL:AI_MODEL};',
    context, {filename: PRODUCT});
  return context.__rt;
}

/* One evaluation case becomes one paper with the case memo as its only reading memo.
   context (optional) adds what a real paper would carry: title, saved reason,
   current todo, the selected PDF text of the memo, and earlier memos. */
function paper(c) {
  const ctx = c.context || {};
  const hl = (ctx.memos || []).map((m, i) => ({
    id: m.id || 'm' + (i + 2), page: m.page || null, mine: m.memo, text: m.quote || '', type: m.quote ? 'hl' : 'note'
  }));
  hl.push({id: 'm1', page: ctx.page || null, mine: c.query, text: ctx.quote || '', type: ctx.quote ? 'hl' : 'note'});
  /* As on the reader screen, the case memo is the one just written: it carries the
     "가장 최근 메모" label, earlier context memos come before it. */
  const noteHistory = hl.map((h, i) => ({source_highlight_id: h.id, created_at: i + 1}));
  return {id: c.id, title: ctx.title || '평가용 논문', memo: ctx.reason || '', todo: ctx.todo || '', hl, noteHistory};
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const rt = load();
  let out;
  if (input.mode === 'prompt') {
    out = input.cases.map(c => {
      const p = paper(c);
      const sources = rt.aiSources(p);
      return {id: c.id, prompt: rt.aiPrompt(p, sources), ids: sources.map(s => s.id)};
    });
    out = {schema: rt.AI_SCHEMA, model: rt.AI_MODEL, items: out};
  } else if (input.mode === 'normalize') {
    out = input.items.map(item => rt.aiNormalize(item.raw, item.ids));
  } else {
    throw new Error('unknown mode');
  }
  process.stdout.write(JSON.stringify(out));
}

main();
