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
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || "{}");

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });

  module.exports = admin.firestore();
}