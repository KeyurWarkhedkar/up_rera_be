// controllers/caseController.js
const { fetchCaseDetails } = require("../adapters/up");

async function getCaseDetailsController(req, res) {
  try {
    // Forward the body to the adapter
    const result = await getCaseDetails(req.body);

    // Adapter should return { success, sessionId, data } or throw
    res.json(result);
  } catch (err) {
    console.error("getCaseDetailsController error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = { getCaseDetailsController };