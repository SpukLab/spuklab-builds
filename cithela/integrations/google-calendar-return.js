// Strip the private Calendar callback fragment before any auth SDK processes URL state.
// Keep it only in this page's memory. Never persist authorization codes.
(function(){
 const fragment=new URLSearchParams(location.hash.slice(1));
 if(fragment.get('calendarReturn')!=='1')return;
 const state=fragment.get('calendarState')||'',code=fragment.get('calendarCode')||'';
 window.CithelaCalendarReturn=fragment.get('calendarError')?{denied:true}:{state,code};
 history.replaceState(null,'',location.pathname+location.search);
})();
