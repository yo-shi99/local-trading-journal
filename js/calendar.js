const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_NAMES   = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

// curMonth is set to today initially; _initCalendarMonth() restores any
// persisted position after IndexedDB is ready (called during app init).
let curMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

async function _initCalendarMonth() {
  const saved = await dbGetSetting('tj-cal-month');
  if (saved) {
    const parts = String(saved).split('-');
    if (parts.length === 2) {
      curMonth = new Date(parseInt(parts[0]), parseInt(parts[1]), 1);
    }
  }
}

function renderCalendar() {
  const trades = applyGlobalFilter(load());
  const yr     = curMonth.getFullYear();
  const mo     = curMonth.getMonth();
  const today  = new Date();

  document.getElementById('month-label').textContent = `${MONTH_NAMES[mo]} ${yr}`;

  // build date → pnl/count map using sell-leg dates (FIFO realized P&L)
  const map = {};
  const monthPrefix = `${yr}-${String(mo + 1).padStart(2,'0')}`;
  let monthlyPnl = 0, monthlyRisk = 0, monthlyRiskMissing = false;
  const incompleteDates = new Set();
  const getDay = date => (map[date] ||= { pnl: 0, risk: 0, riskMissing: false, fullCount: 0, partialCount: 0, hasPnl: false });
  for (const t of trades) {
    const realizations = getNetPnlByDate(t);
    const riskByDate = getRiskByDate(t);
    // The final close date is independent of earlier partial realization dates.
    const resolved=getResolvedTradeState(t),closedDate=resolved.isValid&&resolved.status==='Closed'?resolved.lastExitDatetime?.split('T')[0]:null;
    for (const date of getNetPendingDates(t, resolved)) {
      incompleteDates.add(date);
      getDay(date);
    }
    if (closedDate) getDay(closedDate).fullCount++;
    if (resolved.isValid && resolved.source === 'events') {
      const partialDates = new Set(t.events.filter(e=>['Partial TP','Partial SL'].includes(e.type)).map(e=>e.datetime.split('T')[0]));
      for (const date of partialDates) getDay(date).partialCount++;
    }
    for (const [date, pnl] of Object.entries(realizations)) {
      getDay(date).hasPnl = true;
      map[date].pnl  += pnl;
      const risk = riskByDate[date];
      const hasRisk = Number.isFinite(risk) && risk > 0;
      if (hasRisk) map[date].risk += risk;
      else map[date].riskMissing = true;
      if (date.startsWith(monthPrefix)) {
        monthlyPnl  += pnl;
        if (hasRisk) monthlyRisk += risk;
        else monthlyRiskMissing = true;
      }
    }
  }

  // build date → count of trades taken (entered) that day but NOT closed the same day
  const takenMap = {};
  for (const t of trades) {
    const state = getResolvedTradeState(t);
    if (!state.isValid) continue;
    const entryDate = getTradeEntryDatetime(t).split('T')[0];
    if (!entryDate) continue;
    const closedOnEntryDate = state.status === 'Closed' && state.lastExitDatetime?.split('T')[0] === entryDate;
    if (!closedOnEntryDate) {
      takenMap[entryDate] = (takenMap[entryDate] || 0) + 1;
    }
  }

  const pnlEl  = document.getElementById('monthly-pnl');
  const coverage = getPeriodFinancials(trades,monthPrefix+'-01',monthPrefix+'-31');
  const monthlyIncomplete = [...incompleteDates].some(date => date.startsWith(monthPrefix));
  const monthlyPct = !monthlyIncomplete && !monthlyRiskMissing && monthlyRisk > 0 ? (monthlyPnl / monthlyRisk) * 100 : null;
  pnlEl.innerHTML = 'Net P&L ' + periodPnlLabel(coverage.netRealizedPnl,coverage.coverage.net) +
    (monthlyPct !== null ? ` <span class="monthly-pct" title="${RISK_BASIS_HINT}">${fmtPnlPct(monthlyPct)}</span>` : '');
  pnlEl.className   = 'monthly-pnl ' + (monthlyPnl > 0 ? 'pos' : monthlyPnl < 0 ? 'neg' : 'neu');

  const firstDow    = new Date(yr, mo, 1).getDay();
  const daysInMonth = new Date(yr, mo + 1, 0).getDate();
  const prevDays    = new Date(yr, mo, 0).getDate();

  let html = DAY_NAMES.map(d => `<div class="day-hdr">${d}</div>`).join('');

  // prev-month padding
  for (let i = firstDow - 1; i >= 0; i--) {
    html += `<div class="day-cell other-month"><div class="day-num">${prevDays - i}</div></div>`;
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const ds   = `${yr}-${String(mo + 1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const info      = map[ds];
    const takenInfo = takenMap[ds];
    const isToday   = today.getFullYear() === yr && today.getMonth() === mo && today.getDate() === d;
    let cls = 'day-cell';
    if (isToday)     cls += ' is-today';
    const incomplete = incompleteDates.has(ds);
    if (info?.hasPnl && !incomplete) cls += info.pnl >= 0 ? ' win-day' : ' loss-day';
    else if (takenInfo) cls += ' open-day';

    const numHtml   = `<div class="day-num">${d}</div>`;
    const dayPct    = info && !incomplete && !info.riskMissing && info.risk > 0 ? (info.pnl / info.risk) * 100 : null;
    const pnlHtml   = info ? `
      <div class="day-pnl ${info.pnl >= 0 ? 'pos' : 'neg'}">
        ${!info.hasPnl ? '未確定' : journalNumber(info.pnl,'pnl') + (incomplete ? '（部分集計）' : '')}
        ${dayPct !== null ? `<span class="day-pct" title="${RISK_BASIS_HINT}">${fmtPnlPct(dayPct)}</span>` : ''}
      </div>
      ${info.fullCount    ? `<div class="day-count">${info.fullCount} close trade${info.fullCount !== 1 ? 's' : ''}</div>` : ''}
      ${info.partialCount ? `<div class="day-count day-partial">${info.partialCount} partial close${info.partialCount !== 1 ? 's' : ''}</div>` : ''}` : '';
    const takenHtml = takenInfo ? `

      <div class="day-open-count">${takenInfo} taken trade${takenInfo !== 1 ? 's' : ''}</div>` : '';

    html += `<div class="${cls}" onclick="openDay('${ds}')">${numHtml}${pnlHtml}${takenHtml}</div>`;
  }

  // next-month padding
  const used = firstDow + daysInMonth;
  const rem  = used % 7;
  if (rem > 0) {
    for (let i = 1; i <= 7 - rem; i++) {
      html += `<div class="day-cell other-month"><div class="day-num">${i}</div></div>`;
    }
  }

  document.getElementById('cal-grid').innerHTML = html;
  renderWeeklySummary();
}

function renderWeeklySummary() {
  const trades  = applyGlobalFilter(load());
  const yr      = curMonth.getFullYear();
  const mo      = curMonth.getMonth();
  const firstDow    = new Date(yr, mo, 1).getDay();
  const daysInMonth = new Date(yr, mo + 1, 0).getDate();

  const monthPrefix = `${yr}-${String(mo + 1).padStart(2,'0')}`;
  const monthStartIso = `${monthPrefix}-01`;
  const monthEndIso   = `${monthPrefix}-${String(daysInMonth).padStart(2,'0')}`;

  const weeks = [];
  let dayOffset = 1 - firstDow; // day-of-month for the Sunday of row 1

  while (dayOffset <= daysInMonth) {
    const weekStart = new Date(yr, mo, dayOffset);
    const weekEnd   = new Date(yr, mo, dayOffset + 6);

    // ISO strings for reliable comparison
    const startIso = isoDate(weekStart);
    const endIso   = isoDate(weekEnd);

    // Clamp to current month so pills only reflect this month's trades
    const clampedStart = startIso < monthStartIso ? monthStartIso : startIso;
    const clampedEnd   = endIso   > monthEndIso   ? monthEndIso   : endIso;

    // Aggregate realized P&L by sell date within this week (month-only)
    let pnl = 0, risk = 0, riskMissing = false;
    const dayPnl = {};
    const incomplete = new Set();
    const tradeIds = new Set();
    for (const t of trades) {
      const realizations = getNetPnlByDate(t);
      const riskByDate = getRiskByDate(t);
      for (const date of getNetPendingDates(t)) if (date >= clampedStart && date <= clampedEnd) {
        incomplete.add(date);
        tradeIds.add(t.id);
      }
      for (const [date, dp] of Object.entries(realizations)) {
        if (date >= clampedStart && date <= clampedEnd) {
          pnl  += dp;
          const dateRisk = riskByDate[date];
          if (Number.isFinite(dateRisk) && dateRisk > 0) risk += dateRisk;
          else riskMissing = true;
          dayPnl[date] = (dayPnl[date] || 0) + dp;
          tradeIds.add(t.id);
        }
      }
    }
    const tradeCount = tradeIds.size;
    const winDays    = Object.entries(dayPnl).filter(([date, p]) => !incomplete.has(date) && p > 0).length;
    const lossDays   = Object.entries(dayPnl).filter(([date, p]) => !incomplete.has(date) && p < 0).length;

    weeks.push({ startIso, endIso, tradeCount, pnl, risk, riskMissing, winDays, lossDays, incomplete: incomplete.size > 0, hasPnl: Object.keys(dayPnl).length > 0 });
    dayOffset += 7;
  }

  document.getElementById('weekly-summary').innerHTML = weeks.map((w, i) => {
    const pnlCls  = w.pnl > 0 ? 'pos' : w.pnl < 0 ? 'neg' : 'neu';
    const pnlStr  = !w.hasPnl ? '未確定' : journalNumber(w.pnl,'pnl') + (w.incomplete ? '（部分集計）' : '');
    const fmtDate = iso => {
      const [y, m, d] = iso.split('-');
      return new Date(+y, +m - 1, +d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    };
    const boxCls = w.hasPnl && !w.incomplete ? (w.pnl >= 0 ? 'week-win' : 'week-loss') : '';

    return `<div class="week-box ${boxCls}" onclick="openWeek('${w.startIso}','${w.endIso}')">
      <div class="week-label">Week ${i + 1}</div>
      <div class="week-dates">${fmtDate(w.startIso)} – ${fmtDate(w.endIso)}</div>
      ${w.tradeCount ? `
        <div class="week-pnl ${pnlCls}">${pnlStr}${!w.incomplete && !w.riskMissing && w.risk > 0 ? `<span class="week-pct" title="${RISK_BASIS_HINT}">${fmtPnlPct((w.pnl / w.risk) * 100)}</span>` : ''}</div>
        <div class="week-meta">${w.tradeCount} trade${w.tradeCount !== 1 ? 's' : ''} &bull; ${w.winDays}W ${w.lossDays}L</div>
      ` : `<div class="week-empty">No trades</div>`}
    </div>`;
  }).join('');
}

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function shiftMonth(dir) {
  curMonth = new Date(curMonth.getFullYear(), curMonth.getMonth() + dir, 1);
  dbPutSetting('tj-cal-month', `${curMonth.getFullYear()}-${curMonth.getMonth()}`).catch(console.error);
  renderCalendar();
  renderWeeklySummary();
}

function jumpToday() {
  curMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  dbDeleteSetting('tj-cal-month').catch(console.error);
  renderCalendar();
  renderWeeklySummary();
}
