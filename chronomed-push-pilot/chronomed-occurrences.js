/* Shared local occurrence rules for the ChronoMed staging build. */
(() => {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  function dateKey(day) {
    return [day.getFullYear(),pad(day.getMonth()+1),pad(day.getDate())].join('-');
  }
  function occurrenceKey(day, medId, time) {
    return 'local-v1:'+dateKey(day)+':'+encodeURIComponent(String(medId)).replace(/'/g,'%27')+':'+time;
  }
  function occurrences(db, day) {
    const date=dateKey(day), rows=[];
    for(const m of db.meds||[]) {
      if(!m.days.includes(day.getDay())||(m.endDate && date>m.endDate))continue;
      for(const t of new Set(m.times)) {
        if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))continue;
        const [h,min]=t.split(':').map(Number), dd=new Date(day);
        dd.setHours(h,min,0,0);
        if(dd.getHours()!==h||dd.getMinutes()!==min)continue;
        const dk=occurrenceKey(day,m.id,t), value=db.doses?.[dk];
        rows.push({m,t,dk,dd,status:value==='taken'||value==='skip'?value:'pending'});
      }
    }
    return rows.sort((a,b)=>a.dd-b.dd);
  }
  function nextChronoDose(db, day, now) {
    const next=occurrences(db,day).find(row=>row.status==='pending'&&row.dd.getTime()>now);
    return next?next.dd.getTime():null;
  }
  globalThis.ChronoOccurrences=Object.freeze({dateKey,occurrenceKey,occurrences,nextChronoDose});
})();
