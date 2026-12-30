// Saved Binance observations only. No conversion through the selected price series.
const MARKET_FLOW_IDS=['binance-futures','binance-spot','binance-oi'];
const MARKET_FLOW_MAX_HISTORY=90*MARKET_DAY;
function marketFlowBoundary(time,anchor){
  if(anchor==='daily')return marketFloor(time,MARKET_DAY);
  if(anchor==='weekly')return Math.max(0,marketFloor(time+3*MARKET_DAY,7*MARKET_DAY)-3*MARKET_DAY);
  return null;
}
function marketFlowBars(range){
  return Array.from({length:(range.to-range.from)/range.step},(_,i)=>({time:range.from+i*range.step,counts:[0,0,0,0,0,0],value:null,segment:null,origin:null,reason:null,sample:null,available:null}));
}
// One chunk at a time (day blocks). Walk expected timestamps, including absent rows.
async function* marketFlowRows(id,from,to,now,current){
  const step=MARKET_SERIES[id].step;
  let time=from;
  if(from>=to)return;
  for await(const chunk of marketReadRange(id,from,to)){
    if(!current())return;
    if(chunk.series!==id||chunk.interval!==step||!Number.isSafeInteger(chunk.start)||chunk.start%step||
      !Number.isSafeInteger(chunk.availableAfterMs)||chunk.availableAfterMs<step)throw Error('保存系列の形式が不正です');
    for(let i=0;i<chunk.status.length;i++){
      const t=chunk.start+i*step;
      if(t<from||t>=to)continue;
      if(t<time)throw Error('保存系列の時刻が重複しています');
      while(time<t){yield {time,status:MARKET_STATUS.pending,available:time+step};time+=step;}
      const available=t+chunk.availableAfterMs;
      let status=Object.hasOwn(MARKET_CHART_LABELS,chunk.status[i])?chunk.status[i]:MARKET_STATUS.invalid;
      if(available>now)status=MARKET_STATUS.pending;
      const row={time:t,status,available,read:field=>chunk.columns[chunk.fields.indexOf(field)]?.[i]};
      yield row;
      time=t+step;
    }
  }
  while(time<to){yield {time,status:MARKET_STATUS.pending,available:time+step};time+=step;}
}
async function marketFlowReadCvd(id,range,anchor,unit,firstLoaded,now,current=()=>true){
  const bars=marketFlowBars(range);
  const from=anchor==='first'&&firstLoaded!==null?Math.min(firstLoaded,range.from):marketFlowBoundary(range.from,anchor)??range.from;
  // Visible window + prefix bounded. Do not silently restart accumulated data.
  const overLimit=range.to-from>MARKET_FLOW_MAX_HISTORY;
  const scanFrom=overLimit?range.from:from;
  let cumulative=0,origin=null,segment=0,reason='起点',earliest=null,gap=false;
  for await(const row of marketFlowRows(id,scanFrom,range.to,now,current)){
    if(!current())return null;
    const boundary=marketFlowBoundary(row.time,anchor);
    if(row.time===boundary){cumulative=0;origin=null;segment++;gap=false;reason=anchor==='daily'?'日次 UTC 00:00':'週次 UTC 月曜 00:00';}
    const b=bars[Math.floor((row.time-range.from)/range.step)];
    let status=row.status,delta=null;
    if(marketHasValue(status)){
      const total=row.read(unit==='BTC'?'volumeBase':'volumeQuote'),buy=row.read(unit==='BTC'?'buyBase':'buyQuote');
      if(!Number.isFinite(total)||!Number.isFinite(buy)||total<0||buy<0||buy>total||(status===MARKET_STATUS.zero&&(total!==0||buy!==0)))status=MARKET_STATUS.invalid;
      else {delta=buy-(total-buy);if(!Number.isFinite(cumulative+delta))status=MARKET_STATUS.invalid;}
    }
    if(b)b.counts[status]++;
    if(!marketHasValue(status)){
      cumulative=0;origin=null;gap=true;segment++;if(b)b.value=null;continue;
    }
    if(b)earliest??=row.time;
    if(origin===null){origin=row.time;if(gap)reason='欠損後の再起点';gap=false;}
    cumulative+=delta;
    if(b){b.value=cumulative;b.segment=segment;b.origin=origin;b.reason=reason;}
  }
  if(!current())return null;
  for(const b of bars)if(overLimit||b.counts[1]+b.counts[2]!==range.step/MARKET_MINUTE)b.value=null;
  return {bars,earliest,overLimit,from};
}
async function marketFlowReadOi(range,unit,now,current=()=>true){
  const bars=marketFlowBars(range),step=MARKET_SERIES['binance-oi'].step;
  const from=Math.ceil(range.from/step)*step;
  for await(const row of marketFlowRows('binance-oi',from,range.to,now,current)){
    if(!current())return null;
    const b=bars[Math.floor((row.time-range.from)/range.step)];
    if(!b)continue;
    let status=row.status,value=null;
    // ≥5m bars may only use the observation available at that bar's end.
    if(range.step>=step&&row.available>b.time+range.step)status=MARKET_STATUS.pending;
    if(marketHasValue(status)){
      value=row.read(unit==='BTC'?'openInterest':'openInterestValue');
      if(!Number.isFinite(value)||value<0||(status===MARKET_STATUS.zero&&value!==0)){status=MARKET_STATUS.invalid;value=null;}
    }
    b.counts[status]++;
    // Latest expected timestamp only, including missing/expired/pending rows.
    b.value=value;b.sample=row.time;b.available=row.available;
  }
  return current()?{bars}:null;
}
function marketFlowCountText(counts,unit){
  return counts.map((n,i)=>n?MARKET_CHART_LABELS[i]+' '+n+unit:'').filter(Boolean).join(' / ');
}
async function marketFlowRead(view,range,current){
  const read=(id)=>id==='binance-oi'?marketFlowReadOi(range,view.oiUnit,view.now,current):
    marketFlowReadCvd(id,range,view.anchor,view.cvdUnit,view.firstLoaded,view.now,current);
  const results=await Promise.all(MARKET_FLOW_IDS.map(async id=>{
    try{return await read(id);}catch(error){return {error:error.message||'読み取り失敗'};}
  }));
  if(!current())return null;
  for(const r of results.slice(0,2))if(r?.earliest!=null)view.firstLoaded=Math.min(view.firstLoaded??Infinity,r.earliest);
  return Object.fromEntries(MARKET_FLOW_IDS.map((id,i)=>[id,results[i]]));
}
function marketFlowSelection(view,index){
  const flow=view.result?.flow;
  if(!flow)return '';
  return MARKET_FLOW_IDS.map(id=>{
    const label=id==='binance-oi'?'OI':id==='binance-futures'?'先物 CVD':'現物 CVD',result=flow[id],b=result?.bars?.[index];
    if(result?.overLimit||!b)return label+'：'+(result?.overLimit?'読込上限90日':'表示不可');
    if(id==='binance-oi'&&b.sample===null)return label+'：観測時刻外（5分間隔）';
    const unit=id==='binance-oi'?view.oiUnit:view.cvdUnit;
    return label+'：'+marketChartNumber(b.value)+' '+unit+' · '+marketFlowCountText(b.counts,id==='binance-oi'?'件':'分')+
      (b.sample!==null?(view.result.range.step===MARKET_MINUTE?' · 1分足終了時点は未利用可能（回顧点）':'')+' · 観測 '+marketChartDate(b.sample,view.zone)+' / 利用可 '+marketChartDate(b.available,view.zone):
      b.value!==null?' · 累積起点 '+marketChartDate(b.origin,view.zone)+'（'+b.reason+'）':'');
  }).join('\n');
}
function marketFlowRender(view,width,left,right){
  const {range,flow}=view.result;
  if(!flow)return;
  const w=right-left,slot=w/Math.max(1,(range.to-range.from)/range.step),height=view.compact?70:124,top=10,bottom=height-12;
  for(const id of MARKET_FLOW_IDS){
    const section=marketChartElement(id),plot=section.querySelector('.market-flow-plot'),note=marketChartElement('status-'+id),short=section.querySelector('.market-chart-short');
    section.hidden=!view.visible[id];
    const r=flow[id],oi=id==='binance-oi',unit=oi?view.oiUnit:view.cvdUnit,label=oi?'Binance USD-M OI':id==='binance-futures'?'Binance USD-M 先物 CVD':'Binance 現物 CVD';
    const startLabel=({view:'画面左端',first:'最古読込起点',daily:'Daily UTC 00:00',weekly:'Weekly UTC 月曜 00:00'})[view.anchor]+
      ' · 読込起点 '+marketChartDate(r?.from,view.zone)+(r?.from<range.from?'（表示範囲外）':'');
    if(r?.error||!r||r.overLimit){
      plot.replaceChildren();short.textContent=r?.error?'読取失敗':r?.overLimit?'累積読込上限90日':'表示不可';note.textContent=label+' · '+(r?.error?'読取失敗：'+r.error:r?.overLimit?'累積読込上限90日を超えました。起点を保持しています。別の起点を選ぶかチャートを開き直してください。':'表示不可');continue;
    }
    const bars=r.bars,counts=bars.reduce((a,b)=>a.map((n,i)=>n+b.counts[i]),[0,0,0,0,0,0]);
    short.textContent=[marketChartSummary(counts,oi?'件':'分'),bars.some(b=>b.value!==null)?'':'表示可能な値なし'].filter(Boolean).join(' / ');
    note.textContent=label+' · '+unit+' · '+marketFlowCountText(counts,oi?'件':'分')+(oi?' · 5分実測、足終了時点の最新期待観測（1mは観測時刻のみ）':
      ' · '+startLabel+' · 表示範囲内の累積起点・再起点は橙破線')+
      (bars.some(b=>b.value!==null)?'':' · 表示可能な値なし');
    const vals=bars.filter(b=>Number.isFinite(b.value)).map(b=>b.value);
    const lo=vals.length?Math.min(...vals):0,hi=vals.length?Math.max(...vals):1,span=hi-lo||Math.max(Math.abs(hi)*.01,1);
    const y=n=>top+(hi-n)/span*(bottom-top)+(hi===lo?(bottom-top)/2:0);
    const x=(b,i)=>left+slot*(i+.5);
    let prev=null,html='';
    const origins=new Set();
    if(Number.isFinite(span))for(let i=0;i<bars.length;i++){
      const b=bars[i],xx=x(b,i);
      const gap=b.counts.slice(3).some(Boolean)||b.counts[0]>0;
      if(gap)html+=`<rect x="${left+slot*i}" y="${top}" width="${slot}" height="${bottom-top}" fill="#f59e0b" opacity=".13" pointer-events="none"/>`;
      if(b.value===null){prev=null;continue;}
      const yy=y(b.value),join=prev&&(oi?range.step>=5*MARKET_MINUTE:b.segment===prev.b.segment),next=bars[i+1],nextJoin=next?.value!=null&&(oi?range.step>=5*MARKET_MINUTE:b.segment===next.segment);
      if(join)html+=`<line x1="${prev.x}" y1="${prev.y}" x2="${xx}" y2="${yy}" stroke="currentColor" pointer-events="none"/>`;
      // A clipped continuous segment does not restart at the viewport edge. A true
      // origin may be inside a preceding incomplete aggregate, so place the marker
      // at its actual minute rather than the first rendered aggregate's center.
      if(!oi&&b.origin>=range.from&&b.origin<range.to&&!origins.has(b.origin)){
        origins.add(b.origin);
        const originX=left+w*(b.origin-range.from)/(range.to-range.from);
        html+=`<path data-flow-origin="${b.origin}" d="M${originX} ${top}V${bottom}" stroke="#f59e0b" stroke-dasharray="3 3"><title>${escHtml(marketChartDate(b.origin,view.zone)+' · '+b.reason)}</title></path>`;
      }
      html+=`<circle data-flow-point="${i}" cx="${xx}" cy="${yy}" r="${view.compact?Math.max(.8,Math.min(2.2,slot*.45)):2.2}" fill="${view.compact&&!oi&&join&&nextJoin?'transparent':'currentColor'}"><title>${escHtml(marketChartDate(b.time,view.zone)+' · '+b.value+' '+unit+(oi?' · 観測 '+marketChartDate(b.sample,view.zone)+' / 利用可 '+marketChartDate(b.available,view.zone):' · '+b.reason))}</title></circle>`;
      prev={b,x:xx,y:yy};
    }
    const ticks=[hi,lo],labels=marketChartAxisLabels(ticks);
    const axis=ticks.map((n,i)=>`<text x="${right+3}" y="${i?bottom:top+8}">${labels[i]}<title>${marketChartNumber(n)}</title></text>`).join('');
    plot.innerHTML=`<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${id}"><path class="market-chart-grid" d="M${left} ${top}H${right}M${left} ${bottom}H${right}"/><defs><clipPath id="market-chart-clip-${id}"><rect x="${left}" y="0" width="${w}" height="${height}"/></clipPath></defs><g clip-path="url(#market-chart-clip-${id})"><g data-chart-preview>${html}</g></g>${axis}</svg>`;
    marketChartBindPlot(plot.querySelector('svg'),view,width,left,right);
  }
}
