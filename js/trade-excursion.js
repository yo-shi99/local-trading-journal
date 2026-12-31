// D-1: read-only retrospective estimates, never used to change registered accounting.
const EXCURSION_CHECKPOINTS=Object.freeze([5,15,30,60,120,240]);
const EXCURSION_SERIES='grvt-trade', EXCURSION_DAYS=90, EXCURSION_BINS=180, EXCURSION_EVENT_LIMIT=2000;
function excursionCompatibility(trade) {
  if(!isCryptoTrade(trade)||tradeSymbolKey(trade)!=='crypto:BTC')return {kind:'unsupported',reason:'BTCの暗号資産取引のみ対応しています。'};
  const symbol=normalizeEnteredSymbol(trade.symbol);
  const pair=/^(?:([A-Z0-9_]+):)?BTC[/_-]?(USDT|USDC|USD)(?:\.P)?$/.exec(symbol);
  if(pair){
    // USD/USDC/USDT are equivalent by the existing input/accounting convention;
    // never infer a linear contract solely from an explicitly different venue.
    if((pair[1]&&pair[1]!=='GRVT')||(pair[2]==='USD'&&symbol.endsWith('.P'))||pair[2]==='USD')
      return {kind:'confirm',reason:'会場・契約方式を確認してください。BTC数量・USD系決済の線形取引のみ計算できます。'};
    return {kind:'reference',reason:'BTC数量・登録価格と損益の決済通貨一致の入力規約に基づくUSD系同額比較。'};
  }
  if(symbol==='BTC')return {kind:'confirm',reason:'保存銘柄BTCだけでは決済通貨と契約方式が確定しません。'};
  return {kind:'unsupported',reason:'保存銘柄からBTC数量・USD系決済との比較を確認できません。'};
}
function excursionPlan(trade,offset,now,confirmed=false){
  const compatibility=excursionCompatibility(trade);
  const base={compatibility,symbol:String(trade?.symbol??''),offset,status:null,gross:null,net:null,registered:null,reason:null,events:[],start:null,end:null};
  const unavailable=(reason,extra={})=>({...base,...extra,reason});
  if(!isCryptoTrade(trade))return unavailable(compatibility.reason);
  if(Array.isArray(trade.events)&&trade.events.length>EXCURSION_EVENT_LIMIT)return unavailable('約定件数が上限（2,000件）を超えています。');
  const state=getResolvedTradeState(trade,true);
  base.status=state.status;
  base.gross=state.isValid&&!hasIncompleteTradePnl(state)&&Number.isFinite(state.grossRealizedPnl)?state.grossRealizedPnl:null;
  base.net=state.isValid&&Number.isFinite(state.netRealizedPnl)?state.netRealizedPnl:null;
  base.registered=state.isValid&&Number.isFinite(registeredUnknownPnl(state))?registeredUnknownPnl(state):null;
  if(!state.isValid)return unavailable('Invalid Trade：登録約定の整合性を確認してください。');
  if(compatibility.kind==='unsupported')return unavailable(compatibility.reason);
  if(state.source!=='events')return unavailable('旧形式・Final Summaryでは全約定のGross損益と数量推移を確認できないため、推定分析できません。');
  const direction=trade.cryptoJournal.direction;
  if(!['Long','Short'].includes(direction))return unavailable('取引方向が不明です。');
  base.direction=direction;
  if(!Number.isInteger(offset)||Math.abs(offset)>840||!Number.isSafeInteger(now))return unavailable('市場データ管理のUTCオフセットまたは時刻を確認してください。');
  const fills=trade.events.slice();
  if(state.baselineUsed)fills.unshift({...state.baseline,type:'Entry',price:state.baseline.price,quantity:state.baseline.quantity});
  const ordered=fills.map((e,i)=>({e,i,time:marketWallTime(e.datetime,offset)})).sort((a,b)=>(a.time??Infinity)-(b.time??Infinity)||a.i-b.i);
  if(!ordered.length||ordered[0].e.type!=='Entry'||ordered.some(x=>x.time===null||x.time<0||x.time>now)||ordered.length!==state.positionTimeline?.length)
    return unavailable('初回Entry・約定時刻・数量推移を確認できません。');
  const start=ordered[0].time,end=state.status==='Closed'?ordered.at(-1).time:now;
  if(state.status==='Closed'&&(marketWallTime(state.lastExitDatetime,offset)!==end||!['Partial TP','Partial SL','Final Exit'].includes(ordered.at(-1).e.type)))return unavailable('最終決済日時を確認できません。');
  Object.assign(base,{start,end,baselineUsed:!!state.baselineUsed});
  if(end-start>EXCURSION_DAYS*MARKET_DAY)return unavailable('保有期間が90日を超えるため、この分析では読み込みません。');
  if(compatibility.kind==='confirm'&&!confirmed)return unavailable(compatibility.reason,{needsConfirmation:true});
  let gross=0,unknownGross=false,sum=0,correction=0;
  let before={quantity:0,average:null,gross:0};
  for(let i=0;i<ordered.length;i++){
    const x=ordered[i],point=state.positionTimeline[i],entry=x.e.type==='Entry'||x.e.type==='Add Entry';
    if(point.datetime!==x.e.datetime||!Number.isFinite(point.remainingQuantity)||point.remainingQuantity<0||
       (point.remainingQuantity>0&&(!Number.isFinite(point.averageEntryPrice)||point.averageEntryPrice<=0)))return unavailable('約定履歴と数量推移が一致しません。');
    // Compensated running sum of actual recorded exit Gross (never infer it from prices).
    if(!entry){const g=getEventFinancials(x.e).grossRealizedPnl;if(g===null)unknownGross=true;else if(!unknownGross){const next=sum+g;correction+=Math.abs(sum)>=Math.abs(g)?(sum-next)+g:(g-next)+sum;sum=next;gross=sum+correction;if(!Number.isFinite(gross))return unavailable('損益が数値表現範囲を超えています。');}}
    const after={quantity:point.remainingQuantity,average:point.averageEntryPrice,gross:unknownGross?null:gross};
    base.events.push({time:x.time,price:x.e.price,type:x.e.type,before,after});before=after;
  }
  base.unknownGross=unknownGross;
  // Match the confirmed accounting endpoint, not the state.realizedPnl (may be Net).
  if(!unknownGross&&base.gross!==null)base.events.at(-1).after.gross=base.gross;
  return base;
}
function excursionValue(position,price,direction){
  if(position.gross===null)return null;
  if(position.quantity===0)return position.gross;
  const value=position.gross+(direction==='Long'?price-position.average:position.average-price)*position.quantity;
  if(!Number.isFinite(value))throw new Error('損益が数値表現範囲を超えています。');
  return value;
}
// D-2: only the immediately preceding completed candle; never backfill a missing
// checkpoint with an older close or evaluate an execution-contaminated interval.
function excursionCheckpoints(plan){
  return EXCURSION_CHECKPOINTS.map(minutes=>{
    const time=plan.start+minutes*MARKET_MINUTE;
    const barStart=marketFloor(time,MARKET_MINUTE)-MARKET_MINUTE;
    const point={minutes,time,barStart,referenceTime:null,referencePrice:null,status:'unavailable',reason:'pending',value:null};
    if(plan.status==='Closed'&&plan.end<=time)return {...point,status:'closed',reason:null};
    if(time>plan.end)return {...point,status:'future',reason:null};
    // Inclusive of the candle start, the close boundary and the checkpoint.
    // Even a fill at the reference close makes the old position/price ambiguous.
    if(plan.events.some(e=>e.time>=barStart&&e.time<=time))point.reason='execution';
    return point;
  });
}
function excursionSimulate(plan,point,mode){
  if(!['loss','all'].includes(mode)||!point)throw new Error('時間判定の条件が不正です。');
  const actual=plan.status==='Closed'&&Number.isFinite(plan.gross)?plan.gross:null;
  let status=point.status,simulated=null;
  if(status==='estimated'){
    const triggered=mode==='all'||point.value<=0;
    status=triggered?'triggered':'not-triggered';
    simulated=triggered?point.value:actual;
  }else if(status==='closed')simulated=actual;
  const delta=actual!==null&&simulated!==null?simulated-actual:null;
  return {status,actual,simulated,difference:Number.isFinite(delta)?delta:null};
}
async function excursionAnalyze(plan,{current=()=>true,progress=()=>{},read=marketReadRange}={}){
  if(plan.reason)return null;
  const {start,end,events,direction}=plan,minute=MARKET_MINUTE;
  // Exclude every minute containing a recorded execution. A terminal boundary belongs to the next minute.
  const changed=new Set(events.map(e=>marketFloor(e.time,minute)));
  const from=marketFloor(start,minute), to=marketFloor(end,minute);
  const duration=Math.max(1,end-start), binMs=Math.max(minute,Math.ceil(duration/EXCURSION_BINS/minute)*minute);
  const bins=Array.from({length:Math.min(EXCURSION_BINS+1,Math.floor(duration/binMs)+1)},()=>({min:null,max:null,last:null,lastTime:null,lastPriority:0,gap:false,barCount:0,eventCount:0}));
  const binFor=time=>bins[Math.min(bins.length-1,Math.max(0,Math.floor((time-start)/binMs)))];
  let mfe=null,mae=null;
  const observe=(value,time,kind)=>{
    if(value===null){binFor(time).gap=true;return;}
    const x={value,time,kind};
    if(mfe===null||value>mfe.value||(value===mfe.value&&time<mfe.time))mfe=x;
    if(mae===null||value<mae.value||(value===mae.value&&time<mae.time))mae=x;
    const b=binFor(time);b.min=b.min===null?value:Math.min(value,b.min);b.max=b.max===null?value:Math.max(value,b.max);
    // Callers provide a close/actual sample separately (high/low order is unknown).
  };
  const close=(value,time,binTime=time,priority=0)=>{const b=binFor(binTime);if(value!==null&&(b.lastTime===null||time>b.lastTime||time===b.lastTime&&priority>=b.lastPriority)){b.last=value;b.lastTime=time;b.lastPriority=priority;}};
  const counts={eligible:0,price:0,execution:0,partial:0,flat:0,unknownGross:0,zero:0,zeroNoPrice:0,pending:0,missing:0,expired:0,invalid:0};
  // Actual execution prices yield precise recorded-time samples under the linear contract assumption.
  for(const e of events){
    const a=excursionValue(e.before,e.price,direction),b=excursionValue(e.after,e.price,direction);
    observe(a,e.time,'execution');observe(b,e.time,'execution');close(b,e.time,e.time,1);binFor(e.time).eventCount++;
  }
  if(end>to){counts.partial++;binFor(end).gap=true;}
  const checkpoints=excursionCheckpoints(plan);
  const checkpointBars=new Map(checkpoints.filter(p=>p.status==='unavailable'&&p.reason==='pending').map(p=>[p.barStart,p]));
  let pointer=0,position={quantity:0,average:null,gross:0},cursor=from;
  function process(time,status,values){
    while(pointer<events.length&&events[pointer].time<=time)position=events[pointer++].after;
    const b=binFor(time),point=checkpointBars.get(time);
    const reject=reason=>{if(point)point.reason=reason;};
    if(changed.has(time)){reject('execution');counts.execution++;b.gap=true;return;}
    if(time<start){reject('partial');counts.partial++;b.gap=true;return;}
    if(position.quantity===0){reject('flat');counts.flat++;b.gap=true;return;} // no market observation during a flat interval
    counts.eligible++;
    if(position.gross===null){reject('unknownGross');counts.unknownGross++;b.gap=true;return;}
    if(status===MARKET_STATUS.zero){counts.zero++;}
    if(![MARKET_STATUS.valid,MARKET_STATUS.zero].includes(status)){
      const reason=({0:'pending',3:'missing',4:'expired',5:'invalid'})[status]??'invalid';
      reject(reason);counts[reason]++;b.gap=true;return;
    }
    const [o,h,l,c]=values??[];
    if(status===MARKET_STATUS.zero&&o===0&&h===0&&l===0&&c===0){reject('zeroNoPrice');counts.zeroNoPrice++;b.gap=true;return;}
    if(![o,h,l,c].every(v=>Number.isFinite(v)&&v>0)||l>o||l>c||h<o||h<c){reject('invalid');counts.invalid++;b.gap=true;return;}
    counts.price++;b.barCount++;
    observe(excursionValue(position,h,direction),time,'minute');observe(excursionValue(position,l,direction),time,'minute');
    const closeValue=excursionValue(position,c,direction);
    close(closeValue,time+minute,time);
    if(point)Object.assign(point,{status:'estimated',reason:null,value:closeValue,referenceTime:time+minute,referencePrice:c});
  }
  if(to>from)for await(const chunk of read(EXCURSION_SERIES,from,to)){
    if(!current())return null;
    if(chunk.series!==EXCURSION_SERIES||chunk.interval!==minute||chunk.availableAfterMs!==minute||!Number.isSafeInteger(chunk.start)||chunk.start%minute||
       !Array.isArray(chunk.fields)||!chunk.status||!Array.isArray(chunk.columns))throw new Error('保存済み価格データの形式が不正です。');
    const indexes=['open','high','low','close'].map(k=>chunk.fields.indexOf(k));
    if(indexes.some(i=>i<0||chunk.columns[i]?.length!==chunk.status.length))throw new Error('保存済み価格データの列が不正です。');
    for(let i=0;i<chunk.status.length;i++){
      const time=chunk.start+i*minute;
      if(time<from||time>=to)continue;
      if(time<cursor)throw new Error('保存済み価格データの時刻が重複しています。');
      while(cursor<time){process(cursor,MARKET_STATUS.pending);cursor+=minute;}
      process(time,chunk.status[i],indexes.map(j=>chunk.columns[j][i]));cursor=time+minute;
    }
    progress(Math.min(1,(cursor-from)/Math.max(1,to-from)));
  }
  if(!current())return null;
  while(cursor<to){process(cursor,MARKET_STATUS.pending);cursor+=minute;}
  // Endpoint minute when the exit/now is not on a minute boundary is not a fully observed price candle.
  const lost=counts.eligible-counts.price;
  const comparable=lost===0&&!plan.unknownGross&&counts.price>0;
  let ratio=null;
  if(comparable&&plan.status==='Closed'&&plan.gross!==null&&plan.gross>=0&&mfe?.value>0){const candidate=plan.gross/mfe.value*100;if(Number.isFinite(candidate)&&candidate<=100)ratio=candidate;}
  return {mfe,mae,counts,bins,binMs,ratio,comparable,checkpoints};
}
