// adapters/delhi.js
const https = require("https");

const insecureAgent = new https.Agent({
  keepAlive: true,
  rejectUnauthorized: false,
});

const cheerio = require("cheerio");
// const https = require("https");
const axios = require("axios");

// const insecureAgent = new https.Agent({
//   rejectUnauthorized: false,
// });

const BASE_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate",
  Referer: "https://rera.delhi.gov.in/",
  Connection: "keep-alive",
  "Upgrade-Insecure-Requests": "1",
};

function emptySuccess(res) {
  return res.json({
    success: true,
    count: 0,
    headers: [],
    rows: [],
  });
}

const axiosClient = axios.create({
  timeout: 30000,
  headers: BASE_HEADERS,
  httpsAgent: insecureAgent,
});

function debug(label, value) {
  console.log(`\n===== ${label} =====`);
  console.log(value);
}
function hasValidTable(html) {
  return typeof html === "string" && html.includes("<table");
}

/* --------------------------------------------------
   DELHI RERA – NEW PORTAL (NO CAPTCHA)
-------------------------------------------------- */

/* --------------------------------------------------
   URL MAP (EXACTLY AS PER NEW SITE)
-------------------------------------------------- */

const URLS = {
  // ===== ONGOING (already working) =====
  ongoingComplaints: "https://rera.delhi.gov.in/all-ongoing-complaints-stats",
  executionCases: "https://rera.delhi.gov.in/all-execution-cases",

  registrationAgentCases:
    "https://rera.delhi.gov.in/cases-against-registration-of-real-estate-agents",

  registrationProjectCases:
    "https://rera.delhi.gov.in/cases-against-registration-of-real-estate-projects",

  generalAgentCases:
    "https://rera.delhi.gov.in/cases_against_registered_agents",

  generalProjectCases:
    "https://rera.delhi.gov.in/cases_against_registered_projects",

  suoMotoAgent: "https://rera.delhi.gov.in/suo-moto-case-agent",
  suoMotoProject: "https://rera.delhi.gov.in/suo-moto-case-project",
  aoSuoMotoProject: "https://rera.delhi.gov.in/ao-suo-moto-case-project",
  suoMotoGeneral: "https://rera.delhi.gov.in/suo-moto-case-general-complaint",

  // ===== DISPOSED (NEW) =====
  disposedComplaints:
    "https://rera.delhi.gov.in/all-disposed-off-complaints-stats",

  disposedExecutionCases:
    "https://rera.delhi.gov.in/all-disposed-off-execution-cases",

  disposedRegistrationAgentCases:
    "https://rera.delhi.gov.in/all-disposed-off-cases-against-registration-of-real-estate-agents",

  disposedRegistrationProjectCases:
    "https://rera.delhi.gov.in/all-disposed-off-cases-against-registration-of-real-estate-projects",

  disposedGeneralAgentCases:
    "https://rera.delhi.gov.in/all_disposed_off_cases_against_registered_agents",

  disposedGeneralProjectCases:
    "https://rera.delhi.gov.in/all_disposed_off_cases_against_registered_projects",

  disposedSuoMotoAgent:
    "https://rera.delhi.gov.in/all-disposed-off-suo-moto-case-agent",

  disposedSuoMotoProject:
    "https://rera.delhi.gov.in/all-disposed-off-suo-moto-case-project",
};

/* --------------------------------------------------
   COMMON SCRAPER
-------------------------------------------------- */

async function scrapeTable(url) {
  const resp = await axiosClient.get(url, {
    // httpsAgent: insecureAgent,

    validateStatus: () => true,
  });

  if (!hasValidTable(resp.data)) {
    return null;
  }

  const html = resp.data;

  const $ = cheerio.load(html);

  // 🔑 Try multiple known table patterns
  let rows = [];

  const table = $("table.views-table").length
    ? $("table.views-table")
    : $("table table").first();

  table.find("tbody tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (!tds.length) return;

    rows.push(tds.map((_, td) => $(td).text().trim()).get());
  });

  return rows;
}

async function scrapeExecutionCases(url) {
  const resp = await axiosClient.get(url, {
    // httpsAgent: insecureAgent,

    timeout: 30000,
    responseType: "text",
    validateStatus: () => true, // 👈 CRITICAL (ignore fake 500)
  });

  // 🔑 Validate HTML, not status code
  if (!hasValidTable(resp.data)) {
    return null;
  }

  const $ = cheerio.load(resp.data);

  /* ---------------- HEADERS ---------------- */

  const headers = [];
  $("table.views-table thead th").each((_, th) => {
    const h = $(th).text().replace(/\s+/g, " ").trim();
    if (h) headers.push(h);
  });

  if (!headers.length) {
    throw new Error("Execution table headers not found");
  }

  /* ---------------- ROWS ---------------- */

  const rows = [];

  $("table.views-table tbody tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (!tds.length) return;

    const row = {};

    tds.each((i, td) => {
      const cellText = $(td).text().replace(/\s+/g, " ").trim();
      const links = [];

      $(td)
        .find("a")
        .each((_, a) => {
          let href = $(a).attr("href");
          const text = $(a).text().trim();

          if (href) {
            if (!href.startsWith("http")) {
              href = "https://rera.delhi.gov.in" + href;
            }
            links.push({ text, link: href });
          }
        });

      // If multiple links exist → return array
      if (links.length) {
        row[headers[i] || `col_${i}`] = links;
      } else {
        row[headers[i] || `col_${i}`] = cellText || null;
      }
    });

    rows.push(row);
  });

  return {
    headers,
    rows,
  };
}

async function scrapeAgentRegistrationCases(url) {
  const resp = await axiosClient.get(url, {
    // httpsAgent: insecureAgent,

    timeout: 30000,
    responseType: "text",
    validateStatus: () => true, // 👈 CRITICAL (Delhi fake 500)
  });

  // 🔑 Ignore HTTP status, validate HTML instead
  if (!hasValidTable(resp.data)) {
    return null;
  }

  const $ = cheerio.load(resp.data);

  /* ---------------- HEADERS ---------------- */

  const headers = [];
  $("table.views-table thead th").each((_, th) => {
    const header = $(th).text().replace(/\s+/g, " ").trim();
    if (header) headers.push(header);
  });

  if (!headers.length) {
    throw new Error("Table headers not found");
  }

  /* ---------------- ROWS ---------------- */

  const rows = [];

  $("table.views-table tbody tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (!tds.length) return;

    const rowObj = {};

    tds.each((i, td) => {
      const value = $(td).text().replace(/\s+/g, " ").trim();
      rowObj[headers[i] || `col_${i}`] = value || null;
    });

    rows.push(rowObj);
  });

  return {
    headers,
    rows,
  };
}

async function scrapeDrupalViewsTable(url) {
  const resp = await axiosClient.get(url, {
    // httpsAgent: insecureAgent,

    timeout: 30000,
    responseType: "text",
    validateStatus: () => true, // ignore fake 500
  });

  if (!hasValidTable(resp.data)) {
    return null;
  }

  const $ = cheerio.load(resp.data);

  const table = $("table.views-table").length
    ? $("table.views-table")
    : $("table").first();

  /* ---------- HEADERS ---------- */
  let headers = [];
  let headerFromFirstRow = false;

  // 1️⃣ thead headers
  table.find("thead th").each((_, th) => {
    const h = $(th).text().replace(/\s+/g, " ").trim();
    if (h) headers.push(h);
  });

  // 2️⃣ fallback: first row td headers
  if (!headers.length) {
    const firstRowTds = table.find("tbody tr").first().find("td");
    firstRowTds.each((_, td) => {
      const h = $(td).text().replace(/\s+/g, " ").trim();
      if (h) headers.push(h);
    });
    headerFromFirstRow = true;
  }

  if (!headers.length) {
    throw new Error("Table headers not found");
  }

  /* ---------- ROWS ---------- */
  /* ---------- ROWS ---------- */
  const rows = [];

  const bodyRows = headerFromFirstRow
    ? table.find("tbody tr").slice(1)
    : table.find("tbody tr");

  bodyRows.each((_, tr) => {
    const tds = $(tr).find("td");
    if (!tds.length) return;

    const row = {};

    tds.each((i, td) => {
      let text = $(td).text().replace(/\s+/g, " ").trim();
      const links = [];

      $(td)
        .find("a")
        .each((_, a) => {
          let href = $(a).attr("href");
          const text = $(a).text().trim();

          if (href) {
            if (!href.startsWith("http")) {
              href = "https://rera.delhi.gov.in" + href;
            }
            links.push({ text, link: href });
          }
        });

      row[headers[i] || `col_${i}`] = links.length ? links : text || null;
    });

    rows.push(row);
  });

  return {
    headers,
    rows,
  };
}

async function getDisposedCases(req, res) {
  try {
    const key = req.params.type.replace(/[-_]/g, "").toLowerCase();

    const urlMap = {
      complaints: URLS.disposedComplaints,
      execution: URLS.disposedExecutionCases,
      registrationagents: URLS.disposedRegistrationAgentCases,
      registrationprojects: URLS.disposedRegistrationProjectCases,
      generalagents: URLS.disposedGeneralAgentCases,
      generalprojects: URLS.disposedGeneralProjectCases,
      suomotoagent: URLS.disposedSuoMotoAgent,
      suomotoproject: URLS.disposedSuoMotoProject,
    };

    const url = urlMap[key];
    if (!url) {
      return res.status(400).json({ error: "Invalid disposed case type" });
    }

    const data =
      key === "execution"
        ? await scrapeExecutionCases(url)
        : await scrapeDrupalViewsTable(url);

    res.json({
      success: true,
      type: key,
      count: data.rows.length,
      ...data,
    });
  } catch (err) {
    console.error("Disposed cases error:", err.message);
    res.status(500).json({ error: err.message });
  }
}

/* --------------------------------------------------
   CONTROLLERS
-------------------------------------------------- */
async function getAoSuoMotoProject(req, res) {
  try {
    const data = await scrapeAoSuoMotoProject(URLS.aoSuoMotoProject);

    if (!data) {
      return emptySuccess(res); // ✅ NO CASES FOUND
    }

    return res.json({
      success: true,
      count: data.rows.length,
      ...data,
    });
  } catch (e) {
    console.error("AO Suo Moto error:", e.message);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

// async function getOngoingComplaints(req, res) {
//   try {
//     const resp = await axiosClient.get(URLS.ongoingComplaints, {
//       // httpsAgent: insecureAgent,

//       validateStatus: () => true,
//     });

//     if (!hasValidTable(resp.data)) {
//       return null;
//     }

//     const html = resp.data;

//     const $ = cheerio.load(html);

//     const rows = [];

//     $("table.views-table tbody tr").each((_, tr) => {
//       const tds = $(tr).find("td");
//       if (tds.length < 9) return;

//       rows.push({
//         caseNo: tds.eq(1).text().trim(),
//         filedOn: tds.eq(2).text().trim(),
//         complainant: tds.eq(3).text().trim(),
//         respondent: tds.eq(4).text().trim(),
//         noticeLink:
//           tds.eq(5).length && tds.eq(5).find("a").length
//             ? tds.eq(5).find("a").attr("href")
//             : null,
//         lastHearing: tds.eq(6).text().trim(),
//         orderLink:
//           tds.eq(7).length && tds.eq(7).find("a").length
//             ? tds.eq(7).find("a").attr("href")
//             : null,
//         nextHearing: tds.eq(8).text().trim(),
//       });
//     });

//     res.json({ success: true, count: rows.length, rows });
//   } catch (err) {
//     console.error("Delhi ongoing error:", err);
//     res.status(500).json({ error: err.message });
//   }
// }

async function getOngoingComplaints(req, res) {
  try {
    let page = 0;
    let allRows = [];
    let hasNextPage = true;

    while (hasNextPage) {
      const url = `${URLS.ongoingComplaints}?page=${page}`;
      const resp = await axiosClient.get(url, {
        validateStatus: () => true,
      });

      console.log("\n==============================");
      console.log("PAGE:", page);
      console.log("HTML LENGTH:", resp.data?.length);
      console.log(
        "HAS TABLE:",
        typeof resp.data === "string" && resp.data.includes("<table"),
      );

      if (!hasValidTable(resp.data)) break;

      const $ = cheerio.load(resp.data);
      const rows = [];

      $("table.views-table tbody tr").each((_, tr) => {
        const tds = $(tr).find("td");
        if (tds.length < 9) return;
        // ---- NOTICE PDFs ----
        const noticeLinks = [];
        tds
          .eq(5)
          .find("a")
          .each((_, a) => {
            let href = $(a).attr("href");
            const text = $(a).text().trim();

            if (href) {
              if (!href.startsWith("http")) {
                href = "https://rera.delhi.gov.in" + href;
              }
              noticeLinks.push({ text, link: href });
            }
          });

        // ---- ORDER / JUDGEMENT PDFs ----
        const orderLinks = [];
        tds
          .eq(7)
          .find("a")
          .each((_, a) => {
            let href = $(a).attr("href");
            const text = $(a).text().trim();

            if (href) {
              if (!href.startsWith("http")) {
                href = "https://rera.delhi.gov.in" + href;
              }
              orderLinks.push({ text, link: href });
            }
          });

        const rowObj = {
          caseNo: tds.eq(1).text().trim(),
          filedOn: tds.eq(2).text().trim(),
          complainant: tds.eq(3).text().trim(),
          respondent: tds.eq(4).text().trim(),
          Notice: noticeLinks.length ? noticeLinks : null,
          Order: orderLinks.length ? orderLinks : null,
          lastHearing: tds.eq(6).text().trim(),
          nextHearing: tds.eq(8).text().trim(),
        };

        console.log("\n--- ROW DEBUG ---");
        console.log("Case No:", rowObj.caseNo);
        console.log("NOTICE TD HTML:", tds.eq(5).html());
        console.log("ORDER TD HTML:", tds.eq(7).html());
        console.log("NOTICE LINKS FOUND:", noticeLinks);
        console.log("ORDER LINKS FOUND:", orderLinks);
        console.log("FINAL ROW OBJECT:", rowObj);

        rows.push(rowObj);
      });

      if (rows.length === 0) {
        hasNextPage = false;
      } else {
        allRows.push(...rows);
        page++;
      }
    }
    const headers = [
      "Case No",
      "Filed On",
      "Complainant",
      "Respondent",
      "Notice",
      "Last Hearing",
      "Order",
      "Next Hearing",
    ];

    res.json({
      success: true,
      count: allRows.length,
      headers,
      rows: allRows,
    });
  } catch (err) {
    console.error("Delhi ongoing error:", err);
    res.status(500).json({ error: err.message });
  }
}

async function getExecutionCases(req, res) {
  try {
    const data = await scrapeExecutionCases(URLS.executionCases);
    res.json({
      success: true,
      count: data.rows.length,
      ...data,
    });
  } catch (e) {
    console.error("Execution cases error:", e.message);
    res.status(500).json({ error: e.message });
  }
}

async function getRegistrationAgentCases(req, res) {
  try {
    const rows = await scrapeAgentRegistrationCases(
      URLS.registrationAgentCases,
    );
    res.json({ success: true, count: rows.length, rows });
  } catch (e) {
    console.error("Agent cases error:", e.message);
    res.status(500).json({ error: e.message });
  }
}

async function getRegistrationProjectCases(req, res) {
  try {
    const data = await scrapeDrupalViewsTable(URLS.registrationProjectCases);
    res.json({ success: true, count: data.rows.length, ...data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

async function getGeneralAgentCases(req, res) {
  try {
    const data = await scrapeDrupalViewsTable(URLS.generalAgentCases);
    res.json({ success: true, count: data.rows.length, ...data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

async function getGeneralProjectCases(req, res) {
  try {
    const data = await scrapeDrupalViewsTable(URLS.generalProjectCases);
    res.json({ success: true, count: data.rows.length, ...data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

async function getSuoMotoAgent(req, res) {
  try {
    const ajaxResp = await axiosClient.post(
      "https://rera.delhi.gov.in/views/ajax",
      new URLSearchParams({
        view_name: "suo_moto_case_agent",
        view_display_id: "page_1",
      }),
      {
        headers: {
          ...BASE_HEADERS,
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
        },
        validateStatus: () => true,
      },
    );

    const commands = ajaxResp.data || [];

    const htmlCommand = commands.find(
      (c) => c.command === "insert" && typeof c.data === "string",
    );

    // ✅ NO DATA = VALID EMPTY RESULT
    if (!htmlCommand || !htmlCommand.data.includes("<table")) {
      return emptySuccess(res);
    }

    const data = parseDrupalViewsTableFromHtml(htmlCommand.data);

    return res.json({
      success: true,
      count: data.rows.length,
      ...data,
    });
  } catch (e) {
    console.error("Suo Moto Agent error:", e.message);
    // ❌ only REAL errors reach here
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

async function getSuoMotoProject(req, res) {
  try {
    const resp = await axiosClient.get(URLS.suoMotoProject, {
      validateStatus: () => true,
    });

    if (!hasValidTable(resp.data)) {
      return emptySuccess(res); // ✅ NO DATA ≠ ERROR
    }

    const data = parseDrupalViewsTableFromHtml(resp.data);

    return res.json({
      success: true,
      count: data.rows.length,
      ...data,
    });
  } catch (e) {
    console.error("Suo Moto Project error:", e.message);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

function parseDrupalViewsTableFromHtml(html) {
  const $ = cheerio.load(html);

  const table = $("table.views-table").length
    ? $("table.views-table")
    : $("table").first();

  let headers = [];
  let headerFromFirstRow = false;

  table.find("thead th").each((_, th) => {
    const h = $(th).text().replace(/\s+/g, " ").trim();
    if (h) headers.push(h);
  });

  if (!headers.length) {
    table
      .find("tbody tr")
      .first()
      .find("td")
      .each((_, td) => {
        const h = $(td).text().replace(/\s+/g, " ").trim();
        if (h) headers.push(h);
      });
    headerFromFirstRow = true;
  }

  if (!headers.length) {
    throw new Error("Table headers not found");
  }

  const rows = [];
  const bodyRows = headerFromFirstRow
    ? table.find("tbody tr").slice(1)
    : table.find("tbody tr");

  bodyRows.each((_, tr) => {
    const row = {};
    $(tr)
      .find("td")
      .each((i, td) => {
        const text = $(td).text().replace(/\s+/g, " ").trim();
        const links = [];

        $(td)
          .find("a")
          .each((_, a) => {
            let href = $(a).attr("href");
            const text = $(a).text().trim();

            if (href) {
              if (!href.startsWith("http")) {
                href = "https://rera.delhi.gov.in" + href;
              }
              links.push({ text, link: href });
            }
          });

        row[headers[i] || `col_${i}`] = links.length ? links : text || null;
      });
    rows.push(row);
  });

  return { headers, rows };
}

async function scrapeAoSuoMotoProject(url) {
  // Step 2: Hit actual page
  const resp = await axiosClient.get(url, {
    validateStatus: () => true,
  });

  require("fs").writeFileSync("/tmp/ao_suo_moto_project.html", resp.data);

  console.log("Status:", resp.status);

  if (!hasValidTable(resp.data)) {
    return null;
  }

  return parseDrupalViewsTableFromHtml(resp.data);
}

async function getSuoMotoGeneral(req, res) {
  try {
    const data = await scrapeDrupalViewsTable(URLS.suoMotoGeneral);
    res.json({ success: true, count: data.rows.length, ...data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

/* --------------------------------------------------
   EXPORTS
-------------------------------------------------- */

module.exports = {
  getOngoingComplaints,
  getExecutionCases,
  getRegistrationAgentCases,
  getRegistrationProjectCases,
  getGeneralAgentCases,
  getGeneralProjectCases,
  getSuoMotoAgent,
  getSuoMotoProject,
  getAoSuoMotoProject,
  getSuoMotoGeneral,

  // NEW
  getDisposedCases,
};
