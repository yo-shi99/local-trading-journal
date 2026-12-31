// Independent modal for D-1. Opening it never synchronizes market data.
let excursionView=null;
const excursionDialog=document.createElement('dialog');
excursionDialog.id='trade-excursion-dialog';
excursionDialog.setAttribute('aria-labelledby','excursion-title');
excursionDialog.innerHTML=`<header class="excursion-header"><h2 id="excursion-title">BTC 損益分析</h2><button type="button" id="excursion-close">閉じる</button></header>
<nav class="excursion-tabbar" aria-label="損益分析の表示切替"><button type="button" id="excursion-tab-trend" aria-controls="excursion-panel-trend" aria-pressed="true">損益推移</button><button type="button" id="excursion-tab-time" aria-controls="excursion-panel-time" aria-pressed="false">時間分析</button></nav>
<div id="excursion-context"></div>
<p id="excursion-status" role="status" aria-live="polite"></p>
<div id="excursion-confirm" hidden><p>BTC数量・USD系決済通貨の線形取引であり、GRVT参考価格との比較が適切な場合のみ分析できます。逆建て・契約枚数・その他通貨の換算はしません。</p><button type="button" id="excursion-confirm-button">参考値で分析する</button></div>
<section id="excursion-panel-trend" aria-label="損益推移"><section id="excursion-metrics" class="excursion-metrics" aria-label="損益指標"></section>
<div id="excursion-net" class="excursion-net" hidden></div>
<section id="excursion-result" hidden><div class="excursion-chart-card"><h3>推定 Gross 損益（GRVT参考価格）</h3><p id="excursion-legend"></p><div id="excursion-plot"></div><p class="excursion-caption">Entryからの経過時間</p></div>
<div class="excursion-ratio"><p>利益確保率（実績Gross ÷ 推定MFE）</p><div><progress id="excursion-progress" max="100" hidden></progress><strong id="excursion-ratio-value"></strong></div></div></section></section>
<section id="excursion-panel-time" aria-label="時間分析" hidden>
<p id="excursion-time-unavailable">分析結果はまだありません。</p>
<div id="excursion-time-data" hidden>
<section class="excursion-time-card"><header><h3>経過時間別損益</h3><small>推定 Gross</small></header><div id="excursion-time-rows"></div></section>
<section class="excursion-time-card"><h3>時間損切りシミュレーション</h3>
<div id="excursion-time-mode" role="group" aria-label="判定方式"><button type="button" data-time-mode="loss" aria-pressed="true">時間損切り</button><button type="button" data-time-mode="all" aria-pressed="false">時間決済</button></div>
<p class="excursion-time-explain" id="excursion-time-rule"></p>
<div id="excursion-time-choice" role="group" aria-label="判定時間">${EXCURSION_CHECKPOINTS.map(n=>`<button type="button" data-time-minutes="${n}" aria-pressed="${n===30}" aria-label="${n}分">${n>=60?n/60+'h':n+'m'}</button>`).join('')}</div>
<div id="excursion-time-simulation"></div>
<p class="excursion-time-explain">指定時刻に1回判定。GRVT参考価格・手数料なしの推定。</p>
</section></div></section>
<div class="excursion-actions"><button type="button" id="excursion-details-toggle" aria-controls="excursion-details" aria-expanded="false" hidden>詳細・計算条件</button><button type="button" id="excursion-reload" hidden>保存済みデータ再読込</button><button type="button" id="excursion-cancel" hidden>読込中止</button></div>
<section id="excursion-details" hidden></section><p class="excursion-footnote">端末内データのみ。実績損益は変更しません。</p>`;
document.body.append(excursionDialog);
const excEl=id=>document.getElementById('excursion-'+id);
function excursionMoney(value){
  if(!Number.isFinite(value))return '—';
  const sign=value>0?'+':value<0?'−':'', n=Math.abs(value);
  const amount=n>=100000||n>0&&n<.0001?n.toExponential(2).replace('e+','e'):n.toLocaleString('en-US',{maximumFractionDigits:n>0&&n<.01?4:2});
  return sign+'$'+amount;
}
function excursionExact(value){return Number.isFinite(value)?String(value)+' USD系相当':'未確定';}
function excursionElapsed(ms){
  const seconds=Math.max(0,Math.floor(ms/1000)),m=Math.floor(seconds/60),h=Math.floor(m/60),d=Math.floor(h/24);
  return [d?d+'日':'',h%24?h%24+'h':'',m%60?m%60+'m':'',seconds%60?seconds%60+'s':''].join('')||'0s';
}
function excursionTime(time,offset){
  if(!Number.isFinite(time))return '—';
  const d=new Date(time+offset*MARKET_MINUTE),iso=d.toISOString();
  return iso.slice(0,10)+' '+iso.slice(11,19);
}
function excursionPeriod(p){
  const first=excursionTime(p.start,p.offset),last=excursionTime(p.end,p.offset);
  return first.slice(0,16)+' – '+(first.slice(0,10)===last.slice(0,10)?last.slice(11,16):last.slice(0,16))+' '+excursionOffset(p.offset);
}
function excursionOffset(offset){return Number.isInteger(offset)?'UTC'+(offset<0?'−':'+')+String(Math.floor(Math.abs(offset)/60)).padStart(2,'0')+':'+String(Math.abs(offset)%60).padStart(2,'0'):'';}
function excursionMetric(label,value,note,actual=false){return `<div><span>${escHtml(label)}</span><strong class="${value>0?'excursion-positive':value<0?'excursion-negative':''}" title="${escHtml(actual?(Number.isFinite(value)?String(value)+' 登録実績':'未確定'):excursionExact(value))}">${escHtml(excursionMoney(value))}</strong><small>${escHtml(note)}</small></div>`;}
const EXCURSION_POINT_REASONS={execution:'約定と重複',partial:'保有期間外の足',flat:'残数量なし',unknownGross:'Gross未確定',pending:'価格未取得',missing:'価格欠損',expired:'提供範囲外',invalid:'価格検証失敗',zeroNoPrice:'取引ゼロ・価格なし'};
function excursionPointLabel(point){
  if(point.status==='estimated')return excursionMoney(point.value);
  if(point.status==='closed')return '決済済み';
  if(point.status==='future')return '未到達';
  return '判定不可';
}
function excursionPointReason(point){
  if(point.status==='estimated')return '確定足の終値';
  if(point.status==='closed')return '実際の決済が先行または同時';
  if(point.status==='future')return '読込時点で判定時間に未到達';
  return EXCURSION_POINT_REASONS[point.reason]??'観測不可';
}
function excursionTimeMetric(label,value,note=''){
  return `<div><span>${escHtml(label)}</span><strong class="${value>0?'excursion-positive':value<0?'excursion-negative':''}" title="${escHtml(excursionExact(value))}">${escHtml(excursionMoney(value))}</strong>${note?`<small>${escHtml(note)}</small>`:''}</div>`;
}
function excursionTimeDetails(plan,result){
  if(!result)return '';
  return `<h3>時間分析の判定時刻と参照値</h3><p>Entryからの指定時間を超えない直近の確定1分足のみ。価格欠損を古い足で埋めず、対象足の始端から判定時刻まで（両端を含む）に約定がある場合は判定不可。判定後の約定は判定値に使いません。時刻は ${escHtml(excursionOffset(plan.offset))}。</p><dl class="excursion-time-details">${result.checkpoints.map(point=>`<div><dt>${escHtml(excursionElapsed(point.minutes*MARKET_MINUTE))}</dt><dd>判定 ${escHtml(excursionTime(point.time,plan.offset))}<br>${point.status==='estimated'?`参照終値 ${escHtml(excursionTime(point.referenceTime,plan.offset))}<br>価格 ${escHtml(String(point.referencePrice))}・Gross ${escHtml(excursionExact(point.value))}`:escHtml(excursionPointReason(point))}</dd></div>`).join('')}</dl><p>実績との比較は最終Gross確定済みClosedのみ。仮想決済手数料・スリッページは未反映。実際の決済が先行、または時間損切り条件が不成立の場合は最終登録Grossをそのまま使用します。将来の取引や指値を生成しません。</p>`;
}
function renderExcursionTime(){
  const view=excursionView,plan=view?.plan,result=view?.result;
  excEl('time-data').hidden=!result;
  excEl('time-unavailable').hidden=!!result;
  if(!result){
    excEl('time-rows').replaceChildren();
    excEl('time-simulation').replaceChildren();
    excEl('time-unavailable').textContent=plan?.reason?'分析できないため、時間判定はありません。':'分析結果はまだありません。';
    return;
  }
  const max=Math.max(0,...result.checkpoints.map(p=>Math.abs(p.value??0)));
  excEl('time-rows').innerHTML=result.checkpoints.map(p=>{
    const estimated=p.status==='estimated',width=estimated&&max>0?Math.abs(p.value)/max*50:0;
    const bar=estimated?`<span class="excursion-time-bar ${p.value>=0?'pos':'neg'}" style="width:${width}%"></span>`:'';
    const note=estimated?excursionExact(p.value)+' · 参照 '+excursionTime(p.referenceTime,plan.offset):excursionPointReason(p);
    return `<div class="excursion-time-row" data-checkpoint="${p.minutes}" data-status="${escHtml(p.status)}"><span>${escHtml(excursionElapsed(p.minutes*MARKET_MINUTE))}</span><span class="excursion-time-track" aria-hidden="true">${bar}</span><strong class="${estimated&&p.value>0?'excursion-positive':estimated&&p.value<0?'excursion-negative':estimated?'':'excursion-time-missing'}" title="${escHtml(note)}">${escHtml(excursionPointLabel(p))}</strong></div>`;
  }).join('');
  for(const button of excEl('time-mode').querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.timeMode===view.mode));
  for(const button of excEl('time-choice').querySelectorAll('button'))button.setAttribute('aria-pressed',String(Number(button.dataset.timeMinutes)===view.minutes));
  excEl('time-rule').textContent=view.mode==='loss'?'判定時の推定Grossがゼロ以下なら全決済':'判定時の損益にかかわらず全決済';
  const point=result.checkpoints.find(p=>p.minutes===view.minutes),sim=excursionSimulate(plan,point,view.mode);
  const labels={triggered:'成立', 'not-triggered':'不成立',closed:'実決済が先',future:'未到達',unavailable:'判定不可'};
  const valueNote=point.status==='estimated'?`参照：${excursionTime(point.referenceTime,plan.offset)}（足終端）` :excursionPointReason(point);
  const actualNote=sim.actual===null?(plan.status==='Open'?'保有中・最終実績なし':'最終Gross未確定'):'登録実績';
  const simulatedNote=sim.status==='triggered'?'全決済の推定':sim.status==='closed'||sim.status==='not-triggered'?(sim.actual===null?'最終実績未確定':'実績を維持'):'判定できません';
  const diffNote=sim.difference===null?(sim.actual!==null&&sim.simulated!==null?'差額が数値表現範囲外':'比較可能な最終Grossなし・または判定不可'):'仮想結果 − 実績';
  excEl('time-simulation').innerHTML=`<div class="excursion-time-decision"><span>判定時の推定損益</span><strong class="${point.value>0?'excursion-positive':point.value<0?'excursion-negative':''}" title="${escHtml(excursionExact(point.value))}">${escHtml(excursionPointLabel(point))}</strong><small>${escHtml(valueNote)}<br>判定：${escHtml(excursionTime(point.time,plan.offset))}</small><span>決済条件</span><strong class="excursion-time-state" data-state="${escHtml(sim.status)}">${escHtml(labels[sim.status])}</strong></div>
<div class="excursion-time-values">${excursionTimeMetric('最終Gross（実績）',sim.actual,actualNote)}${excursionTimeMetric('仮想結果（Gross）',sim.simulated,simulatedNote)}${excursionTimeMetric('実績との損益差',sim.difference,diffNote)}</div>`;
}
function renderExcursionTabs(){
  const tab=excursionView?.tab??'trend';
  for(const name of ['trend','time']){
    excEl('tab-'+name).setAttribute('aria-pressed',String(tab===name));
    excEl('panel-'+name).hidden=tab!==name;
  }
}
function renderExcursionPlan(plan,result){
  const p=plan,r=result;
  const info=[p.symbol,p.direction,p.status].filter(Boolean).join(' · ');
  excEl('context').innerHTML=`<strong>${escHtml(info)}</strong>${p.start!==null&&p.end!==null?`<p>${escHtml(excursionPeriod(p))} · ${escHtml(excursionElapsed(p.end-p.start))}</p>`:''}<p>GRVT 約定価格・1分足（推定）<br>USD系同額比較・実際の会場価格は非保証</p>`;
  const note=x=>x?((r?.counts.price?'推定':'約定のみ')+' · '+excursionElapsed(x.time-p.start)+(x.kind==='minute'?'足':'約定')):'観測なし';
  excEl('metrics').innerHTML=excursionMetric('最大利益 MFE',r?.mfe?.value,note(r?.mfe))+excursionMetric('最大損失 MAE',r?.mae?.value,note(r?.mae))+
    excursionMetric(p.status==='Open'?'実現 Gross':'最終 Gross',p.gross,Number.isFinite(p.gross)?'登録実績':'未確定',true);
  excEl('net').hidden=false;
  excEl('net').innerHTML=`<span>${p.status==='Open'?'実現':'最終'} Net P&L（実績）</span><strong class="${p.net>0?'excursion-positive':p.net<0?'excursion-negative':''}" title="${escHtml(Number.isFinite(p.net)?String(p.net)+' 登録実績':'未確定')}">${Number.isFinite(p.net)?escHtml(excursionMoney(p.net)):'未確定'}</strong>`;
  if(Number.isFinite(p.registered))excEl('net').innerHTML+=`<span>登録損益（Gross・Net不明）</span><strong>${escHtml(excursionMoney(p.registered))}</strong>`;
  excEl('result').hidden=!r;excEl('details-toggle').hidden=false;
  const c=r?.counts;
  if(c){
    const unknown=c.eligible-c.price;
    excEl('status').className=unknown||!c.price?'excursion-warn':'excursion-ok';
    excEl('status').textContent=(unknown?'欠損・不明あり：観測範囲のみ':c.price?'対象確定足を読取':'市場価格の観測なし')+`（${c.price} / ${c.eligible}分）\n約定分・未完了分を除外。`+(unknown?' 観測できない区間の極値は不明。':' 1分足の極値・時刻は推定。');
    if(!c.price)excEl('status').textContent+=' 約定時点のみ。';
    excEl('legend').textContent=r.binMs>MARKET_MINUTE?'線：区間最終 · 縦線：観測範囲 · 点：極値':'線：1分終値／約定 · 点：観測極値';
    excEl('legend').textContent+=' · 網掛け：未観測/除外';
    excEl('plot').innerHTML=excursionSvg(p,r);
    const ratio=r.ratio;
    excEl('progress').hidden=ratio===null;
    if(ratio!==null)excEl('progress').value=ratio;
    excEl('ratio-value').textContent=ratio!==null?ratio.toFixed(1)+'%':p.status!=='Closed'?'対象外（保有中）':!r.comparable?'対象外（観測不足・不明）':p.gross===null?'対象外（Gross未確定）':p.gross<0?'対象外（損失決済）':'対象外（MFEなし）';
  }
  const exact=(v)=>v?`${excursionExact(v.value)} · ${excursionTime(v.time,p.offset)}${v.kind==='minute'?' の1分足内（発生秒不明）':' 登録約定時点'}`:'未確定';
  excEl('details').innerHTML=`<h3>計算条件・観測の内訳</h3><p>${escHtml(p.compatibility.reason)} 数量はBTC、価格と損益は同じUSD系決済通貨の線形取引が前提です。GRVT BTC_USDT_Perpの参考価格を用い、換算・レバレッジ補正はしません。</p><p>確定Gross＋(参考価格−残ポジション平均建値)×残数量。Shortは価格差を逆にします。手数料は推定値に含めません。約定分は足の高安・終値を利用せず、登録約定価格で前後を評価。登録された時刻精度を使用します。</p><p>確保率は観測全対象足・Grossが揃い、正のMFEと非負の最終Grossがある場合のみ。約定分・未完了分は対象外なので真の最大利益は不明です。</p>${p.baselineUsed?'<p>旧Entryを既存の読み取り専用baselineとして使用。</p>':''}${c?`<dl>${Object.entries({対象確定足:c.eligible,観測価格足:c.price,約定分除外:c.execution,境界・未完了:c.partial,残数量ゼロ:c.flat,正常取引ゼロ:c.zero,価格なしの正常取引ゼロ:c.zeroNoPrice,未取得:c.pending,応答になし:c.missing,提供範囲外:c.expired,検証失敗:c.invalid,Gross未確定:c.unknownGross}).map(([k,v])=>`<div><dt>${escHtml(k)}</dt><dd>${v}分</dd></div>`).join('')}</dl><p>保有区間：${escHtml(excursionTime(p.start,p.offset)+' – '+excursionTime(p.end,p.offset)+' '+excursionOffset(p.offset))}（登録時刻）</p><p>MFE：${escHtml(exact(r.mfe))}<br>MAE：${escHtml(exact(r.mae))}<br>登録Gross：${escHtml(Number.isFinite(p.gross)?String(p.gross):'未確定')}<br>登録Net：${escHtml(Number.isFinite(p.net)?String(p.net):'未確定')}</p><p>${r.binMs>MARKET_MINUTE?'描画だけを最大180区間に縮約。極値計算は全対象1分足。網掛けは欠損・未完了・約定分・数量ゼロのある区間。':'網掛けは未観測・除外区間。'} 保有期間上限90日、読込は日別。</p>`:''}${excursionTimeDetails(p,r)}`;
  renderExcursionTime();
}
function excursionSvg(p,r){
  const W=336,H=172,L=6,R=268,T=10,B=140,span=Math.max(1,p.end-p.start);
  const low=Math.min(0,r.mae?.value??0),high=Math.max(0,r.mfe?.value??0),scale=Math.max(Math.abs(low),Math.abs(high),1e-300);
  const a=low/scale,b=high/scale;
  const y=n=>a===b?(T+B)/2:B-((n/scale-a)/(b-a))*(B-T);
  const x=time=>L+Math.max(0,Math.min(1,(time-p.start)/span))*(R-L);
  const axis=n=>n===0?'0':Math.abs(n)>=1e7||Math.abs(n)<.01?n.toExponential(2).replace('e+','e'):n.toLocaleString('en-US',{maximumFractionDigits:2});
  let path='',previous=false,shades='',ranges='',dots='';
  r.bins.forEach((bin,i)=>{
    const from=p.start+i*r.binMs,to=Math.min(p.end,from+r.binMs),left=x(from),right=x(to);
    if(bin.gap&&right>left)shades+=`<rect class="excursion-gap" x="${left}" y="${T}" width="${right-left}" height="${B-T}"/>`;
    if(bin.min!==null&&r.binMs>MARKET_MINUTE){const middle=(left+right)/2;ranges+=`<line class="excursion-range" x1="${middle}" x2="${middle}" y1="${y(bin.min)}" y2="${y(bin.max)}"/>`;}
    if(bin.last!==null){const px=x(bin.lastTime),py=y(bin.last);path+=`${previous&&!bin.gap?'L':'M'}${px} ${py} `;if(!previous||bin.gap)dots+=`<circle class="excursion-line-dot" cx="${px}" cy="${py}" r="1.8"/>`;previous=!bin.gap;}else previous=false;
  });
  const mark=(m,k)=>m?`<circle class="excursion-${k}-mark" cx="${x(m.time+(m.kind==='minute'?MARKET_MINUTE/2:0))}" cy="${y(m.value)}" r="3.2"><title>${escHtml(k.toUpperCase()+' '+excursionExact(m.value)+(m.kind==='minute'?'（1分足内）':'（約定時点）'))}</title></circle>`:'';
  const ticks=[...new Set([low,0,high])].filter((n,i,arr)=>n===0||Math.abs(y(n)-y(0))>13);
  if(!r.mfe&&!r.mae)return '<p>観測できる損益がありません。</p>';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="保有中の推定Gross損益と観測極値。網掛けは未観測または除外区間。">${shades}${ticks.map(n=>`<line class="excursion-grid ${n===0?'excursion-zero':''}" x1="${L}" x2="${R}" y1="${y(n)}" y2="${y(n)}"/><text x="${R+4}" y="${y(n)+3}" textLength="${axis(n).length>9?61:Math.min(61,axis(n).length*5.5)}" lengthAdjust="spacingAndGlyphs">${axis(n)}<title>${escHtml(excursionExact(n))}</title></text>`).join('')}${ranges}<path class="excursion-line" d="${path}"/>${dots}${mark(r.mfe,'mfe')}${mark(r.mae,'mae')}<text x="${L}" y="${B+17}">Entry</text>${span>=2*MARKET_MINUTE?`<text x="${(L+R)/2}" text-anchor="middle" y="${B+17}">${excursionElapsed(span/2)}</text>`:''}<text x="${R}" text-anchor="end" y="${B+17}">${p.status==='Closed'?'Exit':'現在'}</text></svg>`;
}
function excursionDetails(open){excEl('details').hidden=!open;excEl('details-toggle').setAttribute('aria-expanded',String(open));}
async function refreshExcursion(){
  const view=excursionView;if(!view||!excursionDialog.open)return;
  const request=++view.request,current=()=>excursionView===view&&excursionDialog.open&&view.request===request;view.plan=null;view.result=null;
  excEl('status').className='';excEl('status').textContent='保存済み市場データを読み込み中…';
  excEl('cancel').hidden=false;excEl('reload').hidden=true;excEl('confirm').hidden=true;excEl('details-toggle').hidden=true;excursionDetails(false);excEl('result').hidden=true;excEl('metrics').replaceChildren();excEl('net').hidden=true;excEl('context').replaceChildren();renderExcursionTime();
  try{
    const offset=(await marketSetting('offset'))??540;
    if(!current())return;
    const plan=excursionPlan(view.trade,offset,Date.now(),view.confirmed);view.plan=plan;view.result=null;
    renderExcursionPlan(plan,null);
    if(plan.reason){excEl('status').className='excursion-warn';excEl('status').textContent=plan.reason;excEl('confirm').hidden=!plan.needsConfirmation;return;}
    const result=await excursionAnalyze(plan,{current,progress:n=>{if(current())excEl('status').textContent='保存済み市場データを読み込み中… '+Math.round(n*100)+'%';}});
    if(!current()||!result)return;
    view.result=result;renderExcursionPlan(plan,result);
  }catch(error){if(current()){excEl('status').className='excursion-warn';excEl('status').textContent='分析できません：'+(error?.message||'読取失敗');}}
  finally{if(current()){excEl('cancel').hidden=true;excEl('reload').hidden=!!view.plan?.reason; if(!view.plan)excEl('reload').hidden=false;}}
}
function openTradeExcursion(trade){
  if(excursionDialog.open)return;
  excursionView={trade,request:0,confirmed:false,plan:null,result:null,tab:'trend',mode:'loss',minutes:30};renderExcursionTabs();excursionDialog.showModal();excursionDialog.scrollTop=0;refreshExcursion();
}
function closeTradeExcursion(){excursionView=null;if(excursionDialog.open)excursionDialog.close();}
excursionDialog.addEventListener('cancel',e=>{e.preventDefault();closeTradeExcursion();});
excursionDialog.addEventListener('close',()=>{if(!excursionDialog.open)excursionView=null;});
excEl('close').onclick=closeTradeExcursion;
excEl('reload').onclick=refreshExcursion;
excEl('confirm-button').onclick=()=>{if(excursionView){excursionView.confirmed=true;refreshExcursion();}};
excEl('details-toggle').onclick=()=>excursionDetails(excEl('details').hidden);
excEl('cancel').onclick=()=>{if(excursionView){excursionView.request++;excursionView.result=null;}excEl('cancel').hidden=true;excEl('reload').hidden=false;excEl('result').hidden=true;excEl('status').className='excursion-warn';excEl('status').textContent='読み込みを中止しました。保存データは変更していません。';renderExcursionTime();};
for(const name of ['trend','time'])excEl('tab-'+name).onclick=()=>{if(excursionView){excursionView.tab=name;renderExcursionTabs();}};
excEl('time-mode').addEventListener('click',e=>{const mode=e.target.closest('[data-time-mode]')?.dataset.timeMode;if(excursionView?.result&&['all','loss'].includes(mode)){excursionView.mode=mode;renderExcursionTime();}});
excEl('time-choice').addEventListener('click',e=>{const minutes=Number(e.target.closest('[data-time-minutes]')?.dataset.timeMinutes);if(excursionView?.result&&EXCURSION_CHECKPOINTS.includes(minutes)){excursionView.minutes=minutes;renderExcursionTime();}});
