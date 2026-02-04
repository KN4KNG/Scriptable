// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: basketball-ball;
// share-sheet-inputs: plain-text;
/**************
 NCAAB Scores — Scriptable Widget
 Version 1.0

 Based on original NFL widget by:
 Matthias Boetcher (mattboetcher@github)
 https://github.com/mattboetcher/iOS-Widgets/

 Adapted for Men's College Basketball (NCAAB) by: You :)
**************/

// ========== CONFIG ==========
const DEFAULT_FONT_SIZE = 12
const TEXT_COLOR = Color.white()
const BACKCOLOR1 = '2980B9'
const BACKCOLOR2 = '013369'

// How many rows to show in the widget (auto-adjusts in app preview)
let maxContent = 6

// Cache validity in minutes (set to 0 to always refresh)
const cacheMinutes = 3

// For debugging only (only used when running inside the app)
let widgetSize = "large" // "small" | "medium" | "large"

// ========== RUNTIME ==========
const today = new Date()
if (config.runsInApp) {
  maxContent = 14
}

const data = await loadScoreboard()
const games = normalizeGames(data)

const widget = new ListWidget()
await createWidget(games)

// used for debugging if script runs inside the app
if (!config.runsInWidget) {
  switch (widgetSize) {
    case 'small':
      await widget.presentSmall()
      break
    case 'medium':
      await widget.presentMedium()
      break
    case 'large':
      await widget.presentLarge()
      break
    default:
      console.log("no size")
      break
  }
}

Script.setWidget(widget)
Script.complete()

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
    createTitleStack(titleStack, "TV", 60)
  }
  widget.addSpacer(1)

  let count = 0
  for (const g of games) {
    if (count >= maxContent) break

    const row = widget.addStack()
    row.layoutHorizontally()
    row.centerAlignContent()

    // Home logo
    if (g.home.logoUrl) {
      const homeImg = await getCachedImage(g.home.logoUrl, `${g.home.id || g.home.abbr}_logo.png`)
      if (homeImg) {
        const imgHomeWidget = row.addImage(homeImg)
        imgHomeWidget.imageSize = new Size(16, 16)
      } else {
        row.addSpacer(16) // keep alignment if logo missing
      }
    } else {
      row.addSpacer(16)
    }

    // Teams text (HOME - AWAY)
    createTextStack(row, `${g.home.abbr}`, 31)
    createTextStack(row, `-`, 10)
    createTextStack(row, `${g.away.abbr}`, 31)

    // Away logo
    if (g.away.logoUrl) {
      const awayImg = await getCachedImage(g.away.logoUrl, `${g.away.id || g.away.abbr}_logo.png`)
      if (awayImg) {
        const imgAwayWidget = row.addImage(awayImg)
        imgAwayWidget.imageSize = new Size(16, 16)
      } else {
        row.addSpacer(16)
      }
    } else {
      row.addSpacer(16)
    }

    // Score
    const scoreHome = check(g.home.score)
    const scoreAway = check(g.away.score)
    createTextStack(row, `${scoreHome}/${scoreAway}`, 50)

    // Extra columns for medium/large
    if (config.widgetFamily != "small") {
      createTextStack(row, `${g.period}`, 55)
      createTextStack(row, `${g.clock}`, 49)
      createTextStack(row, `${g.statusShort}`, 50)
      createTextStack(row, `${g.tv}`, 60)
    }

    widget.addSpacer(0)
    count++
  }

  // Optional: show last update time at the bottom
  // let timeStamp = formatDate(new Date())
  // let wDate = widget.addText(timeStamp)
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
  const fm = FileManager.local()
  const cachePath = fm.joinPath(fm.documentsDirectory(), "NCAAB-Scores.json")
  const cacheExists = fm.fileExists(cachePath)
  const cacheDate = cacheExists ? fm.modificationDate(cachePath) : 0

  const datesParam = formatDateParam(today) // YYYYMMDD
  const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${datesParam}`
  const req = new Request(url)
  req.timeoutInterval = 10

  let data, lastUpdate

  try {
    if (cacheExists && cacheMinutes > 0 && (today.getTime() - cacheDate.getTime()) < (cacheMinutes * 60 * 1000)) {
      console.log("Get data from cache")
      data = JSON.parse(fm.readString(cachePath))
      lastUpdate = cacheDate
    } else {
      console.log("Fetching from ESPN")
      data = await req.loadJSON()
      try {
        fm.writeString(cachePath, JSON.stringify(data))
      } catch (e) {
        console.log("Creating cache failed!")
        console.log(e)
      }
      lastUpdate = today
    }
  } catch (e) {
    console.error(e)
    if (cacheExists) {
      console.log("Falling back to cache")
      data = JSON.parse(fm.readString(cachePath))
      lastUpdate = cacheDate
    } else {
      console.log("No cache available.")
      data = { events: [] }
    }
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
    const detail = statusType.detail || ""
    const broadcasts = (comp.broadcasts || []).map(b => b.name).filter(Boolean)
    const tv = broadcasts.join(", ")

    // Teams
    const competitors = comp.competitors || []
    // Normalize home/away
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
      clock = formatTimeShort(startLocal) // show tip time for scheduled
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
      statusShort,
      tv
    })
  }

  return rows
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
  // ESPN sometimes provides `logos: [{href: ...}]` or a single `logo`
  if (!teamObj) return null
  if (teamObj.logo) return teamObj.logo
  if (Array.isArray(teamObj.logos) && teamObj.logos.length > 0) {
    return teamObj.logos[0].href || null
  }
  return null
}

function trimName(name) {
  if (!name) return null
  // Use last word for compact abbr if needed (e.g., "Tar Heels" -> "Heels")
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
  // Return Date in local tz
  try {
    return new Date(isoStr)
  } catch (e) {
    return new Date()
  }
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
  let time = "Last Update: " + hours + ":" + minutes
  return time
}

// ========== IMAGE CACHE ==========
async function getCachedImage(url, cacheFileName) {
  if (!url) return null
  try {
    const fm = FileManager.local()
    const dir = fm.documentsDirectory()
    const path = fm.joinPath(dir, `NCAAB-${cacheFileName}`)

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
    const img = await req.loadImage()
    return img
  } catch (e) {
    console.log("loadImage error:", e)
    return null
  }
}
