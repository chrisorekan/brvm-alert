// ============================================================
//   BRVM Alert System -- Scriptable (iPhone)
//  Surveille la BRVM 2x/jour et alerte par notification + email
//  
//  INSTALLATION :
//  1. Tlcharger l'app "Scriptable" sur l'App Store (gratuite)
//  2. Crer un nouveau script, coller tout ce code
//  3. Configurer ta section CONFIG ci-dessous
//  4. Dans Raccourcis -> Automatisation -> crer 2 dclencheurs
//     horaires (9h00 et 15h30) qui excutent ce script
// ============================================================


// -------------------------------------------------------------
//   CONFIG -- Modifie uniquement cette section
// -------------------------------------------------------------
const CONFIG = {
  // Ton adresse email pour recevoir les alertes
  email: "chrisorekan@gmail.com",

  // Critres d'alerte
  seuil_baisse_pct:       -5.0,   // Alerte si variation <= -5%
  seuil_dividend_yield:    8.0,   // Alerte si dividende yield >= 8%
  seuil_per_bas:          10.0,   // Alerte si P/E <= 10x
  seuil_volume_multi:      3.0,   // Alerte si volume >= 3x la moyenne

  // Cl de stockage local (ne pas modifier)
  storage_key: "brvm_historique_volumes",
}


// -------------------------------------------------------------
//   FONDAMENTAUX -- Mis  jour manuellement chaque trimestre
//     Sources : rapports annuels BRVM, sikafinance.com
// -------------------------------------------------------------
const FUNDAMENTALS = {
  "ETIT":  { dividend_yield: 4.5,  per: 1.8,   nom: "Ecobank Transnational" },
  "STBC":  { dividend_yield: 12.2, per: 6.6,   nom: "SITAB Cote d'Ivoire" },
  "SNTS":  { dividend_yield: 5.5,  per: 12.0,  nom: "Sonatel" },
  "ECOC":  { dividend_yield: 3.5,  per: 8.5,   nom: "Ecobank CI" },
  "SGBC":  { dividend_yield: 4.0,  per: 9.0,   nom: "Societe Generale CI" },
  "BOAB":  { dividend_yield: 5.0,  per: 7.5,   nom: "Bank of Africa Benin" },
  "BOABF": { dividend_yield: 5.5,  per: 8.0,   nom: "Bank of Africa BF" },
  "SIBC":  { dividend_yield: 6.0,  per: 8.0,   nom: "SIB CI" },
  "BICC":  { dividend_yield: 4.5,  per: 10.5,  nom: "BICICI" },
  "PALC":  { dividend_yield: 7.0,  per: 9.5,   nom: "Palm CI" },
  "ONTBF": { dividend_yield: 6.5,  per: 8.0,   nom: "ONATEL BF" },
  "NSBC":  { dividend_yield: 5.0,  per: 7.0,   nom: "Nsia Banque CI" },
  "CBIBF": { dividend_yield: 5.5,  per: 8.5,   nom: "Coris Bank BF" },
  "SLBC":  { dividend_yield: 4.0,  per: 11.0,  nom: "Solibra CI" },
  "SAFC":  { dividend_yield: 8.5,  per: 7.0,   nom: "SAFCA CI" },
}


// -------------------------------------------------------------
//   SCRAPING -- Rcupre les cours depuis afx.kwayisi.org
// -------------------------------------------------------------
async function fetchCourseBRVM() {
  const url = "https://afx.kwayisi.org/brvm/"
  const req = new Request(url)
  req.headers = {
    "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
    "Accept": "text/html,application/xhtml+xml",
  }

  try {
    const html = await req.loadString()
    return parseCoursesFromHTML(html)
  } catch(e) {
    // Si afx.kwayisi.org choue, essayer brvm.org directement
    console.log("afx.kwayisi.org indisponible, tentative brvm.org...")
    return await fetchCourseBRVMFallback()
  }
}

function parseCoursesFromHTML(html) {
  const stocks = []

  // Parser le tableau HTML de afx.kwayisi.org
  // Format : <tr><td>TICKER</td><td>PRIX</td><td>VARIATION%</td><td>VOLUME</td></tr>
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi
  const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi

  let rowMatch
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowContent = rowMatch[1]
    const cells = []
    let cellMatch
    while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
      const text = cellMatch[1]
        .replace(/<[^>]+>/g, '')  // Supprimer les balises HTML
        .replace(/&nbsp;/g, ' ')
        .replace(/,/g, '')
        .trim()
      cells.push(text)
    }

    if (cells.length >= 3) {
      const ticker = cells[0].toUpperCase()
      const prix = parseFloat(cells[1])
      const varStr = cells[2].replace('%', '').replace('+', '')
      const variation = parseFloat(varStr)
      const volume = cells[3] ? parseInt(cells[3].replace(/\D/g, '')) || 0 : 0

      // Valider que c'est bien un ticker BRVM (3-5 lettres majuscules)
      if (/^[A-Z]{3,5}$/.test(ticker) && !isNaN(prix) && prix > 0 && !isNaN(variation)) {
        stocks.push({ ticker, prix, variation, volume })
      }
    }
  }

  console.log(`\u2705 ${stocks.length} titres parses`)
  return stocks
}

async function fetchCourseBRVMFallback() {
  // Source alternative : brvm.org page anglaise (plus stable)
  const url = "https://www.brvm.org/en/cours-actions/0"
  const req = new Request(url)
  req.headers = { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)" }

  try {
    const html = await req.loadString()
    return parseCoursesFromHTML(html)
  } catch(e) {
    console.log("\u274C Impossible de recuperer les donnees BRVM : " + e.message)
    return []
  }
}


// -------------------------------------------------------------
//   ANALYSE -- Vrifie les 4 critres d'alerte
// -------------------------------------------------------------
function analyzeStocks(stocks) {
  // Charger l'historique des volumes depuis le stockage local
  const stored = Keychain.contains(CONFIG.storage_key)
    ? JSON.parse(Keychain.get(CONFIG.storage_key))
    : {}

  const alertes = []
  const now = new Date().toLocaleString("fr-FR", {
    timeZone: "Africa/Abidjan",
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  })

  for (const stock of stocks) {
    const { ticker, prix, variation, volume } = stock
    const signaux = []
    const fund = FUNDAMENTALS[ticker]

    // -- Signal 1 : Baisse > 5% -------------------------------
    if (variation <= CONFIG.seuil_baisse_pct) {
      signaux.push({
        emoji: "\u{1F4C9}",
        type: "Baisse significative",
        detail: `Cours en baisse de ${variation.toFixed(1)}%`,
        conseil: "Verifier si opportunite d'achat ou deterioration des fondamentaux"
      })
    }

    // -- Signal 2 : Dividende yield lev --------------------
    if (fund && fund.dividend_yield >= CONFIG.seuil_dividend_yield) {
      signaux.push({
        emoji: "\u{1F4B0}",
        type: "Dividende attractif",
        detail: `Rendement dividende : ${fund.dividend_yield}%`,
        conseil: "Revenu passif eleve -- ideal pour strategie income"
      })
    }

    // -- Signal 3 : P/E bas -----------------------------------
    if (fund && fund.per > 0 && fund.per <= CONFIG.seuil_per_bas) {
      signaux.push({
        emoji: "\u{1F4CA}",
        type: "Valorisation basse",
        detail: `P/E ratio : ${fund.per}x (secteur : 6-10x)`,
        conseil: "Titre potentiellement sous-evalue"
      })
    }

    // -- Signal 4 : Volume inhabituel -------------------------
    const hist = stored[ticker] || []
    if (hist.length >= 5 && volume > 0) {
      const moyenne = hist.reduce((a, b) => a + b, 0) / hist.length
      const ratio = volume / moyenne
      if (ratio >= CONFIG.seuil_volume_multi) {
        signaux.push({
          emoji: "\u{1F50A}",
          type: "Volume inhabituel",
          detail: `Volume x${ratio.toFixed(1)} la moyenne (${volume.toLocaleString()} titres)`,
          conseil: "Possible mouvement institutionnel -- surveiller de pres"
        })
      }
    }

    // Mettre  jour l'historique des volumes (30 dernires sessions)
    if (volume > 0) {
      const newHist = [...hist, volume].slice(-30)
      stored[ticker] = newHist
    }

    if (signaux.length > 0) {
      alertes.push({
        ticker,
        prix,
        variation,
        nom: fund ? fund.nom : ticker,
        signaux,
        timestamp: now,
      })
    }
  }

  // Sauvegarder l'historique mis  jour
  Keychain.set(CONFIG.storage_key, JSON.stringify(stored))

  return alertes
}


// -------------------------------------------------------------
//   NOTIFICATION -- Alerte push native iPhone
// -------------------------------------------------------------
async function sendNotification(alertes) {
  if (alertes.length === 0) return

  // Une notification groupe avec le rsum
  const notif = new Notification()
  notif.title = `\u{1F4C8} BRVM -- ${alertes.length} signal(s) detecte(s)`

  const lines = alertes.map(a => {
    const emojis = a.signaux.map(s => s.emoji).join("")
    return `${emojis} ${a.ticker} : ${a.prix.toLocaleString()} FCFA (${a.variation > 0 ? "+" : ""}${a.variation.toFixed(1)}%)`
  })
  notif.body = lines.join("\n")
  notif.sound = "default"

  await notif.schedule()
}


// -------------------------------------------------------------
//   EMAIL -- Via mailto: (ouvre Mail.app en arrire-plan)
//     Pour un envoi silencieux, utiliser un webhook Make.com
// -------------------------------------------------------------
function buildEmailContent(alertes) {
  if (alertes.length === 0) return null

  const now = new Date().toLocaleString("fr-FR", {
    timeZone: "Africa/Abidjan",
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  })

  let body = `\u{1F4C8} BRVM ALERT -- ${now}\n${"=".repeat(45)}\n\n`
  body += `${alertes.length} titre(s) avec signal(s) d'investissement detecte(s)\n\n`

  for (const a of alertes) {
    body += `${"-".repeat(40)}\n`
    body += `${a.ticker} -- ${a.nom}\n`
    body += `Prix : ${a.prix.toLocaleString()} FCFA `
    body += `(${a.variation > 0 ? "+" : ""}${a.variation.toFixed(1)}%)\n\n`

    for (const s of a.signaux) {
      body += `  ${s.emoji} ${s.type}\n`
      body += `     ${s.detail}\n`
      body += `     \u{1F4A1} ${s.conseil}\n\n`
    }
  }

  body += `${"=".repeat(45)}\n`
  body += `\u26A0  Ces alertes sont informatives uniquement.\n`
  body += `Toujours analyser avant d'investir.\n`
  body += `\nBRVM Alert System - Scriptable iPhone`

  return {
    sujet: `\u{1F4C8} BRVM Alert -- ${alertes.length} signal(s) -- ${now}`,
    corps: body
  }
}

async function sendEmailViaMake(alertes) {
  // Option A : Webhook Make.com (recommand -- email silencieux)
  // Crer un scnario Make.com gratuit : Webhook -> Gmail
  // Coller l'URL du webhook ici :
  const MAKE_WEBHOOK_URL = "https://hook.eu1.make.com/vjhgdcpqywe3t3yy5nah4nh4yylga6ym"

  if (MAKE_WEBHOOK_URL === "COLLE_TON_WEBHOOK_MAKE_ICI") {
    console.log("\u26A0  Webhook Make.com non configure -- email ignore")
    return
  }

  const email = buildEmailContent(alertes)
  if (!email) return

  const req = new Request(MAKE_WEBHOOK_URL)
  req.method = "POST"
  req.headers = { "Content-Type": "application/json" }
  req.body = JSON.stringify({
    to: CONFIG.email,
    subject: email.sujet,
    body: email.corps,
    alertes: alertes.map(a => ({
      ticker: a.ticker,
      prix: a.prix,
      variation: a.variation,
      signaux: a.signaux.map(s => s.type)
    }))
  })

  try {
    await req.loadString()
    console.log(`\u2705 Email envoye via Make.com a ${CONFIG.email}`)
  } catch(e) {
    console.log("\u274C Erreur envoi email : " + e.message)
  }
}


// -------------------------------------------------------------
//   WIDGET -- Affiche un rsum sur l'cran d'accueil
// -------------------------------------------------------------
function createWidget(alertes, stocks) {
  const widget = new ListWidget()
  widget.backgroundColor = new Color("#1a1a2e")
  widget.setPadding(12, 14, 12, 14)

  // En-tte
  const header = widget.addStack()
  const titre = header.addText("\u{1F4C8} BRVM Alert")
  titre.font = Font.boldSystemFont(14)
  titre.textColor = Color.white()

  widget.addSpacer(6)

  const now = new Date().toLocaleTimeString("fr-FR", {
    timeZone: "Africa/Abidjan",
    hour: "2-digit", minute: "2-digit"
  })
  const dateTxt = widget.addText(`Mis a jour : ${now}`)
  dateTxt.font = Font.systemFont(10)
  dateTxt.textColor = new Color("#aaaaaa")

  widget.addSpacer(10)

  if (alertes.length === 0) {
    const ok = widget.addText("\u2705 Aucun signal -- marche calme")
    ok.font = Font.systemFont(12)
    ok.textColor = new Color("#2dc653")
  } else {
    const alertTxt = widget.addText(`\u{1F6A8} ${alertes.length} signal(s) detecte(s)`)
    alertTxt.font = Font.boldSystemFont(13)
    alertTxt.textColor = new Color("#e63946")

    widget.addSpacer(6)

    // Afficher les 3 premires alertes
    for (const a of alertes.slice(0, 3)) {
      const row = widget.addStack()
      row.layoutHorizontally()

      const tickerTxt = row.addText(a.ticker)
      tickerTxt.font = Font.boldSystemFont(11)
      tickerTxt.textColor = Color.white()

      row.addSpacer()

      const varColor = a.variation < 0 ? new Color("#e63946") : new Color("#2dc653")
      const varTxt = row.addText(`${a.variation > 0 ? "+" : ""}${a.variation.toFixed(1)}%`)
      varTxt.font = Font.systemFont(11)
      varTxt.textColor = varColor

      widget.addSpacer(3)
    }
  }

  return widget
}


// -------------------------------------------------------------
//   POINT D'ENTRE PRINCIPAL
// -------------------------------------------------------------
async function main() {
  console.log("\u{1F50D} BRVM Alert -- Demarrage...")
  console.log(new Date().toLocaleString("fr-FR", { timeZone: "Africa/Abidjan" }))

  // 1. Rcuprer les cours
  const stocks = await fetchCourseBRVM()

  if (stocks.length === 0) {
    console.log("\u26A0  Aucune donnee -- la BRVM est peut-etre fermee (week-end ou jour ferie)")

    if (config.runsInWidget) {
      const widget = new ListWidget()
      widget.backgroundColor = new Color("#1a1a2e")
      const txt = widget.addText("\u26A0 BRVM fermee")
      txt.textColor = Color.white()
      Script.setWidget(widget)
    }
    Script.complete()
    return
  }

  // 2. Analyser les signaux
  const alertes = analyzeStocks(stocks)
  console.log(`\u{1F3AF} ${alertes.length} alerte(s) generee(s)`)

  // 3. Envoyer notification push
  await sendNotification(alertes)

  // 4. Envoyer email via Make.com
  await sendEmailViaMake(alertes)

  // 5. Afficher widget si lanc depuis l'cran d'accueil
  if (config.runsInWidget) {
    const widget = createWidget(alertes, stocks)
    Script.setWidget(widget)
  } else {
    // Affichage console si lanc manuellement
    if (alertes.length === 0) {
      console.log("\u2705 Aucun signal detecte -- marche calme")
    } else {
      for (const a of alertes) {
        console.log(`\n${a.ticker} (${a.prix.toLocaleString()} FCFA)`)
        for (const s of a.signaux) {
          console.log(`  ${s.emoji} ${s.type} : ${s.detail}`)
        }
      }
    }
  }

  Script.complete()
}

// Lancement
await main()

