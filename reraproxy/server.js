const express = require("express");

const app = express();

/* ------------ BODY PARSING ------------ */
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const allowedOrigins = [
  "https://jurident.com",
  "https://www.jurident.com",
  "http://localhost:3000",
];

app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (allowedOrigins.includes(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
  }

  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, Authorization"
  );

  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");

  // Preflight
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});
app.use((req, res, next) => {
  console.log("🔥 HIT:", req.method, req.originalUrl);
  next();
});

/* ------------ ROUTES ------------ */

// UP RERA
app.use("/api/rera/up", require("./Routes/up"));

// DELHI RERA
app.use("/api/rera/delhi", require("./Routes/delhi"));

/* ------------ HEALTH CHECK ------------ */
app.get("/", (req, res) => {
  res.json({
    service: "JRERA Backend",
    status: "running",
  });
});

/* ------------ ERROR HANDLER ------------ */
app.use((err, req, res, next) => {
  console.error("GLOBAL ERROR:", err);
  res.status(500).json({ error: "Internal Server Error" });
});


/* ------------ START SERVER ------------ */
const PORT = process.env.PORT || 8080;
app.listen(PORT, "0.0.0.0", () =>
  console.log(`RERA proxy running on port ${PORT}`)
);