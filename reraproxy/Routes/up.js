// Routes/up.js
const express = require("express");
const router = express.Router();

const up = require("../adapters/up");
const up_controller = require("../controllers/up_controller")

/* ---------------- UP RERA ROUTES ---------------- */

// CAPTCHA
router.get("/generateCaptcha", up.generateCaptcha);

// SEARCH
router.post("/submitSearch", up.submitSearch);

// GET CASE DETAILS ✅🔥
router.post("/getCaseDetails", up_controller.getCaseDetailsController);

// DEBUG SESSION
router.get("/debugSession/:sessionId", up.debugSession);

router.post("/getHearingDetails", up.getHearingDetails);

// FIND VIEW ACTIONS (optional / debug)
router.get("/findViewAction", up.findViewAction);

router.get("/downloadOrder", up.downloadOrder);
// ADVOCATE AUTOCOMPLETE 🔥
router.post("/advocateAutocomplete", up.advocateAutocomplete);

module.exports = router;