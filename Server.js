const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  let filePath =
    req.url === "/"
      ? path.join(__dirname, "public", "index.html")
      : path.join(__dirname, "public", req.url);

  const publicDir = path.join(__dirname, "public");
  const normalized = path.normalize(filePath);

  if (!normalized.startsWith(publicDir)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(normalized, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }

    const ext = path.extname(normalized);

    const types = {
      ".html": "text/html",
      ".css": "text/css",
      ".js": "text/javascript"
    };

    res.writeHead(200, {
      "Content-Type": types[ext] || "application/octet-stream"
    });

    res.end(content);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Clearance Hunter is running on port ${PORT}`);
});
