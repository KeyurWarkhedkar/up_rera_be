// adapters/up.js
const axios = require("axios");
const cheerio = require("cheerio");
const { v4: uuidv4 } = require("uuid");
const { URLSearchParams } = require("url");
const cron = require("node-cron");

const SESSIONS = new Map();

const db = require("../config/firebase")

const TARGET_BASE = "https://efilingreat.up.gov.in";
const TARGET_PAGE = `${TARGET_BASE}/upreat/case_status.php`;

async function advocateAutocomplete(req, res) {
  try {
    const { term } = req.body;
    if (!term || term.length < 1) {
      return res.json([]);
    }

    // ⚠️ Create or reuse session
    let sess;
    for (const s of SESSIONS.values()) {
      sess = s;
      break;
    }

    if (!sess) {
      return res.status(400).json({ error: "Session not initialized" });
    }

    await refreshToken(sess);

    const params = new URLSearchParams();
    params.set("action", "case_status_advocate_autocomplete");
    params.set("term", term);
    params.set("token", sess.tokenFields.token);

    const resp = await axios.post(
      `${TARGET_BASE}/upreat/ajax/ajax.php`,
      params.toString(),
      {
        headers: {
          "User-Agent": "Mozilla/5.0",
          Referer: TARGET_PAGE,
          Cookie: sess.cookie,
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
        },
      },
    );

    // UP returns JSON array
    if (Array.isArray(resp.data)) {
      return res.json(resp.data);
    }

    return res.json([]);
  } catch (err) {
    console.error("advocateAutocomplete error:", err);
    res.json([]);
  }
}

function parseCaseListTable($) {
  const table = $("table.table").first();
  if (!table.length) return { headers: [], rows: [] };

  const trs = table.find("tr");

  // 1️⃣ Extract headers from THs, REMOVE Action
  let headers = trs
    .eq(1)
    .find("th")
    .map((_, th) => $(th).text().replace(/\s+/g, " ").trim())
    .get()
    .filter((h) => h.toLowerCase() !== "action");

  // 2️⃣ Force Action as LAST column
  headers.push("Action");

  const rows = [];

  // 3️⃣ Data rows
  trs.slice(2).each((_, tr) => {
    const tds = $(tr).find("td");
    if (!tds.length) return;

    const row = {};

    // 4️⃣ Fill ONLY non-action columns by HEADER COUNT
    headers.slice(0, -1).forEach((header, i) => {
      const td = tds.eq(i);
      const rawHtml = td.html();

      let text = rawHtml
        ? rawHtml
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<[^>]+>/g, "")
          .trim()
        : "";

      row[header] = text || "—";
    });

    // 5️⃣ Reliable filing / diary number extraction
    const diaryNo = row["Filing No."] || row["Filing No"] || row["Diary No"];

    // 6️⃣ ALWAYS inject Action explicitly
    row["Action"] = diaryNo ? { text: "View", filingNo: diaryNo.trim() } : null;

    rows.push(row);
  });

  return { headers, rows };
}
function parseOrderHistory($) {
  const orders = [];

  $("#accordionpopup .card").each((_, card) => {
    const title = $(card).find(".card-header").text().toLowerCase();
    if (!title.includes("order history")) return;

    $(card)
      .find("table tbody tr")
      .each((_, tr) => {
        const tds = $(tr).find("td");
        if (tds.length < 5) return;

        const anchor = $(tds[4]).find("a");
        let href = anchor.attr("href")?.trim();

        // Ignore javascript links
        if (href && href.startsWith("javascript")) {
          href = null;
        }

        // Normalize relative paths (THIS IS THE MISSING PIECE)
        let downloadLink = null;

        if (href) {
          if (href.startsWith("http")) {
            downloadLink = href;
          } else {
            // order_view.php, uploads/, etc.
            downloadLink = `https://efilingreat.up.gov.in/upreat/${href}`;
          }
        }

        orders.push({
          srNo: $(tds[0]).text().trim(),
          uploadDate: $(tds[1]).text().trim(),
          orderDate: $(tds[2]).text().trim(),
          orderType: $(tds[3]).text().trim(),
          downloadLink,
        });
      });
  });

  return orders;
}

function parseUpReraResponse(html) {
  const $ = cheerio.load(html);

  // IMPORTANT: extract orders BEFORE accordion parsing
  const orders = parseOrderHistory($);

  return {
    orders,
    sections: parseAccordion($),
  };
}

function must(params, key, value) {
  if (!value) throw new Error(`${key} is required`);
  params.set(key, value);
}
function extractFormMeta($) {
  const form = $("form#form_id_case_status").first();
  const action = form.attr("action") || "/upreat/case_status.php";
  const inputs = {};

  // Get all hidden inputs from the form
  form.find('input[type="hidden"]').each((i, el) => {
    const name = $(el).attr("name");
    const val = $(el).attr("value") || "";
    if (name) {
      console.log(`Found hidden input in form: ${name} = ${val}`);
      inputs[name] = val;
    }
  });

  // Check for CSRF token ANYWHERE in the page (it's outside the form!)
  const csrfTokenInput = $("input#generate_token_csrf").first();
  let csrfToken = "";

  if (csrfTokenInput.length) {
    csrfToken = csrfTokenInput.attr("value") || "";
    console.log("Found CSRF token input#generate_token_csrf:", csrfToken);
  } else {
    // Try by name
    csrfToken = $('input[name="generate_token_csrf"]').attr("value") || "";
    console.log("Found CSRF token by name:", csrfToken);
  }

  // The token field name for submission is "token", not "generate_token_csrf"
  if (csrfToken) {
    inputs["token"] = csrfToken;
    console.log("Added token to inputs:", csrfToken.substring(0, 20) + "...");
  } else {
    console.warn("⚠️ WARNING: No CSRF token found!");
  }

  let captchaInputName = "answer"; // The captcha field is always "answer"

  console.log("Final inputs object:", inputs);

  return { action, inputs, captchaInputName, csrfToken };
}

async function generateCaptcha(req, res) {
  try {
    const pageResp = await axios.get(TARGET_PAGE, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "text/html",
        Referer: TARGET_PAGE,
      },
      validateStatus: () => true,
    });

    if (!pageResp.data) {
      return res.status(502).json({ error: "Failed to fetch main page" });
    }

    const html = pageResp.data;

    if (pageResp.status !== 200) {
      return res.status(502).json({
        error: "Failed to fetch main page",
        status: pageResp.status,
      });
    }

    const rawSet = pageResp.headers["set-cookie"] || [];
    const cookie = rawSet.map((c) => c.split(";")[0]).join("; ");
    const $ = cheerio.load(html);

    console.log("=== ALL IMG TAGS ===");
    $("img").each((i, img) => {
      console.log(`Image ${i}:`, {
        src: $(img).attr("src"),
        id: $(img).attr("id"),
        class: $(img).attr("class"),
        alt: $(img).attr("alt"),
      });
    });

    // find captcha img src
    let captchaSrc =
      $("img[src*='captcha']").attr("src") ||
      $("img.captcha").attr("src") ||
      $("img[id*='captcha']").attr("src") ||
      $("img[alt*='captcha' i]").attr("src") ||
      "/upreat/captcha.php";

    console.log("Selected captchaSrc:", captchaSrc);

    // URL construction
    if (!/^https?:\/\//i.test(captchaSrc)) {
      if (captchaSrc.startsWith("/")) {
        captchaSrc = `${TARGET_BASE}${captchaSrc}`;
      } else {
        captchaSrc = `${TARGET_BASE}/upreat/${captchaSrc}`;
      }
    }

    // Add cache busting parameter
    captchaSrc += `${captchaSrc.includes("?") ? "&" : "?"}_=${Date.now()}`;

    console.log("Fetching captcha from:", captchaSrc);

    // fetch captcha image
    const capResp = await axios.get(captchaSrc, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Referer: TARGET_PAGE,
        Cookie: cookie,
      },
      responseType: "arraybuffer",
      validateStatus: () => true,
    });

    if (!capResp.data) {
      return res.status(502).json({ error: "Captcha fetch failed" });
    }

    const buf = Buffer.from(capResp.data);

    if (capResp.status !== 200) {
      return res
        .status(502)
        .json({ error: "Failed to fetch captcha", status: capResp.status });
    }

    // Check image signatures
    const isActuallyPng =
      buf.slice(0, 8).toString("hex") === "89504e470d0a1a0a";
    const isActuallyJpeg = buf.slice(0, 3).toString("hex") === "ffd8ff";
    const isActuallyGif = buf.slice(0, 4).toString() === "GIF8";

    if (isActuallyPng || isActuallyJpeg || isActuallyGif) {
      const actualContentType = isActuallyPng
        ? "image/png"
        : isActuallyJpeg
          ? "image/jpeg"
          : "image/gif";

      console.log(
        `Correcting content-type from '${capResp.headers.get(
          "content-type",
        )}' to '${actualContentType}'`,
      );

      const dataUrl = `data:${actualContentType};base64,${buf.toString(
        "base64",
      )}`;

      // extract form metadata including CSRF token
      const formMeta = extractFormMeta($);

      // Form action URL construction
      let formAction = formMeta.action;
      if (!formAction.startsWith("http")) {
        if (formAction.startsWith("/")) {
          formAction = `${TARGET_BASE}${formAction}`;
        } else {
          formAction = `${TARGET_BASE}/upreat/${formAction}`;
        }
      }

      // create session
      const sessionId = uuidv4();
      SESSIONS.set(sessionId, {
        cookie,
        tokenFields: formMeta.inputs,
        formAction: formAction,
        captchaInputName: formMeta.captchaInputName,
        csrfToken: formMeta.csrfToken,
        createdAt: Date.now(),
        rawHtmlSnapshot: html,
      });

      // cleanup old sessions
      if (SESSIONS.size > 200) {
        for (const [k, v] of SESSIONS) {
          if (Date.now() - v.createdAt > 5 * 60 * 1000) SESSIONS.delete(k);
        }
      }

      res.json({
        sessionId,
        captcha: dataUrl,
        hiddenFields: Object.keys(formMeta.inputs),
        csrfToken: formMeta.csrfToken,
        debug: {
          captchaUrl: captchaSrc,
          reportedContentType: capResp.headers.get("content-type"),
          actualContentType: actualContentType,
        },
      });
    } else {
      const text = buf.toString("utf8");
      console.error("Captcha fetch returned non-image content:", {
        status: capResp.status,
        contentType: capResp.headers.get("content-type"),
        bodyPreview: text.substring(0, 200),
      });
      return res.status(502).json({
        error: "Captcha returned non-image content",
        status: capResp.status,
        contentType: capResp.headers.get("content-type"),
      });
    }
  } catch (err) {
    console.error("generateCaptcha error", err);
    res
      .status(500)
      .json({ error: "generateCaptcha failed", details: err.message });
  }
}

async function submitSearch(req, res) {
  try {
    const { sessionId, captchaText, formFields = {} } = req.body;

    let sess = sessionId && SESSIONS.get(sessionId);

    if (!sess) {
      console.log("⚠️ submitSearch: session missing, recreating…");

      const pageResp = await axios.get(TARGET_PAGE, {
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "text/html",
        },
      });

      const html = pageResp.data;
      const rawSet = pageResp.headers["set-cookie"] || [];
      const cookie = rawSet.map((c) => c.split(";")[0]).join("; ");

      const $ = cheerio.load(html);
      const formMeta = extractFormMeta($);

      const newSessionId = uuidv4();

      sess = {
        cookie,
        tokenFields: formMeta.inputs,
        lastSearch: {},
        createdAt: Date.now(),
      };

      SESSIONS.set(newSessionId, sess);

      // 🔥 overwrite incoming sessionId
      req.body.sessionId = newSessionId;
    }

    let effectiveSessionId = req.body.sessionId;

    const params = new URLSearchParams();

    // REQUIRED BASE
    params.set("action", "case_status_search");

    params.set("token", sess.tokenFields.token);
    params.set("answer", captchaText || "");

    const searchBy = String(formFields.search_by);
    params.set("search_by", searchBy);

    const NEEDS_CASE_YEAR = ["1", "2", "3", "4", "5"];

    if (NEEDS_CASE_YEAR.includes(searchBy)) {
      must(params, "case_year", formFields.case_year);
    }

    switch (searchBy) {
      case "1":
        must(params, "diary_no", formFields.filing_no);
        must(params, "case_year", formFields.case_year);
        break;

      case "2":
        must(params, "case_type", formFields.case_type);
        must(params, "case_year", formFields.case_year);
        break;

      case "3":
        must(params, "case_type", formFields.case_type);
        must(params, "case_number", formFields.case_number);
        must(params, "case_year", formFields.case_year);
        break;
      case "4":
        must(params, "party_name", formFields.party_name);

        // Default to Petitioner if not sent
        params.set("select_party", formFields.party_type || "1");

        break;

      case "5":
        must(params, "advocate_name", formFields.advocate_name);
        must(params, "case_year", formFields.case_year);
        break;

      case "6":
        must(params, "select_judge", formFields.select_judge);
        if (formFields.from_date) params.set("from_date", formFields.from_date);
        if (formFields.to_date) params.set("to_date", formFields.to_date);
        break;
      default:
        return res.status(400).json({ error: "Invalid search_by value" });
    }

    const ajaxUrl = `${TARGET_BASE}/upreat/ajax/ajax.php`;
    console.log("🚀 FINAL UP PAYLOAD");
    for (const [k, v] of params.entries()) {
      console.log(k, "=", v);
    }

    const postResp = await axios.post(ajaxUrl, params.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Referer: TARGET_PAGE,
        Cookie: sess.cookie,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
      },
      validateStatus: () => true,
    });

    if (postResp.status !== 200) {
      return res.status(502).json({
        error: "Search POST failed",
        status: postResp.status,
        bodyPreview: String(postResp.data).substring(0, 300),
      });
    }

    const html = postResp.data;
    const $ = cheerio.load(html);

    const parsed = parseCaseListTable($);

    if (!parsed.rows.length) {
      console.log("❌ UP RAW HTML (NO ROWS)");
      console.log(html.substring(0, 2000));
      return res.json({
        success: false,
        code: "NO_RESULTS",
        message: "No case found",
      });
    }

    // ✅ SAVE SEARCH CONTEXT (CRITICAL FOR CASE DETAILS)
    sess.lastSearch = {
      search_by: searchBy,
      case_year: formFields.case_year || "",
    };

    return res.json({
      success: true,
      sessionId: effectiveSessionId, // must always be trusted by frontend
      data: {
        headers: parsed.headers,
        rows: parsed.rows,
      },
    });
  } catch (err) {
    console.error("submitSearch error", err);
    res.status(500).json({ error: err.message });
  }
}

async function findViewAction(req, res) {
  try {
    const pageResp = await axios.get(TARGET_PAGE, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "text/html, */*; q=0.01",
      },
      validateStatus: () => true,
    });

    if (!pageResp.data) {
      return res.status(502).json({ error: "Failed to load page" });
    }

    const html = pageResp.data;

    const $ = cheerio.load(html);

    // Extract all JavaScript
    const scripts = [];
    $("script").each((i, el) => {
      const content = $(el).html();
      if (content) scripts.push(content);
    });

    // Look for View button or detail-related code
    const relevantScripts = scripts.filter(
      (s) =>
        s.toLowerCase().includes("view") ||
        s.toLowerCase().includes("detail") ||
        s.toLowerCase().includes("filing") ||
        s.toLowerCase().includes("action"),
    );

    // Also check onclick attributes
    const buttons = [];
    $('button, a, input[type="button"]').each((i, el) => {
      const $el = $(el);
      buttons.push({
        text: $el.text().trim(),
        onclick: $el.attr("onclick"),
        id: $el.attr("id"),
        class: $el.attr("class"),
      });
    });

    res.json({
      relevantScripts,
      buttons: buttons.filter((b) => b.text || b.onclick),
      allScriptCount: scripts.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function extractKeyValueFromTable($, table, out) {
  table.find("tr").each((_, tr) => {
    const tds = $(tr).find("> td");

    if (tds.length === 2) {
      const key = $(tds[0]).text().replace(/\s+/g, " ").trim();
      const val = $(tds[1]).text().replace(/\s+/g, " ").trim();
      if (key) out[key] = val || "—";
      return;
    }

    // layout row → search nested tables
    tds.each((_, td) => {
      const innerTables = $(td).find("table");
      innerTables.each((_, inner) => {
        extractKeyValueFromTable($, $(inner), out);
      });
    });
  });
}

function parseAccordion($) {
  const sections = [];

  $("#accordionpopup > .card").each((_, card) => {
    const $card = $(card);

    const title = $card
      .find(".card-header h2")
      .text()
      .replace(/\s+/g, " ")
      .trim();

    const body = $card.find(".card-body").first();
    if (!body.length) return;

    const tables = body.find("> table");

    // ---------------- TYPE B (Nested split tables) ----------------
    if (tables.find("table").length) {
      const split = [];

      tables.find("> tbody > tr > td").each((_, td) => {
        const innerTable = $(td).find("table").first();
        if (!innerTable.length) return;

        const headers = innerTable
          .find("th")
          .map((_, th) => $(th).text().trim())
          .get();

        const rows = [];
        innerTable.find("tbody tr").each((_, tr) => {
          const tds = $(tr).find("td");
          if (!tds.length) return;

          const row = {};
          tds.each((i, td) => {
            const link = $(td).find("a").attr("href");
            row[headers[i]] = $(td).text().replace(/\s+/g, " ").trim();
          });
          rows.push(row);
        });

        split.push({ headers, rows });
      });

      sections.push({
        title,
        type: "split-table",
        data: split,
      });
      return;
    }

    // ---------------- TYPE C / D (Grid tables) ----------------
    if (tables.find("th").length) {
      const headers = tables
        .find("th")
        .map((_, th) => $(th).text().trim())
        .get();

      const rows = [];
      tables.find("tbody tr").each((_, tr) => {
        const tds = $(tr).find("td");
        if (!tds.length) return;

        const row = {};
        tds.each((i, td) => {
          const header = headers[i] || `col${i}`;

          // ✅ HEARING BUTTON (already working)
          const btn = $(td).find("button[onclick]");
          if (btn.length) {
            const onclick = btn.attr("onclick");
            const match = onclick.match(
              /fn_case_details_hearing\('(.+?)','(.+?)'\)/,
            );

            if (match) {
              row[header] = {
                type: "hearing",
                filingNo: match[1],
                listingDate: match[2],
              };
              return;
            }
          }

          // ✅ ORDER DOWNLOAD LINK (THIS WAS MISSING)
          const anchor = $(td).find("a[href]");
          if (header.toLowerCase() === "view" && anchor.length) {
            let href = anchor.attr("href")?.trim();

            if (href && !href.startsWith("javascript")) {
              if (!href.startsWith("http")) {
                href = `https://efilingreat.up.gov.in/upreat/${href}`;
              }

              row[header] = {
                type: "order",
                downloadLink: href,
              };
              return;
            }
          }

          // ✅ DEFAULT TEXT
          row[header] = $(td).text().replace(/\s+/g, " ").trim();
        });

        rows.push(row);
      });

      sections.push({
        title,
        type: "grid",
        headers,
        rows,
      });
      return;
    }

    // ---------------- TYPE A (Key-value pairs) ----------------
    const kv = {};
    tables.find("tr").each((_, tr) => {
      const tds = $(tr).find("td");

      if (tds.length >= 2) {
        const k1 = $(tds[0]).text().trim();
        const v1 = $(tds[1]).text().trim();
        if (k1) kv[k1] = v1 || "—";
      }

      if (tds.length >= 5) {
        const k2 = $(tds[3]).text().trim();
        const v2 = $(tds[4]).text().trim();
        if (k2) kv[k2] = v2 || "—";
      }
    });

    sections.push({
      title,
      type: "key-value",
      data: kv,
    });
  });

  return sections;
}

async function refreshToken(sess) {
  const pageResp = await axios.get(TARGET_PAGE, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "text/html",
      Cookie: sess.cookie,
    },
    validateStatus: () => true,
  });

  // 🔥 UPDATE COOKIE IF SERVER ROTATED IT
  const rawSet = pageResp.headers["set-cookie"];
  if (rawSet && rawSet.length) {
    sess.cookie = rawSet.map((c) => c.split(";")[0]).join("; ");
  }

  const $ = cheerio.load(pageResp.data);
  const formMeta = extractFormMeta($);

  sess.tokenFields = formMeta.inputs;
}

async function getCaseDetails(req) {
  try {
    let { sessionId, filingNo, filing_no } = req;
    const finalFilingNo = filingNo || filing_no;

    if (!finalFilingNo) {
      return {
        success: false,
        message: "filing_no is required",
      };
    }

    // ✅ ALWAYS decide effectiveSessionId ONCE
    let effectiveSessionId = sessionId || uuidv4();

    let sess = SESSIONS.get(effectiveSessionId);

    if (!sess) {
      const pageResp = await axios.get(TARGET_PAGE, {
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "text/html",
        },
      });

      const rawSet = pageResp.headers["set-cookie"] || [];
      const cookie = rawSet.map((c) => c.split(";")[0]).join("; ");

      const $ = cheerio.load(pageResp.data);
      const formMeta = extractFormMeta($);

      sess = {
        cookie,
        tokenFields: formMeta.inputs,
        createdAt: Date.now(),
      };

      // ✅ STORE SESSION EXACTLY ONCE
      SESSIONS.set(effectiveSessionId, sess);
    }

    await refreshToken(sess);

    const params = new URLSearchParams();
    params.append("action", "case_status_case_details");
    params.append("token", sess.tokenFields.token);
    params.append("filing_no", finalFilingNo);

    const resp = await axios.post(
      `${TARGET_BASE}/upreat/ajax/ajax.php`,
      params.toString(),
      {
        headers: {
          "User-Agent": "Mozilla/5.0",
          Referer: TARGET_PAGE,
          Origin: TARGET_BASE,
          Cookie: sess.cookie,
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
        },
      },
    );

    const parsed = parseUpReraResponse(resp.data);

    if (!parsed.sections || parsed.sections.length === 0) {
      console.warn("⚠️ Empty UP RERA response, retrying once…");

      await refreshToken(sess);

      const retryResp = await axios.post(
        `${TARGET_BASE}/upreat/ajax/ajax.php`,
        params.toString(),
        {
          headers: {
            "User-Agent": "Mozilla/5.0",
            Referer: TARGET_PAGE,
            Origin: TARGET_BASE,
            Cookie: sess.cookie,
            "Content-Type": "application/x-www-form-urlencoded",
            "X-Requested-With": "XMLHttpRequest",
          },
        },
      );

      const retryParsed = parseUpReraResponse(retryResp.data);

      if (!retryParsed.sections || retryParsed.sections.length === 0) {
        return {
          success: false,
          message: "No case details found",
        };
      }

      return {
        success: true,
        sessionId: effectiveSessionId,
        data: retryParsed,
      };
    }

    // ✅ DO NOT generate sessionId again
    return {
      success: true,
      sessionId: effectiveSessionId,
      data: parsed,
    };
  } catch (err) {
    console.error("getCaseDetails error:", err);
    return {
      success: false,
      error: err.message,
    };
  }
}

async function debugSession(req, res) {
  const { sessionId } = req.params;
  if (!sessionId)
    return res.status(400).json({ error: "No sessionId provided" });

  const sess = SESSIONS.get(sessionId);
  if (!sess)
    return res.status(404).json({ error: "Session not found or expired" });

  res.json(sess);
}

function normalizeDate(ddmmyyyy) {
  const [dd, mm, yyyy] = ddmmyyyy.split("/");
  return `${yyyy}-${mm}-${dd}`;
}

async function getHearingDetails(req, res) {
  let { sessionId, filingNo, listingDate } = req.body;

  let effectiveSessionId = sessionId;
  let sess = effectiveSessionId && SESSIONS.get(effectiveSessionId);

  // 🔥 AUTO-RECOVER SESSION
  if (!sess) {
    console.log("⚠️ getHearingDetails: session missing, recreating…");

    const pageResp = await axios.get(TARGET_PAGE, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "text/html",
      },
    });

    const html = pageResp.data;
    const rawSet = pageResp.headers["set-cookie"] || [];
    const cookie = rawSet.map((c) => c.split(";")[0]).join("; ");

    const $ = cheerio.load(html);
    const formMeta = extractFormMeta($);

    sess = {
      cookie,
      tokenFields: formMeta.inputs,
      createdAt: Date.now(),
    };

    effectiveSessionId = uuidv4();
    SESSIONS.set(effectiveSessionId, sess);

    console.log("✅ getHearingDetails: session recreated");
  }
  await refreshToken(sess);

  const params = new URLSearchParams();
  params.append("action", "case_status_case_details_hearing");
  params.append("filing_no", filingNo);
  const normalizedDate = listingDate.includes("/")
    ? normalizeDate(listingDate)
    : listingDate;

  params.append("listing_date", normalizedDate);

  params.append("token", sess.tokenFields.token);

  const resp = await axios.post(
    `${TARGET_BASE}/upreat/ajax/ajax.php`,
    params.toString(),
    {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Referer: TARGET_PAGE,
        Origin: TARGET_BASE, // 🔥 REQUIRED
        Cookie: sess.cookie,
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
      },
    },
  );

  res.setHeader("Content-Type", "text/html");
  res.setHeader("X-UpRera-SessionId", effectiveSessionId);
  res.send(resp.data);
}

async function downloadOrder(req, res) {
  const { sessionId, url } = req.query;

  let sess = sessionId && SESSIONS.get(sessionId);

  // 🔥 AUTO-RECOVER SESSION (SAME PATTERN AS OTHERS)
  if (!sess) {
    console.log("⚠️ downloadOrder: session missing, recreating…");

    const pageResp = await axios.get(TARGET_PAGE, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "text/html",
      },
    });

    const html = pageResp.data;
    const rawSet = pageResp.headers["set-cookie"] || [];
    const cookie = rawSet.map((c) => c.split(";")[0]).join("; ");

    const $ = cheerio.load(html);
    const formMeta = extractFormMeta($);

    sess = {
      cookie,
      tokenFields: formMeta.inputs,
      createdAt: Date.now(),
    };
    const effectiveSessionId = sessionId || uuidv4();
    SESSIONS.set(effectiveSessionId, sess);

    console.log("✅ downloadOrder: session recreated");
  }

  await refreshToken(sess);

  const resp = await axios.get(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Referer: TARGET_PAGE,
      Cookie: sess.cookie,
    },
    responseType: "arraybuffer",
  });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", "inline; filename=order.pdf");
  res.send(resp.data);
}

function normalize(str) {
  return str?.replace(/\u00A0/g, " ").trim().toLowerCase();
}

function getLastHearingDate(sections) {
  if (!sections) return null;

  for (const section of sections) {
    if (normalize(section.title).includes("last hearing details")) {
      for (const key in section.data) {
        if (normalize(key).includes("hearing date")) {
          return section.data[key];
        }
      }
    }
  }
  return null;
}

function getNextHearingDate(sections) {
  if (!sections) return null;

  for (const section of sections) {
    if (normalize(section.title).includes("next hearing details")) {
      for (const key in section.data) {
        if (normalize(key).includes("hearing date")) {
          return section.data[key];
        }
      }
    }
  }
  return null;
}

function getLastHearingCoram(sections) {
  if (!sections) return null;

  for (const section of sections) {
    if (normalize(section.title).includes("last hearing details")) {
      for (const key in section.data) {
        if (normalize(key).includes("coram")) {
          return section.data[key];
        }
      }
    }
  }
  return null;
}

function getNextHearingCoram(sections) {
  if (!sections) return null;

  for (const section of sections) {
    if (normalize(section.title).includes("next hearing details")) {
      for (const key in section.data) {
        if (normalize(key).includes("coram")) {
          return section.data[key];
        }
      }
    }
  }
  return null;
}


async function caseSyncCronJob() {
  let currentSessionId = null;
  try {
    const pendingCasesSnap = await db.collection("pending")
      .where("caseType", "==", "RERA")
      .get();

    for (const doc of pendingCasesSnap.docs) {
      const data = doc.data();
      const caseId = doc.id;

      if (!data.filingNo) continue; //Skip invalid docs

      try {
        //Call API
        const apiResponse = await getCaseDetails({
          filingNo: data.filingNo,
          sessionId: currentSessionId,
        });

        //Update session if API returns a new one
        if (apiResponse.sessionId) currentSessionId = apiResponse.sessionId;

        //Extract data to be updated from API response
        const nextHearingDate = getNextHearingDate(apiResponse.data.sections);
        const lastHearingDate = getLastHearingDate(apiResponse.data.sections);
        const nextHearingDateCoram = getNextHearingCoram(apiResponse.data.sections);
        const lastHearingDateCoram = getLastHearingCoram(apiResponse.data.sections);

        if (data.rawReraData && Array.isArray(data.rawReraData.sections)) {
          if (nextHearingDateCoram && data.rawReraData.sections[5]?.data) {
            if(data.rawReraData.sections[5]?.type === "key-value") {
              data.rawReraData.sections[5].data.Coram = nextHearingDateCoram;
              console.log(`Updated next hearing Coram in memory`);
            }
          }

          if (lastHearingDateCoram && data.rawReraData.sections[4]?.data) {
            if(data.rawReraData.sections[4]?.type === "key-value") {
              data.rawReraData.sections[4].data.Coram = lastHearingDateCoram;
              console.log(`Updated last hearing Coram in memory`);
            }
          }
        }

        //Update top-level fields in memory
        if (nextHearingDate && data.rawReraData.sections[5]?.type === "key-value") {
          data.nextHearingDate = nextHearingDate;
          let normalizedField = "Hearing Date".replace(/\u00A0/g, " ").trim();
          data.rawReraData.sections[5].data[normalizedField] = nextHearingDate;
          console.log(`Updated nextHearingDate in memory`);
        }

        if (lastHearingDate && data.rawReraData.sections[4]?.type === "key-value") {
          data.previousHearingDate = lastHearingDate;
          let normalizedField = "Hearing Date".replace(/\u00A0/g, " ").trim();
          data.rawReraData.sections[4].data[normalizedField] = lastHearingDate;
          console.log(`Updated lastHearingDate in memory`);
        }

        //Write the whole document back
        await doc.ref.set(data, { merge: true }); // merge: true avoids overwriting fields you didn't touch
        console.log(`Case ${caseId} updated successfully`);

        //If the case is disposed then move it from 'pending' collection to 'disposed' collection
        let caseStatus = apiResponse.data.sections[0].data["Case Status"].toLowerCase();
        if (caseStatus === "disposed") {
          let arrayToBeUpdated = data.rawReraData.sections[0];
          let normalizedField = "Case Status".replace(/\u00A0/g, " ").trim();
          arrayToBeUpdated.data[normalizedField] = "Disposed";
          await doc.ref.set(data, { merge: true });
          await db.collection("disposed").doc(caseId).set(data);
          console.log(`Document ${caseId} copied to disposed`);

          //Delete it from the old collection
          await doc.ref.delete();
          console.log(`Document ${caseId} removed from pending`);
        }
      } catch (err) {
        console.error(`Failed to sync case ${caseId}:`, err.message);
      }
    }

    console.log("Next hearing sync completed.");
  } catch (err) {
    console.error("Error fetching pending cases:", err.message);
  }
}

cron.schedule('0 0 * * *', () => {
  console.log("Starting case sync cron job at", new Date());
  caseSyncCronJob().catch(err => console.error("Cron job failed:", err));
});

module.exports = {
  generateCaptcha,
  submitSearch,
  debugSession,
  findViewAction,
  getCaseDetails,
  getHearingDetails,
  downloadOrder,
  advocateAutocomplete,
};

///////
