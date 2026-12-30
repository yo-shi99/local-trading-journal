// Read-only BTC chart: one saved series at a time; no sync, writes or remote chart service.
const MARKET_CHART_INTERVALS = [1,5,15,30,60,240];
const MARKET_CHART_SERIES = ['grvt-trade','grvt-mark','binance-spot','binance-futures'];
const MARKET_CHART_LABELS = {0:'未取得',1:'正常',2:'取引ゼロ',3:'応答になし',4:'提供範囲外',5:'検証失敗'};
const MARKET_CHART_COLORS = {En:'#60a5fa',Ad:'#22d3ee',Tp:'#4ade80',Sl:'#f87171',Ex:'#facc15'};
const MARKET_CHART_MIN = 12, MARKET_CHART_MAX = 160;
const MARKET_CHART_FIRST = 80;

function marketChartTradePlan(trade, offset, now) {
  if (tradeSymbolKey(trade) !== 'crypto:BTC' || !isCryptoTrade(trade)) throw new Error('BTCの暗号資産Tradeを選択してください。');
  const resolved = getResolvedTradeState(trade,true);
  if (!resolved.isValid) throw new Error('Invalid Tradeのため、約定・保有期間を表示できません。');
  const journal=trade.cryptoJournal;
  const events=Array.isArray(trade.events) ? trade.events.filter(e=>Object.hasOwn(PINE_MARKERS,e?.type)) : [];
  const initial=events.filter(e=>e.type==='Entry').sort((a,b)=>
    (marketWallTime(a.datetime,offset) ?? Infinity)-(marketWallTime(b.datetime,offset) ?? Infinity))[0];
  const fallback={type:'Entry',datetime:journal.entryAt,price:journal.entryPrice,quantity:journal.positionSize,registration:'旧Entry'};
  const fills=initial?events.slice():[fallback,...events];
  if (resolved.source==='summary' && !events.some(e=>e.type==='Final Exit'))
    fills.push({type:'Final Exit',datetime:trade.finalSummary.datetime,price:trade.finalSummary.price,registration:'Final Summary（登録価格）'});
  else if(resolved.source==='legacy' && journal.exitAt)
    fills.push({type:'Final Exit',datetime:journal.exitAt,price:journal.exitPrice,registration:'旧Exit'});
  const direction=['Long','Short'].includes(journal.direction)?journal.direction:trade.side==='long'?'Long':trade.side==='short'?'Short':'';
  const start=marketWallTime((initial||fallback).datetime,offset);
  if(start===null || start<0 || start>now) throw new Error('初回Entry日時を確認してください。');
  const closing=resolved.status==='Open'?now:marketWallTime(resolved.lastExitDatetime,offset);
  const end=closing!==null && closing>=start && closing<=now ? closing:null;
  const markers=fills.map((e,index)=>{
    const time=marketWallTime(e.datetime,offset), opening=e.type==='Entry'||e.type==='Add Entry';
    return {index,time,price:Number.isFinite(e.price)&&e.price>0?e.price:null,
      label:PINE_MARKERS[e.type],type:e.type,registration:e.registration||'',side:!direction?'Unknown':(direction==='Long')===opening?'Buy':'Sell'};
  }).sort((a,b)=>(a.time??Infinity)-(b.time??Infinity)||a.index-b.index);
  const averages=[];
  if(end!==null) {
    const timeline=resolved.positionTimeline;
    if(timeline?.length) {
      for(let i=0;i<timeline.length;i++) {
        const point=timeline[i], from=marketWallTime(point.datetime,offset),
          to=i+1<timeline.length?marketWallTime(timeline[i+1].datetime,offset):end;
        if(from===null||to===null||from>end||to<=from||point.remainingQuantity<=0||!Number.isFinite(point.averageEntryPrice)||point.averageEntryPrice<=0)continue;
        const left=Math.max(start,from),right=Math.min(end,to);
        if(right<=left)continue;
        const last=averages.at(-1);
        if(last&&last.to===left&&last.price===point.averageEntryPrice)last.to=right;
        else averages.push({from:left,to:right,price:point.averageEntryPrice});
      }
    } else if(resolved.source==='legacy'&&Number.isFinite(resolved.averageEntryPrice)&&resolved.averageEntryPrice>0&&start<end)
      averages.push({from:start,to:end,price:resolved.averageEntryPrice});
  }
  return {start,end,status:resolved.status,result:resolved.result,direction,markers,averages,symbol:trade.symbol,offset};
}

function marketChartWindow(center, minutes, count, now) {
  if(!MARKET_CHART_INTERVALS.includes(minutes)||!Number.isSafeInteger(count)||count<MARKET_CHART_MIN||count>MARKET_CHART_MAX||
     !Number.isFinite(center)||!Number.isFinite(now))throw new RangeError('表示範囲が不正です');
  const step=minutes*MARKET_MINUTE, last=marketFloor(now,step);
  const to=Math.min(last,Math.max(count*step,marketFloor(center,step)+Math.ceil(count/2)*step));
  const from=Math.max(0,to-count*step);
  return {from,to,step};
}

async function marketChartRead(id,range,isCurrent=()=>true){
  if(!MARKET_CHART_SERIES.includes(id)||!Number.isSafeInteger(range.from)||!Number.isSafeInteger(range.to)||
     range.from<0||range.to<range.from||!MARKET_CHART_INTERVALS.includes(range.step/MARKET_MINUTE)||
     range.from%range.step||range.to%range.step||(range.to-range.from)/range.step>MARKET_CHART_MAX)throw new RangeError('表示範囲が不正です');
  const {from,to,step}=range, size=(to-from)/step, hasVolume=MARKET_SERIES[id].fields.includes('volumeBase');
  const bars=Array.from({length:size},(_,i)=>({time:from+i*step,counts:[0,0,0,0,0,0],seen:0,open:null,high:null,low:null,close:null,volume:hasVolume?0:null}));
  if(size)for await(const chunk of marketReadRange(id,from,to)){
    if(!isCurrent())return null;
    if(chunk.series!==id||chunk.interval!==MARKET_MINUTE)throw new Error('保存系列の形式が不正です');
    const indexes=['open','high','low','close','volumeBase'].map(k=>chunk.fields.indexOf(k));
    for(let i=0;i<chunk.status.length;i++){
      const time=chunk.start+i*chunk.interval,bar=bars[Math.floor((time-from)/step)];
      if(!bar)continue;
      bar.seen++;
      let status=chunk.status[i],values=indexes.map(idx=>idx<0?null:chunk.columns[idx]?.[i]);
      const [o,h,l,c,v]=values;
      if(marketHasValue(status)){
        const noPrice=id==='grvt-trade'&&status===MARKET_STATUS.zero&&o===0&&h===0&&l===0&&c===0;
        const validPrice=[o,h,l,c].every(n=>Number.isFinite(n)&&n>0)&&l<=o&&l<=c&&h>=o&&h>=c;
        if((!noPrice&&!validPrice)||(hasVolume&&(!Number.isFinite(v)||v<0||(status===MARKET_STATUS.zero&&v!==0))))status=MARKET_STATUS.invalid;
        else{
          if(!noPrice){bar.open??=o;bar.high=bar.high===null?h:Math.max(bar.high,h);bar.low=bar.low===null?l:Math.min(bar.low,l);bar.close=c;}
          if(hasVolume)bar.volume+=v;
        }
      }
      if(!Object.hasOwn(MARKET_CHART_LABELS,status))status=MARKET_STATUS.invalid;
      bar.counts[status]++;
    }
  }
  for(const bar of bars){
    bar.counts[MARKET_STATUS.pending]+=Math.max(0,step/MARKET_MINUTE-bar.seen);
    bar.complete=bar.seen<=step/MARKET_MINUTE&&bar.counts[1]+bar.counts[2]===step/MARKET_MINUTE;
    if(!bar.complete||bar.open===null)bar.open=bar.high=bar.low=bar.close=null;
    if(!bar.complete||!Number.isFinite(bar.volume))bar.volume=null;
  }
  return {bars,hasVolume};
}
function marketChartDate(time,zone,withSeconds=false){
  if(!Number.isFinite(time))return '—';
  return new Intl.DateTimeFormat('ja-JP',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',...(withSeconds?{second:'2-digit'}:{}),hourCycle:'h23'}).format(time);
}
function marketChartNumber(n){return Number.isFinite(n)?String(n):'—';}
function marketChartRegisteredPrice(n,symbol){return '登録価格 '+marketChartNumber(n)+'（保存銘柄 '+String(symbol??'—')+'）';}
function marketChartOffsetText(n){return (n<0?'−':'+')+String(Math.floor(Math.abs(n)/60)).padStart(2,'0')+':'+String(Math.abs(n)%60).padStart(2,'0');}
function marketChartBarFor(marker,range,bars){
  if(marker.time===null||marker.price===null)return null;
  const bar=bars[Math.floor((marker.time-range.from)/range.step)];
  return bar?.open!=null?bar:null;
}

// Aligned time window for a pan/pinch without reading data.
function marketChartGestureWindow(range,startFraction,endFraction,scale,now){
  const {from,to,step}=range,span=to-from;
  const count=Math.max(MARKET_CHART_MIN,Math.min(MARKET_CHART_MAX,Math.round(span/step/scale)));
  const center=from+startFraction*span-endFraction*count*step+count*step/2;
  const alignedCenter=Math.round((center-count%2*step/2)/step)*step+count%2*step/2;
  const target=marketChartWindow(alignedCenter,step/MARKET_MINUTE,count,now);
  return {...target,count,center:target.from+(target.to-target.from)/2};
}
function marketChartShortNumber(n,precision=4){
  if(!Number.isFinite(n))return '—';
  for(const [size,suffix] of [[1e12,'T'],[1e9,'B'],[1e6,'M'],[1e3,'k']]){
    if(Math.abs(n)>=size)return Number((n/size).toPrecision(precision))+suffix;
  }
  return String(Number(n.toPrecision(Math.max(5,precision))));
}
// A narrow range must not collapse different ticks into the same abbreviated label.
function marketChartAxisLabels(values){
  for(let precision=4;precision<=14;precision++){
    const labels=values.map(n=>marketChartShortNumber(n,precision));
    if(new Set(labels).size===new Set(values).size)return labels;
  }
  return values.map(marketChartNumber);
}
// Give all plots the same wider axis gutter only when unusual precision requires it.
function marketChartAxisRight(width,priceTicks,flow){
  const labels=marketChartAxisLabels(priceTicks);
  for(const id of MARKET_FLOW_IDS){
    const vals=flow?.[id]?.bars?.map(b=>b.value).filter(Number.isFinite)||[];
    if(vals.length)labels.push(...marketChartAxisLabels([Math.max(...vals),Math.min(...vals)]));
  }
  return width-Math.min(width-100,Math.max(62,...labels.map(label=>label.length*7+10)));
}
// The normal 10px numeric font fits the allocated gutter. At very narrow
// widths only, constrain an exceptional precision label rather than clip it.
function marketChartAxisText(label,exact,x,y,width){
  const available=width-x-2;
  return `<text data-chart-axis-label="" x="${x}" y="${y}"${label.length*7>available?' textLength="'+available+'" lengthAdjust="spacingAndGlyphs"':''}>${escHtml(label)}<title>${marketChartNumber(exact)}</title></text>`;
}
function marketChartSummary(counts,unit){
  return counts.map((n,i)=>n&&i!==1&&i!==2?MARKET_CHART_LABELS[i]+' '+n+unit:null).filter(Boolean).join(' / ');
}
let marketChartView=null;
const marketChartDialog=document.createElement('dialog');
marketChartDialog.id='market-chart-dialog';
marketChartDialog.setAttribute('aria-labelledby','market-chart-title');
marketChartDialog.innerHTML=`<header class="market-chart-header"><h2 id="market-chart-title">BTC 市場チャート</h2><button type="button" id="market-chart-close">閉じる</button></header>
  <div class="market-chart-primary"><label><span>価格系列</span><select id="market-chart-series">${MARKET_CHART_SERIES.map(id=>'<option value="'+id+'">'+MARKET_SERIES[id].label+'</option>').join('')}</select></label>
    <label><span>時間足</span><select id="market-chart-interval">${MARKET_CHART_INTERVALS.map(n=>'<option value="'+n+'"'+(n===15?' selected':'')+'>'+(n<60?n+'m':n/60+'H')+'</option>').join('')}</select></label>
    <button type="button" id="market-chart-detail-toggle" aria-expanded="false" aria-controls="market-chart-details">詳細・操作</button><label><span>CVD累積起点</span><select id="market-chart-anchor"><option value="view">画面左端</option><option value="daily">Daily UTC 0時</option><option value="weekly">Weekly UTC 月曜</option><option value="first">最古読込</option></select></label>
    <label><span>CVD単位</span><select id="market-chart-cvd-unit"><option>USDT</option><option>BTC</option></select></label>
    <label><span>OI単位</span><select id="market-chart-oi-unit"><option>BTC</option><option>USDT</option></select></label>
  </div>
<div class="market-chart-strip"><span id="market-chart-range"></span><span id="market-chart-gesture-note"></span></div>
<section class="market-chart-panel"><div class="market-chart-panel-title"><h3>価格・出来高</h3><span id="market-chart-price-value" class="market-chart-value"></span></div><div id="market-chart-price-short" class="market-chart-short" role="status"></div><div id="market-chart-plot"></div></section>
${MARKET_FLOW_IDS.map((id,i)=>'<section class="market-chart-panel market-flow-panel" id="market-chart-'+id+'"><div class="market-chart-panel-title"><h3>'+['Binance 先物 CVD','Binance 現物 CVD','Binance OI'][i]+'</h3><span class="market-chart-value"></span></div><div class="market-chart-short" role="status"></div><div class="market-flow-plot"></div></section>').join('')}
<div id="market-chart-time-axis"></div><div id="market-chart-selected-time" class="market-chart-short"></div>
<section id="market-chart-details" hidden><p id="market-chart-description"></p><div class="market-chart-controls"><label>表示時刻<select id="market-chart-zone"><option value="Asia/Tokyo">JST</option><option value="UTC">UTC</option></select></label><label>チャート表示<select id="market-chart-density"><option value="compact">コンパクト</option><option value="standard">標準</option></select></label></div><div class="market-chart-controls market-chart-jump"><label>表示位置（表示時刻）<input type="datetime-local" id="market-chart-date"></label><button type="button" id="market-chart-go">移動</button><button type="button" id="market-chart-entry">Entryへ</button><button type="button" id="market-chart-exit">Exit / 現在へ</button></div>
  <div class="market-chart-controls market-chart-navigation"><button type="button" id="market-chart-prev" aria-label="過去に移動">←</button><button type="button" id="market-chart-next" aria-label="未来に移動">→</button><button type="button" id="market-chart-zoom-out" aria-label="縮小">−</button><button type="button" id="market-chart-zoom-in" aria-label="拡大">＋</button><button type="button" id="market-chart-refresh">再読込</button></div>
  <p id="market-chart-status" role="status" aria-live="polite"></p>
  <div class="market-flow-toggles">${MARKET_FLOW_IDS.map((id,i)=>'<label><input type="checkbox" id="market-chart-show-'+id+'" checked>'+['先物 CVD','現物 CVD','OI'][i]+'</label>').join('')}</div>
  ${MARKET_FLOW_IDS.map(id=>'<p id="market-chart-status-'+id+'" class="market-flow-status"></p>').join('')}<p id="market-chart-selection" aria-live="polite"></p>
  <p class="market-chart-note">市場価格はUSDT・出来高はBTC。登録価格は保存銘柄の数値のまま同じ軸に表示し、通貨・取引所間の換算や補正をしません。横ドラッグで移動、2本指で時間軸を拡大・縮小、タップで時刻選択。欠損を含む足は描画しません。</p>
  <div class="market-chart-legend">青/緑/赤/灰：保有中/Win/Loss/BE、橙：平均建値。En：Entry・Ad：追加・Tp：部分利確・Sl：部分損切り・Ex：全決済/登録Exit</div>
  <section><h3>約定・登録価格</h3><p id="market-chart-fill-summary"></p><ol id="market-chart-fills"></ol></section><button type="button" id="market-chart-detail-close">チャートへ戻る</button></section>`;
document.body.append(marketChartDialog);
const marketChartElement=id=>document.getElementById('market-chart-'+id);
marketChartDialog.addEventListener('keydown',()=>marketChartDialog.classList.add('market-chart-keyboard'),true);
marketChartDialog.addEventListener('pointerdown',e=>{marketChartDialog.classList.remove('market-chart-keyboard');const g=marketChartView?.gesture;if(g&&!e.target.closest('#market-chart-plot svg,.market-flow-plot svg')){g.mode='cancelled';marketChartClearPreview(g);}},true);

async function openMarketChart(trade){
  if(marketChartDialog.open)return;
  // Read persisted offset rather than the sync module's not-yet-loaded default.
  const view={trade,request:0,minutes:15,count:MARKET_CHART_FIRST,series:MARKET_CHART_SERIES[0],zone:'Asia/Tokyo',result:null,plan:null,now:Date.now(),anchor:'view',cvdUnit:'USDT',oiUnit:'BTC',firstLoaded:null,visible:Object.fromEntries(MARKET_FLOW_IDS.map(id=>[id,true])),selectedTime:null,selectedMarker:null,compact:true,gesture:null};
  marketChartView=view;
  marketChartDetails(false);marketChartElement('density').value='compact';marketChartElement('range').textContent='';
  marketChartElement('anchor').value=view.anchor;marketChartElement('cvd-unit').value=view.cvdUnit;marketChartElement('oi-unit').value=view.oiUnit;
  for(const id of MARKET_FLOW_IDS){marketChartElement('show-'+id).checked=true;marketChartElement(id).hidden=false;}
  marketChartElement('series').value=view.series; marketChartElement('interval').value='15';marketChartElement('zone').value=view.zone;
  marketChartElement('description').textContent='保存済み市場データのみを表示します。';
  marketChartElement('status').textContent='読み込み中…';marketChartElement('plot').replaceChildren();marketChartElement('time-axis').replaceChildren();marketChartElement('selected-time').textContent='';marketChartElement('price-value').textContent='—';marketChartElement('price-short').textContent='読み込み中…';
  for(const id of MARKET_FLOW_IDS){const p=marketChartElement(id);p.querySelector('.market-flow-plot').replaceChildren();marketChartElement('status-'+id).textContent='読み込み中…';p.querySelector('.market-chart-short').textContent='読み込み中…';p.querySelector('.market-chart-value').textContent='—';}
  marketChartElement('fills').replaceChildren();marketChartElement('fill-summary').textContent='';marketChartElement('selection').textContent='';
  marketChartElement('date').value='';
  marketChartDialog.showModal();
  try{
    const offset=(await marketSetting('offset'))??540;
    if(marketChartView!==view||!marketChartDialog.open)return;
    if(!Number.isInteger(offset)||Math.abs(offset)>840)throw new Error('市場データ管理のUTCオフセットを確認してください。');
    view.plan=marketChartTradePlan(trade,offset,view.now);
    view.center=view.plan.start;
    const span=view.plan.end===null?0:view.plan.end-view.plan.start;
    if(span>0&&span<= (MARKET_CHART_MAX-16)*view.minutes*MARKET_MINUTE){
      view.count=Math.min(MARKET_CHART_MAX,Math.max(MARKET_CHART_FIRST,Math.ceil(span/(view.minutes*MARKET_MINUTE))+16));
      view.center=view.plan.start+span/2;
    }
    marketChartElement('description').textContent=view.plan.symbol+' · '+(view.plan.direction||'方向不明')+' · 保存日時 UTC'+marketChartOffsetText(offset)+
      ' · '+(view.plan.end===null?'保有期間不明':view.plan.status==='Open'?'保有中':'Closed');
    await refreshMarketChart();
  }catch(error){if(marketChartView===view&&marketChartDialog.open)marketChartElement('status').textContent=marketChartElement('price-short').textContent=error.message||'チャート表示に失敗しました。';}
}
function closeMarketChart(){
  marketChartCancelGesture(marketChartView);marketChartView=null;
  if(marketChartDialog.open)marketChartDialog.close();
}
marketChartDialog.addEventListener('close',()=>{if(!marketChartDialog.open){marketChartCancelGesture(marketChartView);marketChartView=null;}});
marketChartDialog.addEventListener('cancel',event=>{event.preventDefault();closeMarketChart();});
marketChartElement('close').onclick=closeMarketChart;

async function refreshMarketChart(){
  const view=marketChartView;
  if(!view?.plan||!marketChartDialog.open)return;
  marketChartCancelGesture(view);
  const request=++view.request;
  const current=()=>marketChartView===view&&marketChartDialog.open&&view.request===request;
  view.now=Date.now();
  if(view.plan.status==='Open')view.plan=marketChartTradePlan(view.trade,view.plan.offset,view.now);
  const range=marketChartWindow(view.center,view.minutes,view.count,view.now);
  view.center=range.from+(range.to-range.from)/2;
  view.result=null;
  marketChartElement('plot').replaceChildren();marketChartElement('time-axis').replaceChildren();marketChartElement('selected-time').textContent='';marketChartElement('price-value').textContent='—';marketChartElement('price-short').textContent='読み込み中…';
  for(const id of MARKET_FLOW_IDS){const p=marketChartElement(id);p.querySelector('.market-flow-plot').replaceChildren();marketChartElement('status-'+id).textContent='読み込み中…';p.querySelector('.market-chart-short').textContent='読み込み中…';p.querySelector('.market-chart-value').textContent='—';}marketChartElement('fills').replaceChildren();
  marketChartElement('fill-summary').textContent='';marketChartElement('selection').textContent='';
  marketChartElement('status').textContent='保存済みデータを読み込み中…';
  const zoneOffset=view.zone==='Asia/Tokyo'?9*60*MARKET_MINUTE:0;
  marketChartElement('date').value=new Date(view.center+zoneOffset).toISOString().slice(0,16);
  marketChartElement('zoom-in').disabled=view.count<=MARKET_CHART_MIN;
  marketChartElement('zoom-out').disabled=view.count>=MARKET_CHART_MAX;
  try{
    const [result,flow]=await Promise.all([
      marketChartRead(view.series,range,current).catch(error=>({bars:marketFlowBars(range).map(b=>({...b,open:null,close:null,high:null,low:null,volume:null,complete:false})),hasVolume:false,error:error.message||'読み取れません'})),
      marketFlowRead(view,range,current)
    ]);
    if(!current()||!result)return;
    view.result={...result,range,flow};
    renderMarketChart(view);
  }catch(error){if(current())marketChartElement('price-short').textContent=marketChartElement('status').textContent='市場データを表示できません：'+(error.message||'読み取り失敗');}
}

function renderMarketChart(view){
  if(!view.result||!view.plan)return;
  const {bars,range,hasVolume}=view.result,{from,to,step}=range,plan=view.plan;
  const counts=bars.reduce((sum,b)=>sum.map((n,i)=>n+b.counts[i]),[0,0,0,0,0,0]);
  marketChartElement('status').textContent=(view.result.error?'価格読取失敗：'+view.result.error+'\n':'')+marketChartDate(from,view.zone)+' ～ '+marketChartDate(to,view.zone)+'（終了時刻は含まない・確定足のみ）\n'+
    counts.map((n,i)=>n?MARKET_CHART_LABELS[i]+' '+n+'分':null).filter(Boolean).join(' / ')+
    (bars.some(b=>b.open!==null)?'':' / 表示可能な価格足なし')+(hasVolume?'':' / マーク価格は出来高非対応');
  marketChartElement('range').textContent=marketChartDate(from,view.zone).slice(5)+' ～ '+marketChartDate(to,view.zone).slice(5)+' '+(view.zone==='UTC'?'UTC':'JST');
  marketChartElement('price-short').textContent=[view.result.error?'価格読取失敗':'',marketChartSummary(counts,'分'),bars.some(b=>b.open!==null)?'':'価格足なし',hasVolume?'':'出来高非対応'].filter(Boolean).join(' / ');
  const plot=marketChartElement('plot'),width=Math.max(220,Math.floor(plot.clientWidth||320)),height=view.compact?176:300,left=5,top=view.compact?12:30,bottom=view.compact?124:232,
    volumeBottom=height-6,volumeHeight=view.compact?27:35;
  const plotted=plan.markers.filter(m=>marketChartBarFor(m,range,bars));
  const levels=[];
  for(const b of bars)if(b.open!==null)levels.push(b.low,b.high);
  for(const m of plotted)levels.push(m.price);
  for(const a of plan.averages)if(a.to>from&&a.from<to&&bars.some(b=>b.open!==null&&b.time<a.to&&b.time+step>a.from))levels.push(a.price);
  let lo=levels.length?Infinity:0,hi=levels.length?-Infinity:1;
  for(const level of levels){lo=Math.min(lo,level);hi=Math.max(hi,level);}
  const pad=Math.max((hi-lo)*.09, Math.abs(hi)*.0005,Number.EPSILON);
  lo-=pad;hi+=pad;
  // Defensive check for damaged/extreme stored prices: never generate invalid SVG coordinates.
  if(!Number.isFinite(hi-lo)||hi<=lo){marketChartElement('status').textContent+=' / 価格範囲が不正です';marketChartElement('price-short').textContent='価格範囲が不正です';plot.replaceChildren();marketFlowRender(view,width,left,marketChartAxisRight(width,[],view.result.flow));renderMarketChartFills(view);return;}
  const ticks=Array.from({length:5},(_,i)=>hi-(hi-lo)*i/4),labels=marketChartAxisLabels(ticks),right=marketChartAxisRight(width,ticks,view.result.flow),
    w=right-left,slot=w/Math.max(1,bars.length),priceWidth=Math.max(1,Math.min(slot*.68,15));
  const y=p=>top+(hi-p)/(hi-lo)*(bottom-top);
  const x=t=>left+Math.max(0,Math.min(1,(t-from)/Math.max(step,to-from)))*w;
  const cx=b=>x(b.time)+slot/2;
  const axis=ticks.map((p,i)=>{
    const yy=y(p),txt=labels[i];
    return `<path class="market-chart-grid" d="M${left} ${yy}H${right}"/>${marketChartAxisText(txt,p,right+3,yy+3,width)}`;
  }).join('');
  const bgColor=plan.status==='Open'?'#2563eb':({Win:'#22c55e',Loss:'#ef4444',BE:'#9ca3af'})[plan.result];
  const bg=bgColor&&plan.end!==null&&plan.start<to&&plan.end>=from
    ?`<rect x="${x(marketFloor(plan.start,step))}" y="${top}" width="${Math.max(0,x(plan.status==='Open'?Math.ceil(plan.end/step)*step:marketFloor(plan.end,step)+step)-x(marketFloor(plan.start,step)))}" height="${bottom-top}" fill="${bgColor}" opacity=".12"/>`:'';
  let maxVol=0;for(const b of bars)if(b.volume!==null)maxVol=Math.max(maxVol,b.volume);
  const candles=bars.map((b,i)=>{
    const xx=cx(b);
    if(b.open===null){
      const fill=b.complete?'#94a3b8':'#f59e0b';
      return `<rect data-chart-bar="${i}" x="${x(b.time)}" y="${top}" width="${slot}" height="${bottom-top}" fill="${fill}" opacity=".13"><title>${b.complete?'取引ゼロ・価格なし':'未取得・欠損等'} </title></rect>`;
    }
    const color=b.close>=b.open?'#10b981':'#ef4444';
    return `<g data-chart-bar="${i}" fill="${color}" stroke="${color}"><line x1="${xx}" x2="${xx}" y1="${y(b.high)}" y2="${y(b.low)}"/><rect x="${xx-priceWidth/2}" y="${Math.min(y(b.open),y(b.close))}" width="${priceWidth}" height="${Math.max(1,Math.abs(y(b.open)-y(b.close)))}"/><title>${marketChartDate(b.time,view.zone,true)} O:${b.open} H:${b.high} L:${b.low} C:${b.close}</title></g>`;
  }).join('');
  const volumes=hasVolume?bars.map(b=>b.volume===null?'':`<rect x="${cx(b)-priceWidth/2}" y="${volumeBottom-(maxVol?b.volume/maxVol*volumeHeight:0)}" width="${priceWidth}" height="${maxVol?b.volume/maxVol*volumeHeight:0}" fill="${b.close!==null&&b.close<b.open?'#ef4444':'#10b981'}" opacity=".7"/>`).join(''):'';
  // Draw only intervals on complete, priced candles. No bridge across a missing candle.
  const visibleAverages=plan.averages.filter(a=>a.to>from&&a.from<to);
  const averages=visibleAverages.flatMap(a=>bars.filter(b=>b.open!==null&&b.time<a.to&&b.time+step>a.from)
    .map(b=>`<line class="market-chart-average" x1="${x(Math.max(b.time,a.from))}" x2="${x(Math.min(b.time+step,a.to))}" y1="${y(a.price)}" y2="${y(a.price)}"><title>平均建値 ${escHtml(marketChartRegisteredPrice(a.price,plan.symbol))}</title></line>`)).join('');
  const stack=new Map();
  const marks=plotted.map(m=>{
    const bar=marketChartBarFor(m,range,bars),xx=cx(bar),color=MARKET_CHART_COLORS[m.label],key=bar.time+':'+m.side,
      index=stack.get(key)||0;
    stack.set(key,index+1);
    const yy=m.side==='Buy'?Math.min(bottom+10,y(bar.low)+14+index*14):Math.max(10,y(bar.high)-7-index*14), labelX=Math.max(left+10,Math.min(right-10,xx));
    return `<g data-chart-marker="${m.index}" fill="${color}" aria-label="${m.type} ${marketChartDate(m.time,view.zone,true)} ${escHtml(marketChartRegisteredPrice(m.price,plan.symbol))}"><circle cx="${xx}" cy="${y(m.price)}" r="3" fill="#fff" stroke="${color}"/>${m.side==='Unknown'?'':`<text x="${labelX}" y="${yy}" text-anchor="middle" class="market-chart-marker" fill="${color}">${m.label}</text>`}<title>${m.type} ${marketChartDate(m.time,view.zone,true)} · ${escHtml(marketChartRegisteredPrice(m.price,plan.symbol))}</title></g>`;
  }).join('');
  const timeAxis=(w<180?[0,1]:[0,.5,1]).map(r=>{
    const t=from+(to-from)*r;
    const txt=marketChartDate(marketFloor(t,MARKET_MINUTE),view.zone).slice(5);
    return `<text x="${left+w*r}" y="13" text-anchor="${r===0?'start':r===1?'end':'middle'}">${txt}</text>`;
  }).join('');
  plot.innerHTML=`<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="BTCローソク足・出来高・約定チャート">${axis}<defs><clipPath id="market-chart-clip-price"><rect x="${left}" y="0" width="${w}" height="${height}"/></clipPath></defs><g clip-path="url(#market-chart-clip-price)"><g data-chart-preview>${bg}${candles}${volumes}${averages}${marks}</g></g><text x="${left}" y="${bottom+15}">${hasVolume?'出来高 BTC':'出来高非対応'}</text></svg>`;
  marketChartElement('time-axis').innerHTML=`<svg viewBox="0 0 ${width} 18" width="100%" aria-label="共通時間軸">${timeAxis}</svg>`;
  const svg=plot.querySelector('svg');
  marketChartBindPlot(svg,view,width,left,right);
  marketFlowRender(view,width,left,right);
  marketChartUpdateSelection(view);
  renderMarketChartFills(view);
  if(view.focusPlot){
    const el=marketChartElement(view.focusPlot);view.focusPlot=null;
    if(document.activeElement===document.body||document.activeElement===marketChartDialog)el?.querySelector('svg')?.focus({preventScroll:true});
  }
}
function marketChartClearPreview(g){
  if(g.frame)cancelAnimationFrame(g.frame);
  g.frame=0;g.target=null;
  for(const el of marketChartDialog.querySelectorAll('[data-chart-preview]'))el.removeAttribute('transform');
  marketChartDialog.classList.remove('market-chart-gesturing');
  marketChartElement('gesture-note').textContent='';
}
function marketChartCancelGesture(view){
  if(!view?.gesture)return;
  const g=view.gesture;view.gesture=null;marketChartClearPreview(g);
}
function marketChartPreview(view,g){
  if(g.frame)return;
  g.frame=requestAnimationFrame(()=>{
    g.frame=0;if(view.gesture!==g||!g.target)return;
    const original=view.result.range,target=g.target,scale=(original.to-original.from)/(target.to-target.from);
    for(const svg of marketChartDialog.querySelectorAll('#market-chart-plot svg,.market-flow-plot svg')){
      const left=Number(svg.dataset.chartLeft),right=Number(svg.dataset.chartRight);
      const translate=left*(1-scale)+(right-left)*(original.from-target.from)/(target.to-target.from);
      svg.querySelector('[data-chart-preview]')?.setAttribute('transform',`matrix(${scale} 0 0 1 ${translate} 0)`);
    }
    marketChartDialog.classList.add('market-chart-gesturing');
    marketChartElement('gesture-note').textContent='操作中（前のデータ）';
  });
}
function marketChartBindPlot(svg,view,width,left,right){
  const {bars,range}=view.result,slot=(right-left)/Math.max(1,bars.length);
  svg.dataset.chartLeft=left;svg.dataset.chartRight=right;
  svg.setAttribute('tabindex','0');
  const select=(target,clientX)=>{
    const marker=target.closest('[data-chart-marker]');
    if(marker){
      const m=view.plan.markers.find(m=>m.index===Number(marker.dataset.chartMarker));
      if(!m)return;view.selectedTime=m.time;view.selectedMarker=m.index;
    }else{
      const rect=svg.getBoundingClientRect(),pos=(clientX-rect.left)/rect.width*width;
      // Resolve by position, not the hit area of a nearby/selected indicator point.
      const b=bars[Math.floor((pos-left)/slot)];if(!b)return;
      view.selectedTime=b.time;view.selectedMarker=null;
    }
    marketChartUpdateSelection(view);
  };
  const fraction=(g,x)=>(x-g.x0)/g.w;
  const update=g=>{
    const p=[...g.points.values()];
    if(g.mode==='pinch'){
      if(p.length!==2)return;
      const center=(p[0].x+p[1].x)/2,distance=Math.abs(p[0].x-p[1].x);
      if(!g.distance||distance<1)return;
      g.target=marketChartGestureWindow(g.base,fraction(g,g.mid),fraction(g,center),distance/g.distance,view.now);
      marketChartPreview(view,g);
    }else if(p.length===1){
      const delta=p[0].x-p[0].startX,dy=p[0].y-p[0].startY;
      if(g.mode==='tap'&&Math.max(Math.abs(delta),Math.abs(dy))>10)g.mode=Math.abs(delta)>Math.abs(dy)?'pan':'vertical';
      if(g.mode==='pan'){g.target=marketChartGestureWindow(range,fraction(g,p[0].startX),fraction(g,p[0].x),1,view.now);marketChartPreview(view,g);}
    }
  };
  svg.addEventListener('pointerdown',e=>{
    if(e.button!==0||marketChartView!==view||!view.result)return;
    let g=view.gesture;
    if(!g){
      const rect=svg.getBoundingClientRect();
      g=view.gesture={points:new Map(),mode:'tap',target:null,x0:rect.left+left/width*rect.width,w:(right-left)/width*rect.width};
    }
    if(g.points.has(e.pointerId))return;
    g.points.set(e.pointerId,{x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,target:e.target,svg});
    if(g.points.size===2&&g.mode!=='cancelled'&&g.mode!=='frozen'&&g.mode!=='vertical'){
      const [a,b]=g.points.values();g.base=g.target||range;g.mid=(a.x+b.x)/2;g.distance=Math.abs(b.x-a.x);g.mode=g.distance>=8?'pinch':'cancelled';if(g.mode==='cancelled')marketChartClearPreview(g);
    }else if(g.points.size>1){g.mode='cancelled';marketChartClearPreview(g);}
    try{svg.setPointerCapture(e.pointerId);}catch{}
  });
  svg.addEventListener('pointermove',e=>{
    const g=view.gesture,p=g?.points.get(e.pointerId);if(!p||g.mode==='cancelled'||g.mode==='frozen')return;
    p.x=e.clientX;p.y=e.clientY;update(g);
  });
  svg.addEventListener('pointerup',e=>{
    const g=view.gesture,p=g?.points.get(e.pointerId);if(!p)return;
    p.x=e.clientX;p.y=e.clientY;if(g.mode!=='cancelled'&&g.mode!=='frozen')update(g);
    g.points.delete(e.pointerId);
    if(g.points.size){if(g.mode==='pinch')g.mode='frozen';return;}
    const target=g.target,mode=g.mode;marketChartCancelGesture(view);
    if(mode==='tap')select(p.target,e.clientX);
    else if((mode==='pan'||mode==='pinch'||mode==='frozen')&&target&&(target.from!==range.from||target.to!==range.to)){
      view.count=target.count;view.center=target.center;refreshMarketChart();
    }
  });
  const abort=e=>{const g=view.gesture;if(!g?.points.has(e.pointerId))return;g.points.delete(e.pointerId);g.mode='cancelled';marketChartClearPreview(g);if(!g.points.size)marketChartCancelGesture(view);};
  svg.addEventListener('pointercancel',abort);svg.addEventListener('lostpointercapture',abort);
  svg.addEventListener('keydown',e=>{
    const id=({'ArrowLeft':'prev','ArrowRight':'next','+':'zoom-in','=':'zoom-in','-':'zoom-out'})[e.key];
    if(id){e.preventDefault();if(!marketChartElement(id).disabled){view.focusPlot=svg.closest('.market-flow-panel')?.id.slice('market-chart-'.length)||'plot';marketChartElement(id).click();}}
  });
}
function marketChartUpdateSelection(view){
  const {bars,range}=view.result,index=Math.floor((view.selectedTime-range.from)/range.step);
  const b=view.selectedTime===null?null:bars[index];
  for(const svg of marketChartDialog.querySelectorAll('#market-chart-plot svg,.market-flow-plot svg')){
    svg.querySelector('[data-chart-cursor]')?.remove();
    svg.querySelector('[data-chart-selected]')?.removeAttribute('data-chart-selected');
    if(!b)continue;
    svg.querySelector('[data-flow-point="'+index+'"]')?.setAttribute('data-chart-selected','');
    const left=Number(svg.dataset.chartLeft),right=Number(svg.dataset.chartRight),slot=(right-left)/bars.length,x=left+(index+.5)*slot;
    const line=document.createElementNS('http://www.w3.org/2000/svg','line');
    for(const [k,v] of Object.entries({'data-chart-cursor':'',x1:x,x2:x,y1:0,y2:svg.viewBox.baseVal.height,stroke:'#94a3b8','stroke-dasharray':'3 3','pointer-events':'none'}))line.setAttribute(k,v);
    svg.querySelector('[data-chart-preview]')?.parentNode.append(line);
  }
  const priceValue=marketChartElement('price-value');
  priceValue.textContent=b?'C '+marketChartShortNumber(b.close)+' USDT · V '+marketChartShortNumber(b.volume)+' BTC':'—';
  marketChartElement('selected-time').textContent=b?'選択 '+marketChartDate(view.selectedTime,view.zone,true).slice(5):view.selectedTime!==null?'選択範囲外':'時刻をタップ';
  priceValue.title=b?'終値 '+marketChartNumber(b.close)+' USDT / 出来高 '+marketChartNumber(b.volume)+' BTC':'時刻をタップして選択';
  for(const id of MARKET_FLOW_IDS){
    const el=marketChartElement(id).querySelector('.market-chart-value'),v=b?view.result.flow?.[id]?.bars?.[index]?.value:null,unit=id==='binance-oi'?view.oiUnit:view.cvdUnit;
    el.textContent=marketChartShortNumber(v)+' '+unit;el.title=marketChartNumber(v)+' '+unit;
  }
  if(!b){marketChartElement('selection').textContent=view.selectedTime!==null?'選択時刻は表示範囲外：'+marketChartDate(view.selectedTime,view.zone,true):'';return;}
  const m=view.plan.markers.find(m=>m.index===view.selectedMarker);
  const text=m?m.type+' · '+marketChartDate(m.time,view.zone,true)+' · '+marketChartRegisteredPrice(m.price,view.plan.symbol)+(m.registration?' · '+m.registration:'')+' · 足終値 '+marketChartNumber(b.close)+' USDT / 出来高 '+marketChartNumber(b.volume)+' BTC':
    marketChartDate(b.time,view.zone,true)+' · '+(b.open===null?'価格足なし':'O '+b.open+' / H '+b.high+' / L '+b.low+' / C '+b.close)+' / 出来高 '+marketChartNumber(b.volume)+' · '+marketFlowCountText(b.counts,'分');
  marketChartElement('selection').textContent=text+'\n指標は足終了時点の回顧表示（約定秒時点の利用可能値とは別）\n'+marketFlowSelection(view,index);
}
function renderMarketChartFills(view){
  const {range,bars}=view.result;
  let visible=0;
  const list=marketChartElement('fills');
  list.replaceChildren();
  for(const marker of view.plan.markers){
    const bar=marketChartBarFor(marker,range,bars), inRange=marker.time!==null&&marker.time>=range.from&&marker.time<range.to;
    let status='日時・価格未登録';
    if(marker.time!==null&&marker.price!==null)status=bar?'表示中':inRange?'対応確定価格足なし':'表示期間外 / 未確定';
    if(bar)visible++;
    const li=document.createElement('li'), b=document.createElement('button');
    b.type='button';b.disabled=marker.time===null||marker.time<0||marker.time>view.now;
    b.textContent=marker.type+' · '+marketChartDate(marker.time,view.zone,true)+' · '+marketChartRegisteredPrice(marker.price,view.plan.symbol)+' · '+status+(marker.registration?' · '+marker.registration:'');
    b.onclick=()=>{view.center=marker.time;view.selectedTime=marker.time;view.selectedMarker=marker.index;refreshMarketChart();};
    li.append(b);list.append(li);
  }
  marketChartElement('fill-summary').textContent='表示中 '+visible+' / '+view.plan.markers.length+'件（未取得・期間外の約定は一覧で確認）';
}
marketChartElement('series').onchange=e=>{if(marketChartView){marketChartView.series=e.target.value;refreshMarketChart();}};
marketChartElement('interval').onchange=e=>{if(marketChartView){marketChartView.minutes=Number(e.target.value);refreshMarketChart();}};
marketChartElement('zone').onchange=e=>{if(marketChartView){marketChartView.zone=e.target.value;refreshMarketChart();}};
marketChartElement('entry').onclick=()=>{if(marketChartView?.plan){marketChartView.center=marketChartView.plan.start;refreshMarketChart();}};
marketChartElement('exit').onclick=()=>{if(marketChartView?.plan){const v=marketChartView;v.center=v.plan.end??v.now;refreshMarketChart();}};
marketChartElement('go').onclick=()=>{
  const v=marketChartView;if(!v?.plan)return;
  const time=marketWallTime(marketChartElement('date').value,v.zone==='Asia/Tokyo'?540:0);
  if(time===null||time<0||time>v.now){marketChartElement('status').textContent='有効な過去日時を指定してください。';return;}
  v.center=time;refreshMarketChart();
};
marketChartElement('prev').onclick=()=>{const v=marketChartView;if(v?.plan){v.center-=Math.floor(v.count/2)*v.minutes*MARKET_MINUTE;refreshMarketChart();}};
marketChartElement('next').onclick=()=>{const v=marketChartView;if(v?.plan){v.center+=Math.floor(v.count/2)*v.minutes*MARKET_MINUTE;refreshMarketChart();}};
marketChartElement('zoom-in').onclick=()=>{const v=marketChartView;if(v?.plan){v.count=Math.max(MARKET_CHART_MIN,Math.floor(v.count*.7));refreshMarketChart();}};
marketChartElement('zoom-out').onclick=()=>{const v=marketChartView;if(v?.plan){v.count=Math.min(MARKET_CHART_MAX,Math.ceil(v.count*1.4));refreshMarketChart();}};
marketChartElement('refresh').onclick=refreshMarketChart;
for(const [id,prop] of [['anchor','anchor'],['cvd-unit','cvdUnit'],['oi-unit','oiUnit']])marketChartElement(id).onchange=e=>{
  if(marketChartView){marketChartView[prop]=e.target.value;refreshMarketChart();}
};
for(const id of MARKET_FLOW_IDS)marketChartElement('show-'+id).onchange=e=>{
  if(marketChartView){marketChartView.visible[id]=e.target.checked;marketChartElement(id).hidden=!e.target.checked;}
};
function marketChartDetails(open){
  marketChartCancelGesture(marketChartView);
  marketChartElement('details').hidden=!open;
  marketChartElement('detail-toggle').setAttribute('aria-expanded',String(open));
  if(open)marketChartElement('details').scrollIntoView({block:'start'});
  else marketChartDialog.scrollTop=0;
}
marketChartElement('detail-toggle').onclick=()=>marketChartDetails(marketChartElement('details').hidden);
marketChartElement('detail-close').onclick=()=>{marketChartDetails(false);marketChartElement('detail-toggle').focus();};
marketChartElement('density').onchange=e=>{const v=marketChartView;if(v){marketChartCancelGesture(v);v.compact=e.target.value==='compact';renderMarketChart(v);}};
let marketChartLastWidth=0;
const marketChartResize = new ResizeObserver(()=>{const v=marketChartView,w=marketChartElement('plot').clientWidth;if(w!==marketChartLastWidth){marketChartLastWidth=w;if(v?.result&&marketChartDialog.open){marketChartCancelGesture(v);renderMarketChart(v);}}});
window.addEventListener('blur',()=>marketChartCancelGesture(marketChartView));
window.addEventListener('resize',()=>marketChartCancelGesture(marketChartView));
marketChartResize.observe(marketChartElement('plot'));
