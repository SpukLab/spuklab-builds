// Public Google redirect receiver: no DB access, no OAuth exchange, no secret.
// Return code/state to CITHELA in a URL fragment (not sent to GitHub Pages).
// Completion still requires the original verified CITHELA owner session.
const app='https://spuklab.github.io/spuklab-builds/cithela/';
Deno.serve((req:Request)=>{
 const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
 if(req.method!=='GET')return new Response(null,{status:405,headers});
 const url=new URL(req.url),state=url.searchParams.get('state')||'',code=url.searchParams.get('code')||'';
 const valid=!url.searchParams.has('error')&&/^[A-Za-z0-9_-]{43}$/.test(state)&&code.length>0&&code.length<=2048;
 const fragment=new URLSearchParams(valid?{calendarReturn:'1',calendarState:state,calendarCode:code}:{calendarReturn:'1',calendarError:'denied'});
 return new Response(null,{status:303,headers:{...headers,Location:app+'#'+fragment.toString()}});
});
