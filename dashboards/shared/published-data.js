/* Shared readers for published dashboard data; never rewrite historical records. */
const DashboardData = (() => {
  const dateKey = value => {
    const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})(?:\.json)?$/);
    return match ? match[1] : null;
  };
  const dates = values => [...new Set((values || []).map(dateKey).filter(Boolean))].sort().reverse();
  const previousDay = value => new Date(Date.parse(value + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const recent = (value, now = Date.now()) => {
    const time = Date.parse(value);
    return Number.isFinite(time) && time <= now + 900000 && now - time <= 30 * 3600000;
  };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function observation(entry, kind) {
    const data = entry?.data;
    const exists = kind === 'terrain'
      ? data?.GroomingAreas?.some(area => area.Trails?.length)
      : data && (data.snowfall || data.baseDepth);
    if (!exists) return { available: false, recent: false };
    const timestamp = kind === 'terrain' ? data.Date : data.timestamp;
    return { available: true, recent: recent(timestamp), timestamp, date: entry.date,
      source: kind === 'snow' ? data.lastUpdated : data.Date };
  }
  function operatingSummary(summary, now = Date.now()) {
    if (!summary || !recent(summary.sourceLastUpdated, now)) return null;
    const outlook = recent(summary.outlook?.sourceLastUpdated, now) ? summary.outlook : summary;
    const labels = { open: 'Open reported', closed: 'Closed reported',
      'temporarily-closed': 'Temporarily closed', 'weekends-only': 'Weekends only' };
    const counts = [];
    for (const [key, label] of [['Trails', 'trails'], ['Lifts', 'lifts']]) {
      const open = summary['open' + key], total = summary['total' + key];
      if (Number.isInteger(open) && Number.isInteger(total) && total > 0 && open >= 0 && open <= total)
        counts.push(`${open}/${total} ${label} open`);
    }
    const planned = dateKey(outlook.openingDate);
    const upcoming = planned && planned > new Date(now).toISOString().slice(0, 10) &&
      ['closed', 'temporarily-closed'].includes(outlook.status);
    const title = upcoming ? 'Projected opening ' + new Date(planned + 'T12:00:00Z')
      .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
      : labels[outlook.status] || counts.shift();
    if (!title) return null;
    return { title, details: counts.join(' · '), source: [...new Set([summary.dataSource, outlook.dataSource].filter(Boolean))].join(' · ') };
  }
  return { dateKey, dates, previousDay, recent, escape, observation, operatingSummary };
})();
if (typeof module !== 'undefined') module.exports = DashboardData;
