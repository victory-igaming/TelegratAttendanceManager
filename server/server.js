import express from "express";
import path from "path";

const app = express();
const PORT = process.env.PORT || 3048;
const DIST_DIR = path.join(process.cwd(), "dist");

app.get("/app/:filename", (req, res, next) => {
  if (!req.params.filename.endsWith(".apk")) return next();

  const filePath = path.join(DIST_DIR, "app", req.params.filename);

  res.setHeader("Content-Type", "application/vnd.android.package-archive");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${req.params.filename}"`
  );

  res.sendFile(filePath);
});

app.use(express.static(DIST_DIR));

app.use((req, res) => {
  res.sendFile(path.join(DIST_DIR, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
