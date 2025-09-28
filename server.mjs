// server.mjs
import express from 'express'
import basicAuth from 'express-basic-auth'
import bodyParser from 'body-parser'
import { JSONFilePreset } from 'lowdb/node'
import { DateTime } from 'luxon'
import path from 'path'
import { fileURLToPath } from 'url'
import dotenv from 'dotenv'
import ExcelJS from 'exceljs'

dotenv.config()
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PORT = process.env.PORT || 3000
const ADMIN_USER = process.env.ADMIN_USER || 'Paz'
const ADMIN_PASS = process.env.ADMIN_PASS || 'Paz'
const TZ = process.env.TZ || 'Asia/Jerusalem'
const DATA_DIR = process.env.DATA_DIR || __dirname  // mount a persistent disk here in cloud

const nowIL = () => DateTime.now().setZone(TZ)
const fmtIL = iso => iso ? DateTime.fromISO(iso).setZone(TZ).toFormat('yyyy-LL-dd HH:mm') : '—'

// ===== DB (persisted in DATA_DIR) =====
const dbPath = path.join(DATA_DIR, 'data.json')
const db = await JSONFilePreset(dbPath, {
  points: {},
  polls: {},
  users: {}
})

// ===== APP =====
const app = express()
app.set('trust proxy', true)
app.use(bodyParser.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true }))

app.get('/health', (req,res)=>res.json({ ok:true, time:new Date().toISOString(), dataPath: dbPath }))

app.use('/admin', basicAuth({
  users: { [ADMIN_USER]: ADMIN_PASS },
  challenge: true,
  realm: 'WA-POLL-ADMIN'
}))

const parseAbsOrRel = (base, input) => {
  if (!input) return null
  const m = input.match(/^\+(\d+)(m|h|d)$/i)
  if (m) {
    const n = parseInt(m[1], 10)
    const unit = m[2].toLowerCase()
    return base.plus({ [unit === 'm' ? 'minutes' : unit === 'h' ? 'hours' : 'days']: n })
  }
  const abs = DateTime.fromFormat(input, 'yyyy-LL-dd HH:mm', { zone: TZ })
  return abs.isValid ? abs : null
}

// Webhooks
app.post('/hook/poll_created', async (req,res)=>{
  try {
    const { pollId, chatId, options } = req.body || {}
    if (!pollId || !chatId || !Array.isArray(options)) return res.status(400).send('Bad payload')
    db.data.polls[pollId] = {
      chatJid: chatId,
      createdAtISO: nowIL().toISO(),
      deadlineISO: null,
      options,
      adminWinner: null,
      awarded: false,
      votes: {}
    }
    await db.write(); res.sendStatus(200)
  } catch(e){ console.error(e); res.sendStatus(500) }
})

app.post('/hook/poll_vote', async (req,res)=>{
  try {
    const { pollId, voterJid, optionName, ts, voterName } = req.body || {}
    if (!pollId || !voterJid || !optionName) return res.status(400).send('Bad payload')
    const p = db.data.polls[pollId]; if (!p) return res.sendStatus(200)
    const at = ts ? DateTime.fromMillis(Number(ts)).setZone(TZ) : nowIL()
    const deadline = p.deadlineISO ? DateTime.fromISO(p.deadlineISO) : null
    const before = !deadline || at <= deadline
    p.votes[voterJid] = { optionName, atISO: at.toISO(), beforeDeadline: !!before }
    if (voterName) db.data.users[voterJid] = { ...(db.data.users[voterJid]||{}), name: voterName }
    await db.write(); res.sendStatus(200)
  } catch(e){ console.error(e); res.sendStatus(500) }
})

app.post('/hook/user', async (req,res)=>{
  try {
    const { jid, name } = req.body || {}
    if (!jid || !name) return res.status(400).send('Bad payload')
    db.data.users[jid] = { ...(db.data.users[jid]||{}), name }
    await db.write(); res.sendStatus(200)
  } catch(e){ console.error(e); res.sendStatus(500) }
})

// Admin UI
const nowFmt = iso => iso ? fmtIL(iso) : '—'
app.get('/admin', (req,res)=>{
  const polls = db.data.polls
  const points = db.data.points
  const users = db.data.users

  const pollRows = Object.entries(polls).map(([id,p])=>`
    <tr>
      <td style="word-break:break-all"><code>${id}</code></td>
      <td>${(p.options || []).map((o,i) => (i+1) + '. ' + o).join('<br>')}</td>

      <td>
        <form method="post" action="/admin/deadline">
          <input type="hidden" name="id" value="${id}">
          <input name="deadline" placeholder="yyyy-mm-dd HH:mm או +45m" value="${p.deadlineISO ? nowFmt(p.deadlineISO) : ''}" />
          <button>שמור דדליין</button>
        </form>
      </td>
      <td>
        <form method="post" action="/admin/winner">
          <input type="hidden" name="id" value="${id}">
<select name="winner" ${p.awarded ? 'disabled' : ''}>
  <option value="">— בחר מנצחת —</option>
  ${ (p.options || []).map(o =>
      '<option ' + (p.adminWinner === o ? 'selected' : '') + '>' + o + '</option>'
    ).join('') }
</select>

          <button ${p.awarded?'disabled':''}>קבע מנצחת וחלק נקודות</button>
        </form>
        <div style="font-size:12px;color:#666">דדליין: ${p.deadlineISO ? nowFmt(p.deadlineISO) : '—'}</div>
        <div style="font-size:12px;color:#666">סטטוס: ${p.awarded ? 'חולקו נקודות' : 'טרם חולקו'}</div>
      </td>
    </tr>
  `).join('')

  const leaderboard = Object.entries(points)
    .sort((a,b)=>b[1]-a[1])
    .map(([jid,score],i)=>{
      const name = (users[jid]?.alias || users[jid]?.name || jid.replace(/@s\.whatsapp\.net$/,''))
      return `<tr><td>${i+1}</td><td>${name}</td><td><code>${jid}</code></td><td>${score}</td></tr>`
    }).join('') || '<tr><td colspan="4">אין נתונים</td></tr>'

  res.send(`<!doctype html><html dir="rtl" lang="he"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ממשק ניהול סקרים</title>
<style>
body{font-family:system-ui,Arial,sans-serif;margin:16px}
h1,h2{margin-top:24px}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #ddd;padding:8px;vertical-align:top}
th{background:#f6f6f6}
form{display:inline-block;margin:0}
input,select,button{padding:8px;margin:4px 6px 4px 0}
.danger{background:#b00020;color:#fff;border:0;padding:8px 12px}
.topbar{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
@media (max-width:600px){ table, th, td{font-size:14px} code{word-break:break-all} }
</style></head><body>
<div class="topbar">
  <h1>ממשק ניהול סקרים</h1>
  <form method="get" action="/admin/export.xlsx"><button>ייצוא Excel (מובילים)</button></form>
</div>

<h2>סקרים</h2>
<table>
  <tr><th>pollId</th><th>אפשרויות</th><th>דדליין</th><th>מנצחת</th></tr>
  ${pollRows || '<tr><td colspan="4">אין סקרים</td></tr>'}
</table>

<h2>מובילים</h2>
<table>
  <tr><th>#</th><th>שם</th><th>JID</th><th>נקודות</th></tr>
  ${leaderboard}
</table>

<form method="post" action="/admin/reset_all" onsubmit="return confirm('בטוח לאפס לכולם?')">
  <button class="danger">איפוס ניקוד לכולם</button>
</form>

</body></html>`)
})

// Handlers
app.post('/admin/deadline', async (req,res)=>{
  const { id, deadline } = req.body || {}
  const p = db.data.polls[id]; if(!p) return res.status(400).send('Poll not found')
  const dt = parseAbsOrRel(nowIL(), deadline); if(!dt) return res.status(400).send('Bad deadline format')
  p.deadlineISO = dt.toISO(); await db.write(); res.redirect('/admin')
})

app.post('/admin/winner', async (req,res)=>{
  const { id, winner } = req.body || {}
  const p = db.data.polls[id]; if(!p) return res.status(400).send('Poll not found')
  if(!winner) return res.status(400).send('Choose winner')
  if(p.awarded) return res.status(400).send('Already awarded')
  if(!p.options.includes(winner)) return res.status(400).send('Winner not in options')
  p.adminWinner = winner
  let awarded=0
  for(const [jid,v] of Object.entries(p.votes||{})){
    if(v.beforeDeadline && v.optionName===winner){
      db.data.points[jid] = (db.data.points[jid]||0)+1
      awarded++
    }
  }
  p.awarded=true; await db.write(); res.redirect('/admin')
})

app.post('/admin/reset_all', async (req,res)=>{
  db.data.points = {}; await db.write(); res.redirect('/admin')
})

// Export Excel
app.get('/admin/export.xlsx', async (req,res)=>{
  const users = db.data.users || {}
  const points = db.data.points || {}
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Leaderboard')
  ws.columns = [
    { header:'#', key:'rank', width:6 },
    { header:'Name', key:'name', width:28 },
    { header:'JID', key:'jid', width:34 },
    { header:'Points', key:'points', width:10 }
  ]
  const sorted = Object.entries(points).sort((a,b)=>b[1]-a[1])
  sorted.forEach(([jid,score],i)=>{
    const rawName = (users[jid]?.alias || users[jid]?.name || jid.replace(/@s.whatsapp.net$/,''))
    ws.addRow({ rank:i+1, name:rawName, jid, points:score })
  })
  ws.getRow(1).font = { bold:true }
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition','attachment; filename="leaderboard.xlsx"')
  await wb.xlsx.write(res); res.end()
})

app.get('/', (req,res)=>res.redirect('/admin'))

app.listen(PORT, ()=>console.log(`Admin running on http://localhost:${PORT}/admin (user: ${ADMIN_USER}) data: ${dbPath}`))
