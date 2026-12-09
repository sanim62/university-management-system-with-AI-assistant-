const express = require("express");
const cors = require("cors");
require("dotenv").config();

const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const documentRoutes = require("./routes/documents");
const queryRoutes = require("./routes/query");
const resultsRoutes = require("./routes/results");
const notificationRoutes = require("./routes/notifications");
const equipmentRoutes = require("./routes/equipment");
const analyticsRoutes = require("./routes/analytics");
const referenceRoutes = require("./routes/reference");
const attendanceRoutes = require("./routes/attendance");
const verificationRoutes = require("./routes/verification");
const classRepRoutes = require("./routes/classReps");
const classNoticeRoutes = require("./routes/classNotices");
const advisorRoutes = require("./routes/advisors");
const projectAdminRoutes = require("./routes/projectAdmin");
const projectRoutes = require("./routes/projects");
const staffPositionRoutes = require("./routes/staffPositions");
const absenceRoutes = require("./routes/absence");

const app = express();
app.use(cors());
app.use(express.json({ limit: "5mb" }));

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/query", queryRoutes);
app.use("/api/results", resultsRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/equipment", equipmentRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/reference", referenceRoutes);
app.use("/api/attendance", attendanceRoutes);
app.use("/api/verification", verificationRoutes);
app.use("/api/class-reps", classRepRoutes);
app.use("/api/class-notices", classNoticeRoutes);
app.use("/api/advisors", advisorRoutes);
app.use("/api/project-admin", projectAdminRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/staff-positions", staffPositionRoutes);
app.use("/api/absence", absenceRoutes);

// Fallback error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Unexpected server error" });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`University RAG server listening on port ${PORT}`);
});