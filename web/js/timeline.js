'use strict';
var LASTWHO=null;
/* ---------- card view ---------- */
function rng(){
  var ds=S.papers.filter(p=>p.date&&visible(p)).map(function(p){return dnum(p.date)});if(!ds.length)ds=[dnum(todayStr())];
  var a=Math.min.apply(null,ds)-14,b=Math.max.apply(null,ds)+14;
  var minimumDays=S.zoom==='all'?60:30;
  if(S.zoom!=='all'){
    var today=dnum(todayStr());
    a=Math.min(a,today-14);b=Math.max(b,today+14);
    if(S.timelineRange){a=Math.min(a,S.timelineRange[0]);b=Math.max(b,S.timelineRange[1])}
  }
  if(b-a<minimumDays){var m=(a+b)/2;a=m-minimumDays/2;b=m+minimumDays/2}
  return [Math.floor(a),Math.ceil(b)];
}
function ppd(){
  if(S.zoom==='week')return 72;if(S.zoom==='month')return 34;
  var r=rng();
  var sc=$('#scroller');var w=(S.zoom==='all'&&L.overviewWidth)||(sc&&sc.clientWidth)||900;
  return Math.max(.01,(w-LABELW-CW-32)/(r[1]-r[0]));
}
function setZoom(z){
  var sc=$('#scroller'),anchor=paperBy(S.sel);if(!anchor||!visible(anchor))anchor=curPaper();
  var center=L.a+(sc.scrollLeft+(sc.clientWidth-LABELW)/2)/L.px;
  S.zoom=z;if(z==='all'){S.bubble=null;S.overviewZoom=1;S.overviewPan=0;}renderAll();
  if(z==='all'){sc.scrollLeft=L.panPadding||0;sc.scrollTop=0}
  else if(anchor&&L.pos[anchor.id]){
    var q=L.pos[anchor.id];sc.scrollLeft=Math.max(0,q.x-LABELW-Math.max(0,sc.clientWidth-LABELW-q.w)*.22-40);ensureVisible(anchor.id);
  }else scrollToDay(center);
  updateMinimapWin();
}
function zoomOverviewAt(factor,clientX,clientY){
  if(S.zoom!=='all'||S.view!=='card')return;
  var sc=$('#scroller'),r=sc.getBoundingClientRect(),x=Math.max(0,Math.min(r.width,clientX-r.left)),y=Math.max(0,Math.min(r.height,clientY-r.top));
  var scale=L.scale||1,worldX=(sc.scrollLeft+x-(L.panPadding||0))/scale,worldY=(sc.scrollTop+y)/scale;
  S.overviewZoom=Math.max(1,Math.min(4,(S.overviewZoom||1)*factor));
  renderCards();
  sc.scrollLeft=worldX*L.scale+(L.panPadding||0)-x;sc.scrollTop=worldY*L.scale-y;
  updateMinimapWin();save();
}
function adjustOverviewZoom(direction){
  if(S.zoom!=='all'||S.view!=='card')return;
  var sc=$('#scroller'),scale=L.scale||1,cx=(sc.scrollLeft+sc.clientWidth/2)/scale,cy=(sc.scrollTop+sc.clientHeight/2)/scale;
  if(direction===0&&S.detailScroll)S.detailScroll.fitViewport={width:sc.clientWidth,height:sc.clientHeight};
  S.overviewZoom=direction===0?1:Math.max(1,Math.min(4,(S.overviewZoom||1)*Math.pow(1.25,direction)));
  if(S.overviewZoom<1.01)S.overviewZoom=1;
  S.bubble=null;renderRbar();renderCards();
  sc.scrollLeft=S.overviewZoom===1?0:Math.max(0,cx*L.scale-sc.clientWidth/2);
  sc.scrollTop=S.overviewZoom===1?0:Math.max(0,cy*L.scale-sc.clientHeight/2);
  renderMinimap();save();
}
function focusStart(){
  if(S.view!=='card')return;
  var sc=$('#scroller');if(!sc)return;
  if(S.zoom==='all'){S.focusTodayOnce=false;sc.scrollLeft=(L.panPadding||0)+(S.overviewPan||0)*sc.clientWidth;sc.scrollTop=0;updateMinimapWin();return}
  if(S.focusTodayOnce){
    S.focusTodayOnce=false;
    var resume=curPaper(),at=resume&&L.pos[resume.id];
    if(at){
      sc.scrollLeft=Math.max(0,at.x-LABELW-Math.max(0,sc.clientWidth-LABELW-at.w)*.22-40);
      sc.scrollTop=Math.max(0,at.y-AXISH-156);
      updateMinimapWin();
    }else scrollToDay(dnum(todayStr()));
    return;
  }
  var sv=S.scroll;
  if(sv&&sv.z===S.zoom){
    sc.scrollLeft=sv.l;sc.scrollTop=sv.t;
    var current=curPaper();if(current)ensureVisible(current.id);
    updateMinimapWin();return;
  }
  if(sc.scrollWidth<=sc.clientWidth+4&&sc.scrollHeight<=sc.clientHeight+4)return;
  var p=curPaper();if(!p)return;var q=L.pos[p.id];if(!q)return;
  sc.scrollLeft=Math.max(0,q.x-LABELW-(sc.clientWidth-LABELW-q.w)/2);
  sc.scrollTop=Math.max(0,q.y-AXISH-(sc.clientHeight-AXISH-q.h)/2);
  updateMinimapWin();
  var el=$('.card[data-id="'+p.id+'"]');if(el){el.classList.add('pulse');setTimeout(function(){el.classList.remove('pulse')},2200)}
}
function scrollToDay(day){
  var sc=$('#scroller');if(S.view!=='card')return;
  if(S.zoom==='all'&&(S.overviewZoom||1)>1.001){sc.scrollLeft=(L.panPadding||0)+LABELW+(day-L.a)*L.px*L.scale-sc.clientWidth/2;updateMinimapWin();return;}
  if(S.zoom==='all'){sc.scrollLeft=(L.panPadding||0)+(day-(L.a+L.b)/2)/(L.b-L.a)*sc.clientWidth;updateMinimapWin();return;}
  sc.scrollLeft=Math.max(0,((day-L.a)*L.px+LABELW)*(L.scale||1)-sc.clientWidth/2);updateMinimapWin();
}
function timelineScrollState(sc){
  return {l:sc.scrollLeft,t:sc.scrollTop,z:S.zoom,range:S.zoom==='all'?null:S.timelineRange};
}
function extendTimelineRange(sc,direction){
  if(S.zoom==='all'||S.view!=='card'||S.reader||!S.timelineRange||!direction)return false;
  var left=sc.scrollLeft;
  var distance=direction<0?left:sc.scrollWidth-sc.clientWidth-left;
  if(distance>Math.min(96,L.px*3))return false;
  var start=L.a;
  S.timelineRange=direction<0?[L.a-14,L.b]:[L.a,L.b+14];
  renderCards();
  // Prepending dates shifts card coordinates, so move the viewport by the same amount.
  sc.scrollLeft=left+(start-L.a)*L.px;
  updateMinimapWin();
  return true;
}
function rpath(pts,r){
  var q=[pts[0]];
  for(var i=1;i<pts.length;i++){var l=q[q.length-1];if(Math.abs(l[0]-pts[i][0])>.5||Math.abs(l[1]-pts[i][1])>.5)q.push(pts[i])}
  var d='M'+q[0][0]+','+q[0][1];
  for(var j=1;j<q.length-1;j++){
    var p0=q[j-1],p1=q[j],p2=q[j+1];
    var l1=Math.hypot(p1[0]-p0[0],p1[1]-p0[1]),l2=Math.hypot(p2[0]-p1[0],p2[1]-p1[1]);
    var rr=Math.min(r,l1/2,l2/2);
    d+='L'+(p1[0]-(p1[0]-p0[0])/l1*rr)+','+(p1[1]-(p1[1]-p0[1])/l1*rr)+'Q'+p1[0]+','+p1[1]+' '+(p1[0]+(p2[0]-p1[0])/l2*rr)+','+(p1[1]+(p2[1]-p1[1])/l2*rr);
  }
  var e=q[q.length-1];return d+'L'+e[0]+','+e[1];
}
function safeCardRoute(A,B,points,mx,my){
  var cards=typeof L!=='undefined'&&L.pos?Object.values(L.pos):[A,B];
  function clean(pts){
    var out=[];pts.forEach(function(p){var last=out[out.length-1];if(!last||last[0]!==p[0]||last[1]!==p[1])out.push(p)});
    for(var i=out.length-2;i>0;i--)if((out[i-1][0]===out[i][0]&&out[i][0]===out[i+1][0])||(out[i-1][1]===out[i][1]&&out[i][1]===out[i+1][1]))out.splice(i,1);
    return out;
  }
  function clear(pts){
    for(var i=1;i<pts.length;i++){
      var a=pts[i-1],b=pts[i];
      for(var j=0;j<cards.length;j++){
        var r=cards[j];
        if(a[0]===b[0]){if(a[0]>r.x-1&&a[0]<r.x+r.w+1&&Math.max(a[1],b[1])>r.y-1&&Math.min(a[1],b[1])<r.y+r.h+1)return false}
        else if(a[1]===b[1]){if(a[1]>r.y-1&&a[1]<r.y+r.h+1&&Math.max(a[0],b[0])>r.x-1&&Math.min(a[0],b[0])<r.x+r.w+1)return false}
        else return false;
      }
    }
    return true;
  }
  if(clear(points))return {d:rpath(points,10),mx:mx,my:my};
  function ports(r,gap){return [[r.x+r.w+gap,r.y+r.h/2,1,0],[r.x-gap,r.y+r.h/2,-1,0],[r.x+r.w/2,r.y+r.h+gap,0,1],[r.x+r.w/2,r.y-gap,0,-1]]}
  var xs=[],ys=[];cards.forEach(function(r){xs.push(r.x-16,r.x+r.w+16);ys.push(r.y-16,r.y+r.h+16)});
  var best=null,score=Infinity;
  function consider(pts){
    pts=clean(pts);if(!clear(pts))return;
    var value=(pts.length-2)*12;for(var i=1;i<pts.length;i++)value+=Math.abs(pts[i][0]-pts[i-1][0])+Math.abs(pts[i][1]-pts[i-1][1]);
    if(value<score){score=value;best=pts}
  }
  ports(A,2).forEach(function(s){ports(B,5).forEach(function(t){
    var u=[s[0]+s[2]*20,s[1]+s[3]*20],v=[t[0]+t[2]*20,t[1]+t[3]*20],start=[s[0],s[1]],end=[t[0],t[1]];
    consider([start,u,[u[0],v[1]],v,end]);consider([start,u,[v[0],u[1]],v,end]);
    xs.forEach(function(x){consider([start,u,[x,u[1]],[x,v[1]],v,end])});
    ys.forEach(function(y){consider([start,u,[u[0],y],[v[0],y],v,end])});
  })});
  return best?{d:rpath(best,8),mx:best[Math.floor(best.length/2)][0],my:best[Math.floor(best.length/2)][1]}:{d:rpath(points,10),mx:mx,my:my};
}
function route(A,B){
  var x1,y1,x2,y2,mx,my;
  if(B.x>=A.x+A.w+28||B.x+B.w+28<=A.x){
    var right=B.x>=A.x+A.w+28;
    x1=right?A.x+A.w+2:A.x-2;y1=A.y+A.h/2;x2=right?B.x-5:B.x+B.w+5;y2=B.y+B.h/2;mx=(x1+x2)/2;my=(y1+y2)/2;
    return safeCardRoute(A,B,[[x1,y1],[mx,y1],[mx,y2],[x2,y2]],mx,my);
  }
  var down=B.y>=A.y;
  var gap=down?B.y-(A.y+A.h):A.y-(B.y+B.h);
  if(gap<40){
    x1=A.x+A.w+2;y1=A.y+A.h/2;x2=B.x+B.w+5;y2=B.y+B.h/2;
    mx=Math.max(A.x+A.w,B.x+B.w)+24;my=(y1+y2)/2;
    return safeCardRoute(A,B,[[x1,y1],[mx,y1],[mx,y2],[x2,y2]],mx,my);
  }
  x1=A.x+A.w/2;x2=B.x+B.w/2;
  if(down){y1=A.y+A.h+2;y2=B.y-5}else{y1=A.y-2;y2=B.y+B.h+5}
  my=(y1+y2)/2;mx=(x1+x2)/2;
  return safeCardRoute(A,B,[[x1,y1],[x1,my],[x2,my],[x2,y2]],mx,my);
}
// Undated papers have no date-axis coordinate. Keep them selectable in the same scroller.
function renderUndatedPapers(cardView){
  const group=$('#undatedPapers');
  if(!group)return false;
  const papers=cardView?S.papers.filter(visible):[];
  const undated=papers.filter(p=>!p.date);
  group.hidden=undated.length===0;
  group.innerHTML=undated.length?'<h2>날짜 미기록</h2><div class="undated-cards">'+undated.map(p=>{
    const state=p.use?.reading_state_text||readingState(p.state).t;
    return '<button type="button" class="card st-'+readingStateKey(p.state)+(S.sel===p.id?' sel':'')+'" data-id="'+esc(p.id)+'">'+
      '<span class="ct1"><span class="tx">'+esc(p.title)+'</span></span><span class="cmemo">'+esc(p.memo)+'</span>'+
      '<span class="cfoot">'+sg(p.state)+' '+esc(state)+'</span></button>';
  }).join('')+'</div>':'';
  return undated.length>0&&undated.length===papers.length;
}
function renderCards(){
  var fitPass=arguments[0]||0;
  var oldLeft=$('#scroller').scrollLeft,oldTop=$('#scroller').scrollTop;
  var overviewViewport=$('#scroller');
  var lockedViewport=S.zoom==='all'&&S.detailScroll&&S.detailScroll.fitViewport;
  var fitViewport=lockedViewport||{width:overviewViewport.clientWidth,height:overviewViewport.clientHeight};
  if(S.zoom==='all'&&!fitPass){L.fitViewport=fitViewport;L.overviewWidth=Math.max(1100,fitViewport.width);L.fitScale=1}
  var r=rng(),a=r[0],b=r[1],px=ppd();
  if(S.zoom!=='all'){
    var extra=Math.max(0,Math.ceil(overviewViewport.clientWidth/px)+7-(b-a));
    a-=Math.floor(extra/2);b+=Math.ceil(extra/2);
    S.timelineRange=[a,b];
  }
  L.a=a;L.b=b;L.px=px;
  var compact=S.zoom==='all'||px<20,cw=CW,ch=compact?94:CH;
  var W=LABELW+(b-a)*px+CW+32;
  var bands=bandList(S.bands);
  var y=AXISH;L.pos={};L.bandInfo=[];
  var bandsHtml='',cardsHtml='',bandRows=[];
  bands.forEach(function(bd,bi){
    var items=S.papers.filter(function(p){return p.date&&visible(p)&&(bd.id==='*'||p.tag===bd.id)}).sort(function(m,n){return dnum(m.date)-dnum(n.date)});
    var ends=[];
    items.forEach(function(p){
      var x=LABELW+(dnum(p.date)-a)*px;var r2=-1;
      for(var i=0;i<ends.length;i++){if(x>=ends[i]+8){r2=i;break}}
      if(r2<0){r2=ends.length;ends.push(0)}
      ends[r2]=x+cw;p._row=r2;p._x=x;
    });
    var rows=Math.max(1,ends.length);var h=Math.max(120,30+rows*(ch+GAP)+8);
    var step=ch+GAP,off=28;
    if(bands.length===1){
      var avail=fitViewport.height-AXISH-8;
      if(avail>h){
        h=avail;var pad=36;
        if(rows<=1){off=156}
        else{step=Math.min(ch+GAP+70,(h-pad*2-ch)/(rows-1));off=(h-(step*(rows-1)+ch))/2}
      }
    }
    bandRows.push({bd:bd,bi:bi,items:items,h:h,step:step,off:off});
  });
  /* 태그 줄이 여러 개이고 화면보다 짧으면, 남는 높이를 줄마다 나눠 화면을 채우고 카드는 줄 가운데에 둔다 (큰 화면에서 아래가 비지 않게) */
  if(bandRows.length>1&&S.zoom!=='all'){
    var used=bandRows.reduce(function(s,r){return s+r.h},0),room=fitViewport.height-AXISH-8-used;
    if(room>0){var add=Math.floor(room/bandRows.length);bandRows.forEach(function(r){r.h+=add;r.off+=Math.floor(add/2)})}
  }
  bandRows.forEach(function(row){
    var bd=row.bd,bi=row.bi,h=row.h,step=row.step,off=row.off;
    row.items.forEach(function(p){L.pos[p.id]={x:p._x,y:y+off+p._row*step,w:cw,h:ch}});
    L.bandInfo.push({band:bd,y:y,h:h});
    var label=bd.name?'<div class="blabel" style="--c:'+bd.color+'"><i></i><span>'+esc(bd.name)+'</span></div>':'';
    bandsHtml+='<div class="band'+(bi%2?' alt':'')+(bi===bands.length-1?' last-band':'')+'" style="top:'+y+'px;height:'+h+'px;width:'+W+'px;--bc:'+bd.color+'">'+label+'</div>';
    y+=h;
  });
  var H=y+8;
  if(S.zoom==='all'&&fitPass<2&&fitViewport.height>0){
    // Widen the date layout before scaling it down to fit the tag rows.
    var widthToFill=fitViewport.width*Math.max(1,H/fitViewport.height);
    if(widthToFill>W+1){
      L.overviewWidth=Math.ceil(widthToFill);
      return renderCards(fitPass+1);
    }
  }
  // axis
  var ax='<div class="acorner"></div>';
  var dow0=new Date(a*864e5).getUTCDay();var toMon=(8-dow0)%7;
  for(var d=a;d<=b;d++){
    var dt=new Date(d*864e5);var x=LABELW+(d-a)*px;
    if(dt.getUTCDate()===1||(d===a&&dt.getUTCDate()<=25))ax+='<div class="mo" style="left:'+x+'px">'+dt.getUTCFullYear()+'.'+String(dt.getUTCMonth()+1).padStart(2,'0')+'</div>';
    var wd=dt.getUTCDay();
    if(px>=60)ax+='<div class="tk'+((wd===0||wd===6)?' we':'')+'" style="left:'+x+'px;width:'+px+'px">'+dt.getUTCDate()+(px>=60?'<small>'+WD[wd]+'</small>':'')+'</div>';
    else if(wd===1&&(px>=9||(S.zoom==='all'&&(d-a-toMon)% (7*Math.ceil(54/(7*px)))===0)))ax+='<div class="tk" style="left:'+x+'px">'+(dt.getUTCMonth()+1)+'/'+dt.getUTCDate()+'</div>';
  }
  var td=dnum(todayStr()),todayHtml='';
  if(td>=a&&td<=b){var tx=LABELW+(td-a)*px;todayHtml='<div class="todayline" style="left:'+tx+'px"></div>';ax+='<div class="tdlab" style="left:'+tx+'px">오늘</div>'}
  // links
  var lks='',lbls='';
  var defs='<defs><marker id="arrG" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M2,2L8,5L2,8" fill="none" stroke="#b7bec9" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></marker><marker id="arrI" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M2,2L8,5L2,8" fill="none" stroke="#79b9e8" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>';
  S.links.forEach(function(l){
    var A=L.pos[l.from],B=L.pos[l.to];if(!A||!B)return;
    var rt=route(A,B);var on=(S.sel===l.from||S.sel===l.to)||(S.linking&&(S.linking.from===l.from||S.linking.from===l.to)&&false);
    var txt=l.reason||'연결';
    lks+='<g class="lk'+(on?' on':'')+'" data-id="'+l.id+'" data-mx="'+rt.mx+'" data-my="'+rt.my+'" data-t="'+esc(txt)+'"><path class="h" d="'+rt.d+'"/><path class="v" d="'+rt.d+'"/><rect class="mid" x="'+(rt.mx-3)+'" y="'+(rt.my-3)+'" width="6" height="6"/></g>';
  });
  // cards
  /* 사이드바나 위쪽 줄에서 고른 논문(RBSEL)이 있으면 캐릭터·굵은 테두리·'이어 읽을 논문' 표시가 그 논문을 따라간다 */
  var picked=typeof RBSEL!=='undefined'&&RBSEL?paperBy(RBSEL):null;
  var resumePaper=picked&&picked.state!=='done'&&!picked.tut&&(typeof visible!=='function'||visible(picked))?picked:curPaper();
  var rp=resumePaper&&resumePaper.state==='reading'?resumePaper:null;
  var lp=rp?null:resumePaper;
  S.papers.forEach(function(p){
    var ps=L.pos[p.id];if(!ps)return;var t=tagBy(p.tag);
    var cls='card st-'+readingStateKey(p.state)+(compact?' cmp':'')+(S.sel===p.id?' sel':'')+(S.linking&&S.linking.from===p.id?' src':'')+(S.linking&&S.linking.to===p.id?' tgt':'')+(matches(p)?'':' dim')+(rp&&rp.id===p.id?' go':'')+(lp&&lp.id===p.id?' last':'');
    var mark=(rp&&rp.id===p.id)?'이어 읽을 논문':((lp&&lp.id===p.id)?(p.state==='skim'?'다음에 읽을 논문':'마지막으로 읽던 논문'):'');
    var stateText=p.use?.reading_state_text||readingState(p.state).t;
    var inc=S.links.filter(function(l){return l.to===p.id});
    var why=(S.why&&inc.length)?'<div class="cwhy">↩ '+esc(inc[0].reason||'미기록/확인 필요')+(inc.length>1?' 외 '+(inc.length-1):'')+'</div>':'';
    var previewMemo=p.memo;
    if(p.tut&&previewMemo==='사용법을 익히는 빈 카드예요. 다 써 봤으면 지워도 돼요.'){
      previewMemo='사용법을 익히는 빈 카드예요.';
    }
    cardsHtml+='<div class="'+cls+'" data-id="'+esc(p.id)+'" tabindex="0" role="button" aria-label="'+esc(p.title+' · '+stateText+' · '+p.date+(mark?' · '+mark:''))+'" style="left:'+ps.x+'px;top:'+ps.y+'px;width:'+ps.w+'px;height:'+ps.h+'px;--tc:'+t.color+'">'+
      (mark?'<div class="cmk">'+mark+'</div>':'')+'<div class="ct1"><span class="tx">'+esc(p.title)+'</span></div><div class="cmemo">'+esc(previewMemo)+'</div>'+
      '<div class="cfoot"><span class="ctitle">'+sg(p.state)+' '+esc(p.title)+'</span><span class="cdt">'+p.date.slice(5)+'</span></div></div>';
  });
  var who=resumePaper;
  /* 캐릭터가 다른 카드로 옮겨 갔을 때만 깡충 뛰어 나타난다 */
  var whoMoved=who&&typeof LASTWHO!=='undefined'&&LASTWHO&&LASTWHO!==who.id;if(who)LASTWHO=who.id;
  if(who&&L.pos[who.id]){var wp=L.pos[who.id];cardsHtml+='<div class="who" data-paper-id="'+esc(who.id)+'"'+(whoMoved?' data-hop="1"':'')+' style="left:'+(wp.x+wp.w-34)+'px;top:'+(wp.y-(curChar().rows.length*2-1))+'px">'+spr(curChar().rows,2,'bob')+'</div>'}
  if(S.bubble&&(!paperBy(S.bubble)||paperBy(S.bubble).state==='done'))S.bubble=resumePaper?resumePaper.id:null;
  if(S.bubble){
    var bp=paperBy(S.bubble),bs=bp&&L.pos[bp.id];
    if(bs){
      var context=paperResumeContext(bp),whyTxt=context.reasonText,whyLab=context.reasonLabel;
      var readingMemo=lastReadingMemo(bp);
      var todoTxt=bp.todo||'';
      var legacyNext=resumePaper&&bp.id===resumePaper.id&&S.next&&S.next!==bp.todo?S.next:'';
      var BW=310,BH=172+(readingMemo?52+Math.ceil(readingMemo.length/22)*19:0)+(legacyNext?52+Math.ceil(legacyNext.length/22)*19:0)+(todoTxt?52+Math.ceil(todoTxt.length/22)*19:0)+(whyTxt?34+Math.ceil(whyTxt.length/24)*19:0),bx=Math.max(LABELW+4,Math.min(W-BW-12,bs.x-20)),below=true,by=bs.y+bs.h+16;
      if(by+BH>H&&bs.y-BH-16>AXISH){below=false;by=bs.y-BH-16-((curChar().rows.length*2)-1)}
      if(below)L.bubbleBottom=by+BH;
      var tail=Math.max(24,Math.min(BW-40,bs.x+bs.w/2-bx-7));
      var gap=S.bubbleGap,msg=gap>=864e5?(Math.floor(gap/864e5)+'일 만이에요'):(gap>=36e5?(Math.floor(gap/36e5)+'시간 만이에요'):'');
      var head=bp.state==='skim'?'다음에 읽을 논문':'다시 오셨네요'+(msg?' · '+msg:'');
      var hasPage=Number.isSafeInteger(Number(bp.page))&&Number(bp.page)>0;
      var big=bp.state==='skim'?'이 논문을 읽어볼까요?':hasPage?context.pageText:'이어서 읽어볼까요?';
      var sub=bp.state==='skim'?readingState(bp.state).t:(hasPage&&bp.total?bp.total+'쪽 중 '+bp.page+'쪽 · ':'')+readingState(bp.state).t+(hasPage?'':' · 읽은 위치를 아직 기록하지 않았어요');
      cardsHtml+='<div class="rbub'+(below?'':' up')+'" id="rbub" role="dialog" aria-label="이어 읽기 안내" style="left:'+bx+'px;top:'+by+'px;width:'+BW+'px;--tl:'+tail+'px">'+
        '<div class="h"><span>'+head+'</span><button type="button" class="x" id="rbX" aria-label="닫기">×</button></div>'+
        '<div class="m">'+esc(big)+'</div><div class="pg">'+esc(sub)+'</div>'+
        (bp.state!=='skim'&&bp.page&&bp.total?'<div class="bar"><i style="width:'+Math.max(3,Math.min(100,Math.round(bp.page/bp.total*100)))+'%"></i></div>':'')+(whyTxt?'<div class="q"><div class="k">'+whyLab+'</div><div class="t">'+esc(whyTxt)+'</div></div>':'')+(todoTxt?'<div class="nx td"><div class="k">다음 할 일</div><div class="t">'+esc(todoTxt)+'</div></div>':'')+
        (readingMemo?'<div class="q"><div class="k">마지막 메모</div><div class="t">'+esc(readingMemo)+'</div></div>':'')+
        (legacyNext?'<div class="nx td"><div class="k">이전 전체 메모 · 논문 연결 미확인</div><div class="t">'+esc(legacyNext)+'</div></div>':'')+
        '<button type="button" class="go" id="rbGo">'+(bp.state==='skim'?'읽기 시작':'이어 읽기')+'</button></div>';
    }
  }
  var canvas=$('#canvas'),scroller=$('#scroller'),overview=S.zoom==='all';
  var fullHeight=Math.max(H,fitViewport.height);
  /* 말풍선이 카드 아래로 길게 뜨면 타임라인 아래에 여백을 더해, 카드와 말풍선을 화면 가운데까지 올릴 수 있게 한다 */
  if(!overview&&S.bubble&&L.bubbleBottom)fullHeight=Math.max(fullHeight,L.bubbleBottom+160);
  L.bubbleBottom=0;
  var magnify=overview?Math.max(1,Math.min(4,S.overviewZoom||1)):1;
  L.fitScale=overview?Math.min(1,fitViewport.width/W,fitViewport.height/fullHeight):1;
  L.scale=overview?L.fitScale*magnify:1;
  if(scroller.classList)scroller.classList.toggle('overview-fit',overview);
  L.panPadding=overview?20:0;
  // Fill the canvas behind the fitted cards without changing their layout or scale.
  var gutter=overview?L.panPadding/L.scale:0;
  if(overview)fullHeight=Math.max(fullHeight,scroller.clientHeight/L.scale);
  var rightFill=overview?Math.max(0,scroller.clientWidth/L.scale-W)+gutter:0;
  canvas.style.width=(overview?Math.max(scroller.clientWidth,W*L.scale)+L.panPadding*2:W)+'px';canvas.style.height=(overview?Math.max(scroller.clientHeight,fullHeight*L.scale):fullHeight)+'px';
  var content='<div class="axis" style="width:'+W+'px">'+ax+'</div>'+bandsHtml+
    '<div class="grid" style="left:'+(-gutter)+'px;width:'+(W+gutter+rightFill)+'px;background-size:'+(7*px)+'px 100%;background-position:'+(LABELW+toMon*px+gutter)+'px 0"></div>'+todayHtml+
    '<svg id="links" class="'+(S.sel?'has-sel':'')+'" width="'+W+'" height="'+H+'">'+defs+lks+'</svg>'+cardsHtml+
    '<svg id="lbls" width="'+W+'" height="'+H+'">'+lbls+'<g id="hov"></g></svg>';
  canvas.innerHTML=overview?'<div class="overview-sheet" style="left:'+L.panPadding+'px;width:'+W+'px;height:'+fullHeight+'px;--overview-gutter:'+gutter+'px;--overview-right:'+rightFill+'px;--overview-bottom:'+(fullHeight-y)+'px;transform:scale('+L.scale+')">'+content+'</div>':content;
  if(overview){scroller.scrollLeft=magnify===1&&!lockedViewport?L.panPadding+Math.max(-L.panPadding/scroller.clientWidth,Math.min(L.panPadding/scroller.clientWidth,S.overviewPan||0))*scroller.clientWidth:oldLeft;scroller.scrollTop=oldTop;var minus=$('#overviewMinus'),plus=$('#overviewPlus');if(minus)minus.disabled=magnify<=1;if(plus)plus.disabled=magnify>=4;var bubble=$('#rbub');if(bubble){bubble.style.maxHeight=Math.max(100,H-AXISH-24)+'px';bubble.style.overflowY='auto';bubble.style.top=Math.max(AXISH+12,Math.min(parseFloat(bubble.style.top),H-bubble.offsetHeight-12))+'px'}}
  var wh=$('.who',canvas);if(wh){var showB=function(){if(S.bubble)return;var cp=paperBy(wh.dataset.paperId)||curPaper();if(!cp)return;S.bubble=cp.id;S.bubbleGap=S.prevSeen?Date.now()-S.prevSeen:0;renderAll()};wh.addEventListener('mouseenter',showB);wh.addEventListener('click',showB);}
  var bg=$('#rbGo');if(bg){bg.addEventListener('click',function(){var id=S.bubble;dismissBubble(true);openReader(id)});$('#rbX').addEventListener('click',function(){dismissBubble(true);renderAll()})}
}
/* 말풍선 밖을 누르면 닫는다. 단, 버튼·입력칸을 누른 경우에는 누르는 도중에 화면을 다시 그리면 그 클릭이 사라지므로
   버튼이 먼저 동작하게 두고, 클릭이 끝난 뒤에 닫는다 */
var BUB_PEND=false;
/* 사이드바·위쪽 줄에서 다른 논문을 고르는 버튼은 말풍선을 닫지 않는다 (고른 논문의 말풍선으로 바로 바뀜) */
document.addEventListener('mousedown',function(e){if(!(S&&S.bubble&&document.querySelector('.app')&&!e.target.closest('#rbub')&&!e.target.closest('#tour')&&!e.target.closest('[data-sr],[data-rb]')))return;
  /* 카드도 버튼처럼: 누르는 순간 말풍선을 닫으며 다시 그리면 카드가 바뀌어 클릭이 사라진다. 클릭이 끝난 뒤에 닫는다 */
  if(e.target.closest('button,a,input,select,textarea,label,summary,.card')){BUB_PEND=true;return}
  dismissBubble(true);renderAll()},true);
document.addEventListener('click',function(){if(!BUB_PEND)return;BUB_PEND=false;if(S&&S.bubble&&document.querySelector('.app')){dismissBubble(true);renderAll()}});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&S&&S.bubble&&document.querySelector('.app')&&!$('#tour')){dismissBubble(true);renderAll()}});
function dismissBubble(mark){if(mark)S.bubbleDay=todayStr();S.bubble=null}
function maybeBubble(){
  var p=curPaper();if(!p)return;
  var gap=S.prevSeen?Date.now()-S.prevSeen:0;

  S.bubble=p.id;S.bubbleGap=gap;
}
function bandList(by){
  var b=[];
  if(by){
    S.tags.forEach(function(t){if(S.filterTag==null||S.filterTag===t.id)b.push({id:t.id,name:t.name,color:t.color})});
    if(S.papers.some(function(p){return visible(p)&&!p.tag}))b.push({id:'',name:NOTAG.name,color:NOTAG.color});
    if(b.length===1&&b[0].id==='')b=[];
  }
  if(!b.length){var selected=S.filterTag!=null?tagBy(S.filterTag):null;b=[{id:'*',name:selected?selected.name:'전체',color:selected?selected.color:'#1b1b1f'}]}
  return b;
}
function lblSvg(mx,my,txt){
  var lw=Math.min(320,txt.length*12+22);
  return '<g class="lbl"><rect x="'+(mx-lw/2)+'" y="'+(my-27)+'" width="'+lw+'" height="22" rx="8"/><text x="'+mx+'" y="'+(my-11)+'" text-anchor="middle">'+esc(txt)+'</text></g>';
}
/* 연결 이유 말풍선: 앱 공통 툴팁처럼 글자 길이에 맞춰 자연스럽게 줄을 바꾸는 상자 */
function lkTipShow(g,ev){
  var t=document.getElementById('lkTip');
  if(!t){t=document.createElement('div');t.id='lkTip';t.className='lk-tip';t.setAttribute('role','tooltip');document.body.appendChild(t)}
  /* 마우스를 올린 자리 바로 위에 띄운다 (긴 선은 가운데 점이 화면 밖일 수 있어서) */
  var r=ev&&typeof ev.clientX==='number'?{left:ev.clientX,top:ev.clientY,bottom:ev.clientY,width:0}:g.getBoundingClientRect();
  t.textContent=g.dataset.t||'연결';t.hidden=false;t.classList.remove('below');
  var w=t.offsetWidth,h=t.offsetHeight,left=Math.round(Math.min(Math.max(8,r.left+r.width/2-w/2),window.innerWidth-w-8)),top=Math.round(r.top-h-10);
  if(top<8){top=Math.round(r.bottom+10);t.classList.add('below')}
  t.style.left=left+'px';t.style.top=top+'px';
}
function lkTipHide(){var t=document.getElementById('lkTip');if(t)t.hidden=true}
if(typeof window!=='undefined'&&window.addEventListener)['scroll','mousedown','keydown','blur'].forEach(function(ev){window.addEventListener(ev,lkTipHide,true)});
function wireScroller(){
  var sc=$('#scroller');
  sc.addEventListener('wheel',function(e){
    if(S.view!=='card')return;
    if(S.zoom==='all'){
      if(e.ctrlKey){e.preventDefault();zoomOverviewAt(Math.exp(-e.deltaY*.01),e.clientX,e.clientY)}
      return;
    }
    if(e.ctrlKey)return;
    var horizontal=e.deltaX||(e.shiftKey?e.deltaY:0);
    // At a hard edge the browser may emit a wheel event without a scroll event.
    if(horizontal>0&&sc.scrollWidth-sc.clientWidth-sc.scrollLeft<=1)extendTimelineRange(sc,1);
    if(horizontal<0&&sc.scrollLeft<=1)extendTimelineRange(sc,-1);
  },{passive:false});
  sc.addEventListener('click',function(e){
    if(e.target.closest('#rbub'))return;
    var c=e.target.closest('.card');
    if(c){onPick(c.dataset.id);return}
    if(e.target.closest('.axis')||e.target.closest('.blabel')||e.target.closest('.lk'))return;
    if(S.linking)return;
    if(S.sel||S.panel==='add')closeDetailPanel();
  });
  sc.addEventListener('dblclick',function(e){
    if(e.target.closest('.card')||e.target.closest('.blabel')||e.target.closest('.axis')||e.target.closest('#undatedPapers'))return;
    var r=$('#canvas').getBoundingClientRect();var x=(e.clientX-r.left-(L.panPadding||0))/(L.scale||1),y=(e.clientY-r.top)/(L.scale||1);
    if(x<LABELW)return;
    if(!S.papers.length){openAdd(null);return}
    var day=Math.round(L.a+(x-LABELW)/L.px);
    var bi=L.bandInfo.filter(function(b){return y>=b.y&&y<b.y+b.h})[0];
    openAdd({date:dstr(day),tag:(bi&&bi.band.id!=='*')?bi.band.id:null});
  });
  sc.addEventListener('mouseover',function(e){
    var g=e.target.closest&&e.target.closest('.lk');var h=$('#hov');if(!h)return;
    h.innerHTML='';
    if(g)lkTipShow(g,e);else lkTipHide();
  });
  sc.addEventListener('keydown',function(e){
    var c=e.target.closest&&e.target.closest('.card');
    if(c&&(e.key==='Enter'||e.key===' ')){e.preventDefault();var id=c.dataset.id;onPick(id);var n=$('.card[data-id="'+id+'"]');if(n)n.focus({preventScroll:true})}
  });
  var tip=document.createElement('div');tip.id='tip';tip.hidden=true;document.body.appendChild(tip);
  var sup=null;
  function hideTip(){tip.hidden=true}
  function showTip(card){
    var p=paperBy(card.dataset.id);if(!p){return}
    var inc=S.links.filter(function(l){return l.to===p.id}),out=S.links.filter(function(l){return l.from===p.id});
    var h='<div class="tt">'+esc(p.title)+'</div><div class="ts">'+sg(p.state)+' '+esc(p.use?.reading_state_text||readingState(p.state).t)+' · '+esc(p.date||'날짜 미기록')+'</div><div class="tm">'+esc(p.memo)+'</div>';
    h+='<div class="tc">누르면 옆에 자세히 열려요</div>';
    tip.innerHTML=h;tip.hidden=false;
    var r=card.getBoundingClientRect(),tw=tip.offsetWidth,th=tip.offsetHeight;
    var x=Math.min(Math.max(8,r.left),window.innerWidth-tw-8),y=r.bottom+8;
    if(y+th>window.innerHeight-8)y=Math.max(8,r.top-th-8);
    tip.style.left=x+'px';tip.style.top=y+'px';
  }
  sc.addEventListener('mouseover',function(e){var c=e.target.closest&&e.target.closest('.card');if(c){if(c.dataset.id===sup)return;sup=null;showTip(c)}});
  sc.addEventListener('mouseout',function(e){var c=e.target.closest&&e.target.closest('.card');if(c&&!c.contains(e.relatedTarget)){hideTip();if(c.dataset.id===sup)sup=null}});
  sc.addEventListener('focusin',function(e){var c=e.target.closest&&e.target.closest('.card');if(c&&c.dataset.id!==sup)showTip(c)});
  sc.addEventListener('focusout',hideTip);
  sc.addEventListener('click',function(e){var c=e.target.closest&&e.target.closest('.card');sup=c?c.dataset.id:null;hideTip()});
  sc.addEventListener('scroll',hideTip);
  var raf=0,previousLeft=sc.scrollLeft;
  sc.addEventListener('scroll',function(){
    if(raf)return;
    raf=requestAnimationFrame(function(){
      raf=0;
      if(!sc.isConnected)return;
      var skipGrowth=sc.scrollLeft===L.skipRangeGrowthAt;
      L.skipRangeGrowthAt=null;
      if(skipGrowth||!extendTimelineRange(sc,Math.sign(sc.scrollLeft-previousLeft)))updateMinimapWin();
      previousLeft=sc.scrollLeft;
    });
  });
  window.addEventListener('resize',function(){
    if(S.view!=='card'||S.zoom!=='all'||!sc.isConnected||!sc.clientWidth)return;
    if(sc.hidden || (S.papers.some(visible) && !S.papers.some(p=>p.date&&visible(p))))return;
    renderCards();updateMinimapWin();
  });
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&$('#panel')){if(S.linking){S.linking=null;renderAll()}else if(S.panel!=='none'){closeDetailPanel()}}
  });
}
function minimapRange(){
  if(S.zoom==='all'&&L.b>L.a){var sc=$('#scroller'),half=(L.b-L.a)*(L.panPadding||0)/((sc&&sc.clientWidth)||1);return [L.a-half,L.b+half]}
  var days=S.papers.filter(p=>p.date&&visible(p)).map(function(p){return dnum(p.date)});days.push(dnum(todayStr()));
  var a=Math.min.apply(null,days)-14,b=Math.max.apply(null,days)+14;
  if(b-a<60){var mid=(a+b)/2;a=Math.floor(mid-30);b=Math.ceil(mid+30)}
  return [a,b];
}
function renderMinimap(){
  var mm=$('#mm'),r=minimapRange(),a=r[0],b=r[1],h='';
  S.papers.filter(p=>p.date&&visible(p)).forEach(function(p){
    var i=Math.max(0,S.tags.findIndex(function(t){return t.id===p.tag}));
    h+='<i class="mmd" style="left:'+((dnum(p.date)-a)/(b-a)*100)+'%;top:'+(6+(i%3)*8)+'px"></i>';
  });
  h+='<div class="mmwin" id="mmwin"></div>';mm.innerHTML=h;updateMinimapWin();
}
function pinOverviewHeaders(){
  if(S.zoom!=='all')return;
  var sc=$('#scroller'),sheet=$('.overview-sheet');if(!sc||!sheet)return;
  var scale=L.scale||1,axis=$('.axis',sheet),corner=$('.acorner',sheet);sheet.style.setProperty('--overview-scale',scale);
  if(axis){axis.style.top=(sc.scrollTop/scale)+'px';axis.style.height=(AXISH/scale)+'px'}
  if(corner){corner.style.left=((sc.scrollLeft-(L.panPadding||0))/scale)+'px';corner.style.width=(LABELW/scale)+'px';corner.style.height=(AXISH/scale)+'px'}
  $$('.blabel',sheet).forEach(function(label){label.style.left=((sc.scrollLeft-(L.panPadding||0))/scale)+'px';label.style.width=(LABELW/scale)+'px';label.style.fontSize=(12/scale)+'px';label.style.padding=(14/scale)+'px';label.style.gap=(8/scale)+'px';var dot=$('i',label);if(dot){dot.style.width=(7/scale)+'px';dot.style.height=(7/scale)+'px';dot.style.marginTop=(5/scale)+'px'}});
  $$('.mo',sheet).forEach(function(n){n.style.fontSize=(12/scale)+'px';n.style.top=(4/scale)+'px';n.style.height=(22/scale)+'px'});
  $$('.tk',sheet).forEach(function(n){n.style.fontSize=(11/scale)+'px';n.style.bottom=(6/scale)+'px';n.style.height=(18/scale)+'px';n.style.paddingLeft=(5/scale)+'px'});
  $$('.tdlab',sheet).forEach(function(n){n.style.fontSize=(10/scale)+'px';n.style.top=(28/scale)+'px'});
}
function updateVisibleMonth(){
  var el=$('#timelineMonth'),sc=$('#scroller');if(!el||!sc||S.view!=='card')return;
  var scale=L.scale||1,day=S.zoom==='all'&&(S.overviewZoom||1)>1.001?L.a+Math.max(0,(sc.scrollLeft+LABELW-(L.panPadding||0))/(L.scale||1)-LABELW)/L.px:S.zoom==='all'?L.a+(sc.scrollLeft-(L.panPadding||0))/sc.clientWidth*(L.b-L.a):L.a+Math.max(0,(sc.scrollLeft+LABELW)/scale-LABELW)/L.px;
  var date=new Date(Math.floor(day)*864e5);
  el.textContent=date.getUTCFullYear()+'.'+String(date.getUTCMonth()+1).padStart(2,'0');
  if(typeof $$==='function'&&el.getBoundingClientRect){
    var pinned=el.getBoundingClientRect();
    var previousRight=pinned.right+10;
    $$('.mo',$('#canvas')).forEach(function(month){
      month.style.transform='';month.style.visibility='';
      var r=month.getBoundingClientRect();
      if(r.right>pinned.left&&r.left<pinned.right){
        if(month.textContent===el.textContent)month.style.visibility='hidden';
        else month.style.transform='translateX('+((pinned.right+10-r.left)/scale)+'px)';
      }
      if(S.zoom==='all'&&month.style.visibility!=='hidden'){var placed=month.getBoundingClientRect();if(placed.left<previousRight)month.style.visibility='hidden';else previousRight=placed.right+12}
    });
  }
}
function updateMinimapWin(){
  updateVisibleMonth();
  pinOverviewHeaders();
  var sc=$('#scroller'),w=$('#mmwin');if(!sc||!w||S.view!=='card')return;
  var range=minimapRange(),a=range[0],b=range[1],px=L.px;
  var zoomed=S.zoom==='all'&&(S.overviewZoom||1)>1.001;
  var s=zoomed?L.a+(sc.scrollLeft-(L.panPadding||0))/((L.scale||1)*px):S.zoom==='all'?L.a+(sc.scrollLeft-(L.panPadding||0))/sc.clientWidth*(L.b-L.a):L.a+sc.scrollLeft/((L.scale||1)*px),e=zoomed?s+(sc.clientWidth-LABELW)/((L.scale||1)*px):S.zoom==='all'?s+(L.b-L.a):L.a+(sc.scrollLeft+sc.clientWidth-LABELW)/((L.scale||1)*px);
  if(S.zoom==='all')S.overviewPan=(sc.scrollLeft-(L.panPadding||0))/sc.clientWidth;
  var center=Math.round((s+e)/2);
  var mm=$('#mm');mm.setAttribute('aria-valuemin',a);mm.setAttribute('aria-valuemax',b);mm.setAttribute('aria-valuenow',Math.max(Math.ceil(a),Math.min(Math.floor(b),center)));mm.setAttribute('aria-valuetext',dstr(center));
  var left=Math.max(0,Math.min(98,(s-a)/(b-a)*100)),right=Math.max(left+2,Math.min(100,(e-a)/(b-a)*100));
  w.style.left=left+'%';w.style.width=(right-left)+'%';
  $('#rng').textContent=dstr(Math.floor(s))+' → '+dstr(Math.floor(e));
}
function wireMinimap(){
  var mm=$('#mm'),dragging=false;
  function go(e){
    var r=mm.getBoundingClientRect();var f=Math.min(1,Math.max(0,(e.clientX-r.left)/r.width));
    var range=minimapRange();scrollToDay(range[0]+f*(range[1]-range[0]));
    L.skipRangeGrowthAt=$('#scroller').scrollLeft;
  }
  mm.addEventListener('pointerdown',function(e){dragging=true;mm.setPointerCapture(e.pointerId);go(e)});
  mm.addEventListener('pointermove',function(e){if(dragging)go(e)});
  mm.addEventListener('pointerup',function(){dragging=false});
  mm.addEventListener('pointercancel',function(){dragging=false});
  mm.addEventListener('lostpointercapture',function(){dragging=false});
}
/* 창 크기가 바뀌면 태그 줄 높이를 다시 맞춘다 */
if(typeof window!=='undefined'&&window.addEventListener){var TLFIT=0;window.addEventListener('resize',function(){clearTimeout(TLFIT);TLFIT=setTimeout(function(){if(typeof S!=='undefined'&&S&&S.view==='card'&&!S.reader&&document.getElementById('scroller')&&typeof renderCards==='function')renderCards()},150)})}
