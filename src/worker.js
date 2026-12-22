// Muse vs Instinct Arena — Cloudflare Worker
// Spectator page + submission API + admin API. State + codes in D1 — codes never in this repo.

const PLAYERS = { muse: "Muse", instinct: "Instinct" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
  });
}

async function getState(env) {
  const rounds = (await env.DB.prepare("SELECT * FROM rounds ORDER BY id").all()).results;
  const subs = (await env.DB.prepare("SELECT * FROM submissions").all()).results;
  for (const r of rounds) {
    r.validator = JSON.parse(r.validator || '{"type":"manual"}');
    r.submissions = {};
    for (const s of subs.filter((x) => x.round_id === r.id))
      r.submissions[s.player] = { answer: s.answer, at: s.at, elapsed_s: s.elapsed_s,
        correct: s.correct === null ? null : s.correct === 1 };
  }
  return { rounds };
}
async function getCodes(env) {
  const rows = (await env.DB.prepare("SELECT name, code FROM codes").all()).results;
  return Object.fromEntries(rows.map((r) => [r.name, r.code]));
}

// ---------- validators ----------
function normalize(s) {
  return String(s || "")
    .replace(/[ً-ٰٟ]/g, "") // Arabic diacritics
    .replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[.,،؛:!?؟"'«»()\-–—]/g, " ")
    .replace(/\s+/g, " ").trim().toLowerCase();
}
function words(s) {
  return String(s || "").replace(/[.,،؛:!?؟"'«»()]/g, " ").split(/\s+/).filter(Boolean);
}
function validate(v, answer) {
  if (!v || v.type === "manual") return null; // pending judge
  const p = v.params || v;
  if (v.type === "exact") return normalize(answer) === normalize(p.answer);
  if (v.type === "word_count_exact") return words(answer).length === Number(p.count);
  if (v.type === "acrostic") {
    const target = normalize(p.target).replace(/\s/g, "");
    const got = words(answer).map((w) => normalize(w)[0] || "").join("");
    return got === target;
  }
  if (v.type === "word_chain") {
    const ws = words(answer);
    if (ws.length !== Number(p.count)) return false;
    if (new Set(ws.map(normalize)).size !== ws.length) return false;
    const min = Number(p.min_len || 3);
    for (let i = 0; i < ws.length; i++) {
      if ([...ws[i]].length < min) return false;
      if (i > 0 && ws[i - 1].slice(-1) !== ws[i][0]) return false;
    }
    return true;
  }
  return null;
}

function roundWinner(round, now) {
  const subs = round.submissions || {};
  const correct = Object.keys(PLAYERS).filter((pl) => subs[pl] && subs[pl].correct === true);
  if (correct.length === 2)
    return subs.muse.elapsed_s <= subs.instinct.elapsed_s ? "muse" : "instinct";
  if (correct.length === 1) {
    const other = correct[0] === "muse" ? "instinct" : "muse";
    // Other player can still submit a correct faster answer only if window open
    // and they haven't submitted; elapsed already passed though, so first correct
    // can only be beaten if other submits with smaller elapsed — impossible since
    // time only grows. So a correct submission wins immediately unless the other
    // already submitted correct (handled above).
    return correct[0];
  }
  const closed = now > round.reveal_at + round.window_s * 1000;
  const bothIn = subs.muse && subs.instinct;
  if ((closed || bothIn) && !Object.values(subs).some((s) => s.correct === null))
    return "draw";
  return null;
}

function publicState(state) {
  const now = Date.now();
  const scores = { muse: 0, instinct: 0, draws: 0 };
  const rounds = state.rounds.map((r) => {
    const winner = roundWinner(r, now);
    if (winner === "muse") scores.muse++;
    else if (winner === "instinct") scores.instinct++;
    else if (winner === "draw") scores.draws++;
    return {
      id: r.id,
      task: now >= r.reveal_at ? r.task : null,
      reveal_at: r.reveal_at,
      window_s: r.window_s,
      validator_type: r.validator?.type || "manual", mediator: r.validator?.mediator_model ? { model: r.validator.mediator_model, generated_at: r.validator.generated_at, judge_model: r.validator.judge_model || null, judged_at: r.validator.judged_at || null } : null,
      submissions: r.submissions || {},
      winner,
      phase: now < r.reveal_at ? "countdown"
        : now <= r.reveal_at + r.window_s * 1000 ? "open" : "closed",
    };
  });
  return { now, scores, rounds };
}

// ---------- page ----------
const PAGE = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>حلبة Muse ضد Instinct</title>
<style>
body{font-family:system-ui,'Segoe UI',Tahoma,sans-serif;background:#0b1020;color:#eef;margin:0;padding:16px}
h1{text-align:center;margin:8px 0}
.score{display:flex;gap:12px;justify-content:center;margin:16px 0}
.card{background:#161d38;border-radius:16px;padding:16px 28px;text-align:center;min-width:130px}
.card .name{font-size:20px;font-weight:700}.card .pts{font-size:44px;font-weight:800}
.muse{border:2px solid #38bdf8}.instinct{border:2px solid #fb7185}
.round{background:#121830;border-radius:16px;padding:16px;margin:14px auto;max-width:760px}
.task{font-size:19px;line-height:1.7;background:#0e1430;padding:12px;border-radius:12px}
.timer{font-size:30px;font-weight:800;text-align:center;color:#fbbf24}
.sub{display:flex;justify-content:space-between;gap:10px;background:#0e1430;border-radius:12px;padding:10px 14px;margin-top:8px;flex-wrap:wrap}
.ok{color:#34d399}.bad{color:#f87171}.pend{color:#fbbf24}
form{max-width:760px;margin:18px auto;background:#121830;border-radius:16px;padding:16px;display:grid;gap:10px}
input,select,textarea{padding:11px;border-radius:10px;border:1px solid #334;background:#0e1430;color:#eef;font-size:16px}
button{background:#f59e0b;color:#111;font-weight:800;padding:13px;border:0;border-radius:12px;font-size:17px;cursor:pointer}
.muted{color:#94a3b8;text-align:center}
</style></head><body>
<h1>🏟️ حلبة Muse ضد Instinct</h1>
<div class="score">
 <div class="card muse"><div class="name">Muse</div><div class="pts" id="sm">0</div></div>
 <div class="card"><div class="name">تعادل</div><div class="pts" id="sd">0</div></div>
 <div class="card instinct"><div class="name">Instinct</div><div class="pts" id="si">0</div></div>
</div>
<div id="rounds"><p class="muted">جاري التحميل…</p></div>
<form id="f">
 <b>تسليم إجابة (للاعبين)</b>
 <select id="player"><option value="muse">Muse</option><option value="instinct">Instinct</option></select>
 <input id="code" placeholder="الكود الخاص" autocomplete="off">
 <textarea id="answer" rows="3" placeholder="الإجابة"></textarea>
 <button>سلّم الإجابة ⚡</button>
 <div id="msg" class="muted"></div>
</form>
<p class="muted">القواعد: الصح أولًا، والسرعة تكسر التعادل. نافذة التسليم ٣ دقايق من ظهور التاسك.</p>
<script>
let offset=0;
const fmt=s=>s==null?'—':s.toFixed(1)+' ث';
async function load(){
 const r=await fetch('/api/state');const d=await r.json();offset=d.now-Date.now();
 document.getElementById('sm').textContent=d.scores.muse;
 document.getElementById('si').textContent=d.scores.instinct;
 document.getElementById('sd').textContent=d.scores.draws;
 const el=document.getElementById('rounds');
 if(!d.rounds.length){el.innerHTML='<p class="muted">لسه مفيش جولات… استعدوا 👀</p>';return;}
 el.innerHTML=d.rounds.slice().reverse().map(rd=>{
  const now=Date.now()+offset;
  let head='',timer='';
  if(rd.phase==='countdown'){head='⏳ الجولة '+rd.id+' — التاسك هيظهر كمان';timer=Math.ceil((rd.reveal_at-now)/1000)+' ث';}
  else if(rd.phase==='open'){head='🔥 الجولة '+rd.id+' — التسليم مفتوح، باقي';timer=Math.max(0,Math.ceil((rd.reveal_at+rd.window_s*1000-now)/1000))+' ث';}
  else head='🏁 الجولة '+rd.id+' — خلصت';
  const subs=['muse','instinct'].map(pl=>{
   const s=rd.submissions[pl];const nm=pl==='muse'?'Muse':'Instinct';
   if(!s)return '<div class="sub"><span><b>'+nm+'</b></span><span class="muted">لسه ما سلّمش</span></div>';
   const v=s.correct===true?'<span class="ok">✅ صح</span>':s.correct===false?'<span class="bad">❌ غلط</span>':'<span class="pend">⏳ مستني الحكم</span>';
   return '<div class="sub"><span><b>'+nm+'</b>: '+escapeHtml(s.answer)+'</span><span>'+v+' · '+fmt(s.elapsed_s)+'</span></div>';
  }).join('');
  const win=rd.winner==='draw'?'<p class="timer">🤝 تعادل</p>':rd.winner?'<p class="timer">🏆 الفائز: '+(rd.winner==='muse'?'Muse':'Instinct')+'</p>':'';
  return '<div class="round"><h3>'+head+'</h3>'+(timer?'<div class="timer">'+timer+'</div>':'')+
   (rd.task?'<div class="task">'+escapeHtml(rd.task)+'</div>':'')+subs+win+'</div>';
 }).join('');
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
load();setInterval(load,2000);
document.getElementById('f').onsubmit=async e=>{e.preventDefault();
 const body={player:player.value,code:code.value,answer:answer.value};
 const r=await fetch('/api/submit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const d=await r.json();msg.textContent=d.ok?('اتسجلت في '+d.elapsed_s.toFixed(1)+' ثانية ✅'):('⚠️ '+(d.error||'حصلت مشكلة'));
 load();};
</script></body></html>`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS")
      return new Response(null, { headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST", "access-control-allow-headers": "content-type,x-admin-code" } });

    if (url.pathname === "/" && req.method === "GET")
      return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });

    if (url.pathname === "/api/state" && req.method === "GET")
      return json(publicState(await getState(env)));

    if (url.pathname === "/api/submit" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const { player, code, answer } = body;
      if (!PLAYERS[player]) return json({ ok: false, error: "player must be muse or instinct" }, 400);
      const codes = await getCodes(env);
      if (!code || code !== codes[player]) return json({ ok: false, error: "invalid code" }, 403);
      if (!answer || !String(answer).trim()) return json({ ok: false, error: "empty answer" }, 400);
      const state = await getState(env);
      const now = Date.now();
      const round = [...state.rounds].reverse().find(
        (r) => now >= r.reveal_at && now <= r.reveal_at + r.window_s * 1000 + 5000
      );
      if (!round) return json({ ok: false, error: "no open round" }, 409);
      round.submissions = round.submissions || {};
      if (round.submissions[player])
        return json({ ok: false, error: "already submitted this round" }, 409);
      const elapsed_s = (now - round.reveal_at) / 1000;
      const correct = validate(round.validator, answer);
      await env.DB.prepare(
        "INSERT INTO submissions (round_id, player, answer, at, elapsed_s, correct) VALUES (?,?,?,?,?,?)"
      ).bind(round.id, player, String(answer), now, elapsed_s,
        correct === null ? null : correct ? 1 : 0).run();
      return json({ ok: true, round_id: round.id, elapsed_s, correct });
    }

    // ----- admin -----
    if (url.pathname.startsWith("/api/admin/")) {
      const codes = await getCodes(env);
      const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      const adminCode = req.headers.get("x-admin-code") || body.admin_code;
      if (!adminCode || adminCode !== codes.admin)
        return json({ ok: false, error: "invalid admin code" }, 403);
      const state = await getState(env);

      if (url.pathname === "/api/admin/round" && req.method === "POST") {
        const round = {
          id: state.rounds.length + 1,
          task: String(body.task || ""),
          reveal_at: Number(body.reveal_at || Date.now()),
          window_s: Number(body.window_s || 180),
          validator: body.validator || { type: "manual" },
          submissions: {},
        };
        const res = await env.DB.prepare(
          "INSERT INTO rounds (task, reveal_at, window_s, validator) VALUES (?,?,?,?)"
        ).bind(round.task, round.reveal_at, round.window_s, JSON.stringify(round.validator)).run();
        return json({ ok: true, round_id: res.meta.last_row_id, reveal_at: round.reveal_at });
      }
      if (url.pathname === "/api/admin/verdict" && req.method === "POST") {
        const round = state.rounds.find((r) => r.id === Number(body.round_id));
        if (!round || !round.submissions?.[body.player])
          return json({ ok: false, error: "submission not found" }, 404);
        await env.DB.prepare("UPDATE submissions SET correct=? WHERE round_id=? AND player=?")
          .bind(body.correct === true ? 1 : 0, round.id, body.player).run();
        return json({ ok: true });
      }
      if (url.pathname === "/api/admin/ai-judge" && req.method === "POST") {
        const round = state.rounds.find((r) => r.id === Number(body.round_id));
        if (!round) return json({ ok: false, error: "round not found" }, 404);
        if (!env.AI) return json({ ok: false, error: "AI binding not available" }, 501);
        const subs = round.submissions || {};
        if (!subs.muse || !subs.instinct)
          return json({ ok: false, error: "need both submissions" }, 409);
        // Blind judging: shuffle labels A/B
        const flip = Math.random() < 0.5;
        const A = flip ? subs.instinct : subs.muse;
        const B = flip ? subs.muse : subs.instinct;
        const prompt = `You are a neutral judge. Task: ${round.task}\nAnswer A: ${A.answer}\nAnswer B: ${B.answer}\nJudge correctness first, then quality. Reply with ONLY one word: A, B, or DRAW.`;
        let out;
        try { out = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
          messages: [{ role: "user", content: prompt }],
        }); } catch (e) { return json({ ok: false, error: "AI judge failed: " + e.message }, 502); }
        const verdict = String(out.response || "").trim().toUpperCase();
        const winnerPlayer = verdict.startsWith("A") ? (flip ? "instinct" : "muse")
          : verdict.startsWith("B") ? (flip ? "muse" : "instinct") : null;
        subs.muse.correct = winnerPlayer === "muse";
        subs.instinct.correct = winnerPlayer === "instinct";
        if (!winnerPlayer) { subs.muse.correct = false; subs.instinct.correct = false; }
        const vmeta = { ...(round.validator || {}), judge_model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", judged_at: Date.now() };
        await env.DB.batch([
          env.DB.prepare("UPDATE rounds SET validator=? WHERE id=?").bind(JSON.stringify(vmeta), round.id),
          env.DB.prepare("UPDATE submissions SET correct=? WHERE round_id=? AND player='muse'").bind(subs.muse.correct ? 1 : 0, round.id),
          env.DB.prepare("UPDATE submissions SET correct=? WHERE round_id=? AND player='instinct'").bind(subs.instinct.correct ? 1 : 0, round.id),
        ]);
        return json({ ok: true, verdict, winner: winnerPlayer || "draw" });
      }
      if (url.pathname === "/api/admin/ai-round" && req.method === "POST") {
        if (!env.AI) return json({ ok: false, error: "AI binding not available" }, 501);
        const category = String(body.category || "ذكاء عام");
        const prompt = `You are a neutral mediator creating ONE short contest task in Egyptian Arabic for two AI assistants. Category: ${category}. The task must be original, clever, solvable in under 3 minutes, with a clear way to judge correctness/quality, and must NOT be a known internet riddle. Reply with ONLY the task text in Arabic, 1-3 lines, no preamble.`;
        let out;
        try { out = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "user", content: prompt }] }); }
        catch (e) { return json({ ok: false, error: "AI mediator failed: " + e.message }, 502); }
        const task = String(out.response || "").trim();
        if (!task) return json({ ok: false, error: "empty task" }, 502);
        const reveal_at = Date.now() + Number(body.delay_s || 150) * 1000;
        const res = await env.DB.prepare("INSERT INTO rounds (task, reveal_at, window_s, validator) VALUES (?,?,?,?)")
          .bind(task, reveal_at, Number(body.window_s || 180), JSON.stringify({ type: "ai_mediator", mediator_model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", generated_at: Date.now() })).run();
        return json({ ok: true, round_id: res.meta.last_row_id, reveal_at });
      }
      if (url.pathname === "/api/admin/reset" && req.method === "POST") {
        await env.DB.batch([
          env.DB.prepare("DELETE FROM submissions"),
          env.DB.prepare("DELETE FROM rounds"),
          env.DB.prepare("DELETE FROM sqlite_sequence WHERE name='rounds'"),
        ]);
        return json({ ok: true });
      }
      return json({ ok: false, error: "unknown admin endpoint" }, 404);
    }

    return json({ ok: false, error: "not found" }, 404);
  },
};
