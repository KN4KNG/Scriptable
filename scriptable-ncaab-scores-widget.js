// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: basketball-ball;
// share-sheet-inputs: plain-text;
/**************
 NCAAB Scores — Scriptable Widget
 Version 1.2
 - Setup menu (choose conference + up to 6 teams)
 - Rotation/pagination optional
 - TV column removed

 Based on original NFL widget by:
 Matthias Boetcher (mattboetcher@github)
 https://github.com/mattboetcher/iOS-Widgets/
**************/

// ========== CONFIG ==========
const DEFAULT_FONT_SIZE = 12
const TEXT_COLOR = Color.white()
const BACKCOLOR1 = '2980B9'
const BACKCOLOR2 = '013369'

// Cache validity in minutes (set to 0 to always refresh)
const cacheMinutes = 3

// Estimated rows that fit visually per size (tweak if you like)
const ROWS_PER_PAGE = { small: 4, medium: 10, large: 20 }

// For manual testing in-app only
let previewSize = "large" // "small" | "medium" | "large"

// Storage keys/paths
const SETTINGS_FILE = "NCAAB-Settings.json"
const STATE_FILE = "NCAAB-RotationState.json"

// ========== RUNTIME ==========
const today = new Date()
const fm = FileManager.local()
const docs = fm.documentsDirectory()
const settingsPath = fm.joinPath(docs, SETTINGS_FILE)
const statePath = fm.joinPath(docs, STATE_FILE)

let settings = loadSettings() // { conferenceName, teamIds[], teamAbbrs[], rotation:{enabled, intervalMinutes} }

if (config.runsInApp) {
  // Show setup when in app, or if settings missing
  const choice = await mainMenu(!settings)
  if (choice === 'setup' || !settings) {
    settings = await runSetupFlow(settings)
    if (!settings) {
      // user cancelled
      Script.complete()
      return
    }
    saveSettings(settings)
  } else if (choice === 'reset') {
    try { if (fm.fileExists(settingsPath)) fm.remove(settingsPath) } catch(e){}
    try { if (fm.fileExists(statePath)) fm.remove(statePath) } catch(e){}
    settings = null
  }
}

// Load scoreboard
const data = await loadScoreboard()
let games = normalizeGames(data)

// Filter to selected teams if any
if (settings && Array.isArray(settings.teamIds) && settings.teamIds.length > 0) {
  const wanted = new Set(settings.teamIds.map(String))
  games = games.filter(g => wanted.has(String(g.home.id)) || wanted.has(String(g.away.id)))
}

// Compute rotation/pagination
const fam = config.widgetFamily || previewSize
const rowsFit = ROWS_PER_PAGE[fam] || 10

let displayGames = games
if (shouldRotate(settings) && games.length > rowsFit) {
  const s = loadState()
  const now = Date.now()
  const intervalMs = (settings.rotation.intervalMinutes || 5) * 60 * 1000
  const last = s.lastAdvanceTs || 0
  let idx = s.index || 0

  if ((now - last) >= intervalMs) {
    idx = (idx + rowsFit) % games.length
    s.index = idx
    s.lastAdvanceTs = now
    saveState(s)
  }
  displayGames = sliceCircular(games, idx, rowsFit)
} else {
  // No rotation: just cap to rows that realistically fit to avoid huge widgets
  displayGames = games.slice(0, rowsFit)
}

// Build widget
const widget = new ListWidget()
await createWidget(displayGames)

// In-app preview
if (!config.runsInWidget) {
  switch (previewSize) {
    case 'small': await widget.presentSmall(); break
    case 'medium': await widget.presentMedium(); break
    case 'large': await widget.presentLarge(); break
  }
}

Script.setWidget(widget)
Script.complete()

// ========== MENUS ==========
async function mainMenu(noSettings) {
  const a = new Alert()
  a.title = "NCAAB Scores"
  a.message = noSettings ? "No favorites set. Run setup to pick a conference and up to 6 teams."
                         : "Choose an action."
  a.addAction("Setup / Edit Favorites")
  if (!noSettings) a.addDestructiveAction("Reset Settings")
  a.addCancelAction("Run")
  const idx = await a.presentAlert()
  if (idx === 0) return 'setup'
  if (!noSettings && idx === 1) return 'reset'
  return 'run'
}

async function runSetupFlow(existing) {
  // 1) Fetch all teams (with conference info)
  const allTeams = await fetchTeams()
  if (!allTeams || allTeams.length === 0) {
    await simpleAlert("Setup Error", "Couldn't load teams from ESPN. Try again later.")
    return existing || null
  }

  // Group by conference
  const confMap = groupTeamsByConference(allTeams)
  const confNames = Object.keys(confMap).sort((a,b) => a.localeCompare(b))

  // 2) Pick conference
  const chosenConf = await pickFromListPaginated("Select Conference", confNames, 12, "Filter…")
  if (!chosenConf) return existing || null

  // 3) Pick up to 6 teams (multi)
  const fromConf = confMap[chosenConf].sort((a,b) => (a.displayName || a.abbreviation).localeCompare(b.displayName || b.abbreviation))
  const chosenTeams = await pickMultiTeams(fromConf, 6)
  if (!chosenTeams || chosenTeams.length === 0) {
    await simpleAlert("No Teams Selected", "No teams were selected. Keeping existing settings (if any).")
    return existing || null
  }

  // 4) Rotation settings
  const rotation = await rotationMenu(existing?.rotation)

  return {
    conferenceName: chosenConf,
    teamIds: chosenTeams.map(t => t.id),
    teamAbbrs: chosenTeams.map(t => t.abbreviation || t.shortDisplayName || t.displayName),
    rotation
  }
}

async function rotationMenu(prev) {
  const a = new Alert()
  a.title = "Rotation / Pagination"
  a.message = "Cycle through your selected games when more rows exist than can fit on the widget."
  const options = ["Off", "Every 3 min", "Every 5 min", "Every 10 min"]
  for (const o of options) a.addAction(o)
  a.addCancelAction("Keep Previous")

  const idx = await a.presentAlert()
  if (idx === -1 && prev) return prev

  let enabled = idx !== 0
  let minutes = 5
  if (idx === 1) minutes = 3
  if (idx === 2) minutes = 5
  if (idx === 3) minutes = 10

  return { enabled, intervalMinutes: minutes }
}

// Multi-select up to N teams with search/pagination
async function pickMultiTeams(teams, maxN) {
  let selected = []
  let pool = teams.slice()
  let filter = ""
  let page = 0
  const pageSize = 10

  while (true) {
    // Apply filter
    const shown = pool.filter(t => {
      if (!filter) return true
      const hay = `${t.displayName} ${t.shortDisplayName} ${t.abbreviation}`.toLowerCase()
      return hay.includes(filter.toLowerCase())
    })
    const pages = Math.max(1, Math.ceil(shown.length / pageSize))
    page = Math.min(page, pages - 1)
    const start = page * pageSize
    const pageItems = shown.slice(start, start + pageSize)

    const a = new Alert()
    a.title = `Pick Teams (${selected.length}/${maxN})`
    a.message = pages > 1 ? `Page ${page + 1}/${pages}` : ""
    for (const t of pageItems) {
      a.addAction(teamLabel(t))
    }
    // nav buttons
    if (pages > 1) {
      if (page > 0) a.addAction("◀ Prev Page")
      if (page < pages - 1) a.addAction("Next Page ▶")
    }
    a.addAction("🔎 Search")
    a.addAction(selected.length > 0 ? "✅ Done" : "Cancel")
    const i = await a.presentAlert()

    // Handle clicks by index
    const actionsCount = pageItems.length
    const hadPrevBtn = (pages > 1 && page > 0)
    const hadNextBtn = (pages > 1 && page < pages - 1)
    const prevIndex = actionsCount
    const nextIndex = actionsCount + (hadPrevBtn ? 1 : 0)
    const searchIndex = actionsCount + (hadPrevBtn ? 1 : 0) + (hadNextBtn ? 1 : 0)
    const doneIndex = searchIndex + 1

    if (i === -1) {
      // Cancel pressed
      return selected
    } else if (i < actionsCount) {
      // Picked a team
      const picked = pageItems[i]
      if (!selected.find(x => String(x.id) === String(picked.id))) {
        selected.push(picked)
      } else {
        // unselect if tapped again
        selected = selected.filter(x => String(x.id) !== String(picked.id))
      }
      if (selected.length >= maxN) return selected
    } else if (i === prevIndex && hadPrevBtn) {
      page = Math.max(0, page - 1)
    } else if (i === nextIndex && hadNextBtn) {
      page = Math.min(pages - 1, page + 1)
    } else if (i === searchIndex) {
      const s = new Alert()
      s.title = "Search"
      s.addTextField("Type team, city, or abbreviation", filter)
      s.addAction("Apply")
      s.addCancelAction("Clear")
      const si = await s.presentAlert()
      if (si === 0) {
        filter = s.textFieldValue(0) || ""
        page = 0
      } else {
        filter = ""
        page = 0
      }
    } else if (i === doneIndex) {
      return selected
    }
  }
}

function teamLabel(t) {
  const a = t.abbreviation || ""
  const n = t.shortDisplayName || t.displayName || ""
  return a ? `${a} — ${n}` : n
}

async function pickFromListPaginated(title, options, pageSize = 12, searchLabel = "Search…") {
  let filter = ""
  let page = 0

  while (true) {
    const filtered = !filter ? options : options.filter(x => x.toLowerCase().includes(filter.toLowerCase()))
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
    page = Math.min(page, pages - 1)
    const start = page * pageSize
    const pageItems = filtered.slice(start, start + pageSize)

    const a = new Alert()
    a.title = title
    a.message = pages > 1 ? `Page ${page + 1}/${pages}` : ""
    for (const opt of pageItems) a.addAction(opt)
    if (pages > 1 && page > 0) a.addAction("◀ Prev Page")
    if (pages > 1 && page < pages - 1) a.addAction("Next Page ▶")
    a.addAction(`🔎 ${searchLabel}`)
    a.addCancelAction("Cancel")
    const i = await a.presentAlert()
    if (i === -1) return null

    const actionsCount = pageItems.length
    const prevIndex = actionsCount
    const nextIndex = actionsCount + ((pages > 1 && page > 0) ? 1 : 0)
    const searchIndex = actionsCount + ((pages > 1 && page > 0) ? 1 : 0) + ((pages > 1 && page < pages - 1) ? 1 : 0)

    if (i < actionsCount) return pageItems[i]
    if (pages > 1 && page > 0 && i === prevIndex) { page = Math.max(0, page - 1); continue }
    if (pages > 1 && page < pages - 1 && i === nextIndex) { page = Math.min(pages - 1, page + 1); continue }
    if (i === searchIndex) {
      const s = new Alert()
      s.title = "Filter"
      s.addTextField("Type to filter", filter)
      s.addAction("Apply")
      s.addCancelAction("Clear")
      const si = await s.presentAlert()
      if (si === 0) filter = s.textFieldValue(0) || ""
      else filter = ""
      page = 0
    }
  }
}

async function simpleAlert(title, message) {
  const a = new Alert()
  a.title = title
  a.message = message
  a.addAction("OK")
  await a.presentAlert()
}

// ========== UI BUILDERS ==========
async function createWidget(games) {
  widget.setPadding(18, 20, 15, 15)

  const gradient = new LinearGradient()
  gradient.locations = [0, 1]
  gradient.colors = [new Color(BACKCOLOR1), new Color(BACKCOLOR2)]
  widget.backgroundGradient = gradient

  // Title row
  const titleStack = widget.addStack()
  titleStack.layoutHorizontally()
  createTitleStack(titleStack, "Teams", 98)
  createTitleStack(titleStack, "Score", 59)
  if (config.widgetFamily != "small") {
    createTitleStack(titleStack, "Period", 54)
    createTitleStack(titleStack, "Clock", 49)
    createTitleStack(titleStack, "Status", 50)
  }
  widget.addSpacer(1)

  for (const g of games) {
    const row = widget.addStack()
    row.layoutHorizontally()
    row.centerAlignContent()

    // Home logo
    if (g.home.logoUrl) {
      const homeImg = await getCachedImage(g.home.logoUrl, `${g.home.id || g.home.abbr}_logo.png`)
      if (homeImg) {
        const imgHomeWidget = row.addImage(homeImg)
        imgHomeWidget.imageSize = new Size(16, 16)
      } else row.addSpacer(16)
    } else row.addSpacer(16)

    // Teams
    createTextStack(row, `${g.home.abbr}`, 31)
    createTextStack(row, `-`, 10)
    createTextStack(row, `${g.away.abbr}`, 31)

    // Away logo
    if (g.away.logoUrl) {
      const awayImg = await getCachedImage(g.away.logoUrl, `${g.away.id || g.away.abbr}_logo.png`)
      if (awayImg) {
        const imgAwayWidget = row.addImage(awayImg)
        imgAwayWidget.imageSize = new Size(16, 16)
      } else row.addSpacer(16)
    } else row.addSpacer(16)

    // Score
    createTextStack(row, `${check(g.home.score)}/${check(g.away.score)}`, 50)

    // Extra columns
    if (config.widgetFamily != "small") {
      createTextStack(row, `${g.period}`, 55)
      createTextStack(row, `${g.clock}`, 49)
      createTextStack(row, `${g.statusShort}`, 50)
    }

    widget.addSpacer(0)
  }

  // Optional timestamp
  // const timeStamp = formatDate(new Date())
  // const wDate = widget.addText(timeStamp)
  // wDate.font = Font.mediumRoundedSystemFont(8)
  // wDate.textColor = Color.gray()
  // wDate.centerAlignText()

  return widget
}

function createTextStack(stack, text, width) {
  const tmpStack = stack.addStack()
  tmpStack.size = new Size(width, 20)
  const widgetText = tmpStack.addText(check(text))
  widgetText.font = Font.systemFont(DEFAULT_FONT_SIZE)
  widgetText.textColor = TEXT_COLOR
  return widgetText
}

function createTitleStack(stack, text, width) {
  const tmpStack = stack.addStack()
  tmpStack.size = new Size(width, 20)
  const widgetTitle = tmpStack.addText(text)
  widgetTitle.font = Font.boldSystemFont(DEFAULT_FONT_SIZE)
  widgetTitle.textColor = TEXT_COLOR
  return widgetTitle
}

// ========== DATA LOADING & NORMALIZATION ==========
async function loadScoreboard() {
  const cachePath = fm.joinPath(docs, "NCAAB-Scores.json")
  const cacheExists = fm.fileExists(cachePath)
  const cacheDate = cacheExists ? fm.modificationDate(cachePath) : 0

  const datesParam = formatDateParam(today) // YYYYMMDD
  const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${datesParam}`
  const req = new Request(url)
  req.timeoutInterval = 10

  let data

  try {
    if (cacheExists && cacheMinutes > 0 && (today.getTime() - cacheDate.getTime()) < (cacheMinutes * 60 * 1000)) {
      data = JSON.parse(fm.readString(cachePath))
    } else {
      data = await req.loadJSON()
      try { fm.writeString(cachePath, JSON.stringify(data)) } catch (e) { console.log("Cache write failed", e) }
    }
  } catch (e) {
    console.error(e)
    data = cacheExists ? JSON.parse(fm.readString(cachePath)) : { events: [] }
  }

  return data
}

function normalizeGames(data) {
  const events = (data && data.events) ? data.events : []
  const rows = []

  for (const ev of events) {
    const comp = ev.competitions && ev.competitions[0] ? ev.competitions[0] : null
    if (!comp) continue

    const status = comp.status || ev.status || {}
    const statusType = status.type || {}
    const periodNum = (status.period != null ? status.period : (statusType.period || 0))
    const displayClock = status.displayClock || (statusType.shortDetail && statusType.shortDetail.split(' ')[0]) || "-"
    const state = statusType.state || "pre" // "pre" | "in" | "post"

    // Teams
    const competitors = comp.competitors || []
    const home = competitors.find(x => x.homeAway === "home") || competitors[0]
    const away = competitors.find(x => x.homeAway === "away") || competitors[1]

    const homeTeam = home?.team || {}
    const awayTeam = away?.team || {}

    const homeLogo = extractLogo(homeTeam)
    const awayLogo = extractLogo(awayTeam)

    const homeScore = safeScore(home?.score)
    const awayScore = safeScore(away?.score)

    const startLocal = parseLocalTime(ev.date)

    // Period label and status
    const periodLabel = toPeriodLabel(periodNum)
    const isFinal = state === "post"
    const isLive = state === "in"
    const isPre = state === "pre"

    let statusShort = isFinal ? "Final" : (isLive ? "LIVE" : "Sched")
    if (isFinal && periodNum > 2) statusShort = periodNum > 3 ? `Final/${periodNum - 2}OT` : "Final/OT"

    let clock = "-"
    let period = "-"
    if (isLive) {
      period = periodLabel
      clock = displayClock || "-"
    } else if (isPre) {
      period = "-"
      clock = formatTimeShort(startLocal)
    } else if (isFinal) {
      period = periodLabel.includes("OT") ? periodLabel : "2nd"
      clock = "-"
    }

    rows.push({
      id: ev.id,
      home: {
        id: homeTeam.id,
        abbr: homeTeam.abbreviation || trimName(homeTeam.shortDisplayName) || trimName(homeTeam.displayName) || "HOME",
        score: homeScore,
        logoUrl: homeLogo
      },
      away: {
        id: awayTeam.id,
        abbr: awayTeam.abbreviation || trimName(awayTeam.shortDisplayName) || trimName(awayTeam.displayName) || "AWAY",
        score: awayScore,
        logoUrl: awayLogo
      },
      period,
      clock,
      statusShort
    })
  }

  return rows
}

// ========== TEAMS & CONFERENCES ==========
async function fetchTeams() {
  try {
    const url = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams"
    const req = new Request(url)
    req.timeoutInterval = 12
    const res = await req.loadJSON()
    // Typical shape: res.sports[0].leagues[0].teams[].team
    const leagues = (((res || {}).sports || [])[0] || {}).leagues || []
    const teamsWrap = leagues.length ? (leagues[0].teams || []) : []
    const teams = teamsWrap.map(tw => tw.team || tw).filter(Boolean)

    // Normalize conference info if available
    return teams.map(t => ({
      id: t.id,
      uid: t.uid,
      displayName: t.displayName,
      shortDisplayName: t.shortDisplayName,
      abbreviation: t.abbreviation,
      logos: t.logos,
      logo: t.logo,
      // Try a few likely places for conference metadata
      conference: deriveConferenceName(t),
      conferenceId: deriveConferenceId(t)
    }))
  } catch (e) {
    console.log("fetchTeams error:", e)
    return []
  }
}

function deriveConferenceName(team) {
  // Try common ESPN fields used across sports
  if (team.conference && (team.conference.name || team.conference.shortName)) {
    return team.conference.name || team.conference.shortName
  }
  const g = team.groups
  if (g) {
    if (g.isConference && g.name) return g.name
    if (g.parent && g.parent.isConference && g.parent.name) return g.parent.name
    if (Array.isArray(g.parents)) {
      const conf = g.parents.find(p => p.isConference && p.name)
      if (conf) return conf.name
    }
  }
  // Some feeds put it on 'group' (singular)
  const sg = team.group
  if (sg) {
    if (sg.isConference && sg.name) return sg.name
    if (sg.parent && sg.parent.isConference && sg.parent.name) return sg.parent.name
  }
  return "Unknown"
}

function deriveConferenceId(team) {
  if (team.conference && team.conference.id) return team.conference.id
  if (team.conferenceId) return team.conferenceId
  const g = team.groups || team.group
  if (g && g.id) return g.id
  if (g && g.parent && g.parent.id) return g.parent.id
  if (g && Array.isArray(g.parents)) {
    const conf = g.parents.find(p => p.isConference && p.id)
    if (conf) return conf.id
  }
  return null
}

function groupTeamsByConference(teams) {
  const map = {}
  for (const t of teams) {
    const key = t.conference || "Unknown"
    if (!map[key]) map[key] = []
    map[key].push(t)
  }
  return map
}

// ========== HELPERS ==========
function check(v) {
  if (v === null || v === undefined) return "-"
  const s = String(v).trim()
  if (s.toLowerCase() === "null" || s.length === 0) return "-"
  return s
}

function safeScore(v) {
  if (v === null || v === undefined) return "-"
  const s = String(v).trim()
  if (s === "" || s.toLowerCase() === "null") return "-"
  return s
}

function extractLogo(teamObj) {
  if (!teamObj) return null
  if (teamObj.logo) return teamObj.logo
  if (Array.isArray(teamObj.logos) && teamObj.logos.length > 0) {
    return teamObj.logos[0].href || null
  }
  return null
}

function trimName(name) {
  if (!name) return null
  const parts = name.split(/\s+/)
  return parts[parts.length - 1]
}

function toPeriodLabel(periodNum) {
  if (!periodNum || periodNum <= 0) return "-"
  if (periodNum === 1) return "1st"
  if (periodNum === 2) return "2nd"
  // OTs: 3 => OT, 4 => 2OT, etc.
  const ot = periodNum - 2
  return ot === 1 ? "OT" : `${ot}OT`
}

function formatDateParam(d) {
  // YYYYMMDD in local time
  const yr = d.getFullYear()
  const mo = (d.getMonth() + 1).toString().padStart(2, "0")
  const day = d.getDate().toString().padStart(2, "0")
  return `${yr}${mo}${day}`
}

function parseLocalTime(isoStr) {
  try { return new Date(isoStr) } catch (e) { return new Date() }
}

function formatTimeShort(d) {
  // "H:MMa" e.g., "7:05p"
  const h = d.getHours()
  const m = d.getMinutes()
  const ampm = h >= 12 ? "p" : "a"
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${m.toString().padStart(2, "0")}${ampm}`
}

function formatDate(timestamp) {
  let hours = timestamp.getHours()
  let minutes = timestamp.getMinutes() < 10 ? "0" + timestamp.getMinutes() : timestamp.getMinutes()
  return "Last Update: " + hours + ":" + minutes
}

function sliceCircular(arr, start, count) {
  if (arr.length <= count) return arr.slice()
  const out = []
  for (let i = 0; i < count; i++) {
    out.push(arr[(start + i) % arr.length])
  }
  return out
}

function shouldRotate(settings) {
  const param = (args && args.widgetParameter || "").trim().toLowerCase()
  if (param === "rotate") return true
  if (!settings || !settings.rotation) return false
  return !!settings.rotation.enabled
}

// ========== STATE / SETTINGS ==========
function loadSettings() {
  try {
    if (fm.fileExists(settingsPath)) {
      return JSON.parse(fm.readString(settingsPath))
    }
  } catch (e) { console.log("loadSettings error:", e) }
  return null
}

function saveSettings(obj) {
  try {
    fm.writeString(settingsPath, JSON.stringify(obj))
  } catch (e) { console.log("saveSettings error:", e) }
}

function loadState() {
  try {
    if (fm.fileExists(statePath)) {
      return JSON.parse(fm.readString(statePath))
    }
  } catch (e) { console.log("loadState error:", e) }
  return { index: 0, lastAdvanceTs: 0 }
}

function saveState(obj) {
  try {
    fm.writeString(statePath, JSON.stringify(obj))
  } catch (e) { console.log("saveState error:", e) }
}

// ========== IMAGE CACHE ==========
async function getCachedImage(url, cacheFileName) {
  if (!url) return null
  try {
    const path = fm.joinPath(docs, `NCAAB-${cacheFileName}`)
    if (fm.fileExists(path)) {
      return fm.readImage(path)
    } else {
      const img = await loadImage(url)
      if (img) {
        try { fm.writeImage(path, img) } catch (e) { console.log("Logo cache write failed", e) }
      }
      return img
    }
  } catch (e) {
    console.log("getCachedImage error:", e)
    return null
  }
}

async function loadImage(imgUrl) {
  try {
    const req = new Request(imgUrl)
    req.timeoutInterval = 10
    return await req.loadImage()
  } catch (e) {
    console.log("loadImage error:", e)
    return null
  }
}
