const express = require("express");
const router = express.Router();

const delhi = require("../adapters/delhi");

/* ---------------- DELHI RERA ROUTES ---------------- */

router.get("/ongoingComplaints", delhi.getOngoingComplaints);
router.get("/executionCases", delhi.getExecutionCases);

router.get("/registration/agents", delhi.getRegistrationAgentCases);
router.get("/registration/projects", delhi.getRegistrationProjectCases);

router.get("/general/agents", delhi.getGeneralAgentCases);
router.get("/general/projects", delhi.getGeneralProjectCases);

router.get("/suo-moto/agent", delhi.getSuoMotoAgent);
router.get("/suo-moto/project", delhi.getSuoMotoProject);
router.get("/suo-moto/general", delhi.getSuoMotoGeneral);

router.get("/ao/suo-moto/project", delhi.getAoSuoMotoProject);
router.get("/disposed/:type", delhi.getDisposedCases);

module.exports = router;