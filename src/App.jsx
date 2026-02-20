import { useState, useEffect, useCallback } from "react";

// ─── SUPABASE CONFIG ─────────────────────────────────────────────────────────
const SUPABASE_URL = "https://yisiebakieafsmjcwfhz.supabase.co";
const SUPABASE_KEY = "sb_publishable_JgO9EIVI0blk4S54GUln2g_E5BiyAtP";

async function sb(path, options={}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      "apikey": SUPABASE_KEY,
      "Authorization": `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      "Prefer": options.prefer || "return=representation",
      ...options.headers,
    },
    ...options,
  });
  if (!res.ok) {
    const err = await res.text();
    console.error("Supabase error:", err);
    return null;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// DB helpers
const db = {
  // Members
  getMembers: () => sb("members?order=created_at"),
  upsertMember: (m) => sb("members", { method:"POST", prefer:"resolution=merge-duplicates,return=representation", body:JSON.stringify(m) }),
  deleteMember: (id) => sb(`members?id=eq.${id}`, { method:"DELETE" }),

  // Schedule (full week = 7 rows per member)
  getSchedule: () => sb("schedule?order=member_id"),
  upsertScheduleDay: (row) => sb("schedule", { method:"POST", prefer:"resolution=merge-duplicates,return=representation", body:JSON.stringify(row) }),

  // Leave credits
  getCredits: () => sb("leave_credits?order=member_id"),
  upsertCredits: (row) => sb("leave_credits", { method:"POST", prefer:"resolution=merge-duplicates,return=representation", body:JSON.stringify(row) }),

  // Leave requests
  getLeaveRequests: () => sb("leave_requests?order=created_at.desc"),
  upsertLeaveRequest: (row) => sb("leave_requests", { method:"POST", prefer:"resolution=merge-duplicates,return=representation", body:JSON.stringify(row) }),
  updateLeaveRequest: (id, data) => sb(`leave_requests?id=eq.${id}`, { method:"PATCH", body:JSON.stringify(data) }),

  // Swap requests
  getSwapRequests: () => sb("swap_requests?order=created_at.desc"),
  upsertSwapRequest: (row) => sb("swap_requests", { method:"POST", prefer:"resolution=merge-duplicates,return=representation", body:JSON.stringify(row) }),
  updateSwapRequest: (id, data) => sb(`swap_requests?id=eq.${id}`, { method:"PATCH", body:JSON.stringify(data) }),
};


// ─── EMAIL → ROLE MAP ────────────────────────────────────────────────────────
// ⚡ UPDATE THIS when you add/remove team members
// Key = email they use to log in (must match Netlify Identity invite email)
const EMAIL_ROLE_MAP = {
  // ⚡ YOUR EMAIL — update name/role as needed
  "maru.arguelles@ext.character.ai": { name:"Maru", role:"Community Manager" },
  // ⚡ Add your team below when ready:
  // "boss@character.ai":   { name:"Boss Name", role:"Head of Community"   },
  // "mod@character.ai":    { name:"Mod Name",  role:"Community Moderator" },
};

// If email isn't in map, default to Community Moderator (view-only) instead of blocking
function lookupEmail(email) {
  return EMAIL_ROLE_MAP[email?.toLowerCase()] || { name: email?.split("@")[0] || "User", role:"Community Moderator" };
}

// ─── ROLE PERMISSIONS ────────────────────────────────────────────────────────
const ROLE_PERMISSIONS = {
  "Community Manager":   { canEditSchedule:true,  canApprove:true,  hasLeaveCredits:true,  canManageTeam:true  },
  "Head of Community":   { canEditSchedule:true,  canApprove:true,  hasLeaveCredits:false, canManageTeam:false },
  "Community Moderator": { canEditSchedule:false, canApprove:false, hasLeaveCredits:true,  canManageTeam:false },
  "Support Lead":        { canEditSchedule:false, canApprove:false, hasLeaveCredits:true,  canManageTeam:false },
  "Customer Support":    { canEditSchedule:false, canApprove:false, hasLeaveCredits:true,  canManageTeam:false },
  "Other":               { canEditSchedule:false, canApprove:false, hasLeaveCredits:true,  canManageTeam:false },
};
const ROLES = Object.keys(ROLE_PERMISSIONS);
function perms(role) { return ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS["Other"]; }

// ─── THEME ───────────────────────────────────────────────────────────────────
const THEMES = {
  light: { bg:"#f7f7f7", surface:"#ffffff", border:"#e8e8e8", borderStrong:"#cccccc", text:"#0a0a0a", textSub:"#666666", textMuted:"#c0c0c0", accentBg:"#f2f2f2", shadow:"0 1px 3px rgba(0,0,0,0.07)", input:"#fafafa" },
  dark:  { bg:"#0a0a0a", surface:"#111111", border:"#222222", borderStrong:"#333333", text:"#ffffff", textSub:"#888888", textMuted:"#3a3a3a", accentBg:"#1a1a1a", shadow:"0 1px 3px rgba(0,0,0,0.5)",  input:"#111111" },
};

// ─── TIMEZONES ───────────────────────────────────────────────────────────────
const TIMEZONES = [
  { label:"🇵🇭 PH Time (UTC+8)",      tz:"Asia/Manila"            },
  { label:"🇺🇸 Pacific (PT)",          tz:"America/Los_Angeles"    },
  { label:"🇺🇸 Eastern (ET)",          tz:"America/New_York"       },
  { label:"🇬🇧 London (GMT)",          tz:"Europe/London"          },
  { label:"🇯🇵 Japan (JST)",           tz:"Asia/Tokyo"             },
  { label:"🇦🇺 Sydney (AEST)",         tz:"Australia/Sydney"       },
  { label:"🇦🇪 Dubai (GST)",           tz:"Asia/Dubai"             },
];

const DAYS = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const LEAVE_TYPES = { VL:"Vacation Leave", SL:"Sick Leave", EL:"Emergency Leave", BL:"Birthday Leave", OL:"Other Leave" };
const MEMBER_COLORS = ["#16a34a","#2563eb","#7c3aed","#db2777","#ea580c","#0891b2","#ca8a04","#0d9488","#9333ea","#65a30d"];

// ─── INITIAL MEMBERS (sample — edit via Team tab) ────────────────────────────
const INITIAL_MEMBERS = [
  { id:"m1", name:"Manager",       email:"manager@character.ai", role:"Community Manager",   defaultShift:{ start:"09:00",end:"18:00" }, avatar:"M", hue:0   },
  { id:"m2", name:"Head of Comm",  email:"head@character.ai",    role:"Head of Community",   defaultShift:{ start:"09:00",end:"18:00" }, avatar:"H", hue:160 },
  { id:"m3", name:"Team Member 1", email:"mod1@character.ai",    role:"Community Moderator", defaultShift:{ start:"06:00",end:"14:00" }, avatar:"T", hue:280 },
  { id:"m4", name:"Team Member 2", email:"mod2@character.ai",    role:"Community Moderator", defaultShift:{ start:"14:00",end:"22:00" }, avatar:"T", hue:30  },
  { id:"m5", name:"Team Member 3", email:"cs1@character.ai",     role:"Customer Support",    defaultShift:{ start:"22:00",end:"06:00" }, avatar:"T", hue:340 },
];

function initSchedule(members) {
  const s = {};
  members.forEach(m => { s[m.id] = {}; DAYS.forEach((d,i) => { s[m.id][d] = i<5 ? {...m.defaultShift} : null; }); });
  return s;
}
function initCredits(members) {
  const c = {};
  members.forEach(m => { if(perms(m.role).hasLeaveCredits) c[m.id] = { total:24, used:0 }; });
  return c;
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function getNowPHMin() {
  const t = new Date().toLocaleTimeString("en-US",{ timeZone:"Asia/Manila", hour12:false, hour:"2-digit", minute:"2-digit" });
  const [h,m] = t.split(":").map(Number); return h*60+m;
}
function getTodayPH() { return new Date().toLocaleDateString("en-US",{ timeZone:"Asia/Manila", weekday:"long" }); }
function getClockInTZ(tz) { return new Date().toLocaleTimeString("en-US",{ timeZone:tz, hour:"2-digit", minute:"2-digit", second:"2-digit" }); }
function getDatePH() { return new Date().toLocaleDateString("en-US",{ timeZone:"Asia/Manila", weekday:"long", month:"long", day:"numeric" }); }

function isShiftActive(shift, nowMin) {
  if(!shift?.start||!shift?.end) return false;
  const [sh,sm]=shift.start.split(":").map(Number), [eh,em]=shift.end.split(":").map(Number);
  const s=sh*60+sm, e=eh*60+em;
  return e<=s ? (nowMin>=s||nowMin<e) : (nowMin>=s&&nowMin<e);
}
function fmtShift(shift) {
  if(!shift?.start||!shift?.end) return null;
  const [sh,sm]=shift.start.split(":").map(Number), [eh,em]=shift.end.split(":").map(Number);
  let dur=(eh*60+em)-(sh*60+sm); if(dur<=0) dur+=24*60;
  return `${shift.start}–${shift.end} (${Math.floor(dur/60)}${dur%60?`:${dur%60}`:""}h)`;
}
function convertTime(timeStr, fromTZ, toTZ) {
  if(!timeStr) return "";
  try {
    const [h,m] = timeStr.split(":").map(Number);
    const d = new Date(); d.setHours(h,m,0,0);
    const fromStr = d.toLocaleString("en-US",{ timeZone:fromTZ });
    const fromDate = new Date(fromStr);
    return fromDate.toLocaleTimeString("en-US",{ timeZone:toTZ, hour:"2-digit", minute:"2-digit", hour12:true });
  } catch(e) { return ""; }
}
function memberColor(hue) { return MEMBER_COLORS[Math.floor(hue/36)%MEMBER_COLORS.length]; }


// ─── SMALL COMPONENTS ────────────────────────────────────────────────────────
function Avatar({ member, size=36 }) {
  const bg = `hsl(${member.hue},50%,88%)`;
  const fg = `hsl(${member.hue},60%,28%)`;
  const bd = `hsl(${member.hue},45%,75%)`;
  return (
    <div style={{ width:size,height:size,borderRadius:"50%",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:size*0.38,fontWeight:700,background:bg,color:fg,border:`1.5px solid ${bd}` }}>
      {member.avatar}
    </div>
  );
}

function StatusPill({ status }) {
  const map = { pending:"#d97706",confirmed:"#2563eb",approved:"#16a34a",rejected:"#dc2626" };
  const c = map[status]||"#888";
  return <span style={{ fontSize:10,fontWeight:700,color:c,background:`${c}18`,border:`1px solid ${c}33`,padding:"2px 8px",borderRadius:10,letterSpacing:"0.04em" }}>{status.toUpperCase()}</span>;
}

function RoleBadge({ role, T }) {
  const top = role==="Community Manager"||role==="Head of Community";
  return <span style={{ fontSize:10,fontWeight:600,color:top?T.text:T.textSub,background:top?T.accentBg:T.bg,border:`1px solid ${top?T.borderStrong:T.border}`,padding:"1px 8px",borderRadius:4,letterSpacing:"0.03em",whiteSpace:"nowrap" }}>{role}</span>;
}

function TimelineBar({ shift, isLeave, leaveType, nowMin, color, T }) {
  const nowPct = (nowMin/(24*60))*100;
  let blocks = [];
  if(shift&&!isLeave) {
    const sMin=parseInt(shift.start.split(":")[0])*60+parseInt(shift.start.split(":")[1]);
    const eMin=parseInt(shift.end.split(":")[0])*60+parseInt(shift.end.split(":")[1]);
    if(eMin>sMin) blocks=[{ left:`${(sMin/1440)*100}%`,width:`${((eMin-sMin)/1440)*100}%` }];
    else blocks=[{ left:`${(sMin/1440)*100}%`,width:`${((1440-sMin)/1440)*100}%` },{ left:"0%",width:`${(eMin/1440)*100}%` }];
  }
  return (
    <div style={{ position:"relative",height:22,background:T.accentBg,borderRadius:5,border:`1px solid ${T.border}`,overflow:"visible" }}>
      {[6,12,18].map(h=><div key={h} style={{ position:"absolute",left:`${(h/24)*100}%`,top:0,bottom:0,width:1,background:T.border,opacity:0.5 }}/>)}
      {isLeave
        ? <div style={{ position:"absolute",inset:0,background:"#fca5a515",border:"1px solid #fca5a530",borderRadius:4,display:"flex",alignItems:"center",justifyContent:"center" }}>
            <span style={{ fontSize:9,color:"#dc2626",fontWeight:700 }}>LEAVE{leaveType?` · ${leaveType}`:""}</span>
          </div>
        : blocks.map((b,i)=><div key={i} style={{ position:"absolute",top:1,bottom:1,left:b.left,width:b.width,background:`${color}28`,border:`1px solid ${color}55`,borderRadius:3 }}/>)
      }
      <div style={{ position:"absolute",top:-2,bottom:-2,left:`${nowPct}%`,width:2,background:"#ef4444",zIndex:5,borderRadius:1,pointerEvents:"none" }}>
        <div style={{ position:"absolute",top:0,left:"50%",transform:"translateX(-50%)",width:5,height:5,borderRadius:"50%",background:"#ef4444" }}/>
      </div>
    </div>
  );
}

function ShiftCellEditor({ current, onSave, onClear, onClose, T }) {
  const [start,setStart] = useState(current?.start||"09:00");
  const [end,setEnd]     = useState(current?.end||"17:00");
  const sMin=parseInt(start.split(":")[0])*60+parseInt(start.split(":")[1]);
  const eMin=parseInt(end.split(":")[0])*60+parseInt(end.split(":")[1]);
  let dur=eMin-sMin; if(dur<=0) dur+=1440;
  return (
    <div style={{ position:"absolute",zIndex:80,top:"100%",left:"50%",transform:"translateX(-50%)",background:T.surface,border:`1px solid ${T.border}`,borderRadius:12,padding:16,minWidth:230,boxShadow:"0 8px 32px rgba(0,0,0,0.15)",animation:"slideIn 0.15s ease" }} onClick={e=>e.stopPropagation()}>
      <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em",marginBottom:12 }}>SET SHIFT · PH TIME</div>
      <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10 }}>
        <div><div style={{ fontSize:10,color:T.textSub,marginBottom:4,fontWeight:600 }}>START</div>
          <input type="time" value={start} onChange={e=>setStart(e.target.value)} style={{ width:"100%",background:T.input,border:`1px solid ${T.border}`,borderRadius:7,color:T.text,padding:"7px 8px",fontSize:13 }}/>
        </div>
        <div><div style={{ fontSize:10,color:T.textSub,marginBottom:4,fontWeight:600 }}>END</div>
          <input type="time" value={end} onChange={e=>setEnd(e.target.value)} style={{ width:"100%",background:T.input,border:`1px solid ${T.border}`,borderRadius:7,color:T.text,padding:"7px 8px",fontSize:13 }}/>
        </div>
      </div>
      <div style={{ fontSize:11,color:T.textSub,marginBottom:12,background:T.accentBg,borderRadius:6,padding:"7px 10px",lineHeight:1.7 }}>
        <div><b style={{ color:T.text }}>PH:</b> {start}–{end} · <b style={{ color:T.text }}>{Math.floor(dur/60)}h{dur%60?` ${dur%60}m`:""}</b></div>
        <div><b style={{ color:T.text }}>PT:</b> {convertTime(start,"Asia/Manila","America/Los_Angeles")} – {convertTime(end,"Asia/Manila","America/Los_Angeles")}</div>
      </div>
      <div style={{ display:"flex",gap:8 }}>
        <button onClick={()=>onSave({start,end})} style={{ flex:1,background:T.text,color:T.bg,border:"none",borderRadius:7,padding:"8px 0",fontSize:12,fontWeight:600,cursor:"pointer" }}>Save</button>
        <button onClick={onClear} style={{ background:"none",border:"1px solid #fca5a533",borderRadius:7,padding:"8px 10px",fontSize:12,color:"#dc2626",cursor:"pointer" }}>Off</button>
        <button onClick={onClose} style={{ background:"none",border:`1px solid ${T.border}`,borderRadius:7,padding:"8px 10px",fontSize:12,color:T.textSub,cursor:"pointer" }}>✕</button>
      </div>
    </div>
  );
}

// ─── LOGIN SCREEN ─────────────────────────────────────────────────────────────
function LoginScreen({ T, onLogin }) {
  const [email,setEmail]   = useState("");
  const [pass,setPass]     = useState("");
  const [loading,setLoading] = useState(false);
  const [error,setError]   = useState("");

  const handleLogin = async () => {
    if(!email||!pass){ setError("Please enter your email and password."); return; }
    setLoading(true); setError("");
    try {
      const netlifyIdentity = window.netlifyIdentity;
      if(netlifyIdentity) {
        netlifyIdentity.login({ email, password:pass }, (user) => {
          setLoading(false);
          if(user) onLogin(user);
          else setError("Invalid email or password.");
        });
      } else {
        // Demo mode fallback (no Netlify Identity loaded)
        setTimeout(()=>{
          const match = EMAIL_ROLE_MAP[email.toLowerCase()];
          if(match && pass.length>=6) {
            onLogin({ email:email.toLowerCase(), user_metadata:{ full_name:match.name } });
          } else {
            setError("Invalid email or password.");
            setLoading(false);
          }
        },800);
      }
    } catch(e) { setError("Login failed. Please try again."); setLoading(false); }
  };

  return (
    <div style={{ minHeight:"100vh",background:T.bg,display:"flex",alignItems:"center",justifyContent:"center",padding:20 }}>
      <div style={{ width:"100%",maxWidth:380 }}>
        {/* Logo */}
        <div style={{ textAlign:"center",marginBottom:40 }}>
          <div style={{ fontFamily:"CharacterSans",fontSize:28,fontWeight:400,color:T.text,letterSpacing:"-0.01em",marginBottom:8 }}>
            (character.ai)
          </div>
          <div style={{ fontSize:12,color:T.textSub,fontWeight:600,letterSpacing:"0.1em" }}>COMMUNITY OPS</div>
        </div>

        <div style={{ background:T.surface,border:`1px solid ${T.border}`,borderRadius:16,padding:28,boxShadow:"0 4px 24px rgba(0,0,0,0.06)" }}>
          <div style={{ fontSize:18,fontWeight:600,letterSpacing:"-0.02em",marginBottom:6 }}>Sign in</div>
          <div style={{ fontSize:12,color:T.textSub,marginBottom:24 }}>Use your invited email and password</div>

          <div style={{ display:"flex",flexDirection:"column",gap:14 }}>
            <div>
              <label style={{ display:"block",fontSize:11,fontWeight:600,color:T.textSub,letterSpacing:"0.04em",textTransform:"uppercase",marginBottom:5 }}>Email</label>
              <input value={email} onChange={e=>setEmail(e.target.value)} onKeyDown={e=>e.key==="Enter"&&handleLogin()}
                type="email" placeholder="you@character.ai"
                style={{ width:"100%",background:T.input,border:`1px solid ${T.border}`,borderRadius:9,color:T.text,padding:"10px 14px",fontSize:14,transition:"border 0.15s" }}/>
            </div>
            <div>
              <label style={{ display:"block",fontSize:11,fontWeight:600,color:T.textSub,letterSpacing:"0.04em",textTransform:"uppercase",marginBottom:5 }}>Password</label>
              <input value={pass} onChange={e=>setPass(e.target.value)} onKeyDown={e=>e.key==="Enter"&&handleLogin()}
                type="password" placeholder="••••••••"
                style={{ width:"100%",background:T.input,border:`1px solid ${T.border}`,borderRadius:9,color:T.text,padding:"10px 14px",fontSize:14,transition:"border 0.15s" }}/>
            </div>

            {error&&<div style={{ fontSize:12,color:"#dc2626",background:"#fca5a515",border:"1px solid #fca5a530",borderRadius:7,padding:"8px 12px" }}>{error}</div>}

            <button onClick={handleLogin} disabled={loading}
              style={{ background:T.text,color:T.bg,border:"none",borderRadius:9,padding:"11px 0",fontSize:14,fontWeight:600,cursor:loading?"not-allowed":"pointer",opacity:loading?0.7:1,transition:"opacity 0.2s",marginTop:4 }}>
              {loading?"Signing in…":"Sign in"}
            </button>
          </div>

          <div style={{ marginTop:20,padding:"14px",background:T.accentBg,borderRadius:8,fontSize:11,color:T.textSub,lineHeight:1.7 }}>
            🔒 Access is by invitation only. Contact your Community Manager if you need access.
          </div>
        </div>
      </div>
    </div>
  );
}



// ─── MAIN APP ────────────────────────────────────────────────────────────────
export default function App() {
  const [themeKey, setThemeKey] = useState("light");
  const T = THEMES[themeKey];
  const isDark = themeKey==="dark";

  // Auth state
  const [loggedInUser, setLoggedInUser] = useState(null);
  const [currentMember, setCurrentMember] = useState(null);

  // App state
  const [tab, setTab] = useState("dashboard");
  const [members, setMembers] = useState([]);
  const [schedule, setSchedule] = useState({});
  const [credits,  setCredits]  = useState({});
  const [leaveReqs,  setLeaveReqs]  = useState([]);
  const [swapReqs,   setSwapReqs]   = useState([]);
  const [toast, setToast] = useState(null);
  const [selectedTZ, setSelectedTZ] = useState(TIMEZONES[0]);
  const [clocks, setClocks] = useState({});
  const [nowMin, setNowMin] = useState(getNowPHMin());
  const [today,  setToday]  = useState(getTodayPH());
  const [loading, setLoading] = useState(true);

  // Load Netlify Identity widget
  useEffect(()=>{
    const script = document.createElement("script");
    script.src = "https://identity.netlify.com/v1/netlify-identity-widget.js";
    script.async = true;
    script.onload = () => {
      const ni = window.netlifyIdentity;
      if(!ni) return;
      ni.init();
      ni.on("login", user => handleLogin(user));
      ni.on("logout", () => { setLoggedInUser(null); setCurrentMember(null); });
      // Auto-login if already logged in
      const existing = ni.currentUser();
      if(existing) handleLogin(existing);
    };
    document.head.appendChild(script);
    return ()=>{ try { document.head.removeChild(script); } catch(e){} };
  },[]);

  const handleLogin = async (user) => {
    const email = user?.email?.toLowerCase();
    setLoggedInUser(user);
    // Load data — loadData useEffect will fire and match email to member
    // If member doesn't exist yet, create them
    const membersData = await db.getMembers();
    const existing = (membersData||[]).find(m=>m.email?.toLowerCase()===email);
    if(!existing) {
      const mapped = lookupEmail(email);
      const newM = {
        id:`m_${Date.now()}`, name:mapped.name, email,
        role:mapped.role, avatar:mapped.name.charAt(0).toUpperCase(),
        hue:Math.floor(Math.random()*360),
        default_shift_start:"09:00", default_shift_end:"18:00",
      };
      await db.upsertMember(newM);
      if(perms(mapped.role).hasLeaveCredits) await db.upsertCredits({ member_id:newM.id, total:24, used:0 });
      // Init schedule for weekdays
      for(let i=0;i<7;i++) {
        await db.upsertScheduleDay({ member_id:newM.id, day:DAYS[i], is_leave:false, leave_type:null, shift_start:i<5?"09:00":null, shift_end:i<5?"18:00":null });
      }
    }
  };

  // Keep currentMember in sync when members array updates
  useEffect(()=>{
    if(loggedInUser?.email) {
      const m = members.find(m=>m.email?.toLowerCase()===loggedInUser.email.toLowerCase());
      if(m) setCurrentMember(m);
    }
  },[members, loggedInUser]);

  const handleLogout = () => {
    if(window.netlifyIdentity) window.netlifyIdentity.logout();
    setLoggedInUser(null); setCurrentMember(null);
  };

  // Clocks
  useEffect(()=>{
    const tick=()=>{
      const c={}; TIMEZONES.forEach(tz=>{ c[tz.tz]=getClockInTZ(tz.tz); });
      setClocks(c); setNowMin(getNowPHMin()); setToday(getTodayPH());
    };
    tick(); const id=setInterval(tick,1000); return ()=>clearInterval(id);
  },[]);

  // ── Load all data from Supabase ──
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [membersData, scheduleData, creditsData, leaveData, swapData] = await Promise.all([
        db.getMembers(), db.getSchedule(), db.getCredits(), db.getLeaveRequests(), db.getSwapRequests()
      ]);

      if (membersData) setMembers(membersData.map(m => ({
        ...m, defaultShift:{ start:m.default_shift_start||"09:00", end:m.default_shift_end||"18:00" }
      })));

      if (scheduleData) {
        const sched = {};
        scheduleData.forEach(row => {
          if (!sched[row.member_id]) sched[row.member_id] = {};
          if (row.is_leave) sched[row.member_id][row.day] = `LEAVE:${row.leave_type||""}`;
          else if (row.shift_start) sched[row.member_id][row.day] = { start:row.shift_start, end:row.shift_end };
          else sched[row.member_id][row.day] = null;
        });
        setSchedule(sched);
      }

      if (creditsData) {
        const cred = {};
        creditsData.forEach(row => { cred[row.member_id] = { total:row.total, used:row.used }; });
        setCredits(cred);
      }

      if (leaveData) setLeaveReqs(leaveData.map(r => ({
        id:r.id, userId:r.user_id, type:r.type, days:r.days, reason:r.reason, status:r.status, at:r.created_at
      })));

      if (swapData) setSwapReqs(swapData.map(r => ({
        id:r.id, fromId:r.from_id, toId:r.to_id, fromDay:r.from_day, toDay:r.to_day, reason:r.reason, status:r.status, at:r.created_at
      })));

      // Match current logged-in user to member
      if (loggedInUser?.email) {
        const m = (membersData||[]).find(x => x.email?.toLowerCase() === loggedInUser.email.toLowerCase());
        if (m) setCurrentMember({...m, defaultShift:{ start:m.default_shift_start||"09:00", end:m.default_shift_end||"18:00" }});
      }
    } catch(e) { console.error("Load error:", e); }
    setLoading(false);
  }, [loggedInUser]);

  // Load data on login + refresh every 30s
  useEffect(() => { if(loggedInUser) { loadData(); const id=setInterval(loadData,30000); return ()=>clearInterval(id); } }, [loggedInUser, loadData]);

  const showToast=(msg,ok=true)=>{ setToast({msg,ok}); setTimeout(()=>setToast(null),3000); };
  const myPerms = currentMember ? perms(currentMember.role) : perms(INITIAL_MEMBERS[0].role);

  // Leave actions
  const approveLeave=async id=>{
    const r=leaveReqs.find(x=>x.id===id); if(!r) return;
    const u=members.find(m=>m.id===r.userId);
    // Update DB
    await db.updateLeaveRequest(id, { status:"approved" });
    if(u&&perms(u.role).hasLeaveCredits) {
      const c=credits[r.userId]||{total:24,used:0};
      await db.upsertCredits({ member_id:r.userId, total:c.total, used:c.used+r.days.length });
    }
    for(const day of r.days) {
      await db.upsertScheduleDay({ member_id:r.userId, day, is_leave:true, leave_type:r.type, shift_start:null, shift_end:null });
    }
    await loadData();
    showToast("Leave approved ✓");
  };
  const rejectLeave=async id=>{ await db.updateLeaveRequest(id,{status:"rejected"}); await loadData(); showToast("Leave rejected"); };
  const confirmSwap=async id=>{ await db.updateSwapRequest(id,{status:"confirmed"}); await loadData(); showToast("Swap confirmed — awaiting approval"); };
  const approveSwap=async id=>{
    const r=swapReqs.find(x=>x.id===id); if(!r) return;
    const a=schedule[r.fromId]?.[r.fromDay], b=schedule[r.toId]?.[r.toDay];
    const toRow=(val,mId,day)=> typeof val==="string"&&val.startsWith("LEAVE:")
      ? { member_id:mId, day, is_leave:true, leave_type:val.replace("LEAVE:",""), shift_start:null, shift_end:null }
      : val ? { member_id:mId, day, is_leave:false, leave_type:null, shift_start:val.start, shift_end:val.end }
      : { member_id:mId, day, is_leave:false, leave_type:null, shift_start:null, shift_end:null };
    await Promise.all([
      db.upsertScheduleDay(toRow(b, r.fromId, r.fromDay)),
      db.upsertScheduleDay(toRow(a, r.toId, r.toDay)),
      db.updateSwapRequest(id, {status:"approved"}),
    ]);
    await loadData();
    showToast("Swap approved ✓");
  };
  const rejectSwap=async id=>{ await db.updateSwapRequest(id,{status:"rejected"}); await loadData(); showToast("Swap rejected"); };

  const pendingLeaves   = leaveReqs.filter(r=>r.status==="pending");
  const myIncomingSwaps = currentMember ? swapReqs.filter(r=>r.toId===currentMember.id&&r.status==="pending") : [];

  const css=`
    @font-face { font-family: 'CharacterSans'; src: url('/CharacterSans-Regular.otf') format('opentype'); }
    @import url('https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500;9..40,600&display=swap');
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{background:${T.bg};transition:background 0.3s}
    ::-webkit-scrollbar{width:4px;height:4px}
    ::-webkit-scrollbar-thumb{background:${T.borderStrong};border-radius:2px}
    input,select,textarea,button{font-family:'DM Sans',sans-serif;outline:none}
    select option{background:${T.surface};color:${T.text}}
    @keyframes fadeUp{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
    @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.3}}
    @keyframes slideIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}
    .card{background:${T.surface};border:1px solid ${T.border};border-radius:14px;box-shadow:${T.shadow};transition:background 0.3s,border 0.3s}
    .tab{background:none;border:none;cursor:pointer;font-size:13px;font-weight:500;padding:11px 16px;color:${T.textSub};border-bottom:2px solid transparent;transition:all 0.2s;white-space:nowrap}
    .tab.on{color:${T.text};border-bottom-color:${T.text}}
    .tab:hover:not(.on){color:${T.text}99}
    .btn{border:none;cursor:pointer;font-size:13px;font-weight:500;border-radius:8px;padding:8px 16px;transition:all 0.15s}
    .btn-fill{background:${T.text};color:${T.bg}}
    .btn-fill:hover{opacity:0.82}
    .btn-outline{background:none;border:1px solid ${T.border};color:${T.text}}
    .btn-outline:hover{background:${T.accentBg}}
    .btn-red{background:none;border:1px solid #fca5a533;color:#dc2626}
    .btn-red:hover{background:#fca5a515}
    .btn-grn{background:none;border:1px solid #86efac33;color:#16a34a}
    .btn-grn:hover{background:#86efac15}
    .field label{display:block;font-size:11px;font-weight:600;color:${T.textSub};letter-spacing:0.04em;text-transform:uppercase;margin-bottom:5px}
    .field input,.field select,.field textarea{width:100%;background:${T.input};border:1px solid ${T.border};border-radius:8px;color:${T.text};padding:9px 12px;font-size:13px;transition:border 0.15s}
    .field input:focus,.field select:focus{border-color:${T.text}44}
    input[type=time]::-webkit-calendar-picker-indicator{filter:${isDark?"invert(1)":"none"};opacity:0.4;cursor:pointer}
    .trow:hover td{background:${T.accentBg}44}
  `;

  // Loading screen
  if(loading && loggedInUser) {
    return (
      <div style={{ minHeight:"100vh",background:T.bg,display:"flex",alignItems:"center",justifyContent:"center",flexDirection:"column",gap:16,fontFamily:"'DM Sans',sans-serif" }}>
        <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,600&display=swap'); @keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{ fontFamily:"CharacterSans",fontSize:24,color:T.text }}>(character.ai)</div>
        <div style={{ width:24,height:24,border:`2px solid ${T.border}`,borderTop:`2px solid ${T.text}`,borderRadius:"50%",animation:"spin 0.8s linear infinite" }}/>
        <div style={{ fontSize:12,color:T.textSub }}>Loading your workspace...</div>
      </div>
    );
  }

  // AUTH GATE — uncomment this block once Netlify Identity is enabled:
  // if(!loggedInUser || !currentMember) {
  //   return (
  //     <div style={{ fontFamily:"'DM Sans',sans-serif" }}>
  //       <style>{css}</style>
  //       <LoginScreen T={T} onLogin={handleLogin}/>
  //     </div>
  //   );
  // }

  // TEMP: Use first member as current user until Netlify Identity is enabled
  const activeMember = currentMember || INITIAL_MEMBERS[0];
  const activePerms  = perms(activeMember.role);

  return (
    <div style={{ minHeight:"100vh",background:T.bg,color:T.text,fontFamily:"'DM Sans',sans-serif",transition:"background 0.3s,color 0.3s" }}>
      <style>{css}</style>

      {toast&&(
        <div style={{ position:"fixed",top:20,right:20,zIndex:300,background:T.surface,border:`1px solid ${toast.ok?"#86efac":"#fca5a5"}`,borderRadius:10,padding:"10px 18px",fontSize:13,color:toast.ok?"#16a34a":"#dc2626",boxShadow:"0 4px 20px rgba(0,0,0,0.1)",animation:"fadeUp 0.2s ease" }}>{toast.msg}</div>
      )}

      {/* HEADER */}
      <header style={{ borderBottom:`1px solid ${T.border}`,padding:"0 24px",display:"flex",justifyContent:"space-between",alignItems:"center",height:56,background:T.surface,position:"sticky",top:0,zIndex:50,transition:"all 0.3s" }}>
        <div style={{ display:"flex",alignItems:"center",gap:18 }}>
          {/* character.ai logo — click to go to dashboard */}
          <button onClick={()=>setTab("dashboard")} style={{ fontFamily:"CharacterSans",fontSize:20,fontWeight:400,color:T.text,letterSpacing:"-0.01em",background:"none",border:"none",cursor:"pointer",padding:0 }}>
            (character.ai)
          </button>
          <div style={{ width:1,height:16,background:T.border }}/>
          <span style={{ fontSize:11,color:T.textSub,fontWeight:600,letterSpacing:"0.06em",fontFamily:"'DM Sans',sans-serif" }}>COMMUNITY OPS</span>
        </div>

        <div style={{ display:"flex",alignItems:"center",gap:10 }}>
          {/* Timezone selector */}
          <div style={{ display:"flex",alignItems:"center",gap:8,background:T.accentBg,border:`1px solid ${T.border}`,borderRadius:9,padding:"5px 12px" }}>
            <select value={selectedTZ.tz} onChange={e=>setSelectedTZ(TIMEZONES.find(t=>t.tz===e.target.value))}
              style={{ background:"none",border:"none",color:T.textSub,fontSize:11,fontWeight:600,cursor:"pointer" }}>
              {TIMEZONES.map(t=><option key={t.tz} value={t.tz}>{t.label}</option>)}
            </select>
            <div style={{ width:1,height:16,background:T.border }}/>
            <span style={{ fontSize:13,fontWeight:600,fontVariantNumeric:"tabular-nums",color:T.text,minWidth:82 }}>{clocks[selectedTZ.tz]||""}</span>
          </div>

          {/* PH reference if different TZ selected */}
          {selectedTZ.tz!=="Asia/Manila"&&(
            <div style={{ display:"flex",alignItems:"center",gap:6,background:T.accentBg,border:`1px solid ${T.border}`,borderRadius:9,padding:"5px 12px" }}>
              <span style={{ fontSize:9,color:T.textMuted,fontWeight:600,letterSpacing:"0.1em" }}>🇵🇭 PH</span>
              <span style={{ fontSize:13,fontWeight:600,fontVariantNumeric:"tabular-nums",color:T.text }}>{clocks["Asia/Manila"]||""}</span>
            </div>
          )}

          {/* Theme toggle */}
          <button onClick={()=>setThemeKey(k=>k==="light"?"dark":"light")}
            style={{ background:T.accentBg,border:`1px solid ${T.border}`,borderRadius:9,width:36,height:36,cursor:"pointer",fontSize:15,display:"flex",alignItems:"center",justifyContent:"center" }}>
            {isDark?"☀️":"🌙"}
          </button>

          {/* User display — shows logged-in user OR demo switcher */}
          <div style={{ display:"flex",alignItems:"center",gap:8,background:T.accentBg,border:`1px solid ${T.border}`,borderRadius:9,padding:"5px 12px" }}>
            <Avatar member={currentMember||INITIAL_MEMBERS[0]} size={24}/>
            {loggedInUser ? (
              <>
                <div>
                  <div style={{ fontSize:12,fontWeight:600,color:T.text,lineHeight:1 }}>{currentMember?.name}</div>
                  <div style={{ fontSize:10,color:T.textSub }}>{currentMember?.role}</div>
                </div>
                <button onClick={handleLogout} style={{ background:"none",border:`1px solid ${T.border}`,borderRadius:6,padding:"3px 8px",fontSize:11,color:T.textSub,cursor:"pointer",marginLeft:4 }}>Sign out</button>
              </>
            ) : (
              <select value={currentMember?.id||INITIAL_MEMBERS[0].id} onChange={e=>{ const m=members.find(x=>x.id===e.target.value); setCurrentMember(m); }}
                style={{ background:"none",border:"none",color:T.textSub,fontSize:12,cursor:"pointer",maxWidth:150 }}>
                {members.map(m=><option key={m.id} value={m.id}>{m.name} ({m.role})</option>)}
              </select>
            )}
          </div>
        </div>
      </header>

      {/* View-only banner */}
      {currentMember && !myPerms.canEditSchedule&&(
        <div style={{ background:T.accentBg,borderBottom:`1px solid ${T.border}`,padding:"7px 24px",fontSize:12,color:T.textSub,display:"flex",alignItems:"center",gap:8 }}>
          <span>👁</span><span>You have <b>view-only</b> schedule access. You can file leave requests and request shift swaps.</span>
        </div>
      )}

      {/* TABS */}
      <div style={{ borderBottom:`1px solid ${T.border}`,padding:"0 24px",display:"flex",background:T.surface,overflowX:"auto",transition:"all 0.3s" }}>
        {[
          { k:"dashboard", l:"Dashboard" },
          { k:"schedule",  l:"Schedule" },
          { k:"leaves",    l:`Leaves${myPerms.canApprove&&pendingLeaves.length?` · ${pendingLeaves.length}`:""}` },
          { k:"swaps",     l:`Swaps${myIncomingSwaps.length?` · ${myIncomingSwaps.length}`:""}` },
          ...(myPerms.canManageTeam?[{ k:"team",l:"Team" }]:[]),
        ].map(t=>(
          <button key={t.k} className={`tab ${tab===t.k?"on":""}`} onClick={()=>setTab(t.k)}>{t.l}</button>
        ))}
      </div>

      <main style={{ padding:"24px",maxWidth:1300,margin:"0 auto" }}>
        {tab==="dashboard" && <DashTab    T={T} members={members} schedule={schedule} leaveReqs={leaveReqs} swapReqs={swapReqs} currentMember={currentMember||INITIAL_MEMBERS[0]} myPerms={myPerms} today={today} nowMin={nowMin} clocks={clocks} credits={credits} selectedTZ={selectedTZ} onApproveLeave={approveLeave} onRejectLeave={rejectLeave} onApproveSwap={approveSwap} onRejectSwap={rejectSwap} onConfirmSwap={confirmSwap}/>}
        {tab==="schedule"  && <SchedTab   T={T} members={members} schedule={schedule} setSchedule={setSchedule} currentMember={currentMember||INITIAL_MEMBERS[0]} myPerms={myPerms} today={today} nowMin={nowMin} showToast={showToast} selectedTZ={selectedTZ}/>}
        {tab==="leaves"    && <LeaveTab   T={T} members={members} leaveReqs={leaveReqs} setLeaveReqs={setLeaveReqs} credits={credits} setCredits={setCredits} currentMember={currentMember||INITIAL_MEMBERS[0]} myPerms={myPerms} onApprove={approveLeave} onReject={rejectLeave} showToast={showToast} loadData={loadData}/>}
        {tab==="swaps"     && <SwapTab    T={T} members={members} schedule={schedule} swapReqs={swapReqs} setSwapReqs={setSwapReqs} currentMember={currentMember||INITIAL_MEMBERS[0]} myPerms={myPerms} onConfirm={confirmSwap} onApprove={approveSwap} onReject={rejectSwap} showToast={showToast} loadData={loadData}/>}
        {tab==="team"      && <TeamTab    T={T} members={members} setMembers={setMembers} schedule={schedule} setSchedule={setSchedule} credits={credits} setCredits={setCredits} currentMember={currentMember||INITIAL_MEMBERS[0]} myPerms={myPerms} showToast={showToast} loadData={loadData}/>}
      </main>
    </div>
  );
}


// ─── DASHBOARD ───────────────────────────────────────────────────────────────
function DashTab({ T, members, schedule, leaveReqs, swapReqs, currentMember, myPerms, today, nowMin, clocks, credits, selectedTZ, onApproveLeave, onRejectLeave, onApproveSwap, onRejectSwap, onConfirmSwap }) {
  const rows = members.map(m=>{
    const raw=schedule[m.id]?.[today];
    const isLeave=typeof raw==="string"&&raw.startsWith("LEAVE:");
    const leaveType=isLeave?raw.replace("LEAVE:",""):null;
    const shift=(!isLeave&&raw&&typeof raw==="object")?raw:null;
    const active=shift?isShiftActive(shift,nowMin):false;
    return { ...m, shift, isLeave, leaveType, active, color:memberColor(m.hue) };
  });
  const onDuty=rows.filter(m=>m.active), onLeave=rows.filter(m=>m.isLeave);
  const pendingL=leaveReqs.filter(r=>r.status==="pending");
  const confSwap=swapReqs.filter(r=>r.status==="confirmed");
  const mySwapIn=swapReqs.filter(r=>r.toId===currentMember.id&&r.status==="pending");
  const myC=credits[currentMember.id];

  return (
    <div style={{ display:"flex",flexDirection:"column",gap:22 }}>
      <div>
        <p style={{ fontSize:12,color:T.textSub,fontWeight:500 }}>{getDatePH()} · PH Time</p>
        <h1 style={{ fontSize:26,fontWeight:600,letterSpacing:"-0.03em",marginTop:2 }}>Team Dashboard</h1>
      </div>

      <div style={{ display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:12 }}>
        {[
          { v:onDuty.length,       l:"On Duty Now",      c:"#16a34a" },
          { v:onLeave.length,      l:"On Leave Today",   c:"#dc2626" },
          { v:members.length,      l:"Team Members",     c:T.text    },
          { v:pendingL.length,     l:"Pending Leaves",   c:"#d97706" },
          ...(myC?[{ v:myC.total-myC.used, l:"My Credits", c:T.text }]:[]),
        ].map(s=>(
          <div key={s.l} className="card" style={{ padding:"16px",textAlign:"center" }}>
            <div style={{ fontSize:30,fontWeight:700,color:s.c,letterSpacing:"-0.03em",fontVariantNumeric:"tabular-nums" }}>{s.v}</div>
            <div style={{ fontSize:11,color:T.textSub,marginTop:3,fontWeight:500 }}>{s.l}</div>
          </div>
        ))}
      </div>

      {/* 24hr timeline */}
      <div className="card" style={{ padding:22 }}>
        <div style={{ fontSize:15,fontWeight:600,letterSpacing:"-0.02em",marginBottom:4 }}>24-Hour View — {today}</div>
        <div style={{ fontSize:11,color:T.textSub,marginBottom:16 }}>PH Time · <span style={{ color:"#ef4444" }}>red = now</span></div>
        <div style={{ display:"grid",gridTemplateColumns:"178px 1fr",marginBottom:6 }}>
          <div/>
          <div style={{ position:"relative",height:12 }}>
            {[0,3,6,9,12,15,18,21,24].map(h=><span key={h} style={{ position:"absolute",left:`${(h/24)*100}%`,transform:"translateX(-50%)",fontSize:9,color:T.textMuted,fontVariantNumeric:"tabular-nums" }}>{String(h).padStart(2,"0")}</span>)}
          </div>
        </div>
        <div style={{ display:"flex",flexDirection:"column",gap:7 }}>
          {rows.map(m=>(
            <div key={m.id} style={{ display:"grid",gridTemplateColumns:"178px 1fr",alignItems:"center",gap:12 }}>
              <div style={{ display:"flex",alignItems:"center",gap:8 }}>
                <Avatar member={m} size={26}/>
                <div style={{ overflow:"hidden",flex:1 }}>
                  <div style={{ fontSize:12,fontWeight:500,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis" }}>{m.name}{m.id===currentMember.id&&<span style={{ fontSize:9,color:T.textMuted }}> (you)</span>}</div>
                  <div style={{ fontSize:10,color:m.active?"#16a34a":T.textMuted,fontWeight:m.active?600:400 }}>{m.shift?fmtShift(m.shift):m.isLeave?"On Leave":"Day Off"}</div>
                </div>
                {m.active&&<span style={{ width:6,height:6,borderRadius:"50%",background:"#16a34a",flexShrink:0,animation:"pulse 2s infinite" }}/>}
              </div>
              <TimelineBar shift={m.shift} isLeave={m.isLeave} leaveType={m.leaveType} nowMin={nowMin} color={m.color} T={T}/>
            </div>
          ))}
        </div>
      </div>

      <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:16 }}>
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em",marginBottom:14 }}>🟢 ON DUTY NOW</div>
          {onDuty.length===0?<div style={{ fontSize:13,color:T.textMuted }}>No one currently on shift</div>:
            onDuty.map(m=>(
              <div key={m.id} style={{ display:"flex",alignItems:"center",gap:10,marginBottom:10,padding:"8px 10px",background:T.accentBg,borderRadius:8 }}>
                <Avatar member={m} size={30}/>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13,fontWeight:500 }}>{m.name}</div>
                  <div style={{ fontSize:11,color:m.color,fontWeight:600 }}>{fmtShift(m.shift)}</div>
                  <div style={{ fontSize:10,color:T.textSub }}>PT: {convertTime(m.shift?.start,"Asia/Manila","America/Los_Angeles")}–{convertTime(m.shift?.end,"Asia/Manila","America/Los_Angeles")}</div>
                </div>
                <span style={{ width:7,height:7,borderRadius:"50%",background:"#16a34a",animation:"pulse 2s infinite" }}/>
              </div>
            ))}
        </div>
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em",marginBottom:14 }}>📅 ON LEAVE TODAY</div>
          {onLeave.length===0?<div style={{ fontSize:13,color:T.textMuted }}>No leaves today</div>:
            onLeave.map(m=>(
              <div key={m.id} style={{ display:"flex",alignItems:"center",gap:10,marginBottom:10,padding:"8px 10px",background:T.accentBg,borderRadius:8 }}>
                <Avatar member={m} size={30}/>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13,fontWeight:500 }}>{m.name}</div>
                  <span style={{ fontSize:11,color:"#dc2626" }}>{LEAVE_TYPES[m.leaveType]||m.leaveType||"Leave"}</span>
                </div>
              </div>
            ))}
        </div>
      </div>

      {myPerms.canApprove&&(pendingL.length>0||confSwap.length>0)&&(
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,color:"#d97706",letterSpacing:"0.06em",marginBottom:14 }}>⚡ PENDING APPROVALS</div>
          {pendingL.map(r=>{ const u=members.find(m=>m.id===r.userId); return (
            <div key={r.id} style={{ display:"flex",alignItems:"center",gap:12,padding:"10px 0",borderBottom:`1px solid ${T.border}` }}>
              {u&&<Avatar member={u} size={30}/>}
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13,fontWeight:500 }}>{u?.name} — {LEAVE_TYPES[r.type]||r.type}</div>
                <div style={{ fontSize:11,color:T.textSub,marginTop:2 }}>{r.days.join(", ")} · {r.reason}</div>
              </div>
              <button className="btn btn-grn" style={{ fontSize:11 }} onClick={()=>onApproveLeave(r.id)}>Approve</button>
              <button className="btn btn-red"  style={{ fontSize:11 }} onClick={()=>onRejectLeave(r.id)}>Reject</button>
            </div>
          );})}
          {confSwap.map(r=>{ const from=members.find(m=>m.id===r.fromId),to=members.find(m=>m.id===r.toId); return (
            <div key={r.id} style={{ display:"flex",alignItems:"center",gap:12,padding:"10px 0",borderBottom:`1px solid ${T.border}` }}>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13,fontWeight:500 }}>{from?.name} ({r.fromDay}) ↔ {to?.name} ({r.toDay})</div>
                <div style={{ fontSize:11,color:T.textSub,marginTop:2 }}>Both confirmed · {r.reason}</div>
              </div>
              <button className="btn btn-grn" style={{ fontSize:11 }} onClick={()=>onApproveSwap(r.id)}>Approve</button>
              <button className="btn btn-red"  style={{ fontSize:11 }} onClick={()=>onRejectSwap(r.id)}>Reject</button>
            </div>
          );})}
        </div>
      )}

      {mySwapIn.length>0&&(
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,letterSpacing:"0.06em",marginBottom:14 }}>🔄 SWAP REQUESTS FOR YOU</div>
          {mySwapIn.map(r=>{ const from=members.find(m=>m.id===r.fromId); return (
            <div key={r.id} style={{ display:"flex",alignItems:"center",gap:12,padding:"10px 0",borderBottom:`1px solid ${T.border}` }}>
              {from&&<Avatar member={from} size={30}/>}
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13,fontWeight:500 }}>{from?.name} → their <b>{r.fromDay}</b> for your <b>{r.toDay}</b></div>
                <div style={{ fontSize:11,color:T.textSub,marginTop:2 }}>{r.reason}</div>
              </div>
              <button className="btn btn-grn" style={{ fontSize:11 }} onClick={()=>onConfirmSwap(r.id)}>Confirm</button>
              <button className="btn btn-red"  style={{ fontSize:11 }} onClick={()=>onRejectSwap(r.id)}>Decline</button>
            </div>
          );})}
        </div>
      )}
    </div>
  );
}

// ─── SCHEDULE ────────────────────────────────────────────────────────────────
function SchedTab({ T, members, schedule, setSchedule, currentMember, myPerms, today, nowMin, showToast, selectedTZ }) {
  const [editCell,setEditCell]=useState(null);
  const saveShift=async(mId,day,shift)=>{
    await db.upsertScheduleDay({ member_id:mId, day, is_leave:false, leave_type:null, shift_start:shift.start, shift_end:shift.end });
    setSchedule(p=>({...p,[mId]:{...p[mId],[day]:shift}}));
    setEditCell(null); showToast("Shift saved");
  };
  const clearShift=async(mId,day)=>{
    await db.upsertScheduleDay({ member_id:mId, day, is_leave:false, leave_type:null, shift_start:null, shift_end:null });
    setSchedule(p=>({...p,[mId]:{...p[mId],[day]:null}}));
    setEditCell(null); showToast("Shift cleared");
  };
  return (
    <div style={{ display:"flex",flexDirection:"column",gap:20 }}>
      <div>
        <h2 style={{ fontSize:22,fontWeight:600,letterSpacing:"-0.03em" }}>Weekly Schedule</h2>
        <p style={{ fontSize:12,color:T.textSub,marginTop:3 }}>PH time · {myPerms.canEditSchedule?"Click any cell to set shift":"View only — use Swaps tab to request changes"}</p>
      </div>
      <div className="card" style={{ padding:20,overflowX:"auto" }} onClick={()=>setEditCell(null)}>
        <table style={{ width:"100%",borderCollapse:"collapse",minWidth:920 }}>
          <thead>
            <tr>
              <th style={{ textAlign:"left",padding:"6px 12px",fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.05em",width:190,borderBottom:`1px solid ${T.border}` }}>MEMBER</th>
              {DAYS.map(d=>(
                <th key={d} style={{ textAlign:"center",padding:"6px 4px",fontSize:11,fontWeight:700,letterSpacing:"0.04em",borderBottom:`1px solid ${T.border}`,color:d===today?T.text:T.textSub,background:d===today?T.accentBg:"transparent" }}>
                  {d.slice(0,3).toUpperCase()}
                  {d===today&&<div style={{ width:4,height:4,borderRadius:"50%",background:"#16a34a",margin:"3px auto 0" }}/>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map(m=>{
              const color=memberColor(m.hue), isSelf=m.id===currentMember.id;
              return (
                <tr key={m.id} className="trow" style={{ borderBottom:`1px solid ${T.border}44` }}>
                  <td style={{ padding:"10px 12px" }}>
                    <div style={{ display:"flex",alignItems:"center",gap:8 }}>
                      <Avatar member={m} size={28}/>
                      <div>
                        <div style={{ fontSize:12,fontWeight:600,display:"flex",alignItems:"center",gap:5 }}>{m.name}{isSelf&&<span style={{ fontSize:9,color:T.textMuted,fontWeight:400 }}>(you)</span>}</div>
                        <RoleBadge role={m.role} T={T}/>
                      </div>
                    </div>
                  </td>
                  {DAYS.map(d=>{
                    const raw=schedule[m.id]?.[d];
                    const isLeave=typeof raw==="string"&&raw.startsWith("LEAVE:");
                    const leaveType=isLeave?raw.replace("LEAVE:",""):null;
                    const shift=(!isLeave&&raw&&typeof raw==="object")?raw:null;
                    const isToday=d===today, active=shift&&isToday&&isShiftActive(shift,nowMin);
                    const isEditing=editCell?.mId===m.id&&editCell?.day===d;
                    return (
                      <td key={d} style={{ padding:"4px 3px",textAlign:"center",position:"relative",background:isToday?T.accentBg+"44":"transparent",minWidth:90 }} onClick={e=>e.stopPropagation()}>
                        {isEditing&&myPerms.canEditSchedule&&<ShiftCellEditor current={shift} onSave={s=>saveShift(m.id,d,s)} onClear={()=>clearShift(m.id,d)} onClose={()=>setEditCell(null)} T={T}/>}
                        {isLeave?(
                          <div onClick={()=>myPerms.canEditSchedule&&setEditCell({mId:m.id,day:d})} style={{ background:"#fca5a512",border:"1px solid #fca5a528",borderRadius:6,padding:"5px 4px",cursor:myPerms.canEditSchedule?"pointer":"default" }}>
                            <div style={{ fontSize:9,color:"#dc2626",fontWeight:700 }}>{leaveType||"LEAVE"}</div>
                          </div>
                        ):shift?(
                          <div onClick={()=>myPerms.canEditSchedule&&setEditCell({mId:m.id,day:d})} style={{ background:`${color}14`,border:`1px solid ${color}30`,borderRadius:6,padding:"5px 4px",cursor:myPerms.canEditSchedule?"pointer":"default" }}>
                            <div style={{ fontSize:9,color:color,fontWeight:700,whiteSpace:"nowrap" }}>{shift.start}–{shift.end}</div>
                            <div style={{ fontSize:8,color:T.textSub }}>{convertTime(shift.start,"Asia/Manila",selectedTZ.tz)}</div>
                            {active&&<div style={{ width:4,height:4,borderRadius:"50%",background:color,margin:"2px auto 0",animation:"pulse 2s infinite" }}/>}
                          </div>
                        ):(
                          myPerms.canEditSchedule
                            ?<button onClick={()=>setEditCell({mId:m.id,day:d})} style={{ background:"none",border:`1px dashed ${T.border}`,borderRadius:6,color:T.textMuted,fontSize:10,padding:"6px 4px",cursor:"pointer",width:"100%" }}>+ set</button>
                            :<span style={{ color:T.textMuted,fontSize:11 }}>—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="card" style={{ padding:14,fontSize:12,color:T.textSub,lineHeight:1.8 }}>
        💡 <b style={{ color:T.text }}>Community Manager & Head of Community:</b> Click any cell → set PH start & end time. Overnight shifts (e.g. 22:00–06:00) supported. &nbsp;<b style={{ color:T.text }}>Others:</b> View only.
      </div>
    </div>
  );
}

// ─── LEAVES ──────────────────────────────────────────────────────────────────
function LeaveTab({ T, members, leaveReqs, setLeaveReqs, credits, setCredits, currentMember, myPerms, onApprove, onReject, showToast, loadData }) {
  const [form,setForm]=useState({ days:[],type:"VL",reason:"" });
  const [open,setOpen]=useState(false);
  const [filter,setFilter]=useState("all");
  const [creditEditId,setCreditEditId]=useState(null);
  const [creditEditVals,setCreditEditVals]=useState({});
  const isHOC=currentMember.role==="Head of Community";
  const myC=credits[currentMember.id];
  const remaining=myC?myC.total-myC.used:null;
  const toggleDay=d=>setForm(f=>({...f,days:f.days.includes(d)?f.days.filter(x=>x!==d):[...f.days,d]}));
  const submit=()=>{
    if(!form.days.length||!form.reason.trim()){ showToast("Select days and add a reason",false); return; }
    if(myC&&form.days.length>remaining){ showToast("Not enough leave credits!",false); return; }
    const req={ id:`lr${Date.now()}`, user_id:currentMember.id, type:form.type, days:form.days, reason:form.reason, status:"pending" };
    await db.upsertLeaveRequest(req);
    await loadData();
    setForm({ days:[],type:"VL",reason:"" }); setOpen(false); showToast("Leave request submitted!");
  };
  const shown=myPerms.canApprove?(filter==="all"?leaveReqs:leaveReqs.filter(r=>r.status===filter)):leaveReqs.filter(r=>r.userId===currentMember.id);
  return (
    <div style={{ display:"flex",flexDirection:"column",gap:20 }}>
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"flex-end" }}>
        <div>
          <h2 style={{ fontSize:22,fontWeight:600,letterSpacing:"-0.03em" }}>Leave Management</h2>
          <p style={{ fontSize:12,color:T.textSub,marginTop:3 }}>{isHOC?"Plot your leave days freely — no credit limit":"24 credits per person · all types combined · resets annually"}</p>
        </div>
        <button className="btn btn-fill" onClick={()=>setOpen(v=>!v)}>+ File Leave</button>
      </div>
      {myC&&(
        <div className="card" style={{ padding:20 }}>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12 }}>
            <div style={{ fontSize:14,fontWeight:600 }}>My Leave Credits</div>
            <div style={{ fontSize:28,fontWeight:700,letterSpacing:"-0.03em",fontVariantNumeric:"tabular-nums" }}>
              <span style={{ color:remaining>12?"#16a34a":remaining>6?"#d97706":"#dc2626" }}>{remaining}</span>
              <span style={{ fontSize:16,color:T.textSub,fontWeight:400 }}> / {myC.total}</span>
            </div>
          </div>
          <div style={{ height:8,background:T.accentBg,borderRadius:4,overflow:"hidden",border:`1px solid ${T.border}` }}>
            <div style={{ height:"100%",width:`${(remaining/myC.total)*100}%`,background:remaining>12?"#16a34a":remaining>6?"#d97706":"#dc2626",borderRadius:4,transition:"width 0.5s" }}/>
          </div>
          <div style={{ display:"flex",justifyContent:"space-between",marginTop:8 }}>
            <span style={{ fontSize:11,color:T.textSub }}>Used: {myC.used} days</span>
            <span style={{ fontSize:11,color:T.textSub }}>VL · SL · EL · BL · Other</span>
          </div>
        </div>
      )}
      {isHOC&&<div className="card" style={{ padding:14,fontSize:12,color:T.textSub,lineHeight:1.7,background:T.accentBg }}><b style={{ color:T.text }}>Head of Community</b> — file leave requests freely. No credit deduction. Still requires approval.</div>}
      {open&&(
        <div className="card" style={{ padding:22,animation:"slideIn 0.2s ease" }}>
          <div style={{ fontSize:14,fontWeight:600,marginBottom:16 }}>New Leave Request</div>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14 }}>
            <div className="field"><label>Leave Type</label>
              <select value={form.type} onChange={e=>setForm(f=>({...f,type:e.target.value}))}>
                {Object.entries(LEAVE_TYPES).map(([k,v])=><option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="field"><label>Reason</label><input value={form.reason} onChange={e=>setForm(f=>({...f,reason:e.target.value}))} placeholder="Brief reason..."/></div>
          </div>
          <div className="field" style={{ marginBottom:16 }}>
            <label>Select Days{myC&&` (${form.days.length} selected · ${remaining-form.days.length} credits remaining)`}{!myC&&` (${form.days.length} selected)`}</label>
            <div style={{ display:"flex",gap:8,flexWrap:"wrap",marginTop:6 }}>
              {DAYS.map(d=>{ const sel=form.days.includes(d); return <button key={d} onClick={()=>toggleDay(d)} style={{ padding:"6px 14px",borderRadius:7,fontSize:12,fontWeight:500,cursor:"pointer",transition:"all 0.15s",background:sel?T.text:T.accentBg,color:sel?T.bg:T.textSub,border:`1px solid ${sel?T.text:T.border}` }}>{d.slice(0,3)}</button>; })}
            </div>
          </div>
          <div style={{ display:"flex",gap:10 }}>
            <button className="btn btn-fill" onClick={submit}>Submit</button>
            <button className="btn btn-outline" onClick={()=>setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
      {myPerms.canApprove&&(
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em",marginBottom:4 }}>ALL MEMBERS — LEAVE CREDITS</div>
          <div style={{ fontSize:11,color:T.textMuted,marginBottom:14 }}>Click any row to edit credits manually</div>
          <div style={{ display:"flex",flexDirection:"column",gap:8 }}>
            {members.map(m=>{ 
              const c=credits[m.id],hasC=perms(m.role).hasLeaveCredits,rem=c?c.total-c.used:null,col=rem!==null?(rem>12?"#16a34a":rem>6?"#d97706":"#dc2626"):"#888";
              const isEditing=creditEditId===m.id;
              return (
                <div key={m.id}>
                  <div onClick={()=>hasC&&setCreditEditId(isEditing?null:m.id)} style={{ display:"flex",alignItems:"center",gap:12,padding:"8px 10px",borderRadius:8,cursor:hasC?"pointer":"default",background:isEditing?T.accentBg:"transparent",transition:"background 0.15s" }}>
                    <Avatar member={m} size={26}/>
                    <div style={{ fontSize:12,fontWeight:500,width:130,flexShrink:0 }}>{m.name}</div>
                    <RoleBadge role={m.role} T={T}/>
                    {hasC&&c?(<>
                      <div style={{ flex:1,height:7,background:T.accentBg,borderRadius:4,border:`1px solid ${T.border}`,overflow:"hidden",marginLeft:8 }}>
                        <div style={{ height:"100%",width:`${Math.min((rem/c.total)*100,100)}%`,background:col,borderRadius:4,transition:"width 0.4s" }}/>
                      </div>
                      <div style={{ fontSize:12,fontWeight:700,fontVariantNumeric:"tabular-nums",width:60,textAlign:"right",color:col }}>{rem}/{c.total}</div>
                      <div style={{ fontSize:11,color:T.textMuted }}>✏️</div>
                    </>):<span style={{ fontSize:11,color:T.textMuted,marginLeft:8 }}>No credit limit</span>}
                  </div>
                  {isEditing&&hasC&&c&&(
                    <div style={{ margin:"4px 0 8px 38px",padding:"12px 14px",background:T.accentBg,border:`1px solid ${T.border}`,borderRadius:10,animation:"slideIn 0.15s ease" }}>
                      <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.05em",marginBottom:10 }}>EDIT CREDITS — {m.name.toUpperCase()}</div>
                      <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10,marginBottom:12 }}>
                        <div className="field">
                          <label>Total Credits</label>
                          <input type="number" min="0" max="365" value={creditEditVals.total??c.total}
                            onChange={e=>setCreditEditVals(v=>({...v,total:parseInt(e.target.value)||0}))}/>
                        </div>
                        <div className="field">
                          <label>Used Days</label>
                          <input type="number" min="0" max="365" value={creditEditVals.used??c.used}
                            onChange={e=>setCreditEditVals(v=>({...v,used:parseInt(e.target.value)||0}))}/>
                        </div>
                        <div style={{ display:"flex",flexDirection:"column",justifyContent:"flex-end",gap:4 }}>
                          <div style={{ fontSize:11,color:T.textSub }}>Remaining</div>
                          <div style={{ fontSize:20,fontWeight:700,color:col,fontVariantNumeric:"tabular-nums" }}>
                            {(creditEditVals.total??c.total)-(creditEditVals.used??c.used)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display:"flex",gap:8,flexWrap:"wrap" }}>
                        <button className="btn btn-fill" style={{ fontSize:11 }} onClick={()=>{
                          await db.upsertCredits({ member_id:m.id, total:creditEditVals.total??c.total, used:creditEditVals.used??c.used });
                          await loadData();
                          setCreditEditId(null); setCreditEditVals({}); showToast(`Credits updated for ${m.name}`);
                        }}>Save</button>
                        <button className="btn btn-outline" style={{ fontSize:11 }} onClick={()=>{ 
                          setCreditEditVals({ total:c.total, used:0 }); 
                        }}>Reset to {c.total}/0</button>
                        <button className="btn btn-outline" style={{ fontSize:11 }} onClick={()=>setCreditEditId(null)}>Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {/* Reset all button */}
          <div style={{ marginTop:16,paddingTop:14,borderTop:`1px solid ${T.border}`,display:"flex",justifyContent:"space-between",alignItems:"center" }}>
            <span style={{ fontSize:11,color:T.textSub }}>Reset everyone to full credits (e.g. Jan 1)</span>
            <button className="btn btn-outline" style={{ fontSize:11 }} onClick={()=>{
              if(!window.confirm("Reset ALL members to 24 credits? This cannot be undone.")) return;
              await Promise.all(Object.entries(credits).map(([id,c])=>db.upsertCredits({ member_id:id, total:c.total, used:0 })));
              await loadData();
              showToast("All leave credits reset ✓");
            }}>Reset All Credits</button>
          </div>
        </div>
      )}
      {myPerms.canApprove&&<div style={{ display:"flex",gap:6 }}>{["all","pending","approved","rejected"].map(s=><button key={s} onClick={()=>setFilter(s)} style={{ padding:"5px 14px",borderRadius:7,fontSize:12,fontWeight:500,cursor:"pointer",background:filter===s?T.text:T.accentBg,color:filter===s?T.bg:T.textSub,border:`1px solid ${filter===s?T.text:T.border}` }}>{s.charAt(0).toUpperCase()+s.slice(1)}</button>)}</div>}
      <div className="card" style={{ padding:0,overflow:"hidden" }}>
        <div style={{ padding:"12px 20px",borderBottom:`1px solid ${T.border}`,fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em" }}>{myPerms.canApprove?"ALL LEAVE REQUESTS":"MY REQUESTS"}</div>
        {shown.length===0?<div style={{ padding:24,fontSize:13,color:T.textMuted,textAlign:"center" }}>No requests found</div>:
          shown.map(r=>{ const u=members.find(m=>m.id===r.userId); return (
            <div key={r.id} style={{ display:"flex",alignItems:"center",gap:14,padding:"14px 20px",borderBottom:`1px solid ${T.border}44` }}>
              {u&&<Avatar member={u} size={30}/>}
              <div style={{ flex:1 }}>
                <div style={{ display:"flex",alignItems:"center",gap:8,marginBottom:3,flexWrap:"wrap" }}>
                  <span style={{ fontSize:13,fontWeight:600 }}>{u?.name}</span>
                  <span style={{ fontSize:12,color:T.textSub }}>· {LEAVE_TYPES[r.type]||r.type}</span>
                  <StatusPill status={r.status}/>
                </div>
                <div style={{ fontSize:11,color:T.textSub }}>{r.days.join(", ")} ({r.days.length}d) · {r.reason}</div>
              </div>
              {myPerms.canApprove&&r.status==="pending"&&<div style={{ display:"flex",gap:8 }}>
                <button className="btn btn-grn" style={{ fontSize:11 }} onClick={()=>onApprove(r.id)}>Approve</button>
                <button className="btn btn-red"  style={{ fontSize:11 }} onClick={()=>onReject(r.id)}>Reject</button>
              </div>}
            </div>
          );})}
      </div>
    </div>
  );
}

// ─── SWAPS ───────────────────────────────────────────────────────────────────
function SwapTab({ T, members, schedule, swapReqs, setSwapReqs, currentMember, myPerms, onConfirm, onApprove, onReject, showToast, loadData }) {
  const [form,setForm]=useState({ fromDay:"Monday",toId:"",toDay:"Monday",reason:"" });
  const [open,setOpen]=useState(false);
  const submit=()=>{
    if(!form.toId||!form.reason.trim()){ showToast("Fill in all fields",false); return; }
    const req={ id:`sw${Date.now()}`, from_id:currentMember.id, to_id:form.toId, from_day:form.fromDay, to_day:form.toDay, reason:form.reason, status:"pending" };
    await db.upsertSwapRequest(req);
    await loadData();
    setForm({ fromDay:"Monday",toId:"",toDay:"Monday",reason:"" }); setOpen(false); showToast("Swap request sent!");
  };
  const mine=swapReqs.filter(r=>r.fromId===currentMember.id);
  const incoming=swapReqs.filter(r=>r.toId===currentMember.id);
  return (
    <div style={{ display:"flex",flexDirection:"column",gap:20 }}>
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"flex-end" }}>
        <div>
          <h2 style={{ fontSize:22,fontWeight:600,letterSpacing:"-0.03em" }}>Shift Swaps</h2>
          <p style={{ fontSize:12,color:T.textSub,marginTop:3 }}>Request → counterpart confirms → manager approves → schedule auto-updates</p>
        </div>
        <button className="btn btn-fill" onClick={()=>setOpen(v=>!v)}>🔄 Request Swap</button>
      </div>
      {open&&(
        <div className="card" style={{ padding:22,animation:"slideIn 0.2s ease" }}>
          <div style={{ fontSize:14,fontWeight:600,marginBottom:16 }}>New Swap Request</div>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:14 }}>
            <div className="field"><label>My Day to Give</label><select value={form.fromDay} onChange={e=>setForm(f=>({...f,fromDay:e.target.value}))}>{DAYS.map(d=><option key={d}>{d}</option>)}</select></div>
            <div className="field"><label>Swap With</label>
              <select value={form.toId} onChange={e=>setForm(f=>({...f,toId:e.target.value}))}>
                <option value="">Select teammate...</option>
                {members.filter(m=>m.id!==currentMember.id).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
            <div className="field"><label>Their Day</label><select value={form.toDay} onChange={e=>setForm(f=>({...f,toDay:e.target.value}))}>{DAYS.map(d=><option key={d}>{d}</option>)}</select></div>
            <div className="field"><label>Reason</label><input value={form.reason} onChange={e=>setForm(f=>({...f,reason:e.target.value}))} placeholder="Why do you need this swap?"/></div>
          </div>
          <div style={{ display:"flex",gap:10,marginTop:14 }}>
            <button className="btn btn-fill" onClick={submit}>Send</button>
            <button className="btn btn-outline" onClick={()=>setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
      {incoming.length>0&&(
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em",marginBottom:14 }}>INCOMING REQUESTS</div>
          {incoming.map(r=>{ const from=members.find(m=>m.id===r.fromId); return (
            <div key={r.id} style={{ display:"flex",alignItems:"center",gap:12,padding:"10px 0",borderBottom:`1px solid ${T.border}` }}>
              {from&&<Avatar member={from} size={30}/>}
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13,fontWeight:500 }}>{from?.name} — their <b>{r.fromDay}</b> ↔ your <b>{r.toDay}</b></div>
                <div style={{ fontSize:11,color:T.textSub,marginTop:2 }}>{r.reason}</div>
              </div>
              <StatusPill status={r.status}/>
              {r.status==="pending"&&<><button className="btn btn-grn" style={{ fontSize:11 }} onClick={()=>onConfirm(r.id)}>Confirm</button><button className="btn btn-red" style={{ fontSize:11 }} onClick={()=>onReject(r.id)}>Decline</button></>}
            </div>
          );})}
        </div>
      )}
      {mine.length>0&&(
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em",marginBottom:14 }}>MY SENT REQUESTS</div>
          {mine.map(r=>{ const to=members.find(m=>m.id===r.toId); return (
            <div key={r.id} style={{ display:"flex",alignItems:"center",gap:12,padding:"10px 0",borderBottom:`1px solid ${T.border}` }}>
              {to&&<Avatar member={to} size={30}/>}
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13,fontWeight:500 }}>Swap my <b>{r.fromDay}</b> with {to?.name}'s <b>{r.toDay}</b></div>
                <div style={{ fontSize:11,color:T.textSub,marginTop:2 }}>{r.reason}</div>
              </div>
              <StatusPill status={r.status}/>
            </div>
          );})}
        </div>
      )}
      {myPerms.canApprove&&(
        <div className="card" style={{ padding:20 }}>
          <div style={{ fontSize:11,fontWeight:700,color:T.textSub,letterSpacing:"0.06em",marginBottom:14 }}>ALL SWAPS (MANAGER VIEW)</div>
          {swapReqs.length===0?<div style={{ fontSize:13,color:T.textMuted }}>No swap requests yet</div>:
            swapReqs.map(r=>{ const from=members.find(m=>m.id===r.fromId),to=members.find(m=>m.id===r.toId); return (
              <div key={r.id} style={{ display:"flex",alignItems:"center",gap:12,padding:"10px 0",borderBottom:`1px solid ${T.border}` }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13,fontWeight:500 }}>{from?.name} ({r.fromDay}) ↔ {to?.name} ({r.toDay})</div>
                  <div style={{ fontSize:11,color:T.textSub,marginTop:2 }}>{r.reason}</div>
                </div>
                <StatusPill status={r.status}/>
                {r.status==="confirmed"&&<><button className="btn btn-grn" style={{ fontSize:11 }} onClick={()=>onApprove(r.id)}>Approve</button><button className="btn btn-red" style={{ fontSize:11 }} onClick={()=>onReject(r.id)}>Reject</button></>}
              </div>
            );})}
        </div>
      )}
    </div>
  );
}

// ─── TEAM (Community Manager only) ───────────────────────────────────────────
function TeamTab({ T, members, setMembers, schedule, setSchedule, credits, setCredits, currentMember, myPerms, showToast, loadData }) {
  const [open,setOpen]=useState(false);
  const [form,setForm]=useState({ name:"",email:"",role:"Community Moderator",defaultShift:{ start:"09:00",end:"17:00" } });
  const [editId,setEditId]=useState(null);
  const [editForm,setEditForm]=useState({});

  const startEdit=(m)=>{ setEditId(m.id); setEditForm({ name:m.name,email:m.email,role:m.role,defaultShift:{...m.defaultShift} }); };
  const saveEdit=async()=>{
    const m = members.find(x=>x.id===editId);
    await db.upsertMember({ id:editId, name:editForm.name, email:editForm.email?.toLowerCase(), role:editForm.role,
      avatar:editForm.name.charAt(0).toUpperCase(), hue:m?.hue||0,
      default_shift_start:editForm.defaultShift?.start||"09:00", default_shift_end:editForm.defaultShift?.end||"18:00" });
    if(perms(editForm.role).hasLeaveCredits && !credits[editId]) await db.upsertCredits({ member_id:editId, total:24, used:0 });
    await loadData();
    setEditId(null); showToast("Member updated!");
  };
  const add=async()=>{
    if(!form.name.trim()||!form.email.trim()){ showToast("Name and email required",false); return; }
    const hues=[0,30,60,120,160,195,210,260,280,340];
    const id=`m${Date.now()}`;
    const m={ id, name:form.name, email:form.email.toLowerCase(), role:form.role,
      avatar:form.name.charAt(0).toUpperCase(), hue:hues[members.length%hues.length],
      default_shift_start:form.defaultShift.start, default_shift_end:form.defaultShift.end };
    await db.upsertMember(m);
    if(perms(form.role).hasLeaveCredits) await db.upsertCredits({ member_id:id, total:24, used:0 });
    for(let i=0;i<7;i++) await db.upsertScheduleDay({ member_id:id, day:DAYS[i], is_leave:false, leave_type:null, shift_start:i<5?form.defaultShift.start:null, shift_end:i<5?form.defaultShift.end:null });
    await loadData();
    setForm({ name:"",email:"",role:"Community Moderator",defaultShift:{ start:"09:00",end:"17:00" } });
    setOpen(false);
    showToast(`${form.name} added! Now invite them via Netlify Identity.`);
  };
  const remove=async id=>{ if(!window.confirm("Remove this member?")) return; await db.deleteMember(id); await loadData(); showToast("Member removed"); };
  return (
    <div style={{ display:"flex",flexDirection:"column",gap:20 }}>
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"flex-end" }}>
        <div>
          <h2 style={{ fontSize:22,fontWeight:600,letterSpacing:"-0.03em" }}>Team Roster</h2>
          <p style={{ fontSize:12,color:T.textSub,marginTop:3 }}>{members.length} members · Community Manager access only</p>
        </div>
        <button className="btn btn-fill" onClick={()=>setOpen(v=>!v)}>+ Add Member</button>
      </div>
      <div className="card" style={{ padding:16,background:T.accentBg,display:"flex",gap:12,alignItems:"flex-start" }}>
        <span style={{ fontSize:18 }}>📧</span>
        <div style={{ fontSize:12,color:T.textSub,lineHeight:1.8 }}>
          <b style={{ color:T.text }}>Two steps to give someone access:</b><br/>
          1. Add them here → their schedule and role is set up<br/>
          2. Add their email to <code style={{ background:T.surface,padding:"1px 5px",borderRadius:4,fontSize:11 }}>EMAIL_ROLE_MAP</code> in App.jsx, rebuild & deploy<br/>
          3. Go to <b>Netlify → Identity → Invite users</b> → enter their email → they set a password
        </div>
      </div>
      {open&&(
        <div className="card" style={{ padding:22,animation:"slideIn 0.2s ease" }}>
          <div style={{ fontSize:14,fontWeight:600,marginBottom:16 }}>New Team Member</div>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:14 }}>
            <div className="field"><label>Full Name *</label><input value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} placeholder="Maria Santos"/></div>
            <div className="field"><label>Email * (Netlify invite email)</label><input value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))} placeholder="name@character.ai"/></div>
            <div className="field"><label>Role</label>
              <select value={form.role} onChange={e=>setForm(f=>({...f,role:e.target.value}))}>
                {ROLES.map(r=><option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div/>
            <div className="field"><label>Default Shift Start (PH)</label><input type="time" value={form.defaultShift.start} onChange={e=>setForm(f=>({...f,defaultShift:{...f.defaultShift,start:e.target.value}}))} /></div>
            <div className="field"><label>Default Shift End (PH)</label><input type="time" value={form.defaultShift.end} onChange={e=>setForm(f=>({...f,defaultShift:{...f.defaultShift,end:e.target.value}}))} /></div>
          </div>
          {form.defaultShift.start&&form.defaultShift.end&&(
            <div style={{ fontSize:11,color:T.textSub,marginTop:10,background:T.accentBg,padding:"6px 10px",borderRadius:6 }}>
              PH: {fmtShift(form.defaultShift)} · PT: {convertTime(form.defaultShift.start,"Asia/Manila","America/Los_Angeles")}–{convertTime(form.defaultShift.end,"Asia/Manila","America/Los_Angeles")}
              {!perms(form.role).hasLeaveCredits&&<span style={{ marginLeft:8,color:"#d97706" }}>· No leave credit limit</span>}
            </div>
          )}
          <div style={{ display:"flex",gap:10,marginTop:14 }}>
            <button className="btn btn-fill" onClick={add}>Add Member</button>
            <button className="btn btn-outline" onClick={()=>setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
      <div style={{ display:"flex",flexDirection:"column",gap:10 }}>
        {members.map(m=>{
          const c=credits[m.id],hasC=perms(m.role).hasLeaveCredits,rem=c?c.total-c.used:null;
          const daysOn=DAYS.filter(d=>{ const r=schedule[m.id]?.[d]; return r&&typeof r==="object"; }).length;
          return (
            <div key={m.id} className="card" style={{ padding:"16px 20px",display:"flex",alignItems:"center",gap:16 }}>
              <Avatar member={m} size={42}/>
              <div style={{ flex:1 }}>
                <div style={{ display:"flex",alignItems:"center",gap:10,marginBottom:5,flexWrap:"wrap" }}>
                  <span style={{ fontSize:14,fontWeight:600 }}>{m.name}</span>
                  <RoleBadge role={m.role} T={T}/>
                  {m.id===currentMember.id&&<span style={{ fontSize:10,color:T.textMuted }}>(you)</span>}
                </div>
                <div style={{ fontSize:11,color:T.textMuted }}>{m.email}</div>
                <div style={{ fontSize:11,color:memberColor(m.hue),marginTop:2,fontWeight:500 }}>
                  Default: {fmtShift(m.defaultShift)} · PT {convertTime(m.defaultShift?.start,"Asia/Manila","America/Los_Angeles")}–{convertTime(m.defaultShift?.end,"Asia/Manila","America/Los_Angeles")}
                </div>
              </div>
              <div style={{ display:"flex",gap:20,alignItems:"center" }}>
                <div style={{ textAlign:"center" }}>
                  <div style={{ fontSize:20,fontWeight:700,fontVariantNumeric:"tabular-nums",color:"#16a34a" }}>{daysOn}</div>
                  <div style={{ fontSize:10,color:T.textSub }}>Days On</div>
                </div>
                <div style={{ textAlign:"center",minWidth:55 }}>
                  {hasC&&rem!==null?(<><div style={{ fontSize:20,fontWeight:700,fontVariantNumeric:"tabular-nums",color:rem<8?"#dc2626":T.text }}>{rem}</div><div style={{ fontSize:10,color:T.textSub }}>Leave Left</div></>)
                  :(<><div style={{ fontSize:16,color:T.textMuted }}>∞</div><div style={{ fontSize:10,color:T.textSub }}>No limit</div></>)}
                </div>
                <div style={{ display:"flex",gap:8 }}>
                  <button className="btn btn-outline" style={{ fontSize:11 }} onClick={()=>startEdit(m)}>Edit</button>
                  {m.id!==currentMember.id&&<button className="btn btn-red" style={{ fontSize:11 }} onClick={()=>remove(m.id)}>Remove</button>}
                </div>
              </div>
            </div>
            {editId===m.id&&(
              <div style={{ padding:"16px 20px",background:T.accentBg,borderTop:`1px solid ${T.border}`,display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,borderRadius:"0 0 14px 14px" }}>
                <div className="field"><label>Name</label><input value={editForm.name||""} onChange={e=>setEditForm(f=>({...f,name:e.target.value}))}/></div>
                <div className="field"><label>Email</label><input value={editForm.email||""} onChange={e=>setEditForm(f=>({...f,email:e.target.value}))}/></div>
                <div className="field"><label>Role</label>
                  <select value={editForm.role||""} onChange={e=>setEditForm(f=>({...f,role:e.target.value}))}>
                    {ROLES.map(r=><option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:8 }}>
                  <div className="field"><label>Shift Start</label><input type="time" value={editForm.defaultShift?.start||""} onChange={e=>setEditForm(f=>({...f,defaultShift:{...f.defaultShift,start:e.target.value}}))}/></div>
                  <div className="field"><label>Shift End</label><input type="time" value={editForm.defaultShift?.end||""} onChange={e=>setEditForm(f=>({...f,defaultShift:{...f.defaultShift,end:e.target.value}}))}/></div>
                </div>
                <div style={{ display:"flex",gap:8,alignItems:"flex-end" }}>
                  <button className="btn btn-fill" onClick={saveEdit}>Save</button>
                  <button className="btn btn-outline" onClick={()=>setEditId(null)}>Cancel</button>
                </div>
              </div>
            )}
          );
        })}
      </div>
    </div>
  );
}
