const admin = require("firebase-admin");

if (process.env.USE_EMULATOR === "true") {
  admin.initializeApp({ projectId: "demo-project" });
  const db = admin.firestore();
  db.settings({
    host: process.env.FIRESTORE_EMULATOR_HOST,
    ssl: false,
  });
  module.exports = db;
} else {
  // Production on GCP
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
  });

  module.exports = admin.firestore();
}