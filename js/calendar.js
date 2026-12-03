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
  let monthlyPnl = 0, monthlyRisk = 0, monthlyHasPnl = false;
  const incompleteDates = new Set();
  const getDay = date => (map[date] ||= { pnl: 0, risk: 0, fullCount: 0, partialCount: 0, hasPnl: false });
  for (const t of trades) {
    const realizations = getRealizationsByDate(t);
    const riskByDate = getRiskByDate(t);
    // The final close date is independent of earlier partial realization dates.
    const resolved=getResolvedTradeState(t),closedDate=resolved.isValid&&resolved.status==='Closed'?resolved.lastExitDatetime?.split('T')[0]:null;
    for (const date of getIncompleteTradePnlDates(t, resolved)) {
      incompleteDates.add(date);
      getDay(date);
    }
    if (closedDate && !Object.hasOwn(realizations, closedDate)) getDay(closedDate).fullCount++;
    for (const [date, pnl] of Object.entries(realizations)) {
      getDay(date).hasPnl = true;
      map[date].pnl  += pnl;
      map[date].risk += riskByDate[date] || 0;
      if (date === closedDate) map[date].fullCount   += 1;
      else             map[date].partialCount += 1;
      if (date.startsWith(monthPrefix)) {
        monthlyHasPnl = true;
        monthlyPnl  += pnl;
        monthlyRisk += riskByDate[date] || 0;
      }
    }
  }

  // build date → count of trades taken (entered) that day but NOT closed the same day
  const takenMap = {};
  for (const t of trades) {
    if (hasResolvedTradeState(t) && !getResolvedTradeState(t).isValid) continue;
    const entryDate = getTradeEntryDatetime(t).split('T')[0];
    if(!entryDate)continue;
    const realizations = getRealizationsByDate(t);
    // Only show on entry day if it was NOT closed on that same day
    if (!Object.prototype.hasOwnProperty.call(realizations, entryDate)) {
      takenMap[entryDate] = (takenMap[entryDate] || 0) + 1;
    }
  }

  const pnlEl  = document.getElementById('monthly-pnl');
  const pnlAbs = journalAmount(monthlyPnl, trades);
  const monthlyIncomplete = [...incompleteDates].some(date => date.startsWith(monthPrefix));
  const monthlyPct = !monthlyIncomplete && monthlyRisk > 0 ? (monthlyPnl / monthlyRisk) * 100 : null;
  pnlEl.innerHTML = monthlyIncomplete && !monthlyHasPnl ? '未確定' : (monthlyPnl < 0 ? '-$' : '$') + pnlAbs + (monthlyIncomplete ? '（登録済み分）' : '') +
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
    if (info && !incomplete) cls += info.pnl >= 0 ? ' win-day' : ' loss-day';
    else if (takenInfo) cls += ' open-day';

    const numHtml   = `<div class="day-num">${d}</div>`;
    const dayPct    = info && !incomplete && info.risk > 0 ? (info.pnl / info.risk) * 100 : null;
    const pnlHtml   = info ? `
      <div class="day-pnl ${info.pnl >= 0 ? 'pos' : 'neg'}">
        ${incomplete && !info.hasPnl ? '未確定' : (info.pnl < 0 ? '-$' : '$') + journalAmount(info.pnl, trades) + (incomplete ? '（登録済み分）' : '')}
        ${dayPct !== null ? `<span class="day-pct" title="${RISK_BASIS_HINT}">${fmtPnlPct(dayPct)}</span>` : ''}
      </div>
      ${info.fullCount    ? `<div class="day-count">${info.fullCount} close trade${info.fullCount !== 1 ? 's' : ''}</div>` : ''}
      ${info.partialCount ? `<div class="day-count day-partial">${info.partialCount} partial close${info.partialCount !== 1 ? 's' : ''}</div>` : ''}` : '';
    const takenHtml = takenInfo ? `
      ${!info ? `<div class="day-open-pnl">$0</div>` : ''}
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
    let pnl = 0, risk = 0;
    const dayPnl = {};
    const incomplete = new Set();
    const tradeIds = new Set();
    for (const t of trades) {
      const realizations = getRealizationsByDate(t);
      const riskByDate = getRiskByDate(t);
      for (const date of getIncompleteTradePnlDates(t)) if (date >= clampedStart && date <= clampedEnd) {
        incomplete.add(date);
        tradeIds.add(t.id);
      }
      for (const [date, dp] of Object.entries(realizations)) {
        if (date >= clampedStart && date <= clampedEnd) {
          pnl  += dp;
          risk += riskByDate[date] || 0;
          dayPnl[date] = (dayPnl[date] || 0) + dp;
          tradeIds.add(t.id);
        }
      }
    }
    const tradeCount = tradeIds.size;
    const winDays    = Object.entries(dayPnl).filter(([date, p]) => !incomplete.has(date) && p > 0).length;
    const lossDays   = Object.entries(dayPnl).filter(([date, p]) => !incomplete.has(date) && p < 0).length;

    weeks.push({ startIso, endIso, tradeCount, pnl, risk, winDays, lossDays, incomplete: incomplete.size > 0, hasPnl: Object.keys(dayPnl).length > 0 });
    dayOffset += 7;
  }

  document.getElementById('weekly-summary').innerHTML = weeks.map((w, i) => {
    const pnlCls  = w.pnl > 0 ? 'pos' : w.pnl < 0 ? 'neg' : 'neu';
    const pnlStr  = w.incomplete && !w.hasPnl ? '未確定' : (w.pnl < 0 ? '-$' : '$') + journalAmount(w.pnl, trades) + (w.incomplete ? '（登録済み分）' : '');
    const fmtDate = iso => {
      const [y, m, d] = iso.split('-');
      return new Date(+y, +m - 1, +d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    };
    const boxCls = w.tradeCount && !w.incomplete ? (w.pnl >= 0 ? 'week-win' : 'week-loss') : '';

    return `<div class="week-box ${boxCls}" onclick="openWeek('${w.startIso}','${w.endIso}')">
      <div class="week-label">Week ${i + 1}</div>
      <div class="week-dates">${fmtDate(w.startIso)} – ${fmtDate(w.endIso)}</div>
      ${w.tradeCount ? `
        <div class="week-pnl ${pnlCls}">${pnlStr}${!w.incomplete && w.risk > 0 ? `<span class="week-pct" title="${RISK_BASIS_HINT}">${fmtPnlPct((w.pnl / w.risk) * 100)}</span>` : ''}</div>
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
